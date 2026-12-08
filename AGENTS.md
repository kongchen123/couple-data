# AGENTS.md — 情侣小站 AI 操作手册

> **给 AI 编码助手看的文件。目标：用最少的读取精确定位，避免改错返工。**
> 行号基于 **index.html 当前 7561 行版本**（2026-12-07 实测）。
> 行号会随修改漂移 —— **优先用「章节标题 / 符号名」配合搜索定位，行号只作粗略参考**。

---

## 0. 30 秒速览（先看这段）

| 项目 | 值 |
|---|---|
| 形态 | 单页 PWA，**无构建、无框架、无依赖、无 node_modules**；index.html（7561 行）+ 7 个外部 js（1710 行） |
| 主文件 | `index.html`：CSS(L58-1113) + HTML(L1114-1596) + 3 个内联 script 块(L1598-7466) |
| 数据 | localStorage 本地优先 + GitHub Contents API 云同步（gzip+base64 包装） |
| 二进制 | 照片/语音存私有仓库，本地 IndexedDB 缓存 Blob |
| 云仓库 | `kongchen123/couple-data-private`（**私有**，前端壳在公开仓 `couple-data`） |
| 运行宿主 | 手机浏览器 / PWA，且可能运行在「无思」平台内（`wusiFetch`/`wusiStorage` 桥接） |
| 改完怎么验 | 见 §9 清单，**每一条都对应一个真实踩过的坑** |

**四个最容易犯的错**（详见 §7）：
1. 改了函数名却没改内联 `onclick` → 点击静默失败，**不报错**
2. 绕过 `commit()` 直接改 `S` → 数据不落盘、不上传
3. 新增文件没同步 `sw.js` 的 `SHELL` → 离线白屏
4. 改了任何 js/html 后没跑 `node scripts/bump-sw.js` → 老设备永远用旧缓存

---

## 1. 仓库结构与文件清单

**公开仓** `kongchen123/couple-data`（前端壳 + 本文档）；**私有仓** `kongchen123/couple-data-private`
（数据：`couple-data.json` + `photos/` + `voices/` + `push-subs.json` + 通知 Actions）。
`DEFAULT_GH`（index.html L1537 附近 ghCfg 默认值）**已指向私有仓**——旧文档的「指向公开仓不一致」警告已失效。

```
index.html          CSS + HTML + 3 个内联 script 块（见 §3）
lunar.js      214 行  农历工具库（<script src> 阻塞加载，缺了白屏）
lightbox.js   128 行  灯箱手势（双击缩放/拖动/切换）
period.js     330 行  经期记录 & 预测（启动期被 renderAll 依赖，阻塞加载）
exam-data.js  192 行  软考内容（EXAM_ITTO / EXAM_KP）
exam-notes.js  47 行  软考资料打包产物（scripts/pack-notes.py 生成，勿手改）
notes.js      360 行  软考 md 阅读器（渲染/目录抽屉）
exam.js       439 行  软考引擎（渲染/ITTO 自测/计算题/全屏面板）
sw.js                 SW：离线壳 + 静默更新（skipWaiting）+ Web Push
manifest.webmanifest  PWA 清单
scripts/
  bump-sw.js          SW 版本自动化：按内容 hash 重算 VERSION（改码后必跑）
  pack-notes.py       软考资料/*.md → exam-notes.js（改 md 后必跑）
  send-push.js        Actions 发 Web Push（RFC 8291/8292 零依赖）
  migrate-voices.js   存量 webm 语音批量转 m4a（一次性运维，需 ffmpeg + token）
icons/icon-{180,192,512}.png
软考资料/             18 篇章节 md 源
tests/                test-frontend / test-sw-click / test-webpush / test-notes
```

**拆分规则**：新增低频大块逻辑抽成外部 js，在 index.html 原位置 `<script src>` 替换，
并把文件加入 `sw.js` 的 `SHELL`。软考 4 件（exam-data/exam-notes/notes/exam）**不在 SHELL**，
由 `ensureExamLoaded()`（L6566）按需注入，首次加载后进 SW 运行时缓存。

