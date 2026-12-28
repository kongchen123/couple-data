'use strict';
/* ================= 记录互动：♥ 轻赞 + 一句回应 =================
   reactions 是独立列表（不进 timeline），靠 tid 关联。原因：mergeList 按 id 整条替换，
   如果把互动内嵌在记录里，另一台设备编辑记录时会把整条连同互动一起覆盖掉——
   实测两台设备各回应一次时，后同步的那条会被整条覆盖，只有独立列表才能保证两边都不丢。
   结构：{ id, tid, kind:'like'|'reply', author, text?, createdAt, updatedAt, deleted } */
// 每条记录每人最多留几条评论（写满后要先删一条再写）
const REPLY_MAX_PER_USER = 5;
const REPLY_MAX_LEN = 200;

// 点赞用确定性 id：由 目标+类型+作者 推导，而不是随机 uid。
// 原因：同一个人在两台设备上都点♥时，uid 各不相同，同步后 mergeList 会当成两条不同记录
// 保留下来，♥ 就会显示 2。用确定性 id 后两边生成的是同一条，updatedAt 大的赢。
const reactId = (tid, kind, author) => 'r-' + kind + '-' + tid + '-' + String(author || '').replace(/\s+/g, '_');
// 评论允许同一人写多条，所以 id 必须带创建时间，否则同一个人的第 2 条会覆盖第 1 条。
// 后缀 = 时间戳(36进制) + 随机尾巴：
//   1) 同一毫秒内连写两条，时间戳相同，靠随机尾巴分开（实测过：只靠 Date.now() 会碰撞）
//   2) 两台设备同一毫秒各写一条，计数器方案也会撞，随机尾巴才能覆盖
// 编辑不改 id，因此跨设备合并仍然稳定。
const replyId = (tid, author, ts) =>
  reactId(tid, 'reply', author) + '-' + Number(ts).toString(36)
  + Math.random().toString(36).slice(2, 6);

