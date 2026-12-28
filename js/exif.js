'use strict';
/* ================= 照片拍摄信息（EXIF）本机读取 =================
   只做两件事：从 JPEG 的 APP1(Exif) 段读拍摄日期与 GPS，
   再按坐标反查一个中文地点名（可选、失败静默）。
   照片在上传前会被重新压缩，EXIF 不会进入云端照片；这里只把
   「日期 / 地点」作为记录文字预填，用户可随时改掉或关闭本功能。 */
const EXIF_PREF_KEY = 'coupleExifAuto'; // '0' = 关闭；缺省 = 开启
function exifAutoEnabled() {
  try { return localStorage.getItem(EXIF_PREF_KEY) !== '0'; } catch (e) { return true; }
}
function setExifAuto(v) {
  try { if (v) localStorage.removeItem(EXIF_PREF_KEY); else localStorage.setItem(EXIF_PREF_KEY, '0'); } catch (e) {}
  if (typeof renderExifRow === 'function') renderExifRow();
  toast(v ? '已开启照片拍摄信息预填' : '已关闭照片拍摄信息预填');
}
/* 按文件切片读取（EXIF 在文件头部，最多读 512KB 足够；避免整张原图进内存） */
function exifReadBlob(blob) {
  return new Promise((resolve, reject) => {
    try {
      if (!blob) { reject(new Error('empty')); return; }
      if (blob.arrayBuffer) { blob.arrayBuffer().then(resolve, reject); return; }
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(fr.error || new Error('read'));
      fr.readAsArrayBuffer(blob);
    } catch (e) { reject(e); }
  });
}
function readPhotoExif(file) {
  return new Promise((resolve) => {
    try {
      if (!file || !file.size) { resolve(null); return; }
      const part = (bytes) => (file.slice ? file.slice(0, Math.min(file.size, bytes)) : file);
      exifReadBlob(part(512 * 1024)).then((buf) => {
        let out = null;
        try { out = parseExifFromBuffer(buf); } catch (e) {}
        if (out) { resolve(out); return; }
        // HEIC/HEIF（iPhone 默认格式）：Exif 项常位于 mdat 后段（实测样本在 ~1.2MB 处），
        // 头部 512KB 不够，再读最多 8MB 重试一次。
        let isFtyp = false;
        try { isFtyp = !!buf && buf.byteLength >= 8 && new DataView(buf).getUint32(4) === 0x66747970; } catch (e) {}
        if (!isFtyp || !file.slice || file.size <= buf.byteLength) { resolve(null); return; }
        exifReadBlob(part(8 * 1024 * 1024)).then((big) => {
          let o2 = null;
          try { o2 = parseExifFromBuffer(big); } catch (e) {}
          resolve(o2);
        }).catch(() => resolve(null));
      }).catch(() => resolve(null));
    } catch (e) { resolve(null); }
  });
}
function parseExifFromBuffer(buf) {
  try {
    if (!buf || buf.byteLength < 20) return null;
    const dv = new DataView(buf);
    if (dv.getUint32(4) === 0x66747970) return parseHeifExif(dv); // HEIC/HEIF（ISO BMFF）
    if (dv.getUint16(0) !== 0xFFD8) return null; // 非 JPEG/HEIC
    let off = 2;
    const len = dv.byteLength;
    let exifOut = null, xmpOut = null;
    while (off + 4 <= len) {
      if (dv.getUint8(off) !== 0xFF) break;
      let marker = dv.getUint8(off + 1);
      if (marker === 0xFF) { off++; continue; } // 填充字节
      if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { off += 2; continue; }
      if (marker === 0xDA) break; // 图像数据开始
      if (off + 4 > len) break;
      const segLen = dv.getUint16(off + 2);
      const dataOff = off + 4;
      const segEnd = Math.min(len, off + 2 + segLen);
      if (marker === 0xE1 && dataOff + 6 <= len
        && dv.getUint8(dataOff) === 0x45 && dv.getUint8(dataOff + 1) === 0x78
        && dv.getUint8(dataOff + 2) === 0x69 && dv.getUint8(dataOff + 3) === 0x66
        && dv.getUint8(dataOff + 4) === 0x00 && dv.getUint8(dataOff + 5) === 0x00) {
        if (!exifOut) exifOut = parseTiff(dv, dataOff + 6, len);
      } else if (marker === 0xE1 && exifXmpHead(dv, dataOff, segEnd)) {
        if (!xmpOut) xmpOut = parseXmpGps(dv, dataOff + 29, segEnd);
      }
      if (segLen < 2) break;
      off += 2 + segLen;
      // EXIF 里已有定位就不用再找 XMP
      if (exifOut && (exifOut.lat != null || xmpOut)) break;
    }
    if (!exifOut && !xmpOut) return null;
    const out = exifOut || { date: null, lat: null, lon: null, gps: 'none' };
    if (out.lat == null && xmpOut) { out.lat = xmpOut.lat; out.lon = xmpOut.lon; if (out.gps === 'none') out.gps = 'xmp'; }
    return out;
  } catch (e) {}
  return null;
}
/* XMP（APP1 `http://ns.adobe.com/xap/1.0/\0`）：部分手机把定位只写进 XMP 而不写 EXIF GPS IFD，
   这里兜底解析 exif:GPSLatitude / exif:GPSLongitude（兼容 `30,16.446N` 与 `30,16,26.76N`，属性/元素均可）。 */
