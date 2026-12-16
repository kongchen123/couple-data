
/* ================= 设置 ================= */
/* ---- 「我们是谁」：设置页可修正名字 / 纪念日 / 农历生日 / 本机身份 ---- */
/* ---- GitHub Token 卡片：用户自行输入，仅存本机 localStorage，不再硬编码进代码 ---- */
// 脱敏指纹：开头14 + 结尾4 + 总长度，用于核对粘贴是否完整、新旧是否弄混
const tokenFp = (t) => t ? `${t.slice(0, 14)}…${t.slice(-4)}（${t.length} 字符）` : '';
// 本次会话内是否已联网验证通过（刷新即重置）——避免「存了 token」被误显示成「token 有效」
let tokenVerified = false;
function renderGhTokenState() {
  const badge = $('ghTokenBadge'); if (!badge) return;
  const t = ghCfg().token;
  if (!t) { badge.className = 'cache-badge warn'; badge.textContent = 'Token 未配置，云端同步不可用'; }
  else if (tokenVerified) { badge.className = 'cache-badge ok'; badge.textContent = '✅ Token 已联网验证通过'; }
  else { badge.className = 'cache-badge'; badge.textContent = 'Token 已保存，尚未验证（点「保存并验证」）'; }
  const fp = $('ghTokenFp'); if (fp) fp.textContent = t ? '本机已存：' + tokenFp(t) : '';
}
// 校验并保存：去掉所有空白（手机粘贴常带换行/空格）→ 校验前缀 → 写入 localStorage → 立即联网验证
function saveGhToken() {
  const v = ($('ghTokenIpt').value || '').replace(/\s+/g, '');
  if (!v) { toast('请先粘贴 Token'); return; }
  if (!/^(github_pat_|ghp_)/.test(v)) { toast('格式不对：Token 应以 github_pat_ 开头'); return; }
  try { localStorage.setItem(GH_KEY, JSON.stringify(Object.assign(ghCfg(), { token: v }))); }
  catch (e) { toast('保存失败：浏览器禁用了本地存储（无痕模式？）'); return; }
  $('ghTokenIpt').value = '';
  tokenVerified = false;
  S.syncError = ''; persist();
  renderGhTokenState(); renderSyncState();
  verifyGhToken();
}
// 联网校验 Token：区分「无效」「权限不足」「网络异常」，把结果直接显示在卡片上
async function verifyGhToken() {
  const badge = $('ghTokenBadge'); if (!badge) return;
  const c = ghCfg();
  // 「测试」按钮容错：输入框里有新内容时先保存再验证，避免拿旧 token 误测出新 token 的 401
  const ipt = $('ghTokenIpt');
  if (ipt && (ipt.value || '').replace(/\s+/g, '')) { saveGhToken(); return; }
  if (!c.token) { toast('请先填写 Token'); return; }
  badge.className = 'cache-badge busy'; badge.textContent = '正在验证 Token…';
  const fpEl = $('ghTokenFp'); if (fpEl) fpEl.textContent = '正在验证：' + tokenFp(c.token);
  try {
    const r = await netFetch(`${GH_API}/repos/${c.owner}/${c.repo}`, { headers: auth(c.token) });
    if (r.ok) { tokenVerified = true; badge.className = 'cache-badge ok'; badge.textContent = '✅ Token 已联网验证通过'; toast('✅ Token 验证通过，云端同步已启用'); }
    else if (r.status === 401) {
      tokenVerified = false;
      badge.className = 'cache-badge warn'; badge.textContent = '❌ Token 无效（401）';
      toast('❌ 此 Token 已被拒绝，请重新粘贴完整 Token');
    }
    else if (r.status === 403) { tokenVerified = false; badge.className = 'cache-badge warn'; badge.textContent = '❌ 权限不足（403）'; toast('❌ 权限不足，请给 Contents 读写权限'); }
    else { tokenVerified = false; badge.className = 'cache-badge warn'; badge.textContent = '❌ 验证失败（HTTP ' + r.status + '）'; toast('❌ 验证失败：HTTP ' + r.status); }
  } catch (e) {
    tokenVerified = false;
    badge.className = 'cache-badge warn'; badge.textContent = '❌ 网络异常';
    toast('❌ 网络异常：' + e.message);
  }
  // 只刷新指纹行，不整体重渲染——避免把上面设置的验证结果徽章覆盖回「已配置」状态
  const fpEl2 = $('ghTokenFp'); if (fpEl2) fpEl2.textContent = '本机已存：' + tokenFp(c.token);
}
/* ---- 数据仓库配置：owner / repo / branch 可改，Token 单独保存 ---- */
function renderRepoCfg() {
  const c = ghCfg();
  const set = (id, v) => { const el = $(id); if (el && document.activeElement !== el) el.value = v == null ? '' : v; };
  set('repoOwner', c.owner); set('repoName', c.repo); set('repoBranch', c.branch || '');
  const st = $('repoCfgState');
  // 只描述「当前指向哪个仓库」，错误信息统一由 syncState 承担，避免同一问题两处出现
  if (st) st.textContent = '当前：' + c.owner + '/' + c.repo + (c.branch ? ' @ ' + c.branch : '（默认分支）');
}
function repoFields() {
  return { owner: ($('repoOwner').value || '').trim(), repo: ($('repoName').value || '').trim(), branch: ($('repoBranch').value || '').trim() };
}
function saveRepoCfg() {
  const f = repoFields();
  if (!f.owner || !f.repo) { toast('用户名和仓库名都要填'); return; }
  if (!/^[A-Za-z0-9_.-]+$/.test(f.owner) || !/^[A-Za-z0-9_.-]+$/.test(f.repo) || (f.branch && !/^[A-Za-z0-9_./-]+$/.test(f.branch))) { toast('只能包含字母、数字、. _ - /'); return; }
  const old = ghCfg();
  const changed = old.owner !== f.owner || old.repo !== f.repo || (old.branch || '') !== f.branch;
  try { localStorage.setItem(GH_KEY, JSON.stringify(Object.assign({}, old, f))); }
  catch (e) { toast('保存失败：浏览器禁用了本地存储'); return; }
  if (changed) {
    try { localStorage.removeItem(SHA_KEY); } catch (e) {}
    meta.pendingPush = false; S.syncError = ''; persist(); saveMeta();
    toast('已切换仓库，请点「拉取最新到本地」');
  } else { toast('仓库配置已保存'); }
  renderRepoCfg(); renderSyncState();
}
function resetRepoCfg() {
  const c = ghCfg();
  const changed = c.owner !== DEFAULT_GH.owner || c.repo !== DEFAULT_GH.repo || (c.branch || '') !== (DEFAULT_GH.branch || '');
  try { localStorage.setItem(GH_KEY, JSON.stringify(Object.assign({}, c, { owner: DEFAULT_GH.owner, repo: DEFAULT_GH.repo, branch: DEFAULT_GH.branch }))); } catch (e) { toast('保存失败'); return; }
  if (changed) { try { localStorage.removeItem(SHA_KEY); } catch (e) {} meta.pendingPush = false; saveMeta(); }
  renderRepoCfg(); renderSyncState();
  toast('已恢复默认仓库');
}
async function verifyRepoCfg() {
  const f = repoFields();
  const st = $('repoCfgState');
  if (!f.owner || !f.repo) { toast('先填用户名和仓库名'); return; }
  const c = ghCfg();
  if (!c.token) { if (st) st.textContent = '先到下方填写 Token 才能测试访问'; toast('先填写 Token'); return; }
  if (st) st.textContent = '正在检查仓库访问…';
  try {
    const r = await netFetch(`${GH_API}/repos/${f.owner}/${f.repo}`, { headers: auth(c.token) });
    if (r.ok) { const d = await r.json(); if (st) st.textContent = '✅ 可访问：' + d.full_name + (d.private ? '（私有）' : '（公开）'); toast('仓库可访问 ✅'); }
    else if (st) { st.textContent = '❌ 无法访问（HTTP ' + r.status + '），检查仓库名与 Token 权限'; toast('无法访问该仓库'); }
  } catch (e) { if (st) st.textContent = '❌ 网络异常：' + e.message; toast('测试失败'); }
}
function askClearGhToken() {
  askConfirm('确定清除本机保存的 Token 吗？清除后云端同步将不可用，需重新填写', () => {
    try { localStorage.removeItem(GH_KEY); } catch (e) {}
    tokenVerified = false;
    renderGhTokenState(); renderSyncState();
    toast('Token 已清除');
  });
}
function renderSettings() {
  renderWho(); renderSyncSummary(); renderSyncState(); renderDayList(); renderPhotoCacheRow(); renderGhTokenState(); renderRepoCfg(); renderNotifyState(); renderMotionRow();
}
// 设置页顶部同步状态条：一眼看到「同步好没好」，不必滑到数据卡
function renderSyncSummary() {
  const box = $('syncSummary'); const txt = $('ssText'); const dot = $('ssDot');
  if (!box || !txt) return;
  let cls = 'ok', text = '本机数据就绪';
  if (!ghCfg().token) { cls = 'off'; text = '未配置 Token · 云端同步不可用'; }
  else if (S.syncError) { cls = 'err'; text = '同步异常 · ' + S.syncError; }
  else if (meta.pullState === 'error') { cls = 'err'; text = '离线 · 正在使用本地数据'; }
  else if (meta.pendingPush) { cls = 'warn'; text = '有本机改动待上传'; }
  else if (meta.pullState === 'pulling') { cls = 'busy'; text = '正在拉取云端…'; }
  else if (S.lastSyncAt) { cls = 'ok'; text = '已同步 · ' + (typeof fmtTimeShort === 'function' ? fmtTimeShort(S.lastSyncAt) : new Date(S.lastSyncAt).toLocaleString()); }
  else { cls = 'ok'; text = '等待首次同步'; }
  box.className = 'sync-summary ' + cls;
  if (dot) dot.className = 'ss-dot ' + cls;
  txt.textContent = text;
}