function itemReactions(tid) {
  return (S.reactions || []).filter(r => r && r.tid === tid && !r.deleted);
}
// 全部评论，按时间正序（先写的在上）
function allReplies(tid) {
  return itemReactions(tid).filter(r => r.kind === 'reply')
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}
// 我自己的评论（用于判断是否到上限）
function myReplies(tid) {
  const me = myName();
  return allReplies(tid).filter(r => r.author === me);
}
function myLike(tid) {
  const me = myName();
  return itemReactions(tid).find(r => r.kind === 'like' && r.author === me) || null;
}
function likeCount(tid) {
  // 按作者去重：即使历史数据里因旧逻辑产生过重复，也不会把♥数量算成 2
  const set = new Set(itemReactions(tid).filter(r => r.kind === 'like').map(r => r.author));
  return set.size;
}
// 点赞只给自己的记录之外（自己给自己点赞没有意义）
function canLike(t) { return !!t && t.author !== myName(); }
// 评论不限作者：自己的记录也能补充说明，对方的记录可以回应
function canReply(t) { return !!t; }
// 切换♥：同一人同一条只能有一个 like，再点就是取消
function toggleLike(tid) {
  const t = (S.timeline || []).find(x => x.id === tid && !x.deleted);
  if (!t) { toast('这条记录不存在了'); return; }
  if (!canLike(t)) { toast('这是你自己写的，等 TA 来点吧 ❤'); return; }
  const me = myName();
  if (!Array.isArray(S.reactions)) S.reactions = [];
  // 必须只找未删除的那条：否则取消后再点赞会命中墓碑，导致永远点不上
  const live = S.reactions.find(r => r.tid === tid && r.kind === 'like' && r.author === me && !r.deleted);
  if (live) {
    // 取消点赞：标墓碑而不是物理删除，否则另一台设备会把♥又合并回来
    touch(live); live.deleted = true;
  } else {
    const rid = reactId(tid, 'like', me);
    const tomb = S.reactions.find(r => r.id === rid);
    if (tomb) { tomb.deleted = false; touch(tomb); }  // 复活旧记录，不另起一条
    else S.reactions.push({ id: rid, tid, kind: 'like', author: me, createdAt: Date.now(), updatedAt: Date.now() });
  }
  if (tlIncrementalUpdate(t)) tlSkipRender = 1;
  if (!live) { buzz(18); likeBurstFx(tid); } // 只有点赞震+爆心，取消不震
  commit('reactions', 'trash');
}
// 点赞爆心动画：给刚变 .on 的 ♥ 按钮加 .burst 类，动画播完移除（可重复触发）
// 连点彩蛋：1.2 秒内点满 3 次 → 从 ♥ 位置迸出 8 片小心片（DOM + WAAPI，700ms 内自清）
const BURST_SEQ = new Map();
function heartConfetti(anchor) {
  if (!anchor || !animOK()) return;
  const box = anchor.getBoundingClientRect();
  const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
  const n = 8;
  for (let i = 0; i < n; i++) {
    const s = document.createElement('span');
    s.className = 'burst-bit';
    s.textContent = i % 4 === 3 ? '✨' : '💗';
    s.style.left = Math.round(cx) + 'px';
    s.style.top = Math.round(cy) + 'px';
    document.body.appendChild(s);
    const ang = (Math.PI * 2 * i) / n + (Math.random() - 0.5) * 0.5;
    const dist = 30 + Math.random() * 44;
    const fly = Math.cos(ang) * dist, rise = Math.sin(ang) * dist - 12;
    const anim = s.animate([
      { transform: 'translate(-50%,-50%) scale(.35)', opacity: 0.95 },
      { transform: 'translate(calc(-50% + ' + Math.round(fly) + 'px), calc(-50% + ' + Math.round(rise) + 'px)) scale(' + (1 + Math.random() * 0.35).toFixed(2) + ')', opacity: 0 }
    ], { duration: 520 + Math.random() * 160, easing: 'cubic-bezier(.2,.7,.3,1)' });
    // 页面被切到后台时动画会被浏览器取消，oncancel/兜底超时都要清掉，避免 body 里留孤儿节点
    anim.onfinish = () => s.remove();
    anim.oncancel = () => s.remove();
    setTimeout(() => s.remove(), 900);
  }
}
function likeBurstFx(tid) {
  const btn = document.querySelector(`.tl-like[onclick*="'${tid}'"]`);
  if (!btn) return;
  btn.classList.add('burst');
  setTimeout(() => btn.classList.remove('burst'), 500);
  const now = Date.now();
  const seq = (BURST_SEQ.get(tid) || []).filter(t => now - t < 1200);
  seq.push(now);
  if (seq.length < 3) { BURST_SEQ.set(tid, seq); return; }
  BURST_SEQ.delete(tid);
  heartConfetti(btn);
}
// 新增一条评论：每人每条记录最多 REPLY_MAX_PER_USER 条
function addReply(tid, text) {
  const t = (S.timeline || []).find(x => x.id === tid && !x.deleted);
  if (!t) { toast('这条记录不存在了'); return false; }
  if (!canReply(t)) { toast('这条记录不能评论'); return false; }
  const body = String(text || '').trim().slice(0, REPLY_MAX_LEN);
  if (!body) { toast('写点什么再发吧'); return false; }
  if (myReplies(tid).length >= REPLY_MAX_PER_USER) {
    toast('最多 ' + REPLY_MAX_PER_USER + ' 条，先删一条再写吧');
    return false;
  }
  const me = myName();
  if (!Array.isArray(S.reactions)) S.reactions = [];
  const ts = Date.now();
  S.reactions.push({ id: replyId(tid, me, ts), tid, kind: 'reply', author: me, text: body, createdAt: ts, updatedAt: ts });
  if (tlIncrementalUpdate(t)) tlSkipRender = 1;
  commit('reactions', 'trash');
  return true;
}
// 删除已有评论：只能删自己的（评论不支持编辑，删了重发更干脆）
function delReply(rid) {
  const r = (S.reactions || []).find(x => x.id === rid && !x.deleted);
  if (!r || r.author !== myName()) return;
  askConfirm('删掉这条评论？', () => {
    touch(r); r.deleted = true;
    const t = (S.timeline || []).find(x => x.id === r.tid && !x.deleted);
    if (t && tlIncrementalUpdate(t)) tlSkipRender = 1;
    commit('reactions', 'trash');
  }, '删除');
}
// 评论输入框状态：展开的记录 id（空=收起）
let tlReplyOpenId = '';
function tlReplyRedraw(tid) {
  const t = (S.timeline || []).find(x => x.id === tid && !x.deleted);
  if (!t) return;
  if (tlIncrementalUpdate(t)) tlSkipRender = 1;
  commit('reactions');
  setTimeout(() => {
    const inp = document.querySelector('.tl-reply-input');
    if (inp) { try { inp.focus(); } catch (e) {} }
  }, 60);
}
function tlReplyOpen(tid) {
  tlReplyOpenId = tid;
  tlReplyRedraw(tid);
}
function tlReplyCancel(tid) {
  tlReplyOpenId = '';
  tlReplyRedraw(tid);
}
function tlReplySubmit(tid) {
  const inp = document.querySelector('.tl-reply-input');
  const txt = inp ? inp.value : '';
  // 先收起输入框状态再写入：addReply 内部会 commit
  // 若先写入再清状态，重渲染时输入框会被重新画出来（实测过：保存后框不收）
  tlReplyOpenId = '';
  const ok = addReply(tid, txt);
  if (ok) {
    toast('评论已送出 ❤');
  } else {
    // 写入失败（如达到上限、内容为空）：恢复输入框，避免伪装成已发出
    tlReplyOpenId = tid;
    tlReplyRedraw(tid);
  }
}
// 渲染互动区（拼在 tlItemHtml 末尾）：评论列表 → 右下角操作条 → 输入框
function tlReactsHtml(t) {
  const tid = t.id;
  const me = myName();
  const mine = !!myLike(tid);
  const cnt = likeCount(tid);
  const allowLike = canLike(t);
  const allowReply = canReply(t);
  const replies = allReplies(tid);
  const cntMine = myReplies(tid).length;
  const atMax = cntMine >= REPLY_MAX_PER_USER;

  // 评论列表：显示作者名字（与旧版一致）；自己的带「✕」删除（评论不支持编辑，删了重发更干脆）
  const listHtml = replies.map(r => {
    const own = r.author === me;
    const acts = own
      ? `<span class="rp-acts"><button class="rp-act rp-del" type="button" onclick="delReply('${esc(r.id)}')" aria-label="删除评论" title="删除评论">✕</button></span>`
      : '';
    return `<div class="tl-reply${own ? ' own' : ''}"><span class="rp-who">${esc(r.author)}</span><span class="rp-body">${linkify(r.text)}</span>${acts}</div>`;
  }).join('');

  // 右下角操作条：♥ + 评论入口
  let likeHtml = '';
  if (allowLike) {
    likeHtml = `<button class="tl-like${mine ? ' on' : ''}" type="button" onclick="toggleLike('${escJs(tid)}')" aria-label="${mine ? '取消点赞' : '点赞'}"><span class="ic">${mine ? '❤' : '♡'}</span>${cnt ? cnt : ''}</button>`;
  } else if (cnt) {
    likeHtml = `<span class="tl-like on static"><span class="ic">❤</span>${cnt}</span>`;
  }
  let replyBtn = '';
  if (allowReply && tlReplyOpenId !== tid) {
    replyBtn = atMax
      ? `<span class="tl-reply-btn static" title="每人最多 ${REPLY_MAX_PER_USER} 条"><span class="ic">💬</span>${cntMine} 条</span>`
      : `<button class="tl-reply-btn" type="button" onclick="tlReplyOpen('${escJs(tid)}')"><span class="ic">💬</span>${cnt ? (cntMine ? '再评一句' : '评论') : '评论'}</button>`;
  }
  const bar = (likeHtml || replyBtn) ? `<div class="tl-react">${likeHtml}${replyBtn}</div>` : '';
  // 地点并入互动操作条同一行（左地点右按钮）；无互动条时地点独占一行（solo 保持间距）
  const placeBar = t.place
    ? `<div class="tl-place-bar${bar ? '' : ' solo'}"><span class="p-ico">📍</span><span class="p-txt">${esc(t.place)}</span></div>`
    : '';
  let reactHtml = '';
  if (bar) {
    reactHtml = `<div class="tl-react">${placeBar}${likeHtml}${replyBtn}</div>`;
  } else if (placeBar) {
    reactHtml = placeBar;
  }

  // 输入框（展开时）
  let inputHtml = '';
  if (allowReply && tlReplyOpenId === tid) {
    const ph = atMax ? '已达 ' + REPLY_MAX_PER_USER + ' 条上限' : '写一句…';
    inputHtml = `<div class="tl-reply-edit">`
      + `<input class="tl-reply-input" type="text" maxlength="${REPLY_MAX_LEN}" placeholder="${ph}" aria-label="评论内容"${atMax ? ' disabled' : ''}>`
      + `<button class="tl-reply-send" type="button" onclick="tlReplySubmit('${escJs(tid)}')"${atMax ? ' disabled' : ''}>发送</button>`
      + `<button class="tl-reply-cancel" type="button" onclick="tlReplyCancel('${escJs(tid)}')">取消</button>`
      + `</div>`;
  }

  if (!reactHtml && !listHtml && !inputHtml) return '';
  return `${listHtml}${reactHtml}${inputHtml}`;
}

