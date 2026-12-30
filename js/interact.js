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
