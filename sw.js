/* 流量消耗器 · 本地缓存 Service Worker
   仅缓存本站同源框架资源，不拦截任何跨域测速流量。 */
var VERSION = 'tc-shell-v4';
var CACHE = 'tc-cache-' + VERSION;
var ROOT_URL = new URL('./', self.location).href;
var SHELL_URL = new URL('./index.html', self.location).href;
var SHELL = [ROOT_URL, SHELL_URL];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return Promise.all(SHELL.map(function (url) {
        return cache.add(url).catch(function () {});
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key.indexOf('tc-cache-') === 0 && key !== CACHE) return caches.delete(key);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

function saveShell(cache, response) {
  if (!response || !response.ok || response.status === 206) return;
  cache.put(ROOT_URL, response.clone()).catch(function () {});
  cache.put(SHELL_URL, response.clone()).catch(function () {});
}

function saveOne(cache, request, response) {
  if (!response || !response.ok || response.status === 206) return;
  cache.put(request, response.clone()).catch(function () {});
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;
  if (request.headers.has('range')) return;

  var url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === new URL('./sw.js', self.location).pathname) return;

  if (request.mode === 'navigate') {
    var network = fetch(request, { cache: 'no-cache' }).then(function (response) {
      return caches.open(CACHE).then(function (cache) {
        saveShell(cache, response);
        return response;
      });
    });
    event.waitUntil(network.catch(function () {}));
    event.respondWith((async function () {
      var cache = await caches.open(CACHE);
      var cached = await cache.match(request, { ignoreSearch: true });
      if (!cached) cached = await cache.match(SHELL_URL);
      if (!cached) cached = await cache.match(ROOT_URL);
      if (cached) return cached;
      try {
        return await network;
      } catch (e) {
        return new Response('<!doctype html><meta charset="utf-8"><title>暂时离线</title><body style="font:14px/1.6 system-ui;padding:32px;color:#334155"><h1 style="font-size:18px">暂时无法加载</h1><p>本页尚未缓存，请联网后再打开一次。</p></body>', {
          status: 503,
          headers: { 'Content-Type': 'text/html; charset=utf-8' }
        });
      }
    })());
    return;
  }

  var update = fetch(request).then(function (response) {
    return caches.open(CACHE).then(function (cache) {
      saveOne(cache, request, response);
      return response;
    });
  });
  event.waitUntil(update.catch(function () {}));

  event.respondWith((async function () {
    var cache = await caches.open(CACHE);
    var cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;
    try {
      return await update;
    } catch (e) {
      return new Response('', { status: 504, statusText: 'Offline' });
    }
  })());
});
