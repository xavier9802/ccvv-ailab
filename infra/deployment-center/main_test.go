package main

import("archive/zip";"bytes";"context";"crypto/sha256";"net/http";"net/http/httptest";"strings";"testing";"net/url";"encoding/json";"encoding/base64")
type fakeAgent struct{last map[string]any}
func(f *fakeAgent)call(_ context.Context,m map[string]any)(int,[]byte,error){f.last=m;return 200,[]byte("{}"),nil}
type fakeRepo struct{p directPackage}
func(f fakeRepo)fetch(context.Context,string)(directPackage,error){return f.p,nil}
func request(t *testing.T,a *app,path,body string,auth,csrf bool)*httptest.ResponseRecorder{
 t.Helper();method:="POST";if body==""{method="GET"}
 r:=httptest.NewRequest(method,origin+path,strings.NewReader(body))
 if auth{r.SetBasicAuth("admin","secret")}
 if csrf{r.Header.Set("Origin",origin);r.Header.Set("X-AILAB-Deploy","1");r.Header.Set("Content-Type","application/json")}
 w:=httptest.NewRecorder();a.ServeHTTP(w,r);return w
}
func fixtureZip(t *testing.T,files map[string]string)[]byte{
 t.Helper();var b bytes.Buffer;w:=zip.NewWriter(&b)
 for n,s:=range files{f,e:=w.Create(n);if e!=nil{t.Fatal(e)};if _,e=f.Write([]byte(s));e!=nil{t.Fatal(e)}}
 if e:=w.Close();e!=nil{t.Fatal(e)};return b.Bytes()
}
func TestPackage(t *testing.T){
 raw,_:=json.Marshal(descriptorIdentity{strings.Repeat("a",40),"123-1"});files:=map[string]string{"deployment.json":string(raw),"attestation.jsonl":"fixture"}
 z:=fixtureZip(t,files);p,id,e:=decodePackage(z);if e!=nil||id.Run!="123-1"||p.Descriptor!=base64.StdEncoding.EncodeToString(raw){t.Fatal(id,e)}
 files["../shell.sh"]="no";if _,_,e:=decodePackage(fixtureZip(t,files));e==nil{t.Fatal("path accepted")}
 delete(files,"../shell.sh");files["attestation.jsonl"]=strings.Repeat("a",128*1024+1);if _,_,e:=decodePackage(fixtureZip(t,files));e==nil{t.Fatal("large entry accepted")}
}
func TestRoutes(t *testing.T){
 f:=&fakeAgent{};a:=&app{sha256.Sum256([]byte("secret")),f,fakeRepo{directPackage{"fixture","fixture"}},origin,bind,"",nil}
 if w:=request(t,a,"/","",false,false);w.Code!=401{t.Fatal(w.Code)}
 if w:=request(t,a,"/api/apply","{}",true,false);w.Code!=403{t.Fatal(w.Code)}
 if w:=request(t,a,"/api/check/package", "{\"keyId\":\"k\",\"payload\":\"p\",\"signature\":\"s\"}",true,true);w.Code!=200||f.last["op"]!="check-package"{t.Fatal(w.Code,f.last)}
 if w:=request(t,a,"/api/check/repository","{\"commit\":\"main\"}",true,true);w.Code!=200||f.last["op"]!="check-direct"{t.Fatal(w.Code,f.last)}
 if w:=request(t,a,"/api/check/repository","{\"commit\":\"https://evil.invalid\"}",true,true);w.Code!=400{t.Fatal(w.Code)}
 if w:=request(t,a,"/api/apply","{\"digest\":\""+strings.Repeat("a",64)+"\"}",true,true);w.Code!=200||f.last["op"]!="apply"{t.Fatal(w.Code)}
 if w:=request(t,a,"/api/check/package","{\"keyId\":\"a\",\"keyId\":\"b\",\"payload\":\"p\",\"signature\":\"s\"}",true,true);w.Code!=400{t.Fatal(w.Code)}
 r:=httptest.NewRequest("GET","http://evil.invalid/api/status",nil);r.SetBasicAuth("admin","secret");w:=httptest.NewRecorder();a.ServeHTTP(w,r);if w.Code!=403{t.Fatal(w.Code)}
 raw,_:=json.Marshal(descriptorIdentity{strings.Repeat("a",40),"123-1"});z:=fixtureZip(t,map[string]string{"deployment.json":string(raw),"attestation.jsonl":"fixture"})
 r=httptest.NewRequest("POST",origin+"/api/check/zip",bytes.NewReader(z));r.SetBasicAuth("admin","secret");r.Header.Set("Origin",origin);r.Header.Set("X-AILAB-Deploy","1");r.Header.Set("Content-Type","application/zip");w=httptest.NewRecorder();a.ServeHTTP(w,r);if w.Code!=200||f.last["op"]!="check-direct"{t.Fatal(w.Code,f.last)}
}
func TestProxyIsolation(t *testing.T){
 f:=&fakeAgent{};a:=&app{sha256.Sum256([]byte("secret")),f,fakeRepo{},"https://deploy.example","deploy.example","172.20.0.2",newAccessControl()}
 token,_:=a.access.issue("192.0.2.1")
 makeRequest:=func(peer,host,proto,origin string)*httptest.ResponseRecorder{
  r:=httptest.NewRequest("POST","https://"+host+"/api/check/ota",strings.NewReader("{}"))
  r.RemoteAddr=peer+":12345";r.AddCookie(&http.Cookie{Name:sessionCookie,Value:token});r.Header.Set("X-Forwarded-Proto",proto);r.Header.Set("Origin",origin);r.Header.Set("X-AILAB-Deploy","1");r.Header.Set("Content-Type","application/json")
  w:=httptest.NewRecorder();a.ServeHTTP(w,r);return w
 }
 if w:=makeRequest("172.20.0.3","deploy.example","https","https://deploy.example");w.Code!=403{t.Fatal("other container",w.Code)}
 if w:=makeRequest("172.20.0.2","deploy.example","http","https://deploy.example");w.Code!=403{t.Fatal("insecure proxy",w.Code)}
 if w:=makeRequest("172.20.0.2","ailab.example","https","https://ailab.example");w.Code!=403{t.Fatal("shared host",w.Code)}
 if w:=makeRequest("172.20.0.2","deploy.example","https","https://ailab.example");w.Code!=403{t.Fatal("shared origin",w.Code)}
 if w:=makeRequest("172.20.0.2","deploy.example","https","https://deploy.example");w.Code!=200||f.last["op"]!="check"{t.Fatal(w.Code,f.last)}
}
func TestRedirect(t *testing.T){for _,s:=range []string{"http://github.com/","https://127.0.0.1/","https://github.com:443/","https://github.com.evil.invalid/","https://a@github.com/"}{u,_:=url.Parse(s);if redirectPolicy(&http.Request{URL:u},nil)==nil{t.Fatal(s)}};u,_:=url.Parse("https://release-assets.githubusercontent.com/x");r:=&http.Request{URL:u,Header:http.Header{"Authorization":[]string{"Bearer secret"}}};if redirectPolicy(r,nil)!=nil||r.Header.Get("Authorization")!=""{t.Fatal("redirect credential")}}
