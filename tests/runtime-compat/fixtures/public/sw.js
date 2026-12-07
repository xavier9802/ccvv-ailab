const scope='/apps/notes/',cacheName='ailab-fixture-notes-v1',offline=scope+'runtime-offline.html';
self.addEventListener('install',e=>e.waitUntil(caches.open(cacheName).then(c=>c.add(offline)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method==='GET'&&u.origin===self.location.origin&&u.pathname===offline)e.respondWith(caches.open(cacheName).then(c=>c.match(offline)).then(r=>r||fetch(e.request)));});