/* ================= Web Push 通知 =================
   分工：
     - iOS(TT)：Web Push（主）+ Bark（备），两条都开
     - Android：ntfy
   订阅信息统一存私有仓库的 push-subs.json，由 Actions 读取后逐个发送。
   注意：该文件不在 workflow 的 paths 过滤里，写它不会误触发通知。 */

// VAPID 公钥（可公开；私钥只存在 GitHub Secrets：VAPID_PRIVATE_KEY）
const VAPID_PUBLIC_KEY = 'BHc-EjNxRisonTjbylv7eiSIPh6I5wCMzEMh08J2WdYuQ54__79BoFxOUzArfFgHCKFK_29NU9jZGAQn77IWypw';
const SUBS_PATH = 'push-subs.json';

// base64url → Uint8Array（applicationServerKey 需要二进制）
function urlB64ToUint8Array(base64String) {
  const pad = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

// iOS 判断：必须在「添加到主屏幕」后的 standalone 模式下才有 Push API
const isStandalone = () =>
  window.navigator.standalone === true ||
  (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);

const pushSupported = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// PushSubscription 上没有 .keys 属性（那是 toJSON() 里的结构）。
// 必须用 getKey()/toJSON() 显式取，否则采到空串，发送端加密会直接失败。
function subKeyB64u(sub, name) {
  try {
    if (typeof sub.getKey === 'function') {
      const buf = sub.getKey(name);
      if (buf) {
        let s = '';
        const bytes = new Uint8Array(buf);
        for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
        return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      }
    }
  } catch (e) {}
  return '';
}

function readSubKeys(sub) {
  let p256dh = '';
  let auth = '';
  try {
    if (typeof sub.toJSON === 'function') {
      const j = sub.toJSON();
      if (j && j.keys) { p256dh = j.keys.p256dh || ''; auth = j.keys.auth || ''; }
    }
  } catch (e) {}
  if (!p256dh) p256dh = subKeyB64u(sub, 'p256dh');
  if (!auth) auth = subKeyB64u(sub, 'auth');
  return { p256dh, auth };
}

// 读取云端已有订阅，按 endpoint 去重后 upsert 本机这一条
async function upsertSubscription(sub) {
  let list = [];
  let sha = null;
  try {
    const r = await ghGet(SUBS_PATH);
    sha = r.sha;
    if (r.data && Array.isArray(r.data.subs)) list = r.data.subs;
  } catch (e) {
    console.warn('读取 push-subs.json 失败（首次可忽略）', e);
  }
  const k = readSubKeys(sub);
  if (!k.p256dh || !k.auth) {
    // 拿不到密钥就没法加密推送，直接报错而不是静默存空值
    throw new Error('无法读取订阅密钥（p256dh/auth 为空），请关闭通知后重新开启');
  }
  const item = {
    endpoint: sub.endpoint,
    keys: { p256dh: k.p256dh, auth: k.auth },
    who: S.me,
    device: isAndroid() ? 'android' : 'ios',
    ua: navigator.userAgent.slice(0, 120),
    updatedAt: Date.now(),
  };
  const idx = list.findIndex((x) => x && x.endpoint === sub.endpoint);
  if (idx >= 0) list[idx] = item; else list.push(item);
  // 只保留最近 10 条，防止无效订阅无限堆积
  if (list.length > 10) list = list.slice(-10);
  const newSha = await ghPut(SUBS_PATH, { subs: list }, sha);
  return newSha;
}

async function enablePush() {
  if (!pushSupported()) {
    toast('这台设备的浏览器不支持通知（iPhone 需先「添加到主屏幕」）');
    renderNotifyState();
    return;
  }
  if (!isStandalone() && !isAndroid()) {
    toast('iPhone 请先点「分享 → 添加到主屏幕」，再从主屏幕图标打开本页');
    renderNotifyState();
    return;
  }
  if (needToken()) return;

  // 权限必须由用户手势触发，这里同步调用
  let perm;
  try {
    perm = await Notification.requestPermission();
  } catch (e) {
    toast('请求通知权限失败：' + e.message);
    return;
  }
  if (perm !== 'granted') {
    toast(perm === 'denied' ? '通知权限被拒绝，请到系统设置里允许' : '未授予通知权限');
    renderNotifyState();
    return;
  }

  const badge = $('notifyBadge');
  if (badge) { badge.className = 'cache-badge busy'; badge.textContent = '正在订阅…'; }

  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlB64ToUint8Array(VAPID_PUBLIC_KEY),
      });
    }
    await upsertSubscription(sub);
    toast('✅ 已开启通知，TA 更新时会提醒你');
  } catch (e) {
    toast('订阅失败：' + e.message);
    console.warn('push subscribe 失败', e);
  }
  renderNotifyState();
}

