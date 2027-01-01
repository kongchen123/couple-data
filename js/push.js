/* ================= Web Push 通知 =================
   分工：
     - iOS(TT)：Web Push（主）+ Bark（备），两条都开
     - Android：ntfy
   订阅信息统一存私有仓库的 push-subs.json，由 Actions 读取后逐个发送。
   注意：该文件不在 workflow 的 paths 过滤里，写它不会误触发通知。 */

// VAPID 公钥（可公开；私钥只存在 GitHub Secrets：VAPID_PRIVATE_KEY）
const VAPID_PUBLIC_KEY = 'BLTCqjLlW7_iFjx3YTrh7wOx0Ibq4DUXuwpQw0kLclbV7Etg_6TIErXKWTEaPV0qBMr5OBt--gxRlteEJ8X_H_Q';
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

// 这个订阅是不是用「当前」VAPID 公钥创建的。
// 密钥轮换后，本机旧订阅还在也收不到推送——必须退订后用新公钥重订。
// 拿不到 applicationServerKey 时按匹配处理，避免在不支持该属性的浏览器里每次重订。
function subUsesCurrentVapid(sub) {
  try {
    const key = sub && sub.options && sub.options.applicationServerKey;
    if (!key) return true;
    const cur = urlB64ToUint8Array(VAPID_PUBLIC_KEY);
    const got = new Uint8Array(key);
    if (got.length !== cur.length) return false;
    for (let i = 0; i < cur.length; i++) if (got[i] !== cur[i]) return false;
    return true;
  } catch (e) {
    return true;
  }
}

// 用户主动点过「关闭通知」的标记。
// iOS 退订后系统通知权限仍是 granted，不能只靠权限判断状态；
// 有了这个标记，自动自愈才不会把用户主动关掉的通知又打开。
const NOTIFY_OFF_KEY = 'coupleNotifyOff';
function notifyOffByUser() {
  try { return localStorage.getItem(NOTIFY_OFF_KEY) === '1'; } catch (e) { return false; }
}
function setNotifyOffByUser(off) {
  try {
    if (off) localStorage.setItem(NOTIFY_OFF_KEY, '1');
    else localStorage.removeItem(NOTIFY_OFF_KEY);
  } catch (e) {}
}

// 本机订阅的真实状态：{ has, stale }。null=还没确认过。
// stale=true 表示有订阅，但它是用旧 VAPID 公钥登记的，收不到当前发送端的推送。
let notifySubState = null;
let notifySubSeq = 0;
let notifySubChecking = false;

function setNotifySubState(st) {
  notifySubSeq++;
  notifySubState = st;
}

// 读取云端已有订阅，按 endpoint 去重后 upsert 本机这一条
// dropEndpoint：本次要顺手移除的旧订阅 endpoint（VAPID 轮换 / 重订时传），
// 避免云端残留一条永远收不到、还会让发送端报错的旧记录。
async function upsertSubscription(sub, dropEndpoint) {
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
  if (dropEndpoint) list = list.filter((x) => x && x.endpoint !== dropEndpoint);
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

  setNotifyOffByUser(false);
  const badge = $('notifyBadge');
  if (badge) { badge.className = 'cache-badge busy'; badge.textContent = '正在订阅…'; }

  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    let oldEndpoint = '';
    // 密钥轮换后旧订阅还在本机，但发送端已换私钥：这种订阅必须退掉重订。
    if (sub && !subUsesCurrentVapid(sub)) {
      oldEndpoint = sub.endpoint;
      try { await sub.unsubscribe(); } catch (e) { console.warn('退订旧订阅失败', e); }
      sub = null;
    }
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlB64ToUint8Array(VAPID_PUBLIC_KEY),
      });
    }
    await upsertSubscription(sub, oldEndpoint);
    setNotifySubState({ has: true, stale: false });
    toast('✅ 已开启通知，TA 更新时会提醒你');
  } catch (e) {
    toast('订阅失败：' + e.message);
    console.warn('push subscribe 失败', e);
  }
  renderNotifyState();
}

