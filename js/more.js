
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
  let t = null, sx = 0, sy = 0;
  el.addEventListener('touchstart', e => {
    sx = e.touches[0].clientX; sy = e.touches[0].clientY;
    t = setTimeout(() => { t = null; buzz(15); shareAnniversary(); }, 480);
  }, { passive: true });
  el.addEventListener('touchmove', e => {
    if (Math.abs(e.touches[0].clientX - sx) > 10 || Math.abs(e.touches[0].clientY - sy) > 10) { if (t) clearTimeout(t); t = null; }
  }, { passive: true });
  el.addEventListener('touchend', () => { if (t) clearTimeout(t); t = null; });
  el.addEventListener('contextmenu', e => { e.preventDefault(); shareAnniversary(); });
})();
/* ================= 年度小结：纯本地统计，不写库 ================= */
/* 年度小结分享卡片：renderSummary 每次渲染时把统计结果暂存到 SUM_STATS，
   点「生成分享图」时用它画 canvas（不重新统计，保证看到的=分享出去的） */
let SUM_STATS = null;
function renderSummary() {
  const root = $('sumRoot');
  if (!root) return;
  const now = new Date(), Y = now.getFullYear();
  const inYear = (d) => d >= `${Y}-01-01` && d <= `${Y}-12-31`;
  const tl = (S.timeline || []).filter(x => !x.deleted);
  const voices = (S.voices || []).filter(x => !x.deleted);
  const wall = (S.wall || []).filter(x => !x.deleted);
  const caps = (S.capsules || []).filter(x => !x.deleted);
  const wishes = (S.wishes || []).filter(x => !x.deleted);
  // 时间线：按记录内的 date 字段归年；没有 date 的按 createdAt
  const tlY = tl.filter(t => inYear(t.date) || (!t.date && t.createdAt && inYear(fmtDay(new Date(t.createdAt)))));
  const vY = voices.filter(v => v.createdAt && inYear(fmtDay(new Date(v.createdAt))));
  const wY = wall.filter(p => p.createdAt && inYear(fmtDay(new Date(p.createdAt))));
  const cY = caps.filter(c => c.unlockAt && inYear(c.unlockAt));
  const wshY = wishes.filter(w => w.createdAt && inYear(fmtDay(new Date(w.createdAt))));
  // 连续记录天数：按 date 排序后的最长连续段（同一天多条算一天）
  const daySet = new Set(tlY.map(t => t.date).filter(Boolean));
  let maxStreak = 0, cur = 0, prev = null;
  const sortedDays = [...daySet].sort();
  for (const d of sortedDays) {
    const dt = parseDay(d).getTime();
    if (prev !== null && dt - prev === 86400000) cur++;
    else cur = 1;
    prev = dt;
    if (cur > maxStreak) maxStreak = cur;
  }
  // 标签分布：全年最多用到的前 3 个
  const tagCount = {};
  tlY.forEach(t => { const tg = t.tag || '日常'; tagCount[tg] = (tagCount[tg] || 0) + 1; });
  const topTags = Object.entries(tagCount).sort((a, b) => b[1] - a[1]).slice(0, 3);
  // 去过的地方：按出现次数排序（同一地点多次出现 = 常去），取前 8 个
  const placeCount = {};
  tlY.forEach(t => { const pl = (t.place || '').trim(); if (pl) placeCount[pl] = (placeCount[pl] || 0) + 1; });
  const topPlaces = Object.entries(placeCount).sort((x, y) => y[1] - x[1]).slice(0, 8);
  // 语音总时长
  const vSec = vY.reduce((s, v) => s + (Number(v.duration) || 0), 0);
  const vStr = vSec >= 60 ? `${Math.floor(vSec / 60)} 分 ${Math.round(vSec % 60)} 秒` : `${Math.round(vSec)} 秒`;
  // 首末一条（按 date 排序）
  const withDate = tlY.filter(t => t.date);
  const first = withDate.length ? withDate.sort((a, b) => a.date < b.date ? -1 : 1)[0] : null;
  const last = withDate.length ? withDate.sort((a, b) => a.date > b.date ? -1 : 1)[0] : null;
  const total = annDays(); // 总天数（不分年）
  const a = S.name1 || '我', b = S.name2 || 'TA';
  SUM_STATS = { Y, a, b, records: tlY.length, streak: maxStreak, total,
    voices: vY.length, voiceStr: vStr, wall: wY.length, caps: cY.length,
    wishDone: wshY.filter(w => w.done).length, wishNew: wshY.length,
    tags: topTags, places: topPlaces };
  root.innerHTML = `
  <div class="sum-head">
    <div class="sum-yr">${a} ♥ ${b} · ${Y} 年度小结</div>
    <div class="sum-big">${tlY.length} 条记录</div>
    <div class="sum-sub">最长连续 ${maxStreak} 天 · 我们在一起的总天数第 ${total} 天</div>
    <button class="sum-share-btn" onclick="shareSummary()">📸 生成分享图</button>
  </div>
  <div class="sum-grid">
    <div class="sum-cell"><div class="sc-num">${vY.length}<small>段</small></div><div class="sc-lab">语音留言 · 共 ${vStr}</div></div>
    <div class="sum-cell"><div class="sc-num">${wY.length}<small>张</small></div><div class="sc-lab">照片墙新增</div></div>
    <div class="sum-cell"><div class="sc-num">${cY.length}<small>封</small></div><div class="sc-lab">时间胶囊（本年到期）</div></div>
    <div class="sum-cell"><div class="sc-num">${wshY.filter(w => w.done).length}<small>/ ${wshY.length}</small></div><div class="sc-lab">心愿完成 / 新增</div></div>
  </div>
  ${topTags.length ? `<div class="sum-card"><h3>今年最常用的标签</h3>${topTags.map(([t, n]) => `<span class="chip on" style="margin:0 6px 4px 0">${esc(t)} ×${n}</span>`).join('')}</div>` : ''}
  ${topPlaces.length ? `<div class="sum-card"><h3>今年一起去过的地方 · ${topPlaces.length} 个</h3>${topPlaces.map(([pl, n]) => `<span class="chip on" style="margin:0 6px 4px 0">📍${esc(pl)}${n > 1 ? ' ×' + n : ''}</span>`).join('')}</div>` : ''}
  ${first || last ? `<div class="sum-card"><h3>这一年的两端</h3>${first ? `<div class="sum-quote">${esc(first.text || (itemPhotos(first).length ? `📷 ${itemPhotos(first).length} 张照片` : '（无文字）'))}<span class="sq-when">${esc(first.date)} · ${esc(first.author || '')} 写下</span></div>` : ''}${last && last.id !== first.id ? `<div class="sum-quote">${esc(last.text || (itemPhotos(last).length ? `📷 ${itemPhotos(last).length} 张照片` : '（无文字）'))}<span class="sq-when">${esc(last.date)} · ${esc(last.author || '')} 写下</span></div>` : ''}</div>` : ''}
  ${tlY.length || vY.length || wY.length ? '' : `<div class="sum-empty"><span class="se-ico">🌱</span>${Y} 年还没有记录。<br>从今天开始，一起把这一年填满吧。</div>`}`;
}
/* ---- 年度小结分享卡片：纯 canvas 绘制（无照片依赖，离线可生成） ---- */
async function shareSummary() {
  if (!SUM_STATS) { toast('先打开年度小结页'); return; }
  const st = SUM_STATS;
  toast('正在生成年度分享图…');
  const W = 1080, H = 1440;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  // 背景：粉色渐变（与主题 hero-grad 同系）
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#ff8fa8'); bg.addColorStop(0.6, '#f5577f'); bg.addColorStop(1, '#e9407a');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  // 装饰爱心（淡白，随机分布，固定种子避免每次生成不同）
  let seed = st.Y * 7919;
  const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
  ctx.globalAlpha = 0.12; ctx.fillStyle = '#fff';
  for (let i = 0; i < 14; i++) {
    const x = rnd() * W, y = rnd() * H * 0.55, s = 26 + rnd() * 46;
    ctx.font = s + 'px sans-serif';
    ctx.fillText('♥', x, y);
  }
  ctx.globalAlpha = 1;
  // 标题区
  let y = scDrawLine(ctx, `${st.a} ♥ ${st.b}`, 84, 170, '#fff', '700 64px -apple-system, sans-serif');
  y = scDrawLine(ctx, `${st.Y} 年度小结`, 84, y + 96, 'rgba(255,255,255,.92)', '600 46px -apple-system, sans-serif');
  // 大数字
  y = scDrawLine(ctx, String(st.records), 84, y + 190, '#fff', '800 200px -apple-system, sans-serif');
  const rw = ctx.measureText(String(st.records)).width;
  ctx.font = '44px -apple-system, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,.92)';
  ctx.fillText(' 条记录', 84 + rw + 16, y - 14);
  y = scDrawLine(ctx, `最长连续 ${st.streak} 天 · 在一起第 ${st.total} 天`, 84, y + 64, 'rgba(255,255,255,.85)', '36px -apple-system, sans-serif');
  // 统计卡：白色半透明圆角面板
  const px = 84, pw = W - 168, py = y + 40;
  const rows = [
    ['🎙', `语音留言 ${st.voices} 段 · 共 ${st.voiceStr}`],
    ['📷', `照片墙新增 ${st.wall} 张`],
    ['⏳', `时间胶囊 ${st.caps} 封到期`],
    ['💫', `心愿完成 ${st.wishDone} / 新增 ${st.wishNew}`],
  ];
  const phh = rows.length * 92 + 40;
  ctx.fillStyle = 'rgba(255,255,255,.18)';
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(px, py, pw, phh, 24); else ctx.rect(px, py, pw, phh);
  ctx.fill();
  let ry = py + 62;
  rows.forEach(r => {
    ctx.font = '40px -apple-system, sans-serif';
    ctx.fillStyle = '#fff'; ctx.fillText(r[0], px + 36, ry);
    ctx.font = '38px -apple-system, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,.95)'; ctx.fillText(r[1], px + 110, ry);
    ry += 92;
  });
  // 地点行（有才画）
  let sy = py + phh + 56;
  if (st.places.length) {
    const placeStr = st.places.slice(0, 4).map(p => p[0] + (p[1] > 1 ? '×' + p[1] : '')).join(' · ');
    sy = scDrawLine(ctx, `📍 今年去过 ${st.places.length} 个地方`, px, sy, '#fff', '600 38px -apple-system, sans-serif');
    scDrawLine(ctx, placeStr, px, sy + 56, 'rgba(255,255,255,.85)', '34px -apple-system, sans-serif');
  }
  // 底部落款
  scDrawLine(ctx, '— 记录于情侣小站 —', W / 2 - 190, H - 70, 'rgba(255,255,255,.75)', '30px -apple-system, sans-serif');
  const dataUrl = cv.toDataURL('image/jpeg', 0.92);
  const blob = dataUrlToBlob(dataUrl);
  if (!blob) { toast('生成失败，请重试'); return; }
  const file = new File([blob], `annual-${st.Y}.jpg`, { type: 'image/jpeg' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text: `${st.a} ♥ ${st.b} 的 ${st.Y}：${st.records} 条记录，最长连续 ${st.streak} 天 ❤`, title: '年度小结' });
      buzz(15);
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
  }
  openDataUrlPreview(dataUrl, '年度分享图已生成：长按或右键保存');
}
/* ================= 回收站（最近删除） =================
   删除一律是打墓碑（deleted=true）且保留 30 天，所以回收站不另建数据结构，
   直接扫各列表里的墓碑。恢复 = 墓碑反标记，与「5 秒撤销」完全同一条路径。 */