function exifXmpHead(dv, off, end) {
  const s = 'http://ns.adobe.com/xap/1.0/';
  if (off + s.length + 1 > end) return false;
  for (let i = 0; i < s.length; i++) { if (dv.getUint8(off + i) !== s.charCodeAt(i)) return false; }
  return dv.getUint8(off + s.length) === 0;
}
function parseXmpGps(dv, start, end) {
  try {
    const n = Math.min(Math.max(0, end - start), 256 * 1024);
    if (n <= 0) return null;
    const bytes = new Uint8Array(dv.buffer, dv.byteOffset + start, n);
    let s = '';
    if (typeof TextDecoder !== 'undefined') {
      try { s = new TextDecoder('utf-8').decode(bytes); } catch (e) { s = ''; }
    }
    if (!s) { for (let i = 0; i < n; i++) s += String.fromCharCode(bytes[i]); }
    const grab = (tag) => {
      const m1 = new RegExp('(?:exif:|exifEX:)?' + tag + '\\s*=\\s*["\']([^"\']+)["\']', 'i').exec(s);
      if (m1) return m1[1];
      const m2 = new RegExp('<(?:exif:|exifEX:)?' + tag + '>([^<]+)<', 'i').exec(s);
      return m2 ? m2[1] : '';
    };
    const toDeg = (v, refTag) => {
      v = String(v || '').trim();
      if (!v) return null;
      let ref = '';
      const rm = /([NSEW])\s*$/i.exec(v);
      if (rm) { ref = rm[1].toUpperCase(); v = v.slice(0, rm.index); }
      if (!ref) { ref = String(grab(refTag) || '').trim().toUpperCase(); }
      const nums = v.split(',').map((x) => parseFloat(x));
      if (!nums.length || nums.some((x) => !isFinite(x))) return null;
      let deg = (nums[0] || 0) + (nums[1] || 0) / 60 + (nums[2] || 0) / 3600;
      if (ref === 'S' || ref === 'W') deg = -deg;
      return deg;
    };
    const la = toDeg(grab('GPSLatitude'), 'GPSLatitudeRef');
    const lo = toDeg(grab('GPSLongitude'), 'GPSLongitudeRef');
    if (la == null || lo == null || Math.abs(la) > 90 || Math.abs(lo) > 180) return null;
    if (la === 0 && lo === 0) return null;
    return { lat: la, lon: lo };
  } catch (e) { return null; }
}
/* HEIC/HEIF（ISO BMFF）里 Exif 项的解析：iPhone 默认存 HEIC，
   Exif 在 meta → iinf（item_type='Exif'）+ iloc 指向的项数据里；
   项数据通常 = 4 字节偏移 + "Exif\0\0" + TIFF 头，这里按 iloc 取到项数据后
   在数据里找 TIFF 头，复用 parseTiff 读日期/GPS。 */
