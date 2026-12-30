'use strict';
/* ================= 首页 ================= */
/* 值得期待的日子：翻页状态与手势 */
let countPage = 0;
function goCountPage(i) {
  const total = $('countList').children.length || 1;
  countPage = Math.max(0, Math.min(total - 1, i));
  $('countList').style.transform = `translateX(-${countPage * 100}%)`;
  [...$('countDots').children].forEach((d, k) => d.classList.toggle('on', k === countPage));
  syncCountHeight();
}
// 通用左右滑动手势：轴向锁定（先判定横/竖，避免与页面滚动误触）+ 跟手拖拽回调 + 快速轻扫判定
function onSwipe(el, opt, cb) {
  if (!el) return;
  let x0 = null, y0 = null, t0 = 0, axis = null; // axis: 'x' 已锁定水平 / 'y' 已锁定垂直 / null 未判定
  const reset = () => { x0 = y0 = null; axis = null; if (opt.onEnd) opt.onEnd(); };
  el.addEventListener('touchstart', e => {
    if (e.touches.length === 1 && !(opt.guard && opt.guard(e))) { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now(); axis = null; }
    else x0 = null;
  }, { passive: true });
  el.addEventListener('touchmove', e => {
    if (x0 === null) return;
    const dx = e.touches[0].clientX - x0, dy = e.touches[0].clientY - y0;
    if (axis === null) { // 位移超过 8px 才锁轴向，且水平需明显占优（1.2 倍），轻微抖动不误判
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) axis = 'x';
      else if (Math.abs(dy) > 12) axis = 'y';
    }
    if (axis === 'x') {
      if (e.cancelable) e.preventDefault(); // 锁定横向后拦掉垂直滚动，跟手拖拽不抖
      if (opt.onMove) opt.onMove(dx);
    }
  }, { passive: false });
  el.addEventListener('touchcancel', reset, { passive: true });
  el.addEventListener('touchend', e => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0;
    const dy = e.changedTouches[0].clientY - y0;
    const dt = Date.now() - t0;
    // 已锁定水平：位移达标或 300ms 内的快速轻扫即可切换；未锁定（极短滑动）沿用距离+角度判定
    const ok = axis === 'x'
      ? (Math.abs(dx) >= opt.min || (dt < 300 && Math.abs(dx) >= (opt.flick || opt.min)))
      : (axis === null && Math.abs(dx) >= opt.min && Math.abs(dx) >= Math.abs(dy) * opt.ratio);
    reset();
    if (ok) cb(dx);
  }, { passive: true });
}
// 值得期待的日子：左右滑动翻页（跟手拖动轨道，松手回弹或翻页）
onSwipe($('countPager'), {
  min: 36, ratio: 1.3, flick: 20,
  onMove: dx => {
    const track = $('countList'); if (!track) return;
    const total = track.children.length;
    const edge = (countPage <= 0 && dx > 0) || (countPage >= total - 1 && dx < 0); // 首/末页往外拖
    track.style.transition = 'none';
    track.style.transform = `translateX(calc(-${countPage * 100}% + ${Math.round(dx * (edge ? 0.25 : 0.5))}px))`;
  },
  onEnd: () => {
    const track = $('countList'); if (!track) return;
    track.style.transition = ''; // 恢复 CSS 里的 .28s 过渡
    track.style.transform = `translateX(-${countPage * 100}%)`; // 弹回当前页（翻页时 goCountPage 会接着设新位置）
  }
}, dx => goCountPage(countPage + (dx < 0 ? 1 : -1)));
// 尺寸变化后按当前页重新定高
window.addEventListener('resize', syncCountHeight);

/* ---- 纪念日数字滚动：每天首次打开首页，数字从 0 滚到当前天数（~700ms）----
   给「每一天都在积累」一个可感知的载体。只在每天首次渲染时播放：
   存 coupleDaysRollAt 记录上次播放的日期，同一天内切页/重渲染都不再重播。
   数字过大时从 70% 处起滚（3000 天从 0 滚太拖沓）。 */
const DAYS_ROLL_KEY = 'coupleDaysRollAt';
/* ================= 动效档位 & 进场编排 =================
   rich（默认）/ less（只关氛围）/ off（等价系统「减弱动态效果」）。
   系统 prefers-reduced-motion 只决定「用户没选过时的默认值」，不再覆盖用户的选择：
   - 没存过档位 + 系统要求减弱 → 默认 off（尊重系统）
   - 用户在设置里点过档位 → 以用户为准（Android 开了「移除动画」也能看动画） */
