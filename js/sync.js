'use strict';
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
// track（可选）：传入 { changed:false }，合并真的接受/新增了远端条目时置 changed=true。
// 用于 importData 的「是否变化」判断，代替合并前后各跑一次全量 JSON.stringify。
function mergeList(local, remote, track) {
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
    if (!l) { map.set(r.id, r); if (track) track.changed = true; return; }
    let win = (r.updatedAt || 0) > (l.updatedAt || 0); // 默认：时间大者胜
    if (r.deleted === true && !l.deleted) {
      // 远端删除 vs 本机活着：删除在本地时间戳之后 DEL_WIN_MS 内 → 删除胜
      if ((r.updatedAt || 0) >= (l.updatedAt || 0) - DEL_WIN_MS) win = true;
    } else if (!r.deleted && l.deleted === true) {
      // 远端编辑 vs 本机墓碑：只有编辑明显晚于删除（超出窗口）才允许「复活」
      if ((r.updatedAt || 0) <= (l.updatedAt || 0) + DEL_WIN_MS) win = false;
    }
    if (win) { map.set(r.id, r); if (track) track.changed = true; }
  });
  return [...map.values()];
}
// 删除裁决窗口：墓碑对「时间上与其相差不超过此值」的编辑保持优先。
// 6 小时 >> 两台手机间的最大合理时钟偏差，<< 墓碑 30 天保留期，取值安全。
const DEL_WIN_MS = 6 * 60 * 60 * 1000;
// 把远端数据合并进本地缓存；返回是否真的产生了变化
// 变更判断全程增量追踪（mergeList 的 track + 标量/生日逐项比较），合并前后不再各跑一次
// 全量 buildPayload().stringify —— 数据上千条时这两次 stringify 曾是主线程卡顿来源。
function importData(d) {
  if (!d || typeof d !== 'object') return false;
  const track = { changed: false };
  // 红点 diff 基线：合并前抓一份「对方条目 id」，合并后对比（见 trackTheirNew）
  const prevLists = {};
  THEIR_KINDS.forEach(([k]) => { prevLists[k] = (S[k] || []).filter(x => x && !x.deleted); });
  LIST_FIELDS.forEach(k => { S[k] = mergeList(S[k] || [], d[k], track); });
  // 远端可能来自旧版本：合并后跑一次 schema 迁移（补 __v / 新字段，幂等）
  const prevV = S.__v;
  S = SCHEMA.migrate(S);
  if (S.__v !== prevV) track.changed = true;
  if (d.periodCfg && d.periodCfg.cycle) {
    const next = { cycle: d.periodCfg.cycle, len: d.periodCfg.len || 5 };
    const cur = S.periodCfg || {};
    if (cur.cycle !== next.cycle || cur.len !== next.len) track.changed = true;
    S.periodCfg = next;
  }
  ['name1','name2','anniversary'].forEach(k => { if (d[k] && S[k] !== d[k]) { S[k] = d[k]; track.changed = true; } });
  // 自定义标签也是按 id 合并（带墓碑），避免初始化拉取把刚加的标签冲掉
  if (Array.isArray(d.tags)) S.tags = mergeList(S.tags, normalizeTags(d.tags), track);
  // 云端的生日可能是旧的公历字符串，统一换算为农历对象
  if (d.birthday1) { const nb = normalizeBirthday(d.birthday1); if (JSON.stringify(nb) !== JSON.stringify(S.birthday1)) track.changed = true; S.birthday1 = nb; }
  if (d.birthday2) { const nb = normalizeBirthday(d.birthday2); if (JSON.stringify(nb) !== JSON.stringify(S.birthday2)) track.changed = true; S.birthday2 = nb; }
  const changed = track.changed;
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
    if (meta.pendingPush && !pushAuthFail && cloudReady() && navigator.onLine !== false) {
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
  if (!cloudReady()) { renderSyncState(); return; }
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
  // 切换数据空间 / 清空本机后重载的一次性提示（写在 sessionStorage，重载后只弹一次）
  try {
    const flash = sessionStorage.getItem('coupleSpaceFlash');
    if (flash) { sessionStorage.removeItem('coupleSpaceFlash'); setTimeout(() => toast(flash, 4500), 500); }
  } catch (e) {}
  // localStorage 被清空时，从私有存储的镜像备份恢复（失败不影响后续拉取）
  await hydrateFromMirror().catch(e => console.warn('镜像恢复失败：', e));
  await syncOnEnter(); // 每次进入自动拉取最新数据写入本地
  // 云端孤儿照片延迟回收：删除满宽限期才真正删文件，且只在有网时后台静默做
  gcOrphans({ silent: true }).catch(e => console.warn('孤儿照片回收失败：', e));
  // 订阅自愈：修复旧版本存下的空密钥记录（不阻塞启动）
  healSubscription().catch(e => console.warn('订阅自愈失败：', e));
}
/* ================= 自动快照（本机） =================
   切换数据空间、清空本机、恢复快照前自动留一份；最多 3 份，只存本机当前空间，
   不参与同步。清空本机数据的动作不会删除快照，方便之后恢复。 */
const SNAPSHOT_MAX = 3;
function snapshotList() {
  try { const a = JSON.parse(localStorage.getItem(SNAPSHOT_KEY) || '[]'); return Array.isArray(a) ? a.filter(x => x && x.payload) : []; }
  catch (e) { return []; }
}
function takeSnapshot(label) {
  try {
    const item = { at: Date.now(), label: label || '自动备份', payload: buildPayload() };
    const list = snapshotList();
    list.unshift(item);
    // 配额不够时逐步丢最旧的，直到能写入
    while (list.length) {
      try { localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(list.slice(0, SNAPSHOT_MAX))); return true; }
      catch (e) { list.pop(); }
    }
    return false;
  } catch (e) { console.warn('自动快照失败：', e); return false; }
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
  if (!cloudReady() || navigator.onLine === false) return 0;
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
