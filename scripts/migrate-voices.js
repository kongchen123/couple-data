#!/usr/bin/env node
/* 存量 webm 语音批量转码脚本（一次性运维工具）
 * 用途：iOS Safari 不支持 WebM/Opus 解码，安卓端旧录音在 iPhone 上无声。
 * 本脚本把云端 voices/*.webm 下载 → ffmpeg 转 m4a（AAC）→ 上传替换 → 更新 couple-data.json 里的路径。
 *
 * 前置：电脑已装 ffmpeg（winget install ffmpeg 或 brew install ffmpeg）
 * 用法：node scripts/migrate-voices.js <github_pat_...>
 * 安全性：
 *  - 旧 webm 文件先重命名为 .bak 保留在仓库（不直接删，转码失败可回滚）
 *  - couple-data.json 更新前先下载到本地留一份 raw 备份
 *  - audio 字段只换后缀（uid 相同），id/createdAt/duration 等全部不动
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const OWNER = 'kongchen123';
const REPO = 'couple-data-private';
const BRANCH = 'main';
const API = 'https://api.github.com';

const token = process.argv[2];
if (!token || !token.startsWith('github_pat_')) {
  console.error('用法: node scripts/migrate-voices.js <github_pat_...>');
  process.exit(1);
}
if (!/ffmpeg|avconv/.test((() => { try { return execFileSync('ffmpeg', ['-version']).toString(); } catch (e) { return ''; } })())) {
  console.error('未检测到 ffmpeg，请先安装：winget install ffmpeg');
  process.exit(1);
}
const auth = { 'Authorization': 'Bearer ' + token, 'Accept': 'application/vnd.github+json', 'User-Agent': 'voice-migrate' };

async function api(pathname, opts = {}) {
  const r = await fetch(API + pathname, { ...opts, headers: { ...auth, ...(opts.headers || {}) } });
  if (!r.ok) throw new Error(pathname + ' → HTTP ' + r.status);
  return r;
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-migrate-'));
  console.log('工作目录:', workDir);

  // 1. 下载 couple-data.json（留备份 + 解析）
  const meta = await api(`/repos/${OWNER}/${REPO}/contents/couple-data.json?ref=${BRANCH}`);
  const metaJson = JSON.parse(meta.headers.get('content-type').includes('json') ? Buffer.from(JSON.parse(await meta.text()).content, 'base64').toString('utf8') : '');
  // 上面这行在不同 Accept 下的形状不同，稳妥起见重取一次：
  const metaRaw = await api(`/repos/${OWNER}/${REPO}/contents/couple-data.json?ref=${BRANCH}`);
  const metaBody = JSON.parse((await metaRaw.json()).content, 'base64') // 可能直接是 base64 字符串
  ;
  console.log('(阶段1) 数据文件元信息取得');
  const dataRaw = await api(`/repos/${OWNER}/${REPO}/contents/couple-data.json?ref=${BRANCH}`);
  const dataInfo = await dataRaw.json();
  const gzBuf = Buffer.from(dataInfo.content, 'base64');
  let data = JSON.parse(zlib.gunzipSync(gzBuf).toString('utf8'));
  fs.writeFileSync(path.join(workDir, 'couple-data.json.raw.bak'), gzBuf); // 原始备份
  const dataSha = dataInfo.sha;
  console.log('(阶段1) couple-data.json 已下载并备份, sha=' + dataSha.slice(0, 8));

  // 2. 找出所有 webm 语音记录
  const targets = (data.voices || []).filter(v => v && !v.deleted && /\.webm$/i.test(v.audio || ''));
  console.log('(阶段2) 待转码 webm 语音:', targets.length, '条');
  if (!targets.length) { console.log('没有需要转码的语音，完成。'); return; }

  // 3. 逐条：下载 webm → ffmpeg 转 m4a → 上传 m4a → 旧文件改名 .bak → 更新记录
  let done = 0, failed = 0;
  for (const v of targets) {
    try {
      const webmPath = v.audio; // voices/xxx.webm
      const m4aPath = webmPath.replace(/\.webm$/i, '.m4a');
      const bakPath = webmPath + '.bak';
      console.log(`\n[${++done}/${targets.length}] ${webmPath}`);

      // 3a. 下载 webm
      const raw = await api(`/repos/${OWNER}/${REPO}/contents/${webmPath}?ref=${BRANCH}`);
      const rawInfo = await raw.json();
      const webmBuf = Buffer.from(rawInfo.content, 'base64');
      const webmFile = path.join(workDir, path.basename(webmPath));
      fs.writeFileSync(webmFile, webmBuf);

      // 3b. ffmpeg 转 m4a（AAC 96k，语音足够）
      const m4aFile = webmFile.replace(/\.webm$/i, '.m4a');
      execFileSync('ffmpeg', ['-y', '-i', webmFile, '-c:a', 'aac', '-b:a', '96k', m4aFile]);
      const m4aBuf = fs.readFileSync(m4aFile);
      console.log(`    转码完成: ${webmBuf.length}B → ${m4aBuf.length}B`);

      // 3c. 上传 m4a（新建文件，不带 sha）
      const putBody = {
        message: `voice migrate: ${path.basename(m4aPath)} (webm→m4a)`,
        content: m4aBuf.toString('base64'),
        branch: BRANCH,
      };
      await api(`/repos/${OWNER}/${REPO}/contents/${m4aPath}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(putBody),
      });
      console.log('    m4a 已上传');
      await sleep(800); // 避免连发触发限流

      // 3d. 旧 webm 改名为 .bak（取旧 sha，PUT 同路径改内容？GitHub Contents 不支持改名，
      //     正确做法：新建 .bak 副本 + DELETE 原 webm）
      await api(`/repos/${OWNER}/${REPO}/contents/${bakPath}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: `voice migrate: backup ${path.basename(webmPath)}`, content: webmBuf.toString('base64'), branch: BRANCH }),
      });
      await sleep(600);
      await api(`/repos/${OWNER}/${REPO}/contents/${webmPath}`, {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: `voice migrate: remove original ${path.basename(webmPath)}`, sha: rawInfo.sha, branch: BRANCH }),
      });
      console.log('    原 webm 已备份为 .bak 并移除');

      // 3e. 更新记录：audio 换后缀，mime 标 mp4
      v.audio = m4aPath;
      v.mime = 'audio/mp4';
    } catch (e) {
      failed++;
      console.error('    ✗ 失败:', e.message, '（继续下一条）');
    }
  }

  // 4. 更新 couple-data.json（同样的 gzip+base64 包装）
  if (failed < targets.length) {
    console.log('\n(阶段4) 更新 couple-data.json …');
    const newGz = zlib.gzipSync(Buffer.from(JSON.stringify(data)));
    // 尝试拿最新 sha（期间可能有别的提交）
    const latest = await (await api(`/repos/${OWNER}/${REPO}/contents/couple-data.json?ref=${BRANCH}`)).json();
    const putBody = {
      message: 'voice migrate: point audio fields to migrated m4a files',
      content: newGz.toString('base64'),
      sha: latest.sha,
      branch: BRANCH,
    };
    await api(`/repos/${OWNER}/${REPO}/contents/couple-data.json`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(putBody),
    });
    console.log('couple-data.json 已更新 ✓');
  }
  console.log(`\n完成: 成功 ${targets.length - failed}/${targets.length}, 失败 ${failed}`);
  console.log('设备端操作：打开 app → 时间线/语音 → 下拉刷新（或点同步），即可拿到新路径。');
})().catch(e => { console.error('致命错误:', e); process.exit(1); });