---

## 2. index.html 结构地图

### 2.1 顶层区块

| 行号 | 区块 |
|---|---|
| 58–1113 | `<style>`：设计变量在首个 `:root`（L60 起），暗色适配在 L900+ 区域的 `prefers-color-scheme` 块 |
| 1114–1596 | HTML：`<header>` + `#syncBar` + 11 个 `<section class="page">` + 全部弹层 + tabbar |
| 1598–4842 | 内联 script 块 1：数据层 / 同步 / 首页 / 时间线 / 心愿 / 弹层栈 |
| 4845–6391 | 内联 script 块 2：胶囊 / 语音 / 经期入口 / 设置 / 互动 |
| 6394–7466 | 内联 script 块 3：通知 / SW 注册 / 路由 / 键盘避让 / 启动 |

### 2.2 十个页面

`home, timeline, wishes, capsule, voice, period, exam, summary, bin, more, settings`
（11 个 id，more 为一级 tab）。路由表：`PAGE_TAB`(L6505) / `PAGE_TITLES`(L6507) /
`SUB_PAGES`(L6508) / `MAIN_PAGES`(L6509)。tabbar 5 按钮：home/timeline/wishes/voice/more。

标题栏层级：`body[data-level="main"|"sub"]`（`go()` 与 `bootRoute()` 维护）。一级页 `header` 直接
`display:none`，二级页显示「‹ 返回 + 标题」。同步状态**不常驻任何图标或进度线**（2026-12-07 移除 `#syncLine`，用户反馈顶部跑马灯干扰视线）：只有需要用户处理的事件才用 `#syncBar` 横幅（文案 + 动作 + ×，`dismissSyncBar()` 记下被关掉的文案，同一条不再弹；出现时 `body.sync-banner` 让 `main` 顶部留白从 16px 收到 8px）。
一级页没有标题栏，`main` 顶部留 16px（`env(safe-area-inset-top)` 之上）；横幅出现时只留 8px（`body.sync-banner`）。

### 2.3 核心符号锚点（改前先搜符号名，行号仅辅助）

