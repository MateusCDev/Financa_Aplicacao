const scope=new URL(self.registration.scope)
const appCachePrefix='casa-em-dia:'+scope.pathname+':'
const version=appCachePrefix+'2ef478e612ff'
const homepage=scope.href
const files=['styles.css','app.js','app.webmanifest','icon-192.png','icon-512.png']
const resources=new Set([homepage,...files.map(file=>new URL(file,scope).href)])

self.addEventListener('install',event=>{
  event.waitUntil(caches.open(version).then(cache=>cache.addAll([...resources].map(url=>new Request(url,{redirect:'error',cache:'reload'})))).then(()=>self.skipWaiting()))
})

self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(
    keys.filter(key=>key.startsWith(appCachePrefix)&&key!==version).map(key=>caches.delete(key))
  )).then(()=>self.clients.claim()))
})

self.addEventListener('fetch',event=>{
  const {request}=event
  const url=new URL(request.url)
  if(request.method!=='GET'||url.origin!==scope.origin||!url.pathname.startsWith(scope.pathname))return
  if(request.mode==='navigate'&&(url.pathname===scope.pathname||url.pathname===scope.pathname+'index.html')){
    event.respondWith(fetch(request).catch(()=>caches.match(homepage)))
  }else if(resources.has(url.href)){
    event.respondWith(fetch(request).catch(()=>caches.match(url.href)))
  }
})
