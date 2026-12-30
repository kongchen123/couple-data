/* 情侣小站 Service Worker：离线可用 + 秒开 + Web Push
   策略：
   - 页面导航：网络优先，但最多等 1.2 秒；超时立刻回落缓存（秒开），网络版到了后台更新缓存
   - 图标/manifest 等静态资源：缓存优先，后台静默更新
   - 跨域请求（GitHub API、情话接口、照片）：完全不拦截，避免缓存脏数据
   - push 事件：显示通知（iOS 要求必须立即 showNotification，否则收回推送权限）
   - notificationclick：优先聚焦已打开的同源窗口，否则新开 */
// 改 index.html 时务必同步改这里：否则老设备会继续跑缓存里的旧页面，
// 表象是「数据不见了」（新旧版存储键不同），极易被误判成数据损坏。
const VERSION = 'v-95d49958feff';
const CACHE = 'couple-shell-' + VERSION;
// 图标 / iOS 启动图这类不随版本变化的大图片单独放常驻缓存：每个版本安装时只补缺失的，
// 不再强制重下（否则每次更新都要重拉 8 张大图 + 3 个图标，更新明显变慢）。
// 换图时必须把版本号 +1（v1 → v2），否则老设备会一直用旧图。
const STATIC_CACHE = 'couple-static-v1';
// 页面壳与代码：每次版本安装都重新下载（cache: 'reload' 绕过 HTTP 缓存）
const SHELL = ['./', './index.html', './styles.css', './manifest.webmanifest',
  './schema.js', './lunar.js', './lightbox.js', './period.js',
  // 2026-12 重构：内联脚本外置并按页面切分（加载顺序与 index.html 一致；core 在 lightbox 前，tl-actions 在 period 前）
  './js/core.js', './js/sync.js', './js/home.js', './js/timeline.js', './js/interact.js', './js/compose.js', './js/place.js', './js/exif.js',
  './js/tl-actions.js', './js/summary-bin.js', './js/wishes.js', './js/voice.js', './js/workouts.js',
  './js/settings.js', './js/push.js', './js/routes.js', './js/keyboard.js'];
// 不随版本变化的大图片：首次安装写入 STATIC_CACHE，之后版本复用
const STATIC_ASSETS = ['./icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png',
  './icons/splash-1170x2532.png', './icons/splash-1179x2556.png', './icons/splash-1284x2778.png',
  './icons/splash-1290x2796.png', './icons/splash-1125x2436.png', './icons/splash-828x1792.png',
  './icons/splash-1242x2688.png'];

// 单个预缓存请求最多等 15 秒：网络挂住/一张图超时也不拖住 skipWaiting 和更新切换
const PRECACHE_TIMEOUT_MS = 15000;
function addWithTimeout(cache, url, opts) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => { if (!settled) { settled = true; clearTimeout(timer); resolve(); } };
    const timer = setTimeout(finish, PRECACHE_TIMEOUT_MS);
    try {
      cache.add(new Request(url, opts)).then(finish, finish);
    } catch (_) { finish(); }
  });
}

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const shell = await caches.open(CACHE);
    const statics = await caches.open(STATIC_CACHE);
    await Promise.all([
      ...SHELL.map((u) => addWithTimeout(shell, u, { cache: 'reload' })),
      ...STATIC_ASSETS.map(async (u) => {
        // 已有的图标/启动图不再重下；缺失的（首次安装）才拉取
        if (await statics.match(u)) return;
        await addWithTimeout(statics, u, { cache: 'reload' });
      }),
    ]);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) =>
        (k.startsWith('couple-shell-') && k !== CACHE) ||
        (k.startsWith('couple-static-') && k !== STATIC_CACHE)
      ).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// 页面问版本号（设置 → 数据与备份 → 构建版本展示用）
self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'get-version' && e.source) {
    e.source.postMessage({ type: 'version', v: VERSION });
  }
});

