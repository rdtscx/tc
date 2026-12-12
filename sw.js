/* 流量消耗器 · 本地缓存 Service Worker
   目标：用户在线打开过一次后，断网仍可打开应用框架、查看
   自定义源/历史/设置等本地数据（这些数据存于 localStorage，不依赖网络）。
   策略：
   - 同源导航与静态资源：network-first，在线取最新并写缓存，离线回退缓存；
   - 跨域字体/样式/脚本等框架依赖：stale-while-revalidate，首次访问后离线可用；
   - 测速/下载/Range/视频/图片等大流量请求一律不拦截、不缓存，避免污染流量统计与缓存容量。 */
var VERSION = 'tc-shell-v24';
var CACHE = 'tc-cache-' + VERSION;
var ROOT_URL = new URL('./', self.location).href;
var SHELL_URL = new URL('./index.html', self.location).href;
var VERSION_URL = new URL('./version.json', self.location).href;
var SHELL = [ROOT_URL, SHELL_URL, new URL('./sources.js', self.location).href];

// 仅缓存体积小、属于页面框架的跨域资源类型；测速文件/视频/图片/下载不在此列
var CROSS_STATIC_DEST = { style: 1, font: 1, script: 1 };

var OFFLINE_HTML = '<!doctype html><meta charset="utf-8"><title>暂时离线</title>' +
  '<body style="font:14px/1.6 system-ui;padding:32px;color:#334155">' +
  '<h1 style="font-size:18px">暂时无法加载</h1>' +
  '<p>当前网络不可用，且本地尚未缓存该页面，请联网后再打开一次。</p></body>';

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      // 预缓存应用外壳；version.json 仅作运行时 network-first 缓存，失败不阻塞安装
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

function putCache(cache, request, response, isNavigation) {
  if (!response || !response.ok || response.status === 206) return;
  cache.put(request, response.clone()).catch(function () {});
  // 导航请求同时写入无 query 的根地址与 index.html 别名，便于离线回退
  if (isNavigation) {
    cache.put(ROOT_URL, response.clone()).catch(function () {});
    cache.put(SHELL_URL, response.clone()).catch(function () {});
  }
}

function isVersionRequest(url) {
  return url.pathname === new URL('./version.json', self.location).pathname;
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;
  if (request.headers.has('range')) return; // 分片测速/下载直接放行

  var url = new URL(request.url);
  var isNavigation = request.mode === 'navigate';

  // 跨域：仅缓存字体/样式/脚本这类框架依赖，且不缓存下载类响应
  if (url.origin !== self.location.origin) {
    if (!CROSS_STATIC_DEST[request.destination]) return;
    event.respondWith((async function () {
      var cache = await caches.open(CACHE);
      var cached = await cache.match(request);
      var network = fetch(request).then(function (response) {
        if (response && (response.ok || response.type === 'opaque')) {
          cache.put(request, response.clone()).catch(function () {});
        }
        return response;
      }).catch(function () { return null; });
      // 有缓存先返回（离线也能用），后台静默更新
      if (cached) {
        network.catch(function () {});
        return cached;
      }
      var response = await network;
      if (response) return response;
      return new Response('', { status: 504, statusText: 'Offline' });
    })());
    return;
  }

  // 同源：sw.js 自身不缓存（保证更新检测实时）；版本检查在线取最新并留一份缓存，
  // 离线回退缓存或返回空对象，避免 respondWith(undefined) 导致请求报错。
  if (url.pathname === new URL('./sw.js', self.location).pathname) return;
  if (isVersionRequest(url)) {
    event.respondWith(fetch(request, { cache: 'no-store' }).then(function (response) {
      if (response && response.ok) {
        caches.open(CACHE).then(function (cache) {
          cache.put(VERSION_URL, response.clone()).catch(function () {});
        }).catch(function () {});
      }
      return response;
    }).catch(function () {
      return caches.match(VERSION_URL).then(function (cached) {
        return cached || new Response('{}', {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8' }
        });
      });
    }));
    return;
  }

  event.respondWith((async function () {
    try {
      // 在线：网络优先，拿到最新响应后异步写入缓存
      var response = await fetch(request, { cache: 'no-cache' });
      caches.open(CACHE).then(function (cache) {
        putCache(cache, request, response, isNavigation);
      }).catch(function () {});
      return response;
    } catch (networkError) {
      // 离线或网络失败：回退缓存
      var cache = await caches.open(CACHE);
      var cached = await cache.match(request, { ignoreSearch: true });
      if (cached) return cached;

      if (isNavigation) {
        cached = await cache.match(SHELL_URL);
        if (!cached) cached = await cache.match(ROOT_URL);
        if (cached) return cached;
        return new Response(OFFLINE_HTML, {
          status: 503,
          headers: { 'Content-Type': 'text/html; charset=utf-8' }
        });
      }

      return new Response('', { status: 504, statusText: 'Offline' });
    }
  })());
});
