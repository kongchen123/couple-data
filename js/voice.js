/* ================= 语音留言 ================= */
let recording = false, recSeconds = 0, recStartAt = 0, recorder = null, chunks = [], recTimer = null, stream = null;
let playingId = '', voiceLoadingId = '', recMime = '', voicePaused = false;
const resetPlayState = () => { playingId = ''; voiceLoadingId = ''; voicePaused = false; };
const voiceUrlCache = new Map(); // 远端路径 -> Blob URL，避免重复下载
/* ---------- 语音持久缓存：IndexedDB 存 Blob，第二次打开秒播（复用通用 createBlobStore 工厂） ---------- */
const voiceStore = createBlobStore('coupleVoiceCache', '语音');
/* ---------- 快捷回放筛选：最新 / 听过的 / 精选 ----------
   heardAt = 本机最后听完这条的时刻（per-device，不同步——听没听是各设备自己的事）；
   fav = 收藏星标（同步字段，两边共享「这条值得重听」的共识）。 */
let voiceFilter = ''; // '' | 'heard' | 'fav'
function voiceHeard(v) { return !!(v && v.heardAt); }
function voiceFav(v) { return !!(v && v.fav); }
function toggleVoiceFav(id) {
  const v = S.voices.find(x => x.id === id && !x.deleted);
  if (!v) return;
  v.fav = !voiceFav(v);
  if (!v.fav) delete v.fav; // 字段可选：不收藏就不写字段，payload 干净
  touch(v); commit('voices');
  toast(v.fav ? '已加入精选 ⭐' : '已取消精选');
}
function markVoiceHeard(id) {
  const v = S.voices.find(x => x.id === id && !x.deleted);
  if (!v || v.heardAt) return;
  v.heardAt = Date.now();
  // heardAt 是本机字段（不同步），只落本地缓存并重渲染，不走 commit：
  // commit 会 schedulePush → 把 pendingPush 置真，仅「听了一条语音」就误报「有改动待上传」
  persist();
  renderVoices();
}
function blobToUrl(blob) {
  return (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') ? URL.createObjectURL(blob) : null;
}
// 取语音可播放地址：内存 → IndexedDB → 网络（下载后回填两级缓存）
async function getVoiceUrl(v) {
  const hit = voiceUrlCache.get(v.audio);
  if (hit) return hit;
  let blob = await voiceStore.get(v.audio);
  if (!blob) {
    const dataUrl = await ghGetBinary(v.audio, voiceMime(v));
    if (!dataUrl) throw new Error('HTTP 404');
    blob = dataUrlToAudioBlob(dataUrl);
    voiceStore.put(v.audio, blob); // 不阻塞播放，后台写入
  }
  const url = blobToUrl(blob);
  if (!url) throw new Error('无法创建播放地址');
  voiceUrlCache.set(v.audio, url);
  return url;
}
// 空闲时预取最近几条语音，点播放就能瞬间出声
let voicePrefetching = false, prefetchTimer = null;
function scheduleVoicePrefetch(delay) {
  clearTimeout(prefetchTimer);
  prefetchTimer = setTimeout(() => { prefetchVoices(3); }, delay == null ? 800 : delay);
}
async function prefetchVoices(limit) {
  if (voicePrefetching) return;
  if (playingId || voiceLoadingId) return;           // 正在播放/加载时不抢带宽
  const voicePage = $('page-voice');
  if (!voicePage || !voicePage.classList.contains('active')) return; // 只在语音页预取，避免浪费流量
  const list = [...S.voices].filter(v => !v.deleted && v.audio && !voiceUrlCache.has(v.audio)).slice(0, limit || 3);
  if (!list.length) return;
  voicePrefetching = true;
  try {
    for (const v of list) {
      if (document.visibilityState === 'hidden' || playingId || voiceLoadingId) break;
      try { await getVoiceUrl(v); } catch (e) { /* 预取失败不影响手动播放 */ }
    }
  } finally { voicePrefetching = false; }
}
// 选取当前环境支持的录音编码：MP4/AAC 优先——iOS Safari 不支持 WebM/Opus 解码，
// 安卓录的 webm 在苹果上「播放无声音」（静默失败），2026-12 实测踩坑。
// Chromium 114+ 支持 audio/mp4 录制（AAC 编码），双端通吃；不支持时才回退 webm。
function pickRecMime() {
  if (!window.MediaRecorder || typeof MediaRecorder.isTypeSupported !== 'function') return '';
  const list = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
  for (let i = 0; i < list.length; i++) {
    try { if (MediaRecorder.isTypeSupported(list[i])) return list[i]; } catch (e) { /* 忽略探测异常 */ }
  }
  return '';
}
// mime -> 文件后缀
function extOfMime(mime) {
  const m = String(mime || '').toLowerCase();
  if (m.indexOf('mp4') >= 0 || m.indexOf('aac') >= 0) return 'm4a';
  if (m.indexOf('ogg') >= 0) return 'ogg';
  if (m.indexOf('mpeg') >= 0) return 'mp3';
  if (m.indexOf('wav') >= 0) return 'wav';
  return 'webm';
}
function fmtSec(s) { s = Math.max(0, Number(s) || 0); return `${Math.floor(s / 60)}:${pad(Math.floor(s % 60))}`; }
// 显示用时长：不足 1 秒的补到 1 秒，避免短语音显示成 0:00、进度条也不出来
function fmtSecMin1(s) { return fmtSec(Math.max(1, s)); }
// 通过文件头识别真实音频格式，兼容旧版把 m4a 存成 .webm 的记录
function sniffAudioMime(bytes) {
  if (!bytes || bytes.length < 12) return '';
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'audio/webm';
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return 'audio/mp4';
  if (bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) return 'audio/ogg';
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) return 'audio/wav';
  if ((bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
      (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  return '';
}
// dataURL -> Blob：部分 WebView 不支持把 data: 直接当音频源（解码复用 dataUrlToBytes）
function dataUrlToAudioBlob(dataUrl) {
  const r = dataUrlToBytes(dataUrl);
  if (!r) throw new Error('音频数据无效');
  const mime = sniffAudioMime(r.bytes) || r.headMime || 'audio/webm';
  return new Blob([r.bytes], { type: mime });
}
// 语音记录的 mime（旧记录没有 mime 字段时按后缀推断）
function voiceMime(v) {
  if (v && v.mime) return v.mime;
  const ext = String((v && v.audio) || '').split('.').pop().toLowerCase();
  const map = { webm: 'audio/webm', m4a: 'audio/mp4', mp4: 'audio/mp4', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav' };
  return map[ext] || 'audio/webm';
}
// 常驻播放器（在 body 底部，不随列表重渲染销毁，避免 play() 被打断）
function voicePlayer() { return $('voiceAudio'); }
// 是否为 webm 格式语音（iOS Safari 不支持解码 Opus，播放会无声）
function isWebmVoice(v) {
  if (!v) return false;
  const ext = String(v.audio || '').split('.').pop().toLowerCase();
  return ext === 'webm';
}
// 语音时长：以录音时用 performance.now() 实测的 v.duration 为权威值。
// 绝不能优先用 a.duration —— Chrome 对 MediaRecorder 产出的 webm 缺少 Duration 元素，
// 估算值会离谱到荒谬（实测 6 秒录音被报成 52.6 秒 / 3516 秒 / 7429 秒），
// 且非 Blob 场景下 seekable 甚至可能为 [0, 0]。
// 仅当记录值缺失（老数据）时才退回解码值兜底。
function voiceDurOf(v) {
  const stored = Number(v && v.duration) || 0;
  if (stored > 0) return stored;
  const a = voicePlayer();
  if (a && isFinite(a.duration) && a.duration > 0) return a.duration;
  return 0;
}
// 历史注记：曾用「seek 到极大值逼浏览器解完整文件」来修 Infinity。
// 实测证明该技巧只对 Infinity 有效，对 Chrome 估出的错误有限值（6 秒→52.6 秒）无效，
// 且会把播放位置误置，因此已移除。现在时长完全以录音时实测的 v.duration 为准。

// 用 decodeAudioData 解出音频真实长度（秒）。失败时退回传入的实测值。
// 这是唯一不依赖 webm 元数据的可靠手段：解码器必须真实解完全部帧才能给出 duration。
async function decodeBlobDuration(blob, fallback) {
  try {
    const AB = window.AudioContext || window.webkitAudioContext;
    if (!AB) return fallback;
    const buf = await blob.arrayBuffer();
    const ctx = new AB();
    try {
      const ab = await new Promise((res, rej) => {
        // 部分老浏览器只支持回调式，兼容两种签名
        const p = ctx.decodeAudioData(buf.slice(0), res, rej);
        if (p && typeof p.then === 'function') p.then(res, rej);
      });
      const d = Number(ab && ab.duration) || 0;
      return d > 0 ? d : fallback;
    } finally {
      try { ctx.close(); } catch (e) { /* 忽略 */ }
    }
  } catch (e) {
    console.warn('解码音频时长失败，退回实测值', e);
    return fallback;
  }
}
function updateVoiceProgress() {
  const a = voicePlayer(); if (!a) return;
  const v = S.voices.find(x => x.id === playingId);
  const dur = voiceDurOf(v);
  // currentTime 可能因浏览器错误的 duration 估算而跑到真实长度之外（webm 常见），
  // 一律夹在 [0, dur]，否则进度条会超过 100%、剩余时间变负数。
  const raw = a.currentTime || 0;
  const cur = dur > 0 ? Math.max(0, Math.min(raw, dur)) : Math.max(0, raw);
  const fill = $('voiceProgFill'), t = $('voiceTime'), bar = $('voiceProg');
  const pct = dur ? Math.min(100, cur / dur * 100) : 0;
  if (fill) fill.style.width = pct.toFixed(1) + '%';
  if (t) t.textContent = fmtSec(cur) + ' / ' + fmtSecMin1(dur);
  if (bar) bar.setAttribute('aria-valuenow', Math.round(pct));
}
function seekVoice(e) {
  const a = voicePlayer(); if (!a || !playingId) return;
  const v = S.voices.find(x => x.id === playingId);
  const track = e.currentTarget.querySelector('.track') || e.currentTarget;
  const r = track.getBoundingClientRect();
  const pct = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  const dur = voiceDurOf(v);
  // 只用权威时长计算跳转位置。浏览器自己报的 a.duration 不可信（见 voiceDurOf 注释），
  // 拿它算会把短语音跳到真实长度之外，表现为进度条卡死或时间显示错乱。
  if (isFinite(dur) && dur > 0) {
    const target = Math.max(0, Math.min(dur - 0.05, pct * dur));
    try { a.currentTime = target; updateVoiceProgress(); } catch (err) { console.warn('跳转播放位置失败', err); }
  }
}
// 进度条拖动：按下后进入 scrub 模式，移动即跳转（原来只支持点一次）
let voiceScrub = false;
function seekVoiceStart(e) {
  voiceScrub = true;
  seekVoice(e);
  try { e.currentTarget.setPointerCapture && e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
}
function seekVoiceMove(e) {
  if (!voiceScrub) return;
  seekVoice(e);
}
function seekVoiceEnd(e) {
  if (!voiceScrub) return;
  voiceScrub = false;
  try { e.currentTarget.releasePointerCapture && e.currentTarget.releasePointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
}
// 停止播放并同步列表 UI
function stopVoice() {
  const a = voicePlayer();
  resetPlayState();
  if (a) { try { a.pause(); } catch (e) { console.warn('暂停语音失败', e); } }
  renderVoices();
}
// 播放器事件只绑定一次
function bindVoicePlayer() {
  const a = voicePlayer();
  if (!a || a.dataset.bound === '1') return;
  a.dataset.bound = '1';
  a.addEventListener('ended', () => {
    const finishedId = playingId;
    resetPlayState();
    if (finishedId) markVoiceHeard(finishedId); // 播完即标「已听」（heardAt per-device）
    // 自动连播：播完后接着放「更早的一条」，方便一次听完所有留言
    const list = [...S.voices].filter(v => !v.deleted).sort((x, y) => y.createdAt - x.createdAt);
    const idx = list.findIndex(v => v.id === finishedId);
    const next = idx >= 0 ? list[idx + 1] : null;
    if (next && next.audio) { renderVoices(); togglePlay(next.id); }
    else renderVoices();
  });
  a.addEventListener('timeupdate', updateVoiceProgress);
  // 不再靠 seek 到极大值去「逼」出真实时长：该技巧只对 Infinity 有效，
  // 对 Chrome 估出来的错误有限值（如 6 秒→52.6 秒）完全无效，反而会让播放位置乱跳。
  // 时长一律以录音时实测并落库的 v.duration 为准（见 voiceDurOf）。
  a.addEventListener('loadedmetadata', () => { updateVoiceProgress(); });
  a.addEventListener('play', () => { if (playingId) voicePaused = false; });
  a.addEventListener('pause', () => { if (playingId) voicePaused = true; });
  a.addEventListener('error', () => {
    if (!a.getAttribute('src')) return;
    console.error('语音播放出错：', a.error && a.error.code, a.error && a.error.message);
    resetPlayState(); renderVoices();
    toast('这条语音无法播放，可能文件已损坏 ❌');
  });
}
async function toggleRecord() {
  if (recording) { stopRecording(false); return; }
  if (!navigator.mediaDevices || !window.MediaRecorder) { toast('当前环境不支持录音 ❌'); return; }
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: { ideal: 1 }, echoCancellation: true, noiseSuppression: true } }); }
  catch (e) { toast('无法获取麦克风权限 ❌'); return; }
  chunks = []; recMime = pickRecMime();
  // 32kbps 单声道对语音足够，文件更小 → 对方下载更快；指定参数失败时逐级回退
  const create = (o) => { try { recorder = new MediaRecorder(stream, o); return true; } catch (e) { return false; } };
  const ok = recMime
    ? (create({ mimeType: recMime, audioBitsPerSecond: 32000 }) || create({ mimeType: recMime }))
    : (create({ audioBitsPerSecond: 32000 }) || create());
  if (!ok) {
    console.error('创建录音器失败');
    toast('当前环境无法录音 ❌');
    stream.getTracks().forEach(t => t.stop()); stream = null;
    $('recTip').textContent = `点击开始录音，最长 ${MAX_SECONDS} 秒`;
    return;
  }
  recMime = recorder.mimeType || recMime || 'audio/webm';
  recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  recorder.onstop = onRecordStop;
  recorder.start(); recording = true; recSeconds = 0; recStartAt = performance.now();
  buzz(30); // 开始录音：一次稍长一点，确认麦克风已开
  $('recBtn').classList.add('recording'); $('recTip').textContent = `录音中 ${fmtSec(0)} / ${fmtSec(MAX_SECONDS)}`;
  // 用真实经过时间而非整秒自增：setInterval 会漏掉不足 1 秒的零头，
  // 3.9 秒的录音会被记成 3 秒（短语音误差高达 25%，这正是 10 秒内进度条异常的主因之一）
  recTimer = setInterval(() => {
    recSeconds = (performance.now() - recStartAt) / 1000;
    $('recTip').textContent = `录音中 ${fmtSec(recSeconds)} / ${fmtSec(MAX_SECONDS)}`;
    if (recSeconds >= MAX_SECONDS) stopRecording(false);
  }, 200);
}
function stopRecording(silent) {
  if (!recording) return;
  recording = false; clearInterval(recTimer);
  if (!silent) buzz(15); // 停止录音：短震确认（静默丢弃不震）
  $('recBtn').classList.remove('recording'); $('recTip').textContent = `点击开始录音，最长 ${MAX_SECONDS} 秒`;
  if (recorder && recorder.state !== 'inactive') {
    if (silent) recorder.onstop = null; // 静默丢弃本次录音
    recorder.stop();
  }
  if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
}
async function onRecordStop() {
  const mime = recMime || (chunks[0] && chunks[0].type) || 'audio/webm';
  const blob = new Blob(chunks, { type: mime });
  chunks = [];
  if (!blob.size) { toast('没有录到声音，再试一次吧 🎤'); return; }
  const ext = extOfMime(mime);
  // 时长以「解码音频数据」为准：performance.now() 会把 onstop 回调延迟算进去（偏大），
  // 而浏览器对 webm 的 duration 元数据不可信。decodeAudioData 解出的长度实测与真实值
  // 误差在 1 秒内（5 条真实语音全部验证过），是唯一可靠的落库来源。
  const measured = Math.max(0.1, (performance.now() - recStartAt) / 1000);
  const dur = await decodeBlobDuration(blob, measured);
  const reader = new FileReader();
  reader.onerror = () => { console.error('录音读取失败：', reader.error); toast('录音读取失败 ❌'); };
  reader.onload = ev => {
    const dataUrl = ev.target.result;
    // 二次确认：录完先问一句，避免误触直接存进云端。
    // 「试听」直接用常驻播放器播 Blob URL——不走列表播放状态机（playingId 不动，
    // 列表 UI 不闪烁），弹窗保持打开，听完再决定保存或取消（取消即丢弃，可重录）。
    const previewUrl = blobToUrl(blob);
    askConfirm(`保存这段 ${fmtSec(dur)} 的语音吗？`, async () => {
      // 弹窗确认保存：若还在试听，先停掉再上传（避免试听声与上传动画重叠）
      const a0 = voicePlayer();
      if (previewUrl && a0 && !a0.paused && a0.src === previewUrl) { try { a0.pause(); } catch (e) {} }
      const id = uid();
      showUpload('语音上传中…');
      try {
        const path = `voices/${id}.${ext}`;
        await ghPutBinary(path, dataUrl);
        _voiceNewId = id; // 渲染时给这条播入场动画
        addListItem('voices', { id, by: myName(), audio: path, mime: mime, duration: dur, createdAt: Date.now(), asr: 'pending' }); // asr:'pending' → 推送时带 asr=1，私有仓 Actions 自动转文字
        buzz(20); toast('语音已保存 ❤');
      } catch (e) {
        console.error('语音上传失败：', e);
        toast('语音上传失败，请检查网络 ❌');
      } finally { hideUpload(); }
    }, '保存');
    // 试听按钮：确认弹窗支持三键（试听 / 保存 / 取消），听完不满意取消即可重录
    const a = voicePlayer();
    if (previewUrl && a) {
      cfAddPreview('▶ 试听', () => {
        if (!a.paused && a.src === previewUrl) { a.pause(); return; } // 再点一次暂停
        a.src = previewUrl;
        a.onended = () => { try { a.removeAttribute('src'); } catch (e) {} }; // 试听结束清 src，避免常驻播放器残留状态
        a.play().catch(() => { toast('试听播放失败'); });
        // 播完自动停在开头；用户随时可点「保存」或「取消」
      }, () => { // 弹窗关闭（保存或取消）时清理试听
        try { a.pause(); a.removeAttribute('src'); a.onended = null; } catch (e) {}
        try { URL.revokeObjectURL(previewUrl); } catch (e) {}
      });
    }
  };
  reader.readAsDataURL(blob);
}
let _voiceNewId = ''; // 刚录完的语音 id：入场动画播一次即清
/* ---------- 语音转文字（机器转写） ----------
   流程：新语音保存时带 asr:'pending' → 数据推送的 commit message 带 asr=1 →
   私有仓 Actions 转写（转写服务或本地 whisper）→ 回写 text/asr 后同步到两台设备。
   旧语音（没有文字也没有 asr 标记）不自动转，点「转文字」手动排队；失败可重试。
   机器转写只新增字段，不动音频原件；pending 超过 5 分钟视为可能卡住，允许重新提交。 */
const ASR_RETRY_AFTER = 5 * 60 * 1000;
// 转写成功后的展开态：默认折叠，点一下展开；只存在本机内存，刷新后回到折叠
const voiceAsrOpen = new Set();
function toggleVoiceAsr(id) {
  if (voiceAsrOpen.has(id)) voiceAsrOpen.delete(id); else voiceAsrOpen.add(id);
  renderVoices();
}
function voiceAsrPendingFresh(v) {
  return !!(v && v.asr === 'pending' && Date.now() - (Number(v.asrAt) || Number(v.updatedAt) || 0) < ASR_RETRY_AFTER);
}
function voiceAsrHtml(v) {
  const text = String((v && v.text) || '').trim();
  if (text) {
    if (!voiceAsrOpen.has(v.id)) {
      return `<div class="voice-asr"><button class="voice-asr-btn voice-asr-toggle" onclick="toggleVoiceAsr('${escJs(v.id)}')" aria-expanded="false">✍ 语音小记 · 展开</button></div>`;
    }
    return `<div class="voice-asr open"><div class="voice-asr-head"><span class="voice-asr-tag">语音小记</span><button class="voice-asr-btn voice-asr-toggle" onclick="toggleVoiceAsr('${escJs(v.id)}')" aria-expanded="true">收起</button></div><div class="voice-asr-text">${esc(text)}</div></div>`;
  }
  if (v && v.asr === 'pending') {
    if (voiceAsrPendingFresh(v)) return '<div class="voice-asr pending">✍ 正在转文字…</div>';
    return `<div class="voice-asr pending">转文字还没完成 <button class="voice-asr-btn" onclick="transcribeVoice('${escJs(v.id)}')">重试</button></div>`;
  }
  if (v && v.asr === 'failed') {
    const why = v.asrErr ? `：${esc(String(v.asrErr).slice(0, 80))}` : '';
    return `<div class="voice-asr failed">转文字失败${why} <button class="voice-asr-btn" onclick="transcribeVoice('${escJs(v.id)}')">重试</button></div>`;
  }
  return `<div class="voice-asr"><button class="voice-asr-btn" onclick="transcribeVoice('${escJs(v.id)}')">✍ 转文字</button></div>`;
}
function transcribeVoice(id) {
  const v = S.voices.find(x => x && x.id === id && !x.deleted);
  if (!v) return;
  if (voiceAsrPendingFresh(v)) { toast('文字还在路上，稍等一会儿～'); return; }
  v.asr = 'pending';
  delete v.asrErr;
  v.asrAt = Date.now();
  touch(v);
  commit('voices');
  toast('已提交转文字，完成后会出现在这条语音下方 ✍');
}
function renderVoices() {
  const preEnter = voiceEnterNext; voiceEnterNext = false; // 进页入场只消费一次
  const freshVoice = _voiceNewId; _voiceNewId = ''; // 入场动画播一次即清
  const all = [...S.voices].filter(v => !v.deleted).sort((a, b) => b.createdAt - a.createdAt);
  // 快捷回放筛选：heard=听过的，fav=精选的；最新=全部（默认序）
  const list = voiceFilter === 'heard' ? all.filter(voiceHeard)
    : voiceFilter === 'fav' ? all.filter(voiceFav)
    : all;
  // 筛选条：总数变化时才渲染；有「听过/精选」数据才显示对应 chip（宁缺毋滥）
  const heardN = all.filter(voiceHeard).length;
  const favN = all.filter(voiceFav).length;
  const filterBar = $('voiceFilterBar');
  if (filterBar) {
    const chips = [`<button class="chip${voiceFilter === '' ? ' on' : ''}" onclick="pickVoiceFilter('')">🎙 全部 ${all.length}</button>`];
    if (heardN) chips.push(`<button class="chip${voiceFilter === 'heard' ? ' on' : ''}" onclick="pickVoiceFilter('heard')">❤ 听过的 ${heardN}</button>`);
    if (favN) chips.push(`<button class="chip${voiceFilter === 'fav' ? ' on' : ''}" onclick="pickVoiceFilter('fav')">⭐ 精选 ${favN}</button>`);
    filterBar.innerHTML = chips.join('');
    filterBar.style.display = all.length > 3 ? 'flex' : 'none'; // 太少不占位
  }
  if (!list.length) {
    let emptyHtml;
    if (voiceFilter === 'heard') {
      emptyHtml = '<i class="ico">❤</i>还没有听完过一条<br>点播放听完就会出现在这里<br><button class="btn small" onclick="pickVoiceFilter(\'\')">查看全部语音</button>';
    } else if (voiceFilter === 'fav') {
      emptyHtml = '<i class="ico">⭐</i>还没有精选的语音<br>长按或点 ⭐ 收藏值得重听的<br><button class="btn small" onclick="pickVoiceFilter(\'\')">查看全部语音</button>';
    } else {
      emptyHtml = '<i class="ico">🎙</i><div class="empty-title">还没有语音留言</div><div class="empty-sub">录一段今晚的晚安，或者一句想说的话</div><button class="btn small" onclick="toggleRecord()">🎤 录第一句</button>';
    }
    $('voiceList').innerHTML = `<div class="empty">${emptyHtml}</div>`;
    if (preEnter) { $('voiceList').querySelectorAll('.voice-item').forEach(el => el.classList.add('voice-pre')); }
    return;
  }
  // 注意：列表里不再放 audio 元素，播放统一交给常驻播放器 #voiceAudio
  $('voiceList').innerHTML = list.map(v => {
    const isPlaying = playingId === v.id;
    const isPaused = isPlaying && voicePaused;
    const isLoading = voiceLoadingId === v.id;
    const ico = isLoading ? '⏳' : (isPlaying ? (isPaused ? '▶' : '⏸') : '▶');
    // 区分是谁说的：和 TA 的名字比对，自己发的加 .mine，对方加 .theirs，配色+标签一眼可辨
    const isMine = (v.by || '') === myName();
    const whoCls = isMine ? ' mine' : (v.by ? ' theirs' : '');
    // 标签已表明身份，自己那条不必再重复名字（否则读成“我婷”）；对方保留名字才好认
    const whoTag = isMine ? '我' : 'TA';
    const whoName = isMine ? '' : esc(v.by || '');
    const wave = isPlaying && !isPaused
      ? '<div class="wave">' + Array.from({ length: 8 }, (_, i) => `<span class="bar" style="animation-delay:${(i * 0.07).toFixed(2)}s"></span>`).join('') + '</div>'
      : '';
    const a = voicePlayer();
    // 录音时用 performance.now() 实测的时长，是唯一可信的值（不依赖浏览器解码元数据）
    const durSec = Math.max(0, Math.min(MAX_SECONDS, v.duration || 0));
    // 老数据可能没有 duration 字段，此时才用解码值兜底；绝不能反过来优先用 a.duration
    // （Chrome 对 MediaRecorder 的 webm 估时严重失真，实测 6 秒被报成 52.6 秒）
    const decodedDur = (a && isFinite(a.duration) && a.duration > 0) ? a.duration : 0;
    const trueDur = durSec > 0 ? durSec : decodedDur;
    const dur = isPlaying ? (trueDur || 0) : 0;
    // currentTime 可能超出真实长度（浏览器按错误时长推进），夹住以免进度条溢出
    const cur = isPlaying && a ? Math.max(0, Math.min(a.currentTime || 0, trueDur || Infinity)) : 0;
    const pct = dur ? Math.min(100, cur / dur * 100) : 0;
    const prog = isPlaying ? `<div class="voice-prog" id="voiceProg" onpointerdown="seekVoiceStart(event)" onpointermove="seekVoiceMove(event)" onpointerup="seekVoiceEnd(event)" onpointercancel="seekVoiceEnd(event)" onclick="seekVoice(event)" role="slider" aria-label="播放进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}"><div class="track"><i class="fill" id="voiceProgFill" style="width:${pct.toFixed(1)}%"></i></div><span class="voice-time" id="voiceTime">${fmtSec(cur)} / ${fmtSecMin1(dur)}</span></div>` : '';
    // 未播放时用一条静态的时长比例条，让「多长」一眼可见（原来只有文字 0:12）
    // 不足 1 秒的短语音也要显示（原来 Math.floor 会把它们变成 0，整条进度条消失）
    // 静态条与播放态进度条同构：作为条目直接子元素 + order:9，独占第二行延到容器右缘
    // （放在 voice-msg 内部会被它的宽度截断，到不了 ⭐✕ 下方）
    const actRow = (!isPlaying && durSec > 0)
      ? `<div class="voice-static"><i style="width:${Math.min(100, Math.max(4, durSec / MAX_SECONDS * 100)).toFixed(1)}%"></i></div>`
      : '';
    return `<div class="voice-item${v.id === freshVoice ? ' anim-new' : ''}${isPlaying ? ' playing' : ''}${whoCls}${theirFreshIds.includes(v.id) ? ' their-new' : ''}${voiceFav(v) ? ' is-fav' : ''}">
      <button class="play-btn${isLoading ? ' loading' : ''}" onclick="togglePlay('${escJs(v.id)}')" aria-label="${isPaused ? '继续播放' : (isPlaying ? '暂停语音' : '播放语音')}">${ico}</button>
      <div class="voice-msg">
        <div class="who"><span class="who-tag">${whoTag}</span>${whoName}<span class="dur">${fmtSecMin1(durSec)}</span></div>
        <div class="sub">${fmtTs(v.createdAt)}${voiceHeard(v) ? ' · 已听' : ''}</div>
        ${voiceAsrHtml(v)}
      </div>
      ${wave}
      <div class="voice-acts">
        <button class="fav-btn" onclick="toggleVoiceFav('${escJs(v.id)}')" aria-label="${voiceFav(v) ? '取消精选' : '加入精选'}">${voiceFav(v) ? '⭐' : '☆'}</button>
        <button class="x-del" onclick="delVoice('${escJs(v.id)}')" aria-label="删除这条语音">✕</button>
      </div>
      ${actRow}
      ${prog}
    </div>`;
  }).join('');
  if (preEnter) { $('voiceList').querySelectorAll('.voice-item').forEach(el => el.classList.add('voice-pre')); }
  // 停留在语音页时，渲染完顺手预取最近几条
  const vp = $('page-voice');
  if (vp && vp.classList.contains('active')) scheduleVoicePrefetch(1200);
}
function pickVoiceFilter(k) { voiceFilter = (voiceFilter === k) ? '' : k; renderVoices(); }
async function togglePlay(id) {
  const a = voicePlayer();
  if (!a) { toast('播放器未就绪，请稍后再试'); return; }
  if (playingId === id) {
    if (voicePaused) {
      voicePaused = false;
      const p = a.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
      renderVoices();
    } else {
      try { a.pause(); } catch (e) { /* 忽略 */ }
      voicePaused = true;
      renderVoices();
    }
    return;
  }
  if (voiceLoadingId === id) return;                    // 正在下载，忽略连点
  const v = S.voices.find(x => x.id === id && !x.deleted);
  if (!v) { toast('这条语音已不存在'); return; }
  if (!v.audio) { toast('语音文件缺失 ❌'); return; }
  // 切换前先停掉上一条，避免两条同时播放
  if (playingId) {
    playingId = '';
    try { a.pause(); } catch (e) { console.warn('暂停上一条语音失败', e); }
  }
  // 已缓存的直接同步拿地址，保证 play() 仍在用户点击的手势上下文里（iOS 必需）
  let url = voiceUrlCache.get(v.audio) || null;
  if (!url) {
    voiceLoadingId = id;
    renderVoices();
    try {
      url = await getVoiceUrl(v);   // 内存 / IndexedDB / 网络三级取数
    } catch (e) {
      console.error('语音加载失败：', v.audio, e);
      if (voiceLoadingId === id) voiceLoadingId = '';
      renderVoices();
      toast(/404/.test(String(e && e.message)) ? '语音文件还没同步过来 ❌' : '语音加载失败，请检查网络 ❌');
      return;
    }
  }
  // 下载期间用户可能又点了别的语音，此时放弃本次播放，避免抢占播放状态
  if (voiceLoadingId && voiceLoadingId !== id) { renderVoices(); return; }
  voiceLoadingId = '';
  // 下载期间可能被删除或再次点击，做个兜底
  if (!S.voices.some(x => x.id === id && !x.deleted)) { renderVoices(); return; }
  playingId = id; voicePaused = false;
  renderVoices();   // 只刷新列表 UI，播放器节点常驻，不会被移出文档
  try {
    a.src = url;
    try { a.currentTime = 0; } catch (e) { /* 未就绪时忽略 */ }
    const p = a.play();
    if (p && typeof p.catch === 'function') p.catch(err => {
      const name = (err && err.name) || '';
      if (name === 'AbortError') return; // 切换 / 暂停导致的中断，正常现象
      if (name === 'NotAllowedError') { resetPlayState(); renderVoices(); toast('再点一次播放按钮试试 🎧'); return; }
      // WebM/Opus 旧录音在 iOS Safari 上解码器缺失：play() 常不报错但无声（静默失败），
      // 部分版本抛 NotSupportedError。给出明确归因，别让人以为录音坏了。
      if (name === 'NotSupportedError' || isWebmVoice(v)) {
        resetPlayState(); renderVoices();
        toast('这条是旧格式的录音（webm/opus），当前设备不支持播放 🎧');
        return;
      }
      console.warn('语音播放失败：', name, err && err.message);
    });
  } catch (e) {
    console.error('语音播放异常：', e);
    resetPlayState(); renderVoices();
    toast('播放失败，请重试 ❌');
  }
}
function delVoice(id) {
  askConfirm('确定删除这条语音吗？', () => {
    const v = S.voices.find(x => x.id === id);
    if (playingId === id) stopVoice();
    if (v && v.audio) {
      const u = voiceUrlCache.get(v.audio);
      if (u) { try { URL.revokeObjectURL(u); } catch (e) { /* 忽略 */ } voiceUrlCache.delete(v.audio); }
      voiceStore.del(v.audio); // 同时清掉本地持久缓存（撤销后会按需重新下载）
    }
    delListItem('voices', id);
    showUndo('已删除语音', () => {
      const it = S.voices.find(x => x.id === id);
      if (it) { touch(it); it.deleted = false; commit('voices'); }
    }, { doneMsg: '已撤销 ✅' });
  });
}
// 离开页面时收尾：停录音、停播放、释放语音/照片 Blob 缓存
window.addEventListener('beforeunload', () => {
  stopRecording(true);
  const a = voicePlayer();
  if (a) { try { a.pause(); } catch (e) { /* 忽略 */ } }
  voiceUrlCache.forEach(u => { try { URL.revokeObjectURL(u); } catch (e) { /* 忽略 */ } });
  voiceUrlCache.clear();
  photoCache.forEach(u => { try { URL.revokeObjectURL(u); } catch (e) { /* 忽略 */ } });
  photoCache.clear();
});
// 兜底：切换/暂停语音时浏览器可能抛出 AbortError 的 play() Promise，
// 属于正常中断而非真实错误，这里统一吞掉，避免被记录成异常日志
window.addEventListener('unhandledrejection', (e) => {
  const err = e && e.reason;
  if (err && (err.name === 'AbortError' || err.name === 'NotAllowedError')) {
    if (typeof e.preventDefault === 'function') e.preventDefault();
    console.warn('已忽略媒体播放中断：', err.name);
  }
});
