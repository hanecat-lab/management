// ランチャーの棚を、圏外でも開けるようにする。launcher.html だけを受け持ち、ほかのアプリの動きには関わらない。
// 棚はまずネットから取り、3秒で返らない時だけ控えを出す（古い版が残らないように）。届いた分は次回のために控える
const CACHE = 'launcher-shell-v1', ICONS = 'launcher-icons-v1', WAIT_MS = 3000;
const PAGE = new URL('./launcher.html', self.location.href).href;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.add(new Request(PAGE, { cache: 'no-cache' }))).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener('activate', e => {   // 消すのは、自分の古い控えだけ（保存場所はほかのアプリの sw.js と共用）
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('launcher-') && k !== CACHE && k !== ICONS).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

async function page(e) {
  const c = await caches.open(CACHE), kept = await c.match(PAGE);
  const net = fetch(e.request).then(r => { if (r.ok) e.waitUntil(c.put(PAGE, r.clone()).catch(() => {})); return r; });
  if (!kept) return net;
  const got = net.catch(() => null);
  e.waitUntil(got);
  const first = await Promise.race([got, new Promise(r => setTimeout(r, WAIT_MS, null))]);
  return first && first.ok ? first : kept;
}
async function icon(e) {   // アイコンは控えを先に出し、裏で新しくする
  const c = await caches.open(ICONS), kept = await c.match(e.request);
  const net = fetch(e.request).then(r => { if (r.ok) e.waitUntil(c.put(e.request, r.clone()).catch(() => {})); return r; });
  if (!kept) return net;
  e.waitUntil(net.catch(() => {}));
  return kept;
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return;
  if (e.request.mode === 'navigate' && u.origin + u.pathname === PAGE) e.respondWith(page(e));
  else if (e.request.destination === 'image') e.respondWith(icon(e));
});
