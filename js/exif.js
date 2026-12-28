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
function readPhotoExif(file) {
  return new Promise((resolve) => {
    try {
      if (!file || !file.size) { resolve(null); return; }
      const slice = file.slice ? file.slice(0, 512 * 1024) : file;
      if (slice.arrayBuffer) {
        slice.arrayBuffer().then(buf => resolve(parseExifFromBuffer(buf))).catch(() => resolve(null));
      } else {
        const fr = new FileReader();
        fr.onload = () => resolve(parseExifFromBuffer(fr.result));
        fr.onerror = () => resolve(null);
        fr.readAsArrayBuffer(slice);
      }
    } catch (e) { resolve(null); }
  });
}
function parseExifFromBuffer(buf) {
  try {
    if (!buf || buf.byteLength < 20) return null;
    const dv = new DataView(buf);
    if (dv.getUint16(0) !== 0xFFD8) return null; // 非 JPEG（HEIC/PNG 等暂不解析）
    let off = 2;
    const len = dv.byteLength;
    while (off + 4 <= len) {
      if (dv.getUint8(off) !== 0xFF) break;
      let marker = dv.getUint8(off + 1);
      if (marker === 0xFF) { off++; continue; } // 填充字节
      if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { off += 2; continue; }
      if (marker === 0xDA) break; // 图像数据开始
      if (off + 4 > len) break;
      const segLen = dv.getUint16(off + 2);
      const dataOff = off + 4;
      if (marker === 0xE1 && dataOff + 6 <= len
        && dv.getUint8(dataOff) === 0x45 && dv.getUint8(dataOff + 1) === 0x78
        && dv.getUint8(dataOff + 2) === 0x69 && dv.getUint8(dataOff + 3) === 0x66
        && dv.getUint8(dataOff + 4) === 0x00 && dv.getUint8(dataOff + 5) === 0x00) {
        return parseTiff(dv, dataOff + 6, len);
      }
      if (segLen < 2) break;
      off += 2 + segLen;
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
  const out = { date: null, lat: null, lon: null };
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
      if (isFinite(la) && isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180) {
        out.lat = la; out.lon = lo;
      }
    }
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
  const prov = clean(j.principalSubdivision) || findAdmin(4);
  const country = clean(j.countryName);
  const parts = [];
  const push = (s) => { if (s && parts.indexOf(s) < 0) parts.push(s); };
  if (city) push(city);
  if (district && district !== city) push(district);
  if (!parts.length) { push(prov || country); push(country); }
  return parts.slice(0, 2).join(' ');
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
