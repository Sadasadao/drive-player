// Drive Player - Service Worker
// 役割1: /stream/<fileId> へのリクエストに認証ヘッダーを付けて Google Drive から分割取得（Range対応）する
// 役割2: アプリ本体（HTMLなど）をキャッシュして、電波が弱くても画面だけは開けるようにする

const SHELL_CACHE = 'drive-player-shell-v11';
const SHELL_FILES = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png'];

let TOKEN = null;
let EXP = 0;

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL_FILES)).catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    // 同じサイトの別アプリ（reihai/）のキャッシュは消さない
    await Promise.all(keys.filter((k) => k.startsWith('drive-player-') && k !== SHELL_CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'token') { TOKEN = e.data.token || null; EXP = e.data.exp || 0; }
});

// トークンが無い・期限が近いときは、開いている画面に頼む（画面側が裏で更新して返してくれる）
async function getToken() {
  if (TOKEN && (!EXP || EXP - Date.now() > 60 * 1000)) return TOKEN;
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const c of clients) {
    const t = await new Promise((resolve) => {
      const ch = new MessageChannel();
      const timer = setTimeout(() => resolve(null), 10000);
      ch.port1.onmessage = (ev) => { clearTimeout(timer); resolve(ev.data || null); };
      c.postMessage({ type: 'need-token' }, [ch.port2]);
    });
    if (t && t.token) { TOKEN = t.token; EXP = t.exp || 0; return TOKEN; }
    if (typeof t === 'string') { TOKEN = t; EXP = 0; return t; }
  }
  return null;
}

async function notifyAuthExpired() {
  TOKEN = null;
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  clients.forEach((c) => c.postMessage({ type: 'auth-expired' }));
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/reihai/')) return;   // 礼拝フォロー（別アプリ）は自分のService Workerに任せる

  const m = url.pathname.match(/\/stream\/([^/]+)$/);
  if (m) {
    e.respondWith(stream(e.request, decodeURIComponent(m[1]), url));
    return;
  }

  // アプリ本体: ネット優先、ダメならキャッシュ
  if (e.request.method === 'GET') {
    e.respondWith(
      fetch(e.request, { cache: 'no-cache' })   // 更新したアプリがすぐ届くように毎回サーバーに確認
        .then((res) => {
          if (res.ok && url.pathname.match(/(\/|\.html|\.webmanifest|\.png)$/)) {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(e.request).then((r) => r || caches.match('./index.html')))
    );
  }
});

async function stream(req, id, url) {
  const size = Number(url.searchParams.get('size')) || 0;
  const type = url.searchParams.get('type') || 'application/octet-stream';
  const token = await getToken();
  if (!token) {
    notifyAuthExpired();
    return new Response('no token', { status: 401 });
  }

  const range = req.headers.get('range');
  const headers = { Authorization: 'Bearer ' + token };
  let start = 0;
  let end = size ? size - 1 : null;

  if (range) {
    const mm = /bytes=(\d*)-(\d*)/.exec(range);
    if (mm) {
      if (mm[1] === '' && mm[2] !== '') {
        // 末尾から n バイト
        start = Math.max(0, size - Number(mm[2]));
      } else {
        start = Number(mm[1] || 0);
        if (mm[2] !== '') end = size ? Math.min(Number(mm[2]), size - 1) : Number(mm[2]);
      }
    }
    if (size && start >= size) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    }
    headers.Range = `bytes=${start}-${end ?? ''}`;
  }

  let r;
  try {
    r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media`, { headers });
  } catch (err) {
    return new Response('network error', { status: 504 });
  }

  if (r.status === 401) {
    notifyAuthExpired();
    return new Response(null, { status: 401 });
  }
  if (!r.ok) return new Response(null, { status: r.status });

  const h = new Headers({ 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });

  if (range && size && r.status === 206) {
    h.set('Content-Range', `bytes ${start}-${end}/${size}`);
    h.set('Content-Length', String(end - start + 1));
    return new Response(r.body, { status: 206, headers: h });
  }
  if (size) h.set('Content-Length', String(size));
  return new Response(r.body, { status: 200, headers: h });
}