const BIN_KEYS = [
  { k: 'timeline', label: '时间线', ico: '📖', text: (x) => x.text || (itemPhotos(x).length ? `📷 ${itemPhotos(x).length} 张照片` : '（无文字）'), who: (x) => x.author, when: (x) => x.date || fmtTs(x.createdAt) },
  { k: 'wishes', label: '心愿', ico: '💫', text: (x) => x.text || '（未填写）', who: () => '', when: (x) => fmtTs(x.createdAt) },
  { k: 'voices', label: '语音', ico: '🎙', text: (x) => `语音留言 ${fmtSec(x.duration || 0)}`, who: (x) => x.by, when: (x) => fmtTs(x.createdAt) },
  { k: 'capsules', label: '时间胶囊', ico: '⏳', text: (x) => x.text || '（未填写）', who: (x) => x.author, when: (x) => x.unlockAt || fmtTs(x.createdAt) },
  { k: 'wall', label: '照片墙', ico: '📷', text: () => '一张照片', who: () => '', when: (x) => fmtTs(x.createdAt) },
  { k: 'periods', label: '经期记录', ico: '🌹', text: (x) => `${x.start || '?'} ~ ${x.end || '进行中'}`, who: () => '', when: (x) => x.start || fmtTs(x.createdAt) },
  { k: 'customDays', label: '纪念日', ico: '🎂', text: (x) => x.name || '（未命名）', who: () => '', when: (x) => x.date || fmtTs(x.createdAt) },
];
// 扫出所有还在 30 天窗口内的墓碑，按删除时间倒序
function binItems() {
  const now = Date.now(), out = [];
  BIN_KEYS.forEach(g => {
    (S[g.k] || []).forEach(x => {
      if (!x || x.deleted !== true) return;
      const age = now - (x.updatedAt || 0);
      if (age >= TOMB_TTL) return; // 已过保留期，等 pruneTombstones 清掉
      out.push({ key: g.k, g, item: x, age, leftMs: TOMB_TTL - age });
    });
  });
  out.sort((a, b) => (b.item.updatedAt || 0) - (a.item.updatedAt || 0));
  return out;
}
function fmtLeft(ms) {
  const d = Math.floor(ms / 86400000), h = Math.floor((ms % 86400000) / 3600000);
  if (d >= 1) return `剩 ${d} 天`;
  if (h >= 1) return `剩 ${h} 小时`;
  return '即将清掉';
}
function fmtAgo(ms) {
  const m = Math.floor(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
  if (d >= 1) return `${d} 天前删除`;
  if (h >= 1) return `${h} 小时前删除`;
  if (m >= 1) return `${m} 分钟前删除`;
  return '刚刚删除';
}
function renderBin() {
  const root = $('binRoot');
  if (!root) return;
  const list = binItems();
  if (!list.length) {
    root.innerHTML = `<div class="card"><div class="bin-empty"><span class="be-ico">🍃</span>回收站是空的。<br><span style="font-size:12px;color:var(--text-faint)">删除的记录会在这里保留 30 天，随时可以恢复</span></div></div>`;
    return;
  }
  // 按列表分组（保持 BIN_KEYS 顺序）
  const groups = BIN_KEYS.map(g => ({ g, rows: list.filter(x => x.key === g.k) })).filter(x => x.rows.length);
  const html = groups.map(({ g, rows }) => `
    <div class="bin-group">
      <h3>${g.ico} ${g.label}<span class="bg-n">${rows.length}</span></h3>
      ${rows.map(r => {
        const x = r.item;
        const photos = (r.key === 'timeline') ? itemPhotos(x) : [];
        const media = photos.length
          ? `<div class="bi-media"><img data-photo="${esc(photos[0])}" alt="" loading="lazy" decoding="async"><span>${photos.length} 张照片</span></div>`
          : (r.key === 'wall' && x.photo ? `<div class="bi-media"><img data-photo="${esc(x.photo)}" alt="" loading="lazy" decoding="async"><span>1 张照片</span></div>` : '');
        return `<div class="bin-item">
          <div class="bi-top">
            ${g.who(x) ? `<span class="bi-who">${esc(g.who(x))}</span>` : ''}
            <span class="bi-when">${esc(g.when(x))}</span>
            <span class="bi-del" title="${esc(fmtAgo(r.age))}">${esc(fmtLeft(r.leftMs))}</span>
          </div>
          <div class="bi-text clamp2">${esc(g.text(x))}</div>
          ${media}
          <div class="bi-act">
            <button class="ba-restore" onclick="restoreBinItem('${escJs(r.key)}','${escJs(x.id)}')">↩ 恢复</button>
            <button class="ba-purge" onclick="purgeBinItem('${escJs(r.key)}','${escJs(x.id)}')">彻底删除</button>
          </div>
        </div>`;
      }).join('')}
    </div>`).join('');
  root.innerHTML = html +
    `<div class="card"><div class="bin-tip">删除的内容在这里保留 30 天（照片另按 3 天宽限回收）。恢复后会重新同步到另一台设备。</div>
     <div class="bin-foot"><button class="btn ghost small danger" onclick="askEmptyBin()">清空回收站</button></div></div>`;
  // 缩略图按需从缓存/云端取（只取快进视口的）
  observePhotos(root);
}
// 恢复一条：墓碑反标记 + 把照片移出回收队列（否则 3 天后被当孤儿删掉）
function restoreBinItem(key, id) {
  const arr = S[key];
  if (!Array.isArray(arr)) return;
  const it = arr.find(x => x && x.id === id && x.deleted === true);
  if (!it) { toast('这条已经不在回收站了'); renderBin(); return; }
  touch(it); it.deleted = false;
  // 照片重新归位：从孤儿队列里移除
  if (Array.isArray(S.trash)) {
    const keep = new Set(key === 'timeline' ? itemPhotos(it) : (key === 'wall' && it.photo ? [it.photo] : []));
    if (keep.size) S.trash = S.trash.filter(t => !keep.has(t.path));
  }
  if (key === 'timeline') restoreItemReactions(id);
  if (key === 'voices' && it.audio) voiceStore.del(it.audio); // 清掉本地缓存，下次按需重下
  if (key === 'timeline' && tlIncrementalInsert(it)) tlSkipRender = 1;
  commit(key, 'trash');
  buzz(20);
  toast('已恢复 ✅');
  renderBin();
}
// 彻底删除一条：从数组里真的摘掉（不再等 30 天），照片立即进孤儿队列
function purgeBinItem(key, id) {
  askConfirm('彻底删除后无法恢复，确定吗？', () => {
    const arr = S[key];
    if (!Array.isArray(arr)) return;
    const idx = arr.findIndex(x => x && x.id === id && x.deleted === true);
    if (idx < 0) { toast('这条已经不在回收站了'); renderBin(); return; }
    const it = arr[idx];
    // 照片：去掉 hold，让 gcOrphans 正常按 3 天回收
    if (Array.isArray(S.trash)) {
      S.trash.forEach(t => { if (t && t.hold === id) { delete t.hold; t.at = 0; t.updatedAt = Date.now(); } });
    }
    if (key === 'voices' && it.audio) {
      const u = voiceUrlCache.get(it.audio);
      if (u) { try { URL.revokeObjectURL(u); } catch (e) { /* 忽略 */ } voiceUrlCache.delete(it.audio); }
      voiceStore.del(it.audio);
    }
    arr.splice(idx, 1);
    commit(key, 'trash');
    buzz(25);
    toast('已彻底删除');
    renderBin();
  }, '彻底删除');
}
function askEmptyBin() {
  const list = binItems();
  if (!list.length) { toast('回收站已经是空的'); return; }
  askConfirm(`清空回收站？这 ${list.length} 条将无法恢复`, () => {
    const gone = new Set(list.map(r => r.key + '|' + r.item.id));
    BIN_KEYS.forEach(g => {
      const arr = S[g.k];
      if (!Array.isArray(arr)) return;
      for (let i = arr.length - 1; i >= 0; i--) {
        const x = arr[i];
        if (x && x.deleted === true && gone.has(g.k + '|' + x.id)) arr.splice(i, 1);
      }
    });
    if (Array.isArray(S.trash)) {
      // 被清掉的那些记录的 hold 一并解除，照片交给正常 3 天回收
      S.trash.forEach(t => {
        if (!t || !t.hold) return;
        if (gone.has(t.hold) || !tombAliveAnywhere(t.hold)) { delete t.hold; t.at = 0; t.updatedAt = Date.now(); }
      });
    }
    commit(...BIN_KEYS.map(g => g.k), 'trash');
    buzz(30);
    toast('回收站已清空');
    renderBin();
  }, '清空');
}
async function onTlEditPhotoChange(e) {
  const files = [...(e.target.files || [])]; e.target.value = '';
  if (!files.length) return;
  const keptCount = tlEditOrigPhotos.filter(p => !tlEditRemoved.has(p)).length;
  const room = Math.max(0, 9 - keptCount - tlEditAdded.length);
  if (!room) { toast('一条记录最多 9 张照片'); return; }
  for (const f of files.slice(0, room)) {
    try {
      const out = await compressToTarget(f, { maxSide: 1600, targetBytes: 320 * 1024 });
      tlEditAdded.push({ dataUrl: out.dataUrl, w: out.w, h: out.h });
      renderTlEditPreview();
    } catch (err) { console.warn('照片处理失败：', err); toast('有照片读取失败'); }
  }
}
async function tlEditSave() {
  if (!tlEditId) return;
  const it = S.timeline.find(x => x.id === tlEditId && !x.deleted);
  if (!it) { tlEditClose(); return; }
  const text = $('tlEditText').value.trim();
  const kept = tlEditOrigPhotos.filter(p => !tlEditRemoved.has(p));
  const removed = tlEditOrigPhotos.filter(p => tlEditRemoved.has(p));
  const addedPaths = [];
  if (tlEditAdded.length) {
    showUpload(`正在上传 1/${tlEditAdded.length}…`);
    try {
      const slotList = tlEditAdded.map((it2, i) => ({ it: it2, i, path: `photos/${uid()}-${i}.jpg` }));
      const slotAdded = new Array(slotList.length).fill('');
      const res = await uploadManyWithProgress(slotList, async (s) => {
        await ghPutBinary(s.path, s.it.dataUrl);
        cachePhotoFromUpload(s.path, s.it.dataUrl);
        slotAdded[s.i] = s.path;
      }, '正在上传');
      // 有失败就不半途保存：避免照片被默丢失
      if (res && res.fail) {
        slotAdded.forEach(p => { if (p && Array.isArray(S.trash) && !S.trash.some(t => t.path === p)) S.trash.push({ id: uid(), path: p, at: Date.now(), updatedAt: Date.now() }); });
        if (S.trash.length) commit('trash');
        toast(`有 ${res.fail} 张照片上传失败，请重试 ❌`);
        return;
      }
      slotAdded.forEach(v => { if (v) addedPaths.push(v); });
    } catch (e) { hideUpload(); toast('照片上传失败，稍后重试 ❌'); return; } finally { hideUpload(); }
    if (uploadCancelled) { addedPaths.forEach(p => { if (!S.trash.some(t => t.path === p)) S.trash.push({ id: uid(), path: p, at: Date.now(), updatedAt: Date.now() }); }); toast('已取消保存'); return; }
  }
  const photos = kept.concat(addedPaths);
  if (!text && !photos.length) { toast('写点什么吧，或保留原照片～'); return; }
  removed.forEach(p => { if (Array.isArray(S.trash) && !S.trash.some(t => t.path === p)) S.trash.push({ id: uid(), path: p, at: Date.now(), updatedAt: Date.now() }); });
  it.photos = photos;
  it.photo = photos[0] || '';
  if (photos.length === 1 && kept.length === 1 && tlEditOrigPhotos[0] === kept[0]) { /* 保留原第一张的尺寸 */ }
  else if (photos.length === 1 && addedPaths.length === 1) { it.pw = tlEditAdded[0].w || 0; it.ph = tlEditAdded[0].h || 0; }
  else { it.pw = 0; it.ph = 0; }
  it.text = text; it.tag = tlEditTag;
  const ep = ($('tlEditPlace').value || '').trim().slice(0, 50);
  if (ep) { it.place = ep; rememberPlace(ep); } else delete it.place; // 清空 = 移除地点
  const dateChanged = ($('tlEditDate').value || it.date) !== it.date;
  it.date = $('tlEditDate').value || it.date;
  touch(it);
  // 日期没变：只换这一条的节点；日期变了要重排，交给全量渲染
  if (!dateChanged && tlIncrementalUpdate(it)) tlSkipRender = 1;
  commit('timeline', 'trash');
  tlEditClose();
  toast('已保存 ✏️');
}

/* ================= 心愿 ================= */
let newTag = '', wishFilter = '', tagEditing = false;
// 自定义标签（未删除的），按创建顺序（时间线与心愿共用）
const customTags = () => (S.tags || []).filter(t => t && !t.deleted && t.name && !TAGS.includes(t.name));
// 默认标签 + 自定义标签，供选择器使用
const allTags = () => [...TAGS, ...customTags().map(t => t.name)];

/* ---- 时间节点：period = '' 不限期 / 'YYYY' 年度 / 'YYYY-MM' 月度 ----
   旧数据没有 period 字段，一律当不限期处理，不做迁移。 */
function wpParse(p) {
  if (typeof p !== 'string') return null;
  const m = /^(\d{4})(?:-(\d{2}))?$/.exec(p);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = m[2] ? Number(m[2]) : 0;
  if (y < 1900 || y > 2200 || (m[2] && (mo < 1 || mo > 12))) return null;
  return { y: y, m: mo };
}
function wpCurMonth() { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1); }
function wpNow() { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() + 1 }; }
const wpIsValid = (p) => !!wpParse(p);
const wpLabel = (p) => { const t = wpParse(p); return t ? (t.m ? t.y + '年' + t.m + '月' : t.y + '年') : '不限期'; };
const wpSortKey = (p) => { const t = wpParse(p); return t ? t.y * 100 + t.m : 999999; };
function wpEnd(p) { const t = wpParse(p); if (!t) return null; return t.m ? new Date(t.y, t.m, 0) : new Date(t.y, 11, 31); }
function wpExpired(p) { const e = wpEnd(p); return !!e && fmtDay(e) < fmtDay(new Date()); }
let newPeriod = wpCurMonth();          // 新建心愿默认本月
let wpViewYear = new Date().getFullYear();

