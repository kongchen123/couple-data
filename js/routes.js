/* ================= 路由 & 渲染 ================= */
// 页面注册表（唯一来源）：加页面只改这里一处，PAGE_TAB/PAGE_TITLES/SUB_PAGES/FAB_CFG 自动派生
// title=标题；tab=归属的一级 tab（自身即 tab 时省略）；sub=子页（显示返回）；fab=主操作按钮
const PAGES = {
  home:     { title: '情侣小站', tab: 'home', sub: false },
  timeline: { title: '时间线', tab: 'timeline', sub: false, fab: { ico: '✍️', label: '写一条记录', act: () => tlComposeOpen() } },
  wishes:   { title: '心愿', tab: 'wishes', sub: false, fab: { ico: '✨', label: '许个心愿', act: () => $('wishText').focus() } },
  voice:    { title: '语音留言', tab: 'voice', sub: false },
  more:     { title: '更多', tab: 'more', sub: false },
  capsule:  { title: '时间胶囊', tab: 'more', sub: true, fab: { ico: '💌', label: '写一封信', act: () => $('capText').focus() } },
  period:   { title: '经期记录', tab: 'more', sub: true },
  workouts: { title: '运动记录', tab: 'more', sub: true },
  days:     { title: '自定义纪念日', tab: 'more', sub: true },
  settings: { title: '设置', tab: 'more', sub: true },
  exam:     { title: '软考高项', tab: 'more', sub: true },
  summary:  { title: '年度小结', tab: 'more', sub: true },
  bin:      { title: '回收站', tab: 'more', sub: true },
};
// 派生旧变量名（后续代码全部零改动）
const PAGE_TAB = {};
Object.keys(PAGES).forEach(k => { if (PAGES[k].tab !== k) PAGE_TAB[k] = PAGES[k].tab; });
const PAGE_TITLES = {};
Object.keys(PAGES).forEach(k => { PAGE_TITLES[k] = PAGES[k].title; });
const SUB_PAGES = {};
Object.keys(PAGES).forEach(k => { if (PAGES[k].sub) SUB_PAGES[k] = 1; });
const MAIN_PAGES = ['home', 'timeline', 'wishes', 'voice', 'more'];
const currentPage = () => { const p = document.querySelector('.page.active'); return p ? p.id.replace('page-', '') : ''; };
/* ---- 历史栈：子页与主干 tab 都入栈，物理返回键 = 回到上一页而不是退出应用 ---- */
let histDepth = 1; // 应用内历史深度（bootRoute 的 replaceState 占位记为 1）
let curRouteKey = ''; // 最近一次应用写入/处理过的完整 hash（含 query），用于 hashchange 去重
/* hash → { page, params }：支持 #timeline、#timeline?id=xxx、#summary?month=2026-11 */
function routeFromHash(h) {
  h = String(h || '').replace(/^#/, '');
  const qi = h.indexOf('?');
  const page = qi >= 0 ? h.slice(0, qi) : h;
  const qs = qi >= 0 ? h.slice(qi + 1) : '';
  const params = {};
  if (qs) qs.split('&').forEach(seg => {
    if (!seg) return;
    const i = seg.indexOf('=');
    try {
      const k = decodeURIComponent((i >= 0 ? seg.slice(0, i) : seg).replace(/\+/g, ' '));
      const v = decodeURIComponent((i >= 0 ? seg.slice(i + 1) : '').replace(/\+/g, ' '));
      if (k) params[k] = v;
    } catch (e) { /* 非法转义段忽略 */ }
  });
  return { page: page, params: params };
}
function routeHash(p, params) {
  let q = '';
  if (params && typeof params === 'object') {
    Object.keys(params).forEach(k => {
      const v = params[k];
      if (v === undefined || v === null || v === '') return;
      q += (q ? '&' : '') + encodeURIComponent(k) + '=' + encodeURIComponent(String(v));
    });
  }
  return '#' + p + (q ? '?' + q : '');
}
function isKnownPage(p) { return MAIN_PAGES.indexOf(p) >= 0 || !!SUB_PAGES[p]; }
function pushHist(p, params) {
  const h = routeHash(p, params);
  curRouteKey = h;
  try { history.pushState({ p: p, params: params || null }, '', h); histDepth++; }
  catch (e) { /* file:// 等环境不支持 pushState 时退化为无栈模式，其余功能不受影响 */ }
}
// 子页返回：优先走历史栈（与物理返回键语义一致），无栈可退时直接回「更多」
function goBack() { if (histDepth > 1) history.back(); else go('more', null, 'r'); }
window.addEventListener('popstate', e => {
  // 有弹层时：返回键只关最上层弹层，并把当前页的历史占位补回来
  if (ovStack.length) {
    ovCloseTop();
    const p = currentPage();
    curRouteKey = routeHash(p);
    try { history.pushState({ p: p }, '', curRouteKey); } catch (err) { /* 忽略 */ }
    return;
  }
  histDepth = Math.max(1, histDepth - 1);
  const rh = routeFromHash(location.hash);
  const page = isKnownPage(rh.page) ? rh.page : ((e.state && e.state.p) || 'timeline');
  const params = isKnownPage(rh.page) ? rh.params : ((e.state && e.state.params) || null);
  curRouteKey = location.hash || routeHash(page, params);
  go(page, null, '', { silent: true, restore: true, params: params });
});
// 手动改地址栏 / 同窗口点链接 / 通知复用已开窗口：浏览器只发 hashchange（popstate 已处理的不重复）
window.addEventListener('hashchange', () => {
  if (location.hash === curRouteKey) return;
  const rh = routeFromHash(location.hash);
  const page = isKnownPage(rh.page) ? rh.page : 'timeline';
  curRouteKey = location.hash || routeHash(page, rh.params);
  go(page, null, '', { silent: true, params: rh.params });
});
/* ---- FAB：各页主操作（派生自 PAGES[k].fab；弹层/键盘出现时由 CSS 自动隐藏） ---- */
const FAB_CFG = {};
Object.keys(PAGES).forEach(k => { if (PAGES[k].fab) FAB_CFG[k] = PAGES[k].fab; });
function updateFab(p) {
  const fab = $('fab'); if (!fab) return;
  const cfg = FAB_CFG[p];
  fab.textContent = cfg ? cfg.ico : '';
  fab.setAttribute('aria-label', cfg ? cfg.label : '');
  fab.classList.toggle('show', !!cfg);
  if (typeof syncTlFabDot === 'function') syncTlFabDot();
}
function fabAction() { const cfg = FAB_CFG[currentPage()]; if (cfg) cfg.act(); }
/* ================= 软考高项：按需加载 =================
   四个脚本共约 291 KB（其中 exam-notes.js 单文件 233 KB），而「更多 → 软考高项」
   是低频入口。改为进入该页时才注入，首屏不再下载这 291 KB。
   - 串行注入保证依赖顺序（exam-data 先于 exam，两者先于 notes）
   - 同一时刻只发一轮请求，反复点入不会重复加载
   - 加载失败只影响本页，给出重试按钮，不拖累其它功能 */
let examLoadState = 'idle'; // idle | loading | ready | failed
let examLoadPromise = null;
const EXAM_SCRIPTS = ['./exam-data.js', './exam-notes.js', './notes.js', './exam.js'];
/* 已成功加载的脚本记下来：重试时只补未成功的那几个。
   不做去重的话，重试会把已成功的脚本再执行一遘 —— 那些脚本用 const 声明顶层变量
   （如 EXAM_ITTO），重复执行会抛 SyntaxError，且白白再下载 233 KB 的 exam-notes.js。 */
const examLoadedSet = new Set();
function loadScriptOnce(src) {
  if (examLoadedSet.has(src)) return Promise.resolve(src);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.async = false;
    s.onload = () => { examLoadedSet.add(src); resolve(src); };
    s.onerror = () => { s.remove(); reject(new Error('加载失败：' + src)); };
    document.head.appendChild(s);
  });
}
function ensureExamLoaded() {
  if (examLoadState === 'ready') return Promise.resolve(true);
  if (examLoadState === 'loading') return examLoadPromise;
  examLoadState = 'loading';
  const root = $('examRoot');
  if (root) root.innerHTML = '<div class="exam-loading">正在加载软考资料…</div>';
  examLoadPromise = EXAM_SCRIPTS.reduce(
    (p, src) => p.then(() => loadScriptOnce(src)),
    Promise.resolve()
  ).then(() => { examLoadState = 'ready'; return true; })
   .catch(err => {
     examLoadState = 'failed';
     examLoadPromise = null;
     const r = $('examRoot');
     if (r) r.innerHTML = '<div class="exam-loading">资料加载失败，请检查网络后重试<br><br>'
       + '<button class="exam-back" onclick="examRetryLoad()">重新加载</button></div>';
     console.warn('[exam] 按需加载失败：', err);
     return false;
   });
  return examLoadPromise;
}
function examRetryLoad() {
  examLoadState = 'idle'; examLoadPromise = null;
  ensureExamLoaded().then(ok => { if (ok && typeof examEnter === 'function') examEnter(); });
}

