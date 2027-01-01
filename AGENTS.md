# AGENTS.md — 情侣小站 AI 操作手册

> **2026-12-16 重构版。脚本已按页面拆分到 `js/`。行号仍会漂移——优先用「文件 + 符号名」搜索定位，行号只作导航。**
> 改完先跑 `node scripts/verify.js --probe`（语法 + 内联 handler 静态/运行时校验 + 4 个 Node 测试 + headless 浏览器冒烟），再 `node scripts/bump-sw.js`。

---

## 0. 30 秒速览

| 项目 | 值 |
|---|---|
| 形态 | 单页 PWA，**无构建、无框架、无依赖**；数据本地优先 + 云同步 |
| 主文件 | `index.html`（~830 行：HTML；样式在 `styles.css`，脚本在 `<head>` 里 `defer` 按序加载） |
| 脚本 | 21 个外部 js（约 7600 行，见 §1） |
| 数据 | localStorage + GitHub Contents API（gzip+base64 包装）；照片 EXIF 仅本机读取，用于预填日期/地点 |
| 二进制 | 照片/语音存私有仓库，本地 IndexedDB 缓存 Blob |
| 云仓库 | `kongchen123/couple-data-private`（私有；前端壳在公开仓 `couple-data`） |
| 宿主 | 手机浏览器 / PWA，可能运行在「无思」平台内（`wusiFetch`/`wusiStorage` 桥接） |
| 验证 | `node scripts/verify.js --probe`；版本号 `node scripts/bump-sw.js` |

**五个最容易犯的错**：
1. 改函数名没改内联 `onclick`（100+ 处）→ 点击静默失败，**不报错**
2. 绕过 `commit()` 直接改 `S` → 数据不落盘、不上传
3. 新增/改名文件没同步 `sw.js` 的 `SHELL` 和 `scripts/bump-sw.js` 的 `FILES` → 离线白屏 / 老设备不更新
4. 改了任何 html/js 后没跑 `node scripts/bump-sw.js` → 老设备永远用旧缓存
5. 脚本顺序错 → `js/routes.js` 末尾的启动段（`renderAll()` + `boot()`）会在模块未加载时执行，白屏

---

## 1. 文件清单（行数）

| 文件 | 行数 | 职责 |
|---|---|---|
| `index.html` | ~830 | HTML（13 个 section + 弹层）；样式外置 `styles.css`；head 里 21 个 `<script defer>`（顺序见 §2） |
| `styles.css` | ~1678 | 全部样式（从 index.html 抽出，独立缓存；设计变量在首个 `:root`，暗色在 `html[data-theme="dark"]`；经典=默认，`html[data-skin="glass"]` 玻璃皮肤（浅/深）追加在文件末尾：光斑漂移、噪点、卡片磨砂+顶部高光线、悬浮胶囊底栏+滑动 pill、焦点双环、`prefers-reduced-transparency`/无 `backdrop-filter` 降级、View Transitions、hero 扫光、同步横幅/toast 玻璃化、卡片按压缩放、页切换 `anim-fade`） |
| `schema.js` | 91 | **数据契约（最先加载）**：`LIST_FIELDS` / `defaultData` / `migrate` / `validate` |
| `lunar.js` | 213 | 农历工具库（阻塞加载，数据层依赖） |
| `js/core.js` | 758 | 数据层（`S`/`persist`/localStorage/无思镜像）、日期面板、弹层栈、GitHub API、红点 |
| `js/sync.js` | 476 | 同步链路（payload/合并/推送/拉取/boot）、通用 add/del、`commit`、`RENDERERS` |
| `js/home.js` | 691 | 首页渲染、动效档位与进场编排、照片墙、今日情话 |
| `js/timeline.js` | 545 | **照片缓存基础设施**（IndexedDB/下载/缩略图/重试）+ 时间线滚动辅助 |
| `js/interact.js` | ~730 | **时间线渲染**（`renderTimeline`/`tlItemHtml`）+ ❤ 赞/评论 + 搜索/长按 + 直达深链 |
| `js/compose.js` | ~825 | **发布/编辑共用面板**（`tlComposeOpen`/`tlComposeSubmit`/`tlSetComposeMode`/`tlAddFiles`/`renderPendingPhotos`）+ 照片 EXIF 预填 + 上传队列 + 面板拖拽 + 草稿（`'use strict'`，从 interact.js 拆出） |
| `js/place.js` | 198 | 地点快捷选择（历史/筛选/反查） |
| `js/exif.js` | ~460 | 照片拍摄信息本机读取（JPEG APP1/EXIF + HEIC/HEIF 的 Exif 项：拍摄日期 + GPS；GPS 缺失时兜底解析 XMP 的 `exif:GPSLatitude/GPSLongitude`），坐标反查中文地点（BigDataCloud 主 + OSM Nominatim 并发兜底，各 5s 超时；有 GPS 先立即填经纬度、查到地名再替换）；开关 `coupleExifAuto` |
| `lightbox.js` | 127 | 灯箱手势（`lb*`） |
| `js/tl-actions.js` | 316 | 上传进度条 + 时间线动作面板（长按/⋯ 呼出）+ 编辑态入口（`tlEditOpen`/`renderTlEditPreview`/`shareTlEdit`） |
| `js/summary-bin.js` | 361 | 年度小结 + 回收站 + 编辑保存（`tlEditSave`） |
| `js/wishes.js` | 344 | 心愿 + 时间胶囊 |
| `js/voice.js` | 529 | 语音留言（录制/播放/精选/转文字） |
| `js/workouts.js` | 151 | 运动记录（情侣打卡） |
| `period.js` | 386 | 经期记录 & 预测（启动期被渲染依赖，阻塞加载） |
| `js/settings.js` | ~660 | 设置页（我们是谁/数据与 Token/状态摘要）+ 自定义纪念日 + 缓存状态 + 主题（`applyThemeChoice`/`setTheme`/`renderThemeRow`）+ 换肤（`SKIN_KEY`=`coupleSkin`、`skinChoice`/`applySkinChoice`/`setSkin`/`renderSkinRow`、`runViewTransition` 包裹皮肤/主题切换）+ 动效档位 |
| `js/push.js` | ~700 | Web Push（VAPID/订阅/自愈/本机订阅状态） |
| `js/routes.js` | ~490 | **PAGES 注册表** + `go()` + **按页懒渲染**（`PAGE_RENDERERS`/`dirtyPages`/`renderPageIfDirty`）+ `renderAll()`（只渲染当前页）+ 软考加载 + 滚动记忆 + 下拉刷新 + 左右滑 + **末尾启动段** |
| `js/keyboard.js` | 72 | 键盘避让（visualViewport → `--kb`） |
| `sw.js` | ~200 | SW：离线壳 + 静默更新（skipWaiting）+ Web Push |
| `manifest.webmanifest` | — | PWA 清单（含 3 条 shortcuts） |
| `scripts/check.js` `scripts/verify.js` `scripts/bump-sw.js` | — | 语法自检 / 一键验证（`--probe` 浏览器冒烟）/ SW 版本 |
| `软考资料/` | 18 篇 | 章节 md 源（`scripts/pack-notes.py` → `exam-notes.js`，勿手改产物） |
| 软考四件 | — | `exam-data.js`/`exam-notes.js`/`notes.js`/`exam.js`：**按需注入**（`ensureExamLoaded`），不在 SHELL |

