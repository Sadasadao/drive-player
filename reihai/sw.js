// 礼拝フォロー - Service Worker
// 役割：アプリ本体（HTMLなど）をキャッシュして、電波が弱くても画面だけは開けるようにする
// ※ Drive Player（ひとつ上のフォルダ）とはキャッシュを分けている。消すのは自分のキャッシュの古い版だけ

const SHELL_CACHE = 'reihai-shell-v1';
const SHELL_FILES = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL_FILES)).catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('reihai-') && k !== SHELL_CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin || e.request.method !== 'GET') return;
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
});