const isPage = (req, url) =>
  req.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('/index.html') || url.pathname.endsWith('/');

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (_) { return; }
  if (url.origin !== self.location.origin) return; // 跨域一律走网络，不缓存 API 数据

  if (isPage(req, url)) {
    // 页面导航：网络优先，但只等 1.2 秒 —— 国内访问 github.io 慢时，纯网络优先会让
    // 首屏干等转圈 1~3 秒甚至更久。这里超时立刻用本地缓存（秒开），网络版回来后在
    // 后台写入缓存（下次打开即最新）；数据层有独立的同步兜底，页面壳旧一版无碍。
    const PAGE_NET_TIMEOUT = 1200;
    const offlineFallback = () => new Response('<!doctype html><meta charset="utf-8"><title>情侣小站</title><body style="font-family:sans-serif;padding:40px;text-align:center;color:#a08a92">离线中，且暂无本地缓存<br><br>请联网后重新打开</body>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    e.respondWith(new Promise((resolve) => {
      let settled = false;
      const useCached = () => {
        if (settled) return;
        settled = true;
        Promise.resolve(caches.match('./index.html'))
          .then((hit) => hit || caches.match('./'))
          .then((hit) => resolve(hit || offlineFallback()))
          .catch(() => resolve(offlineFallback()));
      };
      const timer = setTimeout(useCached, PAGE_NET_TIMEOUT);
      fetch(req)
        .then((r) => {
          if (r) {
            const cp = r.clone();
            caches.open(CACHE).then((c) => c.put('./index.html', cp)).catch(() => {});
          }
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(r);
        })
        .catch(() => {
          clearTimeout(timer);
          useCached();
        });
    }));
    return;
  }

  e.respondWith(
    caches.match(req).then((hit) => {
      if (hit) {
        // 缓存命中走后台更新，下次打开即最新
        fetch(req).then((r) => { if (r && r.ok) caches.open(CACHE).then((c) => c.put(req, r.clone())); }).catch(() => {});
        return hit;
      }
      return fetch(req).then((r) => {
        if (r && r.ok) { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(req, cp)).catch(() => {}); }
        return r;
      });
    })
  );
});

/* ================= Web Push ================= */
// iOS 要求：收到 push 必须立即展示通知，否则 Safari 会撤销该站点的推送权限。
// 因此这里同步拿到数据就 showNotification，不做任何异步等待。
// 把任意 URL 归一化成「相对 scope 的路径」。
// iOS 上给 openWindow 传绝对 URL 会被当成外部链接路由到 Safari，
// 传 scope 内的相对路径才有机会唤醒主屏 Web App。
function toScopeRelative(raw) {
  const fallback = './';
  if (!raw) return fallback;
  try {
    const scope = self.registration.scope; // https://host/couple-data/
    const base = new URL(scope);
    const u = new URL(raw, scope);
    if (u.origin !== base.origin) return fallback;
    if (u.pathname.indexOf(base.pathname) !== 0) return fallback;
    const rest = u.pathname.slice(base.pathname.length) + u.search + u.hash;
    return rest ? './' + rest : fallback;
  } catch (_) {
    return fallback;
  }
}

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = {}; }
  const title = d.title || 'TA 更新了小站 ❤';
  const body = d.body || '点开看看有什么新内容';
  const target = toScopeRelative(d.url);
  const opts = {
    body,
    icon: './icons/icon-192.png',
    // iOS 上 notification.data 偶发丢失，tag 反而可靠；
    // 同时 tag 相同会覆盖旧通知，正好只保留最新一条。
    tag: d.tag || 'couple-update',
    renotify: true,
    data: {
      url: target,
      // 兜底：万一只剩 tag 可用，从 tag 里也能取回目标地址
      urlFromTag: target,
    },
  };
  e.waitUntil(self.registration.showNotification(title, opts));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();

  // iOS 上不调 preventDefault 的话，系统会用自己的方式处理点击
  // （往往直接丢给 Safari），导致主屏 Web App 收不到这次导航。
  if (e.preventDefault) e.preventDefault();

  // iOS 上 notification.data 可能拿不到，三级兜底
  const data = e.notification.data || {};
  const target = toScopeRelative(
    data.url ||
    (e.notification.tag && e.notification.tag.indexOf('./') === 0 ? e.notification.tag : null) ||
    './'
  );

  e.waitUntil(
    (async () => {
      const scope = self.registration.scope;
      let all = [];
      try {
        all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      } catch (_) { all = []; }

      // 优先复用已在运行的同源窗口（主屏 Web App 或已开的标签页）
      for (const c of all) {
        if (c.url.indexOf(scope) !== 0 && c.url.indexOf(self.location.origin) !== 0) continue;
        try {
          // 顺序很关键：先 navigate 再 focus。
          // iOS 上先 focus 会让后续 navigate 丢失，这是已知的 WebKit 行为。
          if (c.navigate && target !== './') await c.navigate(target);
          if ('focus' in c) await c.focus();
          return;
        } catch (_) { /* 换下一个 client 继续试 */ }
      }

      // 没有已运行窗口：用相对路径请求打开。
      // scope 内的相对路径才有机会被 iOS 路由进主屏 Web App；
      // 绝对 URL 会被当成外部链接交给默认浏览器。
      if (self.clients.openWindow) {
        try { await self.clients.openWindow(target); } catch (_) {
          try { await self.clients.openWindow('./'); } catch (_) {}
        }
      }
    })()
  );
});

// iOS 在部分情况下会先发 pushsubscriptionchange，这里仅记录，具体重订阅由页面下次打开时补
self.addEventListener('pushsubscriptionchange', (e) => {
  e.waitUntil(Promise.resolve());
});