// 自愈：本机已有订阅，但云端那条记录缺 p256dh/auth（旧版本 bug 留下的脏数据），
// 就重新登记一次。页面每次打开自动跑，用户无需手动关闭再开启。
async function healSubscription() {
  if (!pushSupported()) return;
  if (!ghCfg().token) return;
  if (!isStandalone()) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return;
    let list = [];
    try {
      const r = await ghGet(SUBS_PATH);
      if (r.data && Array.isArray(r.data.subs)) list = r.data.subs;
    } catch (e) { return; }
    const cur = list.find((x) => x && x.endpoint === sub.endpoint);
    if (cur && cur.keys && cur.keys.p256dh && cur.keys.auth) return; // 正常，无需处理
    await upsertSubscription(sub);
    console.log('[notify] 已补全云端订阅密钥', cur ? '(修复旧记录)' : '(新增记录)');
    toast('通知已就绪 ✅');
  } catch (e) {
    console.warn('[notify] 订阅自愈失败', e);
  }
}

async function disablePush() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) { toast('本机未订阅'); renderNotifyState(); return; }
    const endpoint = sub.endpoint;
    await sub.unsubscribe();
    // 从云端列表里移除这一条
    if (ghCfg().token) {
      try {
        const r = await ghGet(SUBS_PATH);
        if (r.data && Array.isArray(r.data.subs)) {
          const list = r.data.subs.filter((x) => x && x.endpoint !== endpoint);
          await ghPut(SUBS_PATH, { subs: list }, r.sha);
        }
      } catch (e) { console.warn('清理云端订阅失败', e); }
    }
    toast('已关闭通知');
  } catch (e) {
    toast('关闭失败：' + e.message);
  }
  renderNotifyState();
}