---

## 2. 加载顺序与全局作用域（改顺序前必读）

- 21 个外部脚本都在 `index.html` 的 `<head>` 里以 `<script defer>` 声明，HTML 解析完后**按声明顺序**执行；仍**共享同一个全局词法环境**（无 IIFE）。顶层 `const/let/function` 跨文件可见，与拆分前内联脚本语义一致。
- 顺序：`schema → lunar → js/core → js/sync → js/home → js/timeline → js/interact → js/compose → js/place → js/exif → lightbox → js/tl-actions → js/summary-bin → js/wishes → js/voice → js/workouts → period → js/settings → js/push → js/routes → js/keyboard`。
- **`js/routes.js` 末尾有启动段**（`renderAll()`、`animatePageEnter`、`boot()`）——它必须保持在前面的所有模块之后加载；`js/keyboard.js` 在其后（启动段不依赖键盘逻辑）。
- **严格模式**：`js/core.js`/`sync.js`/`home.js`/`timeline.js`/`interact.js`/`compose.js`/`place.js`/`exif.js` 顶部有 `'use strict'`（compose.js 自 interact.js 拆出，保持严格）；其余文件非严格，**不要擅自给它们加**（行为差异：未声明变量赋值会从静默建全局变成抛错）。
- **首屏主题/皮肤脚本**：`index.html` 头部 `<meta name="theme-color">` 后有一段内联 IIFE（在所有样式与 defer 脚本之前），读 `coupleTheme`/`coupleSkin` 设置 `html[data-theme]`/`html[data-skin]`/colorScheme/theme-color，避免切换闪烁。换肤入口在设置页「外观」（`setSkin`），只影响本机、不参与云同步；改动时同步更新 `js/settings.js` 的 `applySkinChoice`（theme-color 取值：经典 `#ffe4ec`/`#201a1d`，玻璃 `#f6eef2`/`#141117`）。皮肤/主题切换用 `runViewTransition`（`document.startViewTransition` 存在才启用，异常回退直接切换）。玻璃的 `--skin-*` 变量（blobs/noise/tab-pill/focus-gap 等）在 `html[data-skin="glass"]` 与 `html[data-theme="dark"][data-skin="glass"]` 中定义。
- 新增页面模块：新建 `js/xxx.js`（普通函数声明，不包 IIFE）→ 在 `index.html` 的 `<head>` script 列表按依赖位置插入（保持 `defer`）→ 同步 `sw.js` SHELL + `bump-sw.js` FILES → 跑 verify。
- 新增列表字段：改 `schema.js` 的 `LIST_FIELDS`/`defaultData` → 写 `renderXxx` → 在 `js/sync.js` 的 `RENDERERS` 加 getter。

