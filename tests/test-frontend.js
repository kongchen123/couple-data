#!/usr/bin/env node
/**
 * 前端通知逻辑测试
 *
 * 不做 DOM 渲染，只验证 index.html / sw.js 里的实现是否自洽：
 *   - VAPID 公钥格式与一致性
 *   - 私钥未泄漏
 *   - 关键 API 调用齐全
 *   - urlB64ToUint8Array 的真实转换结果
 *   - 语法正确
 *
 * 用法：node test-frontend.js
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.dirname(__dirname);
// 脚本已外置到 js/：断言按「index.html + 全部本地脚本」统一检索，文件归属不再重要
const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const LOCAL_JS = ['schema.js', 'lunar.js', 'lightbox.js', 'period.js',
  'js/core.js', 'js/sync.js', 'js/home.js', 'js/timeline.js', 'js/interact.js', 'js/place.js',
  'js/tl-actions.js', 'js/summary-bin.js', 'js/wishes.js', 'js/voice.js', 'js/workouts.js',
  'js/settings.js', 'js/push.js', 'js/routes.js', 'js/keyboard.js'];
const jsSources = LOCAL_JS.map(f => {
  try { return { file: f, code: fs.readFileSync(path.join(ROOT, f), 'utf8') }; }
  catch (e) { return { file: f, code: '' }; }
});
const html = indexHtml + '\n' + jsSources.map(x => x.code).join('\n');
const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const sender = fs.readFileSync(path.join(ROOT, 'scripts/send-push.js'), 'utf8');
// vapid-keys.json 不随仓库分发（私钥绝不能进仓库），没有它时跳过「密钥一致性」类断言，
// 其余断言照常跑 —— 否则这个测试在没有密钥的环境（CI / 新克隆）里第一步就 ENOENT。
let keys = null;
try {
  keys = JSON.parse(fs.readFileSync(path.join(ROOT, 'vapid-keys.json'), 'utf8'));
} catch (e) {
  keys = null;
}

let pass = 0, fail = 0, skip = 0;
const failures = [];
function check(name, cond, extra) {
  if (cond) { console.log('  [PASS] ' + name); pass++; }
  else { console.log('  [FAIL] ' + name + (extra ? '  → ' + extra : '')); fail++; failures.push(name); }
}
function skipCheck(name, why) {
  console.log('  [SKIP] ' + name + (why ? '  （' + why + '）' : ''));
  skip++;
}

function syntaxOk(content) {
  const tmp = path.join(ROOT, '__syntax_tmp.js');
  fs.writeFileSync(tmp, content);
  try {
    execFileSync('node', ['--check', tmp], { stdio: 'pipe' });
    return true;
  } catch (e) {
    return false;
  } finally {
    try { fs.unlinkSync(tmp); } catch (_) {}
  }
}

console.log('='.repeat(72));
console.log('前端通知逻辑测试');
console.log('='.repeat(72));
console.log('Node:', process.version);

/* ---------- 1. 语法 ---------- */
console.log('\n--- 1) 语法 ---');
const inlineBlocks = [...indexHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
let allOk = true;
inlineBlocks.forEach((b) => { if (!syntaxOk(b)) allOk = false; });
check(`index.html 内联 script 块（${inlineBlocks.length} 个）语法正确`, allOk);
const missing = jsSources.filter(x => !x.code).map(x => x.file);
const jsOk = jsSources.every(x => x.code && syntaxOk(x.code));
check(`外部脚本全部语法正确（${jsSources.filter(x => x.code).length} 个）`, jsOk);
if (missing.length) check('外部脚本文件齐全', false, '缺失：' + missing.join(', '));
check('sw.js 语法正确', syntaxOk(sw));
check('scripts/send-push.js 语法正确', syntaxOk(sender));

/* ---------- 2. VAPID 公钥 ---------- */
console.log('\n--- 2) VAPID 公钥 ---');
const m = html.match(/const VAPID_PUBLIC_KEY = '([^']+)'/);
check('index.html 中定义了 VAPID_PUBLIC_KEY', !!m);
const pub = m ? m[1] : '';
if (m) {
  if (keys) check('公钥与 vapid-keys.json 一致', pub === keys.publicKey);
  else skipCheck('公钥与 vapid-keys.json 一致', '本地没有 vapid-keys.json');

  const buf = Buffer.from(pub.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  check('公钥解码为 65 字节', buf.length === 65, '实际 ' + buf.length);
  check('公钥首字节为 0x04（未压缩格式）', buf[0] === 0x04);

  // base64url 不应含 + / =
  check('公钥是 base64url 格式（无 + / =）', !/[+/=]/.test(pub));
}

/* ---------- 2b. escJs：内联 handler 的 JS 字符串转义 ---------- */
console.log('\n--- 2b) escJs 内联参数转义 ---');
// 内联 onclick 里的 id 先用 esc() 做 HTML 转义会把 ' 变成 &#39;，HTML 解析器在
// 交给 JS 之前又把实体还原成 ' —— 于是 JS 字符串被提前截断，后面可以接任意代码。
// escJs 按 JS 字符串字面量转义，这里用「把转义结果贴回引号里再求值」来验证语义等值。
const ej = html.match(/const escJs = (\(s\) => [^\n]+);/);
check('index.html 定义了 escJs', !!ej);
if (ej) {
  let escJs = null;
  try {
    escJs = new Function('return (' + ej[1] + ')')();
    check('escJs 可执行', typeof escJs === 'function');
  } catch (e) {
    check('escJs 可执行', false, e.message);
  }
  if (typeof escJs === 'function') {
    const literal = (v) => new Function("return '" + escJs(v) + "'")();
    check('单引号被转义', escJs("a'b") === "a\\'b", JSON.stringify(escJs("a'b")));
    check('双引号不裸露', escJs('a"b').indexOf('"') < 0, JSON.stringify(escJs('a"b')));
    check('反斜杠被转义', escJs('a\\b') === 'a\\\\b', JSON.stringify(escJs('a\\b')));
    const evil = "x' onmouseover='alert(1)' data-x='";
    check('恶意 id 求值后原样还原（handler 不会被截断）', literal(evil) === evil);
    check('每一处单引号都被反斜杠转义（无法跳出字符串）', !/(^|[^\\])'/.test(escJs(evil)), JSON.stringify(escJs(evil)));
    check('反斜杠往返一致', literal('a\\b') === 'a\\b');
    check('尖括号与 & 不以裸字符出现', !/[<&]/.test(escJs('<b>&</b>')));
    check('换行不破坏单行字符串', literal('a\nb') === 'a\nb');
  }
}

/* ---------- 3. 私钥不泄漏 ---------- */
console.log('\n--- 3) 私钥保密 ---');
if (keys) {
  check('私钥未出现在 index.html', !html.includes(keys.privateKey));
  check('私钥未出现在 sw.js', !sw.includes(keys.privateKey));
  check('私钥未出现在 send-push.js', !sender.includes(keys.privateKey));
} else {
  skipCheck('私钥未出现在 index.html / sw.js / send-push.js', '本地没有 vapid-keys.json');
}
// 反向检查：确认真的在检查（公钥应该出现，否则检查无效）——不依赖密钥文件，始终执行
if (pub) check('公钥确实出现在 index.html（证明检查有效）', html.includes(pub));

/* ---------- 4. 前端订阅 API ---------- */
console.log('\n--- 4) 前端订阅 API ---');
check('调用 pushManager.subscribe', html.includes('pushManager.subscribe'));
check('userVisibleOnly: true', html.includes('userVisibleOnly: true'));
check('传 applicationServerKey', html.includes('applicationServerKey'));
check('Notification.requestPermission', html.includes('Notification.requestPermission'));
check('pushManager.getSubscription（避免重复订阅）', html.includes('pushManager.getSubscription'));
check('unsubscribe（退订）', html.includes('.unsubscribe()'));
check('serviceWorker.ready（等 SW 就绪）', html.includes('serviceWorker.ready'));

/* ---------- 5. iOS 特判 ---------- */
console.log('\n--- 5) iOS 特判 ---');
check('检测 navigator.standalone', html.includes('navigator.standalone'));
check("检测 display-mode: 'standalone'", html.includes("(display-mode: standalone)"));
check('非 standalone 时阻止订阅并提示', /isStandalone\(\)[\s\S]{0,200}添加到主屏幕/.test(html));
check('检测权限被拒绝状态', html.includes("perm === 'denied'") || html.includes("'denied'"));

/* ---------- 6. 安卓分支 ---------- */
console.log('\n--- 6) 安卓分支 ---');
check('存在 isAndroid 分支', html.includes('isAndroid()'));
check('安卓也走 Web Push（弹 ntfy 只作为不支持时的替代说明）',
  /isAndroid\(\)[\s\S]{0,900}浏览器通知（Web Push）/.test(html));
check('不支持通知时安卓给 ntfy 替代方案', /isAndroid\(\)[\s\S]{0,1200}ntfy/.test(html));

/* ---------- 7. 订阅存储 ---------- */
console.log('\n--- 7) 订阅存储 ---');
check("订阅路径为 push-subs.json", html.includes("'push-subs.json'"));
check('用 ghGet 读取订阅', html.includes('ghGet(') && html.includes('SUBS_PATH'));
check('用 ghPut 写入订阅', html.includes('ghPut(SUBS_PATH'));
check('按 endpoint 去重', html.includes('endpoint === sub.endpoint'));
check('列表上限控制', /list\.length\s*>\s*10/.test(html));

/* ---------- 8. Service Worker ---------- */
console.log('\n--- 8) Service Worker ---');
check("有 push 事件监听", sw.includes("addEventListener('push'"));
check('push 中调用 showNotification', /addEventListener\('push'[\s\S]{0,1200}showNotification/.test(sw));
check('showNotification 与 push 在同一个同步块（iOS 要求）',
  /addEventListener\('push'[\s\S]{0,600}waitUntil\([\s\S]{0,120}showNotification/.test(sw));
check("有 notificationclick 监听", sw.includes("addEventListener('notificationclick'"));
check('点击时优先聚焦已有窗口', sw.includes('clients.matchAll') && /focus\(\)/.test(sw));
check('无窗口时 openWindow', sw.includes('openWindow'));
// 版本号现在是内容 hash（scripts/bump-sw.js 生成，形如 v-6e9e3b516efe），
// 不再假定纯数字：只要求「v- + 至少 6 位十六进制」，避免每次升级都误报。
const verM = sw.match(/const VERSION = '(v-[0-9a-f]{6,})'/);
check('缓存版本是内容 hash 形式且已声明', !!verM,
  verM ? 'VERSION = ' + verM[1] : 'VERSION 未找到');
check('跨域请求不拦截（避免缓存脏数据）', sw.includes("url.origin !== self.location.origin"));

/* ---------- 9. urlB64ToUint8Array 实际转换 ---------- */
console.log('\n--- 9) urlB64ToUint8Array 行为 ---');
const fnMatch = html.match(/function urlB64ToUint8Array\(base64String\)\s*\{[\s\S]*?\n\}/);
check('找到 urlB64ToUint8Array 实现', !!fnMatch);
if (fnMatch) {
  try {
    const atobPoly = (s) => Buffer.from(s, 'base64').toString('binary');
    // 保留函数名（去掉名字会变成非法的匿名函数声明）
    const fn = new Function('atob', fnMatch[0] + '; return urlB64ToUint8Array;')(atobPoly);

    const pk = keys ? keys.publicKey : pub; // 没有密钥文件时用 index.html 里的公钥自证转换正确性
    const out = fn(pk);
    const expect = Buffer.from(pk.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

    check('转换结果长度为 65', out.length === 65, '实际 ' + out.length);
    check('转换结果与权威解码一致', Buffer.from(out).equals(expect));
    check('转换结果是 Uint8Array', out instanceof Uint8Array);

    // 各种长度余数（测试 padding 逻辑）
    for (const n of [1, 2, 3, 4, 5]) {
      const raw = crypto.randomBytes(n);
      const b64 = raw.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const r = fn(b64);
      if (Buffer.from(r).equals(raw)) {
        check(`padding 正确（输入 ${n} 字节）`, true);
      } else {
        check(`padding 正确（输入 ${n} 字节）`, false, '输出不匹配');
      }
    }

    // 订阅密钥与当前 VAPID 公钥的匹配判断（密钥轮换后旧订阅要能识别出来）
    const sm = html.match(/function subUsesCurrentVapid\(sub\)\s*\{[\s\S]*?\n\}/);
    check('找到 subUsesCurrentVapid 实现', !!sm);
    if (sm) {
      const subUsesCurrentVapid = new Function('urlB64ToUint8Array', 'VAPID_PUBLIC_KEY',
        sm[0] + '; return subUsesCurrentVapid;')(fn, pk);
      const cur = fn(pk);
      const good = { options: { applicationServerKey: cur.buffer.slice(0) } };
      const bad = { options: { applicationServerKey: new Uint8Array(cur).fill(0).buffer } };
      const noKey = { options: {} };
      check('当前 VAPID 公钥的订阅判定为匹配', subUsesCurrentVapid(good) === true);
      check('旧 VAPID 公钥的订阅判定为不匹配', subUsesCurrentVapid(bad) === false);
      check('拿不到 applicationServerKey 时按匹配处理', subUsesCurrentVapid(noKey) === true);
    }
  } catch (e) {
    check('urlB64ToUint8Array 可执行', false, e.message);
  }
}

/* ---------- 11. 本机订阅状态与 VAPID 轮换自愈 ---------- */
console.log('\n--- 11) 本机订阅状态与 VAPID 轮换自愈 ---');
check('通知状态会实际检查本机订阅（不只看权限）',
  /async function detectNotifySub[\s\S]{0,500}getSubscription/.test(html) &&
  /function renderNotifyState[\s\S]{0,300}detectNotifySub/.test(html));
check('权限已授但本机未订阅时仍提供开启按钮',
  html.includes('系统已允许，但本机未订阅') &&
  /showMain\(true, '开启浏览器通知'/.test(html));
check('旧 VAPID 订阅会被识别并退订重订',
  /function subUsesCurrentVapid[\s\S]{0,500}applicationServerKey/.test(html) &&
  /subUsesCurrentVapid\(sub\)[\s\S]{0,200}unsubscribe/.test(html));
check('主动关闭通知会留下本机标记', /setNotifyOffByUser\(true\)/.test(html));
check('自动补订会尊重主动关闭标记', /if \(perm !== 'granted' \|\| notifyOffByUser\(\)\)/.test(html));
check('首页清单按实际订阅判断通知完成', /function setupNotifyDone[\s\S]{0,500}notifySubState/.test(html));

/* ---------- 10. 仓库指向 ---------- */
console.log('\n--- 10) 仓库配置 ---');
const dm = html.match(/const DEFAULT_GH = \{[^}]*repo: '([^']*)'/);
check('DEFAULT_GH 不硬编码仓库', dm && dm[1] === '', dm ? dm[1] : '未找到');
check('数据空间隔离键存在', /const SCOPE_SLUG\b/.test(html) && /const scopedKey\s*=/.test(html) && /const cloudReady\s*=/.test(html));

console.log('\n' + '='.repeat(72));
console.log(`结果：通过 ${pass} / 跳过 ${skip} / 失败 ${fail}`);
if (fail) {
  console.log('\n失败用例：');
  failures.forEach((f) => console.log('  - ' + f));
}
console.log('='.repeat(72));
process.exit(fail === 0 ? 0 : 1);
