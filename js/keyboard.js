/* ================= 键盘避让 =================
   底部弹层是 position:fixed bottom:0，而 iOS 16+ 与安卓 Chrome 键盘弹出时
   默认不会推起 fixed 元素（interactive-widget 默认 resizes-visual），
   输入框和「发布」会被键盘盖住。这里用 visualViewport 算出被遮挡的高度写入 --kb，
   面板 CSS 用 bottom: var(--kb) 整体抬高。
   不支持的浏览器（老 iOS）降级为 0，保持原行为。 */
(function setupKeyboardAvoid() {
  const vv = window.visualViewport;
  if (!vv) return;                       // 无 visualViewport（极老内核）直接不动
  const root = document.documentElement;
  let raf = 0;
  function apply() {
    raf = 0;
    // 键盘高度 = 布局视口高度 - 视觉视口高度 - 视觉视口偏移
    // 用 Math.max 防负数；小于 60px 视为浏览器工具栏收缩而非键盘，避免面板莫名抽动
    const kb = Math.round(window.innerHeight - vv.height - vv.offsetTop);
    const h = kb > 60 ? kb : 0;
    if (h) root.style.setProperty('--kb', h + 'px');
    else root.style.removeProperty('--kb');
  }
  function schedule() { if (!raf) raf = requestAnimationFrame(apply); }
  vv.addEventListener('resize', schedule);
  vv.addEventListener('scroll', schedule);   // 安卓键盘弹出时先触发 scroll 再 resize
  // 失焦时补一次，防止键盘收起但事件未完整触发导致面板悬在半空
  document.addEventListener('focusout', () => setTimeout(schedule, 120));
})();

// 手动检查更新：设置页「🔄 检查更新」。正常更新靠 SW 静默接管（controllerchange 自动刷新），
// 这里给用户一个立即触发检查的入口（reg.update() 会绕过 http 缓存重新拉 sw.js）
function checkUpdate() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') { toast('当前环境不支持自动更新检查'); return; }
  navigator.serviceWorker.getRegistration().then((reg) => {
    if (!reg) { toast('正在刷新…'); location.reload(); return; }
    toast('正在检查更新…');
    reg.update().then(() => {
      if (reg.installing || reg.waiting) {
        toast('发现新版本，正在应用…');
        // 新 SW 装好后 controllerchange 会自动刷新页面
      } else {
        toast('已是最新版本 ✨');
      }
    }).catch(() => toast('检查更新失败，请稍后再试'));
  }).catch(() => toast('检查更新失败，请稍后再试'));
}

// PWA：注册 Service Worker（离线可用 + 添加到主屏幕）；个别浏览器/无痕模式不支持，失败不影响使用
// 更新策略：静默。sw.js 用 skipWaiting + clients.claim，新版本下载完直接接管，
// 用户下次自然看到新页面——不再弹「有新版本」提示（弹出时更新其实已完成，
// 信息量为零且打断操作）。数据全在 localStorage + 云端，刷新与否都不会丢。
// 但页面壳不会自动换：新 SW 接管（controllerchange）后自动刷新一次，避免「刷新了还是旧版」。
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // 展示构建版本（设置 → 数据与备份 → 构建版本），来自 sw.js 的 VERSION
  const setBuildVer = (v) => { const el = document.getElementById('buildVer'); if (el && v) el.textContent = v; };
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'version') setBuildVer(e.data.v);
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // 新 SW 已接管当前页：自动刷新拿到新页面壳（只触发一次，不会循环）
    try { location.reload(); } catch (e) {}
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js')
      .then((reg) => {
        // 问当前 SW 要版本号；SW 尚未激活时等 ready
        if (reg.active) reg.active.postMessage({ type: 'get-version' });
        navigator.serviceWorker.ready.then((r) => {
          if (r.active) r.active.postMessage({ type: 'get-version' });
        }).catch(() => {});
      })
      .catch(e => console.warn('Service Worker 注册失败：', e));
  });
}