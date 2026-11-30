'use strict';
/* 本文件由 index.html 拆出（2026-11 拆分）：改动后运行 node scripts/bump-sw.js 更新 SW 版本。
   加载方式：index.html 内 <script src> 阻塞加载（经期渲染在启动期被 renderAll 调用，
   灯箱虽可按需但为统一零风险处理采用同模式）。符号均为全局声明，与内联时期语义一致。 */

/* ================= 灯箱：双击/双指缩放、拖动、左右切换 ================= */
let lbList = [], lbIndex = -1;
let lbTapTimer = null;
let lbScale = 1, lbX = 0, lbY = 0;
let lbStartDist = 0, lbStartScale = 1, lbStartMid = null, lbTouch = null, lbLastTap = 0;
const lbImgEl = () => $('lightboxImg');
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
  // 编辑面板里「新加的照片」只有 dataURL、没有云端路径，直接用它
  const url = it._dataUrl || (it.photo ? await getPhotoCached(it.photo) : '');
  if (!url) return;
  lbImgEl().src = url;
  curWallId = it.wallId || null;
  lbChrome(); resetLbZoom();
}
function closeLightbox() {
  clearTimeout(lbTapTimer); lbLastTap = 0;
  const lb = $('lightbox'); if (lb) lb.classList.remove('show');
  const im = $('lightboxImg'); if (im) { im.style.transform = ''; im.style.cursor = 'zoom-in'; }
  curWallId = null; lbList = []; lbIndex = -1;
  lbStaticCaption = '';
  const c = $('lbCount'); if (c) c.textContent = '';
  ovPop('lightbox');
}
(() => {
  const lb = $('lightbox'); if (!lb) return;
  lb.addEventListener('touchstart', e => {
    if (e.target.closest && e.target.closest('button')) return;
    if (e.touches.length === 2) {
      const a = e.touches[0], b = e.touches[1];
      lbStartDist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
      lbStartScale = lbScale;
      lbStartMid = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
      lbTouch = null;
    } else if (e.touches.length === 1) {
      const t = e.touches[0];
      lbTouch = { x0: t.clientX, y0: t.clientY, t0: Date.now(), moved: false, baseX: lbX, baseY: lbY };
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
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) lbTouch.moved = true;
    if (lbScale > 1.02) { lbX = lbTouch.baseX + dx; lbY = lbTouch.baseY + dy; lbClampPan(); lbApply(); }
  }, { passive: false });
  lb.addEventListener('touchend', e => {
    if (e.target.closest && e.target.closest('button')) return;
    if (e.touches.length) return;
    const t = e.changedTouches[0];
    const now = Date.now();
    if (lbStartDist && lbScale <= 1.05) { lbStartDist = 0; if (lbScale < 1.02) resetLbZoom(); return; }
    if (!lbTouch) return;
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
  lb.addEventListener('dblclick', e => {
    // 桌面端双击缩放。触发即说明用户想放大，取消掉单击的「延迟关闭」，
    // 否则 touchend 里那个 280ms 定时器会把刚放大的图关掉（双击失效的根因）
    clearTimeout(lbTapTimer); lbLastTap = 0; lbTapTimer = null;
    if (lbScale > 1.02) resetLbZoom(); else lbZoomAt(e.clientX, e.clientY, 2.4);
  });
})();