// 通知诊断：直接调用真实 API，逐步输出结果。
// 用途：判断这台设备（尤其国行安卓）能否真的订阅 Web Push。
async function diagnosePush() {
  const box = $('notifyDiag');
  const lines = [];
  const ok = (k, v) => lines.push('✅ ' + k + '：' + v);
  const no = (k, v) => lines.push('❌ ' + k + '：' + v);
  const info = (k, v) => lines.push('・' + k + '：' + v);

  const show = () => {
    if (!box) return;
    box.style.display = 'block';
    box.textContent = lines.join('\n');
  };

  lines.push('===== 通知诊断 =====');
  info('UA', navigator.userAgent);
  info('独立窗口(standalone)', isStandalone() ? '是' : '否');
  info('判定平台', isAndroid() ? '安卓' : 'iOS');

  if (!('Notification' in window)) { no('Notification API', '不存在'); show(); return; }
  ok('Notification API', '存在');
  info('权限状态', Notification.permission);

  if (!('serviceWorker' in navigator)) { no('ServiceWorker', '不支持'); show(); return; }
  ok('ServiceWorker', '支持');

  if (!('PushManager' in window)) {
    no('PushManager', '不支持（此浏览器无法收 Web Push）');
    show(); return;
  }
  ok('PushManager', '支持');

  lines.push('');
  lines.push('--- 检查 Service Worker ---');
  let reg = null;
  try {
    reg = await navigator.serviceWorker.getRegistration();
    if (reg) ok('SW 已注册', reg.scope);
    else info('SW 未注册', '等待 ready…');
    reg = await navigator.serviceWorker.ready;
    ok('SW 已就绪', reg.scope);
  } catch (e) {
    no('SW 就绪失败', e.name + ': ' + e.message);
    show(); return;
  }

  lines.push('');
  lines.push('--- 检查已有订阅 ---');
  let sub = null;
  try {
    sub = await reg.pushManager.getSubscription();
    if (sub) ok('已有订阅', sub.endpoint.slice(0, 60) + '…');
    else info('暂无订阅', '将尝试新建');
  } catch (e) {
    no('读取订阅失败', e.name + ': ' + e.message);
  }

  if (!sub) {
    lines.push('');
    lines.push('--- 尝试真实订阅（关键步骤）---');
    if (Notification.permission !== 'granted') {
      info('权限未授予', '先点「开启浏览器通知」再诊断');
      show(); return;
    }
    try {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlB64ToUint8Array(VAPID_PUBLIC_KEY),
      });
      ok('订阅成功', '你的设备**可以**接收 Web Push 通知');
    } catch (e) {
      no('订阅失败', e.name + ': ' + e.message);
      lines.push('');
      lines.push('--- 失败含义 ---');
      const m = (e.message || '').toLowerCase();
      if (m.indexOf('push service') >= 0 || m.indexOf('registration failed') >= 0 || m.indexOf('abort') >= 0) {
        lines.push('这通常意味着推送服务（FCM）不可达。');
        lines.push('国行安卓没有 Google 服务时必然如此，这是平台限制。');
        lines.push('解决：改用 ntfy App 接收通知（本页下方有说明）。');
      } else if (m.indexOf('denied') >= 0 || m.indexOf('permission') >= 0) {
        lines.push('权限被拒绝。请到「设置 → 应用 → 浏览器 → 通知」里允许。');
      } else {
        lines.push('请把上面这行错误发给开发者排查。');
      }
      show(); return;
    }
  }

  lines.push('');
  lines.push('--- 订阅详情 ---');
  const ep = sub.endpoint || '';
  info('endpoint', ep.slice(0, 80) + (ep.length > 80 ? '…' : ''));
  if (ep.indexOf('fcm.googleapis.com') >= 0) info('推送服务', 'FCM（Google）');
  else if (ep.indexOf('mozilla.com') >= 0) info('推送服务', 'Mozilla autopush');
  else if (ep.indexOf('windows.com') >= 0) info('推送服务', 'WNS（微软）');
  else if (ep.indexOf('apple.com') >= 0) info('推送服务', 'APNs（苹果）');
  else info('推送服务', '未知');

  const k = readSubKeys(sub);
  if (k && k.p256dh && k.auth) {
    ok('密钥 p256dh', k.p256dh.length + ' 字符');
    ok('密钥 auth', k.auth.length + ' 字符');
  } else {
    no('密钥', '缺失（无法加密，收不到通知）');
  }

  lines.push('');
  lines.push('结论：本机可以接收 Web Push 通知。');
  lines.push('若仍收不到，请检查系统「电池优化 / 自启动」是否限制了浏览器。');
  show();
}