// 单条记录模板：meta → del → text → photo，位置由 DOM 顺序决定
function tlItemHtml(t) {
  const who2 = S.name2 && t.author === S.name2;
  const long = (t.text || '').length > 120; // 约 6 行以上才给折叠按钮（实际由 calibrateTlClamp 按真实溢出校准）
  const isNew = t.id === tlNewId; // 刚发布的记录带入场动画
  const isTheirNew = theirFreshIds.includes(t.id); // 对方发的、本机还没看过：标「新」
  const hasText = !!t.text && !/^📷 分享/.test(t.text); // 纯图占位符不入正文
  return `<div class="tl-item${who2 ? ' who2' : ''}${isNew ? ' new' : ''}${isTheirNew ? ' their-new' : ''}" data-id="${esc(t.id)}"><div class="meta"><span class="who">${tlHlText(t.author)}</span>${t.tag ? `<span class="tl-tag">${tlHlText(t.tag)}</span>` : ''}<span class="when">${esc(tlWhenLabel(t))}</span></div><button class="del" onclick="openActionSheet('${escJs(t.id)}')" title="更多操作" aria-label="更多操作">⋯</button>${hasText ? `<div class="text${long ? ' clamp' : ''}">${tlTextHtml(t.text)}</div>${long ? `<button class="text-toggle" onclick="tlToggleText(this)">展开全文</button>` : ''}` : ''}${tlPhotosHtml(t)}${tlReactsHtml(t)}</div>`;
}

function tlFindItemEl(root, id) {
  if (!root) return null;
  const els = root.querySelectorAll('.tl-item');
  for (let i = 0; i < els.length; i++) if (els[i].getAttribute('data-id') === id) return els[i];
  return null;
}

function tlStdNode(t) {
  const tmp = document.createElement('div');
  tmp.innerHTML = tlItemHtml(t);
  return tmp.firstElementChild;
}

// 照片惰性加载：优先命中内存 LRU（同步上屏，避免重复搜索时反复 await）
function tlLoadPhotos(nodes) {
  (nodes || []).forEach(node => observePhotos(node));
}

