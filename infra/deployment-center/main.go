// Independent, loopback-only AILAB deployment UI. Never executes shell or Docker.
package main

import (
 "bytes"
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

//go:embed web/index.html web/app.js web/style.css
var assets embed.FS

const bind = "127.0.0.1:8787"
const origin = "http://"+bind
const maxRequest = 240*1024 // allow authenticated IPC wrapper within agent's 256 KiB bound
const maxReply = 1024*1024
const repo = "xavier9802/ccvv-ailab"
var tagRE = regexp.MustCompile("^v[0-9]+\\.[0-9]+\\.[0-9]+(?:-[A-Za-z0-9.-]+)?$")
var digestRE = regexp.MustCompile("^[a-f0-9]{64}$")

type ipc interface { call(context.Context, map[string]any) (int, []byte, error) }
type agentClient struct { socket string; token []byte; client *http.Client }
func newAgent(socket string, token []byte) *agentClient {
 t:=&http.Transport{DialContext:func(ctx context.Context, _, _ string)(net.Conn,error){return (&net.Dialer{Timeout:3*time.Second}).DialContext(ctx,"unix",socket)},DisableKeepAlives:true}
 return &agentClient{socket,token,&http.Client{Transport:t,Timeout:35*time.Second,CheckRedirect:func(*http.Request,[]*http.Request)error{return errors.New("IPC redirect")}}}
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
func redirectPolicy(req *http.Request, via []*http.Request)error{
 u:=req.URL
 if len(via)>3||u.Scheme!="https"||u.User!=nil||u.Port()!=""||u.Fragment!=""{return errors.New("untrusted redirect")}
 switch u.Hostname(){case "github.com","release-assets.githubusercontent.com","objects.githubusercontent.com":return nil}
 return errors.New("untrusted redirect host")
}
type repositoryClient struct { http *http.Client }
func newRepositoryClient()*repositoryClient{
 return &repositoryClient{&http.Client{Timeout:25*time.Second,CheckRedirect:redirectPolicy,Transport:&http.Transport{Proxy:nil,DialContext:(&net.Dialer{Timeout:5*time.Second}).DialContext,TLSHandshakeTimeout:5*time.Second,ResponseHeaderTimeout:10*time.Second}}}
}
func (c *repositoryClient) fetch(ctx context.Context,tag string)(json.RawMessage,error){
 if len(tag)>64||!tagRE.MatchString(tag){return nil,errors.New("TAG_INVALID")}
 // No supplied URL, remote command, branch script or credentials.
 u:=url.URL{Scheme:"https",Host:"github.com",Path:"/"+repo+"/releases/download/"+tag+"/ailab-deploy.json"}
 req,e:=http.NewRequestWithContext(ctx,"GET",u.String(),nil);if e!=nil{return nil,e};req.Header.Set("Accept","application/octet-stream")
 res,e:=c.http.Do(req);if e!=nil{return nil,errors.New("REPOSITORY_DOWNLOAD_FAILED")};defer res.Body.Close()
 if res.StatusCode!=200{return nil,errors.New("REPOSITORY_ASSET_UNAVAILABLE")}
 raw,e:=readBound(res.Body,maxRequest);if e!=nil||!validEnvelope(raw){return nil,errors.New("SIGNED_PACKAGE_INVALID")}
 return json.RawMessage(raw),nil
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
type fetcher interface{fetch(context.Context,string)(json.RawMessage,error)}
type app struct { secret [32]byte; agent ipc; repository fetcher }
func (a *app) ServeHTTP(w http.ResponseWriter,r *http.Request){
 w.Header().Set("Cache-Control","no-store")
 w.Header().Set("X-Content-Type-Options","nosniff")
 w.Header().Set("X-Frame-Options","DENY")
 w.Header().Set("Referrer-Policy","no-referrer")
 w.Header().Set("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
 if r.Host!=bind{reply(w,403,"HOST_FORBIDDEN");return}
 user,pw,ok:=r.BasicAuth();actual:=sha256.Sum256([]byte(pw))
 if !ok||user!="admin"||subtle.ConstantTimeCompare(actual[:],a.secret[:])!=1{w.Header().Set("WWW-Authenticate",`Basic realm="AILAB Deployment Center", charset="UTF-8"`);reply(w,401,"AUTH_REQUIRED");return}
 if r.Method=="GET" {
  switch r.URL.Path {
  case "/":a.asset(w,"web/index.html","text/html; charset=utf-8")
  case "/app.js":a.asset(w,"web/app.js","application/javascript")
  case "/style.css":a.asset(w,"web/style.css","text/css")
  case "/api/status":a.forward(w,r,map[string]any{"op":"status"})
  default:http.NotFound(w,r)
  };return
 }
 if r.Method!="POST"{reply(w,405,"METHOD_FORBIDDEN");return}
 if r.Header.Get("Origin")!=origin||r.Header.Get("X-AILAB-Deploy")!="1"{reply(w,403,"ORIGIN_FORBIDDEN");return}
 if r.Header.Get("Content-Type")!="application/json"{reply(w,415,"JSON_REQUIRED");return}
 raw,e:=readBound(r.Body,maxRequest);if e!=nil{reply(w,413,"REQUEST_TOO_LARGE");return}
 switch r.URL.Path{
 case "/api/check/ota":
  if string(raw)!="{}"{reply(w,400,"INVALID_REQUEST");return};a.forward(w,r,map[string]any{"op":"check"})
 case "/api/check/package":
  if !validEnvelope(raw){reply(w,400,"SIGNED_PACKAGE_INVALID");return};a.forward(w,r,map[string]any{"op":"check-package","envelope":json.RawMessage(raw)})
 case "/api/check/repository":
  var input struct{Tag string};if strict(raw,&input)!=nil||!tagRE.MatchString(input.Tag)||len(input.Tag)>64{reply(w,400,"TAG_INVALID");return}
  env,e:=a.repository.fetch(r.Context(),input.Tag);if e!=nil{reply(w,502,"REPOSITORY_SIGNED_ASSET_UNAVAILABLE");return}
  // Bind chosen tag to signed payload before agent authorization. No trust is
  // taken from this parse; the agent still independently verifies the signature.
  var envelope struct{Payload string};if json.Unmarshal(env,&envelope)!=nil||!matchesTag(envelope.Payload,input.Tag){reply(w,409,"PACKAGE_VERSION_MISMATCH");return}
  a.forward(w,r,map[string]any{"op":"check-package","envelope":env})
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
 a:=&app{sha256.Sum256([]byte(value)),newAgent(socket,token),newRepositoryClient()}
 server:=&http.Server{Addr:bind,Handler:a,ReadHeaderTimeout:5*time.Second,ReadTimeout:10*time.Second,WriteTimeout:70*time.Second,IdleTimeout:30*time.Second,MaxHeaderBytes:8192}
 fmt.Println("AILAB Deployment Center listening on loopback");log.Fatal(server.ListenAndServe())
}

func matchesTag(payload,tag string)bool{
 raw,e:=base64.StdEncoding.Strict().DecodeString(payload);if e!=nil||len(raw)>maxRequest{return false}
 var m struct{Version string};return json.Unmarshal(raw,&m)==nil&&"v"+m.Version==tag
}
