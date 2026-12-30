/* ================= 年度小结：纯本地统计，不写库 ================= */
/* 年度小结分享卡片：renderSummary 每次渲染时把统计结果暂存到 SUM_STATS，
   点「生成分享图」时用它画 canvas（不重新统计，保证看到的=分享出去的） */
let SUM_STATS = null;
let SUM_MONTH = ''; // '' = 年度视图；'YYYY-MM' = 月度小报（可跨年；不能超过当前月）
function sumThisMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function sanitizeSummaryMonth(m) {
  m = String(m || '').trim();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) return '';
  return m <= sumThisMonth() ? m : sumThisMonth();
}
/* 地址栏同步月份（replaceState 不新增历史；只有在小结页时才改） */
function sumSyncHash() {
  if (typeof currentPage !== 'function' || currentPage() !== 'summary') return;
  const h = SUM_MONTH ? '#summary?month=' + SUM_MONTH : '#summary';
  try {
    history.replaceState({ p: 'summary', params: SUM_MONTH ? { month: SUM_MONTH } : null }, '', h);
    if (typeof curRouteKey !== 'undefined') curRouteKey = h;
  } catch (e) {}
}
function sumSetMonth(m, opts) {
  opts = opts || {};
  SUM_MONTH = sanitizeSummaryMonth(m);
  if (!opts.noHash) sumSyncHash();
  if (!opts.noRender) renderSummary();
}
function sumShiftMonth(delta) {
  const base = SUM_MONTH || sumThisMonth();
  const d = new Date(Number(base.slice(0, 4)), Number(base.slice(5, 7)) - 1 + delta, 1);
  const target = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  if (target > sumThisMonth()) return;
  sumSetMonth(target);
}
function sumShowYear() { sumSetMonth(''); }
function sumOpenMonth() { sumSetMonth(SUM_MONTH || sumThisMonth()); }
function renderSummary() {
  const root = $('sumRoot');
  if (!root) return;
  const now = new Date(), Y = now.getFullYear();
  const month = sanitizeSummaryMonth(SUM_MONTH);
  SUM_MONTH = month;
  const inMonth = !!month;
  const mLabel = inMonth ? `${month.slice(0, 4)} 年 ${Number(month.slice(5, 7))} 月` : '';
  const inYear = (d) => { d = String(d || ''); return inMonth ? d.slice(0, 7) === month : (d >= `${Y}-01-01` && d <= `${Y}-12-31`); };
  const tl = (S.timeline || []).filter(x => !x.deleted);
  const voices = (S.voices || []).filter(x => !x.deleted);
  const wall = (S.wall || []).filter(x => !x.deleted);
  const caps = (S.capsules || []).filter(x => !x.deleted);
  const wishes = (S.wishes || []).filter(x => !x.deleted);
  // 时间线：按记录内的 date 字段归年（或归月）；没有 date 的按 createdAt
  const dayOf = (x) => x.date || (x.createdAt ? fmtDay(new Date(x.createdAt)) : '');
  const tlY = tl.filter(t => inYear(dayOf(t)));
  const vY = voices.filter(v => v.createdAt && inYear(fmtDay(new Date(v.createdAt))));
  const wY = wall.filter(p => p.createdAt && inYear(fmtDay(new Date(p.createdAt))));
  const cY = caps.filter(c => c.unlockAt && inYear(String(c.unlockAt).slice(0, 10)));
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
  const photoCount = tlY.reduce((s, t) => s + itemPhotos(t).length, 0) + wY.length;
  SUM_STATS = { Y, a, b, month, M: inMonth ? Number(month.slice(5, 7)) : 0, records: tlY.length, streak: maxStreak, total,
    voices: vY.length, voiceStr: vStr, wall: wY.length, photos: photoCount, caps: cY.length,
    wishDone: wshY.filter(w => w.done).length, wishNew: wshY.length,
    tags: topTags, places: topPlaces };
  // 导航：年度 → 有数据的月份快捷入口；月度 → 上月/下月/全年
  let nav = '';
  if (inMonth) {
    const nd = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1);
    const canNext = `${nd.getFullYear()}-${String(nd.getMonth() + 1).padStart(2, '0')}` <= sumThisMonth();
    nav = `<div class="sum-mnav"><button class="sm-btn" onclick="sumShiftMonth(-1)" aria-label="上个月">‹</button><span class="sm-label">${mLabel}</span><button class="sm-btn" onclick="sumShiftMonth(1)" aria-label="下个月"${canNext ? '' : ' disabled'}>›</button><button class="sm-year" onclick="sumShowYear()">全年</button></div>`;
  } else {
    const monthCounts = {};
    const addM = (d) => { const m = String(d || '').slice(0, 7); if (m.slice(0, 4) === String(Y)) monthCounts[m] = (monthCounts[m] || 0) + 1; };
    tl.forEach(t => addM(dayOf(t)));
    voices.forEach(v => addM(v.createdAt ? fmtDay(new Date(v.createdAt)) : ''));
    wall.forEach(p => addM(p.createdAt ? fmtDay(new Date(p.createdAt)) : ''));
    const mks = Object.keys(monthCounts).sort();
    nav = `<div class="sum-mnav"><span class="sm-label">${Y} 年全年</span><button class="sm-year" onclick="sumOpenMonth()">看本月</button></div>` +
      (mks.length ? `<div class="sum-mchips">${mks.map(mm => `<button class="chip" onclick="sumSetMonth('${mm}')">${Number(mm.slice(5))} 月 · ${monthCounts[mm]} 条</button>`).join('')}</div>` : '');
  }
  const scopeWord = inMonth ? '这个月' : '今年';
  const scopeEnd = inMonth ? '这个月的两端' : '这一年的两端';
  root.innerHTML = `
  <div class="sum-head">
    <div class="sum-yr">${a} ♥ ${b} · ${inMonth ? mLabel + ' 小报' : Y + ' 年度小结'}</div>
    <div class="sum-big">${tlY.length} 条记录</div>
    <div class="sum-sub">最长连续 ${maxStreak} 天 · 我们在一起的总天数第 ${total} 天</div>
    <button class="sum-share-btn" onclick="shareSummary()">📸 生成分享图</button>
  </div>
  ${nav}
  <div class="sum-grid">
    <div class="sum-cell"><div class="sc-num">${vY.length}<small>段</small></div><div class="sc-lab">语音留言 · 共 ${vStr}</div></div>
    ${inMonth
      ? `<div class="sum-cell"><div class="sc-num">${photoCount}<small>张</small></div><div class="sc-lab">照片 · 记录与照片墙</div></div>`
      : `<div class="sum-cell"><div class="sc-num">${wY.length}<small>张</small></div><div class="sc-lab">照片墙新增</div></div>`}
    <div class="sum-cell"><div class="sc-num">${cY.length}<small>封</small></div><div class="sc-lab">时间胶囊（${inMonth ? '本月' : '本年'}到期）</div></div>
    <div class="sum-cell"><div class="sc-num">${wshY.filter(w => w.done).length}<small>/ ${wshY.length}</small></div><div class="sc-lab">心愿完成 / 新增</div></div>
  </div>
  ${topTags.length ? `<div class="sum-card"><h3>${scopeWord}最常用的标签</h3>${topTags.map(([t, n]) => `<span class="chip on" style="margin:0 6px 4px 0">${esc(t)} ×${n}</span>`).join('')}</div>` : ''}
  ${topPlaces.length ? `<div class="sum-card"><h3>${scopeWord}一起去过的地方 · ${topPlaces.length} 个</h3>${topPlaces.map(([pl, n]) => `<span class="chip on" style="margin:0 6px 4px 0">📍${esc(pl)}${n > 1 ? ' ×' + n : ''}</span>`).join('')}</div>` : ''}
  ${first || last ? `<div class="sum-card"><h3>${scopeEnd}</h3>${first ? `<div class="sum-quote">${esc(first.text || (itemPhotos(first).length ? `📷 ${itemPhotos(first).length} 张照片` : '（无文字）'))}<span class="sq-when">${esc(first.date)} · ${esc(first.author || '')} 写下</span></div>` : ''}${last && last.id !== first.id ? `<div class="sum-quote">${esc(last.text || (itemPhotos(last).length ? `📷 ${itemPhotos(last).length} 张照片` : '（无文字）'))}<span class="sq-when">${esc(last.date)} · ${esc(last.author || '')} 写下</span></div>` : ''}</div>` : ''}
  ${tlY.length || vY.length || wY.length ? '' : `<div class="sum-empty"><span class="se-ico">🌱</span>${inMonth ? mLabel + ' 还没有记录。' : Y + ' 年还没有记录。<br>从今天开始，一起把这一年填满吧。'}</div>`}`;
}
/* ---- 年度小结分享卡片：纯 canvas 绘制（无照片依赖，离线可生成） ---- */
async function shareSummary() {
  if (!SUM_STATS) { toast('先打开小结页'); return; }
  const st = SUM_STATS;
  const isMonth = !!st.month;
  toast(isMonth ? '正在生成月度分享图…' : '正在生成年度分享图…');
  const W = 1080, H = 1440;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  // 背景：粉色渐变（与主题 hero-grad 同系）
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#ff8fa8'); bg.addColorStop(0.6, '#f5577f'); bg.addColorStop(1, '#e9407a');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  // 装饰爱心（淡白，随机分布，固定种子避免每次生成不同）
  let seed = st.month ? parseInt(st.month.replace('-', ''), 10) : st.Y * 7919;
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
  y = scDrawLine(ctx, isMonth ? `${st.Y} 年 ${st.M} 月小报` : `${st.Y} 年度小结`, 84, y + 96, 'rgba(255,255,255,.92)', '600 46px -apple-system, sans-serif');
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
    ['📷', isMonth ? `照片 ${st.photos} 张` : `照片墙新增 ${st.wall} 张`],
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
    sy = scDrawLine(ctx, `📍 ${isMonth ? '这个月' : '今年'}去过 ${st.places.length} 个地方`, px, sy, '#fff', '600 38px -apple-system, sans-serif');
    scDrawLine(ctx, placeStr, px, sy + 56, 'rgba(255,255,255,.85)', '34px -apple-system, sans-serif');
  }
  // 底部落款
  scDrawLine(ctx, '— 记录于情侣小站 —', W / 2 - 190, H - 70, 'rgba(255,255,255,.75)', '30px -apple-system, sans-serif');
  const dataUrl = cv.toDataURL('image/jpeg', 0.92);
  const blob = dataUrlToBlob(dataUrl);
  if (!blob) { toast('生成失败，请重试'); return; }
  const file = new File([blob], isMonth ? `month-${st.month}.jpg` : `annual-${st.Y}.jpg`, { type: 'image/jpeg' });
  const shareText = isMonth
    ? `${st.a} ♥ ${st.b} 的 ${st.Y} 年 ${st.M} 月小报：${st.records} 条记录，最长连续 ${st.streak} 天 ❤`
    : `${st.a} ♥ ${st.b} 的 ${st.Y}：${st.records} 条记录，最长连续 ${st.streak} 天 ❤`;
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text: shareText, title: isMonth ? '月度小报' : '年度小结' });
      buzz(15);
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
  }
  openDataUrlPreview(dataUrl, isMonth ? '月度分享图已生成：长按或右键保存' : '年度分享图已生成：长按或右键保存');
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
    `<div class="card"><div class="bin-tip">删除的内容在这里保留 30 天（照片另按 3 天宽限回收）。恢复后会重新更新到另一台设备。</div>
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
async function tlEditSave() {
  if (!tlEditId || uploading) return;
  const it = S.timeline.find(x => x.id === tlEditId && !x.deleted);
  if (!it) { tlComposeClose(); return; }
  const text = $('tlText').value.trim();
  const kept = tlEditOrigPhotos.filter(p => !tlEditRemoved.has(p));
  const removed = tlEditOrigPhotos.filter(p => tlEditRemoved.has(p));
  const addedPaths = [];
  if (tlEditAdded.length) {
    uploading = true;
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
    } catch (e) { hideUpload(); toast('照片上传失败，稍后重试 ❌'); return; } finally { uploading = false; hideUpload(); tlSyncInputUI(); }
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
  it.text = text; it.tag = tlTag;
  const ep = ($('tlPlace').value || '').trim().slice(0, 50);
  if (ep) { it.place = ep; rememberPlace(ep); } else delete it.place; // 清空 = 移除地点
  const dateChanged = ($('tlDate').value || it.date) !== it.date;
  it.date = $('tlDate').value || it.date;
  touch(it);
  // 日期没变：只换这一条的节点；日期变了要重排，交给全量渲染
  if (!dateChanged && tlIncrementalUpdate(it)) tlSkipRender = 1;
  commit('timeline', 'trash');
  tlComposeClose();
  toast('已保存 ✏️');
}