function renderWishes() {
  const freshWish = _wishNewId; _wishNewId = '';
  renderWishDateBar(); // 日期 chip 跟随 wishDueDate 状态
  /* 进度：大数字看全部，下面补本月 / 今年两条小账 */
  const act = S.wishes.filter(w => !w.deleted);
  const done = act.filter(w => w.done).length;
  $('wishDone').textContent = done; $('wishTotal').textContent = act.length;
  const pct = act.length ? Math.round(done / act.length * 100) : 0;
  $('wishPercent').textContent = pct + '%'; $('wishBar').style.width = pct + '%';
  const pctEl = $('wishPercent');
  if (pctEl) pctEl.classList.toggle('zero', pct === 0);
  const curM = wpCurMonth(), curY = String(new Date().getFullYear());
  const rate = arr => arr.filter(w => w.done).length + '/' + arr.length;
  const mAct = act.filter(w => w.period === curM);
  const yAct = act.filter(w => String(w.period || '').slice(0, 4) === curY);
  const line = [];
  if (mAct.length) line.push('本月 <b>' + rate(mAct) + '</b>');
  if (yAct.length) line.push('今年 <b>' + rate(yAct) + '</b>');
  const hasAnyPeriod = act.some(w => wpIsValid(w.period));
  $('wishPeriodLine').innerHTML = line.length ? line.join('<span class="wp-dot">·</span>') : (hasAnyPeriod ? '本月还没有安排' : '还没有带时间节点的心愿');

  /* 写心愿时选时间段：本月 / 今年 / 不限期 三个快捷键 + 其它年份月份 */
  const chips = [
    { k: '', label: '不限期' },
    { k: curM, label: '本月' },
    { k: curY, label: curY + '年' }
  ];
  const customKey = wpIsValid(newPeriod) && !chips.some(c => c.k === newPeriod) ? newPeriod : '';
  if (customKey) chips.push({ k: customKey, label: wpLabel(customKey) });
  $('wishPeriodBar').innerHTML = chips.map(c =>
    `<button class="chip ${newPeriod === c.k ? 'on' : ''}" data-k="${esc(c.k)}" onclick="pickWishPeriod(this.dataset.k)">${esc(c.label)}</button>`
  ).join('') + `<button class="chip tag-new" onclick="openWishPeriod()">＋ 选年月</button>`;

  const tags = allTags();
  const custom = customTags();
  const defaultChips = TAGS.map(t =>
    `<button class="chip ${newTag === t ? 'on' : ''}" data-tag="${esc(t)}" onclick="pickTag(this.dataset.tag)">${esc(t)}</button>`
  ).join('');
  const customChips = custom.map(t =>
    `<button class="chip ${newTag === t.name ? 'on' : ''}" data-tag="${esc(t.name)}" onclick="pickTag(this.dataset.tag)">${esc(t.name)}<span class="tag-x" data-id="${esc(t.id)}" onclick="delTag(event,this.dataset.id)" title="删除标签">×</span></button>`
  ).join('');
  $('tagPicker').innerHTML = defaultChips + customChips +
    `<button class="chip tag-new ${tagEditing ? 'on' : ''}" onclick="toggleTagEditor()">＋ 自定义</button>`;
  syncWishMoreHint();

  // 筛选条只显示「真的被用过」的标签，按标签顺序排列
  const used = [...new Set(S.wishes.filter(w => !w.deleted && w.tag).map(w => w.tag))];
  const order = t => { const i = tags.indexOf(t); return i < 0 ? 99 : i; };
  used.sort((a, b) => order(a) - order(b) || a.localeCompare(b));
  // 选中的标签已经没有任何心愿时自动回到「全部」，避免停在空列表上
  if (wishFilter && !used.includes(wishFilter)) wishFilter = '';
  $('filterBar').innerHTML = ['', ...used].map(t => `<button class="chip ${wishFilter === t ? 'on' : ''}" data-tag="${esc(t)}" onclick="pickFilter(this.dataset.tag)">${t ? esc(t) : '全部'}</button>`).join('');

  /* 列表：先按标签筛，再按时间段分组；进行中/未来正序，过期的沉到下面倒序 */
  if (!act.length) {
    $('wishList').innerHTML = '<div class="empty"><i class="ico">✨</i>心愿清单还是空的<br>许下第一个愿望吧</div>';
    return;
  }
  const list = act.filter(w => !wishFilter || w.tag === wishFilter);
  if (!list.length) {
    $('wishList').innerHTML = `<div class="empty"><i class="ico">🔍</i>「${esc(wishFilter)}」下还没有心愿</div>`;
    return;
  }
  const groups = new Map();
  list.forEach(w => {
    const k = wpIsValid(w.period) ? w.period : '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(w);
  });
  const keys = [...groups.keys()];
  const live = keys.filter(k => !wpExpired(k)).sort((a, b) => wpSortKey(a) - wpSortKey(b));
  const past = keys.filter(k => wpExpired(k)).sort((a, b) => wpSortKey(b) - wpSortKey(a));
  $('wishList').innerHTML = [...live, ...past].map(k => {
    const arr = groups.get(k).sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0) || (b.createdAt || 0) - (a.createdAt || 0));
    const dn = arr.filter(w => w.done).length;
    const exp = wpExpired(k);
    return `<div class="wish-group"><div class="wish-group-head"><span class="wish-g-label">${esc(wpLabel(k))}</span><span class="wish-g-cnt">${dn}/${arr.length}</span>${exp ? '<span class="wish-g-od">已过期</span>' : ''}</div>`
      + arr.map(w => wishItemHtml(w, exp && !w.done, freshWish)).join('') + '</div>';
  }).join('');
}
function wishItemHtml(w, showRoll, freshWish) {
  const due = w.dueDate || '';
  const overdue = due && !w.done && due < fmtDay(new Date());
  const dueSoon = due && !w.done && !overdue && diffDays(due, fmtDay(new Date())) <= 3;
  return `<div class="wish-item${w.id === freshWish ? ' anim-new' : ''}${w.done ? ' done' : ''}${showRoll || overdue ? ' overdue' : ''}">`
    + `<input type="checkbox" ${w.done ? 'checked' : ''} onchange="toggleWish('${escJs(w.id)}')">`
    + `<span class="text">${esc(w.text)}</span>`
    + (due ? `<span class="wish-due${overdue ? ' od' : ''}${dueSoon ? ' soon' : ''}">📅 ${due.slice(5)}</span>` : '')
    + (w.tag ? `<span class="wish-tag">${esc(w.tag)}</span>` : '')
    + (showRoll ? `<button class="wish-roll" onclick="wishRollover('${escJs(w.id)}')">顺延</button>` : '')
    + `<button class="x-del" onclick="delWish('${escJs(w.id)}')" aria-label="删除">✕</button></div>`;
}
/* ---- 时间段弹层：‹ 年 › + 整年 + 12 个月，选完即关 ---- */
function openWishPeriod() {
  const t = wpParse(newPeriod) || wpNow();
  wpViewYear = t.y;
  wpRenderPeriod();
  $('wpMask').classList.add('show');
  $('wpPanel').classList.add('show');
  ovPush('wishPeriod');
}
function closeWishPeriod() {
  $('wpMask').classList.remove('show');
  $('wpPanel').classList.remove('show');
  ovPop('wishPeriod');
}
function wpShift(n) { wpViewYear += n; wpRenderPeriod(); }
function wpRenderPeriod() {
  const cur = wpParse(newPeriod);
  $('wpYear').textContent = wpViewYear + '年';
  const yearOn = !!cur && cur.y === wpViewYear && !cur.m;
  let html = `<button class="wp-year${yearOn ? ' on' : ''}" onclick="wpPick(${wpViewYear},0)">整年 · ${wpViewYear}</button>`;
  html += '<div class="dp-ym-grid">' + Array.from({ length: 12 }, (_, i) => {
    const on = !!cur && cur.y === wpViewYear && cur.m === i + 1;
    return `<button class="${on ? 'on' : ''}" onclick="wpPick(${wpViewYear},${i + 1})">${i + 1}月</button>`;
  }).join('') + '</div>';
  $('wpGrid').innerHTML = html;
}
function wpPick(y, m) {
  newPeriod = m ? `${y}-${pad(m)}` : String(y);
  closeWishPeriod();
  renderWishes();
  toast('时间段：' + wpLabel(newPeriod));
}
function wpClear() { newPeriod = ''; closeWishPeriod(); renderWishes(); toast('已设为不限期'); }
function pickWishPeriod(k) { newPeriod = k || ''; renderWishes(); }
function wishRollover(id) {
  const w = S.wishes.find(x => x.id === id && !x.deleted);
  if (!w) return;
  const key = wpCurMonth();
  if (w.period === key) return;
  touch(w);
  w.period = key;
  commit('wishes');
  toast('已顺延到本月');
}
function pickTag(t) { newTag = (newTag === t) ? '' : t; renderWishes(); }
function pickFilter(t) { wishFilter = t || ''; renderWishes(); }
function toggleTagEditor(force) {
  tagEditing = (typeof force === 'boolean') ? force : !tagEditing;
  $('tagEditor').style.display = tagEditing ? 'flex' : 'none';
  renderWishes();
  if (tagEditing) { const i = $('tagInput'); i.value = ''; setTimeout(() => i.focus(), 30); }
}
function confirmAddTag() {
  const input = $('tagInput');
  const t = (input.value || '').trim().replace(/\s+/g, ' ');
  if (!t) { toast('先输入标签名～'); return; }
  if (t.length > 6) { toast('标签最多 6 个字'); return; }
  if (allTags().includes(t)) { toast('这个标签已经有了'); return; }
  if (allTags().length >= 12) { toast('最多 12 个标签，先删几个吧'); return; }
  input.value = '';
  tagEditing = false;
  $('tagEditor').style.display = 'none';
  addListItem('tags', { id: uid(), name: t, deleted: false, createdAt: Date.now() });
  renderTlTagPicker(); // 新标签同步出现在时间线选择器
  toast(`已添加「${t}」✨`);
}
function delTag(e, id) {
  if (e) { e.stopPropagation(); e.preventDefault(); }
  const tag = (S.tags || []).find(x => x && x.id === id && !x.deleted);
  if (!tag) return;
  const name = tag.name;
  // 标签删除会级联清空心愿/时间线上的引用，无法简单撤销，故只做确认弹层
  askConfirm(`删除标签「${name}」？\n使用它的心愿和时间线记录会变成未分类`, () => {
    touch(tag); tag.deleted = true; // 墓碑：另一台设备拉取后会同步删除
    // 已经用了这个标签的心愿，tag 置空（保留心愿本身）
    S.wishes.forEach(w => { if (w.tag === name && !w.deleted) { touch(w); w.tag = ''; } });
    S.timeline.forEach(t => { if (t.tag === name && !t.deleted) { touch(t); t.tag = ''; } }); // 时间线同步清理
    if (newTag === name) newTag = '';
    if (tlTag === name) tlTag = '日常';
    if (wishFilter === name) wishFilter = '';
    commit('tags', 'wishes', 'timeline');
    renderTlTagPicker(); // 时间线选择器同步移除已删标签
    toast('标签已删除');
  });
}
let _wishNewId = ''; // 刚添加的心愿 id：下次渲染入场动画，播一次即清
let wishDueDate = ''; // 待加入心愿的截止日期（可选；''=不设）。开选项面板时保留上次选择
function addWish() {
  const text = $('wishText').value.trim();
  if (!text) { toast('先写一个心愿吧～'); return; }
  const wishId = uid();
  _wishNewId = wishId;
  const rec = { id: wishId, text, tag: newTag, done: false, period: wpIsValid(newPeriod) ? newPeriod : '', createdAt: Date.now() };
  if (wishDueDate) rec.dueDate = wishDueDate; // 可选字段：旧数据无此字段照常工作
  addListItem('wishes', rec);
  $('wishText').value = ''; newTag = ''; wishDueDate = ''; renderWishes(); toast('心愿已加入 ✨');
}
// 渲染日期选择 chip：📅 日期 | ✕ 清除 —— 用现成的自制日期面板（openDatePicker）
function renderWishDateBar() {
  const bar = $('wishDateBar');
  if (!bar) return;
  if (!wishDueDate) {
    bar.innerHTML = `<button class="chip" onclick="pickWishDueDate()">📅 设个日期</button>`;
  } else {
    const overdue = wishDueDate < fmtDay(new Date());
    bar.innerHTML = `<button class="chip ${overdue ? 'tag-new' : ''}" onclick="pickWishDueDate()">📅 ${esc(wishDueDate)}${overdue ? '（已过期）' : ''}</button>`
      + `<button class="chip" onclick="clearWishDueDate()">✕ 清除</button>`;
  }
}
function pickWishDueDate() { openDatePicker('wishDueDateProxy'); }
// openDatePicker 需要一个 input 承接结果，用隐藏代理 input
function wishDueDateProxyChanged() {
  const v = $('wishDueDateProxy').value;
  wishDueDate = v || '';
  renderWishDateBar();
}
function clearWishDueDate() { wishDueDate = ''; renderWishDateBar(); }
/* 输入区选项（时间节点 / 标签）默认收起，把高度让给列表 */
function toggleWishOpts(force) {
  const box = $('wishOpts'), btn = $('wishMoreBtn');
  if (!box || !btn) return;
  const open = typeof force === 'boolean' ? force : !box.classList.contains('open');
  box.classList.toggle('open', open);
  btn.classList.toggle('open', open);
  btn.textContent = open ? '⌃' : '⌄';
  if (open) renderWishes();
}
/* 折叠时把当前选中的时间/标签提示在按钮上，避免选了看不到 */
function syncWishMoreHint() {
  const btn = $('wishMoreBtn');
  if (!btn) return;
  const parts = [];
  if (wpIsValid(newPeriod)) parts.push(wpLabel(newPeriod));
  if (newTag) parts.push(newTag);
  btn.classList.toggle('has-pick', parts.length > 0);
  btn.title = parts.length ? '已选：' + parts.join(' · ') : '更多选项';
}
function toggleWish(id) {
  const w = S.wishes.find(x => x.id === id);
  if (!w) return;
  touch(w); w.done = !w.done; commit('wishes');
  if (w.done) {
    buzz(25); toast('又完成一个心愿，恭喜！🎉');
    // 心愿→时间线闭环：完成时给一个**非阻断**入口写纪念（原来弹 askConfirm，
    // 连续勾选多个心愿时每勾一个就要读+选一次弹窗，打断操作流）。
    // 用撤销条形态（底部小条 + 动作按钮，5 秒自动消失）：点「写记录」预填发布面板，
    // 不点也不影响勾选结果本身。
    const text = '❤ 完成了心愿：' + (w.text || '');
    showUndo('🎉 ' + (w.text || '').slice(0, 18) + (w.text && w.text.length > 18 ? '…' : ''), () => {
      // 预填进发布面板：用户可改文字/加照片/加地点，点发布才真正入库
      tlComposeOpen();
      $('tlText').value = text;
      $('tlPlace').value = w.place || ''; // 心愿无地点字段，占位留空
      // 覆盖草稿：预填内容即视为当前草稿，避免关闭面板时旧草稿把预填顶掉
      try { localStorage.setItem('coupleTlDraft', JSON.stringify({ text: text, tag: tlTag, date: fmtDay(new Date()), place: '', at: Date.now() })); } catch (e) {}
    }, { btnLabel: '写记录', doneMsg: '已预填到发布面板 ✏️' });
  }
}
const delWish = (id) => quickDel('wishes', id);

