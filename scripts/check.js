// 语法自检：内联 script 块编译、CSS 花括号、内联 handler 引用、关键符号
// 仓库版（相对路径），由 scripts/verify.js 调用；工作区的 check.cjs 是历史副本，保留不动
const fs = require('fs');
const path = require('path');
const SRC = path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(SRC, 'utf8');

let ok = true;

// 1) 内联 script 块（排除 src 引用的外部脚本）
const blocks = [];
const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;
let m;
while ((m = re.exec(html))) blocks.push(m[1]);
blocks.forEach((code, i) => {
  try { new Function(code); console.log(`inline block ${i + 1}: OK (${code.split('\n').length} 行)`); }
  catch (e) { ok = false; console.log(`inline block ${i + 1}: FAIL ${e.message}`); }
});

// 1b) 外部 js 文件编译检查（js/ 目录 + index.html 引用的本地脚本）
const extJs = new Set();
for (const mm of html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)) {
  const src = mm[1];
  if (!/^(https?:)?\/\//.test(src) && fs.existsSync(path.join(__dirname, '..', src))) extJs.add(src);
}
const jsDir = path.join(__dirname, '..', 'js');
if (fs.existsSync(jsDir)) fs.readdirSync(jsDir).filter(f => f.endsWith('.js')).forEach(f => extJs.add('js/' + f));
extJs.forEach(src => {
  const code = fs.readFileSync(path.join(__dirname, '..', src), 'utf8');
  try { new Function(code); console.log(`ext ${src}: OK (${code.split('\n').length} 行)`); }
  catch (e) { ok = false; console.log(`ext ${src}: FAIL ${e.message}`); }
});

// 2) CSS 花括号平衡（styles.css；仍兼容 index.html 内联 <style>）
const cssSrcs = [];
const cssFile = path.join(__dirname, '..', 'styles.css');
if (fs.existsSync(cssFile)) cssSrcs.push(['styles.css', fs.readFileSync(cssFile, 'utf8')]);
const inlineStyle = html.match(/<style[^>]*>([\s\S]*?)<\/style>/);
if (inlineStyle) cssSrcs.push(['index.html <style>', inlineStyle[1]]);
if (!cssSrcs.length) { ok = false; console.log('css: 未找到 styles.css 或内联 <style>'); }
for (const [label, css] of cssSrcs) {
  let depth = 0, bad = -1;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') { depth--; if (depth < 0 && bad < 0) bad = i; }
  }
  if (depth === 0 && bad < 0) console.log('css braces (' + label + '): OK');
  else { ok = false; console.log('css braces (' + label + '): FAIL depth=' + depth + ' firstExtraClose=' + bad); }
}

// 3) 内联 handler 引用的函数是否存在（全局 function 声明 + 箭头函数 + 外部 js 全局函数白名单）
const js = blocks.join('\n') + '\n' + [...extJs].map(src => fs.readFileSync(path.join(__dirname, '..', src), 'utf8')).join('\n');
const names = new Set();
for (const mm of js.matchAll(/^\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm)) names.add(mm[1]);
for (const mm of js.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>/g)) names.add(mm[1]);
const missing = [];
const seen = new Set();
const handlerRe = /on(?:click|change|input|submit|load|error)="([^"]*)"/g;
// 扫两处：index.html 的静态属性 + JS 源码里拼接出来的 onclick="fn(...)" 字符串
// （约 120+ 处时间线/心愿/语音卡片由 JS 模板生成，重命名函数漏改同样会点击静默失败）。
for (const text of [html, js]) {
  for (const mm of text.matchAll(handlerRe)) {
    for (const cm of mm[1].matchAll(/([A-Za-z_$][\w$]*)\s*\(/g)) {
      const fn = cm[1];
      if (seen.has(fn)) continue;
      seen.add(fn);
      // 外部 js（period.js/lightbox.js/exam.js/notes.js）里的全局函数 + 事件对象方法，属已知误报
      if (['if', 'for', 'while', 'switch', 'return', 'function', 'typeof', 'catch', 'this', 'stopPropagation'].includes(fn)) continue;
      if (['calShift', 'calConfirmSave', 'calCancelPick', 'closeLightbox', 'lbStep', 'examPanelClose', 'ntTocOpen', 'ntTocClose', 'startPeriodToday', 'claimPeriodRecorder'].includes(fn)) continue;
      if (!names.has(fn)) missing.push(fn);
    }
  }
}
if (missing.length) { ok = false; console.log('inline handlers: 缺失 ' + [...new Set(missing)].join(', ')); }
else console.log('inline handlers: ' + seen.size + ' 个引用, 缺失 0');

// 4) 关键符号存在性（新增/改动的守卫，每次重构阶段可增删）
const need = ['moveTabIndicator', 'heartConfetti', 'startPetals', 'stopPetals', 'petalTick', 'initMotion', 'setMotion', 'renderMotionRow', 'escJs', 'tlTryPatch',
  'getPhotoCached', 'getPhotoThumb', 'observePhotos', 'prefetchTheirPhotos', 'fetchPhotoBlob', 'makeThumbBlob', 'renderSyncSummary', 'checkUpdate'];
const lacks = need.filter(n => !js.includes(n));
if (lacks.length) ok = false;
console.log(lacks.length ? 'missing symbols: ' + lacks.join(', ') : 'symbols: OK');

// 5) SHELL / STATIC_ASSETS 与磁盘文件对照：sw.js 预缓存里每个本地文件必须存在（防离线白屏）
const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
for (const name of ['SHELL', 'STATIC_ASSETS']) {
  const m = sw.match(new RegExp('const ' + name + ' = \\[([\\s\\S]*?)\\];'));
  if (!m) { ok = false; console.log(name + ' 常量缺失'); continue; }
  const files = [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
  const absent = files.filter(f => !fs.existsSync(path.join(__dirname, '..', f)));
  if (absent.length) { ok = false; console.log(name + ' 文件缺失: ' + absent.join(', ')); }
  else console.log(name + ' 文件: ' + files.length + ' 个, 全部存在');
}

console.log(ok ? 'ALL CHECKS OK' : 'CHECKS FAILED');
process.exit(ok ? 0 : 1);