function moveTabIndicator(btn) {
  const bar = document.querySelector('nav.tabbar');
  const ind = bar && bar.querySelector('.tab-ind');
  if (!ind) return;
  const target = btn && btn.classList ? btn : bar.querySelector('button.on');
  if (!target) { ind.classList.remove('on'); return; }
  // 用矩形算，别用 offsetLeft/offsetWidth：tabbar 居中(max-width 560)且按钮是 flex 时，
  // offsetLeft 相对的是 offsetParent，按钮宽度又会被 flex 拉伸，两者组合容易算歪。
  const br = bar.getBoundingClientRect();
  const tr = target.getBoundingClientRect();
  if (!tr.width) { ind.classList.remove('on'); return; }
  const glass = document.documentElement.getAttribute('data-skin') === 'glass';
  if (glass) {
    // 玻璃皮肤：整块胶囊滑到当前 tab 下面（宽度=按钮宽）
    const gw = Math.round(tr.width);
    ind.style.width = gw + 'px';
    ind.style.transform = 'translateX(' + Math.round(tr.left - br.left - (bar.clientLeft || 0)) + 'px)';
  } else {
    const w = Math.round(Math.min(30, Math.max(18, tr.width * 0.34)));
    ind.style.width = w + 'px';
    const x = Math.round(tr.left - br.left + (tr.width - w) / 2);
    ind.style.transform = 'translateX(' + x + 'px)';
  }
  ind.classList.add('on');
}
// 旋转/分屏后 tab 宽度会变，指示条要重算（rAF 去抖，避免连续 resize 抖动）
let tabIndResizeRaf = 0;
window.addEventListener('resize', () => {
  if (tabIndResizeRaf) return;
  tabIndResizeRaf = requestAnimationFrame(() => { tabIndResizeRaf = 0; moveTabIndicator(); });
});

