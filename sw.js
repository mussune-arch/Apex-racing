// APEX RACING — çevrimdışı önbellek (önce ağ, ağ yoksa önbellek)
// Her zaman en yeni sürüm ağdan gelir; internet yoksa son indirilen sürüm açılır.
const CACHE = 'apex-v1';
// sürüm notu: 2
self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !/^https?:/.test(req.url)) return;
  const u = new URL(req.url);
  // sadece oyunun kendi dosyaları ve kütüphane/yazı tipi CDN'leri; çok oyunculu sunucu vb. canlı istekler olduğu gibi geçer
  const CDN = ['cdn.jsdelivr.net', 'unpkg.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];
  if (u.origin !== self.location.origin && !CDN.includes(u.hostname)) return;
  // oyunun kendi dosyaları: tarayıcı önbelleğini atla (ETag ile doğrulanır) → yeni sürüm hemen gelir
  const net = u.origin === self.location.origin ? fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }) : fetch(req);
  e.respondWith(
    net.then(res => {
      if (res && (res.ok || res.type === 'opaque')) { const c = res.clone(); caches.open(CACHE).then(ca => ca.put(req, c)).catch(() => {}); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: u.origin === self.location.origin }).then(r => r || (req.mode === 'navigate' ? caches.match('./index.html', { ignoreSearch: true }) : undefined)).then(r => r || Response.error()))
  );
});
