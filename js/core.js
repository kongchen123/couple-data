
'use strict';
/* ================= 数据层（与 Vue 版 store/modules/couple.js 同构） ================= */
const KEY = 'coupleStationData', GH_KEY = 'coupleGithubConfig', SHA_KEY = 'coupleRemoteSha';
const TAGS = ['日常', '美食', '碎碎念'];
// 列表型数据字段：buildPayload / importData / hasUserData 统一引用，新增字段只改 schema.js（tags 因需 normalize 单独处理）
const LIST_FIELDS = SCHEMA.LIST_FIELDS;
const QUOTES = ['喜欢是乍见之欢，爱是久处不厌。','我见过很多风景，但都不及你眼里的星光。','愿我们的故事，细水长流，来日方长。','你是我平淡日子里的星辰大海。','世界上有很多美好的词语，但都不如"我们"好听。','往后余生，风雪是你，平淡是你。','和你在一起的每一天，都值得被记住。','爱不是彼此凝视，而是一起望向同一个方向。','慢慢来，我们有一辈子的时间。','想把所有的温柔，都留给你一个人。'];
const MAX_SECONDS = 60;

// 平台检测：安卓默认身份为名字 1，苹果（iOS）默认身份为名字 2
const isAndroid = () => /android/i.test(navigator.userAgent);
const defaultMe = () => isAndroid() ? 1 : 2;
function defaultData() {
  // 数据契约在 schema.js：字段默认值 + 迁移 + 自检都在那里，这里只做委托
  return SCHEMA.defaultData();
}
// 自定义标签统一成对象结构，复用其他数据的「updatedAt + 墓碑」合并逻辑
function normalizeTags(arr) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  arr.forEach(t => {
    if (typeof t === 'string') t = { id: 'tag:' + t, name: t, deleted: false, updatedAt: 0 };
    if (!t || typeof t.name !== 'string' || !t.name.trim()) return;
    const id = t.id || ('tag:' + t.name);
    if (seen.has(id)) return;
    seen.add(id);
    out.push({ id, name: t.name.trim(), deleted: !!t.deleted, createdAt: t.createdAt || 0, updatedAt: t.updatedAt || 0 });
  });
  return out;
}
let S = (() => { try { const d = JSON.parse(localStorage.getItem(KEY)); if (d && typeof d === 'object') return Object.assign(defaultData(), d); } catch (e) {} return defaultData(); })();
// 旧数据兼容：原来的公历生日字符串统一换算为农历对象（bdAutoConverted 会用于设置页提示）
S.birthday1 = normalizeBirthday(S.birthday1);
S.birthday2 = normalizeBirthday(S.birthday2);
// 旧版本标签是字符串数组，这里统一升级为对象（带 id / 删除标记）
S.tags = normalizeTags(S.tags);
// 数据契约自检：补缺失字段 / 剔除坏条目 / 跑 schema 迁移（坏值会备份到 coupleStationDataBad）
S = SCHEMA.migrate(SCHEMA.validate(S).value);
/* ---------- 本地缓存层：localStorage 为主 + 无思私有存储镜像备份 ---------- */
const MIRROR_KEY = 'coupleStationCache';
const META_KEY = 'coupleStationMeta';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// 私有存储可用性检测（按规范同时校验 getItem / setItem / getAll）
const hasWusiStorage = () => !!(window.wusiStorage
  && typeof window.wusiStorage.getItem === 'function'
  && typeof window.wusiStorage.setItem === 'function'
  && typeof window.wusiStorage.getAll === 'function');
// localStorage 是否有值（读取异常时按「有」处理，避免误覆盖）
const lsHas = (k) => { try { return !!localStorage.getItem(k); } catch (e) { return true; } };
// 本地缓存元信息：是否有改动待上传、最近一次拉取时间、拉取状态
let meta = (() => {
  try {
    const m = JSON.parse(localStorage.getItem(META_KEY));
    return (m && typeof m === 'object') ? m : {};
  } catch (e) { return {}; }
})();
meta.pendingPush = !!meta.pendingPush;
meta.lastPullAt = meta.lastPullAt || 0;
meta.pullState = meta.pullState || 'idle';
let mirrorTimer = null;
let mirrorEnabled = false; // 启动恢复流程结束后才允许写镜像，避免用空数据覆盖备份
// 是否已有真实内容（避免把空白数据写进镜像备份）
function hasUserData() {
  if (S.name1 || S.name2 || S.anniversary || S.birthday1 || S.birthday2) return true;
  return [...LIST_FIELDS, 'tags'].some(k => Array.isArray(S[k]) && S[k].length > 0);
}
function saveMeta() {
  try { localStorage.setItem(META_KEY, JSON.stringify(meta)); }
  catch (e) { console.warn('本地元信息写入失败', e); }
  refreshCacheUI();
}
// 所有数据变更都立即写入本地缓存（页面渲染永远以本地数据为准）
function persist() {
  S.localSavedAt = Date.now();
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { console.error('本地缓存写入失败', e); }
  mirrorCache();
  saveMeta();
}
// 把当前数据镜像到无思私有存储（防抖，失败不影响主流程）
function mirrorCache() {
  if (!mirrorEnabled || !hasWusiStorage() || !hasUserData()) return;
  clearTimeout(mirrorTimer);
  mirrorTimer = setTimeout(async () => {
    try {
      await window.wusiStorage.setItem(MIRROR_KEY, { savedAt: Date.now(), data: S });
    } catch (e) {
      console.warn('本地镜像备份失败', e);
    }
  }, 800);
}
// localStorage 被清空时，尝试从私有存储的镜像备份恢复（最多等 1.8s 让 API 就绪）
async function hydrateFromMirror() {
  if (!lsHas(KEY)) {
    for (let i = 0; i < 6 && !hasWusiStorage(); i++) await sleep(300); // 等待私有存储 API 就绪（老旧设备可能延迟）
    if (hasWusiStorage()) {
      let cached = null;
      try { cached = window.wusiStorage.getItem(MIRROR_KEY); } catch (e) { console.warn('读取镜像缓存失败', e); }
      // 等待期间云端可能已把最新数据写进 localStorage，此时不再用过旧镜像覆盖
      if (cached && cached.data && !lsHas(KEY)) {
        S = Object.assign(defaultData(), cached.data);
        S.birthday1 = normalizeBirthday(S.birthday1);
        S.birthday2 = normalizeBirthday(S.birthday2);
        invalidatePeriods(); // S 已整体替换，经期缓存必须失效
        mirrorEnabled = true;
        persist(); renderAll();
        toast('已从本地备份恢复数据 ✅');
        return true;
      }
    }
  }
  mirrorEnabled = true; // 恢复流程结束，之后所有改动都可以安全写入镜像
  mirrorCache();
  return false;
}
// 迁移完成后立即落盘，避免每次启动重复换算
if (bdAutoConverted) persist();

const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const fmtDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fmtTs = (ts) => fmtDay(new Date(ts));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const myName = () => S.me === 1 ? (S.name1 || '我') : (S.name2 || 'TA');
// 容错：导入外部/旧版数据时字段可能是数字或 null，统一转字符串，避免整个渲染链抛错
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/* 内联 handler 里的字符串参数：HTML 实体会在 JS 解析之前被还原，
   所以 esc() 的 &#39; 反而会把字符串截断 —— 这里必须按 JS 字符串字面量转义。 */
