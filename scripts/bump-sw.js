#!/usr/bin/env node
/**
 * 自动维护 sw.js 的 VERSION：按「壳文件 + 模块文件」内容的 sha256 重算。
 *
 * 背景：VERSION 手动 bump 是已知坑（sw.js 注释里自己也写了「改 index.html
 * 忘改这里 → 老设备继续跑缓存里的旧页面，表象是数据不见了」）。
 * 本脚本让 VERSION 变成纯派生值：内容变 → hash 变 → 版本变。
 *
 * 用法：
 *   node scripts/bump-sw.js          # 计算 hash 并改写 sw.js（内容变了才写）
 *   node scripts/bump-sw.js --check  # 只校验不写入（CI / 提交前检查用），不一致时退出码 1
 *
 * 纳入 hash 的文件 = 壳（SHELL 预缓存）+ 按需模块（fetch 分支会缓存）。
 * 模块列表与 index.html 里的 EXAM_SCRIPTS 保持一致，新增按需模块时在这里补一行。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const SW_FILE = path.join(ROOT, 'sw.js');

// 进入 hash 的文件清单（相对仓库根）。壳文件改动 → 必须换版本；模块改动 → 缓存需更新
const FILES = [
  'index.html',
  'styles.css',
  'manifest.webmanifest',
  'sw.js', // 自身内容也参与 hash？——不，见下方 excludeSelf 说明
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  // iOS 启动图（预缓存，内容变了必须换版本，否则老设备不重新拉取；sw.js 里已改为常驻
  // STATIC_CACHE，换图时还要把 sw.js 的 STATIC_CACHE 版本号 +1）
  'icons/splash-828x1792.png',
  'icons/splash-1125x2436.png',
  'icons/splash-1170x2532.png',
  'icons/splash-1179x2556.png',
  'icons/splash-1242x2688.png',
  'icons/splash-1284x2778.png',
  'icons/splash-1290x2796.png',
  // 按需模块（与 index.html EXAM_SCRIPTS 一致）
  'exam-data.js',
  'exam-notes.js',
  'notes.js',
  'exam.js',
  // 按页面切分的脚本模块（2026-12 重构，顺序同 index.html）
  'schema.js',
  'js/core.js',
  'js/sync.js',
  'js/home.js',
  'js/timeline.js',
  'js/interact.js',
  'js/compose.js',
  'js/place.js',
  'js/exif.js',
  'js/tl-actions.js',
  'js/summary-bin.js',
  'js/wishes.js',
  'js/voice.js',
  'js/workouts.js',
  'js/settings.js',
  'js/push.js',
  'js/routes.js',
  'js/keyboard.js',
  'lunar.js',
  'lightbox.js',
  'period.js',
];
// sw.js 自身不改：VERSION 写进去会让 hash 依赖自身，形成环。
// SW 逻辑本身的变更靠改一次 VERSION 种子（下方 VERSION_SEED）触发。
const HASH_FILES = FILES.filter(f => f !== 'sw.js');
const VERSION_SEED = 2; // 仅当 sw.js 缓存策略本身变更时 +1

function hashOf() {
  const h = crypto.createHash('sha256');
  h.update('seed:' + VERSION_SEED + '\n');
  for (const f of HASH_FILES) {
    const p = path.join(ROOT, f);
    if (!fs.existsSync(p)) {
      console.warn('[bump-sw] 警告：文件不存在，跳过：' + f);
      continue;
    }
    let buf = fs.readFileSync(p);
    // 版本标记自身不参与 hash（否则改写标记会让 hash 永远在变）：先归一化再算
    if (f === 'index.html' || f === 'js/core.js') {
      buf = Buffer.from(buf.toString('utf8')
        .replace(/window\.APP_BUILD = '[^']*';/g, "window.APP_BUILD = 'BUILD_HASH';")
        .replace(/const APP_BUILD = '[^']*';/g, "const APP_BUILD = 'BUILD_HASH';"), 'utf8');
    }
    h.update(f + ':' + crypto.createHash('sha256').update(buf).digest('hex') + '\n');
  }
  return h.digest('hex').slice(0, 12);
}

function markerRe(f) {
  return f === 'core'
    ? { re: /const APP_BUILD = '[^']*';/, fp: path.join(ROOT, 'js/core.js') }
    : { re: /window\.APP_BUILD = '[^']*';/, fp: path.join(ROOT, 'index.html') };
}

function main() {
  const check = process.argv.includes('--check');
  const sw = fs.readFileSync(SW_FILE, 'utf8');
  const m = sw.match(/const VERSION = '([^']+)';/);
  if (!m) { console.error('[bump-sw] sw.js 里找不到 VERSION 常量'); process.exit(2); }
  const current = m[1];
  const next = 'v-' + hashOf();
  const markers = [markerRe('core'), markerRe('index')].map((x) => {
    const text = fs.readFileSync(x.fp, 'utf8');
    const mm = text.match(x.re);
    if (!mm) { console.error('[bump-sw] ' + x.fp + ' 里找不到 BUILD 标记'); process.exit(2); }
    return { fp: x.fp, text, re: x.re, current: mm[0], next: mm[0].replace(/'[^']*'/, "'" + next + "'") };
  });

  if (current === next && markers.every((x) => x.current === x.next)) {
    console.log('[bump-sw] OK，已是最新：' + next);
    return;
  }
  if (check) {
    if (current !== next) console.error('[bump-sw] VERSION 过期：sw.js 是 ' + current + '，应为 ' + next);
    markers.forEach((x) => { if (x.current !== x.next) console.error('[bump-sw] BUILD 标记过期：' + x.fp + ' 里是 ' + x.current + '，应为 ' + x.next); });
    console.error('          运行 node scripts/bump-sw.js 更新后重新提交。');
    process.exit(1);
  }
  if (current !== next) fs.writeFileSync(SW_FILE, sw.replace(/const VERSION = '[^']+';/, "const VERSION = '" + next + "';"));
  markers.forEach((x) => { if (x.current !== x.next) fs.writeFileSync(x.fp, x.text.replace(x.re, x.next)); });
  console.log('[bump-sw] ' + current + ' → ' + next + '（index.html / js/core.js 的 APP_BUILD 已同步）');
}

main();