// 自愈（页面每次打开自动跑）：
//  1) 本机订阅丢了但系统权限还在（且用户没主动关闭）→ 自动补订；
//  2) VAPID 公钥轮换过、本机是旧订阅 → 退订并换成新公钥的订阅；
//  3) 本机订阅正常但云端记录缺 p256dh/auth（旧版本 bug 留下的脏数据）→ 重新登记。
async function healSubscription() {
  if (!pushSupported()) return;
  if (!cloudReady()) return;
  if (!isStandalone()) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    let perm = 'default';
    try { perm = Notification.permission; } catch (e) {}

    // 1) 本机订阅丢了（iOS 清理 / 重装桌面图标 / 浏览器重建注册等）：
    //    系统权限还在，且用户没主动关闭过通知 → 自动补订，不用再让用户找按钮。
    if (!sub) {
      if (perm !== 'granted' || notifyOffByUser()) {
        setNotifySubState({ has: false, stale: false });
        paintNotifyState();
        return;
      }
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlB64ToUint8Array(VAPID_PUBLIC_KEY),
      });
      await upsertSubscription(sub);
      setNotifySubState({ has: true, stale: false });
      paintNotifyState();
      console.log('[notify] 本机订阅丢失，已自动重新订阅');
      toast('通知已恢复 ✅');
      return;
    }

    // 2) VAPID 公钥轮换过：旧订阅必须退订重签，否则发送端的新私钥会被推送服务拒绝。
    if (!subUsesCurrentVapid(sub)) {
      const oldEndpoint = sub.endpoint;
      await sub.unsubscribe();
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlB64ToUint8Array(VAPID_PUBLIC_KEY),
      });
      await upsertSubscription(sub, oldEndpoint);
      setNotifySubState({ has: true, stale: false });
      paintNotifyState();
      console.log('[notify] VAPID 公钥已轮换，已用新公钥重新订阅');
      toast('通知已恢复 ✅');
      return;
    }

    // 3) 云端记录缺密钥（旧版本 bug 留下的脏记录）：重新登记一次。
    let list = [];
    try {
      const r = await ghGet(SUBS_PATH);
      if (r.data && Array.isArray(r.data.subs)) list = r.data.subs;
    } catch (e) { return; }
    const cur = list.find((x) => x && x.endpoint === sub.endpoint);
    if (cur && cur.keys && cur.keys.p256dh && cur.keys.auth) {
      setNotifySubState({ has: true, stale: false });
      paintNotifyState();
      return; // 正常，无需处理
    }
    await upsertSubscription(sub);
    setNotifySubState({ has: true, stale: false });
    paintNotifyState();
    console.log('[notify] 已补全云端订阅密钥', cur ? '(修复旧记录)' : '(新增记录)');
    toast('通知已就绪 ✅');
  } catch (e) {
    console.warn('[notify] 订阅自愈失败', e);
  }
}

async function disablePush() {
  // 先记下「是用户自己关的」：iOS 退订不会撤销系统通知权限，
  // 没有这个标记，下次打开会被自动补订重新打开。
  setNotifyOffByUser(true);
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) {
      setNotifySubState({ has: false, stale: false });
      toast('这台设备还没有订阅通知');
      renderNotifyState();
      return;
    }
    const endpoint = sub.endpoint;
    await sub.unsubscribe();
    // 从云端列表里移除这一条
    if (cloudReady()) {
      try {
        const r = await ghGet(SUBS_PATH);
        if (r.data && Array.isArray(r.data.subs)) {
          const list = r.data.subs.filter((x) => x && x.endpoint !== endpoint);
          await ghPut(SUBS_PATH, { subs: list }, r.sha);
        }
      } catch (e) { console.warn('清理云端订阅失败', e); }
    }
    setNotifySubState({ has: false, stale: false });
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
    if (sub) {
      ok('已有订阅', sub.endpoint.slice(0, 60) + '…');
      if (!subUsesCurrentVapid(sub)) {
        no('订阅密钥', '不是当前推送公钥创建的（密钥轮换过），需要重新开启通知');
      }
    } else info('暂无订阅', '将尝试新建');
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