| 模块 | 符号（行号） |
|---|---|
| 数据层 | `KEY/GH_KEY/SHA_KEY`(L1537)、`LIST_FIELDS`(L1540)、`defaultData`(L1547)、`persist`(L1608)、`mirrorCache`(L1616)、`hydrateFromMirror`(L1628)、`hasWusiStorage`(L1579) |
| 同步 | `buildPayload`(L2254)、`mergeList`(L2326)、`importData`(L2355)、`schedulePush`(L2378)、`flushPush`(L2418)、`pullLatest`(L2490)、`gcOrphans`(L2559)、`DEL_WIN_MS`(L2353) |
| 通知摘要 | `NOTIFY_KINDS`(L1955)、`buildNotifyDigest`(L2080)、`syncNotifyBaseline`(L2147) |
| 红点（对方新内容） | `THEIR_SEEN_KEY`(L1996)、`trackTheirNew`(L2036)、`renderTabDots`(L2058)、`consumeTheirNew`(L2069) |
| 通用 add/del | `RENDERERS`(L2589)、`commit`(L2614)、`addListItem`(L2622)、`showUndo`(L1789)、`askConfirm`(L1765)、`cfAddPreview`(L1769) |
| 首页 | `setDaysCounter`(L2757)、`renderHomePeriod`(L2791)、`renderHome`(L2843)、`renderWall`(L3008)、`compressToTarget`(L2890) |
| 时间线 | `renderTimeline`(L3768)、`tlIncrementalInsert`(L3684)、`tlItemHtml`(L3597)、`addTimeline`(L3992)、`tlComposeOpen`(L4118)、`tlDateChipSync`(L4224)、`likeBurstFx`(L3445)、`heartFly`(L4061) |
| 地点 | `PLACE_HIST_KEY`(L4142)、`renderPlaceChips`(L4167)、`filterPlaceChips`(L4180) |
| 心愿 | `renderWishes`(L5000)、`wishDueDate`(L5178) |
| 胶囊 | `renderCapsules`(L5254)、拆信三态 `capOpen/capSealedHtml/capLockedHtml`（同区域） |
| 语音 | `pickRecMime`(L5386)、`toggleRecord`(L5560)、`renderVoices`(L5657)、`voiceFilter`(L5326)、`toggleVoiceFav`(L5329)、`markVoiceHeard`(L5337)、`togglePlay`(L5677) |
| 互动 | `tlReactsHtml`(L3470 附近)、`toggleLike`(L3350 附近) |
| 设置 | `saveGhToken`(L5861)、`verifyGhToken`(L5874)、`saveRepoCfg`(L5913)、`renderWho`(L6319)、`renderDayList`(L6472) |
| 动效 | 开关：`motionLevel`/`MOTION_KEY`(`coupleMotion`)、`animOK`、`applyMotion`/`setMotion`(设置页三档 rich/less/off)、`renderMotionRow`、`initMotion`。编排：`staggerIn`、`observeRiseIn`(折叠线下卡片进视口补播，只播一次，靠 `data-rose` 去重)、`animatePageEnter`(**每次进 home 都播**：hero 起范儿 + 首屏前 6 张卡片 stagger；折叠线下交给 `observeRiseIn`)。转场：`go()` 只加 `.anim-l/.anim-r` 整页转场、不再编排列表，避免双重运动。其余：`lbFlipIn`(灯箱 FLIP)、`moveTabIndicator`(tabbar 指示条，`go()` 内调用 + 首屏补定位)、`startHeroFx`/`stopHeroFx`/`heroFxTick`(全屏固定 canvas `#petalFx` 的心形花瓣，40 片（5~12px、alpha 0.20~0.42、六成粉四成白）、30fps、非 home 或隐藏页暂停并擦掉残帧、less/off 档隐藏)、`heartConfetti`(连击爆心，1.2 秒内第 3 次触发，`.burst-bit` WAAPI，最多 8 片)。档位优先级：用户显式选过的档位 > 系统 `prefers-reduced-motion`；系统只决定「没选过时」的默认值（Android 开「移除动画」时默认 off，手动点「丰富」后强制播放，`sysReduced()`/`motionSaved()` 就是这条判断） |
| 推送 | `VAPID_PUBLIC_KEY`(L5969)、`enablePush`(L6053)、`healSubscription`(L6103) |
| 路由 | `go`(L6592)、`pushHist`(L6513)、`enablePullRefresh`(L6660)、`onSwipe`(L2699)、`FAB_CFG`(L6530) |
| 软考 | `EXAM_SCRIPTS`(L6551)、`ensureExamLoaded`(L6566) |

外部 js：period.js（`nextPeriod/dayState/renderPeriods/calConfirmSave/endPeriodToday/startPeriodToday`）、
lightbox.js（`lb*`）、notes.js（`nt*`）、exam.js（`exam*`）。

---

## 3. 数据契约

### 3.1 列表字段注册表（单一入口）

```js
const LIST_FIELDS = ['timeline', 'wishes', 'capsules', 'voices', 'customDays', 'periods', 'wall', 'reactions', 'trash'];
// L1540
```

新增列表型数据字段只改这一行，还要补：`defaultData()` 空数组、`renderXxx()`、`RENDERERS` 惰性 getter。

### 3.2 全局状态 `S`（`defaultData()` L1547）

```js
{ name1, name2, anniversary, birthday1/2(农历对象{m,d,leap}), me(1|2), tags[],
  periodCfg:{cycle,len},
  timeline[], wishes[], capsules[], voices[], customDays[], periods[], wall[], reactions[], trash[],
  lastSyncAt, syncError, localSavedAt }
```

