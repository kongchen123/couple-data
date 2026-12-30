
'use strict';
/* 前端构建标记：由 scripts/bump-sw.js 与 index.html 里的 APP_BUILD 同步改写（勿手改） */
const APP_BUILD = 'v-74895b5d804a';
/* ================= 数据层（与 Vue 版 store/modules/couple.js 同构） ================= */
/* ================= 数据空间（仓库/分支隔离）与 GitHub 配置 =================
   同一份前端壳可指向不同私有仓库/分支。本机所有数据键都按「仓库+分支」分空间存储
   （scopedKey），切换仓库=切换数据空间，旧空间数据原样保留但绝不会被带进新空间。
   旧版无后缀键在首次升级时一次性迁移进当时配置对应的空间（coupleScopeMigrated）。 */
const GH_KEY = 'coupleGithubConfig';
// 新安装不内置任何仓库：首次配置走「设置 → 云端同步」向导（保存前先联网预检）
const DEFAULT_GH = { owner: '', repo: '', token: '', branch: '' };
// 旧版写死的默认仓库：只用于升级迁移时补全「只存过 Token、没存仓库字段」的旧配置
const LEGACY_DEFAULT_GH = { owner: 'kongchen123', repo: 'couple-data-private', branch: '' };
const TAGS = ['日常', '美食', '碎碎念'];
// 列表型数据字段：buildPayload / importData / hasUserData 统一引用，新增字段只改 schema.js（tags 因需 normalize 单独处理）
const LIST_FIELDS = SCHEMA.LIST_FIELDS;
function readGhCfg() {
  let saved = {};
  try { const c = JSON.parse(localStorage.getItem(GH_KEY)); if (c && typeof c === 'object') saved = c; } catch (e) {}
  const c = Object.assign({}, DEFAULT_GH, saved);
  // 升级兜底：旧版的 Token 默认指向旧内置仓库，仅在缺仓库字段时补全
  if (c.token && (!c.owner || !c.repo)) { c.owner = c.owner || LEGACY_DEFAULT_GH.owner; c.repo = c.repo || LEGACY_DEFAULT_GH.repo; }
  return c;
}
const ghCfg = () => readGhCfg();
// 云端同步是否已具备完整配置（仓库 + Token）；缺任一项都不发起网络请求
const cloudReady = () => { const c = ghCfg(); return !!(c.owner && c.repo && c.token); };
// 数据空间标识：owner__repo__branch(空分支=default)；未配置仓库时为 local。只含存储安全字符。
const scopeSlugOf = (c) => {
  if (!c || !c.owner || !c.repo) return 'local';
  const br = String(c.branch || '').replace(/[^A-Za-z0-9._-]+/g, '_') || 'default';
  return c.owner + '__' + c.repo + '__' + br;
};
const scopeLabelOf = (c) => (!c || !c.owner || !c.repo)
  ? '未绑定仓库（仅本机）'
  : c.owner + '/' + c.repo + (c.branch ? ' @ ' + c.branch : '（默认分支）');
