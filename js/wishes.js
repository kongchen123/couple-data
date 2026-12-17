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
      clearTlDraft(); // 预填内容即当前草稿，不进「恢复草稿」提示
      $('tlText').value = text;
      tlSyncInputUI(); // 预填后同步输入区 UI（高度/字数/清除按钮）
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
