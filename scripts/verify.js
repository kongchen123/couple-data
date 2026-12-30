// 一键验证：语法自检 + 4 个 Node 测试 + （--probe 时）浏览器冒烟截图
// 用法：
//   node scripts/verify.js            # 静态检查 + 单元测试
//   node scripts/verify.js --probe    # 再加 headless Chrome 冒烟（首屏 11 页 + 时间线渲染 + 截图 + 控制台报错）
// 退出码 0 = 全绿。改完代码先跑这个再提交。
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '.verify');
const wantProbe = process.argv.includes('--probe');
const CHROME = process.env.CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const results = [];
function run(name, args, extra) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, args, {
    cwd: ROOT,
    timeout: 180000,
    encoding: 'utf8',
    ...extra,
  });
  const out = ((r.stdout || '') + (r.stderr || '')).trim();
  const ok = r.status === 0;
  results.push({ name, ok, ms: Date.now() - t0, out: ok ? '' : out.slice(-1800) });
  const last = out.split('\n').filter(Boolean).pop() || '';
  console.log(`${ok ? '✔' : '✘'} ${name} (${Date.now() - t0}ms)${ok ? ' · ' + last : ''}`);
  if (!ok && out) console.log(out.slice(-1800));
  return ok;
}

// ---------- 1) 静态检查 ----------
run('语法自检', ['scripts/check.js']);
run('test-frontend', ['tests/test-frontend.js']);
run('test-sw-click', ['tests/test-sw-click.js']);
run('test-notes', ['tests/test-notes.js']);
run('test-webpush', ['tests/test-webpush.js']);

