
/* ================= 设置 ================= */
/* ---- 云端同步向导：仓库 + Token 合在一张卡，保存前先联网预检，通过才写入本机 ---- */
/* ---- Token 仅存本机 localStorage，不写进代码/仓库 ---- */
const CLOUD_PRECHECK_KEY = 'coupleCloudPrecheck';
// 脱敏指纹：开头14 + 结尾4 + 总长度，用于核对粘贴是否完整、新旧是否弄混
const tokenFp = (t) => t ? `${t.slice(0, 14)}…${t.slice(-4)}（${t.length} 字符）` : '';
let cloudPrecheck = null; // 当前会话最近一次预检结果（同时按 slug 写入 localStorage，刷新后仍可展示）
let cloudBusy = false;
let swPending = null;
let cloudDraft = null; // 配置弹层草稿：关闭不丢；保存成功或清空配置后重置
let settingsTab = 'who'; // 设置页分区：who / cloud / data / notify / look
const SETTINGS_TABS = ['who', 'cloud', 'data', 'notify', 'look'];
// 仓库输入解析：支持 owner/repo、owner / repo、github.com/owner/repo、完整仓库链接
function parseRepoRef(s) {
  let x = String(s == null ? '' : s).trim();
  if (!x) return null;
  x = x.replace(/^https?:\/\//i, '');
  const m = x.match(/^(?:www\.)?github\.com\/([^/\s]+)\/([^/\s#?]+?)(?:\.git)?(?:\/.*)?$/i);
  if (m) return { owner: m[1], repo: m[2] };
  const parts = x.split('/').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 2) return { owner: parts[0], repo: parts[1].replace(/\.git$/i, '') };
  return null;
}
function cloudFields() {
  const val = (id) => { const el = $(id); return el ? String(el.value || '') : ''; };
  const rawRepo = val('repoInput').trim();
  const p = parseRepoRef(rawRepo);
  return {
    owner: p ? p.owner : '', repo: p ? p.repo : '', rawRepo: rawRepo,
    branch: val('repoBranch').trim(),
    token: val('ghTokenIpt').replace(/\s+/g, ''),
  };
}
function validateCloudFields(f) {
  if (f.rawRepo && (!f.owner || !f.repo)) return '数据仓库格式不对：请填 owner/repo（例如 kongchen123/couple-data-private）或 GitHub 仓库链接';
  if (!f.owner || !f.repo) return '请填写数据仓库（owner/repo）';
  if (!/^[A-Za-z0-9_.-]+$/.test(f.owner) || !/^[A-Za-z0-9_.-]+$/.test(f.repo)) return '用户名/仓库名只能包含字母、数字、. _ -';
  if (f.branch && !/^[A-Za-z0-9_./-]+$/.test(f.branch)) return '分支名只能包含字母、数字、. _ - /';
  if (!f.token) return '还需要 GitHub Token：展开「怎么创建 Token」查看步骤';
  if (!/^(github_pat_|ghp_)/.test(f.token)) return 'Token 格式不对：应以 github_pat_ 开头（或旧版 ghp_）';
  return '';
}
function loadSavedPrecheck(slug) {
  if (cloudPrecheck && cloudPrecheck.slug === slug) return cloudPrecheck;
  if (!slug) return cloudPrecheck;
  try {
    const p = JSON.parse(localStorage.getItem(CLOUD_PRECHECK_KEY) || 'null');
    if (p && typeof p === 'object' && p.slug === slug) { cloudPrecheck = p; return p; }
  } catch (e) {}
  return null;
}
function savePrecheck(p) {
  cloudPrecheck = p;
  try { localStorage.setItem(CLOUD_PRECHECK_KEY, JSON.stringify(p)); } catch (e) {}
}
async function ghApiJson(url, token) {
  const r = await netFetch(url, { headers: auth(token) });
  let body = null;
  try { body = await r.json(); } catch (e) {}
  let remaining = null;
  try { remaining = (r.headers && typeof r.headers.get === 'function') ? r.headers.get('x-ratelimit-remaining') : null; } catch (e) {}
  return { status: r.status, ok: r.ok, body: body, rateLimited: r.status === 403 && remaining === '0' };
}
// 预检：只读请求（不写任何仓库/本机配置），区分 Token 无效、仓库不可见、分支不存在、Contents 权限不足等
async function precheckCloud(f, onStep) {
  const res = { at: Date.now(), ok: false, slug: scopeSlugOf(f), label: scopeLabelOf(f), steps: [], blocks: [], warnings: [], network: false, cloudFile: null, repoInfo: null, defaultBranch: '' };
  const notify = () => { try { if (typeof onStep === 'function') onStep(res.steps.slice()); } catch (e) {} };
  const step = (k, state, label) => { res.steps.push({ k: k, state: state, label: label }); notify(); };
  const repoUrl = `${GH_API}/repos/${encodeURIComponent(f.owner)}/${encodeURIComponent(f.repo)}`;
  // ① 仓库访问 + Token 鉴权（一次请求同时验证二者）
  let rr;
  try { rr = await ghApiJson(repoUrl, f.token); }
  catch (e) {
    res.network = true;
    step('token', 'fail', 'GitHub 连接：网络异常');
    res.blocks.push('网络异常，未能连接 GitHub（' + ((e && e.message) || e) + '）；配置未改动，请检查网络后重试');
    return res;
  }
  if (rr.status === 401) {
    step('token', 'fail', 'Token 无效（401）');
    res.blocks.push('Token 无效（401）：可能已过期、被撤销或粘贴不完整，请到 GitHub 重新生成后粘贴');
    return res;
  }
  if (rr.status === 403 && rr.rateLimited) {
    step('token', 'fail', 'GitHub API 限流（403）');
    res.blocks.push('GitHub API 请求被限流（403），请稍后重试（配置未改动）');
    return res;
  }
  step('token', 'ok', 'Token 已通过 GitHub 鉴权');
  if (rr.status === 404) {
    step('repo', 'fail', '仓库不存在或 Token 无权访问（404）');
    res.blocks.push('找不到仓库 ' + f.owner + '/' + f.repo + '：确认拼写，并确认 Token 的 Repository access 已选中该仓库');
    return res;
  }
  if (rr.status === 403) {
    step('repo', 'fail', '无权访问仓库（403）');
    res.blocks.push('Token 无权访问仓库（403）：请在 Token 设置里选中该仓库，并授予 Contents 读写权限');
    return res;
  }
  if (!rr.ok) {
    step('repo', 'fail', '仓库访问失败（HTTP ' + rr.status + '）');
    res.blocks.push('仓库访问失败（HTTP ' + rr.status + '）：请稍后重试');
    return res;
  }
  const info = rr.body || {};
  const perm = info.permissions || {};
  res.repoInfo = {
    fullName: info.full_name || (f.owner + '/' + f.repo),
    isPrivate: !!info.private,
    defaultBranch: info.default_branch || 'main',
  };
  res.defaultBranch = res.repoInfo.defaultBranch;
  step('repo', 'ok', '仓库可访问：' + res.repoInfo.fullName + (res.repoInfo.isPrivate ? '（私有）' : '（公开）'));
  if (info.permissions && perm.push === false) {
    res.warnings.push('仓库信息显示当前 Token 可能没有写入权限；若上传失败，请把 Contents 设为 Read and write');
    step('perm', 'warn', '写权限：仓库信息显示不可写（若上传 403 请检查 Contents 读写）');
  } else if (info.permissions && (perm.push || perm.admin || perm.maintain)) {
    step('perm', 'ok', '写权限：可写入（Contents 读写）');
  } else {
    step('perm', 'ok', '写权限：将由实际拉取/上传验证（需 Contents 读写权限）');
  }
  // ② 分支是否存在（留空 = 默认分支）
  if (f.branch) {
    let br;
    try { br = await ghApiJson(repoUrl + '/branches/' + encodeURIComponent(f.branch), f.token); }
    catch (e) {
      res.network = true;
      step('branch', 'fail', '分支检查：网络异常');
      res.blocks.push('网络异常，未能检查分支 ' + f.branch + '：' + ((e && e.message) || e) + '；配置未改动，请稍后重试');
      return res;
    }
    if (br.status === 404) {
      step('branch', 'fail', '分支不存在：' + f.branch);
      res.blocks.push('分支不存在：' + f.branch + '（留空则使用默认分支）');
      return res;
    }
    if (br.status === 401) {
      step('branch', 'fail', 'Token 无效（401）');
      res.blocks.push('检查分支时 Token 被拒绝（401），请重新生成 Token');
      return res;
    }
    if (!br.ok) {
      step('branch', 'fail', '分支检查失败（HTTP ' + br.status + '）');
      res.blocks.push('分支检查失败（HTTP ' + br.status + '）：请稍后重试');
      return res;
    }
    step('branch', 'ok', '分支可用：' + f.branch);
  } else {
    step('branch', 'ok', '分支：使用默认分支（' + res.defaultBranch + '）');
  }
  // ③ 云端目录能否读取、是否已有数据文件（403 = Contents 权限不足，最能提前发现只读 Token）
  const ref = f.branch || res.defaultBranch;
  let cr;
  try { cr = await ghApiJson(repoUrl + '/contents/?ref=' + encodeURIComponent(ref), f.token); }
  catch (e) {
    res.network = true;
    step('file', 'fail', '云端数据：网络异常');
    res.blocks.push('网络异常，未能检查云端数据文件：' + ((e && e.message) || e) + '；配置未改动，请稍后重试');
    return res;
  }
  if (cr.status === 401) {
    step('file', 'fail', 'Token 无效（401）');
    res.blocks.push('读取仓库目录时 Token 被拒绝（401），请重新生成 Token');
    return res;
  }
  if (cr.status === 403) {
    step('file', 'fail', 'Contents 权限不足（403）');
    res.blocks.push('Token 没有读取仓库 Contents 的权限（403）：请在 Token 的 Repository permissions 中把 Contents 设为 Read and write');
    return res;
  }
  if (cr.status === 404) {
    res.cloudFile = false;
    step('file', 'ok', '云端数据：还没有 couple-data.json（首次上传会创建）');
  } else if (!cr.ok) {
    step('file', 'fail', '读取云端目录失败（HTTP ' + cr.status + '）');
    res.blocks.push('读取云端目录失败（HTTP ' + cr.status + '）：请稍后重试');
    return res;
  } else {
    const arr = Array.isArray(cr.body) ? cr.body : [];
    const has = arr.some((x) => x && x.name === 'couple-data.json');
    res.cloudFile = has;
    step('file', 'ok', has ? '云端数据：已有 couple-data.json（可拉取合并）' : '云端数据：还没有 couple-data.json（首次上传会创建）');
  }
  const sum = scopeSummaryOf(f);
  step('space', 'ok', '本机数据空间：' + sum.label + (sum.hasCache ? '（已缓存 ' + sum.total + ' 条）' : '（全新空间，暂无缓存）'));
  res.ok = !res.blocks.length;
  notify();
  return res;
}
// 「保存并预检」：预检不通过不写配置；通过后同空间直接保存，跨空间弹出切换确认
async function saveCloudConfig() {
  if (cloudBusy) return;
  const old = ghCfg();
  const f = cloudFields();
  if (!f.token) f.token = old.token || '';
  const err = validateCloudFields(f);
  if (err) { setCloudError(err); toast(err, 4800); return; }
  cloudBusy = true;
  setCloudError('');
  syncCloudDraft();
  setCloudSaveBusy(true);
  renderCloudProgress([], false);
  let res;
  try { res = await precheckCloud(f, (steps) => renderCloudProgress(steps, false)); }
  catch (e) {
    res = { at: Date.now(), ok: false, slug: scopeSlugOf(f), label: scopeLabelOf(f), steps: [], blocks: ['预检失败：' + ((e && e.message) || e)], warnings: [], network: true };
  }
  cloudBusy = false;
  setCloudSaveBusy(false);
  renderCloudProgress((res && res.steps) || [], true);
  savePrecheck(res);
  renderCloudState();
  if (res.network) { setCloudError(((res.blocks && res.blocks[0]) || '网络异常，预检未完成')); return; }
  if (!res.ok) { setCloudError('预检未通过：' + ((res.blocks && res.blocks[0]) || '请检查后重试')); return; }
  setCloudError('');
  applyCloudConfig(f, res);
}
function applyCloudConfig(f, res) {
  const old = ghCfg();
  if (scopeSlugOf(old) === scopeSlugOf(f)) {
    const next = Object.assign({}, old, { owner: f.owner, repo: f.repo, branch: f.branch || '', token: f.token });
    try { localStorage.setItem(GH_KEY, JSON.stringify(next)); }
    catch (e) { setCloudError('保存失败：浏览器禁用了本地存储（无痕模式？）'); return; }
    rememberSpace(next);
    closeCloudSheet();
    cloudDraft = null; // 保存成功：丢弃草稿（closeCloudSheet 会先同步一次草稿）
    try { pushAuthFail = false; syncFails = 0; } catch (e) {}
    if (S.syncError) { S.syncError = ''; persist(); }
    renderSyncState();
    toast('✅ 预检通过，配置已保存', 3200);
    // 保存后自动尝试一次同步（推送待上传改动或拉取云端）
    setTimeout(() => { try { syncNow().catch(() => {}); } catch (e) {} }, 200);
    return;
  }
  openSpaceSwitch(old, f, res);
}
/* ---- 切换数据空间确认弹层：绝不静默把旧空间数据带进新仓库 ---- */
function openSpaceSwitch(old, f, res) {
  swPending = { old: old, f: f, res: res };
  const cur = scopeSummaryOf(old);
  const tgt = scopeSummaryOf(f);
  const lines = [
    '原空间：' + cur.label + (cur.hasCache ? '（本机已缓存 ' + cur.total + ' 条）' : '（本机暂无缓存）'),
    '新空间：' + tgt.label + (tgt.hasCache ? '（本机已有 ' + tgt.total + ' 条缓存）' : '（本机暂无缓存）'),
    '新仓库云端：' + (res.cloudFile ? '已有 couple-data.json（可合并/拉取）' : '还没有数据文件（首次上传会创建）'),
    '两个空间在「本机」和「云端」各自独立：旧仓库的数据不会上传到新仓库，也不会被删除；之后重新填回旧仓库即可切回。',
  ];
  const body = $('swBody');
  if (body) body.innerHTML = lines.map((t) => `<div class="sw-line">${esc(t)}</div>`).join('');
  const btnUse = $('swUseTarget'), btnCopy = $('swCopyData');
  const canCopy = !!(cur.hasCache && cur.total > 0);
  if (btnUse) btnUse.textContent = '使用新空间数据' + (tgt.hasCache ? '（本机缓存 ' + tgt.total + ' 条）' : (res.cloudFile ? '（从云端拉取）' : '（从空白开始）'));
  if (btnCopy) {
    btnCopy.style.display = canCopy ? '' : 'none';
    btnCopy.textContent = canCopy ? '带上当前 ' + cur.total + ' 条数据并合并上传' : '';
  }
  // 推荐高亮：新仓库云端/本机都没数据且当前有数据 → 推荐「带上当前数据」；否则推荐「使用新空间数据」
  const preferCopy = !!(res.cloudFile === false && !tgt.hasCache && canCopy);
  if (btnUse) btnUse.className = 'btn small' + (preferCopy ? ' ghost' : '');
  if (btnCopy) btnCopy.className = 'btn small' + (preferCopy ? '' : ' ghost');
  const mask = $('swMask'); if (mask) mask.classList.add('show');
  ovPush('spaceSwitch');
}
function cancelSpaceSwitch() { closeSpaceSwitch(true); }
function spaceSwitchMaskClick(e) { if (e && e.target && e.target.id !== 'swMask') return; cancelSpaceSwitch(); }
function closeSpaceSwitch(cancel) {
  const mask = $('swMask'); if (mask) mask.classList.remove('show');
  ovPop('spaceSwitch');
  const p = swPending; swPending = null;
  if (cancel) {
    // 取消切换：丢弃针对新空间的预检结果，保留弹层里用户填写的草稿
    cloudPrecheck = null;
    try { localStorage.removeItem(CLOUD_PRECHECK_KEY); } catch (e) {}
    setCloudError('已取消切换，当前配置没有改动。');
    renderCloudState();
    try { updateCloudFormHints(); } catch (e) {}
  }
  return p;
}
function confirmSpaceSwitch(mode) {
  const p = swPending; if (!p) return;
  const f = p.f;
  const copy = mode === 'copy';
  try { takeSnapshot(copy ? '切换并带数据前' : '切换空间前'); } catch (e) {}
  if (copy && !copyScopeTo(f)) { toast('复制当前数据到新空间失败（可能是存储空间不足），未切换'); return; }
  try { localStorage.setItem(GH_KEY, JSON.stringify(Object.assign({}, p.old, { owner: f.owner, repo: f.repo, branch: f.branch || '', token: f.token }))); }
  catch (e) { toast('保存失败：浏览器禁用了本地存储（无痕模式？）'); return; }
  rememberSpace(f);
  swPending = null;
  const mask = $('swMask'); if (mask) mask.classList.remove('show');
  ovPop('spaceSwitch');
  try { sessionStorage.setItem('coupleSpaceFlash', copy ? '已切换到 ' + scopeLabelOf(f) + '，正在把本机数据与云端合并后上传…' : '已切换到 ' + scopeLabelOf(f) + '，正在加载新空间数据…'); } catch (e) {}
  location.reload();
}
/* ---- 数据与备份：快照 / 清空本机 / 清空配置 ---- */
function snapCounts(p) {
  if (!p || typeof p !== 'object') return '';
  const labels = [['timeline', '时间线'], ['wishes', '心愿'], ['capsules', '胶囊'], ['voices', '语音'], ['periods', '经期'], ['workouts', '运动'], ['wall', '照片墙'], ['customDays', '纪念日']];
  const parts = [];
  labels.forEach(([k, name]) => { const n = Array.isArray(p[k]) ? p[k].filter(x => x && !x.deleted).length : 0; if (n) parts.push(name + ' ' + n); });
  return parts.length ? parts.join(' · ') : '暂无内容';
}
function renderSnapshots() {
  const box = $('snapList'); if (!box) return;
  const list = (typeof snapshotList === 'function') ? snapshotList() : [];
  if (!list.length) { box.innerHTML = '<div class="sync-state">还没有自动快照：切换数据空间、清空本机、恢复快照前会自动留一份（最多 3 份，只存本机）。</div>'; return; }
  box.innerHTML = list.map((s, i) => `<div class="snap-item"><div class="snap-txt"><b>${esc(s.label || '自动备份')}</b><span>${esc(fmtTimeShort(s.at))} · ${esc(snapCounts(s.payload))}</span></div><button class="btn small ghost" onclick="restoreSnapshot(${i})">恢复</button></div>`).join('');
}
function restoreSnapshot(i) {
  const snap = snapshotList()[i];
  if (!snap || !snap.payload) { toast('快照不存在'); return; }
  askConfirm('恢复「' + (snap.label || '自动备份') + '」（' + fmtTimeShort(snap.at) + '）？\n\n恢复按条目 id 合并：两边都有时保留更新时间较新的那条，不会覆盖云端更新的数据。', () => {
    try {
      takeSnapshot('恢复前');
      const changed = importData(snap.payload);
      if (changed) { schedulePush(); renderAll(); renderSnapshots(); toast('已恢复快照并合并 ✅'); }
      else toast('快照内容已全部包含在当前数据里');
    } catch (e) { console.error('恢复快照失败：', e); toast('恢复失败 ❌'); }
  }, '恢复');
}
function askClearLocalData() {
  const c = ghCfg();
  if (!cloudReady()) {
    toast('还没完成云端同步配置：没有可重新拉取的云端数据。仅清空本机请先填好仓库与 Token 并预检通过', 5200);
    return;
  }
  const sum = scopeSummaryOf(c);
  askConfirm('清空当前数据空间的本机缓存，然后重新从云端拉取？\n\n空间：' + scopeLabelOf(c) + '\n将清空本机 ' + sum.total + ' 条记录、草稿、红点标记与同步状态。\n云端数据不会被删除；清空前的快照会保留，可在「自动快照」里恢复。\n\n如果断网或拉取失败，本机将暂时显示为空数据。', () => {
    try { takeSnapshot('清空本机前'); } catch (e) {}
    clearScopeLocalKeys();
    try { sessionStorage.setItem('coupleSpaceFlash', '本机数据已清空，正在重新从云端拉取…'); } catch (e) {}
    location.reload();
  }, '清空并重拉');
}
function askClearCloudConfig() {
  const c = ghCfg();
  if (!c.owner && !c.repo && !c.token) { toast('当前本机还没有保存数据仓库与 Token 配置'); return; }
  askConfirm('清空本机保存的仓库与 Token 配置？\n\n不会删除任何云端数据；各数据空间的本机缓存与快照也都保留（重新填回同一个仓库即可看到）。\n清空后本机回到「未绑定仓库」状态，需要重新填写配置才能同步。', () => {
    try { takeSnapshot('清空配置前'); } catch (e) {}
    try { localStorage.removeItem(GH_KEY); localStorage.removeItem(CLOUD_PRECHECK_KEY); } catch (e) {}
    try { sessionStorage.setItem('coupleSpaceFlash', '已清空仓库与 Token 配置'); } catch (e) {}
    location.reload();
  }, '清空配置');
}
// 设置页顶部同步状态条：一眼看到「同步好没好」；整条可点 → 云端同步分区
function renderSyncSummary() {
  const box = $('syncSummary'); const txt = $('ssText'); const dot = $('ssDot');
  if (!box || !txt) return;
  const c = ghCfg();
  let cls = 'ok', text = '本机数据就绪';
  if (!cloudReady()) {
    if (!c.owner || !c.repo) { cls = 'off'; text = '还没连接云端 · 点这里完成连接'; }
    else { cls = 'off'; text = '还缺 Token · 点这里补全'; }
  }
  else if (S.syncError) { cls = 'err'; text = '同步异常 · ' + S.syncError; }
  else if (meta.pullState === 'error') { cls = 'err'; text = '离线 · 正在用本机数据，联网后点这里同步'; }
  else if (meta.pendingPush) { cls = 'warn'; text = '有本机改动待上传 · 点这里同步'; }
  else if (meta.pullState === 'pulling') { cls = 'busy'; text = '正在拉取云端…'; }
  else if (S.lastSyncAt) { cls = 'ok'; text = '已同步 · ' + fmtTimeShort(S.lastSyncAt) + ' · 点这里管理'; }
  else if (meta.lastPullAt) { cls = 'ok'; text = '已连接 · 已拉取云端 ' + fmtTimeShort(meta.lastPullAt); }
  else { cls = 'ok'; text = '已连接，等待首次同步 · 点这里开始'; }
  box.className = 'sync-summary ' + cls;
  if (dot) dot.className = 'ss-dot ' + cls;
  txt.textContent = text;
}
// 设置页分区切换
function showSettingsTab(name) {
  if (SETTINGS_TABS.indexOf(name) < 0) return;
  settingsTab = name;
  applySettingsTab();
}
function applySettingsTab() {
  const sec = $('page-settings'); if (!sec) return;
  sec.querySelectorAll('.st-tab').forEach((b) => {
    const on = b.getAttribute('data-stab') === settingsTab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  sec.querySelectorAll('.st-pane').forEach((p) => p.classList.toggle('on', p.getAttribute('data-stab') === settingsTab));
}
function openSettingsCloud() {
  settingsTab = 'cloud';
  if (typeof go === 'function') go('settings', null, 'l');
  applySettingsTab();
}
function startCloudSetup() {
  settingsTab = 'cloud';
  if (typeof go === 'function') go('settings', null, 'l');
  applySettingsTab();
  setTimeout(() => { try { openCloudSheet(); } catch (e) {} }, 220);
}
// 安装到主屏幕引导（仅通知分区、非独立 App 时显示）
function isStandaloneApp() {
  try { return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; } catch (e) { return false; }
}
function renderInstallGuide() {
  const card = $('installGuide'); if (!card) return;
  let dismissed = false;
  try { dismissed = localStorage.getItem('coupleInstallDismissed') === '1'; } catch (e) {}
  if (isStandaloneApp() || dismissed) { card.style.display = 'none'; return; }
  const ua = navigator.userAgent || '';
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && 'ontouchend' in document);
  const android = /Android/i.test(ua);
  let steps;
  if (ios) steps = '<b>iPhone / iPad（用 Safari 打开）</b><br>1. 点底部「分享 ⬆」<br>2. 选「添加到主屏幕」→「添加」<br>3. 从主屏幕图标打开小站，再来开启通知（这样才有系统通知）';
  else if (android) steps = '<b>Android（用 Chrome 打开）</b><br>1. 点右上角菜单「⋮」<br>2. 选「安装应用」或「添加到主屏幕」<br>3. 从桌面图标打开小站，再来开启通知';
  else steps = '<b>装到桌面</b><br>在浏览器地址栏右侧或菜单里选择「安装应用 / 添加到主屏幕」，之后从桌面图标打开。';
  const box = $('installGuideSteps'); if (box) box.innerHTML = steps;
  card.style.display = '';
}
function dismissInstallGuide() {
  try { localStorage.setItem('coupleInstallDismissed', '1'); } catch (e) {}
  renderInstallGuide();
}
// ---- 云端同步分区状态：徽章 / 一句话下一步 / 清单 / 操作按钮 ----
function renderCloudState() {
  const c = ghCfg();
  const badge = $('cloudBadge'), next = $('cloudNext'), list = $('cloudChecklist'), actions = $('cloudActions'), metaEl = $('repoCfgState');
  const ready = cloudReady();
  let bcls = 'warn', btxt = '未连接';
  if (!c.owner || !c.repo) { bcls = 'warn'; btxt = '未连接'; }
  else if (!c.token) { bcls = 'warn'; btxt = '缺少 Token'; }
  else if (S.syncError) { bcls = 'err'; btxt = '同步异常'; }
  else if (meta.pullState === 'error') { bcls = 'warn'; btxt = '离线 · 用本机数据'; }
  else if (meta.pendingPush) { bcls = 'busy'; btxt = '待上传'; }
  else if (meta.pullState === 'pulling') { bcls = 'busy'; btxt = '同步中…'; }
  else if (S.lastSyncAt || meta.lastPullAt) { bcls = 'ok'; btxt = '已连接'; }
  else { bcls = 'ok'; btxt = '已连接 · 等首次同步'; }
  if (badge) { badge.className = 'cache-badge ' + bcls; badge.textContent = btxt; }
  let ncls = 'todo', ntxt = '';
  if (!c.owner || !c.repo) ntxt = '连接同一个私有仓库后，两台设备的数据会自动合并。';
  else if (!c.token) ntxt = '还缺 Token：点「修改配置」粘贴并预检。';
  else if (S.syncError) { ncls = 'fail'; ntxt = '同步失败：' + S.syncError; }
  else if (meta.pullState === 'error') { ncls = 'fail'; ntxt = '当前离线或拉取失败，正在使用本机数据；联网后点「立即同步」。'; }
  else if (meta.pullState === 'pulling') { ncls = 'busy'; ntxt = '正在同步云端数据…'; }
  else if (meta.pendingPush) { ncls = 'busy'; ntxt = '本机有改动待上传；点「立即同步」立即上传。'; }
  else if (S.lastSyncAt || meta.lastPullAt) {
    ncls = 'ok';
    const bits = [];
    if (S.lastSyncAt) bits.push('上传 ' + fmtTimeShort(S.lastSyncAt));
    if (meta.lastPullAt) bits.push('拉取 ' + fmtTimeShort(meta.lastPullAt));
    ntxt = '已连接 ' + scopeLabelOf(c) + ' · ' + bits.join(' · ');
  } else if (ready) { ncls = 'ok'; ntxt = '已连接 ' + scopeLabelOf(c) + '，点「立即同步」完成首次同步。'; }
  else ntxt = '连接同一个私有仓库后，两台设备的数据会自动合并。';
  if (next) { next.className = 'cloud-next ' + ncls; next.textContent = ntxt; }
  if (list) {
    if (!ready) {
      const rows = [
        { state: c.owner && c.repo ? 'ok' : 'todo', label: '数据仓库：' + (c.owner && c.repo ? scopeLabelOf(c) : '还没连接') },
        { state: c.token ? 'ok' : 'todo', label: 'GitHub Token：' + (c.token ? '已保存在本机' : '还没填写') },
        { state: 'todo', label: '点「连接云端」：联网预检通过后保存' },
      ];
      const ico = { ok: '✓', fail: '✕', warn: '!', busy: '…', todo: '○' };
      list.innerHTML = rows.map((r) => `<div class="cloud-step ${esc(r.state)}"><span class="cs-ico">${ico[r.state] || '○'}</span><span class="cs-txt">${esc(r.label)}</span></div>`).join('');
    } else list.innerHTML = '';
  }
  if (actions) {
    const btns = [];
    if (!ready) {
      const incomplete = !!(c.owner || c.repo || c.token);
      btns.push('<button class="btn small" onclick="openCloudSheet()">' + (incomplete ? '继续连接' : '连接云端') + '</button>');
      btns.push('<button class="btn small ghost" onclick="openImportPair()">导入配对码</button>');
    } else {
      btns.push('<button class="btn small" onclick="syncNow()">立即同步</button>');
      btns.push('<button class="btn small ghost" onclick="openCloudSheet()">修改配置</button>');
      btns.push('<button class="btn small ghost" onclick="openPairSheet()">配对给 TA</button>');
    }
    actions.innerHTML = btns.join('');
  }
  if (metaEl) {
    let total = 0;
    try { total = scopeSummaryOf(c).total || 0; } catch (e) {}
    metaEl.textContent = (c.owner && c.repo)
      ? '数据空间：' + scopeLabelOf(c) + ' · 本机 ' + total + ' 条记录'
      : '本机现有 ' + total + ' 条记录（未连接云端，先存在这台设备）';
  }
  renderSnapshots();
}
function renderSettings() {
  renderWho(); renderSyncSummary(); renderSyncState(); renderDayList(); renderPhotoCacheRow(); renderNotifyState(); renderMotionRow(); renderSnapshots();
  applySettingsTab(); renderInstallGuide(); renderCloudState();
}
/* ---- 连接云端弹层：草稿不丢 / 逐步预检进度 / 行内错误 ---- */
function cloudDraftSaved() {
  const c = ghCfg();
  return { repo: (c.owner && c.repo) ? c.owner + '/' + c.repo : '', branch: c.branch || '', token: '' };
}
function syncCloudDraft() {
  const d = cloudFields();
  cloudDraft = { repo: d.rawRepo, branch: d.branch, token: d.token };
  return cloudDraft;
}
function cloudSheetMaskClick(e) { if (e && e.target && e.target.id !== 'cloudMask') return; closeCloudSheet(); }
function openCloudSheet() {
  const c = ghCfg();
  if (!cloudDraft) cloudDraft = cloudDraftSaved();
  const use = cloudDraft;
  const repoEl = $('repoInput'), brEl = $('repoBranch'), ti = $('ghTokenIpt');
  if (repoEl) repoEl.value = use.repo || '';
  if (brEl) brEl.value = use.branch || '';
  if (ti) { ti.value = use.token || ''; ti.type = 'password'; }
  const eye = $('ghTokenEye'); if (eye) eye.textContent = '显示';
  setCloudError('');
  const box = $('cloudProgress'); if (box) { box.style.display = 'none'; box.innerHTML = ''; }
  setCloudSaveBusy(false);
  updateCloudFormHints();
  const m = $('cloudMask'), p = $('cloudPanel');
  if (m) m.classList.add('show'); if (p) p.classList.add('show');
  if (typeof ovPush === 'function') ovPush('cloudSheet');
  if (settingsTab !== 'cloud') { settingsTab = 'cloud'; applySettingsTab(); }
  cloudDraft = { repo: repoEl ? repoEl.value : '', branch: brEl ? brEl.value : '', token: ti ? ti.value : '' };
  // 打开时滚到输入区
  setTimeout(() => { try { if (p) p.scrollTop = 0; } catch (e) {} }, 60);
}
function closeCloudSheet() {
  syncCloudDraft();
  const m = $('cloudMask'), p = $('cloudPanel');
  if (m) m.classList.remove('show'); if (p) p.classList.remove('show');
  if (typeof ovPop === 'function') ovPop('cloudSheet');
  setCloudError('');
  setCloudSaveBusy(false);
}
function toggleTokenVisible() {
  const ti = $('ghTokenIpt'), btn = $('ghTokenEye'); if (!ti) return;
  const show = ti.type === 'password';
  ti.type = show ? 'text' : 'password';
  if (btn) btn.textContent = show ? '隐藏' : '显示';
}
function updateCloudFormHints() {
  const c = ghCfg();
  const rawEl = $('repoInput');
  const raw = rawEl ? rawEl.value.trim() : '';
  const p = parseRepoRef(raw);
  const hint = $('repoInputHint');
  if (hint) {
    if (!raw) hint.textContent = '私有仓库地址：owner/repo，可直接粘贴仓库链接';
    else if (!p) hint.textContent = '格式不对：请填 owner/repo 或 GitHub 仓库链接';
    else { hint.textContent = '将连接：' + p.owner + '/' + p.repo; hint.classList.remove('err'); }
    if (raw && !p) hint.classList.add('err'); else hint.classList.remove('err');
  }
  const ti = $('ghTokenIpt');
  const tv = ti ? ti.value.replace(/\s+/g, '') : '';
  if (ti) ti.placeholder = c.token ? '已保存 Token（留空沿用；粘贴新的可更换）' : '粘贴 GitHub Token（github_pat_ 开头）';
  const fp = $('ghTokenFp');
  if (fp) fp.textContent = tv ? '待保存：' + tokenFp(tv) : (c.token ? '本机已存：' + tokenFp(c.token) + '（留空沿用）' : '本机尚未保存 Token');
  const br = $('repoBranch'); if (br) br.placeholder = c.branch || '留空 = 仓库默认分支（一般是 main）';
}
function setCloudError(msg) {
  const el = $('cloudError'); if (!el) return;
  if (msg) { el.style.display = ''; el.textContent = msg; }
  else { el.style.display = 'none'; el.textContent = ''; }
}
function setCloudSaveBusy(busy) {
  const btn = $('cloudSaveBtn'); if (!btn) return;
  btn.disabled = !!busy;
  btn.textContent = busy ? '正在联网预检…' : '保存并预检';
  if (busy) toast('正在联网预检 GitHub 配置…');
}
const CLOUD_STEP_PLAN = [['token', 'Token 鉴权'], ['repo', '仓库访问'], ['perm', '写权限'], ['branch', '分支检查'], ['file', '云端数据文件'], ['space', '本机数据空间']];
function renderCloudProgress(steps, done) {
  const box = $('cloudProgress'); if (!box) return;
  const ico = { ok: '✓', fail: '✕', warn: '!', busy: '…', todo: '○' };
  const seen = {};
  let html = '';
  (Array.isArray(steps) ? steps : []).forEach((s) => {
    if (!s) return;
    seen[s.k] = true;
    html += '<div class="cloud-step ' + esc(s.state || 'ok') + '"><span class="cs-ico">' + (ico[s.state] || '○') + '</span><span class="cs-txt">' + esc(s.label || '') + '</span></div>';
  });
  if (!done) {
    CLOUD_STEP_PLAN.forEach(([k, label]) => {
      if (!seen[k]) html += '<div class="cloud-step busy"><span class="cs-ico">…</span><span class="cs-txt">' + label + '（检查中…）</span></div>';
    });
  }
  box.innerHTML = html;
  box.style.display = html ? '' : 'none';
}
/* ---- 配对码：把当前仓库/分支/Token 打包给 TA 导入（含明文 Token，需注意保密） ---- */
function utf8ToB64(s) { return btoa(unescape(encodeURIComponent(s))); }
function b64ToUtf8(b) {
  const bin = atob(b); let out = '';
  for (let i = 0; i < bin.length; i++) out += String.fromCharCode(bin.charCodeAt(i));
  return decodeURIComponent(escape(out));
}
function encodePairCode(f) {
  return 'CQS1.' + utf8ToB64(JSON.stringify({ v: 1, o: f.owner, r: f.repo, b: f.branch || '', t: f.token }));
}
function decodePairCode(code) {
  const s = String(code || '').replace(/\s+/g, '');
  if (!/^CQS1\./.test(s)) throw new Error('配对码格式不对：应是以 CQS1. 开头的完整内容');
  let obj;
  try { obj = JSON.parse(b64ToUtf8(s.slice(5))); } catch (e) { throw new Error('配对码无效或复制不完整，请让 TA 重新复制'); }
  if (!obj || obj.v !== 1) throw new Error('配对码版本不支持，请让 TA 更新小站后重新生成');
  const f = {
    owner: String(obj.o || '').trim(), repo: String(obj.r || '').trim(),
    branch: String(obj.b || '').trim(), token: String(obj.t || '').replace(/\s+/g, ''),
  };
  const err = validateCloudFields(f);
  if (err) throw new Error('配对码内容不完整：' + err);
  return f;
}
function openPairSheet() {
  if (!cloudReady()) { toast('先连接云端，再生成配对码'); showSettingsTab('cloud'); return; }
  const c = ghCfg();
  const ta = $('pairCodeText');
  if (ta) ta.value = encodePairCode({ owner: c.owner, repo: c.repo, branch: c.branch || '', token: c.token });
  const btn = $('pairCodeCopyBtn'); if (btn) btn.textContent = '复制配对码';
  const m = $('pairMask'), p = $('pairPanel');
  if (m) m.classList.add('show'); if (p) p.classList.add('show');
  if (typeof ovPush === 'function') ovPush('pairCode');
}
function closePairSheet() {
  const m = $('pairMask'), p = $('pairPanel');
  if (m) m.classList.remove('show'); if (p) p.classList.remove('show');
  if (typeof ovPop === 'function') ovPop('pairCode');
}
function pairMaskClick(e) { if (e && e.target && e.target.id !== 'pairMask') return; closePairSheet(); }
async function copyPairCode() {
  const ta = $('pairCodeText'), btn = $('pairCodeCopyBtn'); if (!ta) return;
  try { ta.focus(); ta.select(); } catch (e) {}
  let ok = false;
  try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(ta.value); ok = true; } } catch (e) {}
  if (!ok) { try { ok = document.execCommand('copy'); } catch (e) {} }
  if (btn) btn.textContent = ok ? '已复制 ✓' : '复制失败，请长按上方内容手动复制';
  toast(ok ? '配对码已复制（含 Token，请只发给 TA）' : '复制失败，请长按上方内容手动复制', 4200);
}
function openImportPair() {
  const ta = $('pairImportInput'); if (ta) ta.value = '';
  const err = $('importError'); if (err) { err.style.display = 'none'; err.textContent = ''; }
  const m = $('importMask'), p = $('importPanel');
  if (m) m.classList.add('show'); if (p) p.classList.add('show');
  if (typeof ovPush === 'function') ovPush('importPair');
  setTimeout(() => { try { if (ta) ta.focus(); } catch (e) {} }, 220);
}
function closeImportPair() {
  const m = $('importMask'), p = $('importPanel');
  if (m) m.classList.remove('show'); if (p) p.classList.remove('show');
  if (typeof ovPop === 'function') ovPop('importPair');
}
function importSheetMaskClick(e) { if (e && e.target && e.target.id !== 'importMask') return; closeImportPair(); }
function importPairCode() {
  const ta = $('pairImportInput');
  let f;
  try { f = decodePairCode(ta ? ta.value : ''); }
  catch (e) {
    const el = $('importError');
    if (el) { el.style.display = ''; el.textContent = (e && e.message) || '配对码无效'; }
    return;
  }
  closeImportPair();
  cloudDraft = { repo: f.owner + '/' + f.repo, branch: f.branch || '', token: f.token };
  openCloudSheet();
  setCloudError('已填入配对信息，请点「保存并预检」确认后才会生效。');
}
['repoInput', 'repoBranch', 'ghTokenIpt'].forEach((id) => {
  const el = $(id); if (!el) return;
  el.addEventListener('input', () => { syncCloudDraft(); updateCloudFormHints(); });
});
(function bindCloudEnter() {
  const el = $('repoInput'); if (!el) return;
  el.addEventListener('keydown', (e) => { if (e && e.key === 'Enter') { e.preventDefault(); try { saveCloudConfig(); } catch (err) {} } });
})();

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
  if (!cloudReady()) { toast('请先完成云端同步配置（仓库 + Token）'); return; }
  toast('拉取中…');
  // 先推本机待上传的改动：否则带着 pendingPush 去拉，基线不会推进（见 syncNotifyBaseline），
  // 对方的改动会残留成本机「未上报的新增」，下次提交时误报给对方
  if (meta.pendingPush) {
    const ok = await flushPush();
    if (!ok) { toast('本机还有改动没上传成功，先检查网络 ⚠'); return; }
  }
  const r = await pullLatest({ silent: false });
  if (r.ok && r.empty) toast('远端还没有数据，先上传吧');
  renderSnapshots();
}
async function pushGh() {
  if (!cloudReady()) { toast('请先完成云端同步配置（仓库 + Token）'); return; }
  toast('上传中…');
  clearTimeout(syncTimer);
  const ok = await flushPush();
  toast(ok ? '上传成功，已同步到 GitHub ☁️' : '上传失败，请检查网络或配置 ❌');
}
