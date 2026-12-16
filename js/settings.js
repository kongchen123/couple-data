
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