// ---------- 2) 浏览器冒烟（可选）----------
async function probe() {
  if (!wantProbe) return;
  if (!fs.existsSync(CHROME)) {
    console.log('⚠ 未找到 Chrome，跳过浏览器冒烟：' + CHROME);
    return;
  }
  fs.mkdirSync(OUT, { recursive: true });
  const resultFile = path.join(OUT, 'result.json');
  const shot = path.join(OUT, 'probe.png');
  try { fs.unlinkSync(resultFile); } catch (e) {}
  try { fs.unlinkSync(shot); } catch (e) {}

  // 探针页 = index.html + 种子注入（最早执行）+ 检查脚本（boot 完成后 3.5s）
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const seed = `<script>try{localStorage.clear();
const S={name1:'婷婷',name2:'巩振',anniversary:'2024-06-01',me:1,
timeline:[{id:'v1',author:'巩振',text:'验证探针记录',date:'2026-12-01',createdAt:Date.now(),updatedAt:Date.now()}],
wishes:[],capsules:[],voices:[],customDays:[],periods:[],wall:[],reactions:[],trash:[]};
localStorage.setItem('coupleStationData',JSON.stringify(S));
localStorage.setItem('coupleMotion','off');
localStorage.setItem('coupleSetupDismissed','1');}catch(e){}
window.__errs=[];window.addEventListener('error',function(e){window.__errs.push(String(e.message||e))});
window.addEventListener('unhandledrejection',function(e){window.__errs.push('rej:'+String(e.reason))});
setTimeout(function(){
  const r={ok:true,msgs:[]};
  try{
    const pg=document.querySelectorAll('section.page').length;if(pg<11){r.ok=false;r.msgs.push('pages='+pg)}
    const home=document.querySelector('#page-home');if(!home){r.ok=false;r.msgs.push('no home')}
    else{const names=(home.querySelector('.names')||{}).textContent||'';if(!names.trim()){r.ok=false;r.msgs.push('home names empty')}}
    try{go('timeline')}catch(e){r.ok=false;r.msgs.push('go:'+e.message)}
    const tl=document.querySelector('#tlList');
    if(!tl){r.ok=false;r.msgs.push('no #tlList')}
    else if(!(tl.querySelectorAll('.tl-item,.empty').length)){r.ok=false;r.msgs.push('timeline empty')}
    // 路由注册表派生校验（PAGES 单一来源）
    if(typeof PAGE_TAB!=='object'||PAGE_TAB.workouts!=='more'){r.ok=false;r.msgs.push('PAGE_TAB wrong')}
    if(SUB_PAGES.settings!==1||SUB_PAGES.timeline){r.ok=false;r.msgs.push('SUB_PAGES wrong')}
    if(PAGE_TITLES.capsule!=='时间胶囊'){r.ok=false;r.msgs.push('PAGE_TITLES wrong')}
    if(!FAB_CFG.timeline||FAB_CFG.timeline.ico!=='✍️'){r.ok=false;r.msgs.push('FAB_CFG wrong')}
    const fabEl=document.querySelector('#fab');
    if(!fabEl||!fabEl.classList.contains('show')){r.ok=false;r.msgs.push('fab not shown on timeline')}
  }catch(e){r.ok=false;r.msgs.push('probe:'+e.message)}
  // 运行时内联 handler 校验：DOM（含 JS 模板生成的时间线卡片）里每个 on* 调用的函数都必须是全局函数。
  // 静态 check.js 扫源码，这里兜底模板拼接/动态渲染后的真实 DOM，两类漏改名都能被抓到。
  try{
    const bad=[];
    const skipSet=new Set(['if','for','while','switch','return','function','typeof','catch','this','stopPropagation','calShift','calConfirmSave','calCancelPick','closeLightbox','lbStep','examPanelClose','ntTocOpen','ntTocClose','startPeriodToday','claimPeriodRecorder']);
    const attrs=['onclick','onchange','oninput','onsubmit','onload','onerror'];
    document.querySelectorAll('[onclick],[onchange],[oninput],[onsubmit],[onload],[onerror]').forEach(function(el){
      attrs.forEach(function(an){
        const v=el.getAttribute(an); if(!v) return;
        const re=/([A-Za-z_$][\\w$]*)\\s*\\(/g; let m;
        while((m=re.exec(v))){ const fn=m[1]; if(skipSet.has(fn)) continue;
          let t='undefined'; try{ t=typeof eval(fn); }catch(e){}
          if(t!=='function') bad.push(fn+'@'+an);
        }
      });
    });
    if(bad.length){r.ok=false;r.msgs.push('bad handlers:'+[...new Set(bad)].slice(0,6).join(','));}
  }catch(e){r.ok=false;r.msgs.push('handlerScan:'+e.message)}
  r.errs=(window.__errs||[]).slice(0,6);
  if(r.errs.length){r.ok=false;r.msgs.push('console errors')}
  try{fetch('/__result',{method:'POST',body:JSON.stringify(r)})}catch(e){}
},3500);</script>`;
  const probeHtml = html.replace(/<head>/i, '<head>\n' + seed);

  let posted = null;
  const server = http.createServer((req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0]);
    if (u === '/__result' && req.method === 'POST') {
      let b = '';
      req.on('data', c => (b += c));
      req.on('end', () => {
        posted = b;
        try { fs.writeFileSync(resultFile, b); } catch (e) {}
        res.writeHead(204); res.end();
      });
      return;
    }
    if (u === '/__probe.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(probeHtml);
      return;
    }
    const file = path.join(ROOT, u === '/' ? 'index.html' : u);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end('404'); return;
    }
    const ext = path.extname(file);
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.css': 'text/css', '.svg': 'image/svg+xml' };
    res.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const url = `http://127.0.0.1:${port}/__probe.html`;
  const trap = path.join(OUT, 'chrome-' + Date.now());
  const t0 = Date.now();
  // 注意：必须用异步 spawn —— spawnSync 会阻塞事件循环，本地 HTTP server 收不到请求，chrome 必然超时
  const cr = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--user-data-dir=' + trap, '--window-size=430,900',
    '--virtual-time-budget=8000', '--screenshot=' + shot, url,
  ], { stdio: 'ignore' });
  await new Promise(res => {
    const t = setTimeout(() => { try { cr.kill(); } catch (e) {} }, 75000);
    cr.on('exit', () => { clearTimeout(t); res(); });
    cr.on('error', () => { clearTimeout(t); res(); });
  });
  server.close();
  const okShot = fs.existsSync(shot) && fs.statSync(shot).size > 20000;
  let ok = false, detail = '';
  if (posted) {
    try {
      const r = JSON.parse(posted);
      ok = !!r.ok && okShot;
      detail = r.ok ? ('11 页 OK · 时间线 ' + (okShot ? '已渲染' : '无截图')) : r.msgs.join('; ') + ' errs=' + JSON.stringify(r.errs || []);
    } catch (e) { detail = '结果解析失败 ' + e.message; }
  } else {
    detail = '无结果回传（页面未完成 boot？）chrome=' + (cr.status) ;
  }
  results.push({ name: '浏览器冒烟（--probe）', ok, ms: Date.now() - t0, out: detail });
  console.log(`${ok ? '✔' : '✘'} 浏览器冒烟 (${Date.now() - t0}ms) · ${detail}`);
  if (okShot) console.log('  截图：' + shot);
}

probe().then(() => {
  const bad = results.filter(r => !r.ok);
  console.log('\n' + '='.repeat(64));
  for (const r of results) console.log(`${r.ok ? '✔' : '✘'} ${r.name}`);
  console.log(bad.length ? `\n${bad.length} 项失败` : '\n全部通过 ✅');
  process.exit(bad.length ? 1 : 0);
});