const SCOPE_SLUG = scopeSlugOf(ghCfg());
const scopeKeyFor = (base, c) => base + '::' + scopeSlugOf(c);
const scopedKey = (base) => base + '::' + SCOPE_SLUG;
// 升级迁移：把旧版无后缀数据键搬到当前配置对应的空间（一次性；搬完删旧键，避免以后被别的空间误读）
(function migrateLegacyScopes() {
  try {
    if (localStorage.getItem('coupleScopeMigrated') === '1') return;
    // 旧版「只保存过 Token」的配置补写 owner/repo，使它之后归属到旧内置仓库空间，而不是 local
    try {
      const raw = localStorage.getItem(GH_KEY);
      if (raw) {
        const c = JSON.parse(raw);
        if (c && typeof c === 'object' && c.token && (!c.owner || !c.repo)) {
          c.owner = c.owner || LEGACY_DEFAULT_GH.owner; c.repo = c.repo || LEGACY_DEFAULT_GH.repo;
          localStorage.setItem(GH_KEY, JSON.stringify(c));
        }
      }
    } catch (e) {}
    ['coupleStationData','coupleStationMeta','coupleRemoteSha','coupleStationCache','coupleTheirSeen','coupleNotifySnap','coupleTlDraft','couplePeriodRecorder'].forEach((b) => {
      const old = localStorage.getItem(b);
      if (old == null) return;
      const nk = scopedKey(b);
      if (localStorage.getItem(nk) == null) localStorage.setItem(nk, old);
      localStorage.removeItem(b);
    });
    localStorage.setItem('coupleScopeMigrated', '1');
  } catch (e) { console.warn('数据空间迁移失败：', e); }
})();
// 常用数据键（全部按空间隔离；常量在启动时按当前配置求值，切换空间需重载页面）
const KEY = scopedKey('coupleStationData');
const MIRROR_KEY = scopedKey('coupleStationCache');
const META_KEY = scopedKey('coupleStationMeta');
const SHA_KEY = scopedKey('coupleRemoteSha');
const TL_DRAFT_KEY = scopedKey('coupleTlDraft');
const THEIR_SEEN_KEY = scopedKey('coupleTheirSeen');
const NOTIFY_SNAP = scopedKey('coupleNotifySnap');
const SNAPSHOT_KEY = scopedKey('coupleSnapshots');
// 已用过的数据空间注册表（slug → owner/repo/branch），用于设置页展示/识别旧空间
const SPACES_KEY = 'coupleDataSpaces';
function readSpacesRegistry() {
  try { const m = JSON.parse(localStorage.getItem(SPACES_KEY) || '{}'); return (m && typeof m === 'object') ? m : {}; } catch (e) { return {}; }
}
function rememberSpace(c) {
  if (!c || !c.owner || !c.repo) return;
  try {
    const m = readSpacesRegistry();
    m[scopeSlugOf(c)] = { owner: c.owner, repo: c.repo, branch: c.branch || '', at: Date.now() };
    localStorage.setItem(SPACES_KEY, JSON.stringify(m));
  } catch (e) {}
}
rememberSpace(ghCfg());
// 数据空间摘要（只读本机缓存，不发网络）：用于切空间/清空前的确认弹层
function scopeSummaryOf(c) {
  const slug = scopeSlugOf(c);
  const empty = { slug, label: scopeLabelOf(c), hasCache: false, total: 0 };
  try {
    const raw = localStorage.getItem('coupleStationData::' + slug);
    if (!raw) return empty;
    const d = JSON.parse(raw);
    if (!d || typeof d !== 'object') return empty;
    let total = 0;
    [...LIST_FIELDS, 'tags'].forEach((k) => {
      if (k === 'tags') { if (Array.isArray(d.tags)) total += d.tags.filter(x => x && !x.deleted).length; }
      else if (Array.isArray(d[k])) total += d[k].filter(x => x && !x.deleted).length;
    });
    return { slug, label: empty.label, hasCache: true, total };
  } catch (e) { return empty; }
}
// 把当前空间的数据复制到目标空间（用户确认「带上当前数据」时用；旧空间不动）
function copyScopeTo(targetCfg) {
  const from = SCOPE_SLUG, to = scopeSlugOf(targetCfg);
  if (from === to) return false;
  let src;
  try { src = localStorage.getItem(KEY); } catch (e) { return false; }
  if (!src) return false;
  const tk = (b) => b + '::' + to;
  try {
    localStorage.setItem(tk('coupleStationData'), src);
    // 首次上传前会先 ghGet：云端已有数据先合并再上传；云端为空则直接创建
    localStorage.setItem(tk('coupleStationMeta'), JSON.stringify({ pendingPush: true, lastPullAt: 0, pullState: 'idle' }));
    ['coupleRemoteSha','coupleStationCache','coupleTheirSeen','coupleNotifySnap','coupleTlDraft','couplePeriodRecorder'].forEach((b) => {
      try { localStorage.removeItem(tk(b)); } catch (e) {}
    });
    return true;
  } catch (e) { console.warn('复制到新数据空间失败：', e); return false; }
}
// 清空当前空间的本机数据键（保留快照/空间注册表/GitHub 配置；云端数据不动）
function clearScopeLocalKeys() {
  ['coupleStationData','coupleStationMeta','coupleRemoteSha','coupleStationCache','coupleTheirSeen','coupleNotifySnap','coupleTlDraft','couplePeriodRecorder','couplePeriodShowAlways','coupleTlSearchHist'].forEach((b) => {
    try { localStorage.removeItem(scopedKey(b)); } catch (e) {}
  });
  // 启动时 hydrateFromMirror 会把无思私有存储里的旧镜像写回来——用一次性标记跳过，并尽量删除镜像
  try { localStorage.setItem(scopedKey('coupleMirrorSkip'), String(Date.now())); } catch (e) {}
  try { if (hasWusiStorage() && typeof window.wusiStorage.removeItem === 'function') window.wusiStorage.removeItem(MIRROR_KEY); } catch (e) {}
}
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
    // 「清空本机数据重拉」会留下一次性 skip 标记：此时不能把旧镜像又恢复回来
    const skipKey = scopedKey('coupleMirrorSkip');
    let skipMirror = false;
    try { skipMirror = !!localStorage.getItem(skipKey); if (skipMirror) localStorage.removeItem(skipKey); } catch (e) {}
    if (!skipMirror) {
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
/* 「今天」= 选中今天并收起面板（与 dpPick 一致）；原来只把视图跳回本月，在当前月里点它毫无反馈 */
function dpGoToday() {
  const key = fmtDay(new Date());
  if (dpTarget) { dpTarget.value = key; dpTarget.dispatchEvent(new Event('change', { bubbles: true })); }
  closeDatePicker();
}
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
  dp: { panel: 'dpPanel' },
  wishPeriod: { panel: 'wpPanel' },
  examDetail: { panel: 'examPanel' },
  ntToc: { panel: 'ntTocPanel' },
  lightbox: { panel: 'lightbox' },
  spaceSwitch: { panel: 'swPanel' },
  cloudSheet: { panel: 'cloudPanel', focus: '#repoInput' },
  pairCode: { panel: 'pairPanel' },
  importPair: { panel: 'importPanel', focus: '#pairImportInput' }
};
const OV_CLOSE = {
  confirm: () => cfCancel(),
  sheet: () => closeActionSheet(),
  compose: () => tlComposeClose(),
  dp: () => closeDatePicker(),
  wishPeriod: () => closeWishPeriod(),
  examDetail: () => { if (typeof examPanelClose === 'function') examPanelClose(); },
  ntToc: () => { if (typeof ntTocClose === 'function') ntTocClose(); },
  lightbox: () => closeLightbox(),
  spaceSwitch: () => { if (typeof cancelSpaceSwitch === 'function') cancelSpaceSwitch(); },
  cloudSheet: () => { if (typeof closeCloudSheet === 'function') closeCloudSheet(); },
  pairCode: () => { if (typeof closePairSheet === 'function') closePairSheet(); },
  importPair: () => { if (typeof closeImportPair === 'function') closeImportPair(); }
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
// Token 未配置/仓库未填写时统一提示并拦截云端同步操作（设置页「云端同步」向导里完成）
const needToken = () => {
  if (cloudReady()) return false;
  const c = ghCfg();
  toast((!c.owner || !c.repo) ? '还没填写数据仓库：请到「设置 → 云端同步」完成配置 🔑' : '还没填写 Token：请到「设置 → 云端同步」完成配置 🔑');
  return true;
};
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
  // 有待转文字的语音时在 commit message 里带上 asr=1：私有仓的转写 workflow 只据此触发，
  // 其它提交不跑转写（省 Actions 分钟）；语音保存后首次推送即自动排队
  const hasAsrPending = isDataFile && (S.voices || []).some(v => v && !v.deleted && v.asr === 'pending' && !String(v.text || '').trim());
  let useSha = sha;
  let lastErr = null;
  for (let attempt = 0; attempt <= GHPUT_RETRY; attempt++) {
    // digest 为空 = 本次没有「值得惊动对方」的变更（首建基线、只改了本地设置、
    // 或者内容其实来自刚才的拉取）。带上 quiet=1，workflow 据此跳过通知，
    // 否则 Actions 会用默认文案「点开看看有什么新内容」发一条没头没脑的推送。
    const msg = `sync from=${deviceTag} me=${S.me} at=${new Date().toISOString()}`
      + (hasAsrPending ? ' asr=1' : '')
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
