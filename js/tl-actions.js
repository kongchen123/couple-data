
/* ================= 上传进度条（照片上传中可取消，跨页面常驻一点） ================= */
let uploadCancelled = false, uploadActive = false;
// 上传并发度固定为 1（串行）。
// 原因：GitHub Contents API 的 PUT 是「新建 commit + 推进分支 ref」，属于分支级写锁，
// 并发写同一分支会大量 409 冲突；实测并发 3 张时只有 1 张能成功，其余被静默丢弃。
// ghPut 内部另有 409/422 退避重试，作为网络抖动或跨设备同时上传时的兜底。
const UPLOAD_CONCURRENCY = 1;
async function uploadManyWithProgress(items, onOne, label) {
  const total = items.length;
  let done = 0, fail = 0, firstErr = null;
  const queue = items.slice();
  const worker = async () => {
    for (;;) {
      if (uploadCancelled) return;
      const item = queue.shift();
      if (!item) return;
      let tries = 0;
      const MAX_TRIES = 3;
      while (tries < MAX_TRIES) {
        try { await onOne(item); break; }
        catch (e) {
          tries++;
          console.warn('上传失败（第 ' + tries + ' 次）：', e);
          if (tries >= MAX_TRIES) { fail++; if (!firstErr) firstErr = e; }
          else await new Promise(res => setTimeout(res, 300 * tries));
        }
      }
      done++;
      if (typeof updateUpload === 'function') updateUpload(`${label || '正在上传'} ${done}/${total}${fail ? `（失败 ${fail}）` : ''}`);
    }
  };
  const workers = [];
  for (let i = 0; i < Math.min(UPLOAD_CONCURRENCY, total); i++) workers.push(worker());
  await Promise.all(workers);
  return { done, fail, firstErr, cancelled: uploadCancelled };
}
function showUpload(msg) { uploadCancelled = false; uploadActive = true; const t = $('uploadTxt'); if (t) t.textContent = msg; $('uploadBar') && $('uploadBar').classList.add('show'); }
function updateUpload(msg) { const t = $('uploadTxt'); if (t) t.textContent = msg; }
function hideUpload() { uploadActive = false; $('uploadBar') && $('uploadBar').classList.remove('show'); }
function cancelUpload() { if (!uploadActive) return; uploadCancelled = true; updateUpload('正在取消…'); }
/* ================= 时间线动作面板（长按 / ⋯）：编辑 / 复制 / 删除 ================= */
let lpTimer = null, lpFired = false; // 长按计时与触发标记
function openActionSheet(id) {
  const it = S.timeline.find(x => x.id === id && !x.deleted);
  if (!it) return;
  $('asTitle').textContent = (it.text || '📷 照片记录').slice(0, 30);
  $('asList').innerHTML =
    `<button class="as-item" onclick="tlEditOpen('${escJs(id)}')"><span class="ico">✏️</span>编辑内容</button>` +
    `<button class="as-item" onclick="asShare('${escJs(id)}')"><span class="ico">📤</span>分享这条</button>` +
    `<button class="as-item" onclick="tlCopy('${escJs(id)}')"><span class="ico">📋</span>复制文字</button>` +
    `<button class="as-item danger" onclick="asDel('${escJs(id)}')"><span class="ico">🗑</span>删除记录</button>`;
  $('asMask').classList.add('show');
  $('asPanel').classList.add('show');
  ovPush('sheet');
}
function closeActionSheet(e) {
  if (e && e.target && e.target.id !== 'asMask') return;
  $('asMask').classList.remove('show');
  $('asPanel').classList.remove('show');
  ovPop('sheet');
}
function asDel(id) { closeActionSheet(); delTimeline(id); }
function asShare(id) { closeActionSheet(); shareTl(id); }
/* 分享一条时间线记录（列表里直接分享，不必进编辑）：只分享这条的文案+日期+作者，不暴露全站 */
/* 分享一条时间线记录（列表里直接分享，不必进编辑）：
   有照片 → canvas 合成分享卡片图（照片 + 底部信息条：文案摘要/日期/地点/在一起天数），
   系统分享带图（navigator.share files）；不支持带图分享时退回灯箱让用户长按保存。
   无照片 → 纯文本分享（原行为）。只分享用户主动选的这一条，不暴露全站。 */
function shareTl(id) {
  const it = S.timeline.find(x => x.id === id && !x.deleted);
  if (!it) { toast('这条记录不存在了'); return; }
  const photos = itemPhotos(it);
  const text = (it.text || '').trim() || (photos.length ? `📷 分享了 ${photos.length} 张照片` : (it.tag || ''));
  if (!text) { toast('这条记录还没有内容'); return; }
  const author = it.author ? `${it.author} · ` : '';
  buzz(15);
  const plain = `${author}${text}\n\n— ${it.date || '未注明日期'} · 第 ${annDays()} 天`;
  if (!photos.length) { shareText(plain); return; }
  shareCard(it, photos, plain);
}

