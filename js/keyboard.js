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
// 这里给用户一个立即触发检查的入口（reg.update() 会绕过 http 缓存重新拉 sw.js）。
// 提示跟随新 SW 的真实生命周期：正在下载 → 已下载切换中 → 就绪刷新；toast 持续到刷新/失败，
// 不再 2 秒就消失让人以为没反应。
let swUpdateApplying = false; // 手动检查确认有新版本：即使本次是首次安装（之前无 controller）也允许刷新
// 构建版本展示：前端代码版本（APP_BUILD）与当前接管页面的 SW 版本对比，不一致提示重开 App
function updateBuildInfo() {
  const el = document.getElementById('buildVer');
  if (el) el.textContent = (typeof APP_BUILD !== 'undefined' && APP_BUILD) ? APP_BUILD : '—';
  const warn = document.getElementById('buildWarn');
  if (!warn) return;
  const page = String((typeof APP_BUILD !== 'undefined' && APP_BUILD) || '').replace(/^v-/, '');
  const sw = String(window.__SW_VERSION || '').replace(/^v-/, '');
  const mismatch = !!(page && sw && page !== sw);
  warn.style.display = mismatch ? '' : 'none';
  warn.textContent = mismatch ? '页面与离线缓存版本不一致，请完全关闭后重新打开本应用（或强制刷新页面）。' : '';
}
function markUpdateCheckedAt() {
  try { localStorage.setItem('coupleUpdateCheckedAt', String(Date.now())); } catch (e) {}
  renderUpdateCheckedAt();
}
function renderUpdateCheckedAt() {
  const el = document.getElementById('updateCheckedAt');
  if (!el) return;
  let at = 0;
  try { at = Number(localStorage.getItem('coupleUpdateCheckedAt') || 0) || 0; } catch (e) {}
  el.textContent = at ? '上次检查更新：' + new Date(at).toLocaleString() : '还没有手动检查过更新（App 会自动静默检查新版本）';
}
function checkUpdate(btn) {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') { toast('当前环境不支持自动更新检查'); return; }
  if (btn && btn.disabled) return;
  const defaultLabel = btn ? btn.textContent : '';
  const setBusy = (on, text) => {
    if (!btn) return;
    btn.disabled = on;
    btn.textContent = on ? (text || '正在检查…') : defaultLabel;
  };
  const fail = (msg) => { setBusy(false); toast(msg); };
  const followNewWorker = (worker) => {
    swUpdateApplying = true;
    setBusy(true, '正在更新…');
    let dead = false;
    const say = (msg) => { if (!dead) toast(msg, 120000); }; // 持续显示，直到页面刷新或失败
    const onState = () => {
      if (worker.state === 'installed') say('新版本已下载，正在切换…');
      else if (worker.state === 'activating' || worker.state === 'activated') say('新版本已就绪，正在刷新…');
      else if (worker.state === 'redundant') {
        dead = true; swUpdateApplying = false; setBusy(false);
        toast('更新安装失败，请稍后重试');
      }
    };
    worker.addEventListener('statechange', onState);
    if (worker.state === 'installed' || worker.state === 'activating' || worker.state === 'activated') onState();
    else say('发现新版本，正在下载更新…');
  };
  setBusy(true);
  navigator.serviceWorker.getRegistration().then((reg) => {
    if (!reg) { setBusy(false); toast('正在刷新…'); location.reload(); return; }
    const oldActive = reg.active;
    toast('正在检查更新…');
    reg.update().then(() => {
      markUpdateCheckedAt();
      const nw = reg.installing || reg.waiting;
      if (nw) { followNewWorker(nw); return; }
      if (reg.active && reg.active !== oldActive) {
        // 新 SW 已激活到位（controllerchange 即将/已经触发刷新）
        swUpdateApplying = true;
        setBusy(true, '正在更新…');
        toast('新版本已就绪，正在刷新…', 120000);
        return;
      }
      setBusy(false);
      toast('已是最新版本 ✨');
    }).catch(() => fail('检查更新失败，请稍后再试'));
  }).catch(() => fail('检查更新失败，请稍后再试'));
}

// PWA：注册 Service Worker（离线可用 + 添加到主屏幕）；个别浏览器/无痕模式不支持，失败不影响使用
// 更新策略：静默。sw.js 用 skipWaiting + clients.claim，新版本下载完直接接管，
// 用户下次自然看到新页面——不再弹「有新版本」提示（弹出时更新其实已完成，
// 信息量为零且打断操作）。数据全在 localStorage + 云端，刷新与否都不会丢。
// 但页面壳不会自动换：新 SW 接管（controllerchange）后自动刷新一次，避免「刷新了还是旧版」。
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // 页面加载时是否已被旧 SW 接管：首次访问没有 controller，之后 clients.claim() 也会触发
  // controllerchange；此时页面本身就是刚从网络拿到的最新资源，不需要再整页刷新一次。
  let hadController = !!navigator.serviceWorker.controller;
  // 展示构建版本（设置 → 数据与备份 → 构建版本），来自 sw.js 的 VERSION
  const setBuildVer = (v) => { window.__SW_VERSION = v || ''; try { updateBuildInfo(); } catch (e) {} };
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'version') setBuildVer(e.data.v);
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // 首次安装（无旧 controller 且非「检查更新」触发）：不刷新，记下已接管即可；
    // 此后若再发生 controllerchange（新版本替换）则正常刷新。
    if (!hadController && !swUpdateApplying) { hadController = true; return; }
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
// 初始化构建版本与上次检查时间展示
try { updateBuildInfo(); renderUpdateCheckedAt(); } catch (e) {}