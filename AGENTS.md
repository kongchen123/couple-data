# AGENTS.md — 情侣小站 AI 操作手册

> **2026-12-16 重构版。脚本已按页面拆分到 `js/`。行号仍会漂移——优先用「文件 + 符号名」搜索定位，行号只作导航。**
> 改完先跑 `node scripts/verify.js --probe`（语法 + 4 个 Node 测试 + headless 浏览器冒烟），再 `node scripts/bump-sw.js`。

---

## 0. 30 秒速览

| 项目 | 值 |
|---|---|
| 形态 | 单页 PWA，**无构建、无框架、无依赖**；数据本地优先 + 云同步 |
| 主文件 | `index.html`（约 1770 行：CSS + HTML + script 入口列表） |
| 脚本 | 19 个外部 js（约 7400 行，见 §1） |
| 数据 | localStorage + GitHub Contents API（gzip+base64 包装） |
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
| `index.html` | ~1770 | CSS（66-1196）+ HTML（1198-1758：12 个 section）+ script 入口列表（1739-1758） |
| `schema.js` | 91 | **数据契约（最先加载）**：`LIST_FIELDS` / `defaultData` / `migrate` / `validate` |
| `lunar.js` | 213 | 农历工具库（阻塞加载，数据层依赖） |
| `js/core.js` | 758 | 数据层（`S`/`persist`/localStorage/无思镜像）、日期面板、弹层栈、GitHub API、红点 |
| `js/sync.js` | 476 | 同步链路（payload/合并/推送/拉取/boot）、通用 add/del、`commit`、`RENDERERS` |
| `js/home.js` | 691 | 首页渲染、动效档位与进场编排、照片墙、今日情话 |
| `js/timeline.js` | 545 | **照片缓存基础设施**（IndexedDB/下载/缩略图/重试）+ 时间线滚动辅助 |
| `js/interact.js` | 835 | ❤ 赞/评论 + **时间线渲染**（`renderTimeline`/`tlItemHtml`）+ 共用发布/编辑面板（`tlComposeOpen`/`tlComposeSubmit`/`tlSetComposeMode`/`tlAddFiles`） |
| `js/place.js` | 198 | 地点快捷选择（历史/筛选/反查） |
| `lightbox.js` | 127 | 灯箱手势（`lb*`） |
| `js/tl-actions.js` | 316 | 上传进度条 + 时间线动作面板（长按/⋯ 呼出）+ 编辑态入口（`tlEditOpen`/`renderTlEditPreview`/`shareTlEdit`） |
| `js/summary-bin.js` | 361 | 年度小结 + 回收站 + 编辑保存（`tlEditSave`） |
| `js/wishes.js` | 344 | 心愿 + 时间胶囊 |
| `js/voice.js` | 529 | 语音留言（录制/播放/精选/转文字） |
| `js/workouts.js` | 151 | 运动记录（情侣打卡） |
| `period.js` | 386 | 经期记录 & 预测（启动期被渲染依赖，阻塞加载） |
| `js/settings.js` | 200 | 设置页（我们是谁/数据与 Token/状态摘要）+ 自定义纪念日 + 缓存状态 |
| `js/push.js` | 476 | Web Push（VAPID/订阅/自愈） |
| `js/routes.js` | 385 | **PAGES 注册表** + `go()` + `renderAll()` + 软考加载 + 滚动记忆 + 下拉刷新 + 左右滑 + **末尾启动段** |
| `js/keyboard.js` | 72 | 键盘避让（visualViewport → `--kb`） |
| `sw.js` | ~200 | SW：离线壳 + 静默更新（skipWaiting）+ Web Push |
| `manifest.webmanifest` | — | PWA 清单（含 3 条 shortcuts） |
| `scripts/check.js` `scripts/verify.js` `scripts/bump-sw.js` | — | 语法自检 / 一键验证（`--probe` 浏览器冒烟）/ SW 版本 |
| `软考资料/` | 18 篇 | 章节 md 源（`scripts/pack-notes.py` → `exam-notes.js`，勿手改产物） |
| 软考四件 | — | `exam-data.js`/`exam-notes.js`/`notes.js`/`exam.js`：**按需注入**（`ensureExamLoaded`），不在 SHELL |

---

## 2. 加载顺序与全局作用域（改顺序前必读）