// 渲染接下来的 n 项（首次调用传较大值以保持上次的展开量）
function tlRenderBatch(n) {
  const root = $('tlList');
  if (!root) return;
  const oldWrap = root.querySelector('.tl-sentinel-wrap');
  if (oldWrap) oldWrap.remove();
  if (tlObserver) { tlObserver.disconnect(); tlObserver = null; }
  const end = Math.min(tlRenderPos + (n || TL_PAGE), tlUnits.length);
  const frag = document.createDocumentFragment();
  const newNodes = [];
  for (; tlRenderPos < end; tlRenderPos++) {
    const u = tlUnits[tlRenderPos];
    if (u.m !== undefined) {
      tlGroupEl = document.createElement('div');
      tlGroupEl.className = 'tl-group';
      tlGroupEl.innerHTML = '<div class="group-month">🗓 ' + esc(tlMonthLabel(u.m)) + '</div>';
      frag.appendChild(tlGroupEl);
    } else {
      const node = tlStdNode(u.t);
      if (!node) continue;
      if (!tlGroupEl) { tlGroupEl = document.createElement('div'); tlGroupEl.className = 'tl-group'; frag.appendChild(tlGroupEl); }
      tlGroupEl.appendChild(node);
      newNodes.push(node);
    }
  }
  root.appendChild(frag);
  tlRenderedCount = tlRenderPos;
  calibrateTlClamp(newNodes); // 只校准本批新节点，不全表重扫
  tlLoadPhotos(newNodes);
  // 还有未渲染的：挂哨兵，滚到附近自动追加（避免一次性建完 4000+ 节点）
  if (tlRenderPos < tlUnits.length) {
    const wrap = document.createElement('div');
    wrap.className = 'tl-sentinel-wrap';
    wrap.innerHTML = '<div class="tl-more-tip">下滑加载更多…</div><div class="tl-sentinel"></div>';
    root.appendChild(wrap);
    if ('IntersectionObserver' in window) {
      tlObserver = new IntersectionObserver(es => {
        if (!es.some(e => e.isIntersecting)) return;
        if (tlObserver) { tlObserver.disconnect(); tlObserver = null; }
        tlRenderBatch();
      }, { root: root.closest('.scroll-area') || null, rootMargin: '400px 0px' });
      tlObserver.observe(wrap.querySelector('.tl-sentinel'));
    } else { tlRenderBatch(); }
  }
}

/* 增量插入：命中当前视图时只造一个节点，避免整表重建（500 条时 30ms → 约 1ms） */
function tlIncrementalInsert(t) {
  const root = $('tlList');
  if (!root || !tlUnits.length) return false;
  if (tlFilter || ($('tlSearch').value || '').trim()) return false; // 有筛选：交给全量渲染保证正确
  const key = tlKeyOf(t);
  const m = (t.date || '').slice(0, 7) || '未知时间';
  let groupPos = -1;
  for (let i = 0; i < tlUnits.length; i++) { if (tlUnits[i].m === m) { groupPos = i; break; } }
  if (groupPos >= 0) {
    // 同月分组已存在：在组内按时间倒序找插入点
    let at = groupPos + 1;
    while (at < tlUnits.length && tlUnits[at].t && tlKeyOf(tlUnits[at].t) > key) at++;
    if (at >= tlRenderPos) { tlUnits.splice(at, 0, { t }); return true; } // 未渲染区：只改数组
    const monthIdx = tlUnits.slice(0, groupPos).filter(u => u.m !== undefined).length;
    const groupEl = root.querySelectorAll('.tl-group')[monthIdx];
    if (!groupEl) return false;
    const nextUnit = tlUnits[at];
    const ref = nextUnit && nextUnit.t ? tlFindItemEl(groupEl, nextUnit.t.id) : null;
    tlUnits.splice(at, 0, { t });
    tlRenderPos++;
    const node = tlStdNode(t);
    if (!node) return false;
    groupEl.insertBefore(node, ref);
    tlRenderedCount = tlRenderPos; // 与已渲染量保持一致（跨筛选切回时按此恢复展开量）
    calibrateTlClamp([node]); tlLoadPhotos([node]);
    return true;
  }
  // 新月份：需要连月份头一起建组
  let at = 0;
  for (let i = 0; i < tlUnits.length; i++) { if (tlUnits[i].m !== undefined && tlUnits[i].m < m) { at = i; break; } at = i + 1; }
  if (at >= tlRenderPos) { tlUnits.splice(at, 0, { m }, { t }); return true; }
  const monthIdx = tlUnits.slice(0, at).filter(u => u.m !== undefined).length;
  const node = tlStdNode(t);
  if (!node) return false;
  const g = document.createElement('div');
  g.className = 'tl-group';
  g.innerHTML = '<div class="group-month">🗓 ' + esc(tlMonthLabel(m)) + '</div>';
  g.appendChild(node);
  tlUnits.splice(at, 0, { m }, { t });
  tlRenderPos += 2;
  const groups = root.querySelectorAll('.tl-group');
  root.insertBefore(g, groups[monthIdx] || null);
  tlRenderedCount = tlRenderPos;
  calibrateTlClamp([node]); tlLoadPhotos([node]);
  return true;
}

