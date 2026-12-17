'use strict';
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
  $('tlComposePanel').classList.remove('full');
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
  // 底部工具条的日期按钮：今天显示「今天」，否则显示 MM/DD 并高亮
  const lbl = $('tlToolDateLabel'), tool = $('tlToolDate');
  if (lbl) lbl.textContent = off ? v.slice(5).replace('-', '/') : '今天';
  if (tool) tool.classList.toggle('on', off);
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