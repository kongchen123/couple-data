# tests/

所有测试脚本。**除特别注明外，均从仓库根目录运行**（部分脚本读 `vapid-keys.json`、写临时文件用的是仓库根相对路径，虽然已尽量做成 cwd 无关，但从根目录跑最稳）。

| 脚本 | 用途 | 前置条件 |
|---|---|---|
| `test-frontend.js` | 通知逻辑自洽性：VAPID 公钥格式、私钥未泄漏、内联 JS 语法、urlB64ToUint8Array 转换 | 根目录需有 `vapid-keys.json`（不入库） |
| `test-sw-click.js` | sw.js 通知点击逻辑：`toScopeRelative` 归一化、notificationclick 处理顺序（iOS 主屏唤醒） | 无 |
| `test-webpush.js` | Web Push 端到端：RFC 8291 加密、VAPID 签名、假推送服务器分发/过期订阅回收 | `vapid-keys.json` |
| `test-notes.js` | notes.js Markdown 渲染器：语法、表格/标题/列表产出、标签配平 | 无 |
| `test-notify.py` | **[已失效 STALE]** 通知摘要回归 —— 测的 `remind.yml` 已随 2026-11 清库删除 | 修复或删除 |

## 日常怎么跑

```bash
node tests/test-sw-click.js   # 最快，无前置
node tests/test-frontend.js   # 需要 vapid-keys.json
node tests/test-notes.js
```

## 相关脚本（在 scripts/）

- `scripts/bump-sw.js` — 改完任何 js/html 后重算 sw.js 的 VERSION（`--check` 用于提交前校验）
- `scripts/pack-notes.py` — 改 `软考资料/*.md` 后重新打包成 `exam-notes.js`
- `scripts/send-push.js` — GitHub Actions 里发 Web Push（生产运维用，不是测试）