// 复制诊断结果（给技术支持/排查用）；没有诊断结果时提示先运行诊断
function copyNotifyDiag() {
  const box = $('notifyDiag');
  const text = box && box.textContent ? box.textContent : '';
  if (!text) { toast('还没有诊断结果：先点「运行诊断」'); return; }
  const fallback = () => {
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.focus(); ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      toast(ok ? '诊断信息已复制' : '复制失败，请长按诊断内容手动复制');
    } catch (e) { toast('复制失败，请长按诊断内容手动复制'); }
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => toast('诊断信息已复制')).catch(fallback);
  } else fallback();
}
// 确认本机订阅：有没有订阅、是不是用当前 VAPID 公钥创建的。
// 不能只看 Notification.permission —— 退订后权限仍是 granted，会误显示「已开启」，
// 还把「开启通知」按钮藏掉，用户点「关闭」只会得到「本机未订阅」的死路。
async function detectNotifySub() {
  const seq = ++notifySubSeq;
  let st;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    st = { has: !!sub, stale: !!(sub && !subUsesCurrentVapid(sub)) };
  } catch (e) {
    st = { has: false, stale: false };
  }
  if (seq !== notifySubSeq) return;
  notifySubState = st;
  paintNotifyState();
}

// 对外入口：先按已知状态画，再异步确认一次真实订阅
function renderNotifyState() {
  paintNotifyState();
  if (!pushSupported() || notifySubChecking) return;
  notifySubChecking = true;
  detectNotifySub()
    .catch((e) => console.warn('确认通知订阅失败', e))
    .finally(() => { notifySubChecking = false; });
}

