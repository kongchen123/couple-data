'use strict';
/* 本文件由 index.html 拆出（2026-11 拆分）：改动后运行 node scripts/bump-sw.js 更新 SW 版本。
   加载方式：index.html 内 <script src> 阻塞加载（经期渲染在启动期被 renderAll 调用，
   灯箱虽可按需但为统一零风险处理采用同模式）。符号均为全局声明，与内联时期语义一致。 */

/* ================= 经期记录 & 预测 ================= */
let calY = new Date().getFullYear(), calM = new Date().getMonth();
// 经期列表缓存：数据变更处（commit / importData / hydrateFromMirror）调用 invalidatePeriods() 失效，避免每次渲染重复过滤排序
let _periodsCache = null;
function invalidatePeriods() { _periodsCache = null; }
const validPeriods = () => _periodsCache || (_periodsCache = (S.periods || []).filter(p => p && !p.deleted && p.start).sort((a, b) => a.start < b.start ? 1 : -1));
// 本机是否亲手记过经期：老记录没有 author 字段时，首页靠它区分「管理态 / 关怀卡」。
// 认不出记录人时一律按关心方显示（2026-12-08 修的 bug：旧回退把男方判成了录入方）
const PERIOD_REC_KEY = scopedKey('couplePeriodRecorder');
function markPeriodRecorded() { try { localStorage.setItem(PERIOD_REC_KEY, '1'); } catch (e) {} }
function periodRecorderClaimed() { try { return localStorage.getItem(PERIOD_REC_KEY) === '1'; } catch (e) { return false; } }
// 首页是否常显「下次预计」：默认关（只在经期中 / 临近 3 天才出关怀卡），用户可在经期页手动打开
const PERIOD_SHOW_ALWAYS_KEY = scopedKey('couplePeriodShowAlways');
function periodShowAlways() { try { return localStorage.getItem(PERIOD_SHOW_ALWAYS_KEY) === '1'; } catch (e) { return false; } }
function setPeriodShowAlways(on) {
  try { localStorage.setItem(PERIOD_SHOW_ALWAYS_KEY, on ? '1' : '0'); } catch (e) {}
  renderPeriods(); renderHomePeriod();
  toast(on ? '首页平时也会显示下次预计 🙈' : '首页平时不再显示经期卡片 🔒');
}
function claimPeriodRecorder() {
  markPeriodRecorded();
  markPeriodsAsMine();
  toast('好的，这段记录就按你记的来显示');
  renderHomePeriod(); renderPeriods();
}
// 认领时把没有 author 的老记录都补上当前用户名，之后两端都能识别
function markPeriodsAsMine() {
  const me = myName();
  let n = 0;
  (S.periods || []).forEach(p => { if (p && !p.deleted && !p.author) { p.author = me; touch(p); n++; } });
  if (n) commit('periods');
}
// 日期显示：今年只显示「11月2日」，跨年补上年份，列表更易读
const mdLabel = (ds) => {
  const d = parseDay(ds); if (isNaN(d.getTime())) return ds || '';
  const md = (d.getMonth() + 1) + '月' + d.getDate() + '日';
  return d.getFullYear() === new Date().getFullYear() ? md : d.getFullYear() + '年' + md;
};
// 平均周期：取最近几次相邻开始日间隔，剔除 21~45 天之外的异常值；样本不足时用配置默认值
// 兜底时强制夹到 21~45：periodCfg 来自云端数据，负数/0 会让 nextPeriod 的 while 变成死循环
function cfgCycle() {
  const v = Number(S.periodCfg && S.periodCfg.cycle);
  return v >= 21 && v <= 45 ? v : 28;
}
function avgCycle() {
  const ps = validPeriods();
  if (ps.length < 2) return cfgCycle();
  const gaps = [];
  for (let i = 0; i < Math.min(ps.length - 1, 5); i++) {
    const g = diffDays(ps[i].start, ps[i + 1].start);
    if (g >= 21 && g <= 45) gaps.push(g);
  }
  return gaps.length ? Math.round(gaps.reduce((s, x) => s + x, 0) / gaps.length) : cfgCycle();
}
// 平均经期长度：有结束日的记录取平均（1~10 天内视为有效），否则用配置默认值
function avgLen() {
  const ps = validPeriods().filter(p => p.end);
  const fallback = Number(S.periodCfg && S.periodCfg.len);
  const def = fallback >= 1 && fallback <= 10 ? fallback : 5;
  if (!ps.length) return def;
  const lens = ps.map(p => Math.max(1, diffDays(p.end, p.start) + 1)).filter(x => x <= 10);
  return lens.length ? Math.round(lens.reduce((s, x) => s + x, 0) / lens.length) : def;
}
// 下次经期预测：最近一次开始日 + 平均周期；长期未记录时按周期推进到未来，避免一直显示过去的日期
function nextPeriod() {
  const ps = validPeriods();
  if (!ps.length) return null;
  const nx = parseDay(ps[0].start);
  const cyc = Math.max(21, Math.min(45, avgCycle())); // 下限兜底：cyc <= 0 会让下面的 while 永远不结束
  nx.setDate(nx.getDate() + cyc);
  const t = today0();
  while (nx < t) nx.setDate(nx.getDate() + cyc);
  return nx;
}
// 某天的状态：'on' = 经期记录中，'pred' = 预测经期
// 进行中（无结束日）的记录最多标到开始日 + ONGOING_MAX 天：
// 否则 !p.end 会让「所有未来日期」都变成经期中——日历整片标红、预测全失效，
// 用户会误以为数据错了而反复删建（实测已因此产生 29 条墓碑）
const ONGOING_MAX = 10;
// 进行中的记录是否已超期未补结束日（用于在页面上提示，而不是默默染红日历）
function dayState(ds) {
  for (const p of validPeriods()) {
    if (ds < p.start) continue;                    // 早于开始日的日期不属于本次
    if (p.end) { if (ds <= p.end) return 'on'; }   // 有结束日：区间内
    else if (diffDays(ds, p.start) < ONGOING_MAX) return 'on'; // 进行中：最多 10 天
  }
  const nx = nextPeriod();
  if (nx) {
    for (let k = 0; k < avgLen(); k++) {
      const d = addDays(nx, k);
      if (fmtDay(d) === ds) return 'pred';
    }
  }
  return '';
}
/* ---- 日历点选 / 拖选记录经期（替代原表单） ---- */
let calDrag = null;   // 按住拖选中的范围 { start, end }
let calPending = '';  // 两步点选：已选的开始日，等待第二次点击
let calPendingAt = 0; // 第一次点击的时间戳：超过 2 分钟未点第二下就作废，避免隔一阵再点时连成一个大区间
let calPick = null;   // 待确认的区间 { start, end }（拖选/两步点选都走这里，不点保存不会写入）
// 高亮当前点选/拖选范围（日历重渲染 / 跨月导航后保持）
function paintCalPick() {
  const src = calPick || calDrag || (calPending ? { start: calPending, end: '' } : null);
  document.querySelectorAll('#calGrid .cal-cell[data-d]').forEach(c => {
    let on = false;
    if (src && src.start) {
      const lo = src.start < (src.end || src.start) ? src.start : (src.end || src.start);
      const hi = src.start < (src.end || src.start) ? (src.end || src.start) : src.start;
      on = c.dataset.d >= lo && c.dataset.d <= hi;
    }
    c.classList.toggle('pick', on);
  });
}
// 查重：新区间与已有有效记录是否重叠/重复。经期不可能同时有两段，重叠几乎必然是手滑
// 返回 null = 无冲突；否则返回 { type, rec }：'same' 完全相同 / 'overlap' 有交叠 / 'cover' 被包含
function checkPeriodConflict(start, end) {
  const s = start, e = end || start;
  for (const p of validPeriods()) {
    const ps = p.start, pe = p.end || p.start;
    if (s === ps && e === pe) return { type: 'same', rec: p };
    if (s <= pe && e >= ps) return { type: 'overlap', rec: p };
  }
  return null;
}
// 提交一段经期：开始 = 结束（同一天两次）视为「进行中」，end 留空
function commitCalPeriod(start, end) {
  const e2 = start === end ? '' : end;
  // 写入前最后一道闸：重叠/重复一律拦下，交用户自己判断（重叠可能是补填结束日）
  const cf = checkPeriodConflict(start, e2);
  if (cf) {
    const range = cf.rec.start + (cf.rec.end ? ' ~ ' + cf.rec.end : ' 起');
    const msg = cf.type === 'same'
      ? `已经有一段完全相同的记录（${range}），无需重复添加`
      : `这段时间与已有记录（${range}）重叠了`;
    toast('❌ ' + msg);
    buzz && buzz(40);
    return;
  }
  const id = uid();
  addListItem('periods', { id, start, end: e2, author: myName() });
  markPeriodRecorded();
  toast(start === e2 ? `已记下 🌹 ${mdLabel(start)} 开始` : `已记下 🌹 ${mdLabel(start)} ~ ${mdLabel(end)}`);
  // 记错了不必先删：给一次撤销机会
  showUndo('已记录经期', () => {
    const it = (S.periods || []).find(x => x.id === id);
    if (it) { touch(it); it.deleted = true; commit('periods'); }
  });
}
// 两步点选：第一次点 = 开始日；第二次点 = 结束日（同一天 = 进行中）
// 改成与拖选一致：第二下只出确认条，点「保存」才写入，避免手滑多出一条
function handleCalTap(d) {
  // 未来日期不记录：否则很容易把「预测到的日子」点成一条真实记录，之后预测全乱
  if (d > fmtDay(new Date())) { toast('未来的日子先不记，到了那天再点'); return; }
  // 上次第一下点得太久没跟第二下（>2 分钟），直接作废，避免隔一阵回来点成跨天大区间
  if (calPending && Date.now() - calPendingAt > 120000) {
    calPending = '';
    toast('已选开始日过期，请重新点选第一下');
    paintCalPick();
  }
  if (!calPending) {
    calPick = null; hideCalConfirm();
    calPending = d; calPendingAt = Date.now();
    paintCalPick();
    toast('已选开始日，再点结束日（同一天 = 进行中）');
  } else if (calPending === d) {
    // 同一天点两下 = 一整天，仍走确认条，不再直接落库
    calPick = { start: d, end: d };
    calPending = ''; calPendingAt = 0;
    showCalConfirm();
  } else {
    const s = calPending < d ? calPending : d;
    const e = calPending < d ? d : calPending;
    calPick = { start: s, end: e };
    calPending = ''; calPendingAt = 0;
    showCalConfirm();
  }
  paintCalPick();
}
// 拖选确认条：拖动/两步点选都只产生预览区间，必须点「保存」才写入，避免手滑多出一条记录
function showCalConfirm() {
  const bar = $('calConfirm'); if (!bar || !calPick) return;
  const oneDay = calPick.start === calPick.end;
  const n = oneDay ? 1 : diffDays(calPick.end, calPick.start) + 1;
  const txt = oneDay
    ? `${mdLabel(calPick.start)} · 进行中（只有开始日）`
    : `${mdLabel(calPick.start)} ~ ${mdLabel(calPick.end)} · 共 ${n} 天`;
  // 提前提示冲突：能保存但会拦住，把原因写在确认条上，比点保存完才报错可读
  const cf = checkPeriodConflict(calPick.start, oneDay ? '' : calPick.end);
  $('calConfirmTxt').textContent = cf ? '⚠️ 与已有记录重叠，无法保存' : txt;
  bar.classList.toggle('conflict', !!cf);
  // 冲突时把保存按钮置灰，避免用户反复点
  const saveBtn = bar.querySelector('.btn.small');
  if (saveBtn) { saveBtn.disabled = !!cf; saveBtn.textContent = cf ? '重叠' : '保存'; }
  bar.classList.add('show');
}
function hideCalConfirm() { const bar = $('calConfirm'); if (bar) bar.classList.remove('show'); }
function calConfirmSave() {
  if (!calPick) return;
  const s = calPick.start, e = calPick.end;
  // 双重保险：确认条虽然置灰了保存按钮，但键盘回车/外部调用仍可能进来
  const cf = checkPeriodConflict(s, e === s ? '' : e);
  if (cf) { toast('❌ 与已有记录重叠，已取消'); return; }
  calPick = null; calPending = ''; calPendingAt = 0; hideCalConfirm(); paintCalPick();
  commitCalPeriod(s, e);
}
function calCancelPick() {
  calPick = null; calPending = ''; calPendingAt = 0; hideCalConfirm(); paintCalPick();
  toast('已取消');
}
(() => {
  const grid = $('calGrid');
  if (!grid) return;
  let suppressClick = false; // 拖选提交后吞掉紧随的 click，避免误入两步点选
  let startX = 0, startY = 0, axis = null; // axis: 'x' 横向拖选 / 'y' 竖向（交还页面滚动）
  const TRIGGER = 10; // 位移超过 10px 才判方向，普通点击不受影响
  const cellDate = (el) => { const c = el && el.closest ? el.closest('.cal-cell[data-d]') : null; return c ? c.dataset.d : ''; };
  const atPoint = (x, y) => cellDate(document.elementFromPoint(x, y));
  grid.addEventListener('pointerdown', e => {
    const d = cellDate(e.target);
    if (!d) return;
    calPick = null; hideCalConfirm(); // 开始新选择时清掉上次的待确认区间
    calDrag = { start: d, end: '' };
    startX = e.clientX; startY = e.clientY; axis = null;
    paintCalPick();
  });
  grid.addEventListener('pointermove', e => {
    if (!calDrag) return;
    const dx = e.clientX - startX, dy = e.clientY - startY;
    if (axis === null) {
      // 竖向意图优先判定：宁可不选，也不要拦住页面滚动
      if (Math.abs(dy) > TRIGGER && Math.abs(dy) >= Math.abs(dx)) { calDrag = null; paintCalPick(); return; }
      if (Math.abs(dx) > TRIGGER) axis = 'x';
    }
    if (axis !== 'x') return;
    const d = atPoint(e.clientX, e.clientY);
    if (d && d !== calDrag.end) { calDrag.end = d; paintCalPick(); }
  });
  // 挂 window：手指/鼠标移出日历再抬起也能正常收尾
  const finish = () => {
    if (!calDrag) return;
    const d = calDrag; calDrag = null;
    // 未来日期不参与记录（拖过头时夹到今天）
    const td = fmtDay(new Date());
    if (d.start > td) d.start = td;
    if (d.end && d.end > td) d.end = td;
    if (axis === 'x' && d.end && d.end !== d.start) {
      suppressClick = true;
      const lo = d.start < d.end ? d.start : d.end;
      const hi = d.start < d.end ? d.end : d.start;
      calPick = { start: lo, end: hi };
      showCalConfirm(); // 只预览，等用户点保存
    } else {
      handleCalTap(d.start); // 未拖动 = 普通点击，走两步式选择
    }    axis = null;
    paintCalPick();
  };
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', () => { calDrag = null; axis = null; paintCalPick(); });
  grid.addEventListener('click', e => {
    if (suppressClick) { suppressClick = false; e.stopPropagation(); e.preventDefault(); }
  }, true);
})();
const delPeriod = (id) => quickDel('periods', id);
function calShift(n) { calM += n; if (calM < 0) { calM = 11; calY--; } else if (calM > 11) { calM = 0; calY++; } calPending = ''; calPendingAt = 0; calPick = null; hideCalConfirm(); renderCalendar(); }
function renderCalendar() {
  $('calYm').textContent = `${calY}年${calM + 1}月`;
  const startWd = (new Date(calY, calM, 1).getDay() + 6) % 7; // 周一开头，与日期选择面板统一
  const days = new Date(calY, calM + 1, 0).getDate();
  const today = fmtDay(new Date());
  let html = ['一','二','三','四','五','六','日'].map(w => `<div class="wd">${w}</div>`).join('');
  for (let i = 0; i < startWd; i++) html += '<div class="cal-cell dim"></div>';
  for (let d = 1; d <= days; d++) {
    const ds = `${calY}-${pad(calM + 1)}-${pad(d)}`;
    const st = dayState(ds);
    html += `<div class="cal-cell${st ? ' ' + st : ''}${ds === today ? ' today' : ''}" data-d="${ds}">${d}</div>`;
  }
  $('calGrid').innerHTML = html;
  paintCalPick(); // 重渲染后恢复点选/拖选高亮
}
function renderPeriods() {
  renderCalendar();
  const ps = validPeriods();
  const today = fmtDay(new Date());
  const st = dayState(today);
  let head = '还没有经期记录', sub = '记下第一天和最后一天，之后就不用管了';
  const todayDs0 = fmtDay(new Date());
  // 预测置信度：样本 ≥3 次（有效间隔≥2 个）才称「约」，否则「初估」并鼓励多记录
  const cycSamples = (() => {
    const gaps = [];
    for (let i = 0; i < Math.min(ps.length - 1, 5); i++) {
      const g = diffDays(ps[i].start, ps[i + 1].start);
      if (g >= 21 && g <= 45) gaps.push(g);
    }
    return gaps.length;
  })();
  const confid = cycSamples >= 2 ? '约' : '初估';
  // 超期未补结束日：明确提示去补填，而不是把日历整片染红让人以为数据错了
  const overdue = (S.periods || []).find(x => x && !x.deleted && x.start && !x.end && diffDays(todayDs0, x.start) >= ONGOING_MAX);
  // 预测卡渲染：三种形态——hero（倒计时数字主视觉）/ big+按钮（经期中/超期）/ big（其它）
  // 经期中未结束、超期未补两种状态都在卡内直接给「📍 今天结束」快捷按钮（原提示无动作）
  if (st === 'on') {
    const p = ps.find(x => today >= x.start && (!x.end || today <= x.end));
    const dayN = diffDays(today, p.start) + 1;
    $('perPred').innerHTML = `<div class="big">🌹 经期第 ${dayN} 天</div>`
      + (p && !p.end ? `<div class="per-act-row"><button class="btn small" onclick="endPeriodToday('${escJs(p.id)}')">📍 今天结束</button></div>` : '')
      + `<div class="sub">${esc(p.end ? `本次记录到 ${p.end} 结束 · 多喝热水，好好休息` : '结束后记得补填结束日期，预测会更准 💕')}</div>`;
  } else if (overdue) {
    const dayN = diffDays(todayDs0, overdue.start) + 1;
    $('perPred').innerHTML = `<div class="big">上次经期好像忘了点结束？</div>`
      + `<div class="per-act-row"><button class="btn small" onclick="endPeriodToday('${escJs(overdue.id)}')">📍 今天结束</button></div>`
      + `<div class="sub">${esc(mdLabel(overdue.start) + ' 开始，已经 ' + dayN + ' 天了')}</div>`;
  } else if (ps.length) {
    const nx = nextPeriod();
    const days = daysTo(nx);
    const confTail = confid === '初估' ? ' · 多记几次更准' : '';
    if (days > 0) {
      // 视觉升级：倒计时数字为主视觉，日期与周期指标降为辅助行
      $('perPred').innerHTML = `
        <div class="pred-hero"><span class="ph-num">${days}</span><small>天后</small></div>
        <div class="sub">预计 ${mdLabel(fmtDay(nx))} 前后开始 · 周期 ${avgCycle()} 天 · 经期约 ${avgLen()} 天${confTail}</div>`;
    } else {
      $('perPred').innerHTML = `<div class="big">下次经期预计就在这几天</div><div class="sub">预计 ${mdLabel(fmtDay(nx))} 前后开始 · 平均周期 ${avgCycle()} 天 · 经期约 ${avgLen()} 天${confTail}</div>`;
    }
  } else {
    $('perPred').innerHTML = `<div class="big">${esc(head)}</div><div class="sub">${esc(sub)}</div>`;
  }
  // 列表：日期区间 + 本次天数 + 与上次间隔 + 记录时间；进行中可一键补填结束日
  const quick = $('perQuick');
  if (quick) quick.style.display = (st === 'on' || overdue) ? 'none' : '';
  // 归属未知（老记录没有 author 且本机没记过）时给一次确认机会，避免两端都猜错
  const recTip = $('perRecTip');
  if (recTip) {
    const anyAuthor = (S.periods || []).some(x => x && !x.deleted && x.author);
    recTip.style.display = (!anyAuthor && !periodRecorderClaimed()) ? 'flex' : 'none';
  }
  const showAlways = $('perShowAlways');
  if (showAlways) showAlways.checked = periodShowAlways();
  const todayDs = fmtDay(new Date());
  $('perList').innerHTML = ps.length ? ps.map((p, i) => {
    const ongoing = !p.end;
    const rawLen = diffDays(ongoing ? todayDs : p.end, p.start) + 1;
    // 进行中的天数封顶：否则忘了填结束日会显示「已 300 天」这种吓人的数字
    const len = ongoing ? Math.min(rawLen, ONGOING_MAX) : rawLen;
    const isOverdue = ongoing && rawLen > ONGOING_MAX;
    const prev = ps[i + 1];
    const gap = prev ? diffDays(p.start, prev.start) : 0;
    const bits = [ongoing ? (isOverdue ? `未填结束日 · 已 ${rawLen} 天` : `进行中 · 已 ${len} 天`) : `共 ${len} 天`];
    if (gap > 0) bits.push(`距上次 ${gap} 天`);
    if (p.createdAt) bits.push(`记录于 ${mdLabel(fmtDay(new Date(p.createdAt)))}`);
    return `<div class="period-item${ongoing ? ' ongoing' : ''}">
      <div class="info">
        <div class="range">${esc(mdLabel(p.start))}${p.end ? ' ~ ' + esc(mdLabel(p.end)) : ' 起'}<span class="per-badge">${ongoing ? (isOverdue ? '待补结束日' : '进行中') : len + ' 天'}</span></div>
        <div class="sub">${esc(bits.join(' · '))}</div>
      </div>
      ${ongoing ? `<button class="per-act" onclick="endPeriodToday('${escJs(p.id)}')">今天结束</button>` : ''}
      <button class="x-del per-del" onclick="delPeriod('${escJs(p.id)}')" aria-label="删除">✕</button>
    </div>`;
  }).join('') : '<div class="empty"><i class="ico">🌹</i>还没有经期记录<br>在上方日历点选日期即可记录</div>';
  const cnt = $('perCount'); if (cnt) cnt.textContent = ps.length ? ps.length + ' 次' : '';
  const hint = $('calHint');
  if (hint) hint.textContent = ps.length
    ? '点开始那天，再点结束那天；也可以左右拖一段'
    : '点开始那天，再点结束那天';
}
// 进行中的记录一键补填结束日（忘了填结束日时最常用）
function endPeriodToday(id) {
  const p = (S.periods || []).find(x => x.id === id && !x.deleted);
  if (!p) return;
  const todayDs = fmtDay(new Date());
  if (todayDs < p.start) { toast('开始日在未来，无法结束'); return; }
  p.end = todayDs; if (!p.author) p.author = myName(); touch(p); commit('periods');
  markPeriodRecorded();
  toast('已补填结束日 🌹');
}
// 快捷录入「今天开始」：经期第一天不用再进日历点两下
function startPeriodToday() {
  const todayDs = fmtDay(new Date());
  // 上一段还没填结束日时，今天点「开始」多半是重复录入
  const ongoing = (S.periods || []).find(x => x && !x.deleted && x.start && !x.end && diffDays(todayDs, x.start) < ONGOING_MAX);
  if (ongoing) { toast('上一次还没点结束，先去补上'); return; }
  const cf = checkPeriodConflict(todayDs, '');
  if (cf) { toast('今天已经在记录里了'); buzz && buzz(40); return; }
  const id = uid();
  addListItem('periods', { id, start: todayDs, end: '', author: myName() });
  markPeriodRecorded();
  toast(`已记下 🌹 ${mdLabel(todayDs)} 开始`);
  showUndo('已记录经期', () => {
    const it = (S.periods || []).find(x => x.id === id);
    if (it) { touch(it); it.deleted = true; commit('periods'); }
  });
}
