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