/* 增量删除：只摘掉对应节点；该月空了连月份头一起删 */
function tlIncrementalRemove(it) {
  const root = $('tlList');
  if (!root) return false;
  const idx = tlUnits.findIndex(u => u.t && u.t.id === it.id);
  if (idx < 0) return false; // 不在当前视图：交给全量渲染
  const el = idx < tlRenderPos ? tlFindItemEl(root, it.id) : null;
  const groupEl = el ? el.closest('.tl-group') : null;
  const gIdx = groupEl ? Array.prototype.indexOf.call(root.querySelectorAll('.tl-group'), groupEl) : -1;
  tlUnits.splice(idx, 1);
  if (idx < tlRenderPos) {
    tlRenderPos--;
    if (el) el.remove();
    if (groupEl && !groupEl.querySelector('.tl-item')) {
      groupEl.remove();
      let mi = -1, seen = -1;
      for (let i = 0; i < tlUnits.length; i++) { if (tlUnits[i].m !== undefined) { seen++; if (seen === gIdx) { mi = i; break; } } }
      if (mi >= 0 && mi < tlRenderPos) { tlUnits.splice(mi, 1); tlRenderPos--; }
    }
    tlRenderedCount = tlRenderPos;
  }
  return true;
}

/* 增量更新：只换这一条的内容（日期变了会改变排序，由调用方回退到全量） */
function tlIncrementalUpdate(it) {
  const root = $('tlList');
  if (!root) return false;
  const el = tlFindItemEl(root, it.id);
  if (!el) return false;
  const node = tlStdNode(it);
  if (!node) return false;
  el.replaceWith(node);
  calibrateTlClamp([node]); tlLoadPhotos([node]);
  return true;
}

/* 增量刷新：导入合并（5 分钟 pull）后条目顺序通常没变，只有少数几条 updatedAt 变了。
   这时整表重建纯属浪费 —— 结构一致就只替换变化的那几条，返回 true。 */
function tlTryPatch(list) {
  const root = $('tlList');
  if (!root || !tlUnits.length || !tlRenderedCount) return false;
  if (tlFilter || ($('tlSearch').value || '').trim()) return false;
  const next = [];
  let curM = null;
  list.forEach(t => {
    const m = (t.date || '').slice(0, 7) || '未知时间';
    if (m !== curM) { next.push({ m }); curM = m; }
    next.push({ t });
  });
  // 结构必须完全一致：月份头位置相同、条目 id 顺序相同，否则交给全量渲染
  if (next.length !== tlUnits.length) return false;
  for (let i = 0; i < next.length; i++) {
    const a = next[i], b = tlUnits[i];
    if ((a.m === undefined) !== (b.m === undefined)) return false;
    if (a.m !== undefined) { if (a.m !== b.m) return false; }
    else if (!b.t || a.t.id !== b.t.id) return false;
  }
  // 找出真正变化的条目（一切改动都会 touch()，updatedAt 是权威判据）
  const changed = [];
  for (let i = 0; i < next.length; i++) {
    const u = next[i];
    if (u.m !== undefined) continue;
    if (tlUnits[i].t.updatedAt === u.t.updatedAt) continue;
    if (tlUnits[i].t.date !== u.t.date) return false; // 换月会改变分组，回退全量
    changed.push(i);
  }
  if (!changed.length) { tlUnits = next; return true; } // 数据有变动但展示等价（如标量同步）
  if (changed.length > 40 || changed.length * 3 > next.length) return false; // 变化太多，全量更快
  // 先把所有目标节点找到再动手，避免替换一半失败留下半新半旧的列表
  const targets = changed.map(i => tlFindItemEl(root, tlUnits[i].t.id));
  if (targets.some(el => !el)) return false;
  const newNodes = [];
  changed.forEach((i, k) => {
    const node = tlStdNode(next[i].t);
    if (node) { targets[k].replaceWith(node); newNodes.push(node); }
  });
  tlUnits = next;
  tlRenderedCount = tlRenderPos;
  calibrateTlClamp(newNodes);
  tlLoadPhotos(newNodes);
  return true;
}

/* ---- 多关键词搜索（空格拆分，全部命中 AND）+ 最近 5 条搜索历史 ---- */
function tlMatchSearch(t, kws) {
  if (!kws || !kws.length) return true;
  const hay = [t.text, t.author, t.tag, t.place, t.date, tlDateSearchText(t.date)].map(x => String(x || '').toLowerCase());
  return kws.every(k => hay.some(h => h.includes(k)));
}
const TL_SEARCH_HIST_KEY = scopedKey('coupleTlSearchHist');
function readTlSearchHist() {
  try {
    const a = JSON.parse(localStorage.getItem(TL_SEARCH_HIST_KEY) || '[]');
    return Array.isArray(a) ? a.filter(x => typeof x === 'string' && x.trim()).slice(0, 5) : [];
  } catch (e) { return []; }
}
function saveTlSearchHist(q) {
  q = String(q || '').trim();
  if (!q) return;
  try {
    const a = readTlSearchHist().filter(x => x !== q);
    a.unshift(q);
    localStorage.setItem(TL_SEARCH_HIST_KEY, JSON.stringify(a.slice(0, 5)));
  } catch (e) {}
}
function renderTlSearchHist() {
  const box = $('tlSearchHist'); if (!box) return;
  const hist = readTlSearchHist();
  if (!hist.length) { box.innerHTML = ''; box.style.display = 'none'; return; }
  box.style.display = 'flex';
  box.innerHTML = '<span class="tl-search-hist-label">最近</span>' + hist.map(q =>
    `<button type="button" class="chip" data-q="${esc(q)}" onclick="tlPickSearchHist(this.dataset.q)">${esc(q)}</button>`
  ).join('') + '<button type="button" class="chip ghost" onclick="tlClearSearchHist()">清空</button>';
}
function tlPickSearchHist(q) {
  const el = $('tlSearch'); if (!el) return;
  el.value = q || '';
  saveTlSearchHist(el.value);
  tlFadeNext = true;
  renderTimeline();
  const sc = activeScroller(); if (sc) sc.scrollTop = 0;
}
function tlClearSearchHist() {
  try { localStorage.removeItem(TL_SEARCH_HIST_KEY); } catch (e) {}
  renderTlSearchHist();
}