const MOTION_KEY = 'coupleMotion';
let motionLevel = 'rich';
function sysReduced() {
  try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
}
function animOK() { return motionLevel !== 'off'; }
function motionSaved() {
  try { return !!localStorage.getItem(MOTION_KEY); } catch (e) { return true; }
}
function applyMotion(v, persist) {
  motionLevel = (v === 'less' || v === 'off') ? v : 'rich';
  try { document.body.setAttribute('data-motion', motionLevel); } catch (e) {}
  if (persist !== false) { try { localStorage.setItem(MOTION_KEY, motionLevel); } catch (e) {} }
}
function setMotion(v) {
  applyMotion(v, true);
  renderMotionRow();
  startPetals(); // 档位切换即时生效：rich 重开、less/off 立刻停
  toast(v === 'off' ? '动效已关闭' : v === 'less' ? '动效已调为「克制」' : (sysReduced() ? '已按你的选择强制播放 ✨' : '动效已全开 ✨'));
}
function renderMotionRow() {
  const row = $('motionRow');
  if (!row) return;
  [...row.querySelectorAll('button')].forEach(b => b.classList.toggle('on', b.dataset.m === motionLevel));
  const tip = $('motionSysTip');
  if (!tip) return;
  if (sysReduced() && !motionSaved()) {
    tip.style.display = '';
    tip.textContent = '系统开启了「减弱动态效果」，所以这里默认是「关闭」。想动起来就点上面的「丰富」。';
  } else if (sysReduced() && motionLevel === 'rich') {
    tip.style.display = '';
    tip.textContent = '系统开启了「减弱动态效果」，当前按你的选择强制播放。';
  } else {
    tip.style.display = 'none';
  }
}
function initMotion() {
  let v = null;
  try { v = localStorage.getItem(MOTION_KEY); } catch (e) {}
  const auto = !v;
  if (auto) v = sysReduced() ? 'off' : 'rich';
  applyMotion(v, !auto); // 自动判定不落盘，避免把「跟随系统」写死成用户选择
  renderMotionRow();
  startPetals();
}
/* 首页 hero 花瓣层：canvas 绘制，只走 transform/alpha，~30fps，页面不可见或非 rich 档自动停。 */
let petalRaf = 0, petalParts = [], petalSize = { w: 0, h: 0, dpr: 0 }, petalLast = 0, petalPainted = false;
function petalSeed(w, h) {
  petalParts = new Array(40).fill(0).map(() => ({
    x: Math.random() * w,
    y: Math.random() * h,
    r: 5 + Math.random() * 7,          // 5~12px：再小就只剩噪点了
    rot: Math.random() * Math.PI * 2,
    vx: (Math.random() - 0.5) * 0.34,
    vy: 0.3 + Math.random() * 0.75,
    sway: 1 + Math.random() * 2.2,
    phase: Math.random() * Math.PI * 2,
    a: 0.2 + Math.random() * 0.22,     // 0.20~0.42：落在白色卡片上也看得见
    warm: Math.random() < 0.6          // 六成粉、四成白
  }));
}
function petalDraw(ctx, w, h) {
  ctx.clearRect(0, 0, w, h);
  for (const p of petalParts) {
    ctx.fillStyle = p.warm ? '#ee5c92' : '#ffffff';
    p.phase += 0.016;
    p.y += p.vy;
    p.x += p.vx + Math.sin(p.phase) * p.sway * 0.2;
    p.rot += 0.006;
    if (p.y - 14 > h) { p.y = -14; p.x = Math.random() * w; }
    if (p.x < -18) p.x = w + 18; else if (p.x > w + 18) p.x = -18;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.globalAlpha = p.a;
    ctx.beginPath();
    ctx.moveTo(0, p.r * 0.36);
    ctx.bezierCurveTo(p.r * 0.95, -p.r * 0.3, p.r * 0.55, -p.r * 1.05, 0, -p.r * 0.5);
    ctx.bezierCurveTo(-p.r * 0.55, -p.r * 1.05, -p.r * 0.95, -p.r * 0.3, 0, p.r * 0.36);
    ctx.fill();
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}
function petalTick(ts) {
  petalRaf = requestAnimationFrame(petalTick);
  const cv = $('petalFx');
  const page = $('page-home');
  if (!cv || !page) return;
  if (!page.classList.contains('active')) {          // 离开首页：擦掉最后一帧，免得花瓣定格在别的页面上
    if (petalPainted) { const c0 = cv.getContext('2d'); if (c0) c0.clearRect(0, 0, petalSize.w, petalSize.h); petalPainted = false; }
    return;
  }
  if (document.hidden) return;                       // 后台只暂停，回来接着飘
  if (ts - petalLast < 32) return; // 约 30fps，省电
  petalLast = ts;
  const rect = cv.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round(rect.width), h = Math.round(rect.height);
  if (petalSize.w !== w || petalSize.h !== h || petalSize.dpr !== dpr) {
    petalSize = { w, h, dpr };
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const c = cv.getContext('2d');
    if (!c) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    petalSeed(w, h);
  }
  const ctx = cv.getContext('2d');
  if (ctx) { petalDraw(ctx, w, h); petalPainted = true; }
}
function stopPetals() {
  if (petalRaf) cancelAnimationFrame(petalRaf);
  petalRaf = 0;
  const cv = $('petalFx');
  if (cv) { const c = cv.getContext('2d'); if (c) c.clearRect(0, 0, cv.width, cv.height); }
  petalPainted = false;
}
function startPetals() {
  stopPetals();
  if (!animOK() || motionLevel === 'less') return; // off / 克制档 / 系统减弱动态效果 → 不启动
  petalRaf = requestAnimationFrame(petalTick);
}

/* 列表入场编排：逐条写 animation-delay；动画结束即清，并用 dataset.rose 记「已播过」 */
function staggerIn(nodes, step, max, replay) {
  if (!animOK()) return;
  nodes.slice(0, max || 8).forEach((el, i) => {
    el.dataset.rose = '1';
    if (replay) { el.classList.remove('rise-in'); void el.offsetWidth; }
    el.style.animationDelay = (i * step) + 'ms';
    el.classList.add('rise-in');
    const clear = () => { el.classList.remove('rise-in'); el.style.animationDelay = ''; };
    // 隐藏页里动画不会跑，animationend 永远不来：加一次定时兜底，避免类名残留
    el.addEventListener('animationend', clear, { once: true });
    setTimeout(clear, 900 + i * step);
  });
}
/* 首屏之下的卡片：滚进视口时轻微上浮一次。弱网/低端机上省掉「进场即全部动画」的负担 */
let riseObserver = null;
function observeRiseIn() {
  if (!('IntersectionObserver' in window) || !animOK()) return;
  const nodes = [...document.querySelectorAll('#page-home .card')].filter(el => el.dataset.pendingRise);
  if (!nodes.length) return;
  if (!riseObserver) {
    riseObserver = new IntersectionObserver(list => {
      list.forEach(e => {
        if (!e.isIntersecting) return;
        const n = e.target;
        riseObserver.unobserve(n);
        delete n.dataset.pendingRise;
        if (n.dataset.rose) return;
        staggerIn([n], 0, 1);
      });
    }, { rootMargin: '0px 0px -8% 0px' });
  }
  nodes.forEach(n => riseObserver.observe(n));
}
/* 进页编排：整页动交给转场（.anim-l/.anim-r），这里只做「内容动」。
   首页：每次进入都播——hero 单独起范儿，卡片只编排首屏可见的前 6 张，其余交给 observeRiseIn。
   时间线：每次进入对首屏可见的前 6 条记录逐条浮入；长列表不整表编排（滚动交给用户）。 */
function animatePageEnter(p) {
  const box = $('page-' + p);
  if (!box) return;
  if (!animOK()) {
    // 动效关闭/减弱时把预置的隐藏态清掉，否则列表会一直隐形
    box.querySelectorAll('.tl-item.tl-pre, .voice-item.voice-pre').forEach(el => el.classList.remove('tl-pre', 'voice-pre'));
    return;
  }
  if (p === 'home') {
    // hero 每次进首页都起范儿（很轻，叠在整页转场上不打架）
    const hero = box.querySelector('.hero');
    if (hero) {
      hero.classList.remove('hero-in');
      void hero.offsetWidth;                 // 强制重排，保证重复进入也能重播
      hero.classList.add('hero-in');
      const offHero = () => hero.classList.remove('hero-in');
      hero.addEventListener('animationend', offHero, { once: true });
      setTimeout(offHero, 900);
    }
    // 卡片同样每次都重排一次：只在冷启动播，切回首页就看不见任何动静
    box.dataset.staggerDone = '1';
    const cards = [...box.querySelectorAll('.card')].filter(el => el.offsetParent !== null);
    const fold = innerHeight;
    const firstScreen = cards.filter(c => c.getBoundingClientRect().top < fold);
    cards.forEach(c => { if (firstScreen.indexOf(c) < 0) c.dataset.pendingRise = '1'; });
    setTimeout(() => staggerIn(firstScreen, 55, 6, true), 150);  // 让整页转场先落定再起
    setTimeout(observeRiseIn, 700);
    return;
  }
  if (p === 'timeline') {
    const list = $('tlList');
    if (!list) return;
    // 进入时间线：首屏卡片在渲染时已预置为 tl-pre（首帧即隐藏），这里逐条过渡浮现。
    // 若没有预置（渲染被跳过），什么都不做——避免「先完整显示再被隐藏」的闪烁。
    const token = ++tlEnterTimers;
    setTimeout(() => {
      if (token !== tlEnterTimers) return; // 已有更新的入场接管（快速连续进页）
      const pres = [...list.querySelectorAll('.tl-item.tl-pre')];
      if (!pres.length) return;
      pres.forEach((el, i) => { el.style.transitionDelay = (i * 45) + 'ms'; el.classList.remove('tl-pre'); });
      setTimeout(() => pres.forEach(el => { el.style.transitionDelay = ''; }), pres.length * 45 + 430);
    }, 160);
    return;
  }
  if (p === 'more') {
    // 更多页：入口卡片整组逐条上浮（静态 DOM，一次编排）
    const items = [...box.querySelectorAll('.more-item')].filter(el => el.offsetParent !== null);
    setTimeout(() => staggerIn(items, 45, 8, true), 160);
    return;
  }
  if (p === 'wishes') {
    // 心愿页：首屏可见的前 6 张心愿卡逐条上浮（与首页同节奏；列表由 renderAll/commit 维护，这里只编排）
    const cards = [...box.querySelectorAll('.wish-item')].filter(el => el.getBoundingClientRect().top < innerHeight);
    setTimeout(() => staggerIn(cards, 50, 6, true), 160);
    return;
  }
  if (p === 'voice') {
    // 语音页：与时间线一致——首屏语音条逐条浮现（渲染时已预置 voice-pre，首帧即隐藏）。
    // 与时间线共用 tlEnterTimers 防快速连续进页的竞争。
    const list = $('voiceList');
    if (!list) return;
    const token = ++tlEnterTimers;
    setTimeout(() => {
      if (token !== tlEnterTimers) return; // 已有更新的入场接管
      const pres = [...list.querySelectorAll('.voice-item.voice-pre')];
      if (!pres.length) return;
      pres.forEach((el, i) => { el.style.transitionDelay = (i * 45) + 'ms'; el.classList.remove('voice-pre'); });
      setTimeout(() => pres.forEach(el => { el.style.transitionDelay = ''; }), pres.length * 45 + 430);
    }, 160);
    return;
  }
}

/* 天数翻牌：每位数字一列滚动（替代原先看不见的数字递增）。
   列高 1.1em 必须与 CSS .hero .days .dg 的行高一致。 */
function setDaysCounter(el, val) {
  if (!el) return;
  if (typeof val !== 'number') { el.textContent = val; return; }
  let lastDay = '';
  try { lastDay = localStorage.getItem(DAYS_ROLL_KEY) || ''; } catch (e) {}
  const today = fmtDay(new Date());
  const firstToday = lastDay !== today;
  const digits = String(val);
  el.setAttribute('aria-label', val + ' 天');
  el.innerHTML = digits.split('').map(() => {
    let s = '<span class="dg"><span class="dg-in">';
    for (let k = 0; k < 10; k++) s += '<i>' + k + '</i>';
    return s + '</span></span>';
  }).join('');
  const cols = [...el.querySelectorAll('.dg')];
  const run = animOK() && firstToday;
  cols.forEach((col, idx) => {
    const n = Number(digits[idx]) || 0;
    const inner = col.querySelector('.dg-in');
    const to = 'translateY(-' + (n * 1.1).toFixed(2) + 'em)';
    if (!run) { inner.style.transform = to; return; }
    inner.style.transform = 'translateY(0)';
    inner.style.transition = 'transform .7s cubic-bezier(.22,.9,.32,1) ' + (idx * 60) + 'ms';
    requestAnimationFrame(() => requestAnimationFrame(() => { inner.style.transform = to; }));
  });
  try { localStorage.setItem(DAYS_ROLL_KEY, today); } catch (e) {}
}

// 轨道高度跟随当前页，避免短页留大片空白
function syncCountHeight() {
  const track = $('countList');
  if (!track) return;
  // 首页隐藏时（display:none）offsetHeight 恒为 0，绝不能写内联高度，否则切回首页会整个消失
  if (!$('page-home').classList.contains('active')) { track.style.height = ''; return; }
  const cur = track.children[countPage];
  track.style.height = cur ? cur.offsetHeight + 'px' : '';
}

/* ---- 首页经期速览：无记录时整块隐藏，避免空卡片占位 ---- */
// 复用 nextPeriod / avgCycle / avgLen / dayState，保证与「经期记录」页的预测口径完全一致
// 双视角：录入方看管理态（现状），对方看关怀卡（「TA 的经期约 N 天后 · 多担待」）。
// 录入方按数据推断（谁录的记录谁负责），不硬编码 me 值——换手机/改身份也不会错。
function renderHomePeriod() {
  const card = $('homePerCard'), body = $('homePerBody');
  if (!card || !body) return;
  const ps = validPeriods();
  if (!ps.length) { card.style.display = 'none'; return; }
  card.style.display = '';
  const td = fmtDay(new Date());
  const st = dayState(td);
  // 录入方推断：优先看记录的 author；老数据没有 author 时，看本机有没有亲手记过经期。
  // 旧实现回退到「S.me === 1 即录入方」，2026-12-08 实测把男方判成了录入方（只看到倒计时、
  // 看不到关怀卡），正好反了 —— 认不出人时一律按「关心方」呈现，绝不误显管理态。
  const recAuthor = (ps.find(x => x.author) || {}).author || '';
  let isRecorder = false;
  if (recAuthor) isRecorder = recAuthor === myName();
  else { try { isRecorder = localStorage.getItem(scopedKey('couplePeriodRecorder')) === '1'; } catch (e) { isRecorder = false; } }
  /* ---- 对方端：关怀卡（不暴露细节天数区间，只给「怎么对待 TA」） ---- */
  if (!isRecorder) {
    const nx = nextPeriod();
    const d = daysTo(nx);
    let care = '', tip = '';
    if (st === 'on') {
      const p = ps.find(x => td >= x.start && (!x.end || td <= x.end));
      care = `TA 的经期进行中（第 ${diffDays(td, p.start) + 1} 天）`;
      tip = '今晚的碗我洗，热水袋先充上';
    } else if (d !== null && d <= 3) {
      care = d > 0 ? `TA 的经期快到了 · ${d} 天后` : 'TA 的经期预计就在这几天';
      tip = '这几天可能不太舒服，别硬撑，说一声我就来';
    } else if (periodShowAlways() && d !== null) {
      // 用户主动开启「首页平时也显示下次预计」：只给下次预计，不展示历史区间细节
      care = d > 0 ? `TA 的经期预计还有 ${d} 天` : 'TA 的经期预计就在这几天';
      tip = '首页按你的设置展示预计日期，提前留意一下就好';
    } else {
      // 默认不出现在首页：天天挂一行经期倒计时，既打扰又暴露隐私
      card.style.display = 'none'; return;
    }
    if (!care) { card.style.display = 'none'; return; }
    body.innerHTML = `<div class="per-home-main care">${esc(care)}</div><div class="per-home-sub">${esc(tip)}</div>`;
    return;
  }
  /* ---- 录入方：管理态（原逻辑不动） ---- */
  let main = '', sub = '', cls = '';
  if (st === 'on') {
    // 今日在经期中：显示第几天，未填结束日时提醒补填
    const p = ps.find(x => td >= x.start && (!x.end || td <= x.end));
    main = `经期第 ${diffDays(td, p.start) + 1} 天`;
    sub = p.end ? `本次记录到 ${mdLabel(p.end)}` : '本次还没填结束日';
    cls = 'on';
  } else {
    const nx = nextPeriod();
    const d = daysTo(nx);
    main = d > 0 ? `距下次约 ${d} 天` : '就在这几天';
    // 临近（3 天内）换个措辞，提醒提前准备
    if (d > 0 && d <= 3) { main = `快到了 · ${d} 天后`; cls = 'soon'; }
    sub = `预计 ${mdLabel(fmtDay(nx))} 前后 · 周期 ${avgCycle()} 天 · 约 ${avgLen()} 天`;
  }
  body.innerHTML = `<div class="per-home-main ${cls}">${esc(main)}</div><div class="per-home-sub">${esc(sub)}</div>`;
}

/* 首页滚动后 hero 收成一行小字（只留天数），滚回顶部再展开；带阈值滞回避免边缘抖动 */
function syncHomeHero() {
  const page = $('page-home'), sc = $('homeScroll');
  if (!page || !sc) return;
  const compact = page.classList.contains('hero-compact');
  const y = sc.scrollTop;
  if (!compact && y > 28) page.classList.add('hero-compact');
  else if (compact && y < 12) page.classList.remove('hero-compact');
}
(function bindHomeHeroScroll() {
  const sc = document.getElementById('homeScroll');
  if (sc) sc.addEventListener('scroll', syncHomeHero, { passive: true });
})();

let heroSweptThisSession = false;
function renderHome() {
  // 首页滚动后把 hero 收成一行小字，只留天数；滚动回顶部再展开
  if (typeof syncHomeHero === 'function') syncHomeHero();
  // 玻璃皮肤：本次会话首次进首页时给 hero 扫一次光（动效克制/关闭时不扫）
  const heroEl = document.querySelector('#page-home .hero');
  if (heroEl && !heroSweptThisSession && motionLevel === 'rich' && document.documentElement.getAttribute('data-skin') === 'glass') {
    heroSweptThisSession = true;
    heroEl.classList.remove('sweep');
    void heroEl.offsetWidth;
    heroEl.classList.add('sweep');
    setTimeout(() => heroEl.classList.remove('sweep'), 1500);
  }
  const ann = S.anniversary;
  $('hTitle').textContent = `${S.name1 || '我'} ♥ ${S.name2 || 'TA'}`;
  setDaysCounter($('hDays'), ann ? Math.max(0, diffDays(fmtDay(new Date()), ann)) : '—');
  $('hSince').textContent = ann ? `自 ${ann.replace(/-/g, '.')} 起，一直在一起` : '去「设置」里填上在一起的日子吧';  // 今日农历（含干支纪年）
  const lt = solarToLunar(new Date());
  $('hLunar').textContent = lt ? `农历${lunarMonthName(lt.month, lt.isLeap)}${lunarDayName(lt.day)} · ${ganzhiYear(lt.year)}年` : '';
  // 值得期待的日子
  const items = [];
  const push = (label, nx, icon, sub, target) => {
    if (!nx) return;
    const d = daysTo(nx);
    // 临近分级：今天高亮 / 明天脉冲 / 7 天内暖色「快了」，其余保持原样
    const soon = d === 0 ? 'today' : d === 1 ? 'tomorrow' : (d <= 7 ? 'soon' : '');
    items.push({ label, num: d === 0 ? `${icon}今天` : d === 1 ? '明天！' : `${d} 天`, sub: sub || '', day: fmtDay(nx), soon, nx, target: target || 'who' });
  };
  push('恋爱周年', nextOf(S.anniversary), '🎉', '', 'who');
  // 生日按农历推算每年对应的公历日期（加载/导入时已统一 normalize 过）
  const bd1 = S.birthday1, bd2 = S.birthday2;
  // 卡片里空间有限，省略「农历」二字；闰月生日也不显示「闰」字，写成「五月十五 · 2027-06-19」
  const shortBd = bd => (bd ? birthdayLabel(bd).replace(/^农历/, '').replace(/^闰/, '') : '');
  push(`${S.name1 || '我'}的生日`, nextLunarBirthday(bd1), '🎂', shortBd(bd1), 'who');
  push(`${S.name2 || 'TA'}的生日`, nextLunarBirthday(bd2), '🎂', shortBd(bd2), 'who');
  S.customDays.filter(c => !c.deleted && c.name && c.date).map(c => ({ c, nx: nextOf(c.date) })).filter(x => x.nx).sort((a, b) => a.nx - b.nx).forEach(x => push(x.c.name, x.nx, '🎉', '', 'days'));
  // 按日期升序：最近的日子排最前，离得远的沉底
  items.sort((a, b) => a.nx - b.nx);
  // 每页 4 个（两行两列），更多则左右滑动翻页
  const PER_PAGE = 4;
  const pages = [];
  for (let i = 0; i < items.length; i += PER_PAGE) pages.push(items.slice(i, i + PER_PAGE));
  // 签名缓存：数据/日期都没变就跳过重建 countList / dots（renderAll 会因同步轮询频繁调用）
  const countSig = JSON.stringify([fmtDay(new Date()), pages.map(pg => pg.map(i => [i.label, i.num, i.sub, i.day, i.soon, i.target]))]);
  const countRoot = $('countList');
  countPage = Math.min(countPage, Math.max(0, pages.length - 1));
  if (countRoot.dataset.sig !== countSig) {
    countRoot.dataset.sig = countSig;
    countRoot.innerHTML = pages.length
      ? pages.map(pg => '<div class="count-page">' + pg.map(i => `<div class="count-item${i.soon ? ' soon-' + i.soon : ''}" role="button" tabindex="0" onclick="homeCountGo('${i.target}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();homeCountGo('${i.target}')}"><div class="label">${esc(i.label)}</div><div class="num">${i.num}</div><div class="date">${i.sub ? `<span class="lbl">${esc(i.sub)} ·</span> ` : ''}<span class="ymd">${esc(i.day)}</span></div></div>`).join('') + '</div>').join('')
      : '<div class="count-page"><div class="empty" role="button" tabindex="0" onclick="openWhoSettings()" style="cursor:pointer"><i class="ico">📅</i>在「设置」里填写农历生日或纪念日<br>就会出现在这里</div></div>';
    $('countDots').innerHTML = pages.length > 1
      ? pages.map((_, i) => `<i class="${i === countPage ? 'on' : ''}" onclick="goCountPage(${i})"></i>`).join('')
      : '';
    countRoot.style.transform = `translateX(-${countPage * 100}%)`;
    syncCountHeight();
  } else {
    countRoot.style.transform = `translateX(-${countPage * 100}%)`;
  }
  // 每日情话：当天有缓存立即显示；没有则延后 800ms 再联网取，
  // 避免和首屏的页面加载/数据同步抢带宽（弱网下那一句话会显著拖慢打开速度）
  if (readQuoteCache()) renderQuote(); else setTimeout(renderQuote, 800);
  // 经期速览（首页直达）
  renderHomePeriod();
  // 照片墙
  renderWall();
  // 首次使用：把资料/同步/通知合成一张三步清单，完成一项勾一项
  renderSetupChecklist();
}
// 值得期待的日子点击：周年/生日 → 设置「我们」分区；自定义纪念日 → 纪念日列表页
function homeCountGo(target) {
  if (target === 'days') { go('days', null, 'l'); return; }
  openWhoSettings();
}
// 初始化清单：填资料 → 连同步 → 开通知。完成一项勾一项，全部完成或用户选择暂不设置时隐藏
function renderSetupChecklist() {
  const el = $('setupChecklist'); if (!el) return;
  let dismissed = false;
  try { dismissed = localStorage.getItem('coupleSetupChecklistDismissed') === '1'; } catch (e) {}
  const profileDone = !!(S.name1 && S.name2 && S.anniversary);
  const cloudDone = typeof cloudReady === 'function' ? cloudReady() : false;
  const notifyDone = typeof setupNotifyDone === 'function' ? setupNotifyDone() : false;
  const allDone = profileDone && cloudDone && notifyDone;
  if (allDone || dismissed) {
    el.style.display = 'none'; el.innerHTML = ''; el.dataset.sig = '';
    return;
  }
  const cfg = (typeof ghCfg === 'function' && ghCfg()) || {};
  let notifyPerm = 'unsupported';
  try { if (typeof pushSupported === 'function' && pushSupported()) notifyPerm = Notification.permission || 'default'; } catch (e) {}
  const notifyReadyEnv = typeof isStandalone === 'function' && (isStandalone() || (typeof isAndroid === 'function' && isAndroid()));
  const sig = JSON.stringify([profileDone, cloudDone, notifyDone, notifyPerm, notifyReadyEnv,
    S.name1 || '', S.name2 || '', S.anniversary || '', cfg.owner || '', cfg.repo || '']);
  el.style.display = 'flex';
  if (el.dataset.sig === sig && el.innerHTML) return;
  el.dataset.sig = sig;
  const doneN = (profileDone ? 1 : 0) + (cloudDone ? 1 : 0) + (notifyDone ? 1 : 0);
  const miss = [];
  if (!S.name1 || !S.name2) miss.push('两个人的名字');
  if (!S.anniversary) miss.push('在一起的日子');
  const pDesc = profileDone
    ? `已填好：${S.name1} ♥ ${S.name2} · ${S.anniversary}`
    : `还差：${miss.join('、')}（生日可选，填了会提醒）`;
  const cDesc = cloudDone
    ? `已连接：${cfg.owner}/${cfg.repo}`
    : '两台设备共用同一个私有仓库，数据自动合并（可选）';
  let nDesc = 'TA 发新内容时，第一时间收到提醒';
  let nLabel = '开启通知';
  let nAct = 'startNotifySetup()';
  if (!cloudDone) {
    nDesc = '先完成第 2 步，再开启通知';
    nLabel = '去连接';
    nAct = 'startCloudSetup()';
  } else if (notifyPerm === 'unsupported') {
    nDesc = '当前环境不支持通知：iPhone 需先添加到主屏幕';
    nLabel = '查看方法'; nAct = "openSettingsTab('notify')";
  } else if (notifyPerm === 'denied') {
    nDesc = '通知权限被拒绝，请到系统设置里允许后回来';
    nLabel = '查看方法'; nAct = "openSettingsTab('notify')";
  } else if (!notifyReadyEnv) {
    nDesc = '先添加到主屏幕，从桌面图标打开再开启';
    nLabel = '查看方法'; nAct = "openSettingsTab('notify')";
  }
  const step = (n, done, title, desc, label, act) =>
    `<div class="setup-step${done ? ' done' : ''}"><span class="ss-ico">${done ? '✓' : n}</span>`
    + `<div class="ss-body"><div class="ss-title">${esc(title)}</div><div class="ss-desc">${esc(desc)}</div></div>`
    + (done ? '' : `<button class="btn small" type="button" onclick="${act}">${esc(label)}</button>`)
    + '</div>';
  el.innerHTML = `<div class="ss-head"><h2>🚀 三步开启情侣小站</h2><span class="ss-progress">已完成 ${doneN}/3</span></div>`
    + step(1, profileDone, '填好你们的名字和纪念日', pDesc, '去填写', 'openWhoSettings()')
    + step(2, cloudDone, '连接 GitHub 同步', cDesc, '去连接', 'startCloudSetup()')
    + step(3, notifyDone, '开启通知', nDesc, nLabel, nAct)
    + '<div class="ss-foot"><button type="button" onclick="dismissSetupChecklist()">暂不设置，先这样</button></div>';
}
function dismissSetupChecklist() {
  try { localStorage.setItem('coupleSetupChecklistDismissed', '1'); } catch (e) {}
  renderSetupChecklist();
}

/* ================= 照片墙：自定义上传，首页展示 ================= */
// 自适应压缩：在 maxSide 内先保清晰度（高画质→逐级降质量），仍超标再缩尺寸，尽量贴近目标体积
// 返回 { dataUrl, w, h, bytes, quality }
function compressToTarget(file, opt) {
  opt = opt || {};
  const maxSide = opt.maxSide || 1600;      // 长边上限：手机屏幕 2~3 倍图，放大看也清晰
  const targetBytes = opt.targetBytes || 260 * 1024;
  const floorQ = 0.55;                       // 质量下限，再低就会出现明显块状噪点
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.onload = ev => {
      const img = new Image();
      img.onerror = () => reject(new Error('图片解析失败'));
      img.onload = () => {
        try {
          const cv = document.createElement('canvas');
          const ctx = cv.getContext('2d');
          let scale = Math.min(1, maxSide / Math.max(img.width, img.height));
          let w = Math.max(1, Math.round(img.width * scale));
          let h = Math.max(1, Math.round(img.height * scale));
          const draw = () => { cv.width = w; cv.height = h; ctx.drawImage(img, 0, 0, w, h); };
          const encode = q => {
            const u = cv.toDataURL('image/jpeg', q);
            const comma = u.indexOf(',');
            return { dataUrl: u, bytes: Math.round((u.length - comma - 1) * 0.75), quality: q };
          };
          draw();
          // 第一轮：0.9 起步，未超标就直接用（清晰度优先）
          let best = encode(0.9);
          if (best.bytes <= targetBytes) return resolve(Object.assign(best, { w, h }));
          // 逐级降质量直到达标或触底
          for (let q = 0.84; q >= floorQ - 1e-6; q -= 0.08) {
            best = encode(q);
            if (best.bytes <= targetBytes) return resolve(Object.assign(best, { w, h }));
          }
          // 第二轮：质量已到下限仍超标 → 逐步缩尺寸，每档回到 0.82 质量再找
          const finalBest = {};
          while (Math.max(w, h) > 640) {
            w = Math.max(1, Math.round(w * 0.82));
            h = Math.max(1, Math.round(h * 0.82));
            draw();
            for (let q = 0.82; q >= floorQ - 1e-6; q -= 0.08) {
              const r = encode(q);
              if (r.bytes <= targetBytes) return resolve(Object.assign(r, { w, h }));
              finalBest.dataUrl = r.dataUrl; finalBest.bytes = r.bytes; finalBest.quality = r.quality;
            }
          }
          // 极小图仍超标（罕见）：返回最后一档，保证可用
          resolve(Object.assign(finalBest, { w, h }));
        } catch (e) { reject(e); }
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}
function wallPick() { $('wallInput').click(); }
let wallUploading = false;
function onWallChange(e) {
  const files = [...(e.target.files || [])]; e.target.value = '';
  if (!files.length) return;
  if (wallUploading) { toast('正在上传中，稍等一下～'); return; }
  wallUploading = true;
  toast(`开始上传 ${files.length} 张照片…`);
  (async () => {
    let ok = 0, fail = 0;
    showUpload(`准备上传 ${files.length} 张…`);
    try {
      const r = await uploadManyWithProgress(files, async (f) => {
        const out = await compressToTarget(f, { maxSide: 1600, targetBytes: 260 * 1024 });
        const id = uid();
        const path = `photos/${id}.jpg`;
        await ghPutBinary(path, out.dataUrl);
        cachePhotoFromUpload(path, out.dataUrl); // 上传成功回填缓存，立即可见
        // 顺手存一张缩略图：列表只拉它（约 35KB），原图留给灯箱
        try {
          const th = await thumbDataUrl(out.dataUrl, 720, 0.72);
          if (th) { const tp = remoteThumbPath(path); await ghPutBinary(tp, th); cachePhotoFromUpload(tp, th, true); }
        } catch (e) { console.warn('缩略图上传失败，跳过：', e); }
        addListItem('wall', { id, photo: path, createdAt: Date.now() });
      }, '上传中');
      ok = r.done - r.fail; fail = r.fail;
    } finally {
      wallUploading = false;
      hideUpload();
    }
    if (uploadCancelled) toast(`已取消，本次上传 ${ok} 张`);
    else toast(fail ? `上传完成：成功 ${ok} 张、失败 ${fail} 张` : (ok > 1 ? `已添加 ${ok} 张照片 📷` : '已添加到照片墙 📷'));
  })();
}
let wallSelectMode = false;
const wallSelected = new Set();
function wallTap(e, id) {
  if (!wallSelectMode) { previewWallPhoto(id, e.currentTarget); return; }
  if (wallSelected.has(id)) wallSelected.delete(id); else wallSelected.add(id);
  e.currentTarget.classList.toggle('sel', wallSelected.has(id));
  updateWallSelBar();
}
function updateWallSelBar() {
  const txt = $('wallSelTxt'), del = $('wallSelDel');
  if (txt) txt.textContent = '已选 ' + wallSelected.size + ' 张';
  if (del) del.disabled = wallSelected.size === 0;
}
function toggleWallSelect() {
  if (wallSelectMode) { exitWallSelect(); return; }
  wallSelectMode = true;
  document.body.classList.add('wall-selecting');
  $('wallSelBar').classList.add('show');
  updateWallSelBar();
}
function exitWallSelect() {
  wallSelectMode = false; wallSelected.clear();
  document.body.classList.remove('wall-selecting');
  $('wallSelBar').classList.remove('show');
  document.querySelectorAll('.wall-item.sel').forEach(el => el.classList.remove('sel'));
  updateWallSelBar();
}
function deleteWallSelected() {
  const ids = [...wallSelected]; if (!ids.length) return;
  askConfirm('确定删除选中的 ' + ids.length + ' 张照片吗？', () => {
    ids.forEach(id => delListItem('wall', id));
    exitWallSelect();
    toast('已删除 ' + ids.length + ' 张');
  });
}
function renderWall() {
  const grid = $('wallGrid'); if (!grid) return;
  const list = [...S.wall].filter(w => !w.deleted).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (!list.length) {
    grid.innerHTML = '<div class="wall-empty-act" role="button" tabindex="0" onclick="wallPick()" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();wallPick();}">'
      + '<div class="wall-empty-ico">📷</div>'
      + '<div class="wall-empty-title">还没有照片</div>'
      + '<div class="wall-empty-sub">点这里选一张你们的合照，放进照片墙</div>'
      + '<span class="btn small">＋ 添加第一张照片</span></div>';
    return;
  }
  grid.innerHTML = list.map(w =>
    `<div class="wall-item${wallSelected.has(w.id) ? ' sel' : ''}" data-id="${esc(w.id)}" onclick="wallTap(event,'${escJs(w.id)}')"><img data-photo="${esc(w.photo)}" alt="照片墙照片" loading="lazy" decoding="async"><time>${esc(fmtTs(w.createdAt))}</time><span class="sel-mark">✓</span></div>`
  ).join('');
  // 惰性加载：只取快进视口的缩略图（内存 → IndexedDB → 云端 _s.jpg → 老图回退原图）
  observePhotos(grid);
}

/* ================= 今日情话（在线接口 + 本地兜底） ================= */
const QUOTE_CACHE_KEY = 'coupleQuoteCache';
// 按顺序尝试；都失败就用 QUOTES 本地库，保证任何网络环境都有内容
const QUOTE_APIS = [
  { name: '彩虹屁', url: 'https://api.shadiao.pro/chp', pick: d => d && d.data && d.data.text },
  { name: '一言 · 网易云热评', url: 'https://v1.hitokoto.cn/?encode=json&c=j', pick: d => d && d.hitokoto }
];
let quoteLoading = false;
let quoteTyper = null;      // 打字机定时器：换内容时先清掉
let quoteRetryAfter = 0; // 失败后的冷却时间，避免每次 renderAll 都重试

function readQuoteCache() {
  try {
    const c = JSON.parse(localStorage.getItem(QUOTE_CACHE_KEY) || 'null');
    return c && c.date === fmtDay(new Date()) && c.text ? c : null;
  } catch (e) { return null; }
}
function writeQuoteCache(q) {
  try { localStorage.setItem(QUOTE_CACHE_KEY, JSON.stringify({ date: fmtDay(new Date()), text: q.text, from: q.from || '' })); } catch (e) {}
}
function showQuote(q) {
  const el = $('quote');
  if (!el) return;
  const full = '「' + q.text + '」';
  if (el.dataset.full === full) return; // 内容没变（renderAll 重入）不重播打字机
  el.dataset.full = full;
  if (quoteTyper) { clearInterval(quoteTyper); quoteTyper = null; }
  if (!animOK() || full.length > 60) { el.textContent = full; return; }
  let i = 0;
  el.textContent = '';
  quoteTyper = setInterval(() => {
    i += 2; // 每帧 2 字，约 18 字/秒
    el.textContent = full.slice(0, i);
    if (i >= full.length) { clearInterval(quoteTyper); quoteTyper = null; }
  }, 36);
}
// 点情话立刻显示全文（打字机中途跳过）
function finishQuoteType() {
  if (!quoteTyper) return;
  clearInterval(quoteTyper); quoteTyper = null;
  const el = $('quote');
  if (el) el.textContent = el.dataset.full || '';
}
function setQuoteLoading(on) {
  const btn = $('quoteBtn');
  if (btn) btn.classList.toggle('loading', on);
  if (on) { $('quote').textContent = '正在为你取一句情话…'; }
}
async function fetchOneQuote(api) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 3500);
  try {
    const r = await fetch(api.url, { signal: ctl.signal, cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    const t = api.pick(d);
    if (!t || typeof t !== 'string') throw new Error('格式异常');
    return t.trim();
  } finally { clearTimeout(timer); }
}
async function fetchQuote() {
  let longOne = null;
  for (const api of QUOTE_APIS) {
    try {
      const t = await fetchOneQuote(api);
      if (!t) continue;
      if (t.length <= 60) return { text: t, from: api.name }; // 优先短句，卡片更好看
      if (!longOne) longOne = { text: t, from: api.name };
    } catch (e) { /* 换下一个源 */ }
  }
  return longOne;
}
function localQuote() {
  return { text: QUOTES[Math.floor(Math.random() * QUOTES.length)], from: '本地情话' };
}
// force=true 表示用户主动点刷新
async function renderQuote(force) {
  if (quoteLoading) return;
  if (!force) {
    const cached = readQuoteCache();
    if (cached) { showQuote(cached); return; }
    if (Date.now() < quoteRetryAfter) { showQuote(localQuote()); return; }
  }
  const current = $('quote').textContent; // 先记下当前显示内容，用于判断是否重复
  quoteLoading = true;
  setQuoteLoading(true);
  let q = await fetchQuote();
  // 刷新时如果返回了同一句，再取一次，避免“点了没反应”的错觉
  if (q && force && '「' + q.text + '」' === current) q = await fetchQuote();
  quoteLoading = false;
  setQuoteLoading(false);
  if (q) { showQuote(q); writeQuoteCache(q); return; }
  quoteRetryAfter = Date.now() + 5 * 60 * 1000; // 5 分钟内不再自动重试
  showQuote(localQuote());
  if (force) toast('网络不太顺，先送你一句本地的 💌');
}
function refreshQuote() { renderQuote(true); }
