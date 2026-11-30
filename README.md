# couple-data

与她的共同仓库 ❤

单页 PWA 情侣小站：纪念日 / 照片墙 / 时间线 / 心愿 / 语音留言 / 时间胶囊 / 经期记录 / 软考资料阅读器。
无构建、无框架、无依赖——`index.html` + 几个按区块拆出的 js 文件 + Service Worker。

## 结构

```
index.html      CSS + HTML + 核心 JS（数据层 / GitHub 同步 / 各页面）
lunar.js        农历工具库（阻塞加载）
lightbox.js     灯箱手势
period.js       经期记录 & 预测
exam-*.js       软考模块（进入页面时按需加载）
sw.js           离线缓存 + Web Push
tests/          测试脚本（tests/README.md 有运行说明）
scripts/        bump-sw.js（SW 版本自动化）· pack-notes.py · send-push.js
软考资料/        章节笔记 md 源
```

## 常用命令

```bash
# 改完任何 js/html 后：重算 SW 版本（内容 hash，老设备才能拿到新缓存）
node scripts/bump-sw.js

# 提交前校验版本没漏 bump
node scripts/bump-sw.js --check

# 改软考资料 md 后：重新打包
python scripts/pack-notes.py

# 跑测试（详见 tests/README.md）
node tests/test-sw-click.js
```

## 部署

GitHub Pages 直接服务仓库根；数据（couple-data.json / 照片 / 语音）存私有仓库
`couple-data-private`，通过 GitHub Contents API 读写（Token 在各设备设置页填写，仅存本机）。

> AI/自动化维护请先读 [AGENTS.md](AGENTS.md)。