function renderTimeline() {
  // 增量渲染已改好 DOM：统计卡仍需刷新（它算的是全量数据），列表则不重建
  if (tlSkipRender) { tlSkipRender = 0; tlEnterNext = false; renderTlStats(); return; }
  const enterAnim = tlEnterNext; tlEnterNext = false; // 进页入场：强制全量重建一次，首屏卡片预置待入场态
  renderTlStats(); // 统计卡不受搜索影响，始终展示全量数据
  renderTlFilterBar();
  const kw = $('tlSearch').value.trim().toLowerCase();
  const kws = kw ? kw.split(/\s+/).filter(Boolean) : [];
  tlSearchKws = kws;
  $('tlSearchClear').classList.toggle('show', !!kw); // 有内容才显示✕
  renderTlSearchHist();
  const list = [...S.timeline].filter(t => !t.deleted)
    .filter(t => !tlFilter || (t.tag || '') === tlFilter)
    .filter(t => tlMatchSearch(t, kws))
    .sort((a, b) => ((b.date || '') + (tlTimeOf(b) || '00:00') + b.id).localeCompare((a.date || '') + (tlTimeOf(a) || '00:00') + a.id));
  // 搜索命中计数：有搜索词或筛选时显示，避免「到底筛没筛到」的困惑
  const cnt = $('tlCount');
  if (kw || tlFilter) {
    cnt.style.display = 'block';
    cnt.textContent = `${tlFilter ? '「' + tlFilter + '」' : ''}共 ${list.length} 条记录`;
  }
  else cnt.style.display = 'none';
  if (!list.length) {
    tlUnits = []; tlRenderPos = 0; tlRenderedCount = 0; tlLastSig = '';
    tlFadeNext = false;
    if (tlObserver) { tlObserver.disconnect(); tlObserver = null; }
    const filtered = !!kw || !!tlFilter;
    $('tlList').innerHTML = filtered
      ? '<div class="empty"><i class="ico">🔍</i>没有匹配的记录<br><button class="btn small" onclick="tlResetFilter()">清除筛选</button></div>'
      : '<div class="empty tl-empty"><i class="ico">✍️</i><div class="empty-title">还没有记录</div><div class="empty-sub">写下今天的小事，以后翻回来都是回忆</div><div class="empty-example">比如：「今天一起吃了火锅，辣得直吸气」<br>或者：「下班路上看到很好看的晚霞」</div><button class="btn small" onclick="tlComposeOpen()">✍️ 写第一条</button></div>';
    return;
  }
  // 列表已按日期倒序，同月记录必然相邻，直接顺序分组
  // 拼成 tlUnits（月份头 + 记录交错的线性序列），分批渲染与增量插入共用这一份结构
  const sig = (kw || '') + '\u0001' + (tlFilter || '');
  // 同一视图下（导入合并、定时拉取）通常只有个别条目变化：能局部换就绝不整表重建
  if (!enterAnim && sig === tlLastSig && tlRenderedCount > 0 && !kw && !tlFilter && tlTryPatch(list)) return;
  const keepCount = (sig === tlLastSig && tlRenderedCount > 0) ? tlRenderedCount : TL_PAGE; // 筛选未变则保持已展开量
  tlLastSig = sig;
  tlUnits = [];
  let curM = null;
  list.forEach(t => {
    const m = (t.date || '').slice(0, 7) || '未知时间';
    if (m !== curM) { tlUnits.push({ m }); curM = m; }
    tlUnits.push({ t });
  });
  tlRenderPos = 0; tlGroupEl = null; tlRenderedCount = 0;
  $('tlList').innerHTML = '';
  tlRenderBatch(keepCount);
  // 进页入场：首屏卡片瞬时置为「待入场」态（先屏蔽 transition，避免加类时先播一遍淡出），
  // 160ms 后由 animatePageEnter 逐条浮现；只取视口内最多 6 张，长列表不整表入场
  if (enterAnim) {
    const pre = [...$('tlList').querySelectorAll('.tl-item')].filter(el => el.getBoundingClientRect().top < innerHeight).slice(0, 6);
    pre.forEach(el => { el.style.transition = 'none'; el.classList.add('tl-pre'); });
    void $('tlList').offsetWidth; // 强制 reflow：让隐藏立即生效
    pre.forEach(el => { el.style.transition = ''; });
  }
  if (tlFadeNext) {
    tlFadeNext = false;
    if (animOK()) { const el = $('tlList'); el.classList.remove('tl-fade'); void el.offsetWidth; el.classList.add('tl-fade'); }
  }
  if (tlNewId) { tlNewId = ''; $('tlList').querySelector('.tl-item.new')?.addEventListener('animationend', function once() { this.classList.remove('new'); }, { once: true }); }
}
function tlClearSearch() { saveTlSearchHist($('tlSearch').value); $('tlSearch').value = ''; $('tlSearchClear').classList.remove('show'); tlFadeNext = true; renderTimeline(); const sc = activeScroller(); if (sc) sc.scrollTop = 0; }
/* ---- 记录深链（#timeline?id=xxx）：滚动定位 + 高亮；数据未同步到时等 renderAll 再试 ---- */
let tlDeepId = '';
let tlDeepNoted = false;
let tlDeepHlTimer = 0;
function applyTimelineDeepLink(id) {
  tlDeepId = String(id || '').trim();
  tlDeepNoted = false;
  tryTimelineDeepLink();
}
function clearTimelineDeepLink() { tlDeepId = ''; tlDeepNoted = false; }
function tryTimelineDeepLink() {
  if (!tlDeepId) return false;
  const id = tlDeepId;
  const t = (S.timeline || []).find(x => x && x.id === id && !x.deleted);
  if (!t) {
    if (!tlDeepNoted) { tlDeepNoted = true; toast('这条记录还没同步到本机，正在同步…'); }
    return false;
  }
  tlDeepId = ''; tlDeepNoted = false;
  // 目标可能被标签筛选/搜索隐藏：先清掉再重渲染
  const search = $('tlSearch');
  if ((typeof tlFilter !== 'undefined' && tlFilter) || (search && search.value.trim())) {
    if (typeof tlFilter !== 'undefined') tlFilter = '';
    if (search) search.value = '';
    if ($('tlSearchClear')) $('tlSearchClear').classList.remove('show');
    renderTimeline();
  }
  // 目标不在已渲染批次里时，一次补渲染到目标所在位置
  let el = tlFindItemEl($('tlList'), id);
  if (!el && typeof tlUnits !== 'undefined' && tlUnits.length) {
    let idx = -1;
    for (let i = 0; i < tlUnits.length; i++) { if (tlUnits[i] && tlUnits[i].t && tlUnits[i].t.id === id) { idx = i; break; } }
    if (idx >= tlRenderPos) tlRenderBatch(idx - tlRenderPos + 1);
    el = tlFindItemEl($('tlList'), id);
  }
  if (!el) { renderTimeline(); el = tlFindItemEl($('tlList'), id); }
  if (!el) return false;
  el.classList.remove('tl-hl');
  void el.offsetWidth;
  el.classList.add('tl-hl');
  clearTimeout(tlDeepHlTimer);
  tlDeepHlTimer = setTimeout(() => { if (el.isConnected) el.classList.remove('tl-hl'); }, 2600);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    try { el.scrollIntoView({ block: 'center', behavior: (typeof animOK === 'function' && animOK()) ? 'smooth' : 'auto' }); }
    catch (e) { try { el.scrollIntoView(); } catch (e2) {} }
  }));
  return true;
}
/* 生成/复制某条记录的直达链接（只带记录 id，不暴露其它数据） */
function tlLinkFor(id) {
  const base = (location.origin && location.origin !== 'null' ? location.origin : '') + location.pathname + (location.search || '');
  return base + '#timeline?id=' + encodeURIComponent(id || '');
}
function copyTlLink(id) {
  if (!id) return;
  const url = tlLinkFor(id);
  const done = () => { try { buzz(15); } catch (e) {} toast('链接已复制，发给 TA 直达这条记录 🔗'); };
  const fallback = () => {
    try {
      const ta = document.createElement('textarea');
      ta.value = url; ta.style.position = 'fixed'; ta.style.opacity = '0'; ta.style.top = '0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (ok) done(); else toast('复制失败，请手动复制：' + url, 5000);
    } catch (e) { toast('复制失败，请手动复制：' + url, 5000); }
  };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, fallback);
  else fallback();
}
// 清掉搜索与标签筛选，回到全量视图（空状态按钮用）
function tlResetFilter() { saveTlSearchHist($('tlSearch').value); $('tlSearch').value = ''; tlFilter = ''; tlFadeNext = true; renderTimeline(); const sc = activeScroller(); if (sc) sc.scrollTop = 0; }
/* 「展开全文」校准：是否截断以实际溢出为准。
   旧逻辑只看字数 >120，而 clamp 是 6 行，120 个中文字往往不到 6 行 →
   按钮显示着但点下去毫无变化。这里临时解除 clamp 量真实高度，再决定去留。 */