---

## 3. index.html 地图

| 行号（约） | 区块 |
|---|---|
| 70 | `<link rel="stylesheet" href="styles.css">`（样式已外置；设计变量在 styles.css 首个 `:root`，暗色在 `prefers-color-scheme` 块） |
| 74–94 | 21 个 `<script defer>`（按 §2 顺序；`js/compose.js` 在 interact 之后） |
| 96 起 | `<body>`：header + syncBar + 13 个 `<section class="page">`（home 107 / timeline 150 / settings 373；其余 section 与弹层）+ 全部弹层（含 `#tlComposePanel`：`.tl-sheet-head` 拖柄/标题栏、`#tlExifNote`）+ tabbar + 音频 |

顶部状态：不常驻同步图标/进度线；只有需要用户处理的事才用 `#syncBar` 横幅（出现时 `body.sync-banner` 收缩 `main` 顶部留白）。一级页无标题栏（`body[data-level="main"]`），二级页显示「‹ 返回 + 标题」。

tabbar 5 按钮：home / timeline / wishes / voice / more。

---

## 4. 各模块关键符号（「文件:行号」仅确定性导航，搜索符号名更稳）

| 模块 | 符号 |
|---|---|
| 数据层（js/core.js） | `S`(:33 初始化)、`persist`(:75)、`KEY/GH_KEY/SHA_KEY`、`ghGet`(:432)、`ghPut`(:658)、`ghPutBinary`(:730)、`ghGetBinary`(:748)、`trackTheirNew`(:542)、`renderTabDots`(:564) |
| 同步（js/sync.js） | `buildPayload`(:3)、`mergeList(local,remote,track)`、`importData`（增量变更追踪）、`schedulePush`、`flushPush`、`pullLatest`、`syncOnEnter`、`boot`、`RENDERERS`、`commit` 箭头函数 |
| 首页（js/home.js） | `applyMotion`(:85)、`initMotion`(:112)、`renderMotionRow`(:96)、`renderHome`(:409)、`renderWall`(:583)、`compressToTarget`、`animatePageEnter`、`staggerIn`、`observeRiseIn`、`syncHomeHero`、`renderSetupChecklist`、`dismissSetupChecklist` |
| 时间线（js/interact.js） | `renderTimeline`、`tlItemHtml`、`tlReactsHtml`、`tlStdNode`、`toggleLike`、`addReply`、`heartConfetti`；**直达深链**：`applyTimelineDeepLink`/`tryTimelineDeepLink`/`clearTimelineDeepLink`/`tlLinkFor`/`copyTlLink`/`tlDeepId`/`tlDeepNoted`（高亮 `tlDeepId` 定位成功后清空） |
| 记录面板（js/compose.js） | `tlComposeMode`/`tlEditActive`/`tlSetComposeMode`/`tlComposeSubmit`/`tlComposeOpen`/`tlResetComposeForAdd`/`tlAddFiles`/`renderPendingPhotos`；**EXIF 预填**：`tlApplyPhotoExif`（日期本地解析立刻回填；有 GPS 先立即填经纬度，再异步升级中文地名，不阻塞缩略图；日期读到但无 GPS 时提示「照片文件里没有可读取的定位信息」，若 GPS 为 0,0 占位则提示改用「📁 原图」；`#tlExifNote` 显示来源）/`tlUndoPhotoExif`/`tlExifLookupSeq`（面板重置/关闭/「不用了」时递增作废在途反查）/`tlExifShowNote`；**选图入口**：`tlPickPhoto`（`#tlPhoto` accept=image/* → 系统照片选择器，可能转码清定位）/`tlPickPhotoRaw`（`#tlPhotoRaw` 无 accept → 系统文件选择器，选 DCIM 原图保留 GPS）；**Sheet 拖拽**：`bindSheetGrab`/`tlSheetReset`/`tlSheetTool`/`tlSheetMeasureHalf`/`tlSheetFullH`/`tlSheetHalfH`/`tlSheetDragEnd` |
| 照片信息（js/exif.js） | `EXIF_PREF_KEY('coupleExifAuto')`、`exifAutoEnabled`、`setExifAuto`、`readPhotoExif`（JPEG 只读头部 512KB；HEIC/HEIF 自动扩到最多 8MB 再试一次）、`parseExifFromBuffer`（JPEG/HEIC 分派）、`parseTiff`（结果带 `gps`：`ok/zero/bad/none/xmp`）、`exifBoxes`/`parseHeifExif`（ISO BMFF：meta→iinf 的 Exif 项 + iloc 取数据，再找 TIFF 头复用 parseTiff）、`exifXmpHead`/`parseXmpGps`（XMP GPS 兜底，支持 `D,M.mmN` 与 `D,M,S`、属性/元素写法）、`exifFetchJson`、`exifNameFromBigData`、`exifPlaceFromBigData`、`exifPlaceFromOsm`、`exifPlaceName`（BigDataCloud `zh-Hans` 优先 + OSM 并发兜底，谁先返回用谁，5s 超时，都失败返回空）、`exifDiagPick`（设置页「诊断这张照片」：弹窗显示文件名/大小/类型/日期/GPS 状态） |
| 照片（js/timeline.js） | `createBlobStore`(:6)、`photoStore`(:107)、`PHOTO_CACHE_MAX`(:103)、`PHOTO_CONCURRENCY`(:176)、`downloadPhoto`(:229)、`applyPhotoUrl`(:331)、`PHOTO_RETRY_DELAYS`(:338)、`getPhotoThumb`、`openLightbox`(lightbox.js) |
| 心愿/胶囊（js/wishes.js） | `renderWishes`(:29)、`renderCapsules`(:283) |
| 语音（js/voice.js） | `renderVoices`(:342)、`pickRecMime`、`toggleRecord`、`togglePlay`、`voiceAsrHtml`、`transcribeVoice`、`ASR_RETRY_AFTER` |
| 运动（js/workouts.js） | `renderWorkouts`(:112)、`saveWorkout`、`wkShift` |
| 设置（js/settings.js） | `renderSettings`(:114)、`renderSyncSummary`(:118)、`renderDayList`(:170)、`applyThemeChoice`/`setTheme`/`renderThemeRow`、`skinChoice`/`applySkinChoice`/`setSkin`/`renderSkinRow`（`SKIN_KEY='coupleSkin'`） |
| 推送（js/push.js） | `VAPID_PUBLIC_KEY`、`enablePush`、`disablePush`、`healSubscription`、`detectNotifySub`、`subUsesCurrentVapid`、`renderNotifyState`/`paintNotifyState`、`setupNotifyDone`、`startNotifySetup`、`renderWho`、`updateBdCur`、`saveWho` |
| 路由（js/routes.js） | `PAGES`(单一注册表：title/tab/sub/fab)、`PAGE_RENDERERS`、`dirtyPages`、`renderPageIfDirty(p)`、`ensureExamLoaded`、`go`、`renderAll`（只渲染当前页）、`renderSummary` 月度分支、启动段（末尾）；**hash 路由**：`routeFromHash`/`routeHash`/`isKnownPage`/`pushHist`/`applyRouteParams`/`curRouteKey`（支持 `#timeline?id=xxx`、`#summary?month=YYYY-MM`） |
| 小结与回收站（js/summary-bin.js） | `renderSummary`/`shareSummary`/`riseDonut`/`renderBin`/`tlEditSave`/`SUM_MONTH`/`sumSetMonth`/`sumShiftMonth`/`sumShowYear` |
| 键盘（js/keyboard.js） | `setupKeyboardAvoid`（IIFE） |
| 农历/灯箱/经期 | lunar.js / lightbox.js(`lb*`) / period.js(`nextPeriod`/`dayState`/`renderPeriods`/`avgCycle`) |

---

## 5. 数据契约（schema.js 单一来源）

### 5.1 列表字段 `LIST_FIELDS`
`['timeline','wishes','capsules','voices','customDays','periods','wall','reactions','trash','workouts']`（`schema.js` 定义，`js/core.js:7` 引用）。
新增字段只改 `schema.js` + 补 `defaultData` + `renderXxx` + `RENDERERS` getter。

### 5.2 全局状态 `S`
`{ name1, name2, anniversary, birthday1/2(农历{m,d,leap}), me(1|2), tags[], periodCfg, timeline[], wishes[], capsules[], voices[], customDays[], periods[], wall[], reactions[], trash[], workouts[], lastSyncAt, syncError, localSavedAt, __v }`。
启动：`S = SCHEMA.migrate(SCHEMA.validate(S).value)`；`migrate` 按 `__v` 跑顺序迁移（幂等）；`validate` 修复缺失字段/坏条目并备份 `coupleStationDataBad`（最多 3 份）。

### 5.3 各实体字段（以构造代码为准）
所有实体：`id, createdAt, updatedAt, deleted`（墓碑）。
- `timeline`：`author, text, tag, photos[](权威), photo(首张镜像), date, time, pw, ph, place?`
- `wishes`：`text, tag, done, period?, dueDate?`
- `capsules`：`author, text, unlockAt`（`unlocked` 是渲染派生，不存储）
- `voices`：`by, audio, mime, duration, text?, asr?('pending'|'done'|'failed'), asrErr?, asrAt?`（`heardAt` 本机、`fav` 同步）；新语音保存自动带 `asr:'pending'`，旧语音点「转文字」置 pending；文字由私有仓 `.github/workflows/asr.yml` 转写后回写（见 §7）
- `periods`：`start, end, author`（`end` 空=进行中；`author` 是录入者，首页据此区分管理态/关怀卡；**认不出按关怀方显示，绝不猜 me===1**）
- `wall`：`photo`；`workouts`：`date, type, minutes?, note?, author`；`customDays`：`name, date`
- `reactions`：`tid, kind('like'/'reply'), author, text?`；`tags`：`id('tag:'+名), name, deleted, updatedAt`
- 读图一律 `itemPhotos(t)`（`photos[]` 权威，`photo` 只是镜像）；`voices.duration` 不是秒语义；`capsules.unlockAt` 不是 date。

### 5.4 存储键
`coupleStationData`(S) / `coupleGithubConfig`(token 只存这里) / `coupleRemoteSha` / `coupleStationMeta` / `coupleStationCache` / `coupleNotifySnap` / `coupleNotifyOff`（'1'=用户主动关过通知，自动补订会尊重它） / `coupleTheirSeen` / `couplePlaceHist` / `coupleIpLocCache` / `coupleDaysRollAt` / `couplePeriodRecorder` / `coupleTlDraft` / `coupleExamCfg` / `coupleSetupDismissed` / `coupleSetupChecklistDismissed` / `coupleWkType` / `coupleQuoteCache` / `coupleExifAuto`（'0'=关闭照片拍摄信息预填） / `coupleTheme`（light/dark/auto；缺省或非法=auto） / `coupleSkin`（glass；缺省/其它=经典） / `coupleMotion`。以上为本机偏好，不参与云同步。

### 5.5 IndexedDB
`couplePhotoCache` / `coupleVoiceCache`（`createBlobStore`，不可用降级不抛错）。照片缓存：原图 30 张/60MB、缩略图 300 张/30MB，key 带 `#s` 后缀，LRU 用 `touchPhotoUrl`。

---

## 6. 同步链路（js/sync.js）

`commit(...keys)` → `pruneTombstones` → `persist()`（localStorage + 无思镜像）→ 局部重渲染（`RENDERERS[key]`）→ `schedulePush()`（2s 防抖）→ `flushPush()` → `ghPut('couple-data.json')`。

- `ghPut` 撞 409/422 时数据文件**直接抛错**；`flushPush` catch 后 `ghGet` 拉取 → `importData` 合并 → 重建 payload → 带新 sha 重传（**绝不在 ghPut 内部用旧 payload 重传**，会整文件覆盖对方数据）。
- `mergeList(local, remote, track)`：按 id 的 Map 合并，`updatedAt` 大者胜 + 墓碑加权（6 小时窗口内删除语义优先）；新条目或胜出时通过 `track.changed` 标记变更。
- 每次改数据必须 `touch(obj)`；`importData` 用 mergeList 的 `track.changed` + `__v`/标量/periodCfg 比较，只有内容真变化才 `persist()+renderAll()`（不再全量 `JSON.stringify` 两次；`buildPayload()` 返回的数组是引用，测试要深拷贝）。
- 标量 `name1/name2/anniversary` 是「非空即胜」（清空不同步，已知限制）。
- `syncOnEnter`：60s 节流（`PULL_MIN_INTERVAL_MS`，`PULL_MIN_INTERVAL_MS` 见 js/sync.js），meta.lastPullTry 记录；下拉刷新传 `force`。
- 启动：`boot()`（sync.js）——先本地渲染（`renderAll` 在 routes.js 末尾，只渲染当前页，其余页标脏按需渲染）、后台 `pullLatest`，带 1.2s 超时回落。

---

## 7. 通知与红点（两套独立体系，勿混）

| 体系 | 方向 | 载体 | 基线 |
|---|---|---|---|
| 推送摘要 | 我 → 对方 | commit message 的 `add='…'`，私有仓 Actions 读后推 Bark/ntfy | `coupleNotifySnap`，只有上传成功才推进 |
| 红点/「新」标 | 对方 → 我 | 本地 `coupleTheirSeen`，tab 红点 + 页内「新」角标 | `trackTheirNew` 在合并前后 diff |

判定「是不是对方发的」统一用 `author/by !== myName()`，但两条管线独立——改一个不要动另一个的基线时机。

### Web Push（前端 js/push.js）
- 通知卡片状态必须以本机 `pushManager.getSubscription()` 为准，**不能只看** `Notification.permission`：退订后 iOS 权限仍是 granted，只看权限会误报「已开启」，还会藏掉开启按钮，用户只能点「关闭」并得到「本机未订阅」。
- VAPID 公钥轮换后，旧订阅即使还在本机也收不到新私钥签的推送；`subUsesCurrentVapid()` 负责识别，`enablePush()` / `healSubscription()` 会退订并用新公钥重签，同时从云端 `push-subs.json` 移除旧 endpoint。
- 本机订阅丢失且权限仍是 granted、且用户没主动关过（`coupleNotifyOff`）时，启动的 `healSubscription()` 会自动补订；主动点「关闭通知」会写入该标记。
- `push-subs.json` 由前端 `ghPut` 按 gzip 存（与 `couple-data.json` 同）。读它的地方必须按 0x1f8b 识别：`scripts/send-push.js` 和私有仓 `remind.yml` 每日提醒那段内联读取。漏掉会报「订阅文件解析失败」，Web Push、月度小报、每日提醒会全部静默失败。

### 语音转文字（独立管线，私有仓 Actions）
- 触发：`ghPut('couple-data.json')` 的 commit message 里有未删的 `asr==='pending'` 语音时附 ` asr=1`（`js/core.js` ghPut）；私有仓 `asr.yml` 仅当 `asr=1` 且无 `[asr-bot]` 时跑，手动 dispatch 勾 `all` 可全量补历史。
- 转写：`scripts/asr/transcribe.js`（私有仓）——配 `secrets.ASR_API_KEY` 走 OpenAI 兼容 `/audio/transcriptions`（默认 `vars.ASR_BASE_URL`/`vars.ASR_MODEL`，缺省硅基流动 `FunAudioLLM/SenseVoiceSmall`）；无 key 用本地 faster-whisper（`scripts/asr/local.py`，模型 small，带简体提示词）。结果统一经 `opencc-js`（`opencc-js/t2cn`）繁→简（workflow `npm install opencc-js`；缺失时降级为原样不阻断），再用 `GITHUB_TOKEN` 经 Contents API 回写：只改无文字语音的 `text/asr/asrErr/asrAt/updatedAt`，409/422 重取重试；失败条 `asr:'failed'`+`asrErr`，前端显示重试。
- 回写 commit message 带 `quiet=1 [asr-bot]`：不触发通知、不再触发转写；GITHUB_TOKEN 提交本身也不触发其它 workflow。前端 `voiceAsrHtml` 渲染文字/「语音小记」标（默认折叠，点展开）/排队/失败重试；pending 超 5 分钟（`ASR_RETRY_AFTER`）允许重新提交；`transcribeVoice(id)` 走后 `touch+commit('voices')`。

### 每月小报（独立管线，私有仓 Actions）
- 私有仓 `scripts/monthly-report.js`：读 `couple-data.json`（gzip 或明文），统计北京时间「上个月」（`MONTH=YYYY-MM` 覆盖），口径与前端月度小结一致（timeline 按 `date` 优先，缺失用 `createdAt` 转北京时间；墙 `wall`、语音 `voices` 按 `createdAt`，语音时长取 `duration` 秒累加；胶囊按 `unlockAt`）；推送正文含记录数、照片数、语音段数与时长、高频标签（前 3）、地点名称；输出 JSON 到 stdout 供 `send-push.js` 推送。
- `.github/workflows/monthly-report.yml`：cron `'10 1 1 * *'`（每月 1 日 09:10 北京时间）+ `workflow_dispatch`（inputs：`month`、`dry_run`）；env 用 `VAPID_*` secrets；`monthly-report-state.json` 记录已推月份，推送成功才写回并提交（bot `notify-bot`，`if: github.event.inputs.dry_run != '1'`）。
- 链接固定 `https://kongchen123.github.io/couple-data/#summary?month=YYYY-MM`；推送时删除 `PUSH_ONLY_WHO` → 双方都收到。本地试跑 `DRY_RUN=1 node scripts/monthly-report.js`。

---

## 8. 最短路径

| 任务 | 路径 |
|---|---|
| 改配色/主题/皮肤 | `styles.css` 首个 `:root`（经典变量）+ `html[data-theme="dark"]`（深色）；皮肤只在 `html[data-skin="glass"]` 选择器内追加（文件末尾，不覆盖经典默认），切换 `js/settings.js` `setSkin`/`applySkinChoice`/`runViewTransition`（View Transitions 淡入，不支持则直接切换）+ `index.html` 头部内联脚本（皮肤/`theme-color`）/设置页 `#skinRow`；玻璃的 hero 扫光由 `js/home.js` `renderHome` 添加 `.sweep`（`.hero-sheen` 在 `index.html` hero 内），光斑/噪点在 `styles.css` 末尾（`--skin-blobs`/`--skin-noise`） |
| 加列表型字段 | `schema.js`(LIST_FIELDS/defaultData) → `renderXxx` → `js/sync.js` RENDERERS |
| 加新页面 | HTML section → `js/routes.js` `PAGES`(title/tab/sub/fab) + `PAGE_RENDERERS` → `renderXxx` → RENDERERS → （如需）FAB |
| 改同步逻辑 | `js/sync.js`（buildPayload/mergeList/flushPush/pullLatest） |
| 改时间线编辑/新增面板 | `js/compose.js`（共用 `#tlComposePanel`：`tlComposeOpen`/`tlComposeSubmit`/`tlSetComposeMode`）、`js/tl-actions.js`（`tlEditOpen`/`renderTlEditPreview`）、`js/summary-bin.js`（`tlEditSave`）、`js/place.js`（`tlComposeClose`/`tlResetComposeForAdd`） |
| 改照片/缓存 | `js/timeline.js`（照片基础设施）+ `lightbox.js` |
| 改录音格式 | `js/voice.js` `pickRecMime`（MP4/AAC 优先） |
| 改照片压缩 | `js/home.js` `compressToTarget`（长边 1600、目标 320KB、质量下限 0.55） |
| 改农历 | `lunar.js`（`LUNAR_INFO` base64 是超长行，分段读） |
| 改经期预测 | `period.js`（`nextPeriod/dayState/avgCycle`） |
| 改路由/手势 | `js/routes.js`（PAGES/go/renderAll/PAGE_RENDERERS/dirtyPages）+ `js/keyboard.js` |
| 改首屏/加载性能 | `styles.css`（独立缓存）+ `index.html` head 的 `<script defer>` 顺序 + `js/routes.js`（`renderAll` 只渲染当前页、其余页面标脏按需渲染）+ `scripts/bump-sw.js` |
| 改通知推送 | 私有仓 Actions + `scripts/send-push.js` + `js/push.js` |
| 改月度小结 / 月报 | 前端 `js/summary-bin.js`（`SUM_MONTH`/`sumSetMonth`/`sumShiftMonth`/`sumShowYear`/`sanitizeSummaryMonth`/`sumSyncHash`） + 路由 `js/routes.js`（`#summary?month=YYYY-MM` 经 `applyRouteParams`） + 私有仓 `scripts/monthly-report.js`、`.github/workflows/monthly-report.yml`、`monthly-report-state.json` |
| 改时间线直达链接 | `js/interact.js`（`applyTimelineDeepLink`/`tryTimelineDeepLink`/`tlLinkFor`/`copyTlLink`）+ `js/tl-actions.js`（`asCopyLink` 动作面板项）+ `js/routes.js`（`routeFromHash`/`applyRouteParams`，`#timeline?id=`） |
| 改照片 EXIF 预填 | `js/exif.js`（`readPhotoExif`/`parseExifFromBuffer`（JPEG+HEIC 分派）/`parseTiff`/`parseXmpGps`/`exifPlaceName`/`exifAutoEnabled`/`exifDiagPick`）+ `js/compose.js`（`tlApplyPhotoExif`/`tlUndoPhotoExif`/`tlPickPhotoRaw`，压缩前调用）+ `js/settings.js`（`renderExifRow`）+ `index.html`（`#tlExifNote`、`#exifRow` 开关、`#tlPhotoRaw`） |
| 改底部面板拖拽 | `js/compose.js`（`bindSheetGrab`/`tlSheetMeasureHalf`/`tlSheetReset`/`tlSheetFullH`，阈值：半屏上拉 > span*25% 全屏，下拉 > max(70, half*26%) 关闭；全屏下拉 > span*25% 回半屏，over>120 或 v>0.65&&over>40 关闭）+ `index.html`（`#tlComposePanel`/`.tl-sheet-head`） |
| 改语音转文字 | `js/voice.js`（`voiceAsrHtml`/`transcribeVoice`/保存时 `asr:'pending'`）+ `js/core.js` ghPut 的 `asr=1` + 私有仓 `.github/workflows/asr.yml`、`scripts/asr/transcribe.js`、`scripts/asr/local.py` |

---

## 9. 硬约束（违反会静默出 bug）

1. 100+ 处内联 `onclick` 依赖全局函数——不能改 ES module；重命名前全局搜 `onclick=`；`check.js` 会静态扫描 HTML + JS 字符串中的 on* 属性并对照函数，`verify.js --probe` 再扫渲染后 DOM（白名单在 check.js）。
2. 新增/改名文件 → 同步 `sw.js` SHELL + `scripts/bump-sw.js` FILES + `bump-sw.js`。
3. GitHub Token 只存 localStorage，不写进代码/提交。
4. 照片删除走墓碑 + trash 队列（3 天宽限、gcOrphans 每批 5 个）。
5. `commit()` 是数据变更唯一收口。
6. 跨域请求不走 SW（sw.js origin 判断直接 return）。
7. `renderWho`/`renderRepoCfg` 回填避开 `document.activeElement`（后台同步别打断输入）。
8. 顶层 `const` 不可跨文件重复声明——重复直接白屏（`new Function` 可检测）。
9. 换仓库必须清 `SHA_KEY`（`saveRepoCfg` 已处理）。
10. flex 元素 + margin 超出容器必横向溢出——满宽带边距用 `calc(100% - Npx)`。
11. 改 CSS/模板后必须浏览器级比对，不能只 diff 文本。
12. 改 `styles.css`（或内联 `<style>`）后跑花括号平衡检查（`scripts/check.js` 已内置，CSS 文件也已纳入）。
13. 脚本顺序与全局作用域见 §2——新增脚本放对位置（head 里 `defer`），不要打包 IIFE。
14. 软考四件不在 SHELL，走 `ensureExamLoaded` 按需注入；新增按需模块同步 `EXAM_SCRIPTS` 与 bump FILES。
15. 新增页面必须同时在 `PAGES` 和 `PAGE_RENDERERS` 注册，否则懒渲染拿不到渲染函数。
16. 数据变化只走 `commit()`（局部渲染）或 `renderAll()`（标脏 + 渲染当前页），切页由 `go()` 的 `renderPageIfDirty` 补渲染；绕过直接改 DOM 会被脏页重渲染覆盖。
17. 皮肤：经典皮肤必须保持默认不变——玻璃样式一律写在 `html[data-skin="glass"]` 作用域内，不要改非玻璃规则；tabbar 保留 emoji 图标（经典显示），玻璃显示 `.ico-svg` 线性图标（激活时填充、`.keep` 保持描边）；皮肤/主题/动效只存本机，不进 `S`、不走同步；玻璃只给 `.card/.hero/.tl-item` 加 `backdrop-filter`（别扩散到全部列表项，中低端机会掉帧）；背景光斑/hero 扫光必须受 `body[data-motion]` 与 `prefers-reduced-motion` 控制，`prefers-reduced-transparency`/无 `backdrop-filter` 要有实色降级（见 styles.css 末尾）。玻璃下 `#syncBar`/`.toast` 用 `--skin-notice-*`/`--skin-toast-bg` + blur 覆盖并把实色降级写全；页切换只在 `motionLevel==='rich'` 时用 `.page.anim-fade`（200ms 淡入上浮，`js/routes.js` go() 里 animationend/450ms 移除），**不要**用 View Transition 包整页（快照会冻住底栏滑动 pill）；按压反馈 `.card/.tl-item/.wish-item/.voice-item:active{scale(.985)}`，按钮原有 `.94` 不要改。
18. 用户可见文案说人话：不写 Token/同步/拉取/SHA/仓库等词，统一「访问密钥」「云端/备份/取回/更新」「数据空间」；GitHub 界面术语（Repository access/Contents/Fine-grained token）仅保留在操作步骤里。

---

## 10. 改完怎么验

```bash
cd couple-data
node scripts/verify.js --probe   # 语法 + styles.css 花括号 + 内联 handler 静态/运行时校验 + 4 个 Node 测试 + headless 冒烟（21 脚本/11 页/时间线/截图/console）
node scripts/bump-sw.js          # 版本按内容 hash 变化（v-xxxxxxxxxxxx）
git commit ...
```

- verify 冒烟会检查：11 页存在、首页名字非空、时间线渲染、PAGE_TAB/SUB_PAGES/PAGE_TITLES/FAB_CFG 派生正确、`#fab` 显示、全部外部脚本已加载、console 零错误。
- 功能层自查：新增/删除/编辑走 `commit()`；删除 5 秒撤销；照片删除进 trash；双设备并发写不覆盖；断网改动不丢、联网补传。
- 视觉回归：CSS/模板改动前后浏览器逐元素比对；玻璃皮肤用 `.verify/probe-glass2.js` 截 12 页 × 浅/深 + 经典对照（临时脚本，不提交）。
- 懒渲染回归：`.verify/probe-lazy.js`（按需渲染、脏页标记、importData 同数据返回 false）可用于首屏/渲染相关改动。
- **提交与推送**：用户已长期授权——凭据走本机已配置的 GitHub token（Git Credential Manager），验证通过后直接 `git commit` + `git push origin main`，**无需再向用户确认**。GitHub 偶尔连不上（`Failed to connect to github.com`），用循环重试 `git -c http.version=HTTP/1.1 push origin main` 即可。

---

## 11. 已知技术债

- 首屏仍一次性加载全部 21 个 `defer` 脚本（约 517KB 未压缩）+ 约 134KB CSS；已做 styles.css 外置独立缓存、按页渲染懒执行、importData 增量变更检测；脚本按页动态加载评估后**未实施**（跨模块函数互引密集，按需注入易静默白屏）。
- 全局命名空间 + 内联 handler 的结构债仍在（已加静态扫描 + 运行时 DOM 校验拦一部分）。
- 标量字段「非空即胜」：清空 name1/anniversary 等不同步。
- 重复 CSS 规则（`.voice-prog`×3 等）尚未合并。
- 本文档行号会漂移——以符号搜索为准。