- 所有外部脚本按 `index.html` 中声明顺序加载，**共享同一个全局词法环境**（无 IIFE）。顶层 `const/let/function` 跨文件可见，与拆分前内联脚本语义一致。
- 顺序：`schema → lunar → js/core → js/sync → js/home → js/timeline → js/interact → js/place → lightbox → js/tl-actions → js/summary-bin → js/wishes → js/voice → js/workouts → period → js/settings → js/push → js/routes → js/keyboard`。
- **`js/routes.js` 末尾有启动段**（`renderAll()`、`animatePageEnter`、`boot()`）——它必须保持在前面的所有模块之后加载；`js/keyboard.js` 在其后（启动段不依赖键盘逻辑）。
- **严格模式**：`js/core.js`/`sync.js`/`home.js`/`timeline.js`/`interact.js`/`place.js` 顶部有 `'use strict'`（原内联块 1 语义）；其余文件非严格，**不要擅自给它们加**（行为差异：未声明变量赋值会从静默建全局变成抛错）。
- 新增页面模块：新建 `js/xxx.js`（普通函数声明，不包 IIFE）→ 在 `index.html` 的 script 列表按依赖位置插入 → 同步 `sw.js` SHELL + `bump-sw.js` FILES → 跑 verify。
- 新增列表字段：改 `schema.js` 的 `LIST_FIELDS`/`defaultData` → 写 `renderXxx` → 在 `js/sync.js` 的 `RENDERERS` 加 getter。

---

## 3. index.html 地图

| 行号（约） | 区块 |
|---|---|
| 66–1196 | `<style>`：设计变量在首个 `:root`；暗色适配在 `prefers-color-scheme` 块 |
| 1198–1758 | `<body>`：header + syncBar + 12 个 `<section class="page">`（home 1209 / wishes 1261 / capsule 1297 / voice 1311 / period 1324 / workouts 1360 / exam 1393 / summary 1398 / bin 1403 / more 1408 / days 1457 / settings 1471；timeline 页 section 在 home 之后）+ 全部弹层 + tabbar + 音频 |
| 1739–1758 | script 入口列表（19 个） |
| 1748 附近 | `ensureExamLoaded()` 相关：软考模块按需注入，首屏省 ~291 KB |

顶部状态：不常驻同步图标/进度线；只有需要用户处理的事才用 `#syncBar` 横幅（出现时 `body.sync-banner` 收缩 `main` 顶部留白）。一级页无标题栏（`body[data-level="main"]`），二级页显示「‹ 返回 + 标题」。

tabbar 5 按钮：home / timeline / wishes / voice / more。

---

## 4. 各模块关键符号（「文件:行号」仅确定性导航，搜索符号名更稳）

| 模块 | 符号 |
|---|---|
| 数据层（js/core.js） | `S`(:33 初始化)、`persist`(:75)、`KEY/GH_KEY/SHA_KEY`、`ghGet`(:432)、`ghPut`(:658)、`ghPutBinary`(:730)、`ghGetBinary`(:748)、`trackTheirNew`(:542)、`renderTabDots`(:564) |
| 同步（js/sync.js） | `buildPayload`(:3)、`mergeList`(:75)、`importData`(:104)、`schedulePush`(:139)、`flushPush`(:180)、`pullLatest`(:222)、`syncOnEnter`(:261)、`boot`(:288)、`RENDERERS`(:370)、`commit`(:396 箭头函数) |
| 首页（js/home.js） | `applyMotion`(:85)、`initMotion`(:112)、`renderMotionRow`(:96)、`renderHome`(:409)、`renderWall`(:583)、`compressToTarget`、`animatePageEnter`、`staggerIn`、`observeRiseIn`、`syncHomeHero`、`renderSetupChecklist`、`dismissSetupChecklist` |
| 时间线（js/interact.js） | `renderTimeline`(:444)、`tlItemHtml`(:239)、`tlReactsHtml`(:178)、`tlStdNode`(:255)、`toggleLike`(:51)、`addReply`(:113)、`heartConfetti`(:75)；**发布/编辑共用面板**：`tlComposeMode`/`tlEditActive`/`tlSetComposeMode`/`tlComposeSubmit`/`tlComposeOpen`/`tlComposeClose`(place.js)/`tlResetComposeForAdd`/`tlAddFiles`/`renderPendingPhotos` |
| 照片（js/timeline.js） | `createBlobStore`(:6)、`photoStore`(:107)、`PHOTO_CACHE_MAX`(:103)、`PHOTO_CONCURRENCY`(:176)、`downloadPhoto`(:229)、`applyPhotoUrl`(:331)、`PHOTO_RETRY_DELAYS`(:338)、`getPhotoThumb`、`openLightbox`(lightbox.js) |
| 心愿/胶囊（js/wishes.js） | `renderWishes`(:29)、`renderCapsules`(:283) |
| 语音（js/voice.js） | `renderVoices`(:342)、`pickRecMime`、`toggleRecord`、`togglePlay`、`voiceAsrHtml`、`transcribeVoice`、`ASR_RETRY_AFTER` |
| 运动（js/workouts.js） | `renderWorkouts`(:112)、`saveWorkout`、`wkShift` |
| 设置（js/settings.js） | `renderSettings`(:114)、`renderSyncSummary`(:118)、`renderDayList`(:170) |
| 推送（js/push.js） | `VAPID_PUBLIC_KEY`、`enablePush`、`healSubscription`、`renderWho`、`updateBdCur`、`saveWho`、`setupNotifyDone`、`startNotifySetup` |
| 路由（js/routes.js） | `PAGES`(:4 单一注册表：title/tab/sub/fab)、`ensureExamLoaded`(:80)、`go`(:130)、`renderAll`(:312)、启动段(:385 末尾) |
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
`coupleStationData`(S) / `coupleGithubConfig`(token 只存这里) / `coupleRemoteSha` / `coupleStationMeta` / `coupleStationCache` / `coupleNotifySnap` / `coupleTheirSeen` / `couplePlaceHist` / `coupleIpLocCache` / `coupleDaysRollAt` / `couplePeriodRecorder` / `coupleTlDraft` / `coupleExamCfg` / `coupleSetupDismissed` / `coupleSetupChecklistDismissed` / `coupleWkType` / `coupleQuoteCache`。

