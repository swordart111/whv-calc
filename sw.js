// ==========================================================================
// WHV 生存计算器 · Service Worker（离线缓存）
// 策略：应用外壳与静态资源「缓存优先 + 后台更新」（stale-while-revalidate）。
//   - 命中缓存立即返回；同时后台 fetch 最新版本并回写缓存，下次打开即更新。
//   - 断网时从缓存返回，应用完整可用。
// 注意：Service Worker 仅在 https://（含 localhost）下注册，file:// 双击时不生效。
// ==========================================================================

const CACHE_NAME = "whv-calc-v1";
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./manifest.webmanifest",
  "./js/calc.js",
  "./js/store.js",
  "./js/ui.js",
  "./data/rate.js",
  "./data/config.js"
];

// 安装：预缓存应用外壳与核心资源，随后接管页面
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

// 激活：清理旧版本缓存
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

// 抓取：缓存优先 + 后台更新
// 仅处理同源 GET 请求；非 GET、跨域、非 http(s) 直接放行。
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.protocol !== "http:" && url.protocol !== "https:") return;

  event.respondWith(
    caches.match(req).then((cached) => {
      // 后台更新：无论是否命中缓存，都尝试拉取最新并回写（导航请求除外，避免重复）
      const network = fetch(req).then((resp) => {
        if (resp && resp.status === 200) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return resp;
      }).catch(() => cached); // 断网时回退缓存

      // 有缓存则立即返回缓存；无缓存则等网络
      return cached || network;
    })
  );
});
