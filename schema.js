// schema.js —— 数据契约单一出口
// 目的：AI/人改数据结构时只有一个权威定义可查，不再依赖记忆和零散约定。
// 1) LIST_FIELDS：所有列表型集合（index.html 直接引用，新增字段只改这里）
// 2) defaultData()：S 的完整默认结构（index.html 的 defaultData() 委托到这里）
// 3) MIGRATIONS + migrate()：按 S.__v 顺序执行的数据迁移；**新增/改字段必须加一条迁移**
// 4) validate()：启动/合并后自检修复（坏条目剔除、缺失字段补默认、坏值备份），修复记录打印+存 coupleStationDataBad
(function () {
  'use strict';

  const LIST_FIELDS = ['timeline', 'wishes', 'capsules', 'voices', 'customDays', 'periods', 'workouts', 'wall', 'reactions', 'trash'];

  const defaultMe = () => (/android/i.test(navigator.userAgent) ? 1 : 2);

  function defaultData() {
    return {
      name1: '', name2: '', anniversary: '',
      birthday1: null, birthday2: null, // 农历对象 { m:1-12, d:1-30, leap:bool }
      me: defaultMe(),
      timeline: [], wishes: [], capsules: [], voices: [], customDays: [], tags: [],
      periods: [], workouts: [], wall: [], reactions: [], trash: [],
      periodCfg: { cycle: 28, len: 5 },
      lastSyncAt: 0, syncError: '',
      __v: 1, // 数据结构版本（迁移框架用）
    };
  }

  // 迁移表：to = 目标版本，fn 做「从 to-1 → to」的改造。保持幂等。
  // 规则：只在 data 里真加字段/改结构时追加；纯 UI 改动不要动。
  const MIGRATIONS = [
    {
      to: 1,
      fn(s) {
        // v0 → v1：老数据没有 workouts / __v；workouts 由 defaultData 补，这里确保数组
        if (!Array.isArray(s.workouts)) s.workouts = [];
      },
    },
  ];

  function migrate(s) {
    if (!s || typeof s !== 'object') return defaultData();
    let v = Number(s.__v) || 0;
    for (const m of MIGRATIONS) {
      if (m.to <= v) continue;
      try { m.fn(s); } catch (e) { console.warn('[migrate v' + m.to + '] 失败：', e); }
      v = m.to;
    }
    if (s.__v !== v) s.__v = v;
    return s;
  }

  // 自检：返回 { value, repaired[] }。只修「结构性坏值」，不动业务字段内容。
  function validate(s) {
    const out = { value: (s && typeof s === 'object' && !Array.isArray(s)) ? s : defaultData(), repaired: [] };
    const S = out.value;
    const base = defaultData();
    // 1) 缺失字段补默认（标量 + 数组）
    for (const k of Object.keys(base)) {
      if (S[k] === undefined) { S[k] = base[k]; out.repaired.push(k + ' 缺失→默认'); }
    }
    // 2) 列表字段：必须是数组、条目必须有字符串 id、时间戳补 0
    for (const k of LIST_FIELDS) {
      if (!Array.isArray(S[k])) { S[k] = []; out.repaired.push(k + ' 非数组→[]'); }
      const before = S[k].length;
      S[k] = S[k].filter(it => {
        if (!it || typeof it !== 'object' || typeof it.id !== 'string' || !it.id) { out.repaired.push(k + ' 剔除坏条目'); return false; }
        return true;
      });
      if (S[k].length !== before) out.repaired.push(k + ' 条目数 ' + before + '→' + S[k].length);
      S[k].forEach(it => {
        if (typeof it.createdAt !== 'number') it.createdAt = 0;
        if (typeof it.updatedAt !== 'number') it.updatedAt = 0;
      });
    }
    // 3) tags：老数据可能是字符串数组，normalizeTags 负责转换；这里只防非数组
    if (!Array.isArray(S.tags)) { S.tags = []; out.repaired.push('tags 非数组→[]'); }
    // 4) 标量类型防御（非要命，只修明显坏的）
    for (const k of ['name1', 'name2', 'anniversary', 'syncError']) {
      if (S[k] !== undefined && typeof S[k] !== 'string') { S[k] = ''; out.repaired.push(k + ' 非字符串→空'); }
    }
    if (typeof S.me !== 'number' || (S.me !== 1 && S.me !== 2)) { S.me = defaultMe(); out.repaired.push('me 非法→默认'); }
    if (typeof S.periodCfg !== 'object' || !S.periodCfg) { S.periodCfg = base.periodCfg; out.repaired.push('periodCfg→默认'); }
    if (typeof S.lastSyncAt !== 'number') S.lastSyncAt = 0;
    // 5) 有修复 → 备份原始数据（最多 3 份，带时间）并打印
    if (out.repaired.length) {
      try {
        const key = 'coupleStationDataBad';
        const prev = JSON.parse(localStorage.getItem(key) || '[]');
        const list = Array.isArray(prev) ? prev : [];
        list.unshift({ at: Date.now(), repaired: out.repaired.slice(0, 20), snapshot: JSON.stringify(S).slice(0, 30000) });
        localStorage.setItem(key, JSON.stringify(list.slice(0, 3)));
      } catch (e) { /* 备份失败不阻塞 */ }
      console.warn('[schema] 自检修复 ' + out.repaired.length + ' 处：', out.repaired.slice(0, 8).join('；'));
    }
    return out;
  }

  window.SCHEMA = { LIST_FIELDS, defaultData, migrate, validate, MIGRATIONS, VERSION: 1 };
})();