// 渲染通知卡片状态
function renderNotifyState() {
  const badge = $('notifyBadge');
  const whoEl = $('notifyWho');
  const chEl = $('notifyChannel');
  const btn = $('notifyBtn');
  const tips = $('notifyTips');

  if (whoEl) whoEl.textContent = myName() + (isAndroid() ? '（安卓）' : '（iOS）');

  const android = isAndroid();
  if (chEl) chEl.textContent = android
    ? '浏览器通知（Web Push）· 点通知直接进 App'
    : '浏览器通知（Web Push）+ Bark 备份';

  if (!badge) return;

  if (btn) btn.style.display = '';

  if (!pushSupported()) {
    badge.className = 'cache-badge warn';
    badge.textContent = '此环境不支持浏览器通知';
    if (tips) tips.textContent = android
      ? '当前浏览器不支持通知。请用 Chrome 打开本站，或安装 ntfy App 订阅提醒作为替代。'
      : 'iPhone 需先「分享 → 添加到主屏幕」，再从主屏幕图标打开本页，才能开启通知。';
    return;
  }
  // 安卓也必须从桌面图标打开，点通知才会进 App 而不是浏览器
  if (!isStandalone()) {
    badge.className = 'cache-badge warn';
    badge.textContent = '请先添加到主屏幕';
    if (tips) tips.textContent = android
      ? '请把本站「添加到主屏幕」，之后从桌面图标打开再开启通知。这样点通知会直接进 App，不会跳浏览器。'
      : 'iPhone 上请点 Safari 的「分享 → 添加到主屏幕」，之后从桌面图标打开本页再开启通知。';
    return;
  }
  const perm = Notification.permission;
  if (perm === 'granted') {
    badge.className = 'cache-badge ok';
    badge.textContent = '✅ 通知已开启';
    if (tips) tips.textContent = android
      ? 'TA 更新内容时，这台设备会收到系统通知；点通知会直接打开桌面上的小站 App。'
      : 'TA 更新内容时，这台设备会收到系统通知；点通知可直接打开小站。';
  } else if (perm === 'denied') {
    badge.className = 'cache-badge warn';
    badge.textContent = '通知权限被拒绝';
    if (tips) tips.textContent = android
      ? '请到「设置 → 应用 → 情侣小站 → 通知」里允许，再回来点开启。'
      : '请到 iPhone「设置 → 通知 → 情侣小站」里手动允许，再回来点开启。';
  } else {
    badge.className = 'cache-badge';
    badge.textContent = '尚未开启';
  }
}
/* ---- 「我们是谁」编辑：名字 / 在一起的日子 / 农历生日 / 本机身份 ---- */
// 输入框回填时避开正在输入的控件，避免后台同步刷新打断编辑
function renderWho() {
  const set = (id, v) => { const el = $(id); if (el && document.activeElement !== el) el.value = v == null ? '' : v; };
  set('whoName1', S.name1); set('whoName2', S.name2); set('whoAnn', S.anniversary);
  // 生日输入框预填「下一次农历生日」的公历日期，保存时再换算回农历（往返一致）
  const bdRef = (bd) => { const nx = bd && nextLunarBirthday(bd); return nx ? fmtDay(nx) : ''; };
  set('whoBd1', bdRef(S.birthday1)); set('whoBd2', bdRef(S.birthday2));
  updateBdCur('whoBd1'); updateBdCur('whoBd2');
  $('whoMePicker').innerHTML = [1, 2].map(n => {
    const nm = (n === 1 ? S.name1 : S.name2) || (n === 1 ? '名字 1' : '名字 2');
    return `<button class="chip ${S.me === n ? 'on' : ''}" onclick="pickWhoMe(${n})">${esc(nm)}</button>`;
  }).join('');
}
function updateBdCur(id) {
  const el = $(id + 'Cur'); if (!el) return;
  const v = $(id).value;
  if (!v) { el.textContent = '未设置（清空后保存即删除）'; return; }
  const l = solarToLunar(parseDay(v));
  el.textContent = l ? '保存为：' + birthdayLabel(l) : '';
}
function pickWhoMe(n) { if (S.me === n) return; S.me = n; commit(); toast('本机身份：' + myName()); }
function saveWho() {
  S.name1 = $('whoName1').value.trim();
  S.name2 = $('whoName2').value.trim();
  S.anniversary = $('whoAnn').value || '';
  const cvt = (id) => { const v = $(id).value; if (!v) return null; const l = solarToLunar(parseDay(v)); return l ? { m: l.month, d: l.day, leap: l.isLeap } : null; };
  S.birthday1 = cvt('whoBd1');
  S.birthday2 = cvt('whoBd2');
  commit(); // 全量重渲染：首页倒计时 / 时间线作者标色都依赖这些字段
  toast('已保存 💑');
}
// 设置页「照片缓存」行：张数 / 占用（IndexedDB 不可用时显示不可用）
async function renderPhotoCacheRow() {
  const el = $('photoCacheInfo'); if (!el) return;
  const st = await photoCacheStats();
  el.textContent = st
    ? `${st.count} 张原图 · ${st.thumbCount} 张缩略图 · ${((st.bytes + st.thumbBytes) / 1024 / 1024).toFixed(1)} MB`
    : '不可用（仅内存缓存）';
  const od = $('orphanInfo');
  if (od) {
    const n = orphanPending();
    od.textContent = n ? `${n} 张（删除后满 3 天自动清理）` : '无';
  }
}
function renderSyncState() {
  const el = $('syncState'); if (!el) return;
  // 未配置 Token 时优先提示缺凭证，避免把「没配 Token」误报成「网络离线」
  if (!ghCfg().token) { el.textContent = '未配置 Token，云端同步不可用'; renderSyncBar(); renderSetupHint(); return; }
  if (S.syncError) {
    // 完整错误只在这里展示（header 只放一句概括），并带上「怎么修」的建议
    const hint = S.syncError.indexOf('Token') >= 0 ? '——请在上方 Token 栏重新保存一次'
      : (S.syncError.indexOf('权限') >= 0 ? '——请确认 Token 对该仓库有 Contents 读写权限'
      : '——点上方「上传本机数据」可手动重试');
    el.textContent = '同步异常：' + S.syncError + hint;
    el.classList.add('err');
    renderSyncBar(); renderSetupHint(); return;
  }
  el.classList.remove('err');
  const parts = [];
  if (S.lastSyncAt) parts.push('上次上传：' + new Date(S.lastSyncAt).toLocaleString());
  if (meta.lastPullAt) parts.push('上次拉取：' + new Date(meta.lastPullAt).toLocaleString());
  el.textContent = parts.length ? parts.join(' · ') : 'Token 已配置，等待首次同步';
  renderSyncBar();
  renderSetupHint();
}
// 同步状态条：待上传 / 异常常驻在页头下方；用户点 × 关掉后，同一条提示不再自动弹
let syncBarDismissed = '';
function dismissSyncBar() {
  const t = $('syncBarTxt');
  syncBarDismissed = t ? t.textContent : '';
  const bar = $('syncBar'); if (bar) bar.classList.remove('show');
}
function renderSyncBar() {
  const bar = $('syncBar'); if (!bar) return;
  const txt = $('syncBarTxt'), act = $('syncBarAct');
  let show = false, err = false, msg = '', label = '立即同步';
  if (ghCfg().token) {
    if (meta.pendingPush) { show = true; msg = '有改动待上传'; }
    else if (S.syncError) {
      show = true; err = true;
      // 横幅只给一句话概括 + 动作，完整原因放在「设置 → 数据与备份」里，
      // 避免同一条错误在页头和设置页各显示一遍（更不会撑满整条横幅）
      const auth = S.syncError.indexOf('Token') >= 0;
      msg = auth ? '云端鉴权失败，同步已暂停' : '上次同步失败';
      label = auth ? '去设置' : '重试';
    }
    else if (navigator.onLine === false) { show = true; msg = '当前离线，正在使用本机数据'; label = '知道了'; }
  }
  // 手动关掉的提示：内容没变就不再打扰；内容变了（换了错误 / 新状态）自然重新出现
  if (show && msg) {
    if (syncBarDismissed && syncBarDismissed === msg) show = false;
    else syncBarDismissed = '';
  }
  bar.classList.toggle('show', show);
  bar.classList.toggle('err', err);
  // 横幅在的时候它就是状态说明，顶部进度线让位；同时一级页少补一段安全区，避免双重留白
  document.body.classList.toggle('sync-banner', show);
  if (!show) return;
  txt.textContent = msg;
  act.textContent = label;
  act.onclick = label === '去设置' ? () => go('settings', null, 'l') : (label === '知道了' ? () => dismissSyncBar() : () => syncNow());
}
async function syncNow() {
  if (!ghCfg().token) { toast('先到「设置」填 Token 再同步 🔑'); go('settings', null, 'l'); return; }
  if (syncing || pulling) { toast('正在同步，稍等一下…'); return; }
  if (meta.pendingPush) { const ok = await flushPush(); if (!ok) { renderSyncBar(); return; } }
  const r = await pullLatest({ silent: false });
  renderSyncBar();
  return r;
}
// 首次配置引导：没 Token 时在首页给一个明确入口
function renderSetupHint() {
  const el = $('setupHint'); if (!el) return;
  let dismissed = false;
  try { dismissed = localStorage.getItem('coupleSetupDismissed') === '1'; } catch (e) {}
  el.style.display = (ghCfg().token || dismissed) ? 'none' : 'flex';
}
function dismissSetupHint() { try { localStorage.setItem('coupleSetupDismissed', '1'); } catch (e) {} renderSetupHint(); }