/* ================= 时间胶囊 ================= */
function blurText(t) { return String(t == null ? '' : t).replace(/[^\s]/g, '♥'); }
function renderCapsules() {
  const freshCap = _capNewId; _capNewId = '';
  if (!$('capDate').value) { const d = new Date(); d.setMonth(d.getMonth() + 1); $('capDate').value = fmtDay(d); }
  const today = new Date(); today.setHours(0, 0, 0, 0);
  // 兼容外部导入：unlockAt 可能是时间戳数字或 Date 字符串，统一成 'YYYY-MM-DD' 再比较
  const capDay = (v) => {
    if (v == null || v === '') return '';
    if (typeof v === 'number') return fmtDay(new Date(v));
    const s = String(v);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const d = new Date(s);
    return isNaN(d.getTime()) ? '' : fmtDay(d);
  };
  const list = [...S.capsules].filter(c => !c.deleted)
    .map(c => { const ud = capDay(c.unlockAt); return Object.assign({}, c, { unlockAt: ud || c.unlockAt, unlocked: ud ? ud <= fmtDay(today) : false, daysLeft: ud ? Math.max(0, diffDays(ud, fmtDay(today))) : 0 }); })
    .sort((a, b) => (a.unlocked === b.unlocked) ? (a.unlocked ? b.createdAt - a.createdAt : String(a.unlockAt || '').localeCompare(String(b.unlockAt || ''))) : (a.unlocked ? 1 : -1));
  // 已解锁的胶囊：默认收起为「可拆」卡片，点击「拆开」才展开全文——
  // 拆信要有仪式感（展开动画 + 震动），而不是解锁那天内容就静静躺在列表里。
  // 展开状态存在 capOpenIds（会话内），刷新后恢复收起（仪式感每次都值得重演一次）。
  // 例外：刚封存的当日解锁胶囊（自定义解锁日=今天）直接展开，不再要求「拆」一遍
  const openHtml = list.filter(c => c.unlocked && (capOpenIds.has(c.id) || c.id === freshCap)).map(c => capOpenHtml(c, c.id === freshCap)).join('');
  const sealedHtml = list.filter(c => c.unlocked && !capOpenIds.has(c.id) && c.id !== freshCap).map(c => capSealedHtml(c)).join('');
  const lockedHtml = list.filter(c => !c.unlocked).map(c => capLockedHtml(c)).join('');
  $('capList').innerHTML = (list.length
    ? openHtml + sealedHtml + lockedHtml
    : '<div class="empty"><i class="ico">💌</i>还没有封存的信<br>给未来的 TA 写一封吧</div>');
}
// 会话内「已拆开」的胶囊 id 集合（不持久化：每次进来重新演一遍拆信）
let capOpenIds = new Set();
function capOpenHtml(c, withAnim) {
  return `<div class="capsule-item${withAnim ? ' anim-new' : ''}" data-cap="${esc(c.id)}"><div class="meta"><span class="badge open">已解锁</span><span>${esc(c.author || '')} · ${fmtTs(c.createdAt)} 封存</span></div><button class="x-del corner-del" onclick="delCapsule('${escJs(c.id)}')">✕</button><div class="text">${linkify(c.text)}</div><div class="meta" style="margin-top:6px"><span>解锁日：${esc(c.unlockAt)}</span></div></div>`;
}
function capSealedHtml(c) {
  return `<div class="capsule-item sealed-ready" onclick="capOpen('${escJs(c.id)}')"><div class="meta"><span class="badge open">💌 已可拆开</span><span>${esc(c.author || '')} · ${fmtTs(c.createdAt)} 封存</span></div><div class="text cap-tease">有一封信已到拆开的时间…</div><div class="cap-open-btn">✨ 拆开这封信</div></div>`;
}
function capLockedHtml(c) {
  return `<div class="capsule-item locked"><div class="meta"><span class="badge lock">🔒 ${c.daysLeft} 天后开启</span><span>${esc(c.author || '')} · ${fmtTs(c.createdAt)} 封存</span></div><button class="x-del corner-del" onclick="delCapsule('${escJs(c.id)}')">✕</button><div class="text">${esc(blurText(c.text))}</div><div class="meta" style="margin-top:6px"><span>解锁日：${esc(c.unlockAt)}</span></div></div>`;
}
// 拆信：加入已开集合 → 重渲染出全文（带展开动画）+ 震动
function capOpen(id) {
  if (!capOpenIds.has(id)) {
    capOpenIds.add(id);
    buzz(30);
    toast('信拆开啦 💌');
  }
  renderCapsules();
  // 给刚拆开的条目加展开动画类（下一帧移除即播一次）
  const el = document.querySelector(`.capsule-item[data-cap="${id}"]`);
  if (el) requestAnimationFrame(() => el.classList.add('unsealing'));
}
let _capNewId = ''; // 刚添加的胶囊 id：入场动画播一次即清
function addCapsule() {
  const text = $('capText').value.trim();
  if (!text) { toast('写点什么再封存吧～'); return; }
  if (!$('capDate').value) { toast('请选择解锁日期'); return; }
  const capId = uid();
  _capNewId = capId;
  addListItem('capsules', { id: capId, author: myName(), text, unlockAt: $('capDate').value, createdAt: Date.now() });
  $('capText').value = ''; toast('已封存 🔒，到期见');
}
const delCapsule = (id) => quickDel('capsules', id);