### 3.3 各实体字段（**以构造代码为准，勿凭记忆**）

所有列表元素共有：`id`、`createdAt`、`updatedAt`、`deleted`（墓碑）

| 集合 | 特有字段 |
|---|---|
| `timeline` | `author, text, tag, photo(首张镜像), photos[], date, time, pw, ph, place?` |
| `wishes` | `text, tag, done, period?, dueDate?` |
| `capsules` | `author, text, unlockAt`（`unlocked` 是渲染派生的，不存储） |
| `voices` | `by, audio, mime, duration`（`heardAt` 本机、`fav` 同步——见 §4.4） |
| `periods` | `start, end, author`（`end` 空 = 进行中；`author` 是录入者，首页靠它区分管理态/关怀卡——**认不出时按关怀方显示**，绝不猜 `me===1`） |
| `wall` | `photo` |
| `customDays` | `name, date` |
| `trash` | `path, at`（孤儿照片回收队列） |
| `reactions` | `tid, kind('like'/'reply'), author, text?` |
| `tags` | `id('tag:'+名), name, deleted, updatedAt` |

易错点：`voices.duration` 不是 seconds；`timeline.photos[]` 数组是权威、`photo` 只是镜像，
读图一律 `itemPhotos(t)`；`capsules.unlockAt` 不是 date。

### 3.4 本地存储键

| 键 | 内容 |
|---|---|
| `coupleStationData` | 整个 `S` |
| `coupleGithubConfig` | `{owner, repo, token, branch}`（**Token 只存这里**） |
| `coupleRemoteSha` | 云端文件 sha（换仓库必须清） |
| `coupleStationMeta` | `{pendingPush, lastPullAt, pullState}` |
| `coupleStationCache` | 无思私有存储镜像备份 |
| `coupleNotifySnap` | 推送摘要基线 |
| `coupleTheirSeen` | 对方新内容红点的已读/未读集合 |
| `couplePlaceHist` | 常用地点（上限 10） |
| `coupleIpLocCache` | IP 定位缓存（10 分钟） |
| `coupleDaysRollAt` | 纪念日数字滚动动画的当日去重 |
| `couplePeriodRecorder` | 本机是否亲手记过经期（老记录没有 `author` 时，首页据此区分管理态/关怀卡；点「今天开始/结束」或认领时写入） |
| `coupleTlDraft` / `coupleExamCfg` / `coupleSetupDismissed` | 草稿 / 软考配置 / 引导关闭 |

### 3.5 IndexedDB

`couplePhotoCache` / `coupleVoiceCache`（`createBlobStore` 封装，不可用时降级不抛错）。照片缓存分层：原图 30 张/60MB、缩略图 300 张/30MB，key 带 `#s` 后缀的是缩略图（见 `THUMB_SUFFIX`）。

---

## 4. 同步机制（改这里最容易数据错乱）

### 4.1 写入链路

```
commit(...keys) → pruneTombstones() → persist()（localStorage+镜像）→ invalidatePeriods()
    → RENDERERS[key] 局部重渲染 → schedulePush()（2 秒防抖）→ flushPush() → ghPut('couple-data.json')
```

### 4.2 冲突处理（2026-12-01 修复后的正确链路）

`ghPut` 撞 409/422 时**数据文件直接抛错**（绝不在内部「仅刷新 sha 用旧 payload 重传」——
那会整文件覆盖对方刚写入的数据，2026-11-30 实测丢数据）。`flushPush` 的 catch 接住后：
`ghGet 拉取远端 → importData 合并 → 重建 payload → 带新 sha 重传`。二进制路径保留内部重试。

### 4.3 合并规则

- `mergeList(local, remote)`：按 id 建 Map，`updatedAt` 大者胜 + **墓碑加权**——
  时钟偏差 6 小时窗口（`DEL_WIN_MS`）内删除语义优先，防「已删记录被时钟快端旧编辑复活」