/* ---- 分享卡片合成（canvas，1080 宽输出） ---- */
const SHARE_CARD_W = 1080;          // 输出宽度：朋友圈/微信大图的标准档
const SHARE_INFO_H = 260;           // 底部信息条高度
const SHARE_TEXT_MAX = 24;          // 卡片上文案最多显示字符（超出截断，完整文案在分享 text 里）

// 单行文字绘制：font/color 由参数给；返回使用后的 y（调用方在此基础上排下一行）
function scDrawLine(ctx, txt, x, y, color, font) {
  ctx.fillStyle = color; ctx.font = font;
  ctx.fillText(txt, x, y);
  return y;
}

// 照片居中裁剪绘制（cover 模式，画满目标区域，不留白边）
function scDrawCover(ctx, img, x, y, w, h) {
  const ir = img.width / img.height, tr = w / h;
  let sw = img.width, sh = img.height, sx = 0, sy = 0;
  if (ir > tr) { sw = img.height * tr; sx = (img.width - sw) / 2; }
  else { sh = img.width / tr; sy = (img.height - sh) / 2; }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

// 单张照片加载（getPhotoCached → Image 解码），失败返回 null 而不抛
async function scLoadImg(photoPath) {
  try {
    const url = await getPhotoCached(photoPath);
    if (!url) return null;
    return await new Promise((resolve) => {
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => resolve(null);
      im.src = url;
    });
  } catch (e) { return null; }
}

async function shareCard(it, photos, plain) {
  toast('正在生成分享卡片…');
  // 并行取图；某张失败就跳过它，全失败才降级纯文本
  const imgs = (await Promise.all(photos.slice(0, 4).map(scLoadImg))).filter(Boolean);
  if (!imgs.length) { shareText(plain); return; }
  const n = imgs.length;
  // 照片区高度：单图按比例夹在 [1:1, 4:5]；多图固定方形网格区
  const ph = n === 1
    ? Math.min(Math.max(SHARE_CARD_W, Math.round(SHARE_CARD_W * 1.25 * (imgs[0].height / imgs[0].width))), Math.round(SHARE_CARD_W * 1.25))
    : SHARE_CARD_W;
  const H = ph + SHARE_INFO_H;
  const cv = document.createElement('canvas');
  cv.width = SHARE_CARD_W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff7f9';
  ctx.fillRect(0, 0, SHARE_CARD_W, H);
  // ---- 照片区：1 图全幅 cover；2 图左右对分；3 图上大下二；4 图田字格 ----
  const GAP = 6; // 拼版白缝
  if (n === 1) {
    scDrawCover(ctx, imgs[0], 0, 0, SHARE_CARD_W, ph);
  } else if (n === 2) {
    const w2 = Math.round((SHARE_CARD_W - GAP) / 2);
    scDrawCover(ctx, imgs[0], 0, 0, w2, ph);
    scDrawCover(ctx, imgs[1], w2 + GAP, 0, w2, ph);
  } else if (n === 3) {
    const topH = Math.round((ph - GAP) / 2);
    const botH = ph - GAP - topH;
    const w2 = Math.round((SHARE_CARD_W - GAP) / 2);
    scDrawCover(ctx, imgs[0], 0, 0, SHARE_CARD_W, topH);
    scDrawCover(ctx, imgs[1], 0, topH + GAP, w2, botH);
    scDrawCover(ctx, imgs[2], w2 + GAP, topH + GAP, w2, botH);
  } else {
    const w2 = Math.round((SHARE_CARD_W - GAP) / 2);
    const h2 = Math.round((ph - GAP) / 2);
    const pos = [[0, 0], [w2 + GAP, 0], [0, h2 + GAP], [w2 + GAP, h2 + GAP]];
    imgs.forEach((im, i) => scDrawCover(ctx, im, pos[i][0], pos[i][1], w2, h2));
  }
  // 照片区→信息条过渡阴影
  const grad = ctx.createLinearGradient(0, ph - 60, 0, ph);
  grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(0,0,0,.18)');
  ctx.fillStyle = grad; ctx.fillRect(0, ph - 60, SHARE_CARD_W, 60);
  // 信息条：文案摘要 + 信息行（多图且无文字时摘要位显示张数）
  ctx.fillStyle = '#fff7f9'; ctx.fillRect(0, ph, SHARE_CARD_W, SHARE_INFO_H);
  const t = (it.text || '').replace(/\s+/g, ' ').trim();
  const short = t.length > SHARE_TEXT_MAX ? t.slice(0, SHARE_TEXT_MAX) + '…' : (t || (n > 1 ? `📷 ${n} 张照片` : ''));
  let y = scDrawLine(ctx, short, 64, ph + 86, '#4a3b40', '600 46px -apple-system, sans-serif');
  const bits = [];
  if (it.date) bits.push(it.date.replace(/-/g, '.'));
  if (it.place) bits.push('📍' + it.place);
  bits.push(`第 ${annDays()} 天`);
  y = scDrawLine(ctx, bits.join(' · '), 64, y + 62, '#a0878f', '36px -apple-system, sans-serif');
  // 部分图加载失败时注明（如 4 张里只成功 2 张，避免误导「只发了 2 张」）
  if (n < photos.length) {
    ctx.fillStyle = '#a0878f'; ctx.font = '30px -apple-system, sans-serif';
    ctx.fillText(`📷 共 ${photos.length} 张`, 64, y + 46);
  }
  const dataUrl = cv.toDataURL('image/jpeg', 0.92);
  const blob = dataUrlToBlob(dataUrl);
  if (!blob) { shareText(plain); return; }
  const file = new File([blob], 'share-card.jpg', { type: 'image/jpeg' });
  // 系统分享带图；不支持 files 时退回灯箱展示（用户长按/右键保存）
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text: plain, title: '情侣小站' });
      buzz(15);
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return; // 用户取消
      // 带图分享失败：落到下面灯箱兜底
    }
  }
  openDataUrlPreview(dataUrl, '分享卡片已生成：长按或右键保存图片');
}
async function tlCopy(id) {
  const it = S.timeline.find(x => x.id === id && !x.deleted);
  closeActionSheet();
  if (!it || !it.text) { toast('这条记录没有文字'); return; }
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) await navigator.clipboard.writeText(it.text);
    else throw new Error('no clipboard');
    toast('已复制 📋');
  } catch (e) {
    // 兜底：临时 textarea + execCommand（部分 WebView 没有 async 剪贴板）
    const ta = document.createElement('textarea');
    ta.value = it.text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('已复制 📋'); } catch (e2) { toast('复制失败，请手动长按选择'); }
    document.body.removeChild(ta);
  }
}
/* ---- 编辑面板：改文字 / 改日期，保存走统一 commit（时间戳更新，双端合并安全） ---- */
let tlEditId = null, tlEditTag = '';
let tlEditOrigPhotos = [], tlEditAdded = [], tlEditRemoved = new Set();
function renderTlEditTagPicker() {
  const tags = allTags();
  $('tlEditTagPicker').innerHTML = tags.map(t => `<button class="chip ${tlEditTag === t ? 'on' : ''}" data-tag="${esc(t)}" onclick="pickTlEditTag(this.dataset.tag)">${esc(t)}</button>`).join('');
}
function pickTlEditTag(t) { tlEditTag = t; renderTlEditTagPicker(); }
function renderTlEditPreview() {
  const box = $('tlEditPreview'); if (!box) return;
  const kept = tlEditOrigPhotos.filter(p => !tlEditRemoved.has(p));
  const total = kept.length + tlEditAdded.length;
  box.classList.toggle('show', total > 0);
  box.innerHTML = kept.map((p, i) =>
    `<div class="thumb" data-photo="${esc(p)}" onclick="openEditPreviewOrig('${escJs(p)}',${i})"><img alt="已有照片 ${i + 1}">` +
      `<span class="ord">${i + 1}</span><button class="x" onclick="event.stopPropagation();tlEditRemoveOrig(this)" aria-label="移除这张">✕</button></div>`
  ).join('') + tlEditAdded.map((x, i) =>
    `<div class="thumb" onclick="openEditPreviewAdded(${i})"><img src="${x.dataUrl}" alt="新照片 ${i + 1}">` +
      `<span class="ord">${kept.length + i + 1}</span><button class="x" onclick="event.stopPropagation();tlEditRemoveAdded(${i})" aria-label="移除这张">✕</button></div>`
  ).join('');
  box.querySelectorAll('.thumb[data-photo]').forEach(async el => {
    const url = await getPhotoThumb(el.getAttribute('data-photo')); // 面板里的预览用缩略图就够
    const img = el.querySelector('img'); if (img && url) img.src = url;
  });
}
function openEditPreviewOrig(path, i) {
  const kept = tlEditOrigPhotos.filter(p => !tlEditRemoved.has(p));
  // 已有照片走正常的灯箱（支持左右滑切换），序号对齐全量
  const items = kept.map(p => ({ photo: p }));
  const addedItems = tlEditAdded.map(x => ({ photo: '', _dataUrl: x.dataUrl }));
  const all = items.concat(addedItems);
  if (items.length) openLightbox(all, i);
  else getPhotoCached(path).then(url => { if (url) openDataUrlPreview(url, '照片 ' + (i + 1)); });
}
function openEditPreviewAdded(i) {
  const x = tlEditAdded[i]; if (!x) return;
  const kept = tlEditOrigPhotos.filter(p => !tlEditRemoved.has(p));
  openDataUrlPreview(x.dataUrl, '照片 ' + (kept.length + i + 1) + ' / ' + (kept.length + tlEditAdded.length));
}
function tlEditRemoveOrig(btn) {
  const p = btn && btn.parentElement && btn.parentElement.getAttribute('data-photo');
  if (p) { tlEditRemoved.add(p); renderTlEditPreview(); }
}
function tlEditRemoveAdded(i) { tlEditAdded.splice(i, 1); renderTlEditPreview(); }
function tlEditOpen(id) {
  const it = S.timeline.find(x => x.id === id && !x.deleted);
  if (!it) return;
  closeActionSheet();
  tlEditId = id;
  tlEditTag = it.tag || '日常';
  tlEditOrigPhotos = itemPhotos(it);
  tlEditAdded = []; tlEditRemoved = new Set();
  $('tlEditText').value = it.text || '';
  $('tlEditPlace').value = it.place || '';
  $('tlEditDate').value = it.date || fmtDay(new Date());
  renderTlEditPreview();
  renderTlEditTagPicker();
  $('tlEditMask').classList.add('show');
  $('tlEditPanel').classList.add('show');
  ovPush('edit');
}
function tlEditClose(e) {
  if (e && e.target && e.target.id !== 'tlEditMask') return;
  $('tlEditMask').classList.remove('show');
  $('tlEditPanel').classList.remove('show');
  tlEditId = null; tlEditOrigPhotos = []; tlEditAdded = []; tlEditRemoved = new Set();
  ovPop('edit');
}
/* 编辑面板内的分享：直接复用列表分享逻辑（用编辑中的最新文案） */
function shareTlEdit() {
  if (!tlEditId) return;
  const it = S.timeline.find(x => x.id === tlEditId && !x.deleted);
  if (!it) { toast('这条记录不存在了'); return; }
  const text = $('tlEditText').value.trim();
  const photos = tlEditOrigPhotos.filter(p => !tlEditRemoved.has(p)).length + tlEditAdded.length;
  const body = text || (photos ? `📷 分享了 ${photos} 张照片` : (tlEditTag || ''));
  if (!body) { toast('这条记录还没有内容，先写点什么吧'); return; }
  const date = $('tlEditDate').value || it.date || '';
  const author = it.author ? `${it.author} · ` : '';
  buzz(15);
  shareText(`${author}${body}\n\n— ${date || '未注明日期'} · 第 ${annDays()} 天`);
}
/* 分享恋爱天数（首页长按天数触发）：不带具体日期，只带天数，私密性更好 */
function shareAnniversary() {
  const ann = S.anniversary;
  if (!ann) { toast('先在「设置」里填上在一起的日子'); return; }
  const n = Math.max(0, diffDays(fmtDay(new Date()), ann));
  const a = S.name1 || '我', b = S.name2 || 'TA';
  shareText(`${a} ♥ ${b} · 第 ${n} 天`);
}
function annDays() {
  const ann = S.anniversary;
  return ann ? Math.max(0, diffDays(fmtDay(new Date()), ann)) : 0;
}
/* 天数分享入口：移动端长按 480ms，桌面右键；位移 >10px 取消（让位给滚动） */
(function bindDaysShare() {
  const el = document.getElementById('hDaysWrap');
  if (!el) return;
  let t = null, sx = 0, sy = 0, holdAt = 0;
  el.addEventListener('touchstart', e => {
    sx = e.touches[0].clientX; sy = e.touches[0].clientY;
    t = setTimeout(() => { t = null; holdAt = Date.now(); buzz(15); shareAnniversary(); }, 480);
  }, { passive: true });
  el.addEventListener('touchmove', e => {
    if (Math.abs(e.touches[0].clientX - sx) > 10 || Math.abs(e.touches[0].clientY - sy) > 10) { if (t) clearTimeout(t); t = null; }
  }, { passive: true });
  el.addEventListener('touchend', () => { if (t) clearTimeout(t); t = null; });
  el.addEventListener('contextmenu', e => { e.preventDefault(); shareAnniversary(); });
  // 短按天数 → 直接去「我们」分区改在一起的日子；长按分享后松手触发的 click 要忽略
  el.addEventListener('click', () => { if (Date.now() - holdAt < 700) return; openWhoSettings(); });
})();