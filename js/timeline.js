'use strict';
/* ================= 时间线 ================= */
let pendingPhotos = [], uploading = false; // 待上传照片：[{ dataUrl, w, h }]，最多 9 张
/* ---------- 通用 Blob 持久缓存工厂：IndexedDB 存 Blob，照片/语音共用同一套实现 ----------
   open 永不回调（部分 WebView / 隐私模式）时 1.5s 超时降级为 null，调用方直接走网络 */
function createBlobStore(dbName, label) {
  const STORE = 'blobs';
  let dbPromise = null, dbDisabled = false;
  function openDb() {
    if (dbPromise) return dbPromise;
    if (dbDisabled) return Promise.resolve(null);
    dbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('IndexedDB 不可用')); return; }
      let settled = false;
      const fail = (e) => { if (!settled) { settled = true; reject(e); } };
      const timer = setTimeout(() => { dbDisabled = true; fail(new Error('IndexedDB 超时')); }, 1500);
      try {
        const req = indexedDB.open(dbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
        };
        req.onsuccess = () => { clearTimeout(timer); if (!settled) { settled = true; resolve(req.result); } };
        req.onerror = () => { clearTimeout(timer); fail(req.error); };
        req.onblocked = () => { clearTimeout(timer); fail(new Error('IndexedDB 被阻塞')); };
      } catch (e) { clearTimeout(timer); fail(e); }
    }).catch(e => { console.warn(label + '缓存不可用：', e); return null; });
    return dbPromise;
  }
  return {
    async get(path) {
      const db = await openDb(); if (!db) return null;
      return new Promise(res => {
        try {
          const r = db.transaction(STORE, 'readonly').objectStore(STORE).get(path);
          r.onsuccess = () => { const v = r.result; res(v ? (v.blob || v) : null); };
          r.onerror = () => res(null);
        } catch (e) { res(null); }
      });
    },
    async put(path, blob) {
      const db = await openDb(); if (!db) return false;
      return new Promise(res => {
        try {
          const r = db.transaction(STORE, 'readwrite').objectStore(STORE).put({ blob, savedAt: Date.now() }, path);
          r.onsuccess = () => res(true);
          r.onerror = () => { console.warn(label + '缓存写入失败：', r.error && (r.error.name || r.error.message)); res(false); };
        } catch (e) { console.warn(label + '缓存写入失败：', e && e.message); res(false); }
      });
    },
    async del(path) {
      const db = await openDb(); if (!db) return;
      try { db.transaction(STORE, 'readwrite').objectStore(STORE).delete(path); } catch (e) {}
    },
    async clear() {
      const db = await openDb(); if (!db) return false;
      try { db.transaction(STORE, 'readwrite').objectStore(STORE).clear(); return true; } catch (e) { return false; }
    },
    async stats() {
      const db = await openDb(); if (!db) return null;
      return new Promise(res => {
        try {
          const r = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
          r.onsuccess = () => {
            const items = r.result || [];
            res({ count: items.length, bytes: items.reduce((s, v) => s + ((v.blob && v.blob.size) || 0), 0) });
          };
          r.onerror = () => res(null);
        } catch (e) { res(null); }
      });
    },
    async entries() { // [{ key, savedAt, size }]，供 LRU 淘汰使用
      const db = await openDb(); if (!db) return null;
      return new Promise(res => {
        try {
          const store = db.transaction(STORE, 'readonly').objectStore(STORE);
          const kReq = store.getAllKeys();
          const vReq = store.getAll();
          let keys = null, vals = null;
          const done = () => {
            if (!keys || !vals) return;
            res(keys.map((k, i) => {
              const v = vals[i] || {};
              return { key: k, savedAt: v.savedAt || 0, size: (v.blob && v.blob.size) || 0 };
            }));
          };
          kReq.onsuccess = () => { keys = kReq.result || []; done(); };
          vReq.onsuccess = () => { vals = vReq.result || []; done(); };
          kReq.onerror = () => res(null);
          vReq.onerror = () => res(null);
        } catch (e) { res(null); }
      });
    },
    async deleteKeys(keys) {
      const db = await openDb(); if (!db) return;
      try { const store = db.transaction(STORE, 'readwrite').objectStore(STORE); keys.forEach(k => { try { store.delete(k); } catch (e) { /* 忽略 */ } }); } catch (e) {}
    },
    open: openDb
  };
}
/* ---------- 照片持久缓存：独立 IndexedDB 存 Blob，刷新页面不再重新下载 ---------- */
// 缓存分层：缩略图（列表用，约 30-45KB）与原图（灯箱用）分开计量，各自按 savedAt 淘汰最旧
const PHOTO_CACHE_MAX = 30, PHOTO_CACHE_BYTES = 60 * 1024 * 1024;
const THUMB_CACHE_MAX = 300, THUMB_CACHE_BYTES = 30 * 1024 * 1024;
const PHOTO_MEM_MAX = 240;              // 内存里最多保留多少个可显示地址
const THUMB_SUFFIX = '#s';              // IndexedDB 里用后缀区分缩略图，和老缓存键不冲突
const photoStore = createBlobStore('couplePhotoCache', '照片');
const isThumbKey = (k) => typeof k === 'string' && k.endsWith(THUMB_SUFFIX);
// photos/xxx.jpg → photos/xxx_s.jpg（缩略图在云端的路径）
const remoteThumbPath = (p) => (!p || p.startsWith('data:') ? p : p.replace(/\.jpg$/i, '_s.jpg'));
// 超限时按 savedAt 淘汰最旧的记录（数量或体积任一超限都触发）；缩略图与原图各自限额
async function trimPhotoCache() {
  const items = await photoStore.entries(); if (!items) return;
  const groups = { full: [], thumb: [] };
  items.forEach(x => (isThumbKey(x.key) ? groups.thumb : groups.full).push(x));
  const evict = (arr, maxN, maxB) => {
    let n = arr.length, bytes = arr.reduce((s, x) => s + x.size, 0);
    if (n <= maxN && bytes <= maxB) return;
    arr.sort((a, b) => a.savedAt - b.savedAt);
    const victims = [];
    for (const v of arr) {
      if (n <= maxN && bytes <= maxB) break;
      victims.push(v.key); n--; bytes -= v.size;
    }
    if (victims.length) photoStore.deleteKeys(victims);
  };
  evict(groups.full, PHOTO_CACHE_MAX, PHOTO_CACHE_BYTES);
  evict(groups.thumb, THUMB_CACHE_MAX, THUMB_CACHE_BYTES);
}
// 照片内存缓存：缓存键 → Blob URL（Blob 存 IndexedDB，URL 只存内存，beforeunload 统一释放）
const photoCache = new Map();
// dataURL -> { bytes, headMime }：base64 解码共用逻辑，照片/语音各自决定最终 MIME
function dataUrlToBytes(dataUrl) {
  const str = String(dataUrl || '');
  const comma = str.indexOf(',');
  if (comma < 0) return null;
  const bin = atob(str.slice(comma + 1));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const headMime = (str.slice(0, comma).match(/data:([^;]+)/) || [])[1] || '';
  return { bytes, headMime };
}
function dataUrlToBlob(dataUrl) {
  const r = dataUrlToBytes(dataUrl);
  if (!r) return null;
  return new Blob([r.bytes], { type: 'image/jpeg' });
}
function touchPhotoUrl(key) { // 命中则移到队尾，实现 LRU
  const hit = photoCache.get(key);
  if (!hit) return null;
  photoCache.delete(key); photoCache.set(key, hit);
  return hit;
}
// 正在被 <img> 使用的地址不能回收，否则屏幕上的图会瞬间变白
function photoUrlInUse(url) {
  for (const img of document.images) if (img.src === url) return true;
  return false;
}
function rememberPhotoUrl(key, blob) {
  const url = blobToUrl(blob);
  if (!url) return null;
  if (photoCache.has(key)) { try { URL.revokeObjectURL(photoCache.get(key)); } catch (e) { /* 忽略 */ } }
  photoCache.set(key, url);
  if (photoCache.size > PHOTO_MEM_MAX) {
    for (const k of [...photoCache.keys()]) {
      if (photoCache.size <= PHOTO_MEM_MAX - 60) break;
      const u = photoCache.get(k);
      if (photoUrlInUse(u)) continue;
      try { URL.revokeObjectURL(u); } catch (e) { /* 忽略 */ }
      photoCache.delete(k);
    }
  }
  return url;
}
// 下载闸门：最多 3 个并发；同一路径的并发请求复用同一个 Promise（别让一屏 20 张同时压满网络）
const PHOTO_CONCURRENCY = 6, PHOTO_TIMEOUT_MS = 12000; // 6 并发：云端已有 720 缩略图（54KB 级），api.github.com 握手开销是瓶颈，6 路收益明显
let photoActive = 0;
const photoWaiters = [], photoInflight = new Map();
function acquirePhotoSlot() {
  return new Promise(res => {
    const run = () => { if (photoActive < PHOTO_CONCURRENCY) { photoActive++; res(); } else photoWaiters.push(run); };
    run();
  });
}
function releasePhotoSlot() {
  photoActive = Math.max(0, photoActive - 1);
  const next = photoWaiters.shift();
  if (next) next();
}
function withPhotoTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('照片请求超时')), ms);
    promise.then(v => { clearTimeout(timer); resolve(v); }, e => { clearTimeout(timer); reject(e); });
  });
}
// 直接拿二进制（Accept: raw），不再走「base64 文本 → atob → 逐字节 Uint8Array」这条主线程重活
async function fetchPhotoBlob(remotePath, mime) {
  const c = ghCfg();
  if (!cloudReady()) throw new Error('缺少 GitHub Token');
  const url = ghUrl(c, remotePath) + '?ref=' + (c.branch || '');
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) { // 2 次封顶：单张最坏等待从 ~26s 降到 ~20s，失败更快暴露
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    try {
      const opts = { headers: Object.assign(auth(c.token), { 'Accept': 'application/vnd.github.raw' }) };
      if (ctl) opts.signal = ctl.signal;
      const r = await withPhotoTimeout(netFetch(url, opts), PHOTO_TIMEOUT_MS);
      if (r.status === 404) {
        // 404 是永久失败（照片/缩略图在云端确实不存在）：带 status 抛出，调用方据此决定是否记 NO_THUMB，且不再重试
        const e404 = new Error('HTTP 404'); e404.status = 404; throw e404;
      }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      // 优先 blob()；某些平台桥接的 Response 只有 arrayBuffer()，那就自己包一层
      const blob = typeof r.blob === 'function'
        ? await withPhotoTimeout(r.blob(), PHOTO_TIMEOUT_MS)
        : new Blob([await withPhotoTimeout(r.arrayBuffer(), PHOTO_TIMEOUT_MS)]);
      if (!blob || !blob.size) throw new Error('空文件');
      const type = (blob.type && blob.type !== 'application/octet-stream') ? blob.type : (mime || 'image/jpeg');
      return blob.type === type ? blob : new Blob([blob], { type });
    } catch (e) {
      lastErr = e;
      if (ctl) { try { ctl.abort(); } catch (e2) { /* 忽略 */ } }
      if (e && e.status === 404) break; // 永久性失败，不浪费重试
      if (attempt < 1) await new Promise(res => setTimeout(res, 400 * Math.pow(3, attempt)));
    }
  }
  throw lastErr || new Error('照片下载失败');
}
function downloadPhoto(remotePath, mime) {
  const running = photoInflight.get(remotePath);
  if (running) return running;
  const job = (async () => {
    await acquirePhotoSlot();
    try { return await fetchPhotoBlob(remotePath, mime); }
    finally { releasePhotoSlot(); }
  })();
  photoInflight.set(remotePath, job);
  job.then(() => {}, () => {});
  return job.then(v => { photoInflight.delete(remotePath); return v; }, e => { photoInflight.delete(remotePath); throw e; });
}
const NO_THUMB = new Set(); // 云端没有 _s.jpg 的老照片，记下来别每次都白跑一趟 404
// 本地补生成缩略图：老照片只有原图，下完原图顺手缩一张存起来
async function makeThumbBlob(blob, maxSide) {
  if (!blob || typeof createImageBitmap !== 'function') return null;
  try {
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, (maxSide || 720) / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    cv.getContext('2d').drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    const out = await new Promise(res => { try { cv.toBlob(b => res(b), 'image/jpeg', 0.72); } catch (e) { res(null); } });
    return out && out.size ? out : null;
  } catch (e) { return null; }
}
// 取原图：data: 直用 → 内存 → IndexedDB → 网络（并发闸门 + 去重 + 超时重试）
async function getPhotoCached(p) {
  if (!p) return null;
  if (p.startsWith('data:')) return p;
  const hit = touchPhotoUrl(p);
  if (hit) return hit;
  let blob = await photoStore.get(p);
  if (!blob) {
    try { blob = await downloadPhoto(p, 'image/jpeg'); } catch (e) { blob = null; }
    if (!blob) return null; // 失败会由重试队列重新触发
    photoStore.put(p, blob); trimPhotoCache(); // 不阻塞显示，后台写入
  }
  return rememberPhotoUrl(p, blob);
}
// 取列表缩略图：优先云端 _s.jpg；老照片没有缩略图就下原图、本地缩一张回填
async function getPhotoThumb(p) {
  if (!p) return null;
  if (p.startsWith('data:')) return p;
  const key = p + THUMB_SUFFIX;
  const hit = touchPhotoUrl(key);
  if (hit) return hit;
  let blob = await photoStore.get(key);
  if (!blob) {
    const remote = remoteThumbPath(p);
    if (remote !== p && !NO_THUMB.has(p)) {
      try { blob = await downloadPhoto(remote, 'image/jpeg'); }
      catch (e) {
        blob = null;
        // 只有云端确实没有缩略图（404）才永久跳过；超时/403/网络抖动下次还要再试
        if (e && e.status === 404) NO_THUMB.add(p);
      }
    }
    if (!blob) {
      let full = await photoStore.get(p);
      if (!full) {
        try { full = await downloadPhoto(p, 'image/jpeg'); } catch (e) { full = null; }
        if (full) { photoStore.put(p, full); trimPhotoCache(); }
      }
      if (!full) return null;
      const thumb = await makeThumbBlob(full, 720);
      if (thumb) { photoStore.put(key, thumb); trimPhotoCache(); blob = thumb; }
      else blob = full;
    } else {
      photoStore.put(key, blob); trimPhotoCache();
    }
  }
  return rememberPhotoUrl(key, blob);
}
// 上传成功后回填缓存：自己刚发的照片不用再从 GitHub 下载一遍
function cachePhotoFromUpload(path, dataUrl, isThumb) {
  if (!path || !dataUrl) return;
  const blob = dataUrlToBlob(dataUrl);
  if (!blob) return;
  const key = isThumb ? path + THUMB_SUFFIX : path;
  photoStore.put(key, blob); trimPhotoCache();
  rememberPhotoUrl(key, blob);
}
// 上传时顺手生成缩略图（长边 720、约 30-45KB），列表只拉缩略图
function thumbDataUrl(dataUrl, maxSide, quality) {
  return new Promise(res => {
    const img = new Image();
    img.onerror = () => res('');
    img.onload = () => {
      try {
        const scale = Math.min(1, (maxSide || 720) / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale)), h = Math.max(1, Math.round(img.height * scale));
        const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(img, 0, 0, w, h);
        res(cv.toDataURL('image/jpeg', quality || 0.72));
      } catch (e) { res(''); }
    };
    img.src = dataUrl;
  });
}
// 图片元素装配：先上缩略图，未 .loaded 时由 CSS shimmer 兜着
function applyPhotoUrl(img, url) {
  if (!img || !url) return;
  img.onload = () => img.classList.add('loaded');
  img.onerror = () => img.classList.remove('loaded');
  img.src = url;
  if (img.complete && img.naturalWidth) img.classList.add('loaded');
}
const PHOTO_RETRY_DELAYS = [3000, 10000, 30000]; // 失败不再等下一次 5 分钟同步：3s / 10s / 30s 各重试一次
function loadPhotoInto(img, attempt) {
  if (!img || !img.isConnected) return;
  const p = img.getAttribute('data-photo');
  if (!p) return;
  const memo = photoCache.get(p + THUMB_SUFFIX) || photoCache.get(p);
  if (memo) { applyPhotoUrl(img, memo); return; }
  getPhotoThumb(p).then(url => {
    if (!img.isConnected) return;
    if (url) { applyPhotoUrl(img, url); return; }
    if (attempt < PHOTO_RETRY_DELAYS.length) {
      img.dataset.photoRetry = String(attempt + 1);
      setTimeout(() => { if (img.isConnected) loadPhotoInto(img, attempt + 1); }, PHOTO_RETRY_DELAYS[attempt]);
    } else {
      img.classList.add('loaded'); // 重试用尽：停掉骨架，留空位，下次进页面重新观察
    }
  }).catch(() => { /* 内部已兜底，等重试队列 */ });
}
// 只加载快进视口的图：首屏不再一口气拉一屏原图
let photoObserver = null;
const photoSeen = new WeakSet();
const photoWatched = new Set(); // 观察器持有的节点：定期把已从文档移除的清掉，避免长期攒住旧 DOM
function observePhotos(scope) {
  const root = scope || document;
  if (!root || !root.querySelectorAll) return;
  const imgs = root.querySelectorAll('img[data-photo]');
  if (!imgs.length) return;
  if (!('IntersectionObserver' in window)) { imgs.forEach(img => loadPhotoInto(img, 0)); return; }
  if (!photoObserver) {
    photoObserver = new IntersectionObserver(entries => {
      entries.forEach(en => {
        if (!en.isIntersecting) return;
        const img = en.target;
        photoObserver.unobserve(img); photoWatched.delete(img);
        loadPhotoInto(img, 0);
      });
    }, { root: null, rootMargin: '600px 0px', threshold: 0.01 });
  }
  if (photoWatched.size > 400) { // 时间线反复重建后清扫一次已脱离文档的节点
    photoWatched.forEach(img => { if (!img.isConnected) { photoObserver.unobserve(img); photoWatched.delete(img); } });
  }
  imgs.forEach(img => {
    if (photoSeen.has(img)) return; // innerHTML 重建会产生新节点，天然重新观察
    photoSeen.add(img);
    const p = img.getAttribute('data-photo');
    const memo = p && (photoCache.get(p + THUMB_SUFFIX) || photoCache.get(p));
    if (memo) { applyPhotoUrl(img, memo); return; } // 已在内存：直接上屏，不排队
    photoObserver.observe(img); photoWatched.add(img);
  });
}
// 对方刚发的新照片：合并进本地后趁空闲预取缩略图，打开时就是热缓存
function prefetchTheirPhotos(prevLists, curLists) {
  try {
    if (navigator.connection && navigator.connection.saveData) return; // 省流量模式不预取
    const before = new Set();
    ['timeline', 'wall'].forEach(k => (prevLists[k] || []).forEach(x => { if (x && !x.deleted) before.add(x.id); }));
    const paths = [];
    ['timeline', 'wall'].forEach(k => (curLists[k] || []).forEach(x => {
      if (!x || x.deleted || before.has(x.id)) return;
      if ((x.author || x.by || '') === myName()) return; // 自己发的不预取
      itemPhotos(x).forEach(p => { if (p && !p.startsWith('data:')) paths.push(p); });
    }));
    if (!paths.length) return;
    const run = () => {
      let i = 0;
      const step = () => {
        if (i >= paths.length || i >= 8) return; // 最多 8 张，别跟首屏抢带宽
        const p = paths[i++];
        getPhotoThumb(p).then(() => step(), () => step());
      };
      step(); step(); // 两条腿并行，仍受全局闸门限制
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 4000 });
    else setTimeout(run, 1500);
  } catch (e) { /* 预取纯属锦上添花，失败不打扰用户 */ }
}
// 统计照片缓存占用（张数 / MB），供设置页展示
// 统计照片缓存占用：原图与缩略图分开算，避免「看着几百张其实都是缩略图」的误会
const photoCacheStats = async () => {
  const items = await photoStore.entries();
  if (!items) return null;
  const sum = (arr) => arr.reduce((s, x) => s + x.size, 0);
  const full = items.filter(x => !isThumbKey(x.key));
  const thumb = items.filter(x => isThumbKey(x.key));
  return { count: full.length, bytes: sum(full), thumbCount: thumb.length, thumbBytes: sum(thumb) };
};
// 清空照片持久缓存（设置页按钮）
async function clearPhotoCache() {
  photoCache.forEach(u => { try { URL.revokeObjectURL(u); } catch (e) { /* 忽略 */ } });
  photoCache.clear();
  const ok = await photoStore.clear();
  toast(ok ? '照片缓存已清理 ✨' : '照片缓存不可用');
  renderPhotoCacheRow();
}
function hmOf(ts) {
  const d = new Date(ts || 0);
  return isNaN(d.getTime()) ? '' : pad(d.getHours()) + ':' + pad(d.getMinutes());
}
// 记录时刻：新数据用发布时刻 time，老数据回退到创建/更新时间
function tlTimeOf(t) { return t.time || hmOf(t.createdAt || t.updatedAt); }
// 时间线日期的人性化显示：今天 / 昨天 / 今年 MM-DD / 跨年 YYYY-MM-DD
function tlDayLabel(dateStr) {
  if (!dateStr) return '';
  const today = fmtDay(new Date());
  if (dateStr === today) return '今天';
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (dateStr === fmtDay(y)) return '昨天';
  return dateStr.slice(0, 4) === today.slice(0, 4) ? dateStr.slice(5) : dateStr;
}