### 5.5 IndexedDB
`couplePhotoCache` / `coupleVoiceCache`（`createBlobStore`，不可用降级不抛错）。照片缓存：原图 30 张/60MB、缩略图 300 张/30MB，key 带 `#s` 后缀，LRU 用 `touchPhotoUrl`。

---

## 6. 同步链路（js/sync.js）

`commit(...keys)` → `pruneTombstones` → `persist()`（localStorage + 无思镜像）→ 局部重渲染（`RENDERERS[key]`）→ `schedulePush()`（2s 防抖）→ `flushPush()` → `ghPut('couple-data.json')`。

- `ghPut` 撞 409/422 时数据文件**直接抛错**；`flushPush` catch 后 `ghGet` 拉取 → `importData` 合并 → 重建 payload → 带新 sha 重传（**绝不在 ghPut 内部用旧 payload 重传**，会整文件覆盖对方数据）。
- `mergeList`：按 id 的 Map 合并，`updatedAt` 大者胜 + 墓碑加权（6 小时窗口内删除语义优先）。
- 每次改数据必须 `touch(obj)`；`importData` 只有内容真变化才 `persist()+renderAll()`。
- 标量 `name1/name2/anniversary` 是「非空即胜」（清空不同步，已知限制）。
- `syncOnEnter`：60s 节流（`PULL_MIN_INTERVAL_MS`，`PULL_MIN_INTERVAL_MS` 见 js/sync.js），meta.lastPullTry 记录；下拉刷新传 `force`。
- 启动：`boot()`（sync.js:288）——先本地渲染（`renderAll` 在 routes.js 末尾）、后台 `pullLatest`，带 1.2s 超时回落。

---

## 7. 通知与红点（两套独立体系，勿混）

| 体系 | 方向 | 载体 | 基线 |
|---|---|---|---|
| 推送摘要 | 我 → 对方 | commit message 的 `add='…'`，私有仓 Actions 读后推 Bark/ntfy | `coupleNotifySnap`，只有上传成功才推进 |
| 红点/「新」标 | 对方 → 我 | 本地 `coupleTheirSeen`，tab 红点 + 页内「新」角标 | `trackTheirNew` 在合并前后 diff |

判定「是不是对方发的」统一用 `author/by !== myName()`，但两条管线独立——改一个不要动另一个的基线时机。

### 语音转文字（独立管线，私有仓 Actions）
- 触发：`ghPut('couple-data.json')` 的 commit message 里有未删的 `asr==='pending'` 语音时附 ` asr=1`（`js/core.js` ghPut）；私有仓 `asr.yml` 仅当 `asr=1` 且无 `[asr-bot]` 时跑，手动 dispatch 勾 `all` 可全量补历史。
- 转写：`scripts/asr/transcribe.js`（私有仓）——配 `secrets.ASR_API_KEY` 走 OpenAI 兼容 `/audio/transcriptions`（默认 `vars.ASR_BASE_URL`/`vars.ASR_MODEL`，缺省硅基流动 `FunAudioLLM/SenseVoiceSmall`）；无 key 用本地 faster-whisper（`scripts/asr/local.py`，模型 small，带简体提示词）。结果统一经 `opencc-js`（`opencc-js/t2cn`）繁→简（workflow `npm install opencc-js`；缺失时降级为原样不阻断），再用 `GITHUB_TOKEN` 经 Contents API 回写：只改无文字语音的 `text/asr/asrErr/asrAt/updatedAt`，409/422 重取重试；失败条 `asr:'failed'`+`asrErr`，前端显示重试。
- 回写 commit message 带 `quiet=1 [asr-bot]`：不触发通知、不再触发转写；GITHUB_TOKEN 提交本身也不触发其它 workflow。前端 `voiceAsrHtml` 渲染文字/「语音小记」标（默认折叠，点展开）/排队/失败重试；pending 超 5 分钟（`ASR_RETRY_AFTER`）允许重新提交；`transcribeVoice(id)` 走后 `touch+commit('voices')`。