function exifBoxes(dv, start, end) {
  const out = [];
  let off = start;
  while (off + 8 <= end) {
    let size = dv.getUint32(off);
    const type = String.fromCharCode(dv.getUint8(off + 4), dv.getUint8(off + 5), dv.getUint8(off + 6), dv.getUint8(off + 7));
    let hdr = 8;
    if (size === 1) {
      if (off + 16 > end) break;
      size = dv.getUint32(off + 8) * 4294967296 + dv.getUint32(off + 12);
      hdr = 16;
    } else if (size === 0) {
      size = end - off;
    }
    if (size < hdr || off + size > end) break;
    out.push({ type, start: off + hdr, end: off + size });
    off += size;
  }
  return out;
}
function parseHeifExif(dv) {
  try {
    const len = dv.byteLength;
    const findMeta = (boxes) => {
      for (const b of boxes) {
        if (b.type === 'meta') return b;
        if (b.type === 'moov') { const m = findMeta(exifBoxes(dv, b.start, b.end)); if (m) return m; }
      }
      return null;
    };
    const meta = findMeta(exifBoxes(dv, 0, len));
    if (!meta || meta.start + 4 > meta.end) return null;
    const kids = exifBoxes(dv, meta.start + 4, meta.end);
    let iloc = null, iinf = null, idat = null;
    kids.forEach((b) => {
      if (b.type === 'iloc') iloc = b;
      else if (b.type === 'iinf') iinf = b;
      else if (b.type === 'idat') idat = b;
    });
    if (!iloc || !iinf) return null;
    // iinf：找出 item_type 为 'Exif' 的项 id
    const ids = [];
    {
      const p = iinf.start;
      const ver = dv.getUint8(p);
      let q = p + 4;
      q += ver === 0 ? 2 : 4; // entry_count
      for (const b of exifBoxes(dv, q, iinf.end)) {
        if (b.type !== 'infe') continue;
        const v = dv.getUint8(b.start);
        if (v !== 2 && v !== 3) continue;
        let r = b.start + 4;
        const id = v === 2 ? dv.getUint16(r) : dv.getUint32(r);
        r += (v === 2 ? 2 : 4) + 2; // item_ID + item_protection_index
        if (r + 4 > b.end) continue;
        const tp = String.fromCharCode(dv.getUint8(r), dv.getUint8(r + 1), dv.getUint8(r + 2), dv.getUint8(r + 3));
        if (tp === 'Exif') ids.push(id);
      }
    }
    if (!ids.length) return null;
    // iloc：取 Exif 项的数据区间（construction_method 0=文件偏移，1=idat 内偏移）
    const locs = {};
    {
      const p = iloc.start;
      const ver = dv.getUint8(p);
      const b0 = dv.getUint8(p + 4), b1 = dv.getUint8(p + 5);
      const osz = b0 >> 4, lsz = b0 & 15, bosz = b1 >> 4;
      const isz = (ver === 1 || ver === 2) ? (b1 & 15) : 0;
      let r = p + 6;
      const rn = (n) => {
        let v = 0;
        for (let i = 0; i < n; i++) v = v * 256 + dv.getUint8(r + i);
        r += n;
        return v;
      };
      const count = rn(ver < 2 ? 2 : 4);
      for (let i = 0; i < count; i++) {
        const id = rn(ver < 2 ? 2 : 4);
        let method = 0;
        if (ver === 1 || ver === 2) method = rn(2) & 15;
        rn(2); // data_reference_index
        const base = rn(bosz);
        const extCount = rn(2);
        const exts = [];
        for (let k = 0; k < extCount; k++) {
          if (isz) rn(isz);
          const eo = rn(osz), el = rn(lsz);
          if (el > 0) exts.push({ at: (method === 1 ? (idat ? idat.start : 0) : 0) + base + eo, len: el });
        }
        locs[id] = exts;
      }
    }
    // 取项数据 → 在项数据里找 TIFF 头 → parseTiff
    for (const id of ids) {
      const exts = locs[id];
      if (!exts || !exts.length) continue;
      let total = 0;
      for (const x of exts) total += x.len;
      if (total <= 0 || total > 4 * 1024 * 1024) continue;
      const payload = new Uint8Array(total);
      let w = 0, ok = true;
      for (const x of exts) {
        if (x.at < 0 || x.at + x.len > len) { ok = false; break; }
        payload.set(new Uint8Array(dv.buffer, dv.byteOffset + x.at, x.len), w);
        w += x.len;
      }
      if (!ok) continue;
      const pdv = new DataView(payload.buffer);
      let result = null;
      for (let i = 0; i + 8 <= total; i++) {
        const a = pdv.getUint8(i), b = pdv.getUint8(i + 1);
        if (!((a === 0x49 && b === 0x49 && pdv.getUint8(i + 2) === 0x2A && pdv.getUint8(i + 3) === 0)
          || (a === 0x4D && b === 0x4D && pdv.getUint8(i + 2) === 0 && pdv.getUint8(i + 3) === 0x2A))) continue;
        const r = parseTiff(pdv, i, total);
        if (r && (r.date || r.lat != null || r.gps !== 'none')) { result = r; break; }
        if (!result) result = r;
      }
      if (result) return result;
    }
  } catch (e) {}
  return null;
}
function parseTiff(dv, tiff, len) {
  if (tiff + 8 > len) return null;
  const bo = dv.getUint16(tiff);
  const little = bo === 0x4949;
  if (!little && bo !== 0x4D4D) return null;
  const u16 = (o) => dv.getUint16(o, little);
  const u32 = (o) => dv.getUint32(o, little);
  if (u16(tiff + 2) !== 42) return null;
  const out = { date: null, lat: null, lon: null, gps: 'none' };
  const dateFromStr = (s) => {
    const m = /^(\d{4}):(\d{2}):(\d{2})/.exec(String(s || '').trim());
    return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
  };
  const readAscii = (entOff) => {
    try {
      const cnt = u32(entOff + 4);
      const valOff = cnt <= 4 ? entOff + 8 : tiff + u32(entOff + 8);
      if (cnt <= 0 || cnt > 64 || valOff + cnt > len) return '';
      let s = '';
      for (let i = 0; i < cnt; i++) { const c = dv.getUint8(valOff + i); if (!c) break; s += String.fromCharCode(c); }
      return s;
    } catch (e) { return ''; }
  };
  const readRationals = (entOff, count) => {
    try {
      const cnt = u32(entOff + 4);
      if (cnt < count) return null;
      const valOff = tiff + u32(entOff + 8);
      const arr = [];
      for (let i = 0; i < count; i++) {
        if (valOff + i * 8 + 8 > len) return null;
        const num = u32(valOff + i * 8), den = u32(valOff + i * 8 + 4);
        arr.push(den ? num / den : 0);
      }
      return arr;
    } catch (e) { return null; }
  };
  const readIfd = (ifdOff, cb) => {
    try {
      if (ifdOff <= 0 || ifdOff + 2 > len) return;
      const n = u16(ifdOff);
      if (n > 500) return;
      for (let i = 0; i < n; i++) {
        const e = ifdOff + 2 + i * 12;
        if (e + 12 > len) break;
        cb(u16(e), e);
      }
    } catch (err) {}
  };
  const ifd0 = tiff + u32(tiff + 4); // IFD0 的偏移相对 TIFF 头，要加回 tiff 基址
  let exifPtr = 0, gpsPtr = 0, dateStd = null;
  readIfd(ifd0, (tag, e) => {
    if (tag === 0x0132) dateStd = dateStd || dateFromStr(readAscii(e));
    else if (tag === 0x8769) exifPtr = tiff + u32(e + 8);
    else if (tag === 0x8825) gpsPtr = tiff + u32(e + 8);
  });
  out.date = dateStd;
  if (exifPtr) {
    readIfd(exifPtr, (tag, e) => {
      if (tag === 0x9003 || tag === 0x9004) {
        const d = dateFromStr(readAscii(e));
        if (d && (tag === 0x9003 || !out.date)) out.date = d;
      }
    });
  }
  if (gpsPtr) {
    let latRef = '', lonRef = '', lat = null, lon = null;
    readIfd(gpsPtr, (tag, e) => {
      if (tag === 0x0001) latRef = readAscii(e) || latRef;
      else if (tag === 0x0002) lat = readRationals(e, 3);
      else if (tag === 0x0003) lonRef = readAscii(e) || lonRef;
      else if (tag === 0x0004) lon = readRationals(e, 3);
    });
    if (lat && lon) {
      let la = lat[0] + lat[1] / 60 + lat[2] / 3600;
      let lo = lon[0] + lon[1] / 60 + lon[2] / 3600;
      if (latRef === 'S') la = -la;
      if (lonRef === 'W') lo = -lo;
      // 有些机型（如小米）在 EXIF 里写 GPS 占位 0,0；视为没有定位，避免被反查成「大西洋」
      if (isFinite(la) && isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180) {
        if (Math.abs(la) > 1e-6 || Math.abs(lo) > 1e-6) { out.lat = la; out.lon = lo; out.gps = 'ok'; }
        else out.gps = 'zero';
      } else out.gps = 'bad';
    } else out.gps = 'bad';
  }
  return out;
}
/* 坐标 → 中文地点名
   主用 BigDataCloud（国内网络可达、免 Key、支持 CORS），OSM Nominatim 兜底；
   两家并发、谁先返回中文地名用谁。都查不到返回空，由调用方决定是否用坐标兜底。 */