// 按当前已知状态画通知卡片（异步确认由上面的 renderNotifyState 触发）
function paintNotifyState() {
  if (typeof renderSetupChecklist === 'function') renderSetupChecklist();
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

  const offBtn = $('notifyOffBtn');
  const showMain = (show, label, onClick) => {
    if (!btn) return;
    btn.style.display = show ? '' : 'none';
    if (label) btn.textContent = label;
    btn.onclick = show && typeof onClick === 'function' ? onClick : null;
  };
  const showOff = (show) => { if (offBtn) offBtn.style.display = show ? '' : 'none'; };

  if (!pushSupported()) {
    badge.className = 'cache-badge warn';
    badge.textContent = '此环境不支持浏览器通知';
    showMain(false); showOff(false);
    if (tips) tips.textContent = android
      ? '当前浏览器不支持通知。请用 Chrome 打开本站，或安装 ntfy App 订阅提醒作为替代。'
      : 'iPhone 需先「分享 → 添加到主屏幕」，再从主屏幕图标打开本页，才能开启通知。';
    return;
  }
  // 安卓也必须从桌面图标打开，点通知才会进 App 而不是浏览器
  if (!isStandalone()) {
    badge.className = 'cache-badge warn';
    badge.textContent = '请先添加到主屏幕';
    showMain(false); showOff(false);
    if (tips) tips.textContent = android
      ? '请把本站「添加到主屏幕」，之后从桌面图标打开再开启通知。这样点通知会直接进 App，不会跳浏览器。'
      : 'iPhone 上请点 Safari 的「分享 → 添加到主屏幕」，之后从桌面图标打开本页再开启通知。';
    return;
  }
  const perm = Notification.permission;
  if (perm === 'granted') {
    if (!notifySubState) {
      badge.className = 'cache-badge busy';
      badge.textContent = '正在确认通知状态…';
      showMain(false); showOff(false);
      if (tips) tips.textContent = '正在确认这台设备是否真的订阅了通知…';
      return;
    }
    if (!notifySubState.has) {
      badge.className = 'cache-badge warn';
      badge.textContent = '系统已允许，但本机未订阅';
      showMain(true, '开启浏览器通知', () => enablePush());
      showOff(false);
      if (tips) tips.textContent = '系统通知权限还在，但这台设备没有订阅记录。点「开启浏览器通知」重新订阅即可；推送密钥更新后也需要这样重订一次。';
      return;
    }
    if (notifySubState.stale) {
      badge.className = 'cache-badge warn';
      badge.textContent = '通知订阅已过期，需要重新开启';
      showMain(true, '重新开启通知', () => enablePush());
      showOff(true);
      if (tips) tips.textContent = '推送密钥更新过，这台设备的旧订阅收不到新通知；点「重新开启通知」会自动换成新订阅。';
      return;
    }
    badge.className = 'cache-badge ok';
    badge.textContent = '✅ 通知已开启';
    showMain(false); showOff(true);
    if (tips) tips.textContent = android
      ? 'TA 更新内容时，这台设备会收到系统通知；点通知会直接打开桌面上的小站 App。'
      : 'TA 更新内容时，这台设备会收到系统通知；点通知可直接打开小站。';
  } else if (perm === 'denied') {
    badge.className = 'cache-badge warn';
    badge.textContent = '通知权限被拒绝';
    showMain(true, '如何重新开启', () => {
      toast(android ? '请到「设置 → 应用 → 情侣小站 → 通知」里允许后，回到本页重新开启。' : '请到 iPhone「设置 → 通知 → 情侣小站」里允许后，回到本页重新开启。', 6000);
    });
    showOff(false);
    if (tips) tips.textContent = android
      ? '请到「设置 → 应用 → 情侣小站 → 通知」里允许，再回来点开启。'
      : '请到 iPhone「设置 → 通知 → 情侣小站」里手动允许，再回来点开启。';
  } else {
    badge.className = 'cache-badge';
    badge.textContent = '尚未开启';
    showMain(true, '开启浏览器通知', () => enablePush());
    showOff(false);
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
  updateBdCur();
  $('whoMePicker').innerHTML = [1, 2].map(n => {
    const nm = (n === 1 ? S.name1 : S.name2) || (n === 1 ? '名字 1' : '名字 2');
    return `<button class="chip ${S.me === n ? 'on' : ''}" onclick="pickWhoMe(${n})">${esc(nm)}</button>`;
  }).join('');
}
// 两个生日的农历换算合并成一行预览，只出现一次「保存为」
function updateBdCur() {
  const el = $('whoBdCur'); if (!el) return;
  const v1 = $('whoBd1') ? $('whoBd1').value : '';
  const v2 = $('whoBd2') ? $('whoBd2').value : '';
  if (!v1 && !v2) { el.textContent = '未设置生日（选好日期后点保存即可）'; return; }
  const fmt = (v) => {
    if (!v) return '未设置';
    const l = solarToLunar(parseDay(v));
    return l ? birthdayLabel({ m: l.month, d: l.day, leap: l.isLeap }) : '—';
  };
  el.textContent = '保存为：我 ' + fmt(v1) + ' · TA ' + fmt(v2);
}
function pickWhoMe(n) {
  if (S.me === n) return;
  S.me = n;
  // S.me 是每台设备自己的身份（buildPayload 不含它），只落本地并重渲染；
  // 走 commit 会误置 pendingPush，出现「有改动待上传」但云端其实什么都没变
  persist();
  renderAll();
  toast('本机身份：' + myName());
}
function saveWho() {
  S.name1 = $('whoName1').value.trim();
  S.name2 = $('whoName2').value.trim();
  S.anniversary = $('whoAnn').value || '';
  const cvt = (id) => { const v = $(id).value; if (!v) return null; const l = solarToLunar(parseDay(v)); return l ? { m: l.month, d: l.day, leap: l.isLeap } : null; };
  S.birthday1 = cvt('whoBd1');
  S.birthday2 = cvt('whoBd2');
  commit(); // 全量重渲染：首页倒计时 / 时间线作者标色都依赖这些字段
  if (typeof markWhoClean === 'function') markWhoClean('已保存 ✓');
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
  // 顶部同步状态条与数据卡共享同一份本地配置/同步进度：任何一次刷新都同步更新，
  // 否则在设置页内保存/清除 Token 后，顶部会一直停留在「未配置 Token」
  if (typeof renderSyncSummary === 'function') renderSyncSummary();
  if (typeof renderCloudState === 'function') renderCloudState();
  if (typeof refreshCacheUI === 'function') refreshCacheUI();
  const el = $('syncState');
  if (el) {
    let msg = '', err = false;
    // 顶部状态条 + 云端清单已经说清「未连接/缺 Token」；这里只放完整错误原因与处理建议，不重复正常或未配置状态
    if (cloudReady() && S.syncError) {
      err = true;
      const hint = S.syncError.indexOf('Token') >= 0 ? ' —— 点「修改连接」重新粘贴访问密钥并检查'
        : (S.syncError.indexOf('权限') >= 0 ? ' —— 确认访问密钥对该数据空间的 Contents 有读写权限（Repository permissions → Contents: Read and write）'
        : ' —— 点「立即更新」可手动重试');
      msg = '更新出了问题：' + S.syncError + hint;
    }
    el.hidden = !msg;
    el.textContent = msg;
    el.classList.toggle('err', err);
  }
  renderSyncBar();
  if (typeof renderSetupChecklist === 'function') renderSetupChecklist();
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
  let show = false, err = false, msg = '', label = '立即更新';
  if (cloudReady()) {
    if (meta.pendingPush) { show = true; msg = '有改动待上传'; }
    else if (S.syncError) {
      show = true; err = true;
      // 横幅只给一句话概括 + 动作，完整原因放在「设置 → 数据与备份」里，
      // 避免同一条错误在页头和设置页各显示一遍（更不会撑满整条横幅）
      const auth = S.syncError.indexOf('Token') >= 0;
      msg = auth ? '云端访问失败，更新已暂停' : '上次更新失败';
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
  act.onclick = label === '去设置' ? () => { if (typeof openSettingsTab === 'function') openSettingsTab('cloud'); else go('settings', null, 'l'); } : (label === '知道了' ? () => dismissSyncBar() : () => syncNow());
}
async function syncNow() {
  if (!cloudReady()) { toast('先到「设置 → 云端」连接数据空间与访问密钥 🔑'); if (typeof openSettingsTab === 'function') openSettingsTab('cloud'); else go('settings', null, 'l'); return; }
  if (syncing || pulling) { toast('正在更新，稍等一下…'); return; }
  if (meta.pendingPush) { const ok = await flushPush(); if (!ok) { renderSyncBar(); return; } }
  const r = await pullLatest({ silent: false });
  renderSyncBar();
  return r;
}
// 通知步骤是否完成：支持通知且权限已授予
function setupNotifyDone() {
  try {
    if (!(typeof pushSupported === 'function' && pushSupported() && Notification.permission === 'granted')) return false;
    // 权限 granted 不等于已订阅：确认过本机订阅后，以实际订阅为准。
    if (notifySubState) return !!(notifySubState.has && !notifySubState.stale);
    return true;
  } catch (e) { return false; }
}
// 初始化清单第 3 步：按环境选择直接开启，或打开通知分区查看指引
function startNotifySetup() {
  if (!cloudReady()) {
    toast('先完成第 2 步：连接云端，才能开启通知 🔔');
    startCloudSetup();
    return;
  }
  let perm = 'default';
  try { perm = Notification.permission; } catch (e) {}
  if (!pushSupported() || (!isStandalone() && !isAndroid()) || perm === 'denied') {
    if (typeof openSettingsTab === 'function') openSettingsTab('notify');
    return;
  }
  enablePush();
}
