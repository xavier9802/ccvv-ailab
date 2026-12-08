package main

import (
 "crypto/rand"
 "crypto/sha256"
 "crypto/subtle"
 "encoding/hex"
 "log"
 "net"
 "net/http"
 "strings"
 "sync"
 "time"
)
const sessionCookie="__Host-ailab-deploy"
const sessionLifetime=8*time.Hour
const attemptWindow=5*time.Minute
const maxAttempts=5
const maxSessions=64
const maxClients=4096

type attempt struct{count int; until time.Time}
type accessControl struct{
 mu sync.Mutex
 attempts map[string]attempt
 sessions map[[32]byte]time.Time
 global float64
 last time.Time
 slots chan struct{}
 now func()time.Time
}
func newAccessControl()*accessControl{return &accessControl{attempts:map[string]attempt{},sessions:map[[32]byte]time.Time{},global:30,last:time.Now(),slots:make(chan struct{},32),now:time.Now}}
func(c *accessControl) prune(now time.Time){
 for ip,a:=range c.attempts{if !now.Before(a.until){delete(c.attempts,ip)}}
 for k,until:=range c.sessions{if !now.Before(until){delete(c.sessions,k)}}
}
// Trust only the final address appended by the already peer-pinned Traefik.
// The gateway installer rejects insecure/trusted forwarded header settings.
func clientIP(r *http.Request)string{
 parts:=strings.Split(strings.Join(r.Header.Values("X-Forwarded-For"),","),",")
 ip:=net.ParseIP(strings.TrimSpace(parts[len(parts)-1]));if ip==nil{return "unknown"};return ip.String()
}
func(c *accessControl) admit(ip string)bool{
 c.mu.Lock();defer c.mu.Unlock();now:=c.now();c.prune(now)
 elapsed:=now.Sub(c.last).Seconds();if elapsed>0{c.global+=elapsed/2;if c.global>30{c.global=30};c.last=now}
 if c.global<1{return false};c.global--
 a,ok:=c.attempts[ip];if !ok{if len(c.attempts)>=maxClients{return false};a=attempt{0,now.Add(attemptWindow)}}
 if a.count>=maxAttempts{return false}
 a.count++;c.attempts[ip]=a;return true
}
func(c *accessControl) issue(ip string)(string,bool){
 var raw [32]byte;if _,e:=rand.Read(raw[:]);e!=nil{return "",false}
 value:=hex.EncodeToString(raw[:]);key:=sha256.Sum256([]byte(value))
 c.mu.Lock();defer c.mu.Unlock();now:=c.now();c.prune(now)
 if len(c.sessions)>=maxSessions{return "",false}
 c.sessions[key]=now.Add(sessionLifetime);delete(c.attempts,ip);return value,true
}
func sessionKey(r *http.Request)([32]byte,bool){
 var found string
 for _,cookie:=range r.Cookies(){if cookie.Name==sessionCookie{if found!=""||!digestRE.MatchString(cookie.Value){return [32]byte{},false};found=cookie.Value}}
 if found==""{return [32]byte{},false};return sha256.Sum256([]byte(found)),true
}
func(c *accessControl) valid(r *http.Request)bool{
 k,ok:=sessionKey(r);if !ok{return false}
 c.mu.Lock();defer c.mu.Unlock();now:=c.now();until,ok:=c.sessions[k];if !ok||!now.Before(until){delete(c.sessions,k);return false};return true
}
func(c *accessControl) revoke(r *http.Request){
 k,ok:=sessionKey(r);if !ok{return};c.mu.Lock();defer c.mu.Unlock();delete(c.sessions,k)
}
func setSession(w http.ResponseWriter,value string,age int){
 http.SetCookie(w,&http.Cookie{Name:sessionCookie,Value:value,Path:"/",Secure:true,HttpOnly:true,SameSite:http.SameSiteStrictMode,MaxAge:age})
}
func(a *app) publicAccess(w http.ResponseWriter,r *http.Request)bool{
 ip:=clientIP(r)
 if r.Method=="GET"{
  switch r.URL.Path{
  case "/style.css":a.asset(w,"web/style.css","text/css");return false
  case "/login.js":a.asset(w,"web/login.js","application/javascript");return false
  }
 }
 // Require the exact management origin and custom header before any mutation,
 // including login/logout; never accept credentials from another origin.
 if r.Method=="POST"&&(r.Header.Get("Origin")!=a.publicOrigin||r.Header.Get("X-AILAB-Deploy")!="1"){reply(w,403,"ORIGIN_FORBIDDEN");return false}
 if r.URL.Path=="/api/login"&&r.Method=="POST"{
  if !a.access.admit(ip){w.Header().Set("Retry-After","300");reply(w,429,"LOGIN_RATE_LIMITED");return false}
  if r.Header.Get("Content-Type")!="application/json"{reply(w,415,"JSON_REQUIRED");return false}
  raw,e:=readBound(r.Body,1024)
  var input struct{Username string;Password string}
  if e!=nil||strict(raw,&input)!=nil||len(input.Password)>128||len(input.Username)>64{reply(w,400,"INVALID_LOGIN");return false}
  actual:=sha256.Sum256([]byte(input.Password))
  valid:=subtle.ConstantTimeCompare(actual[:],a.secret[:])==1
  if input.Username!="admin"||!valid{log.Printf("access login_failed ip=%s",ip);reply(w,401,"INVALID_CREDENTIALS");return false}
  a.access.revoke(r)
  token,ok:=a.access.issue(ip);if !ok{reply(w,503,"SESSION_LIMIT");return false}
  setSession(w,token,int(sessionLifetime.Seconds()));log.Printf("access login_success ip=%s",ip);reply(w,200,"SIGNED_IN");return false
 }
 if !a.access.valid(r){
  if r.Method=="GET"&&r.URL.Path=="/"{a.asset(w,"web/login.html","text/html; charset=utf-8");return false}
  reply(w,401,"AUTH_REQUIRED");return false
 }
 if r.Method=="POST"&&r.URL.Path=="/api/logout"{a.access.revoke(r);setSession(w,"",-1);log.Printf("access logout ip=%s",ip);reply(w,200,"SIGNED_OUT");return false}
 if r.Method=="POST"{switch r.URL.Path{case "/api/apply","/api/rollback","/api/check/repository","/api/check/zip","/api/check/package","/api/check/ota","/api/check/adopt":log.Printf("access authenticated_request ip=%s operation=%s",ip,r.URL.Path)}}
 return true
}