- 每次改数据必须 `touch(obj)` 更新时间戳
- `importData` 只有内容真变化才 `persist()+renderAll()`（避免定时拉取打断输入）
- 标量字段 `name1/name2/anniversary` 是「非空即胜」——清空操作不同步（已知限制）

### 4.4 双设备语义字段

`voices.heardAt`（本机已听标记，ended 事件写入）、`voices.fav`（精选，同步共享）、
`periods.author`（关怀卡按它推断录入方，不硬编码 me 值）。

### 4.5 平台桥接（勿删）

`netFetch`（L1883）→ 优先 `window.wusiFetch` 回退原生 fetch；
`wusiStorage` 存在时启用 `mirrorCache()` 镜像备份（`hasWusiStorage` 校验三方法齐全）。

---

## 5. 通知与红点（两套独立体系，勿混）

| 体系 | 方向 | 载体 | 基线 |
|---|---|---|---|
| 推送摘要 | 我 → 对方 | commit message 的 `add='…'`，Actions 读后推 Bark/ntfy | `coupleNotifySnap`，只有上传成功才推进（`commitNotifySnap`） |
| 红点/「新」标 | 对方 → 我 | 本地 `coupleTheirSeen`，tab 红点 + 页内「新」角标 | `trackTheirNew` 在 importData 合并前后 diff |

两者判定「是不是对方发的」用同一规则（`author/by !== myName()`），但管线完全独立——
改任何一个不要动另一个的基线推进时机（曾经因基线错位出现「对方收到 TA 评论了自己刚说的话」）。

---

## 6. 硬约束（违反会静默出 bug）

1. **100+ 处内联 `onclick` 依赖全局函数**：不能改 ES module；重命名函数前全局搜 `onclick=`。
   写错函数名不报错，只是点击没反应。
2. **新增/改名文件 → 同步 `sw.js` 的 `SHELL` 并跑 `bump-sw.js`**。SHELL 含 lunar/lightbox/period，
   **不含**软考 4 件（按需注入）。
3. **GitHub Token 只存 localStorage**，任何情况不写进代码/提交。
4. **照片删除走墓碑 + trash 队列**：3 天宽限（`ORPHAN_GRACE_MS`）、gcOrphans 每批 5 个。
5. **`commit()` 是数据变更唯一收口**（箭头函数 L2614）：绕过 = 不落盘、不上传。
6. **跨域请求不走 SW**（sw.js origin 判断直接 return），别往 sw.js 加照片/API 缓存。
7. **`renderWho`/`renderRepoCfg` 回填避开 `document.activeElement`**——防后台同步打断输入。
8. **单文件共享作用域 `const` 不可重复声明**——重复直接白屏（`new Function` 可检测）。
9. **换仓库必须清 `SHA_KEY`**（saveRepoCfg 已处理）。
10. **flex 元素 + margin 超出容器必横向溢出**（实测两次踩坑：x-del 负 margin、voice-prog
    `flex:0 0 100%`+margin）——满宽元素带边距一律用 `calc(100% - Npx)`。
11. **改 CSS/模板字符串后必须浏览器级比对**，不能只 diff 文本（曾因只比文本漏掉 CSS 残壳
    孤立 `}` 吞掉整段样式的 bug）。
12. **动 `<style>` 块后跑花括号平衡检查**（正则删 CSS 易留残壳）。

---

## 7. 常见任务最短路径