/* ================= 语音留言 ================= */
let recording = false, recSeconds = 0, recStartAt = 0, recorder = null, chunks = [], recTimer = null, stream = null;
let playingId = '', voiceLoadingId = '', recMime = '', voicePaused = false;
const resetPlayState = () => { playingId = ''; voiceLoadingId = ''; voicePaused = false; };
const voiceUrlCache = new Map(); // 远端路径 -> Blob URL，避免重复下载
/* ---------- 语音持久缓存：IndexedDB 存 Blob，第二次打开秒播（复用通用 createBlobStore 工厂） ---------- */
const voiceStore = createBlobStore('coupleVoiceCache', '语音');
/* ---------- 快捷回放筛选：最新 / 听过的 / 精选 ----------
   heardAt = 本机最后听完这条的时刻（per-device，不同步——听没听是各设备自己的事）；
   fav = 收藏星标（同步字段，两边共享「这条值得重听」的共识）。 */
let voiceFilter = ''; // '' | 'heard' | 'fav'
function voiceHeard(v) { return !!(v && v.heardAt); }
function voiceFav(v) { return !!(v && v.fav); }
function toggleVoiceFav(id) {
  const v = S.voices.find(x => x.id === id && !x.deleted);
  if (!v) return;
  v.fav = !voiceFav(v);
  if (!v.fav) delete v.fav; // 字段可选：不收藏就不写字段，payload 干净
  touch(v); commit('voices');
  toast(v.fav ? '已加入精选 ⭐' : '已取消精选');
}
function markVoiceHeard(id) {
  const v = S.voices.find(x => x.id === id && !x.deleted);
  if (!v || v.heardAt) return;
  v.heardAt = Date.now(); touch(v);
  commit('voices'); // per-device 字段走同步也没关系：以最后标记的为准，语义无害
}
function blobToUrl(blob) {
  return (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') ? URL.createObjectURL(blob) : null;
}
// 取语音可播放地址：内存 → IndexedDB → 网络（下载后回填两级缓存）
async function getVoiceUrl(v) {
  const hit = voiceUrlCache.get(v.audio);
  if (hit) return hit;
  let blob = await voiceStore.get(v.audio);
  if (!blob) {
    const dataUrl = await ghGetBinary(v.audio, voiceMime(v));
    if (!dataUrl) throw new Error('HTTP 404');
    blob = dataUrlToAudioBlob(dataUrl);
    voiceStore.put(v.audio, blob); // 不阻塞播放，后台写入
  }
  const url = blobToUrl(blob);
  if (!url) throw new Error('无法创建播放地址');
  voiceUrlCache.set(v.audio, url);
  return url;
}
// 空闲时预取最近几条语音，点播放就能瞬间出声
let voicePrefetching = false, prefetchTimer = null;
function scheduleVoicePrefetch(delay) {
  clearTimeout(prefetchTimer);
  prefetchTimer = setTimeout(() => { prefetchVoices(3); }, delay == null ? 800 : delay);
}
async function prefetchVoices(limit) {
  if (voicePrefetching) return;
  if (playingId || voiceLoadingId) return;           // 正在播放/加载时不抢带宽
  const voicePage = $('page-voice');
  if (!voicePage || !voicePage.classList.contains('active')) return; // 只在语音页预取，避免浪费流量
  const list = [...S.voices].filter(v => !v.deleted && v.audio && !voiceUrlCache.has(v.audio)).slice(0, limit || 3);
  if (!list.length) return;
  voicePrefetching = true;
  try {
    for (const v of list) {
      if (document.visibilityState === 'hidden' || playingId || voiceLoadingId) break;
      try { await getVoiceUrl(v); } catch (e) { /* 预取失败不影响手动播放 */ }
    }
  } finally { voicePrefetching = false; }
}
// 选取当前环境支持的录音编码：MP4/AAC 优先——iOS Safari 不支持 WebM/Opus 解码，
// 安卓录的 webm 在苹果上「播放无声音」（静默失败），2026-12 实测踩坑。
// Chromium 114+ 支持 audio/mp4 录制（AAC 编码），双端通吃；不支持时才回退 webm。
function pickRecMime() {
  if (!window.MediaRecorder || typeof MediaRecorder.isTypeSupported !== 'function') return '';
  const list = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
  for (let i = 0; i < list.length; i++) {
    try { if (MediaRecorder.isTypeSupported(list[i])) return list[i]; } catch (e) { /* 忽略探测异常 */ }
  }
  return '';
}
// mime -> 文件后缀
function extOfMime(mime) {
  const m = String(mime || '').toLowerCase();
  if (m.indexOf('mp4') >= 0 || m.indexOf('aac') >= 0) return 'm4a';
  if (m.indexOf('ogg') >= 0) return 'ogg';
  if (m.indexOf('mpeg') >= 0) return 'mp3';
  if (m.indexOf('wav') >= 0) return 'wav';
  return 'webm';
}
function fmtSec(s) { s = Math.max(0, Number(s) || 0); return `${Math.floor(s / 60)}:${pad(Math.floor(s % 60))}`; }
// 显示用时长：不足 1 秒的补到 1 秒，避免短语音显示成 0:00、进度条也不出来
function fmtSecMin1(s) { return fmtSec(Math.max(1, s)); }
// 通过文件头识别真实音频格式，兼容旧版把 m4a 存成 .webm 的记录
function sniffAudioMime(bytes) {
  if (!bytes || bytes.length < 12) return '';
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'audio/webm';
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return 'audio/mp4';
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) return 'audio/ogg';
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) return 'audio/wav';
  if ((bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
      (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  return '';
}
// dataURL -> Blob：部分 WebView 不支持把 data: 直接当音频源（解码复用 dataUrlToBytes）
function dataUrlToAudioBlob(dataUrl) {
  const r = dataUrlToBytes(dataUrl);
  if (!r) throw new Error('音频数据无效');
  const mime = sniffAudioMime(r.bytes) || r.headMime || 'audio/webm';
  return new Blob([r.bytes], { type: mime });
}
// 语音记录的 mime（旧记录没有 mime 字段时按后缀推断）
function voiceMime(v) {
  if (v && v.mime) return v.mime;
  const ext = String((v && v.audio) || '').split('.').pop().toLowerCase();
  const map = { webm: 'audio/webm', m4a: 'audio/mp4', mp4: 'audio/mp4', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav' };
  return map[ext] || 'audio/webm';
}
// 常驻播放器（在 body 底部，不随列表重渲染销毁，避免 play() 被打断）
function voicePlayer() { return $('voiceAudio'); }
// 是否为 webm 格式语音（iOS Safari 不支持解码 Opus，播放会无声）
function isWebmVoice(v) {
  if (!v) return false;
  const ext = String(v.audio || '').split('.').pop().toLowerCase();
  return ext === 'webm';
}
// 语音时长：以录音时用 performance.now() 实测的 v.duration 为权威值。
// 绝不能优先用 a.duration —— Chrome 对 MediaRecorder 产出的 webm 缺少 Duration 元素，
// 估算值会离谱到荒谬（实测 6 秒录音被报成 52.6 秒 / 3516 秒 / 7429 秒），
// 且非 Blob 场景下 seekable 甚至可能为 [0, 0]。
// 仅当记录值缺失（老数据）时才退回解码值兜底。
function voiceDurOf(v) {
  const stored = Number(v && v.duration) || 0;
  if (stored > 0) return stored;
  const a = voicePlayer();
  if (a && isFinite(a.duration) && a.duration > 0) return a.duration;
  return 0;
}
// 历史注记：曾用「seek 到极大值逼浏览器解完整文件」来修 Infinity。
// 实测证明该技巧只对 Infinity 有效，对 Chrome 估出的错误有限值（6 秒→52.6 秒）无效，
// 且会把播放位置误置，因此已移除。现在时长完全以录音时实测的 v.duration 为准。

// 用 decodeAudioData 解出音频真实长度（秒）。失败时退回传入的实测值。
// 这是唯一不依赖 webm 元数据的可靠手段：解码器必须真实解完全部帧才能给出 duration。
async function decodeBlobDuration(blob, fallback) {
  try {
    const AB = window.AudioContext || window.webkitAudioContext;
    if (!AB) return fallback;
    const buf = await blob.arrayBuffer();
    const ctx = new AB();
    try {
      const ab = await new Promise((res, rej) => {
        // 部分老浏览器只支持回调式，兼容两种签名
        const p = ctx.decodeAudioData(buf.slice(0), res, rej);
        if (p && typeof p.then === 'function') p.then(res, rej);
      });
      const d = Number(ab && ab.duration) || 0;
      return d > 0 ? d : fallback;
    } finally {
      try { ctx.close(); } catch (e) { /* 忽略 */ }
    }
  } catch (e) {
    console.warn('解码音频时长失败，退回实测值', e);
    return fallback;
  }
}
function updateVoiceProgress() {
  const a = voicePlayer(); if (!a) return;
  const v = S.voices.find(x => x.id === playingId);
  const dur = voiceDurOf(v);
  // currentTime 可能因浏览器错误的 duration 估算而跑到真实长度之外（webm 常见），
  // 一律夹在 [0, dur]，否则进度条会超过 100%、剩余时间变负数。
  const raw = a.currentTime || 0;
  const cur = dur > 0 ? Math.max(0, Math.min(raw, dur)) : Math.max(0, raw);
  const fill = $('voiceProgFill'), t = $('voiceTime'), bar = $('voiceProg');
  const pct = dur ? Math.min(100, cur / dur * 100) : 0;
  if (fill) fill.style.width = pct.toFixed(1) + '%';
  if (t) t.textContent = fmtSec(cur) + ' / ' + fmtSecMin1(dur);
  if (bar) bar.setAttribute('aria-valuenow', Math.round(pct));
}
function seekVoice(e) {
  const a = voicePlayer(); if (!a || !playingId) return;
  const v = S.voices.find(x => x.id === playingId);
  const track = e.currentTarget.querySelector('.track') || e.currentTarget;
  const r = track.getBoundingClientRect();
  const pct = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  const dur = voiceDurOf(v);
  // 只用权威时长计算跳转位置。浏览器自己报的 a.duration 不可信（见 voiceDurOf 注释），
  // 拿它算会把短语音跳到真实长度之外，表现为进度条卡死或时间显示错乱。
  if (isFinite(dur) && dur > 0) {
    const target = Math.max(0, Math.min(dur - 0.05, pct * dur));
    try { a.currentTime = target; updateVoiceProgress(); } catch (err) { console.warn('跳转播放位置失败', err); }
  }
}
// 进度条拖动：按下后进入 scrub 模式，移动即跳转（原来只支持点一次）
let voiceScrub = false;
function seekVoiceStart(e) {
  voiceScrub = true;
  seekVoice(e);
  try { e.currentTarget.setPointerCapture && e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
}
function seekVoiceMove(e) {
  if (!voiceScrub) return;
  seekVoice(e);
}
function seekVoiceEnd(e) {
  if (!voiceScrub) return;
  voiceScrub = false;
  try { e.currentTarget.releasePointerCapture && e.currentTarget.releasePointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
}
// 停止播放并同步列表 UI
function stopVoice() {
  const a = voicePlayer();
  resetPlayState();
  if (a) { try { a.pause(); } catch (e) { console.warn('暂停语音失败', e); } }
  renderVoices();
}
// 播放器事件只绑定一次
function bindVoicePlayer() {
  const a = voicePlayer();
  if (!a || a.dataset.bound === '1') return;
  a.dataset.bound = '1';
  a.addEventListener('ended', () => {
    const finishedId = playingId;
    resetPlayState();
    if (finishedId) markVoiceHeard(finishedId); // 播完即标「已听」（heardAt per-device）
    // 自动连播：播完后接着放「更早的一条」，方便一次听完所有留言
    const list = [...S.voices].filter(v => !v.deleted).sort((x, y) => y.createdAt - x.createdAt);
    const idx = list.findIndex(v => v.id === finishedId);
    const next = idx >= 0 ? list[idx + 1] : null;
    if (next && next.audio) { renderVoices(); togglePlay(next.id); }
    else renderVoices();
  });
  a.addEventListener('timeupdate', updateVoiceProgress);
  // 不再靠 seek 到极大值去「逼」出真实时长：该技巧只对 Infinity 有效，
  // 对 Chrome 估出来的错误有限值（如 6 秒→52.6 秒）完全无效，反而会让播放位置乱跳。
  // 时长一律以录音时实测并落库的 v.duration 为准（见 voiceDurOf）。
  a.addEventListener('loadedmetadata', () => { updateVoiceProgress(); });
  a.addEventListener('play', () => { if (playingId) voicePaused = false; });
  a.addEventListener('pause', () => { if (playingId) voicePaused = true; });
  a.addEventListener('error', () => {
    if (!a.getAttribute('src')) return;
    console.error('语音播放出错：', a.error && a.error.code, a.error && a.error.message);
    resetPlayState(); renderVoices();
    toast('这条语音无法播放，可能文件已损坏 ❌');
  });
}
async function toggleRecord() {
  if (recording) { stopRecording(false); return; }
  if (!navigator.mediaDevices || !window.MediaRecorder) { toast('当前环境不支持录音 ❌'); return; }
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: { ideal: 1 }, echoCancellation: true, noiseSuppression: true } }); }
  catch (e) { toast('无法获取麦克风权限 ❌'); return; }
  chunks = []; recMime = pickRecMime();
  // 32kbps 单声道对语音足够，文件更小 → 对方下载更快；指定参数失败时逐级回退
  const create = (o) => { try { recorder = new MediaRecorder(stream, o); return true; } catch (e) { return false; } };
  const ok = recMime
    ? (create({ mimeType: recMime, audioBitsPerSecond: 32000 }) || create({ mimeType: recMime }))
    : (create({ audioBitsPerSecond: 32000 }) || create());
  if (!ok) {
    console.error('创建录音器失败');
    toast('当前环境无法录音 ❌');
    stream.getTracks().forEach(t => t.stop()); stream = null;
    $('recTip').textContent = `点击开始录音，最长 ${MAX_SECONDS} 秒`;
    return;
  }
  recMime = recorder.mimeType || recMime || 'audio/webm';
  recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  recorder.onstop = onRecordStop;
  recorder.start(); recording = true; recSeconds = 0; recStartAt = performance.now();
  buzz(30); // 开始录音：一次稍长一点，确认麦克风已开
  $('recBtn').classList.add('recording'); $('recTip').textContent = `录音中 ${fmtSec(0)} / ${fmtSec(MAX_SECONDS)}`;
  // 用真实经过时间而非整秒自增：setInterval 会漏掉不足 1 秒的零头，
  // 3.9 秒的录音会被记成 3 秒（短语音误差高达 25%，这正是 10 秒内进度条异常的主因之一）
  recTimer = setInterval(() => {
    recSeconds = (performance.now() - recStartAt) / 1000;
    $('recTip').textContent = `录音中 ${fmtSec(recSeconds)} / ${fmtSec(MAX_SECONDS)}`;
    if (recSeconds >= MAX_SECONDS) stopRecording(false);
  }, 200);
}
function stopRecording(silent) {
  if (!recording) return;
  recording = false; clearInterval(recTimer);
  if (!silent) buzz(15); // 停止录音：短震确认（静默丢弃不震）
  $('recBtn').classList.remove('recording'); $('recTip').textContent = `点击开始录音，最长 ${MAX_SECONDS} 秒`;
  if (recorder && recorder.state !== 'inactive') {
    if (silent) recorder.onstop = null; // 静默丢弃本次录音
    recorder.stop();
  }
  if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
}
async function onRecordStop() {
  const mime = recMime || (chunks[0] && chunks[0].type) || 'audio/webm';
  const blob = new Blob(chunks, { type: mime });
  chunks = [];
  if (!blob.size) { toast('没有录到声音，再试一次吧 🎤'); return; }
  const ext = extOfMime(mime);
  // 时长以「解码音频数据」为准：performance.now() 会把 onstop 回调延迟算进去（偏大），
  // 而浏览器对 webm 的 duration 元数据不可信。decodeAudioData 解出的长度实测与真实值
  // 误差在 1 秒内（5 条真实语音全部验证过），是唯一可靠的落库来源。
  const measured = Math.max(0.1, (performance.now() - recStartAt) / 1000);
  const dur = await decodeBlobDuration(blob, measured);
  const reader = new FileReader();
  reader.onerror = () => { console.error('录音读取失败：', reader.error); toast('录音读取失败 ❌'); };
  reader.onload = ev => {
    const dataUrl = ev.target.result;
    // 二次确认：录完先问一句，避免误触直接存进云端。
    // 「试听」直接用常驻播放器播 Blob URL——不走列表播放状态机（playingId 不动，
    // 列表 UI 不闪烁），弹窗保持打开，听完再决定保存或取消（取消即丢弃，可重录）。
    const previewUrl = blobToUrl(blob);
    askConfirm(`保存这段 ${fmtSec(dur)} 的语音吗？`, async () => {
      // 弹窗确认保存：若还在试听，先停掉再上传（避免试听声与上传动画重叠）
      const a0 = voicePlayer();
      if (previewUrl && a0 && !a0.paused && a0.src === previewUrl) { try { a0.pause(); } catch (e) {} }
      const id = uid();
      showUpload('语音上传中…');
      try {
        const path = `voices/${id}.${ext}`;
        await ghPutBinary(path, dataUrl);
        _voiceNewId = id; // 渲染时给这条播入场动画
        addListItem('voices', { id, by: myName(), audio: path, mime: mime, duration: dur, createdAt: Date.now() });
        buzz(20); toast('语音已保存 ❤');
      } catch (e) {
        console.error('语音上传失败：', e);
        toast('语音上传失败，请检查网络 ❌');
      } finally { hideUpload(); }
    }, '保存');
    // 试听按钮：确认弹窗支持三键（试听 / 保存 / 取消），听完不满意取消即可重录
    const a = voicePlayer();
    if (previewUrl && a) {
      cfAddPreview('▶ 试听', () => {
        if (!a.paused && a.src === previewUrl) { a.pause(); return; } // 再点一次暂停
        a.src = previewUrl;
        a.onended = () => { try { a.removeAttribute('src'); } catch (e) {} }; // 试听结束清 src，避免常驻播放器残留状态
        a.play().catch(() => { toast('试听播放失败'); });
        // 播完自动停在开头；用户随时可点「保存」或「取消」
      }, () => { // 弹窗关闭（保存或取消）时清理试听
        try { a.pause(); a.removeAttribute('src'); a.onended = null; } catch (e) {}
        try { URL.revokeObjectURL(previewUrl); } catch (e) {}
      });
    }
  };
  reader.readAsDataURL(blob);
}
let _voiceNewId = ''; // 刚录完的语音 id：入场动画播一次即清
function renderVoices() {
  const preEnter = voiceEnterNext; voiceEnterNext = false; // 进页入场只消费一次
  const freshVoice = _voiceNewId; _voiceNewId = ''; // 入场动画播一次即清
  const all = [...S.voices].filter(v => !v.deleted).sort((a, b) => b.createdAt - a.createdAt);
  // 快捷回放筛选：heard=听过的，fav=精选的；最新=全部（默认序）
  const list = voiceFilter === 'heard' ? all.filter(voiceHeard)
    : voiceFilter === 'fav' ? all.filter(voiceFav)
    : all;
  // 筛选条：总数变化时才渲染；有「听过/精选」数据才显示对应 chip（宁缺毋滥）
  const heardN = all.filter(voiceHeard).length;
  const favN = all.filter(voiceFav).length;
  const filterBar = $('voiceFilterBar');
  if (filterBar) {
    const chips = [`<button class="chip${voiceFilter === '' ? ' on' : ''}" onclick="pickVoiceFilter('')">🎙 全部 ${all.length}</button>`];
    if (heardN) chips.push(`<button class="chip${voiceFilter === 'heard' ? ' on' : ''}" onclick="pickVoiceFilter('heard')">❤ 听过的 ${heardN}</button>`);
    if (favN) chips.push(`<button class="chip${voiceFilter === 'fav' ? ' on' : ''}" onclick="pickVoiceFilter('fav')">⭐ 精选 ${favN}</button>`);
    filterBar.innerHTML = chips.join('');
    filterBar.style.display = all.length > 3 ? 'flex' : 'none'; // 太少不占位
  }
  if (!list.length) {
    const emptyMsg = voiceFilter === 'heard' ? '还没有听完过一条<br>点播放听完就会出现在这里'
      : voiceFilter === 'fav' ? '还没有精选的语音<br>长按或点 ⭐ 收藏值得重听的'
      : '<br>录一段今晚的晚安，或者一句想说的话';
    $('voiceList').innerHTML = `<div class="empty"><i class="ico">🎙</i>${emptyMsg}</div>`;
    if (preEnter) { $('voiceList').querySelectorAll('.voice-item').forEach(el => el.classList.add('voice-pre')); }
    return;
  }
  // 注意：列表里不再放 audio 元素，播放统一交给常驻播放器 #voiceAudio
  $('voiceList').innerHTML = list.map(v => {
    const isPlaying = playingId === v.id;
    const isPaused = isPlaying && voicePaused;
    const isLoading = voiceLoadingId === v.id;
    const ico = isLoading ? '⏳' : (isPlaying ? (isPaused ? '▶' : '⏸') : '▶');
    // 区分是谁说的：和 TA 的名字比对，自己发的加 .mine，对方加 .theirs，配色+标签一眼可辨
    const isMine = (v.by || '') === myName();
    const whoCls = isMine ? ' mine' : (v.by ? ' theirs' : '');
    // 标签已表明身份，自己那条不必再重复名字（否则读成“我婷”）；对方保留名字才好认
    const whoTag = isMine ? '我' : 'TA';
    const whoName = isMine ? '' : esc(v.by || '');
    const wave = isPlaying && !isPaused
      ? '<div class="wave">' + Array.from({ length: 8 }, (_, i) => `<span class="bar" style="animation-delay:${(i * 0.07).toFixed(2)}s"></span>`).join('') + '</div>'
      : '';
    const a = voicePlayer();
    // 录音时用 performance.now() 实测的时长，是唯一可信的值（不依赖浏览器解码元数据）
    const durSec = Math.max(0, Math.min(MAX_SECONDS, v.duration || 0));
    // 老数据可能没有 duration 字段，此时才用解码值兜底；绝不能反过来优先用 a.duration
    // （Chrome 对 MediaRecorder 的 webm 估时严重失真，实测 6 秒被报成 52.6 秒）
    const decodedDur = (a && isFinite(a.duration) && a.duration > 0) ? a.duration : 0;
    const trueDur = durSec > 0 ? durSec : decodedDur;
    const dur = isPlaying ? (trueDur || 0) : 0;
    // currentTime 可能超出真实长度（浏览器按错误时长推进），夹住以免进度条溢出
    const cur = isPlaying && a ? Math.max(0, Math.min(a.currentTime || 0, trueDur || Infinity)) : 0;
    const pct = dur ? Math.min(100, cur / dur * 100) : 0;
    const prog = isPlaying ? `<div class="voice-prog" id="voiceProg" onpointerdown="seekVoiceStart(event)" onpointermove="seekVoiceMove(event)" onpointerup="seekVoiceEnd(event)" onpointercancel="seekVoiceEnd(event)" onclick="seekVoice(event)" role="slider" aria-label="播放进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}"><div class="track"><i class="fill" id="voiceProgFill" style="width:${pct.toFixed(1)}%"></i></div><span class="voice-time" id="voiceTime">${fmtSec(cur)} / ${fmtSecMin1(dur)}</span></div>` : '';
    // 未播放时用一条静态的时长比例条，让「多长」一眼可见（原来只有文字 0:12）
    // 不足 1 秒的短语音也要显示（原来 Math.floor 会把它们变成 0，整条进度条消失）
    // 静态条与播放态进度条同构：作为条目直接子元素 + order:9，独占第二行延到容器右缘
    // （放在 voice-msg 内部会被它的宽度截断，到不了 ⭐✕ 下方）
    const actRow = (!isPlaying && durSec > 0)
      ? `<div class="voice-static"><i style="width:${Math.min(100, Math.max(4, durSec / MAX_SECONDS * 100)).toFixed(1)}%"></i></div>`
      : '';
    return `<div class="voice-item${v.id === freshVoice ? ' anim-new' : ''}${isPlaying ? ' playing' : ''}${whoCls}${theirFreshIds.includes(v.id) ? ' their-new' : ''}${voiceFav(v) ? ' is-fav' : ''}">
      <button class="play-btn${isLoading ? ' loading' : ''}" onclick="togglePlay('${escJs(v.id)}')" aria-label="${isPaused ? '继续播放' : (isPlaying ? '暂停语音' : '播放语音')}">${ico}</button>
      <div class="voice-msg">
        <div class="who"><span class="who-tag">${whoTag}</span>${whoName}<span class="dur">${fmtSecMin1(durSec)}</span></div>
        <div class="sub">${fmtTs(v.createdAt)}${voiceHeard(v) ? ' · 已听' : ''}</div>
      </div>
      ${wave}
      <div class="voice-acts">
        <button class="fav-btn" onclick="toggleVoiceFav('${escJs(v.id)}')" aria-label="${voiceFav(v) ? '取消精选' : '加入精选'}">${voiceFav(v) ? '⭐' : '☆'}</button>
        <button class="x-del" onclick="delVoice('${escJs(v.id)}')" aria-label="删除这条语音">✕</button>
      </div>
      ${actRow}
      ${prog}
    </div>`;
  }).join('');
  if (preEnter) { $('voiceList').querySelectorAll('.voice-item').forEach(el => el.classList.add('voice-pre')); }
  // 停留在语音页时，渲染完顺手预取最近几条
  const vp = $('page-voice');
  if (vp && vp.classList.contains('active')) scheduleVoicePrefetch(1200);
}
function pickVoiceFilter(k) { voiceFilter = (voiceFilter === k) ? '' : k; renderVoices(); }
async function togglePlay(id) {
  const a = voicePlayer();
  if (!a) { toast('播放器未就绪，请稍后再试'); return; }
  if (playingId === id) {
    if (voicePaused) {
      voicePaused = false;
      const p = a.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
      renderVoices();
    } else {
      try { a.pause(); } catch (e) { /* 忽略 */ }
      voicePaused = true;
      renderVoices();
    }
    return;
  }
  if (voiceLoadingId === id) return;                    // 正在下载，忽略连点
  const v = S.voices.find(x => x.id === id && !x.deleted);
  if (!v) { toast('这条语音已不存在'); return; }
  if (!v.audio) { toast('语音文件缺失 ❌'); return; }
  // 切换前先停掉上一条，避免两条同时播放
  if (playingId) {
    playingId = '';
    try { a.pause(); } catch (e) { console.warn('暂停上一条语音失败', e); }
  }
  // 已缓存的直接同步拿地址，保证 play() 仍在用户点击的手势上下文里（iOS 必需）
  let url = voiceUrlCache.get(v.audio) || null;
  if (!url) {
    voiceLoadingId = id;
    renderVoices();
    try {
      url = await getVoiceUrl(v);   // 内存 / IndexedDB / 网络三级取数
    } catch (e) {
      console.error('语音加载失败：', v.audio, e);
      if (voiceLoadingId === id) voiceLoadingId = '';
      renderVoices();
      toast(/404/.test(String(e && e.message)) ? '语音文件还没同步过来 ❌' : '语音加载失败，请检查网络 ❌');
      return;
    }
  }
  // 下载期间用户可能又点了别的语音，此时放弃本次播放，避免抢占播放状态
  if (voiceLoadingId && voiceLoadingId !== id) { renderVoices(); return; }
  voiceLoadingId = '';
  // 下载期间可能被删除或再次点击，做个兜底
  if (!S.voices.some(x => x.id === id && !x.deleted)) { renderVoices(); return; }
  playingId = id; voicePaused = false;
  renderVoices();   // 只刷新列表 UI，播放器节点常驻，不会被移出文档
  try {
    a.src = url;
    try { a.currentTime = 0; } catch (e) { /* 未就绪时忽略 */ }
    const p = a.play();
    if (p && typeof p.catch === 'function') p.catch(err => {
      const name = (err && err.name) || '';
      if (name === 'AbortError') return; // 切换 / 暂停导致的中断，正常现象
      if (name === 'NotAllowedError') { resetPlayState(); renderVoices(); toast('再点一次播放按钮试试 🎧'); return; }
      // WebM/Opus 旧录音在 iOS Safari 上解码器缺失：play() 常不报错但无声（静默失败），
      // 部分版本抛 NotSupportedError。给出明确归因，别让人以为录音坏了。
      if (name === 'NotSupportedError' || isWebmVoice(v)) {
        resetPlayState(); renderVoices();
        toast('这条是旧格式的录音（webm/opus），当前设备不支持播放 🎧');
        return;
      }
      console.warn('语音播放失败：', name, err && err.message);
    });
  } catch (e) {
    console.error('语音播放异常：', e);
    resetPlayState(); renderVoices();
    toast('播放失败，请重试 ❌');
  }
}
function delVoice(id) {
  askConfirm('确定删除这条语音吗？', () => {
    const v = S.voices.find(x => x.id === id);
    if (playingId === id) stopVoice();
    if (v && v.audio) {
      const u = voiceUrlCache.get(v.audio);
      if (u) { try { URL.revokeObjectURL(u); } catch (e) { /* 忽略 */ } voiceUrlCache.delete(v.audio); }
      voiceStore.del(v.audio); // 同时清掉本地持久缓存（撤销后会按需重新下载）
    }
    delListItem('voices', id);
    showUndo('已删除语音', () => {
      const it = S.voices.find(x => x.id === id);
      if (it) { touch(it); it.deleted = false; commit('voices'); }
    }, { doneMsg: '已撤销 ✅' });
  });
}
// 离开页面时收尾：停录音、停播放、释放语音/照片 Blob 缓存
window.addEventListener('beforeunload', () => {
  stopRecording(true);
  const a = voicePlayer();
  if (a) { try { a.pause(); } catch (e) { /* 忽略 */ } }
  voiceUrlCache.forEach(u => { try { URL.revokeObjectURL(u); } catch (e) { /* 忽略 */ } });
  voiceUrlCache.clear();
  photoCache.forEach(u => { try { URL.revokeObjectURL(u); } catch (e) { /* 忽略 */ } });
  photoCache.clear();
});
// 兜底：切换/暂停语音时浏览器可能抛出 AbortError 的 play() Promise，
// 属于正常中断而非真实错误，这里统一吞掉，避免被记录成异常日志
window.addEventListener('unhandledrejection', (e) => {
  const err = e && e.reason;
  if (err && (err.name === 'AbortError' || err.name === 'NotAllowedError')) {
    if (typeof e.preventDefault === 'function') e.preventDefault();
    console.warn('已忽略媒体播放中断：', err.name);
  }
});

/* ================= 运动记录（情侣打卡） =================
数据：S.workouts[] = { id, date:'YYYY-MM-DD', type, minutes, note, author, createdAt, updatedAt, deleted }
只记「天粒度」的一次打卡，不做步数/心率/配速这类专业台账——目标是「我动没动，TA 看得见」。
- 同一天同一人同一类型不重复建条，改为更新分钟/备注（防手滑连点）
- 不进 NOTIFY_KINDS（每打一次卡推一条太吵），页面内用关怀卡与月历表达
- author 用 myName()，与时间线/经期同一套「这是谁写的」判定，不硬编码 me 值 */
const WK_TYPES = [
  ['跑步', '🏃'], ['快走', '🚶'], ['健身', '🏋️'], ['游泳', '🏊'],
  ['骑行', '🚴'], ['瑜伽', '🧘'], ['球类', '🏸'], ['其他', '✨'],
];
const WK_TYPE_KEY = 'coupleWkType';
// 类型选择跟着本机走（localStorage），不参与云同步：两台设备的常用运动不一样
let wkType = (() => { try { return localStorage.getItem(WK_TYPE_KEY) || '跑步'; } catch (e) { return '跑步'; } })();
let wkCalY = new Date().getFullYear(), wkCalM = new Date().getMonth();
const wkValid = () => (S.workouts || []).filter(w => w && !w.deleted);
const wkIco = (t) => { const hit = WK_TYPES.find(x => x[0] === t); return hit ? hit[1] : '✨'; };
const wkWho = (w) => (w.author && w.author !== myName()) ? (w.author || 'TA') : '我';
const wkDayLabel = (ds) => {
  const p = String(ds || '').split('-');
  return p.length === 3 ? Number(p[1]) + '月' + Number(p[2]) + '日' : (ds || '');
};
// 本週（周一起）区间：与月历、经期日历同口径
function wkWeekRange() {
  const d = new Date();
  const wd = (d.getDay() + 6) % 7; // 周一 = 0
  const mon = new Date(d.getFullYear(), d.getMonth(), d.getDate() - wd);
  const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
  return [fmtDay(mon), fmtDay(sun)];
}
function wkPickType(t) {
  wkType = t;
  try { localStorage.setItem(WK_TYPE_KEY, t); } catch (e) { /* 隐私模式忽略 */ }
  renderWkTypes();
}
function renderWkTypes() {
  const box = $('wkTypes'); if (!box) return;
  box.innerHTML = WK_TYPES.map(([name, ico]) =>
    `<button class="wk-type${wkType === name ? ' on' : ''}" onclick="wkPickType('${name}')">${ico} ${name}</button>`
  ).join('');
}
function renderWkHero() {
  const hero = $('wkHero'); if (!hero) return;
  const me = myName();
  const [a, b] = wkWeekRange();
  const wk = wkValid().filter(w => w.date && w.date >= a && w.date <= b);
  const myN = wk.filter(w => w.author === me).length;
  const taN = wk.filter(w => w.author !== me).length;
  const byDate = new Set(wkValid().map(w => w.date));
  const dayOff = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return fmtDay(d); };
  // 连续天数：今天还没动不打断连续，从昨天起算；任一方有打卡就算「我们一起动了」
  let streak = 0;
  const start = byDate.has(dayOff(0)) ? 0 : 1;
  while (byDate.has(dayOff(start + streak))) streak++;
  const partner = !!(S.name1 && S.name2); // 双方名字都填了才谈「TA 这週还没动」
  const care = partner && taN === 0;
  hero.innerHTML = `<div class="wk-big">${myN + taN ? '这週我们一起动了 ' + (myN + taN) + ' 次' : '这週还没有运动打卡'}</div>`
    + `<div class="sub">${streak ? '已连续 ' + streak + ' 天有运动 🎉' : '第一次打卡，从今天开始'}</div>`
    + `<div class="wk-stat-row"><div class="wk-stat"><div class="n">${myN}</div><div class="k">我这週</div></div><div class="wk-stat"><div class="n">${taN}</div><div class="k">TA 这週</div></div></div>`
    + (care ? '<div class="sub wk-care">TA 这週还没动，<button onclick="wkInvite()">约 TA 一起</button></div>' : '');
}
function wkInvite() {
  go('timeline');
  toast('在时间线写一条，约 TA 一起动 💪');
}
function renderWkCal() {
  const ym = $('wkYm'); if (!ym) return;
  ym.textContent = `${wkCalY}年${wkCalM + 1}月`;
  const me = myName();
  const byDate = new Map(); // 'YYYY-MM-DD' → { me, ta }
  wkValid().forEach(w => {
    if (!w.date) return;
    const g = byDate.get(w.date) || { me: false, ta: false };
    if (w.author === me) g.me = true; else g.ta = true;
    byDate.set(w.date, g);
  });
  const startWd = (new Date(wkCalY, wkCalM, 1).getDay() + 6) % 7; // 周一开头，与经期日历一致
  const days = new Date(wkCalY, wkCalM + 1, 0).getDate();
  const today = fmtDay(new Date());
  let html = ['一', '二', '三', '四', '五', '六', '日'].map(w => `<div class="wd">${w}</div>`).join('');
  for (let i = 0; i < startWd; i++) html += '<div class="cal-cell dim"></div>';
  for (let d = 1; d <= days; d++) {
    const ds = `${wkCalY}-${pad(wkCalM + 1)}-${pad(d)}`;
    const g = byDate.get(ds);
    const dots = g ? `<span class="wk-dots">${g.me ? '<i class="wk-dot me"></i>' : ''}${g.ta ? '<i class="wk-dot ta"></i>' : ''}</span>` : '';
    html += `<div class="cal-cell${ds === today ? ' today' : ''}" data-d="${ds}">${d}${dots}</div>`;
  }
  $('wkCal').innerHTML = html;
}
function wkShift(n) {
  wkCalM += n;
  if (wkCalM < 0) { wkCalM = 11; wkCalY--; } else if (wkCalM > 11) { wkCalM = 0; wkCalY++; }
  renderWkCal();
}
function renderWkList() {
  const box = $('wkList'); if (!box) return;
  const all = wkValid().sort((x, y) => (x.date === y.date) ? (y.createdAt || 0) - (x.createdAt || 0) : (x.date < y.date ? 1 : -1));
  const cnt = $('wkCount'); if (cnt) cnt.textContent = all.length ? '共 ' + all.length + ' 次' : '';
  if (!all.length) {
    box.innerHTML = '<div class="empty"><i class="ico">🏃</i>还没有运动记录<br>选个类型，点一下「记下这次运动」</div>';
    return;
  }
  box.innerHTML = all.map(w => `<div class="wk-item">
    <span class="wk-ico">${wkIco(w.type)}</span>
    <div class="wk-main">
      <div class="wk-name">${esc(w.type || '运动')}${w.minutes ? ' · ' + w.minutes + ' 分钟' : ''}</div>
      <div class="wk-meta">${esc(wkDayLabel(w.date))} · ${esc(wkWho(w))}</div>
      ${w.note ? `<div class="wk-note">${esc(w.note)}</div>` : ''}
    </div>
    <button class="wk-del" onclick="delWorkout('${escJs(w.id)}')" aria-label="删除这条记录">✕</button>
  </div>`).join('');
}
function renderWorkouts() {
  renderWkTypes();
  const dIpt = $('wkDate');
  if (dIpt && !dIpt.value) dIpt.value = fmtDay(new Date());
  renderWkHero();
  renderWkCal();
  renderWkList();
}
function saveWorkout() {
  const ds = (($('wkDate') && $('wkDate').value) || fmtDay(new Date()));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ds)) { toast('日期不对，再选一次'); return; }
  if (ds > fmtDay(new Date())) { toast('还没到那天呢 😅'); return; }
  const me = myName();
  const mRaw = parseInt((($('wkMin') && $('wkMin').value) || '0'), 10);
  const minutes = Math.max(0, Math.min(600, isNaN(mRaw) ? 0 : mRaw));
  const note = ((($('wkNote') && $('wkNote').value) || '')).trim().slice(0, 40);
  const exist = wkValid().find(w => w.date === ds && w.author === me && w.type === wkType);
  if (exist) {
    if (minutes) exist.minutes = minutes;
    if (note) exist.note = note;
    touch(exist);
    commit('workouts');
    toast('已经记过这项，已更新 ✅');
  } else {
    addListItem('workouts', { id: 'wk_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), date: ds, type: wkType, minutes, note, author: me });
    toast('记下了，今天也在动 🏃');
  }
  const n = $('wkNote'); if (n) n.value = '';
  const m = $('wkMin'); if (m) m.value = '';
}
function delWorkout(id) {
  askConfirm('删除这条运动记录吗？', () => {
    delListItem('workouts', id);
    showUndo('已删除运动记录', () => {
      const it = (S.workouts || []).find(x => x.id === id);
      if (it) { touch(it); it.deleted = false; commit('workouts'); }
    }, { doneMsg: '已撤销 ✅' });
  });
}

