// Independent AILAB deployment UI. Loopback and optional peer-pinned private gateway. Never executes shell or Docker.
package main

import (
 "bytes"
 "archive/zip"
 "context"
 "crypto/hmac"
 "crypto/sha256"
 "crypto/subtle"
 "embed"
 "encoding/base64"
 "encoding/hex"
 "encoding/json"
 "errors"
 "fmt"
 "io"
 "log"
 "net"
 "net/http"
 "net/url"
 "os"
 "path/filepath"
 "regexp"
 "strconv"
 "strings"
 "time"
 "crypto/rand"
)

//go:embed web/index.html web/app.js web/style.css web/login.html web/login.js
var assets embed.FS

const bind = "127.0.0.1:8787"
const origin = "http://"+bind
const maxRequest = 240*1024 // allow authenticated IPC wrapper within agent's 256 KiB bound
const maxReply = 1024*1024
const repo = "xavier9802/ccvv-ailab"
var digestRE = regexp.MustCompile("^[a-f0-9]{64}$")

type ipc interface { call(context.Context, map[string]any) (int, []byte, error) }
type agentClient struct { socket string; token []byte; client *http.Client }
func newAgent(socket string, token []byte) *agentClient {
 t:=&http.Transport{DialContext:func(ctx context.Context, _, _ string)(net.Conn,error){return (&net.Dialer{Timeout:3*time.Second}).DialContext(ctx,"unix",socket)},DisableKeepAlives:true}
 return &agentClient{socket,token,&http.Client{Transport:t,Timeout:80*time.Second,CheckRedirect:func(*http.Request,[]*http.Request)error{return errors.New("IPC redirect")}}}
}
func (a *agentClient) call(ctx context.Context, fields map[string]any)(int,[]byte,error){
 fields["actor"]="deployment-center"
 body,err:=json.Marshal(fields);if err!=nil||len(body)>256*1024{return 0,nil,errors.New("IPC request size")}
 nonce:=make([]byte,16);if _,err=rand.Read(nonce);err!=nil{return 0,nil,err}
 ts:=strconv.FormatInt(time.Now().Unix(),10);n:=hex.EncodeToString(nonce)
 mac:=hmac.New(sha256.New,a.token);mac.Write([]byte(ts+"\n"+n+"\n"));mac.Write(body)
 req,err:=http.NewRequestWithContext(ctx,"POST","http://unix/request",bytes.NewReader(body));if err!=nil{return 0,nil,err}
 req.Header.Set("Content-Type","application/json");req.Header.Set("X-Time",ts);req.Header.Set("X-Nonce",n);req.Header.Set("X-Signature",hex.EncodeToString(mac.Sum(nil)))
 resp,err:=a.client.Do(req);if err!=nil{return 0,nil,err};defer resp.Body.Close()
 data,err:=readBound(resp.Body,maxReply);if err!=nil||!json.Valid(data){return 0,nil,errors.New("invalid IPC response")}
 if resp.StatusCode!=200&&resp.StatusCode!=409&&resp.StatusCode!=503{return 0,nil,errors.New("invalid IPC status")}
 return resp.StatusCode,data,nil
}
func readBound(r io.Reader,n int64)([]byte,error){b,e:=io.ReadAll(io.LimitReader(r,n+1));if e!=nil{return nil,e};if int64(len(b))>n{return nil,errors.New("size limit")};return b,nil}
// Only fixed GitHub API paths and service-generated signed blob redirects.
// Credentials are never forwarded to redirected storage URLs.
func redirectPolicy(req *http.Request, via []*http.Request)error{
 req.Header.Del("Authorization")
 u:=req.URL
 if len(via)>3||u.Scheme!="https"||u.User!=nil||u.Port()!=""||u.Fragment!=""{return errors.New("untrusted redirect")}
 host:=u.Hostname()
 if strings.HasSuffix(host,".blob.core.windows.net")||strings.HasSuffix(host,".actions.githubusercontent.com")||host=="release-assets.githubusercontent.com"||host=="objects.githubusercontent.com"{return nil}
 return errors.New("untrusted redirect host")
}
var commitRE=regexp.MustCompile("^[a-f0-9]{40}$")
const repoID int64=1485355549
type directPackage struct{Descriptor string `json:"descriptor"`;Attestation string `json:"attestation"`}
type descriptorIdentity struct{
 SourceCommit string `json:"sourceCommit"`
 Run string `json:"run"`
}
func decodePackage(raw []byte)(directPackage,descriptorIdentity,error){
 var p directPackage;var id descriptorIdentity
 if len(raw)==0||len(raw)>maxRequest{return p,id,errors.New("PACKAGE_SIZE")}
 z,e:=zip.NewReader(bytes.NewReader(raw),int64(len(raw)));if e!=nil||len(z.File)!=2{return p,id,errors.New("PACKAGE_FILESET")}
 contents:=map[string][]byte{}
 for _,f:=range z.File{
  limit:=int64(0)
  switch f.Name{case "deployment.json":limit=32*1024;case "attestation.jsonl":limit=128*1024;default:return p,id,errors.New("PACKAGE_FILESET")}
  if _,ok:=contents[f.Name];ok||!f.Mode().IsRegular()||f.UncompressedSize64>uint64(limit)||f.UncompressedSize64==0{return p,id,errors.New("PACKAGE_ENTRY")}
  reader,e:=f.Open();if e!=nil{return p,id,errors.New("PACKAGE_ENTRY")};b,e:=readBound(reader,limit);reader.Close()
  if e!=nil||len(b)==0||uint64(len(b))!=f.UncompressedSize64{return p,id,errors.New("PACKAGE_ENTRY")}
  contents[f.Name]=b
 }
 if json.Unmarshal(contents["deployment.json"],&id)!=nil||!commitRE.MatchString(id.SourceCommit)||!regexp.MustCompile("^[1-9][0-9]{0,19}-[1-9][0-9]{0,5}$").MatchString(id.Run){return p,id,errors.New("PACKAGE_IDENTITY")}
 p=directPackage{base64.StdEncoding.EncodeToString(contents["deployment.json"]),base64.StdEncoding.EncodeToString(contents["attestation.jsonl"])}
 return p,id,nil
}
type repositoryClient struct { http *http.Client; token string }
func newRepositoryClient(token string)*repositoryClient{
 return &repositoryClient{&http.Client{Timeout:20*time.Second,CheckRedirect:redirectPolicy,Transport:&http.Transport{Proxy:nil,DialContext:(&net.Dialer{Timeout:5*time.Second}).DialContext,TLSHandshakeTimeout:5*time.Second,ResponseHeaderTimeout:10*time.Second}},token}
}
func(c *repositoryClient)get(ctx context.Context,path string,limit int64,allowRedirect bool)([]byte,error){
 u:="https://api.github.com/repos/"+repo+path
 req,e:=http.NewRequestWithContext(ctx,"GET",u,nil);if e!=nil{return nil,errors.New("REPOSITORY_REQUEST")}
 req.Header.Set("Accept","application/vnd.github+json");req.Header.Set("X-GitHub-Api-Version","2022-11-28");req.Header.Set("User-Agent","CCVV-AILAB-Deployment-Center")
 if c.token!=""{req.Header.Set("Authorization","Bearer "+c.token)}
 client:=*c.http
 if !allowRedirect{client.CheckRedirect=func(*http.Request,[]*http.Request)error{return errors.New("unexpected API redirect")}}
 res,e:=client.Do(req);if e!=nil{return nil,errors.New("REPOSITORY_CONNECTION_FAILED")};defer res.Body.Close()
 if res.StatusCode!=200{
  if res.StatusCode==401||res.StatusCode==403||res.StatusCode==404&&allowRedirect{return nil,errors.New("REPOSITORY_READ_ACCESS_REQUIRED")}
  return nil,fmt.Errorf("REPOSITORY_HTTP_%d",res.StatusCode)
 }
 b,e:=readBound(res.Body,limit);if e!=nil{return nil,errors.New("REPOSITORY_RESPONSE_SIZE")};return b,nil
}
func(c *repositoryClient)fetch(ctx context.Context,commit string)(directPackage,error){
 var zero directPackage
 if commit==""||commit=="main"{
  raw,e:=c.get(ctx,"/branches/main",256*1024,false);if e!=nil{return zero,e}
  var branch struct{Protected bool;Commit struct{SHA string}}
  if json.Unmarshal(raw,&branch)!=nil||!branch.Protected||!commitRE.MatchString(branch.Commit.SHA){return zero,errors.New("REPOSITORY_MAIN_NOT_PROTECTED")}
  commit=branch.Commit.SHA
 }
 if !commitRE.MatchString(commit){return zero,errors.New("COMMIT_INVALID")}
 raw,e:=c.get(ctx,"/actions/workflows/ota-release.yml/runs?branch=main&head_sha="+commit+"&per_page=20",2*1024*1024,false);if e!=nil{return zero,e}
 type run struct{
  ID int64 `json:"id"`;Attempt int64 `json:"run_attempt"`;SHA string `json:"head_sha"`;Branch string `json:"head_branch"`;Status string;Conclusion string;Event string;Path string
  Repository struct{ID int64};HeadRepository struct{ID int64} `json:"head_repository"`
 }
 var list struct{Runs []run `json:"workflow_runs"`}
 if json.Unmarshal(raw,&list)!=nil{return zero,errors.New("REPOSITORY_RUN_INVALID")}
 if len(list.Runs)==0{return zero,errors.New("REPOSITORY_BUILD_NOT_FOUND")}
 x:=list.Runs[0]
 if x.ID<1||x.Attempt<1||x.SHA!=commit||x.Branch!="main"||x.Repository.ID!=repoID||x.HeadRepository.ID!=repoID||x.Path!=".github/workflows/ota-release.yml"||x.Event!="push"&&x.Event!="workflow_dispatch"{return zero,errors.New("REPOSITORY_RUN_IDENTITY")}
 if x.Status!="completed"{return zero,errors.New("REPOSITORY_BUILD_RUNNING")};if x.Conclusion!="success"{return zero,errors.New("REPOSITORY_BUILD_FAILED")}
 raw,e=c.get(ctx,"/actions/runs/"+strconv.FormatInt(x.ID,10)+"/artifacts?per_page=100",2*1024*1024,false);if e!=nil{return zero,e}
 type artifact struct{
  ID int64;Name string;Expired bool;Digest string;Size int64 `json:"size_in_bytes"`
  WorkflowRun struct{ID int64;SHA string `json:"head_sha"`;RepositoryID int64 `json:"repository_id"`;HeadRepositoryID int64 `json:"head_repository_id"`} `json:"workflow_run"`
 }
 var arts struct{Total int `json:"total_count"`;Artifacts []artifact}
 if json.Unmarshal(raw,&arts)!=nil||arts.Total>100{return zero,errors.New("REPOSITORY_ARTIFACT_LIST")}
 var target *artifact
 for _,a:=range arts.Artifacts{if a.Name=="ailab-deploy"&&!a.Expired{if target!=nil{return zero,errors.New("REPOSITORY_ARTIFACT_AMBIGUOUS")};a:=a;target=&a}}
 if target==nil{return zero,errors.New("REPOSITORY_DEPLOY_PACKAGE_MISSING")}
 a:=target
 if a.ID<1||a.Size<=0||a.Size>maxRequest||!strings.HasPrefix(a.Digest,"sha256:")||!digestRE.MatchString(strings.TrimPrefix(a.Digest,"sha256:"))||a.WorkflowRun.ID!=x.ID||a.WorkflowRun.SHA!=commit||a.WorkflowRun.RepositoryID!=repoID||a.WorkflowRun.HeadRepositoryID!=repoID{return zero,errors.New("REPOSITORY_ARTIFACT_IDENTITY")}
 raw,e=c.get(ctx,"/actions/artifacts/"+strconv.FormatInt(a.ID,10)+"/zip",maxRequest,true);if e!=nil{return zero,e}
 hash:=sha256.Sum256(raw);if int64(len(raw))!=a.Size||hex.EncodeToString(hash[:])!=strings.TrimPrefix(a.Digest,"sha256:"){return zero,errors.New("REPOSITORY_ARTIFACT_HASH")}
 p,id,e:=decodePackage(raw);if e!=nil{return zero,e}
 if id.SourceCommit!=commit||id.Run!=strconv.FormatInt(x.ID,10)+"-"+strconv.FormatInt(x.Attempt,10){return zero,errors.New("REPOSITORY_PACKAGE_BINDING")}
 return p,nil
}
// Validate exact shape without parsing/re-encoding the signed payload. The agent
// owns all trust, signature, digest, sequence, expiry and repository checks.
func validEnvelope(raw []byte)bool{
 if len(raw)==0||len(raw)>maxRequest{return false}
 d:=json.NewDecoder(bytes.NewReader(raw));tok,e:=d.Token();if e!=nil||tok!=json.Delim('{'){return false}
 seen:=map[string]bool{}
 for d.More(){k,e:=d.Token();if e!=nil{return false};key,ok:=k.(string);if !ok||seen[key]||(key!="keyId"&&key!="payload"&&key!="signature"){return false};seen[key]=true;var v string;if d.Decode(&v)!=nil||v==""{return false}}
 tok,e=d.Token();if e!=nil||tok!=json.Delim('}')||len(seen)!=3{return false}
 var extra any;return d.Decode(&extra)==io.EOF
}
type fetcher interface{fetch(context.Context,string)(directPackage,error)}
type app struct { secret [32]byte; agent ipc; repository fetcher; publicOrigin string; allowedHost string; proxyPeer string; access *accessControl }
func (a *app) ServeHTTP(w http.ResponseWriter,r *http.Request){
 w.Header().Set("Cache-Control","no-store")
 w.Header().Set("X-Content-Type-Options","nosniff")
 w.Header().Set("X-Frame-Options","DENY")
 w.Header().Set("Referrer-Policy","no-referrer")
 w.Header().Set("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
 w.Header().Set("Cross-Origin-Opener-Policy","same-origin")
 w.Header().Set("Cross-Origin-Resource-Policy","same-origin")
 w.Header().Set("X-Permitted-Cross-Domain-Policies","none")
 if a.proxyPeer!=""{
  peer,_,err:=net.SplitHostPort(r.RemoteAddr)
  if err!=nil||peer!=a.proxyPeer||r.Header.Get("X-Forwarded-Proto")!="https"{reply(w,403,"PROXY_FORBIDDEN");return}
 }
 if r.Host!=a.allowedHost{reply(w,403,"HOST_FORBIDDEN");return}
 // The public gateway accepts only a host-bound secure session. Basic auth
 // remains available on the isolated local recovery endpoint.
 if a.proxyPeer!=""{
  w.Header().Set("Strict-Transport-Security","max-age=31536000")
  if a.access==nil{reply(w,503,"ACCESS_NOT_READY");return}
  select{case a.access.slots<-struct{}{}:defer func(){<-a.access.slots}();default:reply(w,429,"BUSY");return}
  if !a.publicAccess(w,r){return}
 }else{
  user,pw,ok:=r.BasicAuth();actual:=sha256.Sum256([]byte(pw))
  if !ok||user!="admin"||subtle.ConstantTimeCompare(actual[:],a.secret[:])!=1{w.Header().Set("WWW-Authenticate",`Basic realm="AILAB Deployment Center", charset="UTF-8"`);reply(w,401,"AUTH_REQUIRED");return}
 }
 if r.Method=="GET" {
  switch r.URL.Path {
  case "/":a.asset(w,"web/index.html","text/html; charset=utf-8")
  case "/app.js":a.asset(w,"web/app.js","application/javascript")
  case "/style.css":a.asset(w,"web/style.css","text/css")
  case "/api/status":a.forward(w,r,map[string]any{"op":"status"})
  case "/api/access":if a.proxyPeer!=""{reply(w,200,"PUBLIC_PASSWORD_SESSION_V1")}else{reply(w,200,"PASSWORD_SESSION_V1")}
  default:http.NotFound(w,r)
  };return
 }
 if r.Method!="POST"{reply(w,405,"METHOD_FORBIDDEN");return}
 if r.Header.Get("Origin")!=a.publicOrigin||r.Header.Get("X-AILAB-Deploy")!="1"{reply(w,403,"ORIGIN_FORBIDDEN");return}
 if r.URL.Path=="/api/check/zip" {
  if r.Header.Get("Content-Type")!="application/zip"{reply(w,415,"ZIP_REQUIRED");return}
  raw,e:=readBound(r.Body,maxRequest);if e!=nil{reply(w,413,"REQUEST_TOO_LARGE");return}
  p,_,e:=decodePackage(raw);if e!=nil{reply(w,400,e.Error());return};a.forward(w,r,map[string]any{"op":"check-direct","package":p});return
 }
 if r.Header.Get("Content-Type")!="application/json"{reply(w,415,"JSON_REQUIRED");return}
 raw,e:=readBound(r.Body,maxRequest);if e!=nil{reply(w,413,"REQUEST_TOO_LARGE");return}
 switch r.URL.Path{
 case "/api/check/ota":
  if string(raw)!="{}"{reply(w,400,"INVALID_REQUEST");return};a.forward(w,r,map[string]any{"op":"check"})
 case "/api/check/adopt":
  if string(raw)!="{}"{reply(w,400,"INVALID_REQUEST");return};a.forward(w,r,map[string]any{"op":"check-adoption"})
 case "/api/check/package":
  if !validEnvelope(raw){reply(w,400,"SIGNED_PACKAGE_INVALID");return};a.forward(w,r,map[string]any{"op":"check-package","envelope":json.RawMessage(raw)})
 case "/api/check/repository":
  var input struct{Commit string};if strict(raw,&input)!=nil||input.Commit!=""&&input.Commit!="main"&&!commitRE.MatchString(input.Commit){reply(w,400,"COMMIT_INVALID");return}
  p,e:=a.repository.fetch(r.Context(),input.Commit);if e!=nil{reply(w,502,e.Error());return}
  a.forward(w,r,map[string]any{"op":"check-direct","package":p})
 case "/api/apply":
  var input struct{Digest string};if strict(raw,&input)!=nil||!digestRE.MatchString(input.Digest){reply(w,400,"DIGEST_INVALID");return};a.forward(w,r,map[string]any{"op":"apply","digest":input.Digest})
 case "/api/rollback":
  if string(raw)!="{}"{reply(w,400,"INVALID_REQUEST");return};a.forward(w,r,map[string]any{"op":"rollback"})
 default:http.NotFound(w,r)
 }
}
func strict(raw []byte,v any)error{d:=json.NewDecoder(bytes.NewReader(raw));d.DisallowUnknownFields();if e:=d.Decode(v);e!=nil{return e};var extra any;if d.Decode(&extra)!=io.EOF{return errors.New("extra JSON")};return nil}
func (a *app) asset(w http.ResponseWriter,path,contentType string){b,e:=assets.ReadFile(path);if e!=nil{reply(w,500,"ASSET_ERROR");return};w.Header().Set("Content-Type",contentType);w.Write(b)}
func reply(w http.ResponseWriter,status int,code string){w.Header().Set("Content-Type","application/json");w.WriteHeader(status);json.NewEncoder(w).Encode(map[string]string{"error":code})}
func (a *app) forward(w http.ResponseWriter,r *http.Request,fields map[string]any){status,data,e:=a.agent.call(r.Context(),fields);if e!=nil{reply(w,503,"UPDATER_UNAVAILABLE");return};w.Header().Set("Content-Type","application/json");w.WriteHeader(status);w.Write(data)}
func main(){
 socket:=os.Getenv("AILAB_UPDATER_SOCKET");credentials:=os.Getenv("CREDENTIALS_DIRECTORY")
 if !filepath.IsAbs(socket)||filepath.Base(socket)!="agent.sock"||!filepath.IsAbs(credentials){log.Fatal("absolute socket and systemd credentials required")}
 token,e:=os.ReadFile(filepath.Join(filepath.Dir(socket),"token"));if e!=nil||len(token)!=32{log.Fatal("invalid updater credential")}
 pw,e:=os.ReadFile(filepath.Join(credentials,"admin-token"));if e!=nil{log.Fatal("admin credential missing")}
 value:=strings.TrimSpace(string(pw));if len(value)!=64||!digestRE.MatchString(value){log.Fatal("admin token must be 64 lowercase hex characters")}
 repoToken:=""
 if b,e:=os.ReadFile(filepath.Join(credentials,"repo-token"));e==nil{repoToken=strings.TrimSpace(string(b));if len(repoToken)>512||strings.ContainsAny(repoToken,"\r\n\t "){log.Fatal("invalid repository credential")}}
 listen:=bind;publicOrigin:=origin;allowedHost:=bind;cert,key:="",""
 if configured:=os.Getenv("AILAB_DEPLOY_ORIGIN");configured!=""{
  u,e:=url.Parse(configured);if e!=nil||u.Scheme!="https"||u.Hostname()==""||u.User!=nil||u.Path!=""||u.RawQuery!=""||u.Fragment!=""||u.Opaque!=""{log.Fatal("invalid HTTPS origin")}
  listen=os.Getenv("AILAB_DEPLOY_LISTEN");h,port,e:=net.SplitHostPort(listen);ip:=net.ParseIP(h);n,pe:=strconv.Atoi(port)
  if e!=nil||pe!=nil||ip==nil||n<1024||n>65535{log.Fatal("explicit HTTPS listen IP and unprivileged port required")}
  publicOrigin=configured;allowedHost=u.Host;cert=filepath.Join(credentials,"tls-cert");key=filepath.Join(credentials,"tls-key")
 }
 a:=&app{sha256.Sum256([]byte(value)),newAgent(socket,token),newRepositoryClient(repoToken),publicOrigin,allowedHost,"",nil}
 if proxy:=os.Getenv("AILAB_DEPLOY_PROXY_ORIGIN");proxy!=""{
  if cert!=""{log.Fatal("proxy and standalone TLS modes cannot be combined")}
  u,e:=url.Parse(proxy);if e!=nil||u.Scheme!="https"||u.Hostname()==""||u.Port()!=""||u.User!=nil||u.Path!=""||u.RawQuery!=""||u.Fragment!=""{log.Fatal("invalid isolated management origin")}
  address:=os.Getenv("AILAB_DEPLOY_PROXY_LISTEN");host,port,e:=net.SplitHostPort(address);ip:=net.ParseIP(host)
  peer:=net.ParseIP(os.Getenv("AILAB_DEPLOY_PROXY_PEER"))
  if e!=nil||ip==nil||peer==nil||ip.To4()==nil||peer.To4()==nil||ip.IsUnspecified()||ip.IsLoopback()||!ip.IsPrivate()||!peer.IsPrivate()||ip.Equal(peer)||port!="8788"{log.Fatal("invalid private gateway listener or peer")}
  p:=&app{a.secret,a.agent,a.repository,proxy,u.Host,peer.String(),newAccessControl()}
  proxied:=&http.Server{Addr:address,Handler:p,ReadHeaderTimeout:5*time.Second,ReadTimeout:15*time.Second,WriteTimeout:125*time.Second,IdleTimeout:30*time.Second,MaxHeaderBytes:8192}
  // Docker's bridge can become available after systemd starts. Keep emergency
  // loopback alive while the private listener is unavailable.
  go func(){
   for {
    listener,err:=net.Listen("tcp",address)
    if err!=nil{log.Print("private gateway listener unavailable; loopback retained");time.Sleep(10*time.Second);continue}
    if err=proxied.Serve(listener);err!=nil{log.Print("private gateway listener interrupted; loopback retained")}
    time.Sleep(10*time.Second)
   }
  }()
 }
 server:=&http.Server{Addr:listen,Handler:a,ReadHeaderTimeout:5*time.Second,ReadTimeout:15*time.Second,WriteTimeout:125*time.Second,IdleTimeout:30*time.Second,MaxHeaderBytes:8192}
 if cert!=""{fmt.Println("AILAB Deployment Center listening with TLS");log.Fatal(server.ListenAndServeTLS(cert,key))}
 fmt.Println("AILAB Deployment Center listening on loopback");log.Fatal(server.ListenAndServe())
}

