package main

import (
 "crypto/sha256"
 "encoding/json"
 "net/http"
 "net/http/httptest"
 "strings"
 "testing"
 "time"
)
func TestPublicPasswordSession(t *testing.T){
 f:=&fakeAgent{};a:=&app{sha256.Sum256([]byte("secret")),f,fakeRepo{},"https://deploy.example","deploy.example","172.20.0.2",newAccessControl()}
 now:=time.Now();a.access.now=func()time.Time{return now}
 req:=func(method,path,body,from,ip string,cookie *http.Cookie,basic bool)*httptest.ResponseRecorder{
  r:=httptest.NewRequest(method,"https://deploy.example"+path,strings.NewReader(body));r.RemoteAddr="172.20.0.2:12345"
  r.Header.Set("X-Forwarded-Proto","https");r.Header.Set("X-Forwarded-For","203.0.113.254, "+ip)
  if method=="POST"{r.Header.Set("Origin",from);r.Header.Set("X-AILAB-Deploy","1");r.Header.Set("Content-Type","application/json")}
  if cookie!=nil{r.AddCookie(cookie)};if basic{r.SetBasicAuth("admin","secret")}
  w:=httptest.NewRecorder();a.ServeHTTP(w,r);return w
 }
 const site="https://deploy.example";const ip="192.0.2.1"
 login:=func(p,from,client string)*httptest.ResponseRecorder{b,_:=json.Marshal(map[string]string{"username":"admin","password":p});return req("POST","/api/login",string(b),from,client,nil,false)}
 if w:=req("GET","/","","",ip,nil,false);w.Code!=200||!strings.Contains(w.Body.String(),"id=\"login\""){t.Fatal("login page",w.Code)}
 if w:=req("GET","/api/status","","",ip,nil,true);w.Code!=401||w.Header().Get("WWW-Authenticate")!=""{t.Fatal("public basic",w.Code)}
 if w:=login("secret","https://evil.example",ip);w.Code!=403{t.Fatal("login CSRF",w.Code)}
 if w:=req("POST","/api/apply","{}",site,ip,nil,false);w.Code!=401||f.last!=nil{t.Fatal("unauthenticated mutation",w.Code)}
 for i:=0;i<maxAttempts;i++{if w:=login("bad",site,ip);w.Code!=401{t.Fatal("bad password",w.Code)}}
 if w:=login("secret",site,ip);w.Code!=429||w.Header().Get("Retry-After")==""{t.Fatal("throttle",w.Code)}
 // Another real client is not bound to the previous address, and a forged
 // leading forwarded address never overrides the pinned proxy's final one.
 w:=login("secret",site,"192.0.2.2");if w.Code!=200{t.Fatal("other client login",w.Code)}
 cookies:=w.Result().Cookies();if len(cookies)!=1{t.Fatal("missing cookie")};c:=cookies[0]
 if c.Name!=sessionCookie||!c.Secure||!c.HttpOnly||c.SameSite!=http.SameSiteStrictMode||c.Domain!=""||c.Path!="/"||c.MaxAge!=int(sessionLifetime.Seconds())||!digestRE.MatchString(c.Value){t.Fatal("cookie security")}
 if w:=req("GET","/api/status","","","192.0.2.3",c,false);w.Code!=200||f.last["op"]!="status"{t.Fatal("mobile network",w.Code)}
 if w:=req("POST","/api/check/ota","{}","https://evil.example",ip,c,false);w.Code!=403{t.Fatal("CSRF",w.Code)}
 if w:=req("POST","/api/logout","{}",site,ip,c,false);w.Code!=200||w.Result().Cookies()[0].MaxAge>=0{t.Fatal("logout",w.Code)}
 if w:=req("GET","/api/status","","",ip,c,false);w.Code!=401{t.Fatal("revocation",w.Code)}
 now=now.Add(attemptWindow+time.Second)
 w=login("secret",site,ip);if w.Code!=200{t.Fatal("throttle expiry",w.Code)}
 c=w.Result().Cookies()[0];now=now.Add(sessionLifetime+time.Second)
 if w:=req("GET","/api/status","","",ip,c,false);w.Code!=401{t.Fatal("session expiry",w.Code)}
}
func TestGlobalThrottleAndBoundedSessions(t *testing.T){
 c:=newAccessControl();now:=time.Now();c.now=func()time.Time{return now}
 for i:=0;i<30;i++{if !c.admit(string(rune('a'+i))){t.Fatal("early global limit",i)}}
 if c.admit("other"){t.Fatal("distributed limit")}
 now=now.Add(2*time.Second);if !c.admit("other"){t.Fatal("refill")}
 for i:=0;i<maxSessions;i++{if _,ok:=c.issue("other");!ok{t.Fatal("early session limit",i)}}
 if _,ok:=c.issue("other");ok{t.Fatal("unbounded sessions")}
 now=now.Add(sessionLifetime+time.Second);if _,ok:=c.issue("other");!ok{t.Fatal("expired session cleanup")}
}