let exifGeoCache = {};
function exifFetchJson(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => { finish(reject, new Error('timeout')); try { if (ctrl) ctrl.abort(); } catch (e) {} }, timeoutMs || 5000);
    const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    function finish(fn, v) {
      if (settled) return;
      settled = true;
      try { clearTimeout(timer); } catch (e) {}
      fn(v);
    }
    try {
      fetch(url, { signal: ctrl ? ctrl.signal : undefined, headers: { Accept: 'application/json' } })
        .then((res) => {
          if (!res || !res.ok) throw new Error('http ' + (res && res.status));
          return res.json();
        })
        .then((j) => finish(resolve, j), (err) => finish(reject, err));
    } catch (e) { finish(reject, e); }
  });
}
function exifNameFromBigData(j) {
  if (!j || typeof j !== 'object') return '';
  const clean = (s) => String(s == null ? '' : s).trim();
  const admin = (j.localityInfo && Array.isArray(j.localityInfo.administrative)) ? j.localityInfo.administrative : [];
  const findAdmin = (lvl) => {
    for (const a of admin) { if (a && a.adminLevel === lvl && clean(a.name)) return clean(a.name); }
    return '';
  };
  const city = clean(j.city) || findAdmin(5);
  const district = clean(j.locality);
  const street = findAdmin(8) || findAdmin(7);
  const prov = clean(j.principalSubdivision) || findAdmin(4);
  const country = clean(j.countryName);
  const parts = [];
  const push = (s) => { if (s && parts.indexOf(s) < 0) parts.push(s); };
  if (city) push(city);
  if (district && district !== city) push(district);
  if (street && street !== district) push(street);
  if (!parts.length) { push(prov || country); push(country); }
  return parts.slice(0, 3).join(' ');
}
async function exifPlaceFromBigData(lat, lon) {
  const url = 'https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=' + encodeURIComponent(lat.toFixed(6))
    + '&longitude=' + encodeURIComponent(lon.toFixed(6)) + '&localityLanguage=zh-Hans';
  const j = await exifFetchJson(url, 5000);
  return exifNameFromBigData(j);
}
async function exifPlaceFromOsm(lat, lon) {
  const url = 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&accept-language=zh-CN&lat='
    + encodeURIComponent(lat.toFixed(6)) + '&lon=' + encodeURIComponent(lon.toFixed(6));
  const j = await exifFetchJson(url, 5000);
  const a = (j && j.address) || {};
  const parts = [];
  [a.state, a.city || a.town || a.village || a.county, a.city_district || a.suburb || a.neighbourhood].forEach((s) => {
    s = String(s || '').trim();
    if (s && parts.indexOf(s) < 0 && parts.join(' ').indexOf(s) < 0) parts.push(s);
  });
  if (parts.length) return parts.slice(0, 2).join(' ');
  if (j && j.display_name) return String(j.display_name).split(',').slice(0, 2).join(' ').trim();
  return '';
}
async function exifPlaceName(lat, lon) {
  const key = lat.toFixed(3) + ',' + lon.toFixed(3);
  if (Object.prototype.hasOwnProperty.call(exifGeoCache, key)) return exifGeoCache[key];
  let name = '';
  const big = exifPlaceFromBigData(lat, lon).then((s) => { if (!s) throw new Error('empty'); return s; });
  const osm = exifPlaceFromOsm(lat, lon).then((s) => { if (!s) throw new Error('empty'); return s; });
  if (typeof Promise.any === 'function') {
    try { name = await Promise.any([big, osm]); } catch (e) { name = ''; }
  } else {
    for (const p of [big, osm]) { try { name = await p; break; } catch (e) {} }
  }
  if (name) exifGeoCache[key] = name; // 只缓存成功结果，失败的可重试
  return name;
}
/* 设置页「诊断」：选一张照片，把本机能读到的元数据列出来，用于排查手机端照片缺少定位 */
function exifDiagPick() {
  try {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    inp.style.position = 'fixed'; inp.style.left = '-9999px';
    inp.onchange = async () => {
      const file = inp.files && inp.files[0];
      if (file) {
        let ex = null;
        try { ex = await readPhotoExif(file); } catch (e) {}
        const gpsTxt = !ex ? '读取失败或文件里没有可读的 EXIF（支持 JPEG/HEIC）'
          : (ex.lat != null && ex.lon != null) ? ('有 GPS ' + ex.lat.toFixed(4) + ',' + ex.lon.toFixed(4))
          : ex.gps === 'zero' ? 'GPS 字段为 0,0（占位，视为无定位；常见于系统照片选择器的转码副本，改用「📁 原图」从文件里选）'
          : ex.gps === 'bad' ? 'GPS 字段不完整/不可用'
          : ex.gps === 'xmp' ? 'XMP 里的 GPS'
          : '文件里没有 GPS 字段';
        alert([
          '照片诊断',
          '文件：' + file.name + '（' + (file.size / 1048576).toFixed(2) + ' MB）',
          '类型：' + (file.type || '未知'),
          '拍摄日期：' + ((ex && ex.date) ? ex.date : '未读到'),
          '定位：' + gpsTxt
        ].join('\n'));
      }
      try { inp.remove(); } catch (e) {}
    };
    document.body.appendChild(inp);
    inp.click();
  } catch (e) {}
}