const escJs = (s) => String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '\\x22').replace(/\r/g, '\\r').replace(/\n/g, '\\n').replace(/</g, '\\x3C').replace(/&/g, '\\x26');
const touch = (o) => { o.updatedAt = Date.now(); };
/* 轻震动反馈：Android 生效，iOS/不支持时静默跳过。只用于「操作成功」瞬间，10–30ms 短震 */
const buzz = (ms = 20) => { if (navigator.vibrate) { try { navigator.vibrate(ms); } catch (e) { /* 忽略 */ } } };
/* ---- 系统分享：navigator.share 优先，不支持时退回复制。私密内容只分享用户主动选的那一条 ---- */
const shareText = async (text, title) => {
  if (!text) { toast('没有可分享的内容'); return; }
  try {
    if (navigator.share) { await navigator.share({ title, text }); buzz(15); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; /* 用户取消分享，不算失败 */ }
  // 不支持 navigator.share 或调用失败：复制兑底
  try { await navigator.clipboard.writeText(text); toast('已复制到剪贴板 📋'); buzz(15); }
  catch (e) { toast('当前环境不支持分享，请手动复制 ❌'); }
};
/* ---- 日期工具：'YYYY-MM-DD' 解析 / 字符串日期差 / 日期加法 / 今日零点（全文件统一复用） ---- */
const parseDay = (s) => { const d = new Date(s + 'T00:00:00'); return isNaN(d.getTime()) ? new Date(0) : d; };
const diffDays = (a, b) => Math.round((parseDay(a) - parseDay(b)) / 86400000);
const addDays = (d, n) => { const x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; };
const today0 = () => { const t = new Date(); t.setHours(0,0,0,0); return t; };
const nextOf = (dateStr) => { if (!dateStr) return null; const d = parseDay(dateStr); if (isNaN(d)) return null; const t = today0(); const nx = new Date(t.getFullYear(), d.getMonth(), d.getDate()); if (nx < t) nx.setFullYear(nx.getFullYear() + 1); return nx; };
const daysTo = (d) => Math.round((d - today0()) / 86400000);

/* ===== 自制日期选择面板：每格农历 + 法定假期标红，选完回填输入框 ===== */
// 固定公历假期；春节/端午/中秋/除夕按农历推算；清明用公式（2000-2099 适用）
const DP_FIXED_HOL = { '01-01': '元旦', '05-01': '劳动节', '10-01': '国庆节' };
const DP_LUNAR_HOL = { '1-1': '春节', '5-5': '端午', '8-15': '中秋' };
const qingmingDay = (y) => (y >= 2000 && y <= 2099) ? Math.floor((y % 100) * 0.2422 + 4.81) - Math.floor((y % 100) / 4) : 0;
function dpHoliday(y, m, d, lunar) { // m 为 1-12
  const fixed = DP_FIXED_HOL[pad(m) + '-' + pad(d)];
  if (fixed) return fixed;
  if (m === 4 && d === qingmingDay(y)) return '清明';
  if (lunar && !lunar.isLeap) {
    if (DP_LUNAR_HOL[lunar.month + '-' + lunar.day]) return DP_LUNAR_HOL[lunar.month + '-' + lunar.day];
    if (lunar.month === 12 && lunar.day === lunarMonthDays(lunar.year, 12)) return '除夕';
  }
  return '';
}
let dpTarget = null, dpView = { y: 0, m: 0 }, dpYmOpen = false;
function openDatePicker(id) {
  dpTarget = $(id);
  const v = dpTarget.value;
  const base = (v && !isNaN(parseDay(v))) ? parseDay(v) : new Date();
  dpView = { y: base.getFullYear(), m: base.getMonth() };
  dpYmOpen = false;
  dpRender();
  $('dpMask').classList.add('show');
  $('dpPanel').classList.add('show');
  ovPush('dp');
}
function closeDatePicker() { $('dpMask').classList.remove('show'); $('dpPanel').classList.remove('show'); dpTarget = null; dpYmOpen = false; ovPop('dp'); }
function dpShift(n) { dpView.m += n; if (dpView.m < 0) { dpView.m = 11; dpView.y--; } else if (dpView.m > 11) { dpView.m = 0; dpView.y++; } dpYmOpen = false; dpRender(); }
function dpGoToday() { const t = new Date(); dpView = { y: t.getFullYear(), m: t.getMonth() }; dpYmOpen = false; dpRender(); }
/* ---- 年月选择视图：点标题展开/收起，选中年份可翻年，点月份直接跳转 ---- */
function dpToggleYm() { dpYmOpen = !dpYmOpen; dpRender(); }
function dpYmShift(n) { dpView.y += n; dpRender(); }
function dpYmPick(m) { dpView.m = m; dpYmOpen = false; dpRender(); }
function dpClear() { if (dpTarget) { dpTarget.value = ''; dpTarget.dispatchEvent(new Event('change', { bubbles: true })); } closeDatePicker(); }
function dpRender() {
  const sel = (dpTarget && dpTarget.value && !isNaN(parseDay(dpTarget.value))) ? dpTarget.value : '';
  const today = fmtDay(new Date());
  $('dpTitle').textContent = `${dpView.y}年${dpView.m + 1}月 · ${ganzhiYear(dpView.y)}年`;
  // 年月选择视图：展开时渲染月份网格并隐藏日期网格
  const ym = $('dpYm');
  ym.hidden = !dpYmOpen;
  $('dpWeek').style.display = dpYmOpen ? 'none' : '';
  $('dpGrid').style.display = dpYmOpen ? 'none' : '';
  if (dpYmOpen) {
    $('dpYmYear').textContent = dpView.y + '年';
    $('dpYmGrid').innerHTML = Array.from({ length: 12 }, (_, i) =>
      `<button class="${i === dpView.m ? 'on' : ''}" onclick="dpYmPick(${i})">${i + 1}月</button>`
    ).join('');
    return;
  }
  const startWd = (new Date(dpView.y, dpView.m, 1).getDay() + 6) % 7; // 周一开头
  const days = new Date(dpView.y, dpView.m + 1, 0).getDate();
  let html = '';
  for (let i = 0; i < startWd; i++) html += '<span></span>';
  for (let d = 1; d <= days; d++) {
    const dt = new Date(dpView.y, dpView.m, d);
    const key = fmtDay(dt);
    const lunar = solarToLunar(dt);
    const hol = dpHoliday(dpView.y, dpView.m + 1, d, lunar);
    const wd = dt.getDay();
    let sub = '';
    if (hol) sub = hol;
    else if (key === today) sub = '今天';
    else if (lunar) sub = lunar.day === 1 ? lunarMonthName(lunar.month, lunar.isLeap) : lunarDayName(lunar.day);
    const cls = ['dp-cell'];
    if (hol) cls.push('hol'); else if (wd === 0 || wd === 6) cls.push('rest');
    if (key === today) cls.push('today');
    if (sel && key === sel) cls.push('sel');
    html += `<button class="${cls.join(' ')}" onclick="dpPick('${key}')"><span class="d">${d}</span><span class="l">${esc(sub)}</span></button>`;
  }
  $('dpGrid').innerHTML = html;
}
function dpPick(key) {
  if (dpTarget) { dpTarget.value = key; dpTarget.dispatchEvent(new Event('change', { bubbles: true })); }
  closeDatePicker();
}

let toastTimer;
// 可选动作按钮（如「重试」）：toast(msg, ms, actLabel, actFn)；不传 actLabel 时行为与原来一致
function toast(msg, ms, actLabel, actFn) {
  const t = $('toast');
  const m = $('toastMsg'), b = $('toastAct');
  if (m) m.textContent = msg; else t.textContent = msg;
  if (b) {
    const useAct = !!(actLabel && typeof actFn === 'function');
    b.hidden = !useAct;
    if (useAct) { b.textContent = actLabel; b.onclick = (e) => { e.stopPropagation(); hideToast(); actFn(); }; }
    else b.onclick = null;
  }
  t.classList.add('show');
  clearTimeout(toastTimer);
  const dur = ms || Math.min(4200, 1600 + String(msg || '').length * 45);
  toastTimer = setTimeout(hideToast, dur);
}
function hideToast() { const t = $('toast'); if (t) t.classList.remove('show'); const b = $('toastAct'); if (b) { b.hidden = true; b.onclick = null; } }
/* ---- 站内确认弹层（替代原生 confirm）+ 删除撤销 ---- */
let cfCallback = null;
function askConfirm(msg, cb, okLabel) { cfCallback = cb; cfCleanupCb = null; cfHidePreview(); $('cfMsg').textContent = msg; const b = $('cfOkBtn'); if (b) { b.textContent = okLabel || '删除'; b.className = okLabel ? 'btn small' : 'btn small danger'; } $('cfMask').classList.add('show'); ovPush('confirm'); }
// 确认弹窗三键扩展：在「取消/确定」前插一个可选动作键（如语音试听）。
// cleanupCb 在弹窗关闭时调用（保存/取消/遮罩点击都会走），用于回收试听资源。
let cfCleanupCb = null;
function cfAddPreview(label, fn, cleanupCb) {
  cfCleanupCb = cleanupCb || null;
  const bar = $('cfBtns');
  if (!bar) return;
  cfHidePreview();
  const btn = document.createElement('button');
  btn.className = 'btn small ghost';
  btn.id = 'cfPreviewBtn';
  btn.textContent = label;
  btn.onclick = fn;
  bar.insertBefore(btn, bar.firstChild);
}
function cfHidePreview() {
  const old = $('cfPreviewBtn');
  if (old) old.remove();
}
function cfCancel(e) { if (e && e.target && e.target.id !== 'cfMask') return; $('cfMask').classList.remove('show'); cfHidePreview(); const c = cfCleanupCb; cfCleanupCb = null; cfCallback = null; ovPop('confirm'); if (c) c(); }
function cfOk() { const cb = cfCallback; const c = cfCleanupCb; $('cfMask').classList.remove('show'); cfHidePreview(); cfCleanupCb = null; cfCallback = null; ovPop('confirm'); if (c) c(); if (cb) cb(); }
let undoFn = null, undoTimer = null, undoDoneMsg = null;
const UNDO_BTN_DEFAULT = '撤销'; // 按钮默认文案：hideUndo 时恢复，避免「写记录」文案泄漏到下次删除场景
function showUndo(msg, fn, opt) {
  opt = opt || {};
  undoFn = fn; undoDoneMsg = opt.doneMsg || null;
  $('undoMsg').textContent = msg;
  const btn = document.querySelector('#undoToast .undo-btn');
  if (btn) btn.textContent = opt.btnLabel || UNDO_BTN_DEFAULT;
  $('undoToast').classList.add('show');
  clearTimeout(undoTimer); undoTimer = setTimeout(hideUndo, 5000);
}
function hideUndo() { clearTimeout(undoTimer); $('undoToast').classList.remove('show'); undoFn = null; undoDoneMsg = null; const btn = document.querySelector('#undoToast .undo-btn'); if (btn) btn.textContent = UNDO_BTN_DEFAULT; }
// 按钮点击：动作完成后不再硬编码「已撤销 ✅」——完成文案由调用方通过 doneMsg 提供，
// 「写记录」这类非撤销语义的按钮弹「已撤销」会让人以为面板刚才是误开（2026-12 实测反馈）
function undoAction() { const fn = undoFn; const msg = undoDoneMsg; hideUndo(); if (fn) { fn(); if (msg) toast(msg); } }
/* ================= 弹层栈：返回键 / Esc 先关弹层，焦点回到原处 ================= */
const ovStack = [];
const ovReturnFocus = {};
const OV_DEFS = {
  confirm: { panel: 'cfPanel' },
  sheet: { panel: 'asPanel' },
  compose: { panel: 'tlComposePanel', focus: '#tlText' },
  edit: { panel: 'tlEditPanel', focus: '#tlEditText' },
  dp: { panel: 'dpPanel' },
  wishPeriod: { panel: 'wpPanel' },
  examDetail: { panel: 'examPanel' },
  ntToc: { panel: 'ntTocPanel' },
  lightbox: { panel: 'lightbox' }
};
const OV_CLOSE = {
  confirm: () => cfCancel(),
  sheet: () => closeActionSheet(),
  compose: () => tlComposeClose(),
  edit: () => tlEditClose(),
  dp: () => closeDatePicker(),
  wishPeriod: () => closeWishPeriod(),
  examDetail: () => { if (typeof examPanelClose === 'function') examPanelClose(); },
  ntToc: () => { if (typeof ntTocClose === 'function') ntTocClose(); },
  lightbox: () => closeLightbox()
};
function ovFocusables(panel) {
  if (!panel) return [];
  return [...panel.querySelectorAll('button, [href], input, textarea, select, [tabindex]:not([tabindex="-1"])')].filter(el => !el.disabled && el.offsetParent !== null);
}
function ovPush(id) {
  if (ovStack.includes(id)) return;
  ovReturnFocus[id] = document.activeElement;
  ovStack.push(id);
  const d = OV_DEFS[id] || {};
  const panel = d.panel ? $(d.panel) : null;
  setTimeout(() => {
    if (ovStack[ovStack.length - 1] !== id) return;
    const target = (d.focus && panel && panel.querySelector(d.focus)) || ovFocusables(panel)[0];
    if (target) { try { target.focus({ preventScroll: true }); } catch (e) { try { target.focus(); } catch (e2) {} } }
  }, 300);
}
function ovPop(id) {
  const i = ovStack.lastIndexOf(id);
  if (i >= 0) ovStack.splice(i, 1);
  const el = ovReturnFocus[id];
  delete ovReturnFocus[id];
  if (el && el.focus && document.body.contains(el)) setTimeout(() => { try { el.focus({ preventScroll: true }); } catch (e) {} }, 60);
}
function ovCloseTop() {
  if (!ovStack.length) return;
  const id = ovStack[ovStack.length - 1];
  if (OV_CLOSE[id]) OV_CLOSE[id]();
}
document.addEventListener('keydown', e => {
  if (!ovStack.length) return;
  const id = ovStack[ovStack.length - 1];
  if (e.key === 'Escape') { e.preventDefault(); ovCloseTop(); return; }
  if (e.key !== 'Tab') return;
  const panel = $((OV_DEFS[id] || {}).panel);
  const f = ovFocusables(panel);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});

/* ================= GitHub Contents API（与 src/api/github.js 同构） ================= */
const GH_API = 'https://api.github.com';
const ghUrl = (c, path) => `${GH_API}/repos/${c.owner}/${c.repo}/contents/${path}`;
// 默认 GitHub 配置：仓库信息写死即可；Token 改为用户在设置页自行输入，仅存本机 localStorage，不再硬编码进代码
const DEFAULT_GH = { owner: 'kongchen123', repo: 'couple-data-private', token: '', branch: '' };
// GitHub 配置：与本机 localStorage 中 coupleGithubConfig（GH_KEY）保存的 Token 等字段合并，缺省项回落 DEFAULT_GH
const ghCfg = () => {
  let saved = {};
  try { const c = JSON.parse(localStorage.getItem(GH_KEY)); if (c && typeof c === 'object') saved = c; } catch (e) {}
  return Object.assign({}, DEFAULT_GH, saved);
};
// Token 未配置时统一提示并拦截云端同步操作（设置页「GitHub 同步 Token」卡片里填写）
const needToken = () => { if (ghCfg().token) return false; toast('请先到「更多 → GitHub 同步 Token」填写 Token 🔑'); return true; };
const auth = (token) => ({ 'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' });
// 网络请求优先走无思私有 API（wusiFetch），不可用时回退原生 fetch。
// 一律套超时：国内直连 GitHub 经常「TCP 连上但不回包」，没有超时时 flushPush 的
// syncing 标志会一直挂着 —— 表现就是顶部进度线永远在跑马灯、自动重试也不再触发。
const NET_TIMEOUT_MS = 25000;
const netFetch = (url, opt) => {
  let p;
  try {
    p = (typeof window.wusiFetch === 'function') ? window.wusiFetch(url, opt) : fetch(url, opt);
  } catch (e) {
    return Promise.reject(e);
  }
  return new Promise((resolve, reject) => {
    let done = false;
    const t = setTimeout(() => {
      if (done) return;
      done = true;
      reject(new Error('TIMEOUT'));
    }, NET_TIMEOUT_MS);
    Promise.resolve(p).then(
      (r) => { if (!done) { done = true; clearTimeout(t); resolve(r); } },
      (e) => { if (!done) { done = true; clearTimeout(t); reject(e); } }
    );
  });
};
// 字节数组 → base64（分段处理，避免大文件逐字符拼接造成的卡顿）
function bytesToB64(bytes) {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}
// base64 → 字节数组（按字节解码；不能走 UTF-8 文本解码路径，二进制会坏）
function b64ToBytes(b64) {
  const bin = atob((b64 || '').replace(/\n/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
/* 云端数据用 gzip 存：不是为了省流量，而是为了绕开 Contents API 单文件 1MB 的写入硬上限。
   实测 500 条记录：缩进明文 171.6KB → 紧凑 127.6KB → gzip 后 9.9KB（7.7%），
   容量从约 2900 条提到约 5 万条。落盘仍是 couple-data.json，内容变成 gzip 二进制。 */
async function gzipText(text) {
  const raw = new TextEncoder().encode(text);
  if (typeof CompressionStream !== 'function') return raw; // 老环境退回明文，读取端能识别
  const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function gunzipText(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(stream).text();
}
// 靠 magic bytes 识别新旧两种格式（0x1F 0x8B = gzip），老文件不用迁移、新写入自动转 gzip
async function decodePayload(bytes) {
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('当前浏览器不支持解压，请更新系统后再试');
    }
    return await gunzipText(bytes);
  }
  return new TextDecoder().decode(bytes);
}

async function ghGet(path) {
  if (needToken()) throw new Error('缺少 GitHub Token');
  const c = ghCfg();
  const url = ghUrl(c, path) + '?ref=' + (c.branch || '');
  const r = await netFetch(url, { headers: auth(c.token) });
  if (r.status === 404) return { data: null, sha: null };
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const d = await r.json();
  // 文件超过 1MB 时 JSON 接口不返回 content，改用 raw 模式直接取字节
  let bytes;
  if (!d.content) {
    const raw = await netFetch(url, { headers: Object.assign(auth(c.token), { 'Accept': 'application/vnd.github.raw' }) });
    bytes = new Uint8Array(await raw.arrayBuffer());
  } else {
    bytes = b64ToBytes(d.content);
  }
  return { data: JSON.parse(await decodePayload(bytes)), sha: d.sha };
}
// 单个文件的并发冲突重试次数：Contents API 每次 PUT 都会新建 commit 并更新分支 ref，
// 同一分支上的并发写入必然撞锁（409/422），必须重取 sha 后重试
const GHPUT_RETRY = 4;
// Contents API 单文件写入硬上限 1MB（按 base64 编码后计）；超过就在本地拦住，不要让请求白跑
const MAX_CONTENT_BYTES = 1024 * 1024;
const BUDGET_WARN_BYTES = 900 * 1024;
let budgetWarned = false; // 每次会话只提醒一次，避免每次保存都弹
/* ---------- 通知摘要：让推送说清「改了什么」 ---------- */
// GitHub Actions 从 commit message 的 add='摘要' 里取正文（见 .github/workflows/remind.yml）。
// 快照只存 id + 可公开的文字片段；胶囊内容在解锁前绝不能进摘要，否则通知本身就是剧透。
const NOTIFY_SNAP = 'coupleNotifySnap';
const NOTIFY_KINDS = [
  ['timeline',  '时间线', (it) => it.text],
  ['wishes',    '心愿',   (it) => it.text],
  ['wall',      '照片',   () => ''],
  ['capsules',  '胶囊',   () => ''],   // ← 只报数量，不带文字
  ['voices',    '语音',   () => ''],
  ['customDays','纪念日', (it) => it.name],
  ['periods',   '经期',   () => ''],
  // 点赞/评论：单独一类，未读时也要能出摘要（以前漏掉，导致只点赞时通知没头没脑）
  ['reactions', '互动',   (it) => it.text || ''],
];
let pendingNotifySnap = null;
// 摘要要进 commit message 第一行，不能带引号/换行（单引号会破坏 add='…' 的边界）
const notifySafe = (s) => String(s || '').replace(/'/g, '’').replace(/["\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
function notifySnapshot() {
  const snap = {};
  NOTIFY_KINDS.forEach(([k, , textOf]) => {
    snap[k] = (S[k] || []).filter((it) => it && !it.deleted).map((it) => {
      const o = { id: String(it.id || ''), t: notifySafe(textOf(it)).slice(0, 24) };
      // 互动需要区分点赞/评论：点赞没有正文，文案完全不同
      if (k === 'reactions') o.k = it.kind === 'like' ? 'like' : 'reply';
      // 记录作者：摘要只能报「本机自己做的」改动。
      // 否则对方写的评论被本机拉取后，会被当成新增报给对方（「TA 评论了」自己刚说的话）
      const who = it.author || it.by || '';
      if (who) o.a = who;
      return o;
    });
  });
  return snap;
}
// 这条记录是不是本机自己写/改的：无作者字段（wishes/wall/periods 等）返回 true，交给基线判定
function notifyIsMine(it) {
  if (!it || !it.a) return true;
  return it.a === myName();
}

/* ================= 对方新内容红点 =================
   推送（NOTIFY_SNAP 管线）负责「即时叫你来」，这里负责「没看掉的不会丢」：
   后台拉取合并后，把对方新增的时间线/语音条目记成未读（coupleTheirSeen），
   tab 上亮红点、页内条目标「新」，进入对应页面即熄灭。
   与推送管线完全独立：不改摘要、不进 commit message、不参与上传。 */
const THEIR_SEEN_KEY = 'coupleTheirSeen';
const THEIR_KINDS = [
  ['timeline', 'tabDotTimeline'],
  ['voices',   'tabDotVoice'],
];
let theirSeen = null; // { seen: {}, marked: {} }，懒加载
let theirFreshIds = []; // 进页时 consumeTheirNew 返回的未读 id，供当次渲染标「新」
function loadTheirSeen() {
  if (theirSeen) return theirSeen;
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(THEIR_SEEN_KEY)); } catch (e) { raw = null; }
  theirSeen = { seen: {}, marked: {} }; // seen=已看过（不再标新），marked=未读（待进页清除），两者都要持久化
  if (raw && typeof raw === 'object') {
    THEIR_KINDS.forEach(([k]) => {
      theirSeen.seen[k] = Array.isArray(raw[k]) ? new Set(raw[k]) : new Set();
      theirSeen.marked[k] = Array.isArray(raw['m_' + k]) ? new Set(raw['m_' + k]) : new Set();
    });
  }
  THEIR_KINDS.forEach(([k]) => {
    if (!theirSeen.seen[k]) theirSeen.seen[k] = new Set();
    if (!theirSeen.marked[k]) theirSeen.marked[k] = new Set();
  });
  return theirSeen;
}
function saveTheirSeen() {
  const s = loadTheirSeen();
  const out = {};
  THEIR_KINDS.forEach(([k]) => {
    out[k] = [...s.seen[k]].slice(-500);      // 上限 500 条，防无限膨胀
    out['m_' + k] = [...s.marked[k]].slice(-500);
  });
  try { localStorage.setItem(THEIR_SEEN_KEY, JSON.stringify(out)); } catch (e) { /* 配额满放弃 */ }
}
// 这条远端条目是不是「对方的」：有署名且不是本机身份（与 notifyIsMine 同一规则的反向）
function theirItem(it) {
  const who = (it && (it.author || it.by)) || '';
  return !!who && who !== myName();
}
// importData 合并后调用：diff 出对方新增条目，标红点 + 记「新」列表
// 返回每类新增数（供后续提示用）；首装无基线时只建基线不标记
function trackTheirNew(prevLists, curLists) {
  const s = loadTheirSeen();
  const firstRun = !localStorage.getItem(THEIR_SEEN_KEY);
  const result = {};
  let dirty = false;
  THEIR_KINDS.forEach(([k]) => {
    const prevIds = new Set((prevLists[k] || []).map(x => x && x.id));
    const added = (curLists[k] || []).filter(it => it && !it.deleted && !prevIds.has(it.id) && theirItem(it));
    result[k] = added.length;
    if (firstRun) { // 首装基线：全部记为已看，避免旧数据轰炸
      added.forEach(it => s.seen[k].add(it.id));
      if (added.length) dirty = true;
    } else {
      const fresh = added.filter(it => !s.seen[k].has(it.id) && !s.marked[k].has(it.id));
      fresh.forEach(it => s.marked[k].add(it.id));
      if (fresh.length) dirty = true;
    }
  });
  if (dirty) { saveTheirSeen(); renderTabDots(); }
  return result;
}
// tab 红点：seen 里没有、且在 marked 里的条目存在 → 亮
function renderTabDots() {
  const s = loadTheirSeen();
  THEIR_KINDS.forEach(([k, dotId]) => {
    const dot = $(dotId);
    if (!dot) return;
    const list = S[k] || [];
    const unreads = [...s.marked[k]].filter(id => !s.seen[k].has(id) && list.some(it => it && it.id === id && !it.deleted));
    dot.classList.toggle('show', unreads.length > 0);
  });
}
// 进入对应页面时熄灭：把 marked 的条目转成 seen，并返回这些 id（供页内渲染「新」标）
function consumeTheirNew(kind) {
  const s = loadTheirSeen();
  const ids = [...s.marked[kind]].filter(id => !s.seen[kind].has(id));
  if (!ids.length) return [];
  ids.forEach(id => s.seen[kind].add(id));
  s.marked[kind].clear();
  saveTheirSeen();
  renderTabDots();
  return ids;
}
// 生成一句话摘要。首次运行只建立基线、不报变更（否则第一次就误报「全部是新增」）
function buildNotifyDigest() {
  let prev = null;
  try { prev = JSON.parse(localStorage.getItem(NOTIFY_SNAP)); } catch (e) { prev = null; }
  const cur = notifySnapshot();
  pendingNotifySnap = cur;
  if (!prev || typeof prev !== 'object') return '';
  // 1) 新增：按字段优先级，只报最有意义的一类
  for (const [k, label] of NOTIFY_KINDS) {
    const before = new Set((prev[k] || []).map((x) => x && x.id));
    // 只统计本机自己新增的：对方的新增在拉取时就该被基线吃掉，
    // 这里再加一道保险，避免基线因边界情况没推进时把别人的话报成自己的
    const added = (cur[k] || []).filter((it) => !before.has(it.id) && notifyIsMine(it));
    if (added.length) {
      // 互动（点赞/评论）：点赞没正文，必须单独措辞，否则会成“新增了 N 条互动”
      if (k === 'reactions') {
        const reps = added.filter((x) => x.k === 'reply');
        const likes = added.length - reps.length;
        if (reps.length) {
          const t = reps[0].t;
          if (!t) return reps.length > 1 ? '评论了 ' + reps.length + ' 条' : '评论了你的记录';
          return reps.length > 1
            ? '评论了 ' + reps.length + ' 条，如：' + t
            : '评论：' + t;
        }
        if (likes) return likes > 1 ? '赞了你的 ' + likes + ' 条记录' : '赞了你的记录';
        return '';
      }
      const t = added[0].t;
      if (!t) return '新增了 ' + added.length + ' 条' + label;
      return added.length > 1
        ? '新增 ' + added.length + ' 条' + label + '，如：' + t
        : '新增' + label + '：' + t;
    }
  }
  // 2) 修改：id 相同但文字变了（同样只看自己改的）
  for (const [k, label] of NOTIFY_KINDS) {
    const before = new Map((prev[k] || []).map((x) => [x && x.id, (x && x.t) || '']));
    const mod = (cur[k] || []).filter((it) => before.has(it.id) && before.get(it.id) !== it.t && notifyIsMine(it));
    if (mod.length) {
      const t = mod[0].t;
      if (k === 'reactions') return t ? '修改了评论：' + t : '更新了互动';
      return t ? '更新了' + label + '：' + t : '更新了' + label;
    }
  }
  // 3) 删除：只报数量（内容已经没了，没必要带）
  //    互动跳过：取消点赞/删评论是悄声动作，不值得惊动对方
  for (const [k, label] of NOTIFY_KINDS) {
    if (k === 'reactions') continue;
    const after = new Set((cur[k] || []).map((x) => x && x.id));
    const gone = (prev[k] || []).filter((x) => x && !after.has(x.id) && notifyIsMine(x));
    if (gone.length) return '删除了 ' + gone.length + ' 条' + label;
  }
  return '';
}
// 只有上传成功后才推进基线，失败重试时摘要才不会丢
function commitNotifySnap() {
  if (!pendingNotifySnap) return;
  try { localStorage.setItem(NOTIFY_SNAP, JSON.stringify(pendingNotifySnap)); } catch (e) { /* 配额满时放弃，摘要退化而已 */ }
  pendingNotifySnap = null;
}
// 把基线对齐到「当前本机状态」，不产生摘要、不上报。
// 时机：任何一次成功从云端拉取之后。
// 原因：pullLatest / flushPush 冲突重试都会 importData 合并对方的数据，
// 若不同步推进基线，这些条目在下次 buildNotifyDigest 时会被判为「新增」，
// 摘要写成「评论：xxx」并以本机身份（me=1/2）提交，workflow 就会把它推给对方——
// 结果是对方收到「TA 评论了」自己刚写的那句话。
// 本机尚有未上传改动时不推进：那会把这次的摘要丢掉，等上传成功由 commitNotifySnap 接上。
function syncNotifyBaseline() {
  if (meta.pendingPush) return;
  try { localStorage.setItem(NOTIFY_SNAP, JSON.stringify(notifySnapshot())); } catch (e) { /* 配额满时放弃 */ }
  pendingNotifySnap = null;
}
async function ghPut(path, content, sha, isBinary) {
  if (needToken()) throw new Error('缺少 GitHub Token');
  const c = ghCfg();
  // commit message 带设备来源标识，供 GitHub Actions 判断该通知谁（from=android → 通知 iOS，反之亦然）
  const deviceTag = isAndroid() ? 'android' : 'ios';
  let payload;
  if (isBinary) {
    payload = content;
  } else {
    // 紧凑序列化（不带缩进）+ gzip：缩进对数据文件毫无价值，却让体积大 35%
    const gz = await gzipText(JSON.stringify(content));
    payload = bytesToB64(gz);
    // base64 会把体积抬到 4/3，这里按最终上传体积判断
    const uploadBytes = payload.length;
    if (uploadBytes > MAX_CONTENT_BYTES) {
      throw new Error('PAYLOAD_TOO_LARGE ' + uploadBytes);
    }
    if (uploadBytes > BUDGET_WARN_BYTES && !budgetWarned) {
      budgetWarned = true;
      toast('数据已接近云端上限，建议导出备份并清理旧记录 ⚠');
    }
  }
  // 数据文件带一句话摘要供 Actions 写进通知正文；订阅文件（push-subs.json）不带
  // isDataFile 同时用于「是否推进基线」：只有数据文件成功后才提交，避免
  // push-subs.json 成功时误推进基线导致下次真实变更的摘要丢失
  const isDataFile = !isBinary && path === 'couple-data.json';
  const digest = isDataFile ? buildNotifyDigest() : '';
  let useSha = sha;
  let lastErr = null;
  for (let attempt = 0; attempt <= GHPUT_RETRY; attempt++) {
    // digest 为空 = 本次没有「值得惊动对方」的变更（首建基线、只改了本地设置、
    // 或者内容其实来自刚才的拉取）。带上 quiet=1，workflow 据此跳过通知，
    // 否则 Actions 会用默认文案「点开看看有什么新内容」发一条没头没脑的推送。
    const msg = `sync from=${deviceTag} me=${S.me} at=${new Date().toISOString()}`
      + (digest ? ` add='${digest}'` : ' quiet=1');
    const body = { message: msg, content: payload, branch: c.branch || undefined };
    if (useSha) body.sha = useSha;
    const r = await netFetch(ghUrl(c, path), { method: 'PUT', headers: auth(c.token), body: JSON.stringify(body) });
    // 首次运行时 digest 为空（只建基线），也必须提交，否则永远没有基线 → 摘要恒为空
    if (r.ok) { if (isDataFile) commitNotifySnap(); return (await r.json()).content.sha; }
    // 409/422 = 分支 ref 已被别的请求推进，或文件已存在而没带 sha
    if (r.status === 409 || r.status === 422) {
      // 422 不止一种含义：sha 不匹配可以重试，文件过大重试多少次都没用
      // （url 这条路径上是 1MB 硬上限，且重试会重复上传三张 1MB，白白耗流量）
      let msg = '';
      try { msg = ((await r.json()).message || ''); } catch (e) { /* 响应体不是 JSON */ }
      if (/too large/i.test(msg)) throw new Error('PAYLOAD_TOO_LARGE');
      if (isDataFile) {
        // 【丢数据 bug 修复】数据文件冲突绝不能在这里「仅刷新 sha 重传」——
        // payload 还是旧的，PUT 一旦成功就是整文件覆盖，对方刚推的数据直接消失
        // （2026-11-30 实测命中：A 端推送被 B 端旧 payload 覆盖）。
        // 抛给 flushPush 处理：它的 catch 里有「ghGet → importData 合并 → 重建 payload → 重传」
        // 的完整链路，合并后重传才不会覆盖对方。
        throw new Error('HTTP ' + r.status);
      }
      if (attempt < GHPUT_RETRY) {
        lastErr = new Error('HTTP ' + r.status);
        // 指数退避 + 抖动，避免多个 worker 同时重试再次撞车
        await new Promise(res => setTimeout(res, 220 * Math.pow(2, attempt) + Math.random() * 260));
        try {
          const fresh = await netFetch(ghUrl(c, path) + '?ref=' + (c.branch || ''), { headers: auth(c.token) });
          if (fresh.status === 404) useSha = null;               // 文件不存在 → 不带 sha 新建
          else if (fresh.ok) useSha = (await fresh.json()).sha;  // 已存在 → 带上最新 sha
        } catch (e) { /* 取 sha 失败就沿用原值再试一次 */ }
        continue;
      }
      throw new Error('HTTP ' + r.status);
    }
    throw new Error('HTTP ' + r.status);
  }
  throw lastErr || new Error('HTTP 409');
}
async function ghPutBinary(path, dataUrl) { return ghPut(path, dataUrl.split(',')[1], null, true); }
// 删除云端文件（用于孤儿照片延迟回收）：先取 sha 再 DELETE，文件已不存在视为已完成
async function ghDelete(path) {
  if (needToken()) throw new Error('缺少 GitHub Token');
  const c = ghCfg();
  const head = await netFetch(ghUrl(c, path) + '?ref=' + (c.branch || ''), { headers: auth(c.token) });
  if (head.status === 404) return 'missing';
  if (!head.ok) throw new Error('HTTP ' + head.status);
  const { sha } = await head.json();
  const r = await netFetch(ghUrl(c, path), {
    method: 'DELETE',
    headers: auth(c.token),
    body: JSON.stringify({ message: `gc orphan photo ${path}`, sha, branch: c.branch || undefined })
  });
  if (r.status === 404) return 'missing';
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return 'deleted';
}
async function ghGetBinary(path, mime) {
  if (needToken()) throw new Error('缺少 GitHub Token');
  const c = ghCfg();
  const r = await netFetch(ghUrl(c, path) + '?ref=' + (c.branch || ''), { headers: Object.assign(auth(c.token), { 'Accept': 'application/vnd.github.raw' }) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const buf = new Uint8Array(await r.arrayBuffer());
  if (!buf.length) throw new Error('文件为空');
  return `data:${mime};base64,${bytesToB64(buf)}`;
}

/* ================= 同步：本地优先（本地缓存渲染 → 后台拉取最新） ================= */
function buildPayload() {
  const p = { name1:S.name1, name2:S.name2, anniversary:S.anniversary, birthday1:S.birthday1, birthday2:S.birthday2,
    tags:S.tags, periodCfg:S.periodCfg };
  LIST_FIELDS.forEach(k => p[k] = S[k]);
  return p;
}
/* ---------- 备份：导出 / 导入 ---------- */
// 备份内容：完整数据快照 + 元信息。照片是二进制、体积大，这里只导出引用路径。
function buildBackup() {
  return {
    _format: 'ours-love-backup',
    _version: 1,
    _exportedAt: new Date().toISOString(),
    _counts: {
      timeline: countValid('timeline'), wishes: countValid('wishes'),
      capsules: countValid('capsules'), voices: countValid('voices'),
      periods: countValid('periods'), workouts: countValid('workouts'), wall: countValid('wall'), customDays: countValid('customDays')
    },
    data: buildPayload()
  };
}
function exportBackup() {
  try {
    const bk = buildBackup();
    const text = JSON.stringify(bk, null, 2);
    const name = 'ours-love-' + fmtDay(new Date()) + '.json';
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    const c = bk._counts;
    toast(`已导出 ${name}（时间线 ${c.timeline} · 心愿 ${c.wishes} · 胶囊 ${c.capsules}）`, 4200);
  } catch (e) {
    console.error('导出失败：', e);
    toast('导出失败，请重试 ❌');
  }
}
function pickImportFile() { const inp = $('importFile'); if (inp) { inp.value = ''; inp.click(); } }
function onImportFile(e) {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!f) return;
  const reader = new FileReader();
  reader.onload = () => {
    let bk = null;
    try { bk = JSON.parse(String(reader.result || '')); }
    catch (err) { toast('文件不是有效的 JSON ❌'); return; }
    // 兼容两种格式：完整备份（带 _format）或直接是数据对象
    const data = (bk && bk._format === 'ours-love-backup' && bk.data) ? bk.data : bk;
    if (!data || typeof data !== 'object') { toast('备份文件内容无法识别 ❌'); return; }
    const c = (bk && bk._counts) || {};
    const msg = (bk && bk._format === 'ours-love-backup')
      ? `导入 ${String(bk._exportedAt || '').slice(0, 10)} 的备份？\n时间线 ${c.timeline || 0} · 心愿 ${c.wishes || 0} · 胶囊 ${c.capsules || 0}\n\n导入按 id 合并：两边都有的条目保留更新时间较新的那条，不会覆盖更新的云端数据。`
      : '这个文件看起来是数据快照（非本应用导出的备份）。继续导入并按 id 合并？';
    askConfirm(msg, () => {
      try {
        const changed = importData(data);
        if (changed) { toast('已导入并合并 ✅'); schedulePush(); }
        else toast('没有新内容需要合并');
        renderAll();
      } catch (err) {
        console.error('导入失败：', err);
        toast('导入失败 ❌');
      }
    }, '导入');
  };
  reader.onerror = () => toast('读取文件失败 ❌');
  reader.readAsText(f);
}
function mergeList(local, remote) {
  if (!Array.isArray(remote)) return local;
  const map = new Map();
  local.forEach(x => map.set(x.id, x));
  // 【丢数据 bug 修复】墓碑加权：两台设备时钟偏差几分钟很常见，纯 updatedAt 胜出时
  // ① 时钟慢的端删除的记录，会被时钟快的端的旧编辑「复活」；② 反向则编辑被静默吞掉。
  // 规则：远端是墓碑且本机是活记录 → 墓碑有 GRACE 窗口内的「同位优势」——
  // updatedAt 差距在窗口内时墓碑胜（删除语义优先），窗口外仍按时间裁决
  // （真正更晚的编辑不该被很久以前的墓碑压掉）。
  remote.forEach(r => {
    if (!r || !r.id) return;
    const l = map.get(r.id);
    if (!l) { map.set(r.id, r); return; }
    let win = (r.updatedAt || 0) > (l.updatedAt || 0); // 默认：时间大者胜
    if (r.deleted === true && !l.deleted) {
      // 远端删除 vs 本机活着：删除在本地时间戳之后 DEL_WIN_MS 内 → 删除胜
      if ((r.updatedAt || 0) >= (l.updatedAt || 0) - DEL_WIN_MS) win = true;
    } else if (!r.deleted && l.deleted === true) {
      // 远端编辑 vs 本机墓碑：只有编辑明显晚于删除（超出窗口）才允许「复活」
      if ((r.updatedAt || 0) <= (l.updatedAt || 0) + DEL_WIN_MS) win = false;
    }
    if (win) map.set(r.id, r);
  });
  return [...map.values()];
}
// 删除裁决窗口：墓碑对「时间上与其相差不超过此值」的编辑保持优先。
// 6 小时 >> 两台手机间的最大合理时钟偏差，<< 墓碑 30 天保留期，取值安全。
const DEL_WIN_MS = 6 * 60 * 60 * 1000;
// 把远端数据合并进本地缓存；返回是否真的产生了变化
function importData(d) {
  if (!d || typeof d !== 'object') return false;
  const before = JSON.stringify(buildPayload());
  // 红点 diff 基线：合并前抓一份「对方条目 id」，合并后对比（见 trackTheirNew）
  const prevLists = {};
  THEIR_KINDS.forEach(([k]) => { prevLists[k] = (S[k] || []).filter(x => x && !x.deleted); });
  LIST_FIELDS.forEach(k => { S[k] = mergeList(S[k] || [], d[k]); });
  // 远端可能来自旧版本：合并后跑一次 schema 迁移（补 __v / 新字段，幂等）
  S = SCHEMA.migrate(S);
  if (d.periodCfg && d.periodCfg.cycle) S.periodCfg = { cycle: d.periodCfg.cycle, len: d.periodCfg.len || 5 };
  ['name1','name2','anniversary'].forEach(k => { if (d[k]) S[k] = d[k]; });
  // 自定义标签也是按 id 合并（带墓碑），避免初始化拉取把刚加的标签冲掉
  if (Array.isArray(d.tags)) S.tags = mergeList(S.tags, normalizeTags(d.tags));
  // 云端的生日可能是旧的公历字符串，统一换算为农历对象
  if (d.birthday1) S.birthday1 = normalizeBirthday(d.birthday1);
  if (d.birthday2) S.birthday2 = normalizeBirthday(d.birthday2);
  const changed = JSON.stringify(buildPayload()) !== before;
  // 只有内容真的变了才重写缓存并重渲染，避免定时拉取打断用户正在输入的内容
  if (changed) {
    invalidatePeriods(); // 经期数据可能被远端更新，缓存失效
    persist();      // 拉到的数据立刻落本地缓存
    renderAll();    // 页面始终按「本地缓存的最新状态」渲染
    // 合并后统计对方新增：亮红点 / 记「新」标列表（自身操作触发的 importData 不该有对方新增）
    const curLists = {};
    THEIR_KINDS.forEach(([k]) => { curLists[k] = S[k] || []; });
    trackTheirNew(prevLists, curLists);
    prefetchTheirPhotos(prevLists, curLists); // 对方刚发的照片趁空闲预取缩略图
  }
  return changed;
}
let syncTimer = null, syncing = false, pulling = false;
let pushSeq = 0;        // 每次本机改动 +1：上传途中又有新改动时，成功后不能把 pendingPush 清掉
let syncFails = 0;      // 连续失败次数：既用来做退避，也用来把「一直连不上」从跑马灯改成静态红线
let pushAuthFail = false; // 401/403/无 Token：不自动重试，避免对着失效 Token 每 8 秒打一次
// 本机有改动：先落本地缓存，再防抖上传；断网时保留待上传标记，联网后补传
function schedulePush() {
  pushSeq++;
  meta.pendingPush = true;
  saveMeta();
  clearTimeout(syncTimer);
  syncTimer = setTimeout(flushPush, 2000);
}
// 上传成功 / 失败后的统一收尾。seq 是本轮上传开始时的改动序号：
// 若上传途中又有新改动（pushSeq 变了），pendingPush 必须保留，交由 finally 的补传接力。
function markPushOk(newSha, seq) {
  if (newSha) localStorage.setItem(SHA_KEY, newSha);
  S.lastSyncAt = Date.now();
  S.syncError = '';
  pushAuthFail = false;
  syncFails = 0;
  if (seq == null || seq === pushSeq) meta.pendingPush = false;
  persist(); renderSyncState();
  return true;
}
function markPushFail(text) {
  S.syncError = text || '本机改动待上传，联网后自动重试';
  meta.pendingPush = true;
  syncFails++;
  persist(); renderSyncState();
  return false;
}
// 错误分类：把 401/403/网络 区分开，避免「Token 失效」被说成「离线」
function sysErr(e) {
  const m = (e && e.message) || '';
  const code = Number((m.match(/HTTP (\d+)/) || [])[1]);
  if (/PAYLOAD_TOO_LARGE/.test(m)) return { auth: false, text: '数据总量已超过云端单文件上限，请导出备份后清理旧记录' };
  if (/TIMEOUT|timeout/i.test(m)) return { auth: false, text: '网络超时，稍后自动重试' };
  if (/不支持解压/.test(m)) return { auth: false, text: '当前系统不支持解压云端数据，请更新系统版本' };
  if (/缺少 GitHub Token/.test(m)) return { auth: true, text: '还没配置 Token，去设置填写后才能同步' };
  if (code === 401) return { auth: true, text: 'Token 已失效，请到设置重新填写' };
  if (code === 403) return { auth: false, text: 'GitHub 限流或被拒绝，稍后自动重试' };
  if (code === 404) return { auth: true, text: '云端文件不存在，检查 Token 权限' };
  return { auth: false, text: '网络异常，改动已存在本机，联网后自动重试' };
}
let pushRetryTimer = null;
// 上传本机数据到云端；成功返回 true
async function flushPush() {
  if (syncing) return false;
  syncing = true;
  const seq = pushSeq; // 本轮上传对应的改动序号
  try {
    let sha = localStorage.getItem(SHA_KEY);
    if (!sha) {
      const res = await ghGet('couple-data.json');
      sha = res.sha;
      if (res.data) { importData(res.data); syncNotifyBaseline(); }
    }
    return markPushOk(await ghPut('couple-data.json', buildPayload(), sha), seq);
  } catch (e) {
    if (e && (e.message === 'HTTP 409' || e.message === 'HTTP 422')) {
      // 冲突（ghPut 数据文件路径直接抛上来，不再内部重传）：拉取远端 → importData 合并 →
      // 重建 payload（此刻已含对方改动）→ 带新 sha 重传。这是唯一不覆盖对方的路径。
      try {
        const res = await ghGet('couple-data.json');
        if (res.data) importData(res.data); // ← 关键：重试前先合并
        return markPushOk(await ghPut('couple-data.json', buildPayload(), res.sha), seq);
      } catch (e2) {
        // 合并重试也失败：交给外层 markPushFail（pendingPush 保留，稍后重试再走完整链路）
        console.error('冲突合并重试失败：', e2);
      }
    } else {
      console.error('上传失败：', e);
    }
    const se = sysErr(e);
    if (se.auth) pushAuthFail = true; // 401/403/未配 Token：不停自动重试，等设置页重新验证
    return markPushFail(se.text);
  } finally {
    syncing = false;
    // 上传在途时被新改动打断：成功过一次就 1.5 秒后补传；连续失败则指数退避（最多 60 秒），
    // 免得网络长期不通时每 1.5 秒重试一次、进度线一直在跑。
    if (meta.pendingPush && !pushAuthFail && ghCfg().token && navigator.onLine !== false) {
      const delay = Math.min(60000, 1500 * Math.pow(2, Math.min(5, syncFails)));
      clearTimeout(pushRetryTimer);
      pushRetryTimer = setTimeout(() => { if (meta.pendingPush && !syncing) flushPush().catch(() => {}); }, delay);
    }
  }
}
// 拉取云端最新并写入本地缓存；页面始终以本地缓存渲染
async function pullLatest(opts) {
  opts = opts || {};
  if (pulling) return { ok: false, changed: false, busy: true };
  pulling = true;
  meta.pullState = 'pulling';
  saveMeta();
  try {
    const res = await ghGet('couple-data.json');
    if (res.sha) localStorage.setItem(SHA_KEY, res.sha);
    const changed = res.data ? importData(res.data) : false;
    // 关键：把通知基线对齐到导入后的状态。
    // 否则对方新增的评论/时间线会残留成「本机未上报的新增」，
    // 等本机下次改别的东西一起提交时，会被写成「评论：xxx」推给对方——
    // 对方于是收到「TA 评论了」自己刚说的那句话（2026-11 实测：每句评论双报一次）。
    syncNotifyBaseline();
    meta.lastPullAt = Date.now();
    meta.pullState = 'ok';
    S.syncError = '';
    syncFails = 0;
    persist(); renderSyncState();
    if (!opts.silent) toast(changed ? '已拉取最新数据 🔄' : '已经是最新数据 ✅');
    return { ok: true, changed, empty: !res.data };
  } catch (e) {
    console.error('拉取失败：', e);
    meta.pullState = 'error';
    S.syncError = sysErr(e).text;
    syncFails++;
    persist(); renderSyncState();
    if (!opts.silent) toast('拉取失败：' + sysErr(e).text + ' ⚠');
    return { ok: false, changed: false, error: e };
  } finally {
    pulling = false;
    saveMeta();
  }
}
// 进入应用 / 回到前台：先把本机改动推上去（若有），再自动拉取最新到本地
// 自动拉取有节流：PULL_MIN_INTERVAL_MS 内刚尝试过就跳过，避免连续开关 App 反复请求 GitHub；
// 下拉刷新 / 「立即同步」等主动操作传 { force: true } 或走 syncNow，不受节流限制
const PULL_MIN_INTERVAL_MS = 60 * 1000;
async function syncOnEnter(opts) {
  opts = opts || {};
  refreshCacheUI();
  // 没配置 Token 时不做任何网络请求，避免启动就把「没配置」记成同步异常
  if (!ghCfg().token) { renderSyncState(); return; }
  if (meta.pendingPush) {
    const pushed = await flushPush();
    if (!pushed) { meta.pullState = 'error'; saveMeta(); return; } // 推送失败先不拉取，避免覆盖本机改动
  }
  // 拉取节流：60 秒内刚尝试过就跳过（失败也算，弱网下不反复打 GitHub）
  if (!opts.force && Date.now() - (meta.lastPullTry || 0) < PULL_MIN_INTERVAL_MS) {
    renderSyncState();
    return;
  }
  meta.lastPullTry = Date.now();
  saveMeta();
  // 拉取最多等 3 秒：网络慢时静默放弃等待（请求仍在后台完成，数据会照常合并），
  // 避免弱网下启动/回前台一直卡在同步上（pullLatest 内部有 25s 超时兜底）。
  const r = await Promise.race([
    pullLatest({ silent: true }),
    new Promise((res) => setTimeout(() => res({ ok: false, busy: true, timeout: true }), 3000)),
  ]);
  if (r.ok && r.changed) toast('已同步到最新数据 🔄');
  else if (!r.ok && !r.busy) toast('当前离线，正在使用本地数据 📴');
  refreshCacheUI();
}
// 启动：首屏已用本地缓存渲染，这里只做恢复备份 + 后台拉取
async function boot() {
  refreshCacheUI();
  // localStorage 被清空时，从私有存储的镜像备份恢复（失败不影响后续拉取）
  await hydrateFromMirror().catch(e => console.warn('镜像恢复失败：', e));
  await syncOnEnter(); // 每次进入自动拉取最新数据写入本地
  // 云端孤儿照片延迟回收：删除满宽限期才真正删文件，且只在有网时后台静默做
  gcOrphans({ silent: true }).catch(e => console.warn('孤儿照片回收失败：', e));
  // 订阅自愈：修复旧版本存下的空密钥记录（不阻塞启动）
  healSubscription().catch(e => console.warn('订阅自愈失败：', e));
}

/* ================= 云端孤儿照片延迟回收 =================
   删除记录时只登记回收队列，照片文件保留 3 天：期间撤销可恢复、对方设备也还能看到；
   3 天后由 gcOrphans 真正删除云端文件，每次最多清 5 个，避免一次打太多 API */
const ORPHAN_GRACE_MS = 3 * 24 * 60 * 60 * 1000;
const ORPHAN_BATCH = 5;
let gcRunning = false;
// 待回收数量：墓碑（deleted=true）不算
const orphanPending = () => (Array.isArray(S.trash) ? S.trash.filter(t => t && t.path && !t.deleted) : []).length;
async function gcOrphans(opts) {
  opts = opts || {};
  if (gcRunning) return 0;
  if (!ghCfg().token || navigator.onLine === false) return 0;
  const now = Date.now();
  const due = (Array.isArray(S.trash) ? S.trash : [])
    .filter(t => t && t.path && !t.deleted && now - (t.at || 0) >= ORPHAN_GRACE_MS)
    .filter(t => !t.hold || !tombAlive('timeline', t.hold) && !tombAlive('wall', t.hold)) // 记录还在回收站就别删照片
    .slice(0, ORPHAN_BATCH);
  // 顺手清掉超过 7 天的"已回收"墓碑，避免队列无限增长
  const before = S.trash.length;
  S.trash = (S.trash || []).filter(t => !t.deleted || now - (t.updatedAt || 0) < 7 * 24 * 60 * 60 * 1000);
  const pruned = S.trash.length !== before;
  if (!due.length) {
    if (pruned) commit('trash');
    if (!opts.silent) toast('暂无到期的旧照片需要清理');
    return 0;
  }
  gcRunning = true;
  let done = 0;
  try {
    for (const t of due) {
      try {
        await ghDelete(t.path); // 文件已不存在也视为清理完成
        if (t.thumb) { try { await ghDelete(t.thumb); } catch (e) { /* 缩略图可能本就不存在 */ } }
        t.deleted = true; t.updatedAt = Date.now(); // 留墓碑，避免另一台设备把这条又合并回来
        done++;
      } catch (e) { console.warn('孤儿照片回收失败：', t.path, e); }
    }
  } finally { gcRunning = false; }
  commit('trash');
  renderPhotoCacheRow();
  if (done && !opts.silent) toast(`已清理 ${done} 张云端旧照片 🧹`);
  return done;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    clearTimeout(syncTimer);
    syncOnEnter().catch(e => console.warn('回到前台同步失败：', e));
  } else {
    clearTimeout(syncTimer);
    if (meta.pendingPush) flushPush(); // 切后台时尽量把改动传上去
  }
});
// 从缓存历史返回（bfcache）时也刷新一次
window.addEventListener('pageshow', (e) => {
  if (e && e.persisted) syncOnEnter().catch(err => console.warn('页面恢复同步失败：', err));
});
// 网络恢复：状态点回绿前顺手把待上传改动补传；断网：状态点转灰
window.addEventListener('online', () => { if (meta.pendingPush) flushPush().catch(() => {}); });
// 前台每 5 分钟静默刷新本地缓存，避免长时间停留看到旧数据
setInterval(() => {
  if (document.visibilityState === 'visible' && !meta.pendingPush && !pulling && !syncing) {
    pullLatest({ silent: true }).catch(e => console.warn('定时拉取失败：', e));
  }
}, 5 * 60 * 1000);

/* ================= 通用 add/del（墓碑模式） ================= */
// 各数据 key → 需要重渲染的页面（首页含照片墙/期待日子，相关数据变更需联动刷新）
/* 2026-11 拆分后各页面渲染函数定义在后面的 script 块（renderXxx 在块2，本块是块1）。
   对象字面量里的 renderWishes 是【标识符引用】，块1 顶层求值时块2 还没执行 → ReferenceError，
   且会炸掉块1 剩余初始化（tlTag/countPage 等 let 未初始化，引发后续一连串 TDZ 报错）。
   改为惰性 getter：函数名推迟到运行期（commit 触发渲染时）才解析，与块顺序解耦。 */
const RENDERERS = {
  get timeline() { return [renderTimeline]; },
  get wishes() { return [renderWishes]; },
  get capsules() { return [renderCapsules]; },
  get voices() { return [renderVoices]; },
  get customDays() { return [renderDayList, renderHome]; },
  get tags() { return [renderWishes]; },
  get periods() { return [renderPeriods]; },
  get workouts() { return [renderWorkouts]; },
  get wall() { return [renderWall]; },
  get reactions() { return [renderTimeline]; },
};
// 墓碑保留 30 天：必须大于另一台设备最长的离线时间，否则离线设备上线会把已删记录又合并回来
const TOMB_TTL = 30 * 24 * 60 * 60 * 1000;
// 清理已删记录的墓碑。以前只有 trash 有 7 天窗口，其余列表的 deleted=true 记录会永久留在
// buildPayload() 里，删得越多上传的 payload 越大——这是「数据只增不减」的根源
function pruneTombstones() {
  const now = Date.now();
  const alive = (x) => x && (x.deleted !== true || now - (x.updatedAt || 0) < TOMB_TTL);
  LIST_FIELDS.forEach(k => {
    if (k === 'trash') return; // 孤儿回收队列自己的 7 天窗口会清理，不能在这里动
    if (Array.isArray(S[k])) S[k] = S[k].filter(alive);
  });
  if (Array.isArray(S.tags)) S.tags = S.tags.filter(alive); // tags 不在 LIST_FIELDS 里
}
// 数据变更统一收口：落本地缓存 + 按需重渲染 + 防抖上传（不传 key 时全量渲染，供远端同步等场景使用）
const commit = (...keys) => {
  pruneTombstones();
  persist();
  invalidatePeriods();
  if (!keys.length) renderAll();
  else keys.forEach(k => (RENDERERS[k] || []).forEach(fn => fn()));
  schedulePush();
};
function addListItem(key, item) {
  if (!item.createdAt) item.createdAt = Date.now();
  touch(item); S[key].push(item);
  // 时间线：命中无筛选视图时只插一个节点，避免 500 条时重建整表（~30ms）
  if (key === 'timeline' && tlIncrementalInsert(item)) tlSkipRender = 1;
  commit(key);
}
// 释放一条记录名下的互动数据（标墓碑而非删除，撤销时可原样恢复）
function releaseItemReactions(tid) {
  (S.reactions || []).forEach(r => {
    if (r && r.tid === tid && !r.deleted) { touch(r); r.deleted = true; }
  });
}
function restoreItemReactions(tid) {
  (S.reactions || []).forEach(r => {
    if (r && r.tid === tid && r.deleted) { touch(r); r.deleted = false; }
  });
}
// 释放一条记录名下的全部照片（时间线一条最多 9 张，旧数据是单张 photo）
// hold：记录本身被删除时传入，照片要跟着墓碑一起多留几天，否则 3 天后云端文件被回收，
// 而记录的墓碑还在 30 天窗口内——就会恢复出一条「照片全丢」的空壳
function releaseItemPhotos(it, hold) {
  const all = itemPhotos(it);
  all.forEach(p => {
    if (!p) return;
    // 缩略图缓存一起清掉（云端 _s.jpg 由 gcOrphans 按 rec.thumb 回收）
    const tk = p + THUMB_SUFFIX;
    const tu = photoCache.get(tk);
    if (tu) { try { URL.revokeObjectURL(tu); } catch (e) { /* 忽略 */ } photoCache.delete(tk); }
    photoStore.del(tk);
    const u = photoCache.get(p);
    if (u) { try { URL.revokeObjectURL(u); } catch (e) { /* 忽略 */ } photoCache.delete(p); }
    photoStore.del(p);
    // 云端文件不立即删（误删/撤销期间还要能看），登记进回收队列，宽限期后由 gcOrphans 清理
    if (!Array.isArray(S.trash)) S.trash = [];
    const ex = S.trash.find(t => t.path === p);
    const thumb = remoteThumbPath(p);
    if (!ex) {
      const rec = { id: uid(), path: p, at: Date.now(), updatedAt: Date.now() };
      if (thumb && thumb !== p) rec.thumb = thumb; // 缩略图跟着主文件一起回收
      if (hold) rec.hold = it.id; // 等这条记录的墓碑被清掉后才允许回收
      S.trash.push(rec);
    } else if (hold) {
      ex.hold = it.id; ex.updatedAt = Date.now();
    }
  });
  return all;
}
// 墓碑是否还在（决定 hold 的照片要不要继续留着）
function tombAlive(key, id) {
  const arr = S[key];
  if (!Array.isArray(arr)) return false;
  const now = Date.now();
  return arr.some(x => x && x.id === id && x.deleted === true && now - (x.updatedAt || 0) < TOMB_TTL);
}
// 不限列表地查一条 id 的墓碑是否还在（id 全局唯一）
function tombAliveAnywhere(id) {
  const now = Date.now();
  return LIST_FIELDS.some(k => Array.isArray(S[k]) && S[k].some(x => x && x.id === id && x.deleted === true && now - (x.updatedAt || 0) < TOMB_TTL));
}
function delListItem(key, id) {
  const it = S[key].find(x => x.id === id); if (!it) return;
  // 时间线/照片墙：照片可能有多张，必须逐张释放，否则第 2 张起会变成永不回收的孤儿文件
  if (key === 'timeline' || key === 'wall') releaseItemPhotos(it, true); // hold：墓碑活着时别回收照片
  // 时间线：连同这条记录的互动一起标墓碑，否则会变成挂不到任何记录的孤儿
  if (key === 'timeline') releaseItemReactions(id);
  touch(it); it.deleted = true;
  // 时间线：只摘掉对应节点；该月空了连月份头一起删
  if (key === 'timeline' && tlIncrementalRemove(it)) tlSkipRender = 1;
  commit(key, 'trash');
}
// 确认后删除，并提供 5 秒撤销（墓碑反标记即可恢复）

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
  else { try { isRecorder = localStorage.getItem('couplePeriodRecorder') === '1'; } catch (e) { isRecorder = false; } }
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
    } else {
      // 平时不出现在首页：天天挂一行经期倒计时，既打扰又暴露隐私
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

function renderHome() {
  const ann = S.anniversary;
  $('hTitle').textContent = `${S.name1 || '我'} ♥ ${S.name2 || 'TA'}`;
  setDaysCounter($('hDays'), ann ? Math.max(0, diffDays(fmtDay(new Date()), ann)) : '—');
  $('hSince').textContent = ann ? `自 ${ann.replace(/-/g, ' . ')} 起，一直在一起` : '去「设置」里填上在一起的日子吧';  // 今日农历（含干支纪年）
  const lt = solarToLunar(new Date());
  $('hLunar').textContent = lt ? `农历${lunarMonthName(lt.month, lt.isLeap)}${lunarDayName(lt.day)} · ${ganzhiYear(lt.year)}年` : '';
  // 值得期待的日子
  const items = [];
  const push = (label, nx, icon, sub) => {
    if (!nx) return;
    const d = daysTo(nx);
    // 临近分级：今天高亮 / 明天脉冲 / 7 天内暖色「快了」，其余保持原样
    const soon = d === 0 ? 'today' : d === 1 ? 'tomorrow' : (d <= 7 ? 'soon' : '');
    items.push({ label, num: d === 0 ? `${icon}今天` : d === 1 ? '明天！' : `${d} 天`, sub: sub || '', day: fmtDay(nx), soon, nx });
  };
  push('恋爱周年', nextOf(S.anniversary), '🎉');
  // 生日按农历推算每年对应的公历日期（加载/导入时已统一 normalize 过）
  const bd1 = S.birthday1, bd2 = S.birthday2;
  // 卡片里空间有限，省略「农历」二字；闰月生日也不显示「闰」字，写成「五月十五 · 2027-06-19」
  const shortBd = bd => (bd ? birthdayLabel(bd).replace(/^农历/, '').replace(/^闰/, '') : '');
  push(`${S.name1 || '我'}的生日`, nextLunarBirthday(bd1), '🎂', shortBd(bd1));
  push(`${S.name2 || 'TA'}的生日`, nextLunarBirthday(bd2), '🎂', shortBd(bd2));
  S.customDays.filter(c => !c.deleted && c.name && c.date).map(c => ({ c, nx: nextOf(c.date) })).filter(x => x.nx).sort((a, b) => a.nx - b.nx).forEach(x => push(x.c.name, x.nx, '🎉'));
  // 按日期升序：最近的日子排最前，离得远的沉底
  items.sort((a, b) => a.nx - b.nx);
  // 每页 4 个（两行两列），更多则左右滑动翻页
  const PER_PAGE = 4;
  const pages = [];
  for (let i = 0; i < items.length; i += PER_PAGE) pages.push(items.slice(i, i + PER_PAGE));
  $('countList').innerHTML = pages.length
    ? pages.map(pg => '<div class="count-page">' + pg.map(i => `<div class="count-item${i.soon ? ' soon-' + i.soon : ''}"><div class="label">${esc(i.label)}</div><div class="num">${i.num}</div><div class="date">${i.sub ? `<span class="lbl">${esc(i.sub)} ·</span> ` : ''}<span class="ymd">${esc(i.day)}</span></div></div>`).join('') + '</div>').join('')
    : '<div class="count-page"><div class="empty"><i class="ico">📅</i>在「设置」里填写农历生日或纪念日<br>就会出现在这里</div></div>';
  countPage = Math.min(countPage, Math.max(0, pages.length - 1));
  $('countDots').innerHTML = pages.length > 1
    ? pages.map((_, i) => `<i class="${i === countPage ? 'on' : ''}" onclick="goCountPage(${i})"></i>`).join('')
    : '';
  $('countList').style.transform = `translateX(-${countPage * 100}%)`;
  syncCountHeight();
  // 每日情话：当天有缓存立即显示；没有则延后 800ms 再联网取，
  // 避免和首屏的页面加载/数据同步抢带宽（弱网下那一句话会显著拖慢打开速度）
  if (readQuoteCache()) renderQuote(); else setTimeout(renderQuote, 800);
  // 经期速览（首页直达）
  renderHomePeriod();
  // 照片墙
  renderWall();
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
  if (!list.length) { grid.innerHTML = '<div class="wall-empty">还没有照片<br>点右上角 ＋ 上传你们的合影吧</div>'; return; }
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
  if (!c.token) throw new Error('缺少 GitHub Token');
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
// 时间线日期的人性化显示：今天 / 昨天 / 11-09（月份已由分组头承担）
function tlDayLabel(dateStr) {
  if (!dateStr) return '';
  const today = fmtDay(new Date());
  if (dateStr === today) return '今天';
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (dateStr === fmtDay(y)) return '昨天';
  return dateStr.slice(5);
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

/* ================= 记录互动：♥ 轻赞 + 一句回应 =================
   reactions 是独立列表（不进 timeline），靠 tid 关联。原因：mergeList 按 id 整条替换，
   如果把互动内嵌在记录里，另一台设备编辑记录时会把整条连同互动一起覆盖掉——
   实测两台设备各回应一次时，后同步的那条会被整条覆盖，只有独立列表才能保证两边都不丢。
   结构：{ id, tid, kind:'like'|'reply', author, text?, createdAt, updatedAt, deleted } */
// 每条记录每人最多留几条评论（写满后要先删一条再写）
const REPLY_MAX_PER_USER = 5;
const REPLY_MAX_LEN = 200;

// 点赞用确定性 id：由 目标+类型+作者 推导，而不是随机 uid。
// 原因：同一个人在两台设备上都点♥时，uid 各不相同，同步后 mergeList 会当成两条不同记录
// 保留下来，♥ 就会显示 2。用确定性 id 后两边生成的是同一条，updatedAt 大的赢。
const reactId = (tid, kind, author) => 'r-' + kind + '-' + tid + '-' + String(author || '').replace(/\s+/g, '_');
// 评论允许同一人写多条，所以 id 必须带创建时间，否则同一个人的第 2 条会覆盖第 1 条。
// 后缀 = 时间戳(36进制) + 随机尾巴：
//   1) 同一毫秒内连写两条，时间戳相同，靠随机尾巴分开（实测过：只靠 Date.now() 会碰撞）
//   2) 两台设备同一毫秒各写一条，计数器方案也会撞，随机尾巴才能覆盖
// 编辑不改 id，因此跨设备合并仍然稳定。
const replyId = (tid, author, ts) =>
  reactId(tid, 'reply', author) + '-' + Number(ts).toString(36)
  + Math.random().toString(36).slice(2, 6);

function itemReactions(tid) {
  return (S.reactions || []).filter(r => r && r.tid === tid && !r.deleted);
}
// 全部评论，按时间正序（先写的在上）
function allReplies(tid) {
  return itemReactions(tid).filter(r => r.kind === 'reply')
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}
// 我自己的评论（用于判断是否到上限）
function myReplies(tid) {
  const me = myName();
  return allReplies(tid).filter(r => r.author === me);
}
function myLike(tid) {
  const me = myName();
  return itemReactions(tid).find(r => r.kind === 'like' && r.author === me) || null;
}
function likeCount(tid) {
  // 按作者去重：即使历史数据里因旧逻辑产生过重复，也不会把♥数量算成 2
  const set = new Set(itemReactions(tid).filter(r => r.kind === 'like').map(r => r.author));
  return set.size;
}
// 点赞只给自己的记录之外（自己给自己点赞没有意义）
function canLike(t) { return !!t && t.author !== myName(); }
// 评论不限作者：自己的记录也能补充说明，对方的记录可以回应
function canReply(t) { return !!t; }
// 切换♥：同一人同一条只能有一个 like，再点就是取消
function toggleLike(tid) {
  const t = (S.timeline || []).find(x => x.id === tid && !x.deleted);
  if (!t) { toast('这条记录不存在了'); return; }
  if (!canLike(t)) { toast('这是你自己写的，等 TA 来点吧 ❤'); return; }
  const me = myName();
  if (!Array.isArray(S.reactions)) S.reactions = [];
  // 必须只找未删除的那条：否则取消后再点赞会命中墓碑，导致永远点不上
  const live = S.reactions.find(r => r.tid === tid && r.kind === 'like' && r.author === me && !r.deleted);
  if (live) {
    // 取消点赞：标墓碑而不是物理删除，否则另一台设备会把♥又合并回来
    touch(live); live.deleted = true;
  } else {
    const rid = reactId(tid, 'like', me);
    const tomb = S.reactions.find(r => r.id === rid);
    if (tomb) { tomb.deleted = false; touch(tomb); }  // 复活旧记录，不另起一条
    else S.reactions.push({ id: rid, tid, kind: 'like', author: me, createdAt: Date.now(), updatedAt: Date.now() });
  }
  if (tlIncrementalUpdate(t)) tlSkipRender = 1;
  if (!live) { buzz(18); likeBurstFx(tid); } // 只有点赞震+爆心，取消不震
  commit('reactions', 'trash');
}
// 点赞爆心动画：给刚变 .on 的 ♥ 按钮加 .burst 类，动画播完移除（可重复触发）
// 连点彩蛋：1.2 秒内点满 3 次 → 从 ♥ 位置迸出 8 片小心片（DOM + WAAPI，700ms 内自清）
const BURST_SEQ = new Map();
function heartConfetti(anchor) {
  if (!anchor || !animOK()) return;
  const box = anchor.getBoundingClientRect();
  const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
  const n = 8;
  for (let i = 0; i < n; i++) {
    const s = document.createElement('span');
    s.className = 'burst-bit';
    s.textContent = i % 4 === 3 ? '✨' : '💗';
    s.style.left = Math.round(cx) + 'px';
    s.style.top = Math.round(cy) + 'px';
    document.body.appendChild(s);
    const ang = (Math.PI * 2 * i) / n + (Math.random() - 0.5) * 0.5;
    const dist = 30 + Math.random() * 44;
    const fly = Math.cos(ang) * dist, rise = Math.sin(ang) * dist - 12;
    const anim = s.animate([
      { transform: 'translate(-50%,-50%) scale(.35)', opacity: 0.95 },
      { transform: 'translate(calc(-50% + ' + Math.round(fly) + 'px), calc(-50% + ' + Math.round(rise) + 'px)) scale(' + (1 + Math.random() * 0.35).toFixed(2) + ')', opacity: 0 }
    ], { duration: 520 + Math.random() * 160, easing: 'cubic-bezier(.2,.7,.3,1)' });
    // 页面被切到后台时动画会被浏览器取消，oncancel/兜底超时都要清掉，避免 body 里留孤儿节点
    anim.onfinish = () => s.remove();
    anim.oncancel = () => s.remove();
    setTimeout(() => s.remove(), 900);
  }
}
function likeBurstFx(tid) {
  const btn = document.querySelector(`.tl-like[onclick*="'${tid}'"]`);
  if (!btn) return;
  btn.classList.add('burst');
  setTimeout(() => btn.classList.remove('burst'), 500);
  const now = Date.now();
  const seq = (BURST_SEQ.get(tid) || []).filter(t => now - t < 1200);
  seq.push(now);
  if (seq.length < 3) { BURST_SEQ.set(tid, seq); return; }
  BURST_SEQ.delete(tid);
  heartConfetti(btn);
}
// 新增一条评论：每人每条记录最多 REPLY_MAX_PER_USER 条
function addReply(tid, text) {
  const t = (S.timeline || []).find(x => x.id === tid && !x.deleted);
  if (!t) { toast('这条记录不存在了'); return false; }
  if (!canReply(t)) { toast('这条记录不能评论'); return false; }
  const body = String(text || '').trim().slice(0, REPLY_MAX_LEN);
  if (!body) { toast('写点什么再发吧'); return false; }
  if (myReplies(tid).length >= REPLY_MAX_PER_USER) {
    toast('最多 ' + REPLY_MAX_PER_USER + ' 条，先删一条再写吧');
    return false;
  }
  const me = myName();
  if (!Array.isArray(S.reactions)) S.reactions = [];
  const ts = Date.now();
  S.reactions.push({ id: replyId(tid, me, ts), tid, kind: 'reply', author: me, text: body, createdAt: ts, updatedAt: ts });
  if (tlIncrementalUpdate(t)) tlSkipRender = 1;
  commit('reactions', 'trash');
  return true;
}
// 删除已有评论：只能删自己的（评论不支持编辑，删了重发更干脆）
function delReply(rid) {
  const r = (S.reactions || []).find(x => x.id === rid && !x.deleted);
  if (!r || r.author !== myName()) return;
  askConfirm('删掉这条评论？', () => {
    touch(r); r.deleted = true;
    const t = (S.timeline || []).find(x => x.id === r.tid && !x.deleted);
    if (t && tlIncrementalUpdate(t)) tlSkipRender = 1;
    commit('reactions', 'trash');
  }, '删除');
}
// 评论输入框状态：展开的记录 id（空=收起）
let tlReplyOpenId = '';
function tlReplyRedraw(tid) {
  const t = (S.timeline || []).find(x => x.id === tid && !x.deleted);
  if (!t) return;
  if (tlIncrementalUpdate(t)) tlSkipRender = 1;
  commit('reactions');
  setTimeout(() => {
    const inp = document.querySelector('.tl-reply-input');
    if (inp) { try { inp.focus(); } catch (e) {} }
  }, 60);
}
function tlReplyOpen(tid) {
  tlReplyOpenId = tid;
  tlReplyRedraw(tid);
}
function tlReplyCancel(tid) {
  tlReplyOpenId = '';
  tlReplyRedraw(tid);
}
function tlReplySubmit(tid) {
  const inp = document.querySelector('.tl-reply-input');
  const txt = inp ? inp.value : '';
  // 先收起输入框状态再写入：addReply 内部会 commit
  // 若先写入再清状态，重渲染时输入框会被重新画出来（实测过：保存后框不收）
  tlReplyOpenId = '';
  const ok = addReply(tid, txt);
  if (ok) {
    toast('评论已送出 ❤');
  } else {
    // 写入失败（如达到上限、内容为空）：恢复输入框，避免伪装成已发出
    tlReplyOpenId = tid;
    tlReplyRedraw(tid);
  }
}
// 渲染互动区（拼在 tlItemHtml 末尾）：评论列表 → 右下角操作条 → 输入框
function tlReactsHtml(t) {
  const tid = t.id;
  const me = myName();
  const mine = !!myLike(tid);
  const cnt = likeCount(tid);
  const allowLike = canLike(t);
  const allowReply = canReply(t);
  const replies = allReplies(tid);
  const cntMine = myReplies(tid).length;
  const atMax = cntMine >= REPLY_MAX_PER_USER;

  // 评论列表：显示作者名字（与旧版一致）；自己的带「✕」删除（评论不支持编辑，删了重发更干脆）
  const listHtml = replies.map(r => {
    const own = r.author === me;
    const acts = own
      ? `<span class="rp-acts"><button class="rp-act rp-del" type="button" onclick="delReply('${esc(r.id)}')" aria-label="删除评论" title="删除评论">✕</button></span>`
      : '';
    return `<div class="tl-reply${own ? ' own' : ''}"><span class="rp-who">${esc(r.author)}</span><span class="rp-body">${linkify(r.text)}</span>${acts}</div>`;
  }).join('');

  // 右下角操作条：♥ + 评论入口
  let likeHtml = '';
  if (allowLike) {
    likeHtml = `<button class="tl-like${mine ? ' on' : ''}" type="button" onclick="toggleLike('${escJs(tid)}')" aria-label="${mine ? '取消点赞' : '点赞'}"><span class="ic">${mine ? '❤' : '♡'}</span>${cnt ? cnt : ''}</button>`;
  } else if (cnt) {
    likeHtml = `<span class="tl-like on static"><span class="ic">❤</span>${cnt}</span>`;
  }
  let replyBtn = '';
  if (allowReply && tlReplyOpenId !== tid) {
    replyBtn = atMax
      ? `<span class="tl-reply-btn static" title="每人最多 ${REPLY_MAX_PER_USER} 条"><span class="ic">💬</span>${cntMine} 条</span>`
      : `<button class="tl-reply-btn" type="button" onclick="tlReplyOpen('${escJs(tid)}')"><span class="ic">💬</span>${cnt ? (cntMine ? '再评一句' : '评论') : '评论'}</button>`;
  }
  const bar = (likeHtml || replyBtn) ? `<div class="tl-react">${likeHtml}${replyBtn}</div>` : '';
  // 地点并入互动操作条同一行（左地点右按钮）；无互动条时地点独占一行（solo 保持间距）
  const placeBar = t.place
    ? `<div class="tl-place-bar${bar ? '' : ' solo'}"><span class="p-ico">📍</span><span class="p-txt">${esc(t.place)}</span></div>`
    : '';
  let reactHtml = '';
  if (bar) {
    reactHtml = `<div class="tl-react">${placeBar}${likeHtml}${replyBtn}</div>`;
  } else if (placeBar) {
    reactHtml = placeBar;
  }

  // 输入框（展开时）
  let inputHtml = '';
  if (allowReply && tlReplyOpenId === tid) {
    const ph = atMax ? '已达 ' + REPLY_MAX_PER_USER + ' 条上限' : '写一句…';
    inputHtml = `<div class="tl-reply-edit">`
      + `<input class="tl-reply-input" type="text" maxlength="${REPLY_MAX_LEN}" placeholder="${ph}" aria-label="评论内容"${atMax ? ' disabled' : ''}>`
      + `<button class="tl-reply-send" type="button" onclick="tlReplySubmit('${escJs(tid)}')"${atMax ? ' disabled' : ''}>发送</button>`
      + `<button class="tl-reply-cancel" type="button" onclick="tlReplyCancel('${escJs(tid)}')">取消</button>`
      + `</div>`;
  }

  if (!reactHtml && !listHtml && !inputHtml) return '';
  return `${listHtml}${reactHtml}${inputHtml}`;
}

// 单条记录模板：meta → del → text → photo，位置由 DOM 顺序决定
function tlItemHtml(t) {
  const who2 = S.name2 && t.author === S.name2;
  const long = (t.text || '').length > 120; // 约 6 行以上才给折叠按钮（实际由 calibrateTlClamp 按真实溢出校准）
  const isNew = t.id === tlNewId; // 刚发布的记录带入场动画
  const isTheirNew = theirFreshIds.includes(t.id); // 对方发的、本机还没看过：标「新」
  const hasText = !!t.text && !/^📷 分享/.test(t.text); // 纯图占位符不入正文
  return `<div class="tl-item${who2 ? ' who2' : ''}${isNew ? ' new' : ''}${isTheirNew ? ' their-new' : ''}" data-id="${esc(t.id)}"><div class="meta"><span class="who">${esc(t.author)}</span>${t.tag ? `<span class="tl-tag">${esc(t.tag)}</span>` : ''}<span class="when">${esc(tlWhenLabel(t))}</span></div><button class="del" onclick="openActionSheet('${escJs(t.id)}')" title="更多操作" aria-label="更多操作">⋯</button>${hasText ? `<div class="text${long ? ' clamp' : ''}">${linkify(t.text)}</div>${long ? `<button class="text-toggle" onclick="tlToggleText(this)">展开全文</button>` : ''}` : ''}${tlPhotosHtml(t)}${tlReactsHtml(t)}</div>`;
}

function tlFindItemEl(root, id) {
  if (!root) return null;
  const els = root.querySelectorAll('.tl-item');
  for (let i = 0; i < els.length; i++) if (els[i].getAttribute('data-id') === id) return els[i];
  return null;
}

function tlStdNode(t) {
  const tmp = document.createElement('div');
  tmp.innerHTML = tlItemHtml(t);
  return tmp.firstElementChild;
}

// 照片惰性加载：优先命中内存 LRU（同步上屏，避免重复搜索时反复 await）
function tlLoadPhotos(nodes) {
  (nodes || []).forEach(node => observePhotos(node));
}

// 渲染接下来的 n 项（首次调用传较大值以保持上次的展开量）
function tlRenderBatch(n) {
  const root = $('tlList');
  if (!root) return;
  const oldWrap = root.querySelector('.tl-sentinel-wrap');
  if (oldWrap) oldWrap.remove();
  if (tlObserver) { tlObserver.disconnect(); tlObserver = null; }
  const end = Math.min(tlRenderPos + (n || TL_PAGE), tlUnits.length);
  const frag = document.createDocumentFragment();
  const newNodes = [];
  for (; tlRenderPos < end; tlRenderPos++) {
    const u = tlUnits[tlRenderPos];
    if (u.m !== undefined) {
      tlGroupEl = document.createElement('div');
      tlGroupEl.className = 'tl-group';
      tlGroupEl.innerHTML = '<div class="group-month">🗓 ' + esc(tlMonthLabel(u.m)) + '</div>';
      frag.appendChild(tlGroupEl);
    } else {
      const node = tlStdNode(u.t);
      if (!node) continue;
      if (!tlGroupEl) { tlGroupEl = document.createElement('div'); tlGroupEl.className = 'tl-group'; frag.appendChild(tlGroupEl); }
      tlGroupEl.appendChild(node);
      newNodes.push(node);
    }
  }
  root.appendChild(frag);
  tlRenderedCount = tlRenderPos;
  calibrateTlClamp(newNodes); // 只校准本批新节点，不全表重扫
  tlLoadPhotos(newNodes);
  // 还有未渲染的：挂哨兵，滚到附近自动追加（避免一次性建完 4000+ 节点）
  if (tlRenderPos < tlUnits.length) {
    const wrap = document.createElement('div');
    wrap.className = 'tl-sentinel-wrap';
    wrap.innerHTML = '<div class="tl-more-tip">下滑加载更多…</div><div class="tl-sentinel"></div>';
    root.appendChild(wrap);
    if ('IntersectionObserver' in window) {
      tlObserver = new IntersectionObserver(es => {
        if (!es.some(e => e.isIntersecting)) return;
        if (tlObserver) { tlObserver.disconnect(); tlObserver = null; }
        tlRenderBatch();
      }, { root: root.closest('.scroll-area') || null, rootMargin: '400px 0px' });
      tlObserver.observe(wrap.querySelector('.tl-sentinel'));
    } else { tlRenderBatch(); }
  }
}

/* 增量插入：命中当前视图时只造一个节点，避免整表重建（500 条时 30ms → 约 1ms） */
function tlIncrementalInsert(t) {
  const root = $('tlList');
  if (!root || !tlUnits.length) return false;
  if (tlFilter || ($('tlSearch').value || '').trim()) return false; // 有筛选：交给全量渲染保证正确
  const key = tlKeyOf(t);
  const m = (t.date || '').slice(0, 7) || '未知时间';
  let groupPos = -1;
  for (let i = 0; i < tlUnits.length; i++) { if (tlUnits[i].m === m) { groupPos = i; break; } }
  if (groupPos >= 0) {
    // 同月分组已存在：在组内按时间倒序找插入点
    let at = groupPos + 1;
    while (at < tlUnits.length && tlUnits[at].t && tlKeyOf(tlUnits[at].t) > key) at++;
    if (at >= tlRenderPos) { tlUnits.splice(at, 0, { t }); return true; } // 未渲染区：只改数组
    const monthIdx = tlUnits.slice(0, groupPos).filter(u => u.m !== undefined).length;
    const groupEl = root.querySelectorAll('.tl-group')[monthIdx];
    if (!groupEl) return false;
    const nextUnit = tlUnits[at];
    const ref = nextUnit && nextUnit.t ? tlFindItemEl(groupEl, nextUnit.t.id) : null;
    tlUnits.splice(at, 0, { t });
    tlRenderPos++;
    const node = tlStdNode(t);
    if (!node) return false;
    groupEl.insertBefore(node, ref);
    tlRenderedCount = tlRenderPos; // 与已渲染量保持一致（跨筛选切回时按此恢复展开量）
    calibrateTlClamp([node]); tlLoadPhotos([node]);
    return true;
  }
  // 新月份：需要连月份头一起建组
  let at = 0;
  for (let i = 0; i < tlUnits.length; i++) { if (tlUnits[i].m !== undefined && tlUnits[i].m < m) { at = i; break; } at = i + 1; }
  if (at >= tlRenderPos) { tlUnits.splice(at, 0, { m }, { t }); return true; }
  const monthIdx = tlUnits.slice(0, at).filter(u => u.m !== undefined).length;
  const node = tlStdNode(t);
  if (!node) return false;
  const g = document.createElement('div');
  g.className = 'tl-group';
  g.innerHTML = '<div class="group-month">🗓 ' + esc(tlMonthLabel(m)) + '</div>';
  g.appendChild(node);
  tlUnits.splice(at, 0, { m }, { t });
  tlRenderPos += 2;
  const groups = root.querySelectorAll('.tl-group');
  root.insertBefore(g, groups[monthIdx] || null);
  tlRenderedCount = tlRenderPos;
  calibrateTlClamp([node]); tlLoadPhotos([node]);
  return true;
}

/* 增量删除：只摘掉对应节点；该月空了连月份头一起删 */
function tlIncrementalRemove(it) {
  const root = $('tlList');
  if (!root) return false;
  const idx = tlUnits.findIndex(u => u.t && u.t.id === it.id);
  if (idx < 0) return false; // 不在当前视图：交给全量渲染
  const el = idx < tlRenderPos ? tlFindItemEl(root, it.id) : null;
  const groupEl = el ? el.closest('.tl-group') : null;
  const gIdx = groupEl ? Array.prototype.indexOf.call(root.querySelectorAll('.tl-group'), groupEl) : -1;
  tlUnits.splice(idx, 1);
  if (idx < tlRenderPos) {
    tlRenderPos--;
    if (el) el.remove();
    if (groupEl && !groupEl.querySelector('.tl-item')) {
      groupEl.remove();
      let mi = -1, seen = -1;
      for (let i = 0; i < tlUnits.length; i++) { if (tlUnits[i].m !== undefined) { seen++; if (seen === gIdx) { mi = i; break; } } }
      if (mi >= 0 && mi < tlRenderPos) { tlUnits.splice(mi, 1); tlRenderPos--; }
    }
    tlRenderedCount = tlRenderPos;
  }
  return true;
}

/* 增量更新：只换这一条的内容（日期变了会改变排序，由调用方回退到全量） */
function tlIncrementalUpdate(it) {
  const root = $('tlList');
  if (!root) return false;
  const el = tlFindItemEl(root, it.id);
  if (!el) return false;
  const node = tlStdNode(it);
  if (!node) return false;
  el.replaceWith(node);
  calibrateTlClamp([node]); tlLoadPhotos([node]);
  return true;
}

/* 增量刷新：导入合并（5 分钟 pull）后条目顺序通常没变，只有少数几条 updatedAt 变了。
   这时整表重建纯属浪费 —— 结构一致就只替换变化的那几条，返回 true。 */
function tlTryPatch(list) {
  const root = $('tlList');
  if (!root || !tlUnits.length || !tlRenderedCount) return false;
  if (tlFilter || ($('tlSearch').value || '').trim()) return false;
  const next = [];
  let curM = null;
  list.forEach(t => {
    const m = (t.date || '').slice(0, 7) || '未知时间';
    if (m !== curM) { next.push({ m }); curM = m; }
    next.push({ t });
  });
  // 结构必须完全一致：月份头位置相同、条目 id 顺序相同，否则交给全量渲染
  if (next.length !== tlUnits.length) return false;
  for (let i = 0; i < next.length; i++) {
    const a = next[i], b = tlUnits[i];
    if ((a.m === undefined) !== (b.m === undefined)) return false;
    if (a.m !== undefined) { if (a.m !== b.m) return false; }
    else if (!b.t || a.t.id !== b.t.id) return false;
  }
  // 找出真正变化的条目（一切改动都会 touch()，updatedAt 是权威判据）
  const changed = [];
  for (let i = 0; i < next.length; i++) {
    const u = next[i];
    if (u.m !== undefined) continue;
    if (tlUnits[i].t.updatedAt === u.t.updatedAt) continue;
    if (tlUnits[i].t.date !== u.t.date) return false; // 换月会改变分组，回退全量
    changed.push(i);
  }
  if (!changed.length) { tlUnits = next; return true; } // 数据有变动但展示等价（如标量同步）
  if (changed.length > 40 || changed.length * 3 > next.length) return false; // 变化太多，全量更快
  // 先把所有目标节点找到再动手，避免替换一半失败留下半新半旧的列表
  const targets = changed.map(i => tlFindItemEl(root, tlUnits[i].t.id));
  if (targets.some(el => !el)) return false;
  const newNodes = [];
  changed.forEach((i, k) => {
    const node = tlStdNode(next[i].t);
    if (node) { targets[k].replaceWith(node); newNodes.push(node); }
  });
  tlUnits = next;
  tlRenderedCount = tlRenderPos;
  calibrateTlClamp(newNodes);
  tlLoadPhotos(newNodes);
  return true;
}

function renderTimeline() {
  // 增量渲染已改好 DOM：统计卡仍需刷新（它算的是全量数据），列表则不重建
  if (tlSkipRender) { tlSkipRender = 0; tlEnterNext = false; renderTlStats(); return; }
  const enterAnim = tlEnterNext; tlEnterNext = false; // 进页入场：强制全量重建一次，首屏卡片预置待入场态
  renderTlStats(); // 统计卡不受搜索影响，始终展示全量数据
  renderTlFilterBar();
  const kw = $('tlSearch').value.trim().toLowerCase();
  $('tlSearchClear').classList.toggle('show', !!kw); // 有内容才显示✕
  const list = [...S.timeline].filter(t => !t.deleted)
    .filter(t => !tlFilter || (t.tag || '') === tlFilter)
    .filter(t => !kw || (t.text || '').toLowerCase().includes(kw) || (t.author || '').toLowerCase().includes(kw) || (t.tag || '').toLowerCase().includes(kw) || (t.place || '').toLowerCase().includes(kw) || (t.date || '').includes(kw) || tlDateSearchText(t.date).includes(kw))
    .sort((a, b) => ((b.date || '') + (tlTimeOf(b) || '00:00') + b.id).localeCompare((a.date || '') + (tlTimeOf(a) || '00:00') + a.id));
  // 搜索命中计数：有搜索词或筛选时显示，避免「到底筛没筛到」的困惑
  const cnt = $('tlCount');
  if (kw || tlFilter) {
    cnt.style.display = 'block';
    cnt.textContent = `${tlFilter ? '「' + tlFilter + '」' : ''}共 ${list.length} 条记录`;
  }
  else cnt.style.display = 'none';
  if (!list.length) {
    tlUnits = []; tlRenderPos = 0; tlRenderedCount = 0; tlLastSig = '';
    tlFadeNext = false;
    if (tlObserver) { tlObserver.disconnect(); tlObserver = null; }
    const filtered = !!kw || !!tlFilter;
    $('tlList').innerHTML = `<div class="empty"><i class="ico">${filtered ? '🔍' : '✍️'}</i>${filtered ? '没有匹配的记录<br><button class="btn small" onclick="tlResetFilter()">清除筛选</button>' : '还没有记录<br>写下第一条吧<br><button class="btn small" onclick="tlComposeOpen()">✍️ 写第一条</button>'}</div>`;
    return;
  }
  // 列表已按日期倒序，同月记录必然相邻，直接顺序分组
  // 拼成 tlUnits（月份头 + 记录交错的线性序列），分批渲染与增量插入共用这一份结构
  const sig = (kw || '') + '\u0001' + (tlFilter || '');
  // 同一视图下（导入合并、定时拉取）通常只有个别条目变化：能局部换就绝不整表重建
  if (!enterAnim && sig === tlLastSig && tlRenderedCount > 0 && !kw && !tlFilter && tlTryPatch(list)) return;
  const keepCount = (sig === tlLastSig && tlRenderedCount > 0) ? tlRenderedCount : TL_PAGE; // 筛选未变则保持已展开量
  tlLastSig = sig;
  tlUnits = [];
  let curM = null;
  list.forEach(t => {
    const m = (t.date || '').slice(0, 7) || '未知时间';
    if (m !== curM) { tlUnits.push({ m }); curM = m; }
    tlUnits.push({ t });
  });
  tlRenderPos = 0; tlGroupEl = null; tlRenderedCount = 0;
  $('tlList').innerHTML = '';
  tlRenderBatch(keepCount);
  // 进页入场：首屏卡片瞬时置为「待入场」态（先屏蔽 transition，避免加类时先播一遍淡出），
  // 160ms 后由 animatePageEnter 逐条浮现；只取视口内最多 6 张，长列表不整表入场
  if (enterAnim) {
    const pre = [...$('tlList').querySelectorAll('.tl-item')].filter(el => el.getBoundingClientRect().top < innerHeight).slice(0, 6);
    pre.forEach(el => { el.style.transition = 'none'; el.classList.add('tl-pre'); });
    void $('tlList').offsetWidth; // 强制 reflow：让隐藏立即生效
    pre.forEach(el => { el.style.transition = ''; });
  }
  if (tlFadeNext) {
    tlFadeNext = false;
    if (animOK()) { const el = $('tlList'); el.classList.remove('tl-fade'); void el.offsetWidth; el.classList.add('tl-fade'); }
  }
  if (tlNewId) { tlNewId = ''; $('tlList').querySelector('.tl-item.new')?.addEventListener('animationend', function once() { this.classList.remove('new'); }, { once: true }); }
}
function tlClearSearch() { $('tlSearch').value = ''; $('tlSearchClear').classList.remove('show'); tlFadeNext = true; renderTimeline(); const sc = activeScroller(); if (sc) sc.scrollTop = 0; }
// 清掉搜索与标签筛选，回到全量视图（空状态按钮用）
function tlResetFilter() { $('tlSearch').value = ''; tlFilter = ''; tlFadeNext = true; renderTimeline(); const sc = activeScroller(); if (sc) sc.scrollTop = 0; }
/* 「展开全文」校准：是否截断以实际溢出为准。
   旧逻辑只看字数 >120，而 clamp 是 6 行，120 个中文字往往不到 6 行 →
   按钮显示着但点下去毫无变化。这里临时解除 clamp 量真实高度，再决定去留。 */
function calibrateTlClamp(scope) {
  // scope：只校准指定节点（分批渲染/增量插入传新节点，避免全表扫描）；不传则扫全部
  const root = scope ? null : $('tlList');
  const nodes = scope || (root ? root.querySelectorAll('.tl-item') : []);
  nodes.forEach(item => {
    const text = item.querySelector('.text');
    if (!text) return;
    let btn = item.querySelector('.text-toggle');
    const wasClamped = text.classList.contains('clamp');
    text.classList.remove('clamp'); // 解除后 scrollHeight 即全文高度
    const lh = parseFloat(getComputedStyle(text).lineHeight) || 20;
    const needClamp = text.scrollHeight > lh * 6 + 2; // 真实超过 6 行才需要折叠
    if (!needClamp) {
      if (btn) btn.remove(); // 实际不超行 → 按钮多余，去掉
    } else {
      text.classList.add('clamp');
      if (!btn) { // 字数少但实际超行（多换行/长英文）→ 补一个按钮
        btn = document.createElement('button');
        btn.className = 'text-toggle';
        btn.textContent = '展开全文';
        btn.onclick = function () { tlToggleText(this); };
        text.after(btn);
      } else if (!wasClamped && btn.textContent.trim() === '收起') {
        btn.textContent = '展开全文';
      }
    }
  });
}
function tlToggleText(btn) {
  const text = btn.previousElementSibling;
  const clamped = text.classList.toggle('clamp');
  btn.textContent = clamped ? '展开全文' : '收起';
}
// 月份头中文显示：2026-11 → 2026年11月
function tlMonthLabel(m) { return /^\d{4}-\d{2}$/.test(m) ? `${m.slice(0, 4)}年${Number(m.slice(5))}月` : m; }
// 搜索用：把 2026-11-18 拆成多种可匹配形态（2026-11 / 2026年11月 / 11-18 / 11月18日）
function tlDateSearchText(d) {
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return '';
  const y = d.slice(0, 4), m = Number(d.slice(5, 7)), dd = Number(d.slice(8, 10));
  return [d, y + '年' + m + '月', m + '月' + dd + '日', y + '-' + m, m + '-' + dd].join(' ');
}
// 时间戳的相对时间：几分钟前 / x 小时前；超过 1 天交回 tlDayLabel
function tlRelTime(dateStr, tm) {
  if (!dateStr || !tm) return '';
  const now = new Date();
  const ts = new Date(`${dateStr}T${tm}:00`).getTime();
  if (isNaN(ts)) return '';
  const diff = now.getTime() - ts;
  if (diff < 0 || diff >= 864e5) return ''; // 未来时间或超过 1 天不处理
  if (diff < 6e4) return '刚刚';
  if (diff < 36e5) return `${Math.floor(diff / 6e4)} 分钟前`;
  return `${Math.floor(diff / 36e5)} 小时前`;
}
// when 列统一出口：相对时间优先，其次 今天/昨天 + 时刻，再退回 MM-DD
function tlWhenLabel(t) {
  const tm = tlTimeOf(t);
  const rel = tlRelTime(t.date, tm);
  if (rel) return rel;
  return tlDayLabel(t.date) + (tm ? ' ' + tm : '');
}
/* 长按（500ms）呼出动作面板：事件委托到 #tlList，重渲染后无需重新绑定；
   触摸卡片时短暂显示 ⋯ 按钮（show-del 3 秒），并锁定本次滑屏手势避免与切页竞争 */
let tlSwipeLock = false; // 长按进行中：置 true 让 onSwipe 放弃本次手势
let tlNewId = ''; // 刚发布记录的 id：渲染时加 new 类做入场动画
(() => {
  const list = $('tlList');
  const itemOf = (e) => e.target.closest('.tl-item');
  const showDel = (el) => { el.classList.add('show-del'); clearTimeout(el._delTimer); el._delTimer = setTimeout(() => el.classList.remove('show-del'), 3000); };
  let lpStartX = null, lpStartY = null;
  list.addEventListener('touchstart', e => {
    lpStartX = e.touches[0].clientX; lpStartY = e.touches[0].clientY;
    const el = itemOf(e); if (!el) return;
    lpFired = false;
    // 注意：长按尚未发生时不能上锁（touchstart 早于 main 滑屏 guard 执行），
    // 否则列表上任何左右滑动都会被 tlSwipeLock 挡掉，导致切页失效
    clearTimeout(lpTimer);
    lpTimer = setTimeout(() => {
      lpFired = true; tlSwipeLock = true; // 长按真正触发时才锁滑屏
      if (navigator.vibrate) { try { navigator.vibrate(10); } catch (err) { /* 忽略 */ } }
      showDel(el);
      openActionSheet(el.dataset.id);
    }, 500);
  }, { passive: true });
  list.addEventListener('touchmove', e => {
    // 位移超过 12px（任一方向）提前取消长按，把手势让给滚动/滑屏切页
    if (lpStartX === null) return;
    const dx = Math.abs(e.touches[0].clientX - lpStartX), dy = Math.abs(e.touches[0].clientY - lpStartY);
    if (dx > 12 || dy > 12) { clearTimeout(lpTimer); lpFired = false; }
  }, { passive: true });
  list.addEventListener('touchcancel', () => { clearTimeout(lpTimer); tlSwipeLock = false; lpStartX = null; lpStartY = null; }, { passive: true });
  list.addEventListener('touchend', e => {
    clearTimeout(lpTimer);
    // 长按已触发时把锁延迟到事件流结束后释放，避免同一手势的 touchend 误触发切页
    if (lpFired) setTimeout(() => { tlSwipeLock = false; }, 0);
    else tlSwipeLock = false;
    lpStartX = null; lpStartY = null;
    if (lpFired) e.preventDefault();
  }, { passive: false });
  list.addEventListener('contextmenu', e => { const el = itemOf(e); if (el) { e.preventDefault(); openActionSheet(el.dataset.id); } });
})();
function renderPendingPhotos() {
  const box = $('tlPreview'); if (!box) return;
  box.classList.toggle('show', pendingPhotos.length > 0);
  box.innerHTML = pendingPhotos.map((p, i) =>
    `<div class="thumb" draggable="true" data-idx="${i}" onclick="openPendingPreview(${i})">` +
      `<img src="${p.dataUrl}" alt="待上传照片 ${i + 1}">` +
      `<span class="ord">${i + 1}</span>` +
      `<button class="x" onclick="event.stopPropagation();removePendingPhoto(${i})" aria-label="移除这张">✕</button>` +
    `</div>`
  ).join('');
  bindThumbDrag(box, pendingPhotos, renderPendingPhotos);
}
// 拖动排序：桌面用 drag，手机用长按后拖动（HTML5 drag 在移动端不可靠，这里只做桌面 + 点击序号互换的兜底）
function bindThumbDrag(box, arr, rerender) {
  if (!box || box.dataset.dragBound === '1') return;
  box.dataset.dragBound = '1';
  let from = -1;
  box.addEventListener('dragstart', e => {
    const t = e.target.closest('.thumb'); if (!t) return;
    from = Number(t.dataset.idx);
    t.classList.add('dragging');
    try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(from)); } catch (err) {}
  });
  box.addEventListener('dragend', e => {
    const t = e.target.closest('.thumb'); if (t) t.classList.remove('dragging');
  });
  box.addEventListener('dragover', e => {
    e.preventDefault();
    const t = e.target.closest('.thumb'); if (!t) return;
    box.querySelectorAll('.thumb').forEach(x => x.classList.remove('over'));
    if (Number(t.dataset.idx) !== from) t.classList.add('over');
  });
  box.addEventListener('drop', e => {
    e.preventDefault();
    const t = e.target.closest('.thumb'); if (!t) return;
    const to = Number(t.dataset.idx);
    if (from < 0 || to < 0 || from === to) return;
    const moved = arr.splice(from, 1)[0];
    arr.splice(to, 0, moved);
    from = -1;
    rerender();
  });
}
// 点预览图看大图（原来点了没反应，只能看到小方块）
// 待上传照片是 data URL，还没有云端路径，这里直接开一个大图浮层
function openPendingPreview(i) {
  const p = pendingPhotos[i]; if (!p) return;
  openDataUrlPreview(p.dataUrl, '待上传照片 ' + (i + 1) + ' / ' + pendingPhotos.length);
}
let lbStaticCaption = '';
function openDataUrlPreview(dataUrl, caption) {
  if (!dataUrl) return;
  $('lightboxImg').src = dataUrl;
  curWallId = null;
  lbList = []; lbIndex = 0;
  lbStaticCaption = caption || '';
  lbChrome(); resetLbZoom();
  $('lightbox').classList.add('show');
  ovPush('lightbox');
}
async function onPhotoChange(e) {
  const files = [...(e.target.files || [])]; e.target.value = '';
  if (!files.length) return;
  const room = Math.max(0, 9 - pendingPhotos.length);
  if (!room) { toast('一次最多 9 张照片'); return; }
  if (files.length > room) toast('最多 9 张，多的先不处理');
  for (const file of files.slice(0, room)) {
    try {
      const out = await compressToTarget(file, { maxSide: 1600, targetBytes: 320 * 1024 });
      pendingPhotos.push({ dataUrl: out.dataUrl, w: out.w, h: out.h });
      renderPendingPhotos();
    } catch (err) { console.warn('照片处理失败：', err); toast('有照片读取失败，换一张试试'); }
  }
}
function removePendingPhoto(i) { pendingPhotos.splice(i, 1); renderPendingPhotos(); }
function clearPhoto() { pendingPhotos = []; renderPendingPhotos(); }
async function addTimeline() {
  if (uploading) return;
  const text = $('tlText').value.trim();
  if (!text && !pendingPhotos.length) { toast('写点什么或加张照片吧～'); return; }
  const id = uid();
  const paths = [];
  // 点击反馈先行：先把面板收起来，上传在后台跑。
  // 串行上传 3 张要 3~9 秒，让界面干等着会像卡死。
  const draftTag = tlTag;
  const draftDate = $('tlDate').value;
  const photoCount = pendingPhotos.length;
  if (photoCount) {
    tlComposeClose(); // 先关面板（内部会存草稿，失败时重新打开能恢复文字）
    uploading = true; $('tlAdd').disabled = true;
    showUpload(`正在上传 1/${photoCount}…`);
    try {
      const slots = pendingPhotos.map((ph, i) => ({ ph, i, path: `photos/${id}${i === 0 ? '' : '-' + i}.jpg` }));
      const slotPaths = new Array(slots.length).fill('');
      const res = await uploadManyWithProgress(slots, async (s) => {
        await ghPutBinary(s.path, s.ph.dataUrl);
        cachePhotoFromUpload(s.path, s.ph.dataUrl);
        // 顺手存缩略图：对方列表只拉 _s.jpg，不再为一条笔记拖几十上百 KB 原图
        try {
          const th = await thumbDataUrl(s.ph.dataUrl, 720, 0.72);
          if (th) { const tp = remoteThumbPath(s.path); await ghPutBinary(tp, th); cachePhotoFromUpload(tp, th, true); }
        } catch (e) { console.warn('缩略图上传失败，跳过：', e); }
        slotPaths[s.i] = s.path;   // 按下标落位，并发完成顺序不影响结果
      }, '正在上传');
      // 有失败就不半途发布：让用户重试，避免照片被默丢失
      if (res && res.fail) {
        // 已成功的几张先回收，避免占着仓库空间成为孤儿文件
        slotPaths.forEach(p => { if (p && Array.isArray(S.trash) && !S.trash.some(t => t.path === p)) S.trash.push({ id: uid(), path: p, at: Date.now(), updatedAt: Date.now() }); });
        if (S.trash.length) commit('trash');
        toast(`有 ${res.fail} 张照片上传失败，请重试 ❌`);
        tlComposeOpen(); // 重新打开面板：文字从草稿恢复，待传照片仍在内存
        return;
      }
      // 按上传前的选择顺序收集（理论上不会有空位了，保留兼容）
      slotPaths.forEach(v => { if (v) paths.push(v); });
    } catch (e) {
      hideUpload();
      toast('照片上传失败，请检查网络 ❌');
      tlComposeOpen();
      return;
    } finally {
      uploading = false; $('tlAdd').disabled = false; hideUpload();
    }
    if (uploadCancelled) {
      paths.forEach(p => { if (Array.isArray(S.trash) && !S.trash.some(t => t.path === p)) S.trash.push({ id: uid(), path: p, at: Date.now(), updatedAt: Date.now() }); });
      commit('trash');
      toast('已取消发布');
      return;
    }
  } else {
    tlComposeClose();
  }
  const first = pendingPhotos[0] || {};
  tlNewId = id;
  const place = ($('tlPlace').value || '').trim().slice(0, 50);
  if (place) rememberPlace(place); // 进常用地点记忆，下次点 📍 直接选
  const rec = { id, author: myName(), text: text || `📷 分享了 ${paths.length} 张照片`, tag: draftTag, photo: paths[0] || '', photos: paths, date: draftDate, time: hmOf(Date.now()), pw: first.w || 0, ph: first.h || 0 };
  if (place) rec.place = place; // 空地点不写字段，保持旧数据结构干净
  addListItem('timeline', rec);
  $('tlText').value = ''; $('tlPlace').value = ''; tlTag = '日常'; renderTlTagPicker(); clearPhoto(); clearTlDraft(); buzz(20); toast('已记录 ❤');
  heartFly(); // 一颗 ❤ 飞行动画：从发布面板飞向时间线顶部
  // 日期回到今天：否则连续写第二条时会沿用上一条的日期（不报错，但记错时间）
  $('tlDate').value = fmtDay(new Date());
  tlDateChipSync(); // 日期回今天 → chip 自动隐藏
}
// 一条记录的照片列表：新数据用 photos 数组，旧数据回落到单张 photo
function itemPhotos(t) { return Array.isArray(t.photos) && t.photos.length ? t.photos.filter(Boolean) : (t.photo ? [t.photo] : []); }
/* ---- 发布成功 ❤ 飞行动画：从发布按钮位置飞向时间线列表顶部 ----
   生成一个固定定位的 ❤ 元素，贝塞尔曲线位移 + 缩小淡出，400ms 后自移除。
   找不到参考元素（面板已关）时静默跳过——动画是锦上添花，永不阻塞主流程。 */
function heartFly() {
  try {
    const from = $('tlAdd') || $('fab');
    const to = $('tlList');
    if (!from || !to || typeof from.getBoundingClientRect !== 'function') return;
    const fr = from.getBoundingClientRect();
    const tr = to.getBoundingClientRect();
    if (!fr.width || !tr.height) return;
    const h = document.createElement('div');
    h.textContent = '❤';
    h.style.cssText = `position:fixed;left:${fr.left + fr.width / 2}px;top:${fr.top + fr.height / 2}px;font-size:22px;z-index:200;pointer-events:none;transform:translate(-50%,-50%);will-change:transform,opacity;`;
    document.body.appendChild(h);
    const dx = (tr.left + tr.width / 2) - (fr.left + fr.width / 2);
    const dy = (tr.top + 30) - (fr.top + fr.height / 2);
    const t0 = performance.now();
    const DUR = 480;
    const step = (t) => {
      const p = Math.min(1, (t - t0) / DUR);
      const ease = 1 - Math.pow(1 - p, 2);
      h.style.transform = `translate(calc(-50% + ${dx * ease}px), calc(-50% + ${dy * ease - 40 * Math.sin(Math.PI * p)}px)) scale(${1 - 0.4 * p})`;
      h.style.opacity = String(1 - 0.6 * p);
      if (p < 1) requestAnimationFrame(step);
      else h.remove();
    };
    requestAnimationFrame(step);
  } catch (e) { /* 动画失败不影响发布 */ }
}
// 时间线照片区：单张保持原比例大图；多张排成网格，最后一张可显示 +N
function tlPhotosHtml(t) {
  const photos = itemPhotos(t);
  if (!photos.length) return '';
  if (photos.length === 1) {
    return `<div class="photo-wrap${t.pw && t.ph ? '' : ' fit-contain'}" style="${t.pw && t.ph ? `aspect-ratio:${t.pw}/${t.ph}` : ''}" onclick="previewPostPhoto('${escJs(t.id)}',0,this)"><img class="photo" src="" data-photo="${esc(photos[0])}" alt="${esc(t.author)}的照片" loading="lazy" decoding="async"></div>`;
  }
  const show = photos.slice(0, 9);
  const more = photos.length - show.length;
  return '<div class="tl-photos' + (show.length >= 3 && show.length !== 4 ? ' n3' : '') + '">' + show.map((p, i) =>
    `<div class="ph${i === show.length - 1 && more > 0 ? ' more' : ''}"${i === show.length - 1 && more > 0 ? ` data-more="${more}"` : ''} onclick="previewPostPhoto('${escJs(t.id)}',${i},this)"><img data-photo="${esc(p)}" alt="照片 ${i + 1}" loading="lazy" decoding="async"></div>`
  ).join('') + '</div>';
}
/* 发布草稿：输入即存，误关或刷新后能恢复 */
let draftTimer = null;
function saveTlDraft() { try { const text = $('tlText').value; if (!text.trim()) { localStorage.removeItem('coupleTlDraft'); return; } localStorage.setItem('coupleTlDraft', JSON.stringify({ text: text, tag: tlTag, date: $('tlDate').value, place: $('tlPlace') ? $('tlPlace').value : '', at: Date.now() })); } catch (e) {} }
function scheduleSaveTlDraft() { clearTimeout(draftTimer); draftTimer = setTimeout(saveTlDraft, 300); }
function loadTlDraft() {
  try {
    const d = JSON.parse(localStorage.getItem('coupleTlDraft') || 'null');
    if (!d || !(d.text || '').trim()) return false;
    $('tlText').value = d.text;
    if (d.date) $('tlDate').value = d.date;
    if (d.tag && allTags().includes(d.tag)) { tlTag = d.tag; renderTlTagPicker(); }
    if (d.place && $('tlPlace')) $('tlPlace').value = d.place;
    return true;
  } catch (e) { return false; }
}
function clearTlDraft() { try { localStorage.removeItem('coupleTlDraft'); } catch (e) {} }
/* 发布面板开关：FAB 唤起；点遮罩/发布完成关闭 */
function tlComposeOpen() {
  if (!$('tlText').value) loadTlDraft();
  // 日期残留守卫：面板日期在上次发布后重置为「当时的今天」，跨天后再次打开面板
  // 仍会显示昨天的日期——用户没注意就发布出去，记录落到昨天，列表顶部找不到
  // （2026-12-01 实测踩坑）。开面板时发现残留日期早于今天就重置为今天；
  // 有意补记旧事的人会在这里手动改日期，不受影响。
  const todayStr = fmtDay(new Date());
  if ($('tlDate').value && $('tlDate').value < todayStr && !$('tlText').value) {
    $('tlDate').value = todayStr;
  }
  tlDateChipSync(); // 日期 chip 跟随（≠今天才显示并高亮）
  // 草稿/预填带了地点就顺手出 chips 行，方便改选别的地方
  if ($('tlPlace') && $('tlPlace').value) renderPlaceChips('tlPlace');
  $('tlComposeMask').classList.add('show');
  $('tlComposePanel').classList.add('show');
  // 等面板滑入完成再聚焦：避开 transition 期间的 --kb 抖动，也避免键盘推起时面板还在动画中
  setTimeout(() => { $('tlText').focus(); ensureVisibleInPanel('tlComposePanel'); }, 280);
  ovPush('compose');
}
/* 面板内输入框聚焦后，若被键盘挡住则把面板内容滚到可见处。
   --kb 抬高已处理大部分场景，这里兜底「面板本身高于可视区」的情况（小屏 + 多行输入）。 */
/* ================= 地点快捷选择 =================
   三层兜底：历史 chips（80% 场景点一下）→ 浏览器定位 + 逆地理（新地点一键）
   → 手动输入（始终保留）。无 API key 依赖：逆地理用 OSM Nominatim，失败静默降级。 */
const PLACE_HIST_KEY = 'couplePlaceHist';
const PLACE_HIST_MAX = 10;
function loadPlaceHist() {
  try { const a = JSON.parse(localStorage.getItem(PLACE_HIST_KEY)); return Array.isArray(a) ? a : []; }
  catch (e) { return []; }
}
// 发布/保存成功后记录地点：去重、最新在前、上限 10 个
function rememberPlace(place) {
  const p = String(place || '').trim();
  if (!p) return;
  const hist = loadPlaceHist().filter(x => x !== p);
  hist.unshift(p);
  try { localStorage.setItem(PLACE_HIST_KEY, JSON.stringify(hist.slice(0, PLACE_HIST_MAX))); } catch (e) { /* 配额满放弃 */ }
}
// chips 交互全程不抢键盘焦点：
// 点 📍/chip 是 button 点击 → 输入框失焦 → 键盘收起 → 修正时要再点输入框唤键盘，打断输入流。
// 约定：弹 chips 后、点 chip 后，一律把焦点还给目标输入框（refocusPlace）。
// iOS Safari 要求焦点恢复必须在用户手势的调用栈里，因此 pickPlaceChip 里同步调用。
function refocusPlace(targetInput) {
  const ipt = $(targetInput);
  if (!ipt) return;
  try { ipt.focus({ preventScroll: true }); } catch (e) { try { ipt.focus(); } catch (e2) {} }
}
// 渲染历史 chips：免打字选地点——80% 的记录发生在 10 个常用地点内，点一下即可；
// 输入时按已打文字实时过滤联想（见 filterPlaceChips）。
function renderPlaceChips(targetInput) {
  const box = $(targetInput === 'tlEditPlace' ? 'tlEditPlaceChips' : 'tlPlaceChips');
  const ipt = $(targetInput);
  if (!box || !ipt) return;
  const hist = loadPlaceHist();
  if (!hist.length) { box.style.display = 'none'; box.innerHTML = ''; return; }
  box.innerHTML = hist.map(p => `<button type="button" class="place-chip" data-place="${esc(p)}" onclick="pickPlaceChip('${escJs(targetInput)}', this)">📍 ${esc(p)}</button>`).join('');
  box.style.display = 'flex';
  // 弹出 chips 不打断输入：焦点还给输入框，键盘保持/恢复
  refocusPlace(targetInput);
}
// 输入联想：按已打文字过滤历史地点（包含匹配，不区分大小写），实时刷新 chips
// 空输入 → 全量历史；无匹配 → 收起；命中 → chips 常驻可点
function filterPlaceChips(targetInput) {
  const box = $(targetInput === 'tlEditPlace' ? 'tlEditPlaceChips' : 'tlPlaceChips');
  const ipt = $(targetInput);
  if (!box || !ipt) return;
  const q = ipt.value.trim().toLowerCase();
  const hist = loadPlaceHist();
  const hits = q ? hist.filter(p => p.toLowerCase().includes(q)) : hist;
  if (!hits.length) { box.style.display = 'none'; box.innerHTML = ''; return; }
  box.innerHTML = hits.map(p => `<button type="button" class="place-chip" data-place="${esc(p)}" onclick="pickPlaceChip('${escJs(targetInput)}', this)">📍 ${esc(p)}</button>`).join('');
  box.style.display = 'flex';
}
// chip 带了 data-place（防「📍 」前缀混入），点击直接取属性值
function pickPlaceChip(targetInput, btn) {
  const place = (typeof btn === 'string' ? btn : (btn && btn.getAttribute ? btn.getAttribute('data-place') : btn) || '').trim();
  const ipt = $(targetInput);
  if (ipt && place) { ipt.value = place; ipt.dispatchEvent(new Event('input', { bubbles: true })); }
  const box = $(targetInput === 'tlEditPlace' ? 'tlEditPlaceChips' : 'tlPlaceChips');
  if (box) box.style.display = 'none';
  // 填入后焦点/键盘立即回来，可直接继续打字修正或跳到正文
  refocusPlace(targetInput);
}
function ensureVisibleInPanel(panelId) {
  const panel = $(panelId);
  if (!panel) return;
  const vv = window.visualViewport;
  if (!vv) return;
  const rect = panel.getBoundingClientRect();
  const overflow = rect.top - vv.offsetTop;      // 面板顶部若已顶出可视区上方
  if (overflow < 0) {
    const sc = panel.querySelector('textarea, input');
    if (sc && sc.scrollIntoView) {
      try { sc.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { /* 忽略 */ }
    }
  }
}
function tlComposeClose(e) {
  if (e && e.target && e.target.id !== 'tlComposeMask') return; // 面板内部点击不关闭
  saveTlDraft();
  $('tlComposeMask').classList.remove('show');
  $('tlComposePanel').classList.remove('show');
  const chipRow = $('tlDateChipRow'); if (chipRow) chipRow.style.display = 'none'; // 收面板时连 chip 一起收
  ovPop('compose');
}
// 日期 chip 同步：今天 → 整行隐藏；≠今天 → 显示「🗓 记录于 MM-DD · 点可改」并橙色高亮
function tlDateChipSync() {
  const row = $('tlDateChipRow'), chip = $('tlDateChip'), v = $('tlDate').value;
  if (!row || !chip) return;
  const todayStr = fmtDay(new Date());
  const off = !!v && v !== todayStr;
  row.style.display = off ? 'flex' : 'none';
  if (off) {
    const md = v.slice(5).replace('-', '/');
    chip.textContent = `🗓 记录于 ${md} · 点可改`;
    chip.classList.toggle('off-today', v < todayStr); // 过去日期橙色警示；未来日期普通高亮
  }
}
// 列表删除：直接删 + 5 秒撤销，替代「二次确认 → 撤销」的双重步骤
function quickDel(key, id) {
  const it = (S[key] || []).find(x => x.id === id && !x.deleted);
  if (!it) return;
  delListItem(key, id);
  showUndo('已删除', () => {
    const cur = (S[key] || []).find(x => x.id === id);
    if (!cur) return;
    touch(cur); cur.deleted = false;
    // 撤销时把这条记录的所有照片从回收队列里撤出，避免宽限期后把还在用的文件删掉
    if (Array.isArray(S.trash)) {
      const keep = new Set(key === 'wall' && cur.photo ? [cur.photo] : itemPhotos(cur));
      if (keep.size) S.trash = S.trash.filter(t => !keep.has(t.path));
    }
    if (key === 'timeline') restoreItemReactions(id);
    // 撤销时若节点已被摘掉，同样只插回一个节点，不重建整表
    if (key === 'timeline' && tlIncrementalInsert(cur)) tlSkipRender = 1;
    commit(key, 'trash');
  }, { doneMsg: '已撤销 ✅' });
}
const delTimeline = (id) => quickDel('timeline', id);
let curWallId = null; // 当前灯箱中预览的照片墙条目（非照片墙照片为 null，不显示删除按钮）
async function openLightbox(items, index, originEl) {
  if (!items || !items.length) return;
  // 先记下缩略图位置：等照片取回再量，那时页面可能已重排
  const fromRect = originEl && originEl.getBoundingClientRect ? originEl.getBoundingClientRect() : null;
  lbList = items.slice();
  lbStaticCaption = '';
  lbIndex = Math.max(0, Math.min(items.length - 1, index || 0));
  const it = lbList[lbIndex];
  let url = it._dataUrl || '';
  if (!url && it.photo) {
    // 先看缩略图缓存（内存 → IndexedDB，通常秒回）：点开大图不再整屏等原图
    const memo = photoCache.get(it.photo + THUMB_SUFFIX);
    if (memo) url = memo;
    else {
      try { const tb = await photoStore.get(it.photo + THUMB_SUFFIX); if (tb) url = rememberPhotoUrl(it.photo + THUMB_SUFFIX, tb); } catch (e) { /* 降级走原图 */ }
    }
    if (!url) { try { url = (await getPhotoCached(it.photo)) || ''; } catch (e) { url = ''; } }
  }
  if (!url) {
    // 失败可重试：toast 里挂一个「重试」按钮，点照片也行
    toast('照片加载失败 ❌', 3200, '重试', () => { setTimeout(() => openLightbox(items, index, originEl), 60); });
    return;
  }
  $('lightboxImg').src = url;
  curWallId = it.wallId || null;
  lbChrome(); resetLbZoom();
  $('lightbox').classList.add('show');
  lbFlipIn(fromRect);
  ovPush('lightbox');
  // 缩略图先顶上，原图在后台替换（不打断 FLIP/手势）
  if (it.photo && !it._dataUrl) {
    getPhotoCached(it.photo).then(fullUrl => {
      if (!fullUrl || lbList[lbIndex] !== it) return;
      const im = $('lightboxImg');
      if (!im || !$('lightbox').classList.contains('show')) return;
      if (im.getAttribute('src') === fullUrl) return;
      im.src = fullUrl;
      im.classList.add('loaded');
    }).catch(() => {});
  }
}
/* 灯箱 FLIP：从被点的缩略图位置放大进场。
   用完即弃的 WAAPI 动画，结束后自动交还 transform，不与 lightbox.js 的 pan/zoom 抢样式 */
function lbFlipIn(fromRect) {
  const im = $('lightboxImg');
  if (!im || !fromRect || !animOK() || typeof im.animate !== 'function') return;
  const run = () => {
    const b = im.getBoundingClientRect();
    if (!b.width || !b.height || !fromRect.width || !fromRect.height) return;
    const sx = fromRect.width / b.width, sy = fromRect.height / b.height;
    const dx = (fromRect.left + fromRect.width / 2) - (b.left + b.width / 2);
    const dy = (fromRect.top + fromRect.height / 2) - (b.top + b.height / 2);
    im.animate([
      { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + sx + ',' + sy + ')', opacity: .5 },
      { transform: 'translate(0,0) scale(1,1)', opacity: 1 }
    ], { duration: 300, easing: 'cubic-bezier(.22,.9,.32,1)' });
  };
  // 解码完才有真实尺寸；已解码的直接下一帧跑
  if (im.complete && im.naturalWidth) requestAnimationFrame(run);
  else if (im.decode) im.decode().then(() => requestAnimationFrame(run)).catch(() => {});
}
function previewWallPhoto(wallId, originEl) {
  const list = [...S.wall].filter(w => !w.deleted).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map(w => ({ photo: w.photo, wallId: w.id }));
  const i = list.findIndex(x => x.wallId === wallId);
  if (i >= 0) openLightbox(list, i, originEl);
}
function previewPostPhoto(id, i, originEl) {
  const it = S.timeline.find(x => x.id === id && !x.deleted);
  if (!it) return;
  openLightbox(itemPhotos(it).map(p => ({ photo: p })), i, originEl);
}
// 兼容旧调用：单张 / 照片墙
function delWallPhoto() {
  if (!curWallId) return;
  const id = curWallId;
  closeLightbox(); // 先关灯箱再弹确认，避免两层遮罩叠着
  quickDel('wall', id);
}
