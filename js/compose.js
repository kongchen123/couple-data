'use strict';
/* ================= 记录面板：发布 / 编辑 / 照片 EXIF 预填 / 上传队列 / 面板拖拽 / 草稿 =================
   从 interact.js 拆出（2026-12）。仍与其它文件共享全局作用域，加载顺序见 index.html；
   依赖 timeline.js 的 pendingPhotos 与 core.js 的 TL_DRAFT_KEY。 */
let pendingSwapIdx = -1; // 点序号交换：选中的待交换预览下标
let tlPhotoDragEndedAt = 0; // 触屏拖拽刚结束的时间戳：抑制松手后误触发的 click（别把大图弹出来）
let tlComposeMode = 'add'; // 'add' 新增 / 'edit' 编辑：共用同一个发布面板
function tlEditActive() { return tlComposeMode === 'edit' && !!tlEditId; }
function tlSetComposeMode(mode) {
  const edit = mode === 'edit';
  tlComposeMode = edit ? 'edit' : 'add';
  const h2 = $('tlSheetTitle'); if (h2) h2.textContent = edit ? '✏️ 编辑记录' : '📖 记录此刻';
  const add = $('tlAdd'); if (add) add.textContent = edit ? '保存' : '发布';
  const share = $('tlShareTool'); if (share) share.style.display = edit ? '' : 'none';
  const panel = $('tlComposePanel'); if (panel) panel.setAttribute('aria-label', edit ? '编辑记录' : '写一条记录');
}
function tlComposeSubmit() {
  if (tlComposeMode === 'edit') { if (typeof tlEditSave === 'function') tlEditSave(); return; }
  addTimeline();
}
function pendingPhotoSwap(i) {
  if (pendingSwapIdx < 0) { pendingSwapIdx = i; toast('再点另一张的序号交换位置'); renderPendingPhotos(); return; }
  if (pendingSwapIdx === i) { pendingSwapIdx = -1; renderPendingPhotos(); return; }
  const a = pendingPhotos[pendingSwapIdx], b = pendingPhotos[i];
  if (a && b) { pendingPhotos[pendingSwapIdx] = b; pendingPhotos[i] = a; }
  pendingSwapIdx = -1;
  renderPendingPhotos();
}
function renderPendingPhotos() {
  const box = $('tlPreview'); if (!box) return;
  if (tlEditActive()) { renderTlEditPreview(); return; }
  box.classList.toggle('show', pendingPhotos.length > 0);
  box.innerHTML = pendingPhotos.map((p, i) =>
    `<div class="thumb${pendingSwapIdx === i ? ' sel' : ''}" draggable="true" data-idx="${i}" onclick="openPendingPreview(${i})">` +
      `<img src="${p.dataUrl}" alt="待上传照片 ${i + 1}" draggable="false">` +
      `<button type="button" class="ord" aria-label="调整第 ${i + 1} 张顺序" onclick="event.stopPropagation();pendingPhotoSwap(${i})">${i + 1}</button>` +
      `<button class="x" onclick="event.stopPropagation();removePendingPhoto(${i})" aria-label="移除这张">✕</button>` +
    `</div>`
  ).join('');
  bindThumbDrag(box, pendingPhotos, renderPendingPhotos);
  tlSyncInputUI();
}
// 拖动排序：桌面用 HTML5 drag，手机端用「长按约 280ms 后触屏拖动」；
// 点序号互换作为辅助入口保留。触屏逻辑与桌面共用同一个 box（#tlPreview 是持久元素，
// rerender 只替换 innerHTML，事件委托不会丢）。
function bindThumbDrag(box, arr, rerender) {
  if (!box || box.dataset.dragBound === '1') return;
  box.dataset.dragBound = '1';
  let from = -1;
  // 触屏按住期间始终禁用原生 HTML5 drag（含按到序号/删除按钮、滚动、多指等未进入自定义拖拽的情况）：
  // 否则手指停住够久会被浏览器拉起原生拖拽虚影（照片变灰像被「选中」）
  let touchDown = false;
  const restoreDraggable = () => box.querySelectorAll('.thumb[data-idx]').forEach(x => { x.draggable = true; });
  box.addEventListener('touchstart', () => { touchDown = true; }, { capture: true, passive: true });
  box.addEventListener('touchend', e => {
    if (!e.touches || e.touches.length === 0) { touchDown = false; restoreDraggable(); }
  }, { capture: true, passive: true });
  box.addEventListener('touchcancel', e => {
    if (!e.touches || e.touches.length === 0) { touchDown = false; restoreDraggable(); }
  }, { capture: true, passive: true });
  box.addEventListener('dragstart', e => {
    if (touchDown || tIdx >= 0 || tActive) { e.preventDefault(); return; } // 触屏期间屏蔽原生 HTML5 drag
    const t = e.target.closest('.thumb'); if (!t) return;
    if (t.dataset.idx == null) { e.preventDefault(); return; } // 编辑预览不接受拖拽排序
    from = Number(t.dataset.idx);
    if (!Number.isFinite(from)) { e.preventDefault(); return; }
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
    pendingSwapIdx = -1;
    rerender();
  });

  // —— 触屏拖拽（touch events，iOS/Android 通用）——
  // 长按 280ms 起动；起动前手指移动超过 10px 视为滚动，立即放弃；
  // 起动后 touchmove preventDefault 阻止页面跟着滚，并用 elementFromPoint 找落点。
  let tIdx = -1, tEl = null, tTimer = null, tStartX = 0, tStartY = 0;
  let tActive = false, tOffX = 0, tOffY = 0, tBaseL = 0, tBaseT = 0, tTarget = -1;
  const resetTouch = () => {
    if (tTimer) { clearTimeout(tTimer); tTimer = null; }
    if (tEl) {
      tEl.classList.remove('tdrag');
      tEl.style.transform = '';
      tEl.style.pointerEvents = '';
    }
    box.querySelectorAll('.thumb.over').forEach(x => x.classList.remove('over'));
    tIdx = -1; tEl = null; tActive = false; tTarget = -1;
  };
  const thumbAt = (x, y) => {
    const el = document.elementFromPoint(x, y);
    const t = el && el.closest ? el.closest('.thumb') : null;
    return t && box.contains(t) ? t : null;
  };
  box.addEventListener('touchstart', e => {
    if (!e.touches || e.touches.length !== 1) { resetTouch(); return; }
    const tg = e.target;
    if (!tg || !tg.closest) return;
    const t = tg.closest('.thumb');
    if (!t || t.dataset.idx == null || !box.contains(t)) return; // 编辑预览不参与拖拽排序
    if (t.dataset.idx == null) return; // 编辑预览不被拖拽逻辑接管
    t.draggable = false; // 按住就禁用原生 drag（按在序号/删除按钮上也一样），松手统一恢复
    if (tg.closest('button')) return; // 序号/删除按钮走点击，不触发拖拽
    resetTouch();
    tIdx = Number(t.dataset.idx);
    if (!Number.isFinite(tIdx)) return;
    tEl = t;
    tStartX = e.touches[0].clientX; tStartY = e.touches[0].clientY;
    tTimer = setTimeout(() => {
      tTimer = null;
      if (tIdx < 0 || !tEl) return;
      tActive = true;
      try { // 清掉长按等待期间浏览器可能已拉起的面板内选字
        const sel = window.getSelection && window.getSelection();
        if (sel && sel.removeAllRanges) sel.removeAllRanges();
      } catch (err) { /* 忽略 */ }
      const r = tEl.getBoundingClientRect();
      tBaseL = r.left; tBaseT = r.top;
      tOffX = tStartX - r.left; tOffY = tStartY - r.top;
      tEl.style.transform = 'scale(1.06)';
      tEl.style.pointerEvents = 'none'; // 让 elementFromPoint 能命中下面的目标
      tEl.classList.add('tdrag');
      if (navigator.vibrate) { try { navigator.vibrate(10); } catch (err) { /* 忽略 */ } }
    }, 280);
  }, { passive: true });
  box.addEventListener('touchmove', e => {
    if (tIdx < 0 || !tEl) return;
    const tp = e.touches && e.touches[0]; if (!tp) return;
    if (!tActive) {
      // 长按还没到时间就移动：认定用户在滚动，放弃拖拽
      if (Math.abs(tp.clientX - tStartX) > 10 || Math.abs(tp.clientY - tStartY) > 10) resetTouch();
      return;
    }
    if (e.cancelable) e.preventDefault();
    const tx = tp.clientX - tOffX - tBaseL;
    const ty = tp.clientY - tOffY - tBaseT;
    tEl.style.transform = `translate(${tx}px, ${ty}px) scale(1.06)`;
    const hit = thumbAt(tp.clientX, tp.clientY);
    const idx = hit ? Number(hit.dataset.idx) : -1;
    if (idx !== tTarget) {
      tTarget = idx;
      box.querySelectorAll('.thumb.over').forEach(x => x.classList.remove('over'));
      if (hit && idx !== tIdx) hit.classList.add('over');
    }
  }, { passive: false });
  box.addEventListener('touchend', e => {
    if (tIdx < 0) return;
    if (!tActive) { resetTouch(); return; }
    const tp = e.changedTouches && e.changedTouches[0];
    const hit = tp ? thumbAt(tp.clientX, tp.clientY) : null;
    const fromI = tIdx, to = hit ? Number(hit.dataset.idx) : -1;
    tlPhotoDragEndedAt = Date.now();
    if (e.cancelable) e.preventDefault(); // 阻止松手后合成 click（配合 openPendingPreview 里的守卫）
    resetTouch();
    if (to >= 0 && to !== fromI) {
      const moved = arr.splice(fromI, 1)[0];
      arr.splice(to, 0, moved);
      pendingSwapIdx = -1;
      rerender();
    }
  }, { passive: false });
  box.addEventListener('touchcancel', () => {
    if (tActive) tlPhotoDragEndedAt = Date.now();
    if (tIdx >= 0) resetTouch();
  }, { passive: true });
  // 长按拖动期间屏蔽系统长按菜单（保存图片/右键）；普通桌面右键不受影响（没有触摸状态）
  box.addEventListener('contextmenu', e => { if (tIdx >= 0 || tActive) e.preventDefault(); });
  // 触屏按住/拖动期间不接受文字选区（配合面板级 user-select:none，防止选到旁边的文字）
  box.addEventListener('selectstart', e => { if (tIdx >= 0 || tActive) e.preventDefault(); });
}
// 点预览图看大图（原来点了没反应，只能看到小方块）
// 待上传照片是 data URL，还没有云端路径，这里直接开一个大图浮层
function openPendingPreview(i) {
  if (Date.now() - tlPhotoDragEndedAt < 400) return; // 刚拖完松手：不要误开大图
  const p = pendingPhotos[i]; if (!p) return;
  openDataUrlPreview(p.dataUrl, '待上传照片 ' + (i + 1) + ' / ' + pendingPhotos.length);
}
let lbStaticCaption = '';
function openDataUrlPreview(dataUrl, caption) {
  if (!dataUrl) return;
  if (typeof lbCancelPending === 'function') lbCancelPending();
  const im = $('lightboxImg'); if (im) im.src = dataUrl;
  curWallId = null;
  lbList = []; lbIndex = 0;
  lbStaticCaption = caption || '';
  lbChrome(); resetLbZoom();
  const lb = $('lightbox');
  if (lb) { lb.classList.remove('lb-loading'); lb.classList.add('show'); }
  lbImgReady = true;
  ovPush('lightbox');
}
/* 从本批新照片的 EXIF 预填日期/地点（仅新增；压缩会剥离 EXIF，必须在压缩前读）
   日期本地解析，立刻回填；地名要联网反查，查到再回填——不阻塞照片缩略图出现。
   地名查不到时退而填经纬度，至少让用户看到「照片有定位」，可手动改成地点名。 */