function calibrateTlClamp(scope) {
  // scope：只校准指定节点（分批渲染/增量插入传新节点，避免全表扫描）；不传则扫全部
  const root = scope ? null : $('tlList');
  const nodes = scope || (root ? root.querySelectorAll('.tl-item') : []);
  nodes.forEach(item => {
    const text = item.querySelector('.text');
    if (!text) return;
    let btn = item.querySelector('.text-toggle');
    const wasClamped = text.classList.contains('clamp');
    text.classList.remove('clamp'); // 解除后 scrollHeight 即全文高度
    const lh = parseFloat(getComputedStyle(text).lineHeight) || 20;
    const needClamp = text.scrollHeight > lh * 6 + 2; // 真实超过 6 行才需要折叠
    if (!needClamp) {
      if (btn) btn.remove(); // 实际不超行 → 按钮多余，去掉
    } else {
      text.classList.add('clamp');
      if (!btn) { // 字数少但实际超行（多换行/长英文）→ 补一个按钮
        btn = document.createElement('button');
        btn.className = 'text-toggle';
        btn.textContent = '展开全文';
        btn.onclick = function () { tlToggleText(this); };
        text.after(btn);
      } else if (!wasClamped && btn.textContent.trim() === '收起') {
        btn.textContent = '展开全文';
      }
    }
  });
}
function tlToggleText(btn) {
  const text = btn.previousElementSibling;
  const clamped = text.classList.toggle('clamp');
  btn.textContent = clamped ? '展开全文' : '收起';
}
// 月份头中文显示：2026-11 → 2026年11月
function tlMonthLabel(m) { return /^\d{4}-\d{2}$/.test(m) ? `${m.slice(0, 4)}年${Number(m.slice(5))}月` : m; }
// 搜索用：把 2026-11-18 拆成多种可匹配形态（2026-11 / 2026年11月 / 11-18 / 11月18日）
function tlDateSearchText(d) {
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return '';
  const y = d.slice(0, 4), m = Number(d.slice(5, 7)), dd = Number(d.slice(8, 10));
  return [d, y + '年' + m + '月', m + '月' + dd + '日', y + '-' + m, m + '-' + dd].join(' ');
}
// 时间戳的相对时间：几分钟前 / x 小时前；超过 1 天交回 tlDayLabel
function tlRelTime(dateStr, tm) {
  if (!dateStr || !tm) return '';
  const now = new Date();
  const ts = new Date(`${dateStr}T${tm}:00`).getTime();
  if (isNaN(ts)) return '';
  const diff = now.getTime() - ts;
  if (diff < 0 || diff >= 864e5) return ''; // 未来时间或超过 1 天不处理
  if (diff < 6e4) return '刚刚';
  if (diff < 36e5) return `${Math.floor(diff / 6e4)} 分钟前`;
  return `${Math.floor(diff / 36e5)} 小时前`;
}
// when 列统一出口：相对时间优先，其次 今天/昨天 + 时刻，再退回 MM-DD
function tlWhenLabel(t) {
  const tm = tlTimeOf(t);
  const rel = tlRelTime(t.date, tm);
  if (rel) return rel;
  return tlDayLabel(t.date) + (tm ? ' ' + tm : '');
}
/* 长按（500ms）呼出动作面板：事件委托到 #tlList，重渲染后无需重新绑定；
   触摸卡片时短暂显示 ⋯ 按钮（show-del 3 秒），并锁定本次滑屏手势避免与切页竞争 */