function go(p, btn, dir, opts) {
  opts = opts || {};
  // 重复点击当前 tab：平滑回到顶部，不重放动画、不重建列表
  if (currentPage() === p && !opts.silent) {
    const el = activeScroller();
    if (el) el.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  saveScroll(currentPage()); // 离开前记住滚动位置（页面 display:none 后会丢失）
  if (p !== 'home' && typeof wallSelectMode !== 'undefined' && wallSelectMode) exitWallSelect();
  const target = $('page-' + p);
  // 离开页快速淡出缓冲：先播 150ms 淡出再隐藏（仅视觉，不影响切换时机）
  const leaving = document.querySelector('.page.active');
  // 同时清掉滑动跟手留下的内联 transform/transition，避免残留影响下次入场动画
  document.querySelectorAll('.page').forEach(el => { el.classList.remove('active', 'anim-l', 'anim-r', 'anim-fade', 'anim-leave'); el.style.transform = ''; el.style.transition = ''; });
  if (leaving) {
    leaving.classList.add('anim-leave');
    leaving.addEventListener('animationend', () => leaving.classList.remove('anim-leave'), { once: true });
  }
  target.classList.add('active');
  if (dir) target.classList.add(dir === 'l' ? 'anim-l' : 'anim-r');
  else if (!opts.silent && typeof motionLevel !== 'undefined' && motionLevel === 'rich') {
    // tab 点击/无方向切页：整页 200ms 轻淡入上浮（有方向的滑动切页仍走 anim-l/anim-r）。只在高动效档位开启。
    target.classList.add('anim-fade');
    const clearFade = () => target.classList.remove('anim-fade');
    target.addEventListener('animationend', clearFade, { once: true });
    setTimeout(clearFade, 450);
  }
  // 按页懒渲染：数据变更只把页面标脏；切到该页时才重画。有自定义进页渲染的页面在各自分支里清脏标记
  if (['timeline', 'voice', 'period', 'workouts', 'days', 'summary', 'bin', 'settings'].indexOf(p) < 0) renderPageIfDirty(p);
  // 松手衔接：滑动切页时把手指的最终位移传给入场动画起点（--enter-x）。
  // 手指拖走 100px → 新页从 100px 处滑入，速度继承，不再从固定 16px 跳变。
  // tabbar 点击/返回键等场景不设变量（回落默认 16px）。
  if (dir && typeof opts.enterFrom === 'number' && isFinite(opts.enterFrom)) {
    target.style.setProperty('--enter-x', Math.round(opts.enterFrom) + 'px');
    target.addEventListener('animationend', () => target.style.removeProperty('--enter-x'), { once: true });
  }
  if (!btn) btn = document.querySelector('nav.tabbar button[data-p="' + (PAGE_TAB[p] || p) + '"]');
  document.querySelectorAll('nav.tabbar button').forEach(b => b.classList.remove('on'));
  if (btn) btn.classList.add('on');
  moveTabIndicator(btn); // 指示条跟着当前 tab 滑过去（与页面转场同一节奏）
  // 子页显示返回按钮并切换标题；一级页恢复默认
  $('pageTitle').textContent = PAGE_TITLES[p] || '情侣小站';
  $('backBtn').classList.toggle('show', !!SUB_PAGES[p]);
  // 标题栏只在二级页出现（一级页让位给内容），同步点改成固定悬浮，两种状态下都在右上角
  document.body.dataset.level = SUB_PAGES[p] ? 'sub' : 'main';
  // 滚动：返回（popstate）恢复记忆位置，正常切页回顶
  if (opts.restore) restoreScroll(p);
  else { const el = activeScroller(); if (el) el.scrollTop = 0; }
  if (!opts.silent) pushHist(p, opts.params);
  if (p === 'home') { syncCountHeight(); setTimeout(syncCountHeight, 60); if (typeof syncHomeHero === 'function') syncHomeHero(); setTimeout(() => { if (typeof syncHomeHero === 'function') syncHomeHero(); }, 60); } // 切回首页时补量高度（隐藏时量不到；rAF 在部分 WebView 会被节流，用直接调用+短延时兜底）
  if (p === 'timeline' || p === 'voice') { dirtyPages.delete(p); theirFreshIds = consumeTheirNew(p === 'timeline' ? 'timeline' : 'voices'); if (p === 'timeline') { tlEnterNext = true; renderTimeline(); } else { voiceEnterNext = animOK(); renderVoices(); } } // 进页消费未读：熄红点 + 重渲染出「新」标（时间线/语音带进页入场）
  if (p === 'voice') { scheduleVoicePrefetch(300); }
  if (p === 'period') { dirtyPages.delete('period'); renderPeriods(); } // 进经期页刷新日历与预测（跨月停留后数据可能已更新）
  if (p === 'workouts') { dirtyPages.delete('workouts'); renderWorkouts(); } // 进运动页刷新本週统计与月历（数据可能刚从另一台设备同步过来）
  if (p === 'days') { dirtyPages.delete('days'); renderDayList(); } // 进自定义纪念日子页刷新列表
  if (p === 'exam') ensureExamLoaded().then(ok => { if (ok && typeof examEnter === 'function') examEnter(); });
  // 软考高项：脚本按需注入，加载完成后再渲染（避免自愈式白屏）
  if (p === 'summary') { // 年度小结：没有 month 参数时回到全年视图
    if (typeof sanitizeSummaryMonth === 'function') SUM_MONTH = sanitizeSummaryMonth(opts.params && opts.params.month);
    dirtyPages.delete('summary'); renderSummary();
  } // 年度小结：进入时重新统计（数据可能刚同步过来）
  if (p === 'bin') { dirtyPages.delete('bin'); renderBin(); } // 回收站：进入时重新扫墓碑（删除时间可能已过期）
  if (p === 'settings') { if (!renderPageIfDirty('settings')) renderPhotoCacheRow(); } // 脏了整页重画；否则只重算缓存数字（缓存量在别的页会变）
  updateFab(p);
  // 深链参数（时间线记录 id / 小结月份）等所有渲染完成后再定位
  applyRouteParams(p, opts.params);
  // 进页编排放在所有 render 之后（否则列表被上面的 renderTimeline/renderVoices 覆盖掉，动画等于没播）。
  // 双 rAF：等本帧渲染做完再逐条写 delay（受动效档位与 reduced-motion 控制）。
  const enterP = p;
  // 首页/时间线/更多/心愿/语音：进入后编排内容（整页转场 + 列表浮入错开节奏；时间线只编排首屏前 6 条）
  if (enterP === 'home' || enterP === 'timeline' || enterP === 'more' || enterP === 'wishes' || enterP === 'voice') requestAnimationFrame(() => requestAnimationFrame(() => animatePageEnter(enterP)));

}
/* ===== 滚动容器定位 + 按页滚动记忆（display:none 会丢滚动位置，返回时恢复） ===== */
function activeScroller() {
  const page = document.querySelector('.page.active');
  if (!page) return null;
  return page.querySelector('.scroll-area') || page;
}
const scrollMem = new Map(); // 页面名 -> 离开时的滚动位置
function saveScroll(p) { if (!p) return; const el = activeScroller(); if (el) scrollMem.set(p, el.scrollTop); }
function restoreScroll(p) {
  const el = activeScroller();
  if (!el || !scrollMem.has(p)) return;
  const y = scrollMem.get(p);
  el.scrollTop = y;
  setTimeout(() => { if (activeScroller() === el) el.scrollTop = y; }, 60); // rAF 在部分 WebView 会被节流，短延时兜底（与 syncCountHeight 同策略）
}
/* ===== 通用下拉刷新：时间线 / 心愿 / 胶囊 / 经期共用（顶部下拉，松手刷新） =====
   scrollEl：真正滚动的容器。绝大多数页面是 .scroll-area 局部滚动，
   经期页特殊——滚动发生在整页 #page-period 上（.scroll-area 是 overflow:visible），
   必须显式传入，否则 scrollTop 恒 0，「是否在顶部」判断失效 →
   页面中部上滑回看时误触发下拉刷新（2026-12-01 实测踩坑）。 */
function enablePullRefresh(pageEl, scrollEl) {
  const area = scrollEl || (pageEl && pageEl.querySelector('.scroll-area'));
  if (!area) return;
  const ind = document.createElement('div');
  ind.className = 'pull-hint';
  ind.innerHTML = '<span class="ico">↓</span><span class="txt">下拉刷新</span>';
  area.insertBefore(ind, area.firstChild);
  const txt = ind.querySelector('.txt');
  const THRESHOLD = 60;
  let startY = 0, startX = 0, dist = 0, active = false, loading = false, axisOk = false, sawDown = false;
  area.addEventListener('touchstart', e => {
    if (loading || area.scrollTop > 0) return;
    startY = e.touches[0].clientY; startX = e.touches[0].clientX; dist = 0; active = true; axisOk = false; sawDown = false;
  }, { passive: true });
  area.addEventListener('touchmove', e => {
    if (!active || loading) return;
    const dy = e.touches[0].clientY - startY;
    const dx = e.touches[0].clientX - startX;
    // 轴向判定（与左右滑动切页的标准对齐，且更严格）：只有纵向明显占优才认领下拉手势。
    // 原来只看 dy，斜 45° 的滑屏手势会被下拉刷新和切页同时认领——表现为翻页时列表先被拉出一段。
    if (!axisOk) {
      if (dy > 12 && Math.abs(dy) > Math.abs(dx) * 1.5) axisOk = true;
      else if (Math.abs(dx) > 8 || dy < -8) { active = false; return; } // 横向意图/向上滚：放弃，交给切页或滚动
    }
    if (!axisOk) return;
    // 上滑回看守卫：本次手势若先出现过明显的向上滚动（dy < -12），即使随后回拉
    // 也不认领——那是「滑回去再看一眼」，不是刷新意图。经期页整页滚动场景的必修。
    if (dy < -12) sawDown = true;
    dist = dy;
    if (sawDown) { ind.style.height = '0px'; ind.classList.remove('ready'); return; }
    if (dist <= 0) { ind.style.height = '0px'; ind.classList.remove('ready'); return; }
    if (e.cancelable) e.preventDefault();
    const h = Math.min(dist * 0.5, 80);
    ind.style.transition = 'none';
    ind.style.height = h + 'px';
    ind.classList.toggle('ready', h >= THRESHOLD);
    txt.textContent = h >= THRESHOLD ? '松开刷新' : '下拉刷新';
  }, { passive: false });
  const finish = async () => {
    if (!active || loading) return;
    active = false;
    ind.style.transition = '';
    if (dist > 0 && ind.offsetHeight >= THRESHOLD) {
      loading = true;
      ind.classList.remove('ready'); ind.classList.add('loading');
      ind.style.height = '48px';
      txt.textContent = '刷新中…';
      try { await syncOnEnter({ force: true }); } catch (e) {}
      loading = false;
      ind.classList.remove('loading');
      txt.textContent = '下拉刷新';
    }
    ind.style.height = '0px';
  };
  area.addEventListener('touchend', finish);
  area.addEventListener('touchcancel', finish);
}
['timeline', 'wishes', 'voice', 'period'].forEach(p => {
  const page = $('page-' + p);
  // 经期页整页滚动：把真正的滚动容器（页面本身）传给下拉刷新
  enablePullRefresh(page, p === 'period' ? page : null);
});
/* ===== 左右滑动切换页面 ===== */
// 一级页 = 底部导航 5 页可左右滑；语音/经期/设置为子页，右滑固定返回「更多」
const TAB_ORDER = ['home', 'timeline', 'wishes', 'voice', 'more'];
onSwipe(document.querySelector('main'), {
  min: 50, ratio: 1.4, flick: 24,
  guard: e => tlSwipeLock || e.target.closest('#countPager, #calGrid, input, textarea, select, button'), // 长按进行中时放弃本次滑屏手势，避免与动作面板竞争
  // 跟手拖拽：当前页随手势平移（0.7 阻尼更跟手；到边只剩 0.28，暗示到头了）
  onMove: dx => {
    const cur = document.querySelector('.page.active');
    if (!cur) return;
    const idx = TAB_ORDER.indexOf(cur.id.replace('page-', ''));
    const isSub = idx < 0; // 子页：右滑返回，左滑视为到边
    const edge = isSub ? dx < 0 : ((idx <= 0 && dx > 0) || (idx >= TAB_ORDER.length - 1 && dx < 0));
    cur.style.transition = 'none';
    cur.style.transform = `translateX(${Math.round(dx * (edge ? 0.28 : 0.7))}px)`;
  },
  // 松手未达切换阈值时弹回原位（切页时 go() 会直接清掉内联样式，不冲突）
  onEnd: () => {
    const cur = document.querySelector('.page.active');
    if (!cur || !cur.style.transform) return;
    cur.style.transition = 'transform .22s ease';
    cur.style.transform = '';
    setTimeout(() => { cur.style.transition = ''; }, 240);
  }
}, dx => {
  const cur = document.querySelector('.page.active');
  const name = cur ? cur.id.replace('page-', '') : '';
  const idx = TAB_ORDER.indexOf(name);
  if (idx < 0) { // 子页：右滑返回（与返回按钮 / 物理返回键同一历史栈语义）
    if (dx > 0) goBack();
    return;
  }
  const next = idx + (dx < 0 ? 1 : -1);
  if (next >= 0 && next < TAB_ORDER.length) {
    // 松手衔接：把手指的最终位移交给新页的入场起点（正负号随方向翻转——
    // 左滑(dx<0)新页应从右侧 +dx 处滑入，右滑(dx>0)则从左侧 -dx 处滑入）
    go(TAB_ORDER[next], null, dx < 0 ? 'l' : 'r', { enterFrom: dx < 0 ? Math.min(60, Math.abs(dx)) : -Math.min(60, Math.abs(dx)) });
  }
});

/* ---- 按页懒渲染：数据变更只把页面标脏，进入该页时才重绘（不再一次重画全部 11 页） ---- */
const PAGE_RENDERERS = {
  home: () => renderHome(),
  timeline: () => renderTimeline(),
  wishes: () => renderWishes(),
  capsule: () => renderCapsules(),
  voice: () => renderVoices(),
  period: () => renderPeriods(),
  workouts: () => renderWorkouts(),
  days: () => renderDayList(),
  summary: () => renderSummary(),
  bin: () => renderBin(),
  settings: () => renderSettings(),
  more: () => {}, // 纯静态
  exam: () => {}, // 软考进入时自行渲染（ensureExamLoaded → examEnter）
};
const dirtyPages = new Set(Object.keys(PAGES));
function renderPageIfDirty(p) {
  if (!dirtyPages.has(p)) return false;
  dirtyPages.delete(p);
  const fn = PAGE_RENDERERS[p];
  if (fn) fn();
  return true;
}
function renderAll() {
  Object.keys(PAGES).forEach(k => dirtyPages.add(k));
  renderPageIfDirty(currentPage()); // 只渲染当前可见页；其余页面等切过去时再画
  refreshCacheUI(); // 同步时间/计数是全局数字，跟随数据刷新
  renderTabDots(); // 红点跟随最新数据（删除/对方撤回后未读集合可能失效）
  // 深链目标可能刚同步下来（boot()/pullLatest 后 importData → renderAll），再试一次定位
  if (tlDeepId && typeof tryTimelineDeepLink === 'function') tryTimelineDeepLink();
}
/* 深链参数：时间线记录 id / 小结月份（其余页面无参） */
function applyRouteParams(p, params) {
  params = params || {};
  if (p === 'timeline') {
    if (params.id) applyTimelineDeepLink(params.id);
    else clearTimelineDeepLink();
  } else {
    clearTimelineDeepLink();
  }
}

$('tlPhoto').addEventListener('change', onPhotoChange);
$('tlPhotoRaw').addEventListener('change', onPhotoChange);
$('tlText').addEventListener('input', () => { scheduleSaveTlDraft(); tlSyncInputUI(); });
$('tlDate').addEventListener('change', scheduleSaveTlDraft);
// 地点输入联想：打字实时过滤历史地点 chips；聚焦空框弹全量历史
$('tlPlace').addEventListener('input', () => { scheduleSaveTlDraft(); filterPlaceChips('tlPlace'); });
$('tlPlace').addEventListener('focus', () => { if (!$('tlPlace').value.trim()) renderPlaceChips('tlPlace'); });
$('wallInput').addEventListener('change', onWallChange);
// 同步入口：顶部进度线只做「过程反馈」不可点；需要操作时由 #syncBar 横幅提供「立即同步 / 去设置」
// 搜索防抖 150ms：避免每敲一个字符就全量重建 DOM + 重走照片缓存
let tlSearchTimer = null;
$('tlSearch').addEventListener('input', () => { clearTimeout(tlSearchTimer); tlSearchTimer = setTimeout(renderTimeline, 150); });
// Esc 快速清空搜索（桌面端习惯，移动端不影响）；Enter 立即搜索并记入最近历史
$('tlSearch').addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('tlSearch').value) { e.preventDefault(); tlClearSearch(); return; }
  if (e.key === 'Enter') { e.preventDefault(); saveTlSearchHist($('tlSearch').value); clearTimeout(tlSearchTimer); renderTimeline(); }
});
$('tlSearch').addEventListener('blur', () => { if ($('tlSearch').value.trim()) { saveTlSearchHist($('tlSearch').value); renderTlSearchHist(); } });
// 时间线正文：Enter 换行；Ctrl/Cmd+Enter 发布。
// 中文输入法选词时按 Enter 不能触发发布（isComposing / keyCode 229）
$('tlText').addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); tlComposeSubmit(); }
});
// 粘贴 / 拖拽图片进输入框：直接进待上传队列（复用 9 张上限与压缩逻辑）
$('tlText').addEventListener('paste', e => {
  const items = (e.clipboardData && e.clipboardData.items) || [];
  const files = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.kind === 'file' && it.type && it.type.indexOf('image/') === 0) { const f = it.getAsFile(); if (f) files.push(f); }
  }
  if (files.length) { e.preventDefault(); tlAddFiles(files); }
});
$('tlText').addEventListener('dragover', e => { e.preventDefault(); });
$('tlText').addEventListener('drop', e => {
  const fs = (e.dataTransfer && e.dataTransfer.files) ? Array.prototype.slice.call(e.dataTransfer.files) : [];
  if (fs.length) { e.preventDefault(); tlAddFiles(fs); }
});
$('wishText').addEventListener('keydown', e => { if (e.key === 'Enter') addWish(); });
$('tagInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); confirmAddTag(); } });
$('tlTagInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); confirmAddTlTag(); } });
// 时间胶囊正文：同上，Enter 换行，Ctrl/Cmd+Enter 封存
$('capText').addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addCapsule(); }
});
$('dayName').addEventListener('keydown', e => { if (e.key === 'Enter') addDay(); });
$('whoBd1').addEventListener('change', () => updateBdCur());
$('whoBd2').addEventListener('change', () => updateBdCur());