let tlExifUndo = null; // 预填前的日期/地点，供「不用了」恢复
let tlExifLookupSeq = 0; // 面板重置 / 「不用了」/ 删图草稿重建时递增，作废进行中的反查
function tlExifShowNote(parts, tail) {
  const note = $('tlExifNote'), noteTxt = $('tlExifNoteTxt');
  if (!note) return;
  if (noteTxt) noteTxt.textContent = '📷 ' + parts.join('、') + '来自照片拍摄信息' + (tail || '');
  note.style.display = '';
}
async function tlApplyPhotoExif(list) {
  if (typeof exifAutoEnabled !== 'function' || !exifAutoEnabled()) return;
  const dateEl = $('tlDate'), placeEl = $('tlPlace'), note = $('tlExifNote');
  if (!dateEl || !placeEl || !note) return;
  const seq = ++tlExifLookupSeq;
  const today = fmtDay(new Date());
  const canDate = !dateEl.value || dateEl.value === today; // 日期是默认今天才覆盖
  const canPlace = !placeEl.value.trim();
  if (!canDate && !canPlace) return;
  let exDate = '', exLat = null, exLon = null, exGps = '';
  for (const f of list) {
    let ex = null;
    try { ex = await readPhotoExif(f); } catch (e) { ex = null; }
    if (!ex) continue;
    if (!exGps && ex.gps) exGps = ex.gps;
    if (canDate && !exDate && ex.date && /^\d{4}-\d{2}-\d{2}$/.test(ex.date)) exDate = ex.date;
    if (canPlace && exLat == null && typeof ex.lat === 'number' && typeof ex.lon === 'number'
        && (Math.abs(ex.lat) > 1e-6 || Math.abs(ex.lon) > 1e-6)) { exLat = ex.lat; exLon = ex.lon; }
    if ((!canDate || exDate) && (!canPlace || exLat != null)) break;
  }
  const before = { date: dateEl.value, place: placeEl.value };
  const parts = [];
  if (exDate) {
    dateEl.value = exDate;
    parts.push('日期');
    tlExifUndo = before;
    tlExifShowNote(parts);
    if (typeof tlDateChipSync === 'function') tlDateChipSync();
    if (typeof scheduleSaveTlDraft === 'function') scheduleSaveTlDraft();
  }
  if (exLat == null) {
    if (parts.length) {
      // 读到了日期却没有 GPS：多半是照片本身没写定位（相册详情里的地点可能只存在相册数据库）
      tlExifShowNote(parts, exGps === 'zero'
        ? '（这张照片的定位是 0,0 占位，系统的「照片」选择器可能清掉了定位；改用「📁 原图」从文件里选原图）'
        : '（照片文件里没有可读取的定位信息）');
      if (typeof tlSheetMeasureHalf === 'function') tlSheetMeasureHalf();
      toast('已从照片读取' + parts.join('、') + '，可修改或点「不用了」');
    }
    return;
  }
  // 有 GPS：先把经纬度填进去（立即可见、不依赖网络），再异步升级成中文地名
  const coordText = exLat.toFixed(4) + ', ' + exLon.toFixed(4);
  if (!placeEl.value.trim()) {
    if (!tlExifUndo) tlExifUndo = before;
    placeEl.value = coordText;
    tlExifShowNote(parts.concat('坐标'), '，正在查询地名…');
    if (typeof renderPlaceChips === 'function') renderPlaceChips('tlPlace');
    if (typeof scheduleSaveTlDraft === 'function') scheduleSaveTlDraft();
    if (typeof tlSheetMeasureHalf === 'function') tlSheetMeasureHalf();
  }
  exifPlaceName(exLat, exLon).then((name) => {
    if (seq !== tlExifLookupSeq) return; // 面板已关/重置或已点「不用了」
    if (!name) {
      if (placeEl.value.trim() === coordText) {
        tlExifShowNote(parts.concat('坐标'), '（地名查询失败，已填坐标，可改成地点名）');
        toast('已读取照片定位（地名查询失败，已填坐标）');
      }
      return;
    }
    if (placeEl.value.trim() !== coordText) return; // 期间用户填过/改过，不覆盖
    placeEl.value = name.slice(0, 50);
    tlExifShowNote(parts.concat('地点'));
    if (typeof renderPlaceChips === 'function') renderPlaceChips('tlPlace');
    if (typeof tlSheetTool === 'function') tlSheetTool('place', true);
    if (typeof scheduleSaveTlDraft === 'function') scheduleSaveTlDraft();
    if (typeof tlSheetMeasureHalf === 'function') tlSheetMeasureHalf();
    toast('已从照片读取地点，可修改或点「不用了」');
  }).catch(() => {});
}
/* 放弃本次 EXIF 预填：恢复预填前的日期/地点，并收起说明条 */
function tlUndoPhotoExif() {
  const st = tlExifUndo;
  tlExifUndo = null;
  tlExifLookupSeq++;
  const dateEl = $('tlDate'), placeEl = $('tlPlace'), note = $('tlExifNote');
  if (st) {
    if (dateEl) dateEl.value = st.date || fmtDay(new Date());
    if (placeEl) placeEl.value = st.place || '';
  }
  if (note) note.style.display = 'none';
  if (typeof tlDateChipSync === 'function') tlDateChipSync();
  if (typeof filterPlaceChips === 'function') filterPlaceChips('tlPlace');
  if (typeof scheduleSaveTlDraft === 'function') scheduleSaveTlDraft();
  if (typeof tlSheetMeasureHalf === 'function') tlSheetMeasureHalf();
}
async function tlAddFiles(files) {
  const list = [...files].filter(f => f && (f.type ? f.type.indexOf('image/') === 0
    : /\.(jpe?g|jpe|png|webp|heic|heif|gif|bmp|tiff?)$/i.test(f.name || '')));
  if (!list.length) return;
  const editing = tlEditActive();
  const keptCount = editing ? tlEditOrigPhotos.filter(p => !tlEditRemoved.has(p)).length : 0;
  const room = Math.max(0, 9 - (editing ? keptCount + tlEditAdded.length : pendingPhotos.length));
  if (!room) { toast('一条记录最多 9 张照片'); return; }
  if (list.length > room) toast('最多 9 张，多的先不处理');
  // 新增照片：先试读 EXIF 预填（编辑旧记录不动日期/地点；开关关闭时跳过）
  if (!editing) { try { await tlApplyPhotoExif(list.slice(0, room)); } catch (e) { console.warn('照片拍摄信息读取失败：', e); } }
  for (const file of list.slice(0, room)) {
    try {
      const out = await compressToTarget(file, { maxSide: 1600, targetBytes: 320 * 1024 });
      if (editing) tlEditAdded.push({ dataUrl: out.dataUrl, w: out.w, h: out.h });
      else pendingPhotos.push({ dataUrl: out.dataUrl, w: out.w, h: out.h });
      renderPendingPhotos();
      syncTlFabDot();
    } catch (err) { console.warn('照片处理失败：', err); toast('有照片读取失败，换一张试试'); }
  }
}
async function onPhotoChange(e) {
  const files = [...(e.target.files || [])]; e.target.value = '';
  if (!files.length) return;
  await tlAddFiles(files);
}
function removePendingPhoto(i) { pendingPhotos.splice(i, 1); pendingSwapIdx = -1; renderPendingPhotos(); syncTlFabDot(); }
function clearPhoto() { pendingPhotos = []; pendingSwapIdx = -1; renderPendingPhotos(); syncTlFabDot(); }
/* ---- 记录此刻输入区：自增高 / 字数角标 / 清除按钮 / 快捷短语 / 粘贴图片 ---- */
const TL_MAX_LEN = 888;
const TL_PLACEHOLDERS = ['今天有什么想记的？', '此刻在做什么？', '记录你们的点点滴滴…', '今天最想记住的一件事？'];
function tlTextAutoGrow() {
  const el = $('tlText'); if (!el) return;
  el.style.height = 'auto';
  const cap = Math.round(Math.min(window.innerHeight * 0.34, 260));
  el.style.height = Math.min(el.scrollHeight, cap) + 'px';
  el.style.overflowY = el.scrollHeight > cap ? 'auto' : 'hidden';
}
function updateTlCount() {
  const el = $('tlText'), cnt = $('tlTextCount'); if (!el || !cnt) return;
  const n = el.value.length;
  cnt.textContent = n + '/' + TL_MAX_LEN;
  cnt.classList.toggle('over', n >= TL_MAX_LEN - 20);
}
function tlSyncInputUI() {
  tlTextAutoGrow(); updateTlCount();
  const el = $('tlText'), btn = $('tlClear');
  if (el && btn) btn.style.display = el.value ? 'flex' : 'none';
  // 发布/保存按钮：空内容（无文字也无照片）时禁用，避免点下去白 toast 一次
  const add = $('tlAdd');
  if (add && !uploading) {
    const hasPhoto = tlEditActive()
      ? (tlEditOrigPhotos.filter(p => !tlEditRemoved.has(p)).length + tlEditAdded.length) > 0
      : pendingPhotos.length > 0;
    add.disabled = !(el && el.value.trim()) && !hasPhoto;
  }
}
function tlRotatePh() {
  const el = $('tlText'); if (!el || el.value) return;
  el.placeholder = TL_PLACEHOLDERS[Math.floor(Math.random() * TL_PLACEHOLDERS.length)];
}
function tlClearText() {
  const el = $('tlText'); if (!el) return;
  if (tlEditActive()) { // 编辑态只清文字和新加的照片，不动已有照片
    el.value = ''; tlEditAdded = []; renderPendingPhotos(); tlSyncInputUI(); el.focus(); return;
  }
  el.value = ''; clearTlDraft(); clearPhoto();
  tlSyncInputUI(); el.focus();
}
function tlInsertText(txt) {
  const el = $('tlText'); if (!el) return;
  const v = el.value;
  const p = el.selectionStart == null ? v.length : el.selectionStart;
  const e = el.selectionEnd == null ? p : el.selectionEnd;
  el.value = v.slice(0, p) + txt + v.slice(e);
  el.focus();
  const np = Math.min(p + txt.length, el.value.length);
  try { el.setSelectionRange(np, np); } catch (err) {}
  tlSyncInputUI(); scheduleSaveTlDraft();
}
/* ---- 发布：有照片时先插「发送中…」占位卡，成功后替换为正式记录；失败可单条重试 ---- */
let tlPendingJob = null;
function tlPendingSnippet(job) {
  const txt = (job.text || '').slice(0, 60);
  const ph = job.photos && job.photos.length ? `📷 ${job.photos.length} 张照片` : '';
  return esc(txt) + (txt && ph ? ' · ' : '') + esc(ph);
}
function tlRenderPending() {
  const box = $('tlPending'); if (!box) return;
  const job = tlPendingJob;
  if (!job) { box.innerHTML = ''; return; }
  const snippet = tlPendingSnippet(job);
  if (job.state === 'failed') {
    box.innerHTML = `<div class="tl-item tl-pending-card failed"><div class="meta"><span class="who">发送失败</span><span class="when">${esc(job.err || '上传没有成功')}</span></div><div class="text tl-pend-text">${snippet || '这条记录'}</div><div class="tl-pend-ops"><button type="button" class="btn small" onclick="tlRetryPending()">重试</button><button type="button" class="btn ghost small" onclick="tlDropPending()">忽略</button></div></div>`;
    return;
  }
  box.innerHTML = `<div class="tl-item tl-pending-card"><div class="meta"><span class="who">发送中…</span><span class="when">${esc('正在上传 ' + (job.photos || []).length + ' 张照片')}</span></div><div class="text tl-pend-text">${snippet}</div><div class="tl-pend-bar" aria-hidden="true"><i></i></div></div>`;
}
function tlDropPending() {
  if (uploading) { toast('正在上传，稍等一下…'); return; }
  tlPendingJob = null; tlRenderPending();
}
// 一条记录发布成功的公共收尾：清草稿、清待传、重置日期、写数据
function tlFinishPublish(job, paths) {
  tlPendingJob = null; tlRenderPending();
  tlNewId = job.id;
  const first = job.photos[0] || {};
  const place = (job.place || '').trim().slice(0, 50);
  if (place) rememberPlace(place);
  const rec = { id: job.id, author: myName(), text: job.text || `📷 分享了 ${paths.length} 张照片`, tag: job.tag, photo: paths[0] || '', photos: paths, date: job.date, time: hmOf(Date.now()), pw: first.w || 0, ph: first.h || 0 };
  if (place) rec.place = place;
  addListItem('timeline', rec);
  pendingPhotos = [];
  renderPendingPhotos();
  $('tlText').value = ''; $('tlPlace').value = ''; tlTag = '日常'; renderTlTagPicker();
  clearTlDraft();
  tlSyncInputUI();
  $('tlDate').value = fmtDay(new Date()); tlDateChipSync();
  heartFly();
  buzz(20); toast('已记录 ❤');
}
// 执行照片上传；失败保留占位卡（可重试），成功收尾
async function tlRunPendingUpload(job) {
  uploading = true; job.state = 'sending'; job.err = ''; tlPendingJob = job; tlRenderPending();
  if ($('tlAdd')) $('tlAdd').disabled = true;
  showUpload(`正在上传 1/${job.photos.length}…`);
  const paths = [];
  try {
    const slots = job.photos.map((ph, i) => ({ ph, i, path: `photos/${job.id}${i === 0 ? '' : '-' + i}.jpg` }));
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
    if (!uploadCancelled) slotPaths.forEach(v => { if (v) paths.push(v); });
    if (uploadCancelled) {
      paths.forEach(p => { if (Array.isArray(S.trash) && !S.trash.some(t => t.path === p)) S.trash.push({ id: uid(), path: p, at: Date.now(), updatedAt: Date.now() }); });
      if (paths.length) commit('trash');
      pendingPhotos = job.photos.slice();
      tlPendingJob = null; tlRenderPending();
      toast('已取消发布');
      return;
    }
    if (res && res.fail) {
      // 已成功的几张先回收，避免占着仓库空间成为孤儿文件
      slotPaths.forEach(p => { if (p && Array.isArray(S.trash) && !S.trash.some(t => t.path === p)) S.trash.push({ id: uid(), path: p, at: Date.now(), updatedAt: Date.now() }); });
      if (S.trash.length) commit('trash');
      pendingPhotos = job.photos.slice();
      job.state = 'failed'; job.err = `有 ${res.fail} 张照片上传失败`; tlRenderPending();
      toast(`有 ${res.fail} 张照片上传失败，点卡片重试 ♻️`);
      return;
    }
    tlFinishPublish(job, paths);
  } catch (e) {
    console.warn('发布上传失败：', e);
    pendingPhotos = job.photos.slice();
    job.state = 'failed'; job.err = '网络或上传异常，请稍后再试'; tlRenderPending();
    toast('照片上传失败，请检查网络，点卡片重试 ❌');
  } finally {
    uploading = false; if ($('tlAdd')) $('tlAdd').disabled = false; hideUpload();
  }
}
function tlRetryPending() {
  if (uploading) { toast('正在上传，稍等一下…'); return; }
  const job = tlPendingJob; if (!job || job.state !== 'failed') return;
  tlRunPendingUpload(job);
}
async function addTimeline() {
  if (uploading) return;
  const text = $('tlText').value.trim();
  if (!text && !pendingPhotos.length) { toast('写点什么或加张照片吧～'); return; }
  const job = { id: uid(), text, tag: tlTag, date: $('tlDate').value, place: ($('tlPlace').value || '').trim(), photos: pendingPhotos.slice(), state: 'sending', err: '' };
  if (job.photos.length) {
    tlComposeClose(); // 先关面板（内部会存草稿）；上传在后台跑，失败可恢复
    tlPendingJob = job; tlRenderPending();
    await tlRunPendingUpload(job);
    return;
  }
  tlComposeClose();
  tlPendingJob = null; tlRenderPending();
  tlFinishPublish(job, []);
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
function tlDraftSavedTip(txt) { const el = $('tlDraftSaved'); if (el) el.textContent = txt || ''; }
function tlHasDraft() {
  try { const d = JSON.parse(localStorage.getItem(TL_DRAFT_KEY) || 'null'); return !!(d && (d.text || '').trim()); } catch (e) { return false; }
}
// FAB 草稿小圆点：有未发完的文字草稿或待传照片时亮起
function syncTlFabDot() {
  const fab = $('fab'); if (!fab) return;
  let has = false;
  try { has = tlHasDraft() || (typeof pendingPhotos !== 'undefined' && pendingPhotos.length > 0); } catch (e) { has = false; }
  fab.classList.toggle('has-draft', !!has);
}
function saveTlDraft() {
  if (tlEditActive()) return; // 编辑内容不当新增草稿保存
  try {
    const text = $('tlText').value;
    if (!text.trim()) { localStorage.removeItem(TL_DRAFT_KEY); tlDraftSavedTip(''); syncTlFabDot(); return; }
    const at = Date.now();
    localStorage.setItem(TL_DRAFT_KEY, JSON.stringify({ text: text, tag: tlTag, date: $('tlDate').value, place: $('tlPlace') ? $('tlPlace').value : '', at: at }));
    tlDraftSavedTip('草稿已保存 · ' + hmOf(at));
    syncTlFabDot();
  } catch (e) {}
}
function scheduleSaveTlDraft() {
  if (tlEditActive()) return;
  clearTimeout(draftTimer); draftTimer = setTimeout(saveTlDraft, 300);
}
/* 草稿时长标签：恢复时告诉用户这份草稿放了多久（分钟/小时/天） */
function tlDraftAgo(at) {
  const ms = Date.now() - (Number(at) || 0);
  if (!(ms > 60000)) return '刚刚';
  if (ms < 3600000) return Math.floor(ms / 60000) + ' 分钟前';
  if (ms < 86400000) return Math.floor(ms / 3600000) + ' 小时前';
  if (ms < 7 * 86400000) return Math.floor(ms / 86400000) + ' 天前';
  return '';
}
function readTlDraft() {
  try {
    const d = JSON.parse(localStorage.getItem(TL_DRAFT_KEY) || 'null');
    if (!d || !(d.text || '').trim()) return null;
    const ago = tlDraftAgo(d.at);
    return { d: d, ago: ago, stale: !ago }; // 超过 7 天：不自动恢复，toast 里让用户自己点「恢复」
  } catch (e) { return null; }
}
function applyTlDraft(d) {
  $('tlText').value = d.text;
  if (d.date) $('tlDate').value = d.date;
  if (d.tag && allTags().includes(d.tag)) { tlTag = d.tag; renderTlTagPicker(); }
  if (d.place && $('tlPlace')) $('tlPlace').value = d.place;
  if (d.at) tlDraftSavedTip('草稿已保存 · ' + hmOf(d.at));
  tlSyncInputUI(); tlDateChipSync(); syncTlFabDot();
}
function clearTlDraft() { try { localStorage.removeItem(TL_DRAFT_KEY); } catch (e) {} tlDraftSavedTip(''); syncTlFabDot(); }
/* 退出编辑态后恢复「新增」表单：清空编辑内容，但保留新增草稿（在 localStorage）与新增待传照片 */
function tlResetComposeForAdd() {
  tlSetComposeMode('add');
  const t = $('tlText'); if (t) t.value = '';
  const p = $('tlPlace'); if (p) p.value = '';
  const d = $('tlDate'); if (d) d.value = fmtDay(new Date());
  const chips = $('tlPlaceChips'); if (chips) { chips.innerHTML = ''; chips.style.display = 'none'; }
  tlTag = '日常'; renderTlTagPicker();
  tlDraftSavedTip('');
  pendingSwapIdx = -1;
  tlSheetReset();
  if (typeof tlDateChipSync === 'function') tlDateChipSync();
  const chipRow = $('tlDateChipRow'); if (chipRow) chipRow.style.display = 'none';
  renderPendingPhotos();
  tlSyncInputUI();
}
/* 发布面板开关：FAB 唤起；点遮罩/发布完成关闭 */
function tlComposeOpen() {
  if (tlEditActive()) return;
  tlSetComposeMode('add');
  const draft = !$('tlText').value ? readTlDraft() : null;
  const restored = !!(draft && !draft.stale);
  if (restored) applyTlDraft(draft.d);
  // 日期残留守卫：面板日期在上次发布后重置为「当时的今天」，跨天后再次打开面板
  // 仍会显示昨天的日期——用户没注意就发布出去，记录落到昨天，列表顶部找不到
  // （2026-12-01 实测踩坑）。开面板时发现残留日期早于今天就重置为今天；
  // 有意补记旧事的人会在这里手动改日期，不受影响。
  const todayStr = fmtDay(new Date());
  if ($('tlDate').value && $('tlDate').value < todayStr && !$('tlText').value) {
    $('tlDate').value = todayStr;
  }
  tlSheetReset(); bindSheetGrab();
  tlRotatePh(); tlSyncInputUI();
  tlDateChipSync(); // 日期 chip 跟随（≠今天才显示并高亮）+ 工具条日期按钮
  // 草稿/预填带了地点就顺手出 chips 行，方便改选别的地方（展开地点字段）
  if ($('tlPlace') && $('tlPlace').value) { renderPlaceChips('tlPlace'); tlSheetTool('place', true); }
  $('tlComposeMask').classList.add('show');
  $('tlComposePanel').classList.add('show');
  if (restored) {
    toast(draft.ago === '刚刚' ? '已恢复草稿 ✏️' : '已恢复 ' + draft.ago + '的草稿 ✏️');
  } else if (draft && draft.stale) {
    // 超过 7 天的旧草稿不悄悄回填，给用户一个「恢复 / 不恢复」的选择
    setTimeout(() => toast('有一份较早的草稿', 6000, '恢复', () => {
      applyTlDraft(draft.d);
      if (draft.d.place && $('tlPlace')) { renderPlaceChips('tlPlace'); tlSheetTool('place', true); }
      toast('草稿已恢复 ✏️');
    }), 400);
  }
  // 等面板滑入完成再聚焦：避开 transition 期间的 --kb 抖动，也避免键盘推起时面板还在动画中
  setTimeout(() => { $('tlText').focus(); ensureVisibleInPanel('tlComposePanel'); }, 280);
  ovPush('compose');
}
/* 记录此刻 sheet：默认半屏 + 标签行展开；可上拉全屏（桌面可点），也支持跟手拖拽 */
let tlSheetHalfH = 0; // 半屏高度基准（拖到全屏后仍记得回半屏的目标）
let tlSheetDragEnd = 0; // 最近一次拖拽结束时刻（抑制松手后的误触 click）
let tlSheetMeasureTimer = 0;
function tlSheetFullH() {
  let kb = 0;
  try { kb = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--kb')) || 0; } catch (e) {}
  return Math.max(120, Math.round(window.innerHeight - kb));
}
/* 面板内容变化（如地点 chips 展开）后半屏高度会变，重新记一次基准 */
function tlSheetMeasureHalf() {
  const p = $('tlComposePanel'); if (!p) return;
  clearTimeout(tlSheetMeasureTimer);
  tlSheetMeasureTimer = setTimeout(() => {
    if (!p || p.classList.contains('full') || p.classList.contains('dragging') || !p.classList.contains('show')) return;
    tlSheetHalfH = Math.round(p.getBoundingClientRect().height);
  }, 160);
}
function tlSheetReset() {
  const p = $('tlComposePanel');
  if (p) {
    p.classList.remove('full', 'dragging');
    p.style.height = ''; p.style.maxHeight = ''; p.style.transform = ''; p.style.transition = '';
  }
  tlSheetHalfH = 0;
  tlExifUndo = null;
  tlExifLookupSeq++; // 面板重置：作废还在路上的地名反查
  const note = $('tlExifNote'); if (note) note.style.display = 'none';
  const tag = $('tlOptTag'), place = $('tlOptPlace');
  if (tag) tag.classList.add('on');
  if (place) place.classList.remove('on');
  const bt = $('tlToolTag'), bp = $('tlToolPlace');
  if (bt) bt.classList.add('on');
  if (bp) bp.classList.remove('on');
}
function tlSheetTool(kind, noFocus) {
  const tag = $('tlOptTag'), place = $('tlOptPlace');
  if (!tag || !place) return;
  const cur = tag.classList.contains('on') ? 'tag' : (place.classList.contains('on') ? 'place' : '');
  const next = cur === kind ? '' : kind; // 再点同一按钮收起
  tag.classList.toggle('on', next === 'tag');
  place.classList.toggle('on', next === 'place');
  const bt = $('tlToolTag'), bp = $('tlToolPlace');
  if (bt) bt.classList.toggle('on', next === 'tag');
  if (bp) bp.classList.toggle('on', next === 'place');
  if (next === 'place' && !noFocus) setTimeout(() => { const i = $('tlPlace'); if (i) i.focus(); }, 30);
  if (typeof tlSheetMeasureHalf === 'function') tlSheetMeasureHalf();
}
function tlPickPhoto() { const i = $('tlPhoto'); if (i) i.click(); }
function tlPickPhotoRaw() { const i = $('tlPhotoRaw'); if (i) i.click(); }
/* 底部 Sheet 跟手拖拽：
   - 半屏上拉 → 跟着手指长高；到顶后继续上拉有橡皮筋阻尼
   - 半屏下拉 → 整体跟着手指下移（超过一定距离后阻尼），松手按速度/距离吸附回半屏或关闭
   - 全屏下拉 → 收回到半屏；再往下过多可关闭
   - 拖柄或标题栏都能拖（标题栏上的按钮不触发）；拖柄仍可点击切换全屏（桌面）
   期间禁用 CSS 过渡，松手后再用同一套缓动吸附；键盘升降时底部用同段过渡（见 CSS bottom transition）。 */
function bindSheetGrab() {
  const panel = $('tlComposePanel');
  if (!panel) return;
  const grab = panel.querySelector('.tl-sheet-grab');
  const areas = [grab, panel.querySelector('.tl-sheet-head')].filter(Boolean);
  if (!areas.length) return;
  let st = null;
  const ptOf = (e) => (e.touches && e.touches[0]) ? e.touches[0] : null;
  const start = (e) => {
    if (e.target && e.target.closest && e.target.closest('button')) return;
    const t = ptOf(e); if (!t) return;
    const isFull = panel.classList.contains('full');
    const rectH = Math.round(panel.getBoundingClientRect().height);
    if (!isFull) tlSheetHalfH = rectH;
    const half = isFull ? (tlSheetHalfH || Math.round(tlSheetFullH() * 0.46)) : rectH;
    st = { y0: t.clientY, lastY: t.clientY, lastT: performance.now(), v: 0, full: isFull,
      halfH: half, fullH: tlSheetFullH(), h: rectH, ty: 0, dy: 0, moved: false };
    panel.classList.add('dragging');
    panel.style.transition = 'none';
    panel.style.maxHeight = 'none';
    panel.style.height = rectH + 'px';
    panel.style.transform = 'translateX(-50%) translateY(0px)';
  };
  const move = (e) => {
    if (!st) return;
    const t = ptOf(e); if (!t) return;
    const dy = t.clientY - st.y0;
    if (!st.moved && Math.abs(dy) < 4) return;
    st.moved = true;
    if (e.cancelable) e.preventDefault();
    const now = performance.now();
    const dt = now - st.lastT;
    if (dt > 0) { const v = (t.clientY - st.lastY) / dt; st.v = st.v * 0.35 + v * 0.65; st.lastY = t.clientY; st.lastT = now; }
    let h = st.h, ty = 0;
    const span = Math.max(1, st.fullH - st.halfH);
    if (!st.full) {
      if (dy < 0) { // 上拉：长高到全屏，超出部分橡皮筋
        const want = st.halfH - dy;
        h = Math.min(st.fullH, want);
        if (want > st.fullH) ty = -(want - st.fullH) * 0.22;
      } else { // 下拉：先完全跟手，之后阻尼
        h = st.halfH;
        const follow = Math.min(120, st.halfH * 0.3);
        ty = dy <= follow ? dy : follow + (dy - follow) * 0.32;
      }
    } else {
      if (dy > 0) { // 全屏下拉：先缩回半屏，再继续下拉关闭（阻尼）
        if (dy <= span) h = st.fullH - dy;
        else { h = st.halfH; ty = (dy - span) * 0.32; }
      } else { // 全屏上拉：橡皮筋
        h = st.fullH;
        ty = dy * 0.22;
      }
    }
    st.h = h; st.ty = ty; st.dy = dy;
    panel.style.height = h + 'px';
    panel.style.transform = 'translateX(-50%) translateY(' + ty + 'px)';
  };
  const finish = () => {
    if (!st) return;
    const s = st; st = null;
    panel.classList.remove('dragging');
    if (!s.moved) { // 没有真正拖动：还原样式（交给 click 处理）
      panel.style.transition = ''; panel.style.height = ''; panel.style.maxHeight = ''; panel.style.transform = '';
      return;
    }
    tlSheetDragEnd = Date.now();
    const span = Math.max(1, s.fullH - s.halfH);
    const v = s.v; // px/ms，正 = 向下
    let close = false, toFull = s.full;
    if (!s.full) {
      if (s.dy < 0) { // 上拉
        if (-s.dy > span * 0.25 || (-s.dy > 24 && v < -0.35)) toFull = true;
      } else if (s.dy > 0) { // 下拉 → 关闭或回弹
        const closeDist = Math.max(70, s.halfH * 0.26);
        if (s.dy > closeDist || (s.dy > 24 && v > 0.45)) close = true;
      }
    } else {
      const over = Math.max(0, s.dy - span);
      if (s.dy > 0 && (s.dy > span * 0.25 || over > 0 || v > 0.35)) {
        toFull = false;
        if ((v > 0.65 && over > 40) || over > 120) close = true;
      }
    }
    if (close) {
      panel.style.transition = ''; panel.style.height = ''; panel.style.maxHeight = ''; panel.style.transform = '';
      tlComposeClose();
      return;
    }
    // 从当前位置平滑吸附到目标（半屏/全屏都走显式高度，避免 auto 高度无法过渡）
    const targetH = toFull ? s.fullH : (s.halfH || Math.round(tlSheetFullH() * 0.46));
    panel.classList.toggle('full', toFull);
    panel.style.transition = 'none';
    panel.style.height = s.h + 'px';
    panel.style.transform = 'translateX(-50%) translateY(' + s.ty + 'px)';
    void panel.offsetHeight;
    panel.style.transition = '';
    panel.style.height = targetH + 'px';
    panel.style.transform = '';
    setTimeout(() => { panel.style.height = ''; panel.style.maxHeight = ''; panel.style.transform = ''; panel.style.transition = ''; }, 330);
    tlSheetHalfH = toFull ? s.halfH : targetH;
  };
  const cancel = () => { if (st) { st.moved = false; finish(); } };
  areas.forEach((area) => {
    if (area.dataset.sheetBound === '1') return;
    area.dataset.sheetBound = '1';
    area.addEventListener('touchstart', start, { passive: true });
    area.addEventListener('touchmove', move, { passive: false });
    area.addEventListener('touchend', finish, { passive: true });
    area.addEventListener('touchcancel', cancel, { passive: true });
  });
  if (grab && grab.dataset.sheetClick !== '1') {
    grab.dataset.sheetClick = '1';
    grab.addEventListener('click', () => {
      if (Date.now() - tlSheetDragEnd < 350) return;
      const toFull = !panel.classList.contains('full');
      const curH = Math.round(panel.getBoundingClientRect().height);
      if (toFull) tlSheetHalfH = curH; else tlSheetHalfH = tlSheetHalfH || curH;
      panel.classList.toggle('full', toFull);
      tlSheetMeasureHalf();
    });
  }
}
/* 面板内输入框聚焦后，若被键盘挡住则把面板内容滚到可见处。
   --kb 抬高已处理大部分场景，这里兜底「面板本身高于可视区」的情况（小屏 + 多行输入）。 */