let tlSwipeLock = false; // 长按进行中：置 true 让 onSwipe 放弃本次手势
let tlNewId = ''; // 刚发布记录的 id：渲染时加 new 类做入场动画
(() => {
  const list = $('tlList');
  const itemOf = (e) => e.target.closest('.tl-item');
  const showDel = (el) => { el.classList.add('show-del'); clearTimeout(el._delTimer); el._delTimer = setTimeout(() => el.classList.remove('show-del'), 3000); };
  let lpStartX = null, lpStartY = null;
  list.addEventListener('touchstart', e => {
    lpStartX = e.touches[0].clientX; lpStartY = e.touches[0].clientY;
    const el = itemOf(e); if (!el) return;
    lpFired = false;
    // 注意：长按尚未发生时不能上锁（touchstart 早于 main 滑屏 guard 执行），
    // 否则列表上任何左右滑动都会被 tlSwipeLock 挡掉，导致切页失效
    clearTimeout(lpTimer);
    lpTimer = setTimeout(() => {
      lpFired = true; tlSwipeLock = true; // 长按真正触发时才锁滑屏
      if (navigator.vibrate) { try { navigator.vibrate(10); } catch (err) { /* 忽略 */ } }
      showDel(el);
      openActionSheet(el.dataset.id);
    }, 500);
  }, { passive: true });
  list.addEventListener('touchmove', e => {
    // 位移超过 12px（任一方向）提前取消长按，把手势让给滚动/滑屏切页
    if (lpStartX === null) return;
    const dx = Math.abs(e.touches[0].clientX - lpStartX), dy = Math.abs(e.touches[0].clientY - lpStartY);
    if (dx > 12 || dy > 12) { clearTimeout(lpTimer); lpFired = false; }
  }, { passive: true });
  list.addEventListener('touchcancel', () => { clearTimeout(lpTimer); tlSwipeLock = false; lpStartX = null; lpStartY = null; }, { passive: true });
  list.addEventListener('touchend', e => {
    clearTimeout(lpTimer);
    // 长按已触发时把锁延迟到事件流结束后释放，避免同一手势的 touchend 误触发切页
    if (lpFired) setTimeout(() => { tlSwipeLock = false; }, 0);
    else tlSwipeLock = false;
    lpStartX = null; lpStartY = null;
    if (lpFired) e.preventDefault();
  }, { passive: false });
  list.addEventListener('contextmenu', e => { const el = itemOf(e); if (el) { e.preventDefault(); openActionSheet(el.dataset.id); } });
})();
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