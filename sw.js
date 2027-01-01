// Patch 2.1.0: atomic versioned JavaScript and network-first navigation.
const CACHE = 'laufplan-2.1.0';
const FILES = ['./','index.html','start.html','style-2.1.0.css','manifest.webmanifest','icons/icon-180.png','icons/icon-192.png','icons/icon-512.png','start-check-2.1.0.js','laufcoach-2.1.0.js'];
self.addEventListener('install', e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:'reload'})))).then(()=>self.skipWaiting())));
self.addEventListener('message',e=>{if(e.data==='APPLY_UPDATE')self.skipWaiting();});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('laufplan-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
 if(e.request.method!=='GET'||new URL(e.request.url).origin!==location.origin)return;
 e.respondWith((async()=>{
  const c=await caches.open(CACHE);
  if(e.request.mode==='navigate'){
   try{const r=await fetch(e.request,{cache:'no-store'});if(r.ok)return r;}catch{}
   return await c.match(e.request,{ignoreSearch:true}) || await c.match('index.html') || Response.error();
  }
  return await c.match(e.request) || fetch(e.request);
 })());
});
