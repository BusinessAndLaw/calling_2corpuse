const name='mobile-bells-shell-v2';
const files=['./','index.html','player.js','style.css'].map(p=>new URL(p,self.registration.scope).href);
self.oninstall=e=>e.waitUntil(caches.open(name).then(c=>c.addAll(files)).then(()=>self.skipWaiting()));
self.onactivate=e=>e.waitUntil(self.clients.claim());
self.onfetch=e=>{
  if(!files.includes(e.request.url))return;
  e.respondWith((async()=>{
    const c=await caches.open(name);
    try{const r=await fetch(e.request,{cache:"no-cache",signal:AbortSignal.timeout(3500)});if(r.ok){await c.put(e.request,r.clone());return r}}catch{}
    return await c.match(e.request)||new Response('Offline',{status:503});
  })());
};