// 默认时间线日期 = 今天；录音提示文案与 MAX_SECONDS 保持单一来源；语音播放器事件只需绑定一次
(() => { $('tlDate').value = fmtDay(new Date()); $('recTip').textContent = `点击开始录音，最长 ${MAX_SECONDS} 秒`; renderTlTagPicker(); })();
bindVoicePlayer();
initMotion(); // 读回动效档位并写到 body[data-motion]，供 CSS 降级规则使用
// iOS Safari 的 :active 按压态需要至少一个全局 touchstart 监听（玻璃皮肤的卡片/列表按压反馈依赖它）
document.addEventListener('touchstart', () => {}, { passive: true });
// 点正在打字的情话 → 立刻显示全文
(() => { const q = $('quote'); if (q) q.addEventListener('click', finishQuoteType); })();
// 深链接：按 hash 打开对应页（刷新 / 通知跳转 / 桌面快捷方式可直达，支持 ?id= / ?month=）
// 首条历史用 replaceState 占位
(function bootRoute() {
  const rh = routeFromHash(location.hash);
  const known = isKnownPage(rh.page);
  const p = known ? rh.page : 'timeline';
  const params = known ? rh.params : {};
  // 首帧就要定好标题栏层级（默认落地页是 timeline，不会经过 go()，这里必须自己设一次）
  document.body.dataset.level = SUB_PAGES[p] ? 'sub' : 'main';
  curRouteKey = routeHash(p, params);
  try { history.replaceState({ p: p, params: params }, '', curRouteKey); } catch (e) { /* file:// 等环境忽略 */ }
  if (p !== 'timeline') go(p, null, '', { silent: true, params: params });
  else updateFab('timeline');
  // 深链直达 #exam：go() 里已经触发按需加载；这里不重复调用，避免二次注入
})();
renderAll();
// 首屏数据渲染完再应用深链参数（时间线 id 定位需要目标节点已存在）
applyRouteParams(currentPage(), routeFromHash(location.hash).params);
// 首屏渲染完成后再补一次进页编排：默认落地时间线不经过 go()，上面那次拿到的是空列表
(() => { const cur = document.querySelector('.page.active'); if (cur && cur.id) animatePageEnter(cur.id.replace('page-', '')); })();
// 首屏 tab 指示条定位（此时按钮宽度才量得准；字体/安全区加载完再补一次）
moveTabIndicator();
setTimeout(() => moveTabIndicator(), 300);
boot().catch(err => console.error('启动同步流程异常：', err));