// 搜索关键词高亮：tlSearchKws 由 renderTimeline 写入（当前搜索词的拆分结果）
let tlSearchKws = [];
function tlHlText(s) {
  const raw = String(s || '');
  if (!raw) return '';
  const kws = tlSearchKws || [];
  if (!kws.length) return esc(raw);
  const parts = kws.slice().sort((a, b) => b.length - a.length).map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!parts.length) return esc(raw);
  const re = new RegExp('(' + parts.join('|') + ')', 'gi');
  return raw.split(re).map((seg, i) => i % 2 ? `<mark class="tl-hl">${esc(seg)}</mark>` : esc(seg)).join('');
}
// 正文里既识别链接又高亮搜索词
function tlTextHtml(text) {
  return String(text || '').split(/(https?:\/\/[^\s<>"']+)/g).map((seg, i) =>
    i % 2 ? `<a href="${esc(seg)}" target="_blank" rel="noopener noreferrer" class="tl-link">${tlHlText(seg)}</a>` : tlHlText(seg)
  ).join('');
}

// 文本中的网址自动转可点击链接：按原始 URL 分段（split 捕获组交替返回 普通段/URL 段），各段分别 esc 转义，URL 段包上 <a>
function linkify(text) {
  return String(text || '').split(/(https?:\/\/[^\s<>"']+)/g).map((seg, i) =>
    i % 2 ? `<a href="${esc(seg)}" target="_blank" rel="noopener noreferrer" class="tl-link">${esc(seg)}</a>` : esc(seg)
  ).join('');
}

/* 时间线标签：与心愿共用同一套标签（默认三类 + 自定义），选中后随记录一起保存 */
let tlTag = '日常', tlTagEditing = false; // 默认选中「日常」
function renderTlTagPicker() {
  const custom = customTags();
  const defaultChips = TAGS.map(t =>
    `<button class="chip ${tlTag === t ? 'on' : ''}" data-tag="${esc(t)}" onclick="pickTlTag(this.dataset.tag)">${esc(t)}</button>`
  ).join('');
  const customChips = custom.map(t =>
    `<button class="chip ${tlTag === t.name ? 'on' : ''}" data-tag="${esc(t.name)}" onclick="pickTlTag(this.dataset.tag)">${esc(t.name)}<span class="tag-x" data-id="${esc(t.id)}" onclick="delTlTag(event,this.dataset.id)" title="删除标签">×</span></button>`
  ).join('');
  $('tlTagPicker').innerHTML = defaultChips + customChips +
    `<button class="chip tag-new ${tlTagEditing ? 'on' : ''}" onclick="toggleTlTagEditor()">＋ 自定义</button>`;
}
function pickTlTag(t) { tlTag = (tlTag === t) ? '' : t; renderTlTagPicker(); }
function toggleTlTagEditor(force) {
  tlTagEditing = (typeof force === 'boolean') ? force : !tlTagEditing;
  $('tlTagEditor').style.display = tlTagEditing ? 'flex' : 'none';
  renderTlTagPicker();
  if (tlTagEditing) { const i = $('tlTagInput'); i.value = ''; setTimeout(() => i.focus(), 30); }
}
function confirmAddTlTag() {
  const input = $('tlTagInput');
  const t = (input.value || '').trim().replace(/\s+/g, ' ');
  if (!t) { toast('先输入标签名～'); return; }
  if (t.length > 6) { toast('标签最多 6 个字'); return; }
  if (allTags().includes(t)) { toast('这个标签已经有了'); return; }
  if (allTags().length >= 12) { toast('最多 12 个标签，先删几个吧'); return; }
  input.value = '';
  tlTagEditing = false;
  $('tlTagEditor').style.display = 'none';
  addListItem('tags', { id: uid(), name: t, deleted: false, createdAt: Date.now() });
  renderTlTagPicker(); // 新标签同步出现在选择器
  toast(`已添加「${t}」✨`);
}
function delTlTag(e, id) { delTag(e, id); } // delTag 内部已同步刷新时间线选择器
/* ---- 记录统计卡：本月条数 / 连续记录天数 / 累计 / 照片数，纯计算零存储 ---- */
function renderTlStats() {
  const box = $('tlStats');
  if (!box) return;
  const items = (S.timeline || []).filter(t => !t.deleted);
  if (!items.length) { box.innerHTML = ''; return; }
  const today = fmtDay(new Date());
  const thisMonth = today.slice(0, 7);
  const monthCount = items.filter(t => (t.date || '').slice(0, 7) === thisMonth).length;
  const photoCount = items.reduce((sum, t) => sum + itemPhotos(t).length, 0); // 统计真实照片张数，多图记录按张计
  // 连续记录天数：从今天（或昨天，给当天还没写的情况留余地）往回数有记录的日子
  const days = new Set(items.map(t => t.date).filter(Boolean));
  const probe = new Date();
  if (!days.has(today)) probe.setDate(probe.getDate() - 1); // 今天还没写不算断，从昨天起算
  let streak = 0;
  while (days.has(fmtDay(probe))) { streak++; probe.setDate(probe.getDate() - 1); }
  box.innerHTML =
    `<div class="tl-stat"><div class="num">${monthCount}</div><div class="label">本月记录</div></div>` +
    `<div class="tl-stat${streak >= 3 ? ' hot' : ''}"><div class="num">${streak}<small>天</small></div><div class="label">连续记录</div></div>` +
    `<div class="tl-stat"><div class="num">${items.length}</div><div class="label">累计记录</div></div>` +
    `<div class="tl-stat"><div class="num">${photoCount}</div><div class="label">照片时刻</div></div>`;
}
// 时间线标签筛选（空字符串 = 全部），与心愿页的 chip 筛选同构
let tlFilter = '';
let tlFadeNext = false; // 筛选切换后让列表播一次淡入（避免整块内容瞬间跳变）
let tlEnterNext = false; // 进页入场：本次渲染把首屏卡片预置为「待入场」态（go 触发，160ms 后逐条浮现；只消费一次）
let tlEnterTimers = 0;   // 入场动画批次号：快速连续进页时，只让最后一次的定时器生效
let voiceEnterNext = false; // 语音页进页入场：本次渲染第一帧预置隐藏（go 触发，160ms 后淡入；只消费一次）
function renderTlFilterBar() {
  const bar = $('tlFilterBar');
  if (!bar) return;
  const used = [...new Set((S.timeline || []).filter(t => !t.deleted && t.tag).map(t => t.tag))];
  if (!used.length) { bar.innerHTML = ''; bar.style.display = 'none'; return; }
  bar.style.display = 'flex';
  if (tlFilter && !used.includes(tlFilter)) tlFilter = ''; // 标签被删或改名后自动归位
  bar.innerHTML = ['', ...used].map(t =>
    `<button class="chip ${tlFilter === t ? 'on' : ''}" data-tag="${esc(t)}" onclick="pickTlFilter(this.dataset.tag)">${t ? esc(t) : '全部'}</button>`
  ).join('');
}
function pickTlFilter(t) { tlFilter = t || ''; tlFadeNext = true; renderTimeline(); const sc = activeScroller(); if (sc) sc.scrollTop = 0; }
/* ===== 时间线分批渲染 + 增量渲染 =====
   500 条记录一次 innerHTML 约 34ms（手机 70~130ms），改成：
   ① 首屏只渲染 TL_PAGE 条，滚到哨兵附近再追加下一批；
   ② 增/删/改直接在 DOM 上动单个节点，不重建整表。
   tlUnits 是「月份头 + 记录」的线性数组，也是插入定位的唯一真值来源。 */
const TL_PAGE = 30;
let tlUnits = [];          // [{m:'2026-11'} | {t:item}]
let tlRenderPos = 0;       // 已渲染到 tlUnits 的第几项
let tlRenderedCount = 0;   // 上次渲染的行数（重渲染保持展开量，避免滚动位置跳变）
let tlGroupEl = null;      // 当前正在追加的 .tl-group
let tlObserver = null;
let tlSkipRender = 0;      // 增量渲染已改好 DOM 时置 1，renderTimeline 见到就跳过
let tlLastSig = '';        // 上次的筛选特征：变化时把展开量收回首屏

function tlKeyOf(t) { return (t.date || '') + (tlTimeOf(t) || '00:00') + t.id; }
