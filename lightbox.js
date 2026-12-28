'use strict';
/* 本文件由 index.html 拆出（2026-11 拆分）：改动后运行 node scripts/bump-sw.js 更新 SW 版本。
   加载方式：index.html 内 <script src> 阻塞加载（经期渲染在启动期被 renderAll 调用，
   灯箱虽可按需但为统一零风险处理采用同模式）。符号均为全局声明，与内联时期语义一致。 */

/* ================= 灯箱：双击/双指缩放、拖动、左右切换、下滑关闭、长按保存 ================= */
let lbList = [], lbIndex = -1;
let lbTapTimer = null;
let lbScale = 1, lbX = 0, lbY = 0;
let lbStartDist = 0, lbStartScale = 1, lbStartMid = null, lbTouch = null, lbLastTap = 0;
let lbToken = 0, lbImgReady = false, lbLongTimer = null, lbPlaceholderSrc = '', lbLastTouchTs = 0;
const lbImgEl = () => $('lightboxImg');
function lbSetPlaceholder(src) {
  const img = $('lbPhImg'); if (!img) return;
  if (src) {
    img.style.display = 'block';
    if (img.getAttribute('src') !== src) img.src = src;
  } else {
    img.style.display = 'none';
    img.removeAttribute('src');
  }
}
// 从被点开的缩略图元素取一个 data:/blob: 地址，作灯箱加载时的模糊背景
function lbOriginSrc(originEl) {
  try {
    const el = originEl && (originEl.tagName === 'IMG' ? originEl : (originEl.querySelector && originEl.querySelector('img')));
    const src = el && (el.currentSrc || el.src) || '';
    return /^(data:|blob:)/.test(src) ? src : '';
  } catch (e) { return ''; }
}
function lbShowLoading(phSrc) {
  const lb = $('lightbox'), im = lbImgEl();
  if (!lb) return 0;
  lb.classList.add('lb-loading');
  lb.classList.remove('lb-failed');
  const lt = $('lbLoadTxt'); if (lt) lt.textContent = '照片加载中…';
  lbImgReady = false;
  lbPlaceholderSrc = phSrc || '';
  lbSetPlaceholder(lbPlaceholderSrc);
  if (im) im.classList.remove('loaded');
  return ++lbToken;
}
function lbCancelPending() {
  lbToken++;
  const im = lbImgEl();
  if (im) { im.onload = null; im.onerror = null; }
}
function lbApply() {
  const im = lbImgEl(); if (!im) return;
  im.style.transform = 'translate(' + lbX + 'px,' + lbY + 'px) scale(' + lbScale + ')';
  im.style.cursor = lbScale > 1 ? 'grab' : 'zoom-in';
}
function lbClampPan() {
  const im = lbImgEl(); if (!im) return;
  const w = im.clientWidth || 1, h = im.clientHeight || 1;
  const mx = Math.max(0, (w * lbScale - w) / 2), my = Math.max(0, (h * lbScale - h) / 2);
  lbX = Math.max(-mx, Math.min(mx, lbX));
  lbY = Math.max(-my, Math.min(my, lbY));
}
function resetLbZoom() { lbScale = 1; lbX = 0; lbY = 0; lbApply(); }
function lbZoomAt(clientX, clientY, next) {
  const im = lbImgEl(); if (!im) return;
  const r = im.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const k = next / lbScale;
  lbX = (lbX - (clientX - cx)) * k + (clientX - cx);
  lbY = (lbY - (clientY - cy)) * k + (clientY - cy);
  lbScale = next; lbClampPan(); lbApply();
}
function lbDisplayUrl(url, flipFrom) {
  const lb = $('lightbox'), im = lbImgEl();
  if (!lb || !im || !url) return;
  im.onload = () => {
    lb.classList.remove('lb-loading');
    lb.classList.remove('lb-failed');
    im.classList.add('loaded');
    lbImgReady = true;
    if (flipFrom) lbFlipIn(flipFrom);
  };
  im.onerror = () => {
    lb.classList.remove('lb-loading');
    lbImgReady = false;
  };
  im.src = url;
  if (im.complete && im.naturalWidth) im.onload();
}
// 统一取图：先缩略图（内存 → IndexedDB，通常秒回），再原图兜底；未缓存时灯箱已先显示模糊占位
async function lbLoadPhoto(it, token, flipFrom) {
  if (!it) return;
  let url = it._dataUrl || '';
  let isThumb = false;
  if (!url && it.photo) {
    if (typeof photoCache !== 'undefined' && typeof THUMB_SUFFIX !== 'undefined') {
      try {
        const memo = photoCache.get(it.photo + THUMB_SUFFIX);
        if (memo) { url = memo; isThumb = true; }
      } catch (e) { /* 降级走原图 */ }
    }
    if (!url && typeof photoStore !== 'undefined' && typeof THUMB_SUFFIX !== 'undefined') {
      try {
        const tb = await photoStore.get(it.photo + THUMB_SUFFIX);
        if (tb) { url = rememberPhotoUrl(it.photo + THUMB_SUFFIX, tb); isThumb = true; }
      } catch (e) { /* 降级走原图 */ }
    }
    if (!url && typeof getPhotoCached === 'function') {
      try { url = (await getPhotoCached(it.photo)) || ''; } catch (e) { url = ''; }
    }
  }
  if (token !== lbToken || lbList[lbIndex] !== it) return;
  const lb = $('lightbox'); if (!lb || !lb.classList.contains('show')) return;
  if (!url) {
    lb.classList.remove('lb-loading');
    lb.classList.add('lb-failed');
    const lt = $('lbLoadTxt'); if (lt) lt.textContent = '照片加载失败，稍后重试';
    toast('照片加载失败 ❌', 3200, '重试', () => lbRetryCurrent());
    return;
  }
  lbDisplayUrl(url, flipFrom);
  // 缩略图先顶上；原图在后台预加载好后再替换，失败时保留缩略图
  if (it.photo && !it._dataUrl && isThumb) {
    getPhotoCached(it.photo).then(fullUrl => {
      if (!fullUrl || token !== lbToken || lbList[lbIndex] !== it) return;
      if (!$('lightbox').classList.contains('show')) return;
      const im = lbImgEl(); if (!im) return;
      if (im.getAttribute('src') === fullUrl) return;
      const pre = new Image();
      pre.onload = () => {
        if (token !== lbToken || lbList[lbIndex] !== it) return;
        const cur = lbImgEl(); if (!cur) return;
        cur.onload = null; cur.onerror = null;
        cur.src = fullUrl;
        cur.classList.add('loaded');
        lbImgReady = true;
      };
      pre.src = fullUrl;
    }).catch(() => {});
  }
}
function lbRetryCurrent() {
  const it = lbList[lbIndex];
  if (!it) return;
  const token = lbShowLoading(lbPlaceholderSrc);
  lbLoadPhoto(it, token, null);
}
function lbChrome() {
  const it = lbList[lbIndex] || {};
  curWallId = it.wallId || null;
  const multi = lbList.length > 1;
  $('lbPrev').classList.toggle('show', multi);
  $('lbNext').classList.toggle('show', multi);
  // 多图显示序号；单图但有说明（待上传照片）时显示说明文字
  $('lbCount').textContent = multi ? (lbIndex + 1) + ' / ' + lbList.length : (lbStaticCaption || '');
  $('lbDel').classList.toggle('show', !!curWallId);
}
async function lbStep(dir) {
  if (lbList.length < 2) return;
  lbIndex = (lbIndex + dir + lbList.length) % lbList.length;
  const it = lbList[lbIndex];
  curWallId = it.wallId || null;
  lbChrome(); resetLbZoom();
  const token = lbShowLoading('');
  lbLoadPhoto(it, token, null);
}
function closeLightbox() {
  clearTimeout(lbTapTimer); lbLastTap = 0;
  if (lbLongTimer) { clearTimeout(lbLongTimer); lbLongTimer = null; }
  lbCancelPending();
  const lb = $('lightbox');
  if (lb) { lb.classList.remove('show'); lb.classList.remove('lb-loading'); lb.classList.remove('lb-failed'); }
  const im = $('lightboxImg');
  if (im) { im.style.transform = ''; im.style.cursor = 'zoom-in'; im.classList.remove('loaded'); }
  lbImgReady = false; lbPlaceholderSrc = ''; lbSetPlaceholder('');
  curWallId = null; lbList = []; lbIndex = -1;
  lbStaticCaption = '';
  const c = $('lbCount'); if (c) c.textContent = '';
  ovPop('lightbox');
}
// 长按保存：优先系统分享面板（iOS「存储图像」入相册），否则触发下载
async function lbSaveCurrent() {
  if (!lbImgReady) { toast('照片还在加载，稍等一下…'); return; }
  const im = lbImgEl(); const src = im && im.getAttribute('src');
  if (!src) { toast('图片还没加载好'); return; }
  try {
    const resp = await fetch(src);
    const blob = await resp.blob();
    const type = blob.type || 'image/jpeg';
    const ext = type.indexOf('png') >= 0 ? 'png' : (type.indexOf('webp') >= 0 ? 'webp' : 'jpg');
    const name = 'couple-photo-' + Date.now() + '.' + ext;
    const file = new File([blob], name, { type: type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: '保存照片' });
        toast('已打开分享面板，选「存储图像」即可保存到相册');
        return;
      } catch (e) {
        if (e && e.name === 'AbortError') return;
      }
    }
    const u = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = u; a.download = name; a.style.display = 'none';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(u); } catch (e) {} }, 8000);
    toast('已开始下载照片，可在相册 / 下载中查看');
  } catch (e) {
    toast('保存失败，请长按图片手动保存');
  }
}
(() => {
  const lb = $('lightbox'); if (!lb) return;
  lb.addEventListener('touchstart', e => {
    if (e.target.closest && e.target.closest('button')) return;
    lbLastTouchTs = Date.now();
    if (lbLongTimer) { clearTimeout(lbLongTimer); lbLongTimer = null; }
    if (e.touches.length === 2) {
      const a = e.touches[0], b = e.touches[1];
      lbStartDist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
      lbStartScale = lbScale;
      lbStartMid = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
      lbTouch = null;
    } else if (e.touches.length === 1) {
      const t = e.touches[0];
      lbTouch = { x0: t.clientX, y0: t.clientY, t0: Date.now(), moved: false, long: false, baseX: lbX, baseY: lbY };
      // 长按 620ms 保存；期间抬手前移动则取消
      lbLongTimer = setTimeout(() => {
        lbLongTimer = null;
        if (!lbTouch || lbTouch.moved || lbScale > 1.02) return;
        lbTouch.long = true;
        try { if (navigator.vibrate) navigator.vibrate(12); } catch (err) { /* 忽略 */ }
      }, 620);
    }
  }, { passive: false });
  lb.addEventListener('touchmove', e => {
    if (e.target.closest && e.target.closest('button')) return;
    if (e.touches.length === 2) {
      e.preventDefault();
      const a = e.touches[0], b = e.touches[1];
      const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
      const next = Math.max(1, Math.min(4, lbStartScale * dist / lbStartDist));
      lbZoomAt(lbStartMid.x, lbStartMid.y, next);
      return;
    }
    if (e.touches.length !== 1 || !lbTouch) return;
    e.preventDefault();
    const t = e.touches[0];
    const dx = t.clientX - lbTouch.x0, dy = t.clientY - lbTouch.y0;
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
      lbTouch.moved = true;
      if (lbLongTimer) { clearTimeout(lbLongTimer); lbLongTimer = null; }
    }
    if (lbScale > 1.02) { lbX = lbTouch.baseX + dx; lbY = lbTouch.baseY + dy; lbClampPan(); lbApply(); }
  }, { passive: false });
  lb.addEventListener('touchend', e => {
    if (e.target.closest && e.target.closest('button')) return;
    if (e.touches.length) return;
    if (lbLongTimer) { clearTimeout(lbLongTimer); lbLongTimer = null; }
    const t = e.changedTouches[0];
    const now = Date.now();
    if (lbStartDist && lbScale <= 1.05) { lbStartDist = 0; if (lbScale < 1.02) resetLbZoom(); return; }
    if (!lbTouch) return;
    if (lbTouch.long) { lbTouch = null; lbSaveCurrent(); return; }
    const dx = t.clientX - lbTouch.x0, dy = t.clientY - lbTouch.y0, dt = now - lbTouch.t0;
    if (lbScale <= 1.02) {
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.2 && dt < 600) lbStep(dx < 0 ? 1 : -1);
      else if (dy > 90 && Math.abs(dy) > Math.abs(dx) * 1.2) closeLightbox();
      else if (!lbTouch.moved) {
        if (now - lbLastTap < 300) {
          // 双击：取消上一次单击排的「延迟关闭」，再做缩放
          clearTimeout(lbTapTimer); lbLastTap = 0; lbTapTimer = null;
          lbZoomAt(t.clientX, t.clientY, 2.4);
        } else {
          lbLastTap = now;
          clearTimeout(lbTapTimer);
          lbTapTimer = setTimeout(() => { lbLastTap = 0; lbTapTimer = null; closeLightbox(); }, 280);
        }
      }
    }
    lbTouch = null;
  }, { passive: false });
  lb.addEventListener('touchcancel', () => {
    if (lbLongTimer) { clearTimeout(lbLongTimer); lbLongTimer = null; }
    lbTouch = null;
  });
  lb.addEventListener('dblclick', e => {
    // 桌面端双击缩放。触发即说明用户想放大，取消掉单击的「延迟关闭」，
    // 否则 touchend 里那个 280ms 定时器会把刚放大的图关掉（双击失效的根因）
    clearTimeout(lbTapTimer); lbLastTap = 0; lbTapTimer = null;
    if (lbScale > 1.02) resetLbZoom(); else lbZoomAt(e.clientX, e.clientY, 2.4);
  });
  lb.addEventListener('contextmenu', e => {
    // 触屏长按已由自己的计时器接管保存；桌面右键仍保留浏览器原生菜单
    if (Date.now() - lbLastTouchTs < 1500 && e.target && e.target.closest && e.target.closest('#lightboxImg')) e.preventDefault();
  });
})();
