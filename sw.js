// 旧版离线缓存清理：注销自身并清空缓存，然后让页面跳转到新网址
self.addEventListener('install', function(e){ self.skipWaiting(); });
self.addEventListener('activate', function(e){
  e.waitUntil((async function(){
    try { var ks = await caches.keys(); await Promise.all(ks.map(function(k){ return caches.delete(k); })); } catch(err) {}
    try { await self.registration.unregister(); } catch(err) {}
    try { var cs = await self.clients.matchAll({type:'window'}); cs.forEach(function(c){ c.navigate('https://obgyn-yikao.fuchanyikao.workers.dev/'); }); } catch(err) {}
  })());
});
