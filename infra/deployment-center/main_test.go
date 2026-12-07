package main

import("context";"crypto/sha256";"encoding/json";"net/http";"net/http/httptest";"strings";"testing";"net/url";"encoding/base64")
type fakeAgent struct{last map[string]any}
func(f *fakeAgent)call(_ context.Context,m map[string]any)(int,[]byte,error){f.last=m;return 200,[]byte("{}"),nil}
type fakeRepo struct{env json.RawMessage}
func(f fakeRepo)fetch(context.Context,string)(json.RawMessage,error){return f.env,nil}
func request(t *testing.T,a *app,path,body string,auth,csrf bool)*httptest.ResponseRecorder{
 t.Helper();method:="POST";if body==""{method="GET"}
 r:=httptest.NewRequest(method,origin+path,strings.NewReader(body))
 if auth{r.SetBasicAuth("admin","secret")}
 if csrf{r.Header.Set("Origin",origin);r.Header.Set("X-AILAB-Deploy","1");r.Header.Set("Content-Type","application/json")}
 w:=httptest.NewRecorder();a.ServeHTTP(w,r);return w
}
func TestRoutes(t *testing.T){
 f:=&fakeAgent{};raw:=json.RawMessage(`{"keyId":"k","payload":"`+base64.StdEncoding.EncodeToString([]byte(`{"version":"0.5.1"}`))+`","signature":"s"}`)
 a:=&app{sha256.Sum256([]byte("secret")),f,fakeRepo{raw}}
 if w:=request(t,a,"/","",false,false);w.Code!=401{t.Fatal(w.Code)}
 if w:=request(t,a,"/api/apply",`{}`,true,false);w.Code!=403{t.Fatal(w.Code)}
 if w:=request(t,a,"/api/check/package",string(raw),true,true);w.Code!=200||f.last["op"]!="check-package"{t.Fatal(w.Code,f.last)}
 if w:=request(t,a,"/api/check/repository",`{"tag":"v0.5.1"}`,true,true);w.Code!=200||f.last["op"]!="check-package"{t.Fatal(w.Code)}
 if w:=request(t,a,"/api/check/repository",`{"tag":"v0.5.2"}`,true,true);w.Code!=409{t.Fatal(w.Code)}
 if w:=request(t,a,"/api/check/repository",`{"tag":"https://evil.invalid"}`,true,true);w.Code!=400{t.Fatal(w.Code)}
 if w:=request(t,a,"/api/apply",`{"digest":"`+strings.Repeat("a",64)+`"}`,true,true);w.Code!=200||f.last["op"]!="apply"{t.Fatal(w.Code)}
 if w:=request(t,a,"/api/check/package",`{"keyId":"a","keyId":"b","payload":"p","signature":"s"}`,true,true);w.Code!=400{t.Fatal(w.Code)}
 r:=httptest.NewRequest("GET","http://evil.invalid/api/status",nil);r.SetBasicAuth("admin","secret");w:=httptest.NewRecorder();a.ServeHTTP(w,r);if w.Code!=403{t.Fatal(w.Code)}
}
func TestRedirect(t *testing.T){for _,s:=range []string{"http://github.com/","https://127.0.0.1/","https://github.com:443/","https://github.com.evil.invalid/","https://a@github.com/"}{u,_:=url.Parse(s);if redirectPolicy(&http.Request{URL:u},nil)==nil{t.Fatal(s)}};u,_:=url.Parse("https://release-assets.githubusercontent.com/x");if redirectPolicy(&http.Request{URL:u},nil)!=nil{t.Fatal("approved redirect")}}