| 任务 | 路径 |
|---|---|
| 改配色/主题 | 首个 `:root`（L60 起） |
| 加列表型字段 | `LIST_FIELDS` → `defaultData` → `renderXxx` → `RENDERERS` |
| 加新页面 | 加 `<section>` → `PAGE_TAB/PAGE_TITLES/SUB_PAGES/PAGE_TAB` → `renderXxx` → `RENDERERS` → FAB_CFG（如需） |
| 改同步逻辑 | `buildPayload`/`mergeList`/`flushPush`（L2254-2560） |
| 改录音格式 | `pickRecMime`（L5386）——MP4/AAC 优先（iOS 不解 webm/opus，实测踩坑） |
| 改照片压缩 | `compressToTarget`（L2890）：长边 1600、目标 320KB、质量下限 0.55 |
| 改农历 | lunar.js；`LUNAR_INFO` base64 是 821 字符超长行，分段读 |
| 改经期预测 | period.js（`nextPeriod/dayState/avgCycle`） |
| 改路由/手势 | `go`(L6592)、`onSwipe`(L2699)、`enablePullRefresh`(L6660) |
| 改通知推送 | 私有仓 Actions + `scripts/send-push.js` + index.html 通知区（L5969 起） |

---

## 8. 改完怎么验（逐条打勾）

### 8.1 语法层
- [ ] 3 个内联 script 块各自 `new Function` 验证（能抓顶层重复 const）
- [ ] 外部 js `node --check`
- [ ] 动过 `<style>` → 花括号平衡检查
- [ ] 内联 onclick 引用的函数全存在（提取比对，已知误报：`if`、notes.js 的 `ntToc*`）

### 8.2 功能层
- [ ] 11 页切换正常（含按需注入的 exam）
- [ ] 新增/删除/编辑走 `commit()`；删除有 5 秒撤销；照片删除进 trash
- [ ] 红点不误报自己（本机新增不算「对方的」）

### 8.3 数据层
- [ ] 刷新后数据在；双设备并发写不互相覆盖（ghPut 合并链路）
- [ ] 断网改动不丢、联网补传
- [ ] 时钟偏差场景：删除不被旧编辑复活（DEL_WIN_MS）

### 8.4 资源与安全
- [ ] SHELL 同步 + VERSION 已升（`bump-sw.js` 会 diff 提示）
- [ ] Token 不出现在代码/日志/提交；`innerHTML` 用户内容过 `esc()`

### 8.5 视觉回归
- [ ] CSS/模板改动前后浏览器逐元素比对计算样式与几何位置

---

## 9. 已知技术债（改到相关区域顺手评估）

- **重复 CSS 规则**：`.voice-prog`×3、`.voice-item`×3、`.wish-tag`×2——历次迭代叠加，
  行为目前正确，合并时注意后加载规则对先加载规则的覆盖关系
- **importData 双 stringify 变更检测**跑主线程（L2355/L2370），数据几千条时会卡；
  触发条件：时间线 >1000 条或 payload >500KB
- ~~照片墙缓存上限 60 张~~ 已改为原图 30 张 + 缩略图 300 张分层，并按视口 `IntersectionObserver` 加载（`observePhotos`）；
  触发条件：照片 >60 张，修法是 IntersectionObserver 按需取
- **标量字段「非空即胜」**：清空 name1/anniversary 等不同步，两端可能互相改回
- `dataUrlToBytes` 逐字节 atob 仍在，但现在只服务语音上传回填；照片已走 `fetchPhotoBlob`（`r.blob()` + IndexedDB 存 Blob，无 base64 中转）
- **本文档行号会漂移**：每次大改后以符号搜索为准，行号仅作导航

---

## 10. 给 AI 的操作纪律

1. 先读 §2 锚点定位，再读目标函数；不要整文件读（260KB，浪费且易截断）
2. 超长行（>200 字符约 60 条）用 offset+limit 分段读
3. 不要假设字段名——以 §3.3 和构造代码为准
4. 改 CSS/模板后浏览器级比对，不只 diff 文本
5. 涉及数据删除/迁移先确认备份；不可逆操作明确告知用户
6. Token 不进代码、不进提交
7. 每批改动一次只动一个变量（如手势参数），保证手感/行为变化可归因
8. 提交信息末尾带 `Co-Authored-By: Claude Code <noreply@anthropic.com>`