/* ================= 本地缓存状态展示 ================= */
// 时间戳 → 「今天 10:24 / 3月9日 10:24」
// 注意：此函数在启动早期就会被调用，不能依赖 $ / pad 常量（可能尚未初始化）
function fmtTimeShort(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (isNaN(d.getTime())) return '—';
  const p2 = (n) => String(n).padStart(2, '0');
  const hm = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
  const now = new Date();
  return d.toDateString() === now.toDateString() ? `今天 ${hm}` : `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
}
// 统计有效条目（过滤墓碑）
function countValid(key) {
  return (S[key] || []).filter(x => x && !x.deleted).length;
}
// 刷新「本地数据」卡片（元素不存在时直接跳过）
function refreshCacheUI() {
  const saved = document.getElementById('cacheSavedAt');
  if (!saved) return;
  saved.textContent = fmtTimeShort(S.localSavedAt);
  const pulled = document.getElementById('cachePulledAt');
  if (pulled) pulled.textContent = fmtTimeShort(meta.lastPullAt);
  const counts = document.getElementById('cacheCounts');
  if (counts) counts.textContent = `时间线 ${countValid('timeline')} · 心愿 ${countValid('wishes')} · 胶囊 ${countValid('capsules')} · 语音 ${countValid('voices')} · 经期 ${countValid('periods')}`;
  const st = document.getElementById('cacheState');
  if (!st) return;
  let text = '本地数据已就绪';
  let cls = 'ok';
  if (meta.pullState === 'pulling') { text = '正在拉取云端最新的…'; cls = 'busy'; }
  else if (meta.pullState === 'error') { text = '离线，正在使用本地数据'; cls = 'warn'; }
  else if (meta.pendingPush) { text = '有本机改动待上传'; cls = 'warn'; }
  else if (meta.pullState === 'ok') { text = '已同步到最新'; cls = 'ok'; }
  st.textContent = text;
  st.className = 'cache-badge ' + cls;
}
function renderDayList() {
  const list = S.customDays.filter(d => !d.deleted);
  $('dayList').innerHTML = list.length
    ? list.map(d => `<div class="day-item"><span>📅 ${esc(d.name)}</span><span class="d">${esc(d.date)}</span><button class="btn danger" onclick="removeDay('${escJs(d.id)}')">删除</button></div>`).join('')
    : '<div class="empty"><i class="ico">📅</i>还没有自定义纪念日</div>';
}
function addDay() {
  const name = $('dayName').value.trim();
  if (!name) { toast('先写个日子名称吧～'); return; }
  if (!$('dayDate').value) { toast('请选择日期'); return; }
  addListItem('customDays', { id: uid(), name, date: $('dayDate').value });
  $('dayName').value = ''; toast('已添加 📅');
}
const removeDay = (id) => quickDel('customDays', id);
async function pullGh() {
  toast('拉取中…');
  // 先推本机待上传的改动：否则带着 pendingPush 去拉，基线不会推进（见 syncNotifyBaseline），
  // 对方的改动会残留成本机「未上报的新增」，下次提交时误报给对方
  if (meta.pendingPush) {
    const ok = await flushPush();
    if (!ok) { toast('本机还有改动没上传成功，先检查网络 ⚠'); return; }
  }
  const r = await pullLatest({ silent: false });
  if (r.ok && r.empty) toast('远端还没有数据，先上传吧');
}
async function pushGh() {
  toast('上传中…');
  clearTimeout(syncTimer);
  const ok = await flushPush();
  toast(ok ? '上传成功，已同步到 GitHub ☁️' : '上传失败，请检查网络或配置 ❌');
}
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
function pushHist(p) {
  try { history.pushState({ p }, '', '#' + p); histDepth++; }
  catch (e) { /* file:// 等环境不支持 pushState 时退化为无栈模式，其余功能不受影响 */ }
}
// 子页返回：优先走历史栈（与物理返回键语义一致），无栈可退时直接回「更多」
function goBack() { if (histDepth > 1) history.back(); else go('more', null, 'r'); }
window.addEventListener('popstate', e => {
  // 有弹层时：返回键只关最上层弹层，并把当前页的历史占位补回来
  if (ovStack.length) {
    ovCloseTop();
    try { history.pushState({ p: currentPage() }, '', '#' + currentPage()); } catch (err) { /* 忽略 */ }
    return;
  }
  histDepth = Math.max(1, histDepth - 1);
  go((e.state && e.state.p) || 'timeline', null, '', { silent: true, restore: true });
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
  const w = Math.round(Math.min(30, Math.max(18, tr.width * 0.34)));
  ind.style.width = w + 'px';
  const x = Math.round(tr.left - br.left + (tr.width - w) / 2);
  ind.style.transform = 'translateX(' + x + 'px)';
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
  document.querySelectorAll('.page').forEach(el => { el.classList.remove('active', 'anim-l', 'anim-r', 'anim-leave'); el.style.transform = ''; el.style.transition = ''; });
  if (leaving) {
    leaving.classList.add('anim-leave');
    leaving.addEventListener('animationend', () => leaving.classList.remove('anim-leave'), { once: true });
  }
  target.classList.add('active');
  if (dir) target.classList.add(dir === 'l' ? 'anim-l' : 'anim-r');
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
  if (!opts.silent) pushHist(p);
  if (p === 'home') { syncCountHeight(); setTimeout(syncCountHeight, 60); } // 切回首页时补量高度（隐藏时量不到；rAF 在部分 WebView 会被节流，用直接调用+短延时兜底）
  if (p === 'timeline' || p === 'voice') { theirFreshIds = consumeTheirNew(p === 'timeline' ? 'timeline' : 'voices'); if (p === 'timeline') { tlEnterNext = true; renderTimeline(); } else { voiceEnterNext = animOK(); renderVoices(); } } // 进页消费未读：熄红点 + 重渲染出「新」标（时间线/语音带进页入场）
  if (p === 'voice') { scheduleVoicePrefetch(300); }
  if (p === 'period') renderPeriods(); // 进经期页刷新日历与预测（跨月停留后数据可能已更新）
  if (p === 'workouts') renderWorkouts(); // 进运动页刷新本週统计与月历（数据可能刚从另一台设备同步过来）
  if (p === 'days') renderDayList(); // 进自定义纪念日子页刷新列表
  if (p === 'exam') ensureExamLoaded().then(ok => { if (ok && typeof examEnter === 'function') examEnter(); });
  // 软考高项：脚本按需注入，加载完成后再渲染（避免自愈式白屏）
  if (p === 'summary') renderSummary(); // 年度小结：进入时重新统计（数据可能刚同步过来）
  if (p === 'bin') renderBin(); // 回收站：进入时重新扫墓碑（删除时间可能已过期）
  if (p === 'settings') renderPhotoCacheRow(); // 缓存数字进页重算（缓存量在别的页会变，不能只靠启动那一次）
  updateFab(p);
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

function renderAll() {
  renderHome(); renderTimeline(); renderWishes(); renderCapsules(); renderVoices(); renderPeriods(); renderSettings();
  refreshCacheUI(); renderSetupHint(); // 数据一变就同步刷新「本地缓存」卡片
  renderTabDots(); // 红点跟随最新数据（删除/对方撤回后未读集合可能失效）
}

$('tlPhoto').addEventListener('change', onPhotoChange);
$('tlEditPhoto').addEventListener('change', onTlEditPhotoChange);
$('tlText').addEventListener('input', scheduleSaveTlDraft);
$('tlDate').addEventListener('change', scheduleSaveTlDraft);
// 地点输入联想：打字实时过滤历史地点 chips；聚焦空框弹全量历史
$('tlPlace').addEventListener('input', () => { scheduleSaveTlDraft(); filterPlaceChips('tlPlace'); });
$('tlPlace').addEventListener('focus', () => { if (!$('tlPlace').value.trim()) renderPlaceChips('tlPlace'); });
$('tlEditPlace').addEventListener('input', () => filterPlaceChips('tlEditPlace'));
$('tlEditPlace').addEventListener('focus', () => { if (!$('tlEditPlace').value.trim()) renderPlaceChips('tlEditPlace'); });
$('wallInput').addEventListener('change', onWallChange);
// 同步入口：顶部进度线只做「过程反馈」不可点；需要操作时由 #syncBar 横幅提供「立即同步 / 去设置」
// 搜索防抖 150ms：避免每敲一个字符就全量重建 DOM + 重走照片缓存
let tlSearchTimer = null;
$('tlSearch').addEventListener('input', () => { clearTimeout(tlSearchTimer); tlSearchTimer = setTimeout(renderTimeline, 150); });
// Esc 快速清空搜索（桌面端习惯，移动端不影响）
$('tlSearch').addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('tlSearch').value) { e.preventDefault(); tlClearSearch(); }
});
// 时间线正文：Enter 换行；Ctrl/Cmd+Enter 发布。
// 中文输入法选词时按 Enter 不能触发发布（isComposing / keyCode 229）
$('tlText').addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addTimeline(); }
});
// 编辑面板：同上方规则，Enter 换行、Ctrl/Cmd+Enter 保存
document.addEventListener('keydown', e => {
  if (e.target && e.target.id === 'tlEditText') {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); tlEditSave(); }
  }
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
$('whoBd1').addEventListener('change', () => updateBdCur('whoBd1'));
$('whoBd2').addEventListener('change', () => updateBdCur('whoBd2'));

// 默认时间线日期 = 今天；录音提示文案与 MAX_SECONDS 保持单一来源；语音播放器事件只需绑定一次
(() => { $('tlDate').value = fmtDay(new Date()); $('recTip').textContent = `点击开始录音，最长 ${MAX_SECONDS} 秒`; renderTlTagPicker(); })();
bindVoicePlayer();
initMotion(); // 读回动效档位并写到 body[data-motion]，供 CSS 降级规则使用
// 点正在打字的情话 → 立刻显示全文
(() => { const q = $('quote'); if (q) q.addEventListener('click', finishQuoteType); })();
// 深链接：按 hash 打开对应页（刷新 / 通知跳转 / 桌面快捷方式可直达），首条历史用 replaceState 占位
(function bootRoute() {
  const h = (location.hash || '').replace('#', '');
  const p = (MAIN_PAGES.indexOf(h) >= 0 || SUB_PAGES[h]) ? h : 'timeline';
  // 首帧就要定好标题栏层级（默认落地页是 timeline，不会经过 go()，这里必须自己设一次）
  document.body.dataset.level = SUB_PAGES[p] ? 'sub' : 'main';
  try { history.replaceState({ p }, '', '#' + p); } catch (e) { /* file:// 等环境忽略 */ }
  if (p !== 'timeline') go(p, null, '', { silent: true });
  else updateFab('timeline');
  // 深链直达 #exam：go() 里已经触发按需加载；这里不重复调用，避免二次注入
})();
renderAll();
// 首屏渲染完成后再补一次进页编排：默认落地时间线不经过 go()，上面那次拿到的是空列表
(() => { const cur = document.querySelector('.page.active'); if (cur && cur.id) animatePageEnter(cur.id.replace('page-', '')); })();
// 首屏 tab 指示条定位（此时按钮宽度才量得准；字体/安全区加载完再补一次）
moveTabIndicator();
setTimeout(() => moveTabIndicator(), 300);
boot().catch(err => console.error('启动同步流程异常：', err));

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