---

## 8. 最短路径

| 任务 | 路径 |
|---|---|
| 改配色/主题 | `index.html` 首个 `:root` |
| 加列表型字段 | `schema.js`(LIST_FIELDS/defaultData) → `renderXxx` → `js/sync.js` RENDERERS |
| 加新页面 | HTML section → `js/routes.js` PAGES(title/tab/sub/fab) → `renderXxx` → RENDERERS → （如需）FAB |
| 改同步逻辑 | `js/sync.js`（buildPayload/mergeList/flushPush/pullLatest） |
| 改时间线编辑/新增面板 | `js/interact.js`（共用 `#tlComposePanel`：`tlComposeOpen`/`tlComposeSubmit`/`tlSetComposeMode`）、`js/tl-actions.js`（`tlEditOpen`/`renderTlEditPreview`）、`js/summary-bin.js`（`tlEditSave`）、`js/place.js`（`tlComposeClose`/`tlResetComposeForAdd`） |
| 改照片/缓存 | `js/timeline.js`（照片基础设施）+ `lightbox.js` |
| 改录音格式 | `js/voice.js` `pickRecMime`（MP4/AAC 优先） |
| 改照片压缩 | `js/home.js` `compressToTarget`（长边 1600、目标 320KB、质量下限 0.55） |
| 改农历 | `lunar.js`（`LUNAR_INFO` base64 是超长行，分段读） |
| 改经期预测 | `period.js`（`nextPeriod/dayState/avgCycle`） |
| 改路由/手势 | `js/routes.js`（PAGES/go/renderAll）+ `js/keyboard.js` |
| 改通知推送 | 私有仓 Actions + `scripts/send-push.js` + `js/push.js` |
| 改语音转文字 | `js/voice.js`（`voiceAsrHtml`/`transcribeVoice`/保存时 `asr:'pending'`）+ `js/core.js` ghPut 的 `asr=1` + 私有仓 `.github/workflows/asr.yml`、`scripts/asr/transcribe.js`、`scripts/asr/local.py` |

---

## 9. 硬约束（违反会静默出 bug）

1. 100+ 处内联 `onclick` 依赖全局函数——不能改 ES module；重命名前全局搜 `onclick=`。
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
12. 动 `<style>` 块后跑花括号平衡检查（`scripts/check.js` 已内置）。
13. 脚本顺序与全局作用域见 §2——新增脚本放对位置，不要打包 IIFE。
14. 软考四件不在 SHELL，走 `ensureExamLoaded` 按需注入；新增按需模块同步 `EXAM_SCRIPTS` 与 bump FILES。

---

## 10. 改完怎么验

```bash
cd couple-data
node scripts/verify.js --probe   # 语法 + test-frontend/test-sw-click/test-notes/test-webpush + headless 冒烟（11 页/时间线/截图/console）
node scripts/bump-sw.js          # 版本按内容 hash 变化（v-xxxxxxxxxxxx）
git commit ...
```

- verify 冒烟会检查：11 页存在、首页名字非空、时间线渲染、PAGE_TAB/SUB_PAGES/PAGE_TITLES/FAB_CFG 派生正确、`#fab` 显示、console 零错误。
- 功能层自查：新增/删除/编辑走 `commit()`；删除 5 秒撤销；照片删除进 trash；双设备并发写不覆盖；断网改动不丢、联网补传。
- 视觉回归：CSS/模板改动前后浏览器逐元素比对。
- **提交与推送**：用户已长期授权——凭据走本机已配置的 GitHub token（Git Credential Manager），验证通过后直接 `git commit` + `git push origin main`，**无需再向用户确认**。GitHub 偶尔连不上（`Failed to connect to github.com`），用循环重试 `git -c http.version=HTTP/1.1 push origin main` 即可。

---

## 11. 已知技术债

- `importData` 双 `stringify` 变更检测跑主线程（数据几千条时会卡）。
- 标量字段「非空即胜」：清空 name1/anniversary 等不同步。
- 重复 CSS 规则（`.voice-prog`×3 等）尚未合并。
- 本文档行号会漂移——以符号搜索为准。
- 首屏按需加载：评估后**暂未实施**（`renderAll` 全量渲染 + 跨模块函数互引密集，按需注入易静默白屏；SW 预缓存后日常无网络开销，收益低）。
