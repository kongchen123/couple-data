/* =========================================================
 * 农历（阴历）工具库
 * 功能：公历 ⇄ 农历互转、农历中文名称、干支纪年、
 *       生日数据规范化、下一次农历生日推算
 * 支持范围：1900-01-31 ~ 2100-12-31
 *
 * 【自包含边界】本块不引用块外任何变量，可整块抽出为独立文件。
 * 若抽出，需同时导出下面这 9 个符号（只有它们被块外引用）：
 *   normalizeBirthday(v)        生日字段规范化（字符串/对象 → {y,m,d,leap}）
 *   solarToLunar(date)          公历 Date → {year,month,day,isLeap}
 *   nextLunarBirthday(bd,from)  下一次农历生日；闰月/三十自动回退
 *   lunarMonthName(m,isLeap)    农历月份中文名（正/二/…/腊）
 *   lunarDayName(d)             农历日期中文名（初一/十五/廿九）
 *   ganzhiYear(y)               干支纪年（甲子…）
 *   birthdayLabel(bd)           生日展示文案（公历/农历两种口径）
 *   bdAutoConverted             标记：生日是否由公历自动转换而来
 *   lunarMonthDays(y,m)         某农历月的天数（大小月判定）
 * 其余符号（LUNAR_INFO / LUNAR_MONTH_CN / GAN_CN / ZHI_CN /
 * lunarLeapMonth / lunarLeapDays / lunarYearDays / lunarToSolar）
 * 仅供本块内部使用，外部无需引用。
 * ========================================================= */

// 1900-2100 年农历数据表：Base64 紧凑编码，每年 3 字节（24 位）：
// 低 4 位   = 闰月月份（0 表示当年无闰月）
// 第 17 位  = 闰月是否 30 天
// 第 4-15 位 = 正月至腊月是否 30 天
// 解码一次成数组，后续按索引取值（与原十六进制数组完全等价）
const LUNAR_INFO = (() => {
  const b64 = 'AEvYAErgAKVwAFTVANJgANlQAWVUAFagAJrQAFXSAErgAKW2AKTQANJQAdJVALVAANagAK2iAJWwAUl3AElwAKSwALS1AGpQAG1AAatUACtgAJVwAFLyAElwAGVmANSgAOpQAG6VAFrQACtgAYbjAJLgAcjXAMlQANSgAdimALVQAFagAaW0ACXQAJLQANKyAKlQALVXAGygALVQAVNVAE2gAKWwAUVzAFKwAKmoAOlQAGqgAK6mAKtQAEtgAKrkAKVwAFJgAPJjANlQAFtXAFagAJbQAE3VAErQAKTQANTUANJQANVYALVAALagAZWmAJWwAEmwAKl0AKSwALJ6AGpQAG1AAK9GAKtgAJVwAEr1AElwAGSwAHSjAOpQAGtYAFXAAKtgAJbVAJLgAMlgANlUANSgANpQAHVSAFagAKu3ACXQAJLQAMq1AKlQALSgALqkAK1QAFXZAEugAKWwAVF2AFKwAKkwAHlUAGqgAK1QAFtSAEtgAKbmAKTgANJgAOplANUwAFqgAHajAJbQAEr7AErQAKTQAdC2ANJQANUgAN1FALWgAFbQAFWyAEmwAKV3AKSwAKpQAbJVAG0gAK2gAUtjAJNwAEn4AElwAGSwAWimAOpQAGsgAabEAKrgAKLgANLjAMlgANVXANSgANpQAF1VAFagAKbQAFXUAFLQAKm4AKlQALSgALamAK1QAFWgAKukAKWwAFKwALJzAGkwAHM3AGqgAK1QAUtVAEtgAKVwAFTkANFgAOloANUgANqgAWqmAFbQAErgAKnUAKLQANFQAPJSANUg';
  const bin = atob(b64);
  const out = new Array(bin.length / 3);
  for (let i = 0; i < out.length; i++) {
    out[i] = (bin.charCodeAt(i * 3) << 16) | (bin.charCodeAt(i * 3 + 1) << 8) | bin.charCodeAt(i * 3 + 2);
  }
  return out;
})();

const LUNAR_MONTH_CN = ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '冬', '腊'];
const GAN_CN = '甲乙丙丁戊己庚辛壬癸';
const ZHI_CN = '子丑寅卯辰巳午未申酉戌亥';

// 某农历年的闰月月份，0 表示无闰月
function lunarLeapMonth(y) {
  return LUNAR_INFO[y - 1900] & 0xf;
}

// 某农历年闰月的天数（无闰月返回 0）
function lunarLeapDays(y) {
  if (!lunarLeapMonth(y)) return 0;
  return (LUNAR_INFO[y - 1900] & 0x10000) ? 30 : 29;
}

// 某农历年第 m 个月（非闰月）的天数
function lunarMonthDays(y, m) {
  return (LUNAR_INFO[y - 1900] & (0x10000 >> m)) ? 30 : 29;
}

// 某农历年的总天数
function lunarYearDays(y) {
  let sum = 348;
  for (let i = 0x8000; i > 0x8; i >>= 1) {
    sum += (LUNAR_INFO[y - 1900] & i) ? 1 : 0;
  }
  return sum + lunarLeapDays(y);
}

// 公历 Date → 农历 { year, month, day, isLeap }
function solarToLunar(date) {
  const sy = date.getFullYear();
  const sm = date.getMonth();
  const sd = date.getDate();
  if (sy < 1900 || sy > 2100) return null;
  let offset = Math.floor((Date.UTC(sy, sm, sd) - Date.UTC(1900, 0, 31)) / 86400000);
  if (offset < 0) return null;
  let i = 0;
  let temp = 0;
  for (i = 1900; i < 2101 && offset > 0; i++) {
    temp = lunarYearDays(i);
    offset -= temp;
  }
  if (offset < 0) {
    offset += temp;
    i--;
  }
  const year = i;
  const leap = lunarLeapMonth(year);
  let isLeap = false;
  for (i = 1; i < 13 && offset > 0; i++) {
    if (leap > 0 && i === leap + 1 && !isLeap) {
      --i;
      isLeap = true;
      temp = lunarLeapDays(year);
    } else {
      temp = lunarMonthDays(year, i);
    }
    if (isLeap && i === leap + 1) isLeap = false;
    offset -= temp;
  }
  if (offset === 0 && leap > 0 && i === leap + 1) {
    if (isLeap) {
      isLeap = false;
    } else {
      isLeap = true;
      --i;
    }
  }
  if (offset < 0) {
    offset += temp;
    --i;
  }
  return { year: year, month: i, day: offset + 1, isLeap: isLeap };
}

// 农历 → 公历 { y, m, d }；参数非法时返回 null
function lunarToSolar(y, m, d, isLeap) {
  if (y < 1900 || y > 2100) return null;
  if (m < 1 || m > 12 || d < 1) return null;
  const leap = lunarLeapMonth(y);
  if (isLeap && leap !== m) return null;
  const dim = isLeap ? lunarLeapDays(y) : lunarMonthDays(y, m);
  if (!dim || d > dim) return null;
  let offset = 0;
  for (let i = 1900; i < y; i++) offset += lunarYearDays(i);
  let leapAdded = false;
  for (let i = 1; i < m; i++) {
    if (!leapAdded && leap > 0 && leap <= i) {
      offset += lunarLeapDays(y);
      leapAdded = true;
    }
    offset += lunarMonthDays(y, i);
  }
  if (isLeap) offset += lunarMonthDays(y, m); // 闰月排在同名月之后
  offset += d - 1;
  const dt = new Date(Date.UTC(1900, 0, 31) + offset * 86400000);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

// 农历月份名，如：正月 / 闰六月 / 腊月
function lunarMonthName(m, isLeap) {
  return (isLeap ? '闰' : '') + (LUNAR_MONTH_CN[m - 1] || '') + '月';
}

// 农历日期名，如：初一 / 十五 / 廿九 / 三十
function lunarDayName(d) {
  if (d < 1 || d > 30) return '';
  if (d === 10) return '初十';
  if (d === 20) return '二十';
  if (d === 30) return '三十';
  const tens = Math.floor(d / 10);
  const pre = tens === 0 ? '初' : (tens === 1 ? '十' : '廿');
  const digits = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  return pre + digits[(d % 10) - 1];
}

// 干支纪年，如：2026 → 丙午
function ganzhiYear(y) {
  return GAN_CN[(y - 4) % 10] + ZHI_CN[(y - 4) % 12];
}

// 生日是否被自动换算过（旧版本存的是公历日期字符串）
let bdAutoConverted = false;

// 生日数据统一为农历对象 { m: 月, d: 日, leap: 是否闰月 }
// 兼容旧数据：'YYYY-MM-DD' 形式的公历生日自动换算成对应农历
function normalizeBirthday(v) {
  if (!v) return null;
  if (typeof v === 'object') {
    const m = Number(v.m);
    const d = Number(v.d);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 30) {
      return { m: m, d: d, leap: !!v.leap };
    }
    return null;
  }
  if (typeof v === 'string') {
    const mt = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (mt) {
      const l = solarToLunar(new Date(Number(mt[1]), Number(mt[2]) - 1, Number(mt[3])));
      if (l) {
        bdAutoConverted = true;
        return { m: l.month, d: l.day, leap: l.isLeap };
      }
    }
  }
  return null;
}

// 生日的中文描述，如：农历八月十五 / 农历闰四月廿九
function birthdayLabel(bd) {
  if (!bd || !bd.m || !bd.d) return '';
  return '农历' + lunarMonthName(bd.m, bd.leap) + lunarDayName(bd.d);
}

// 推算下一次农历生日对应的公历 Date
// 规则：闰月生日在无闰月的年份按同名平月过；三十遇到小月按当月最后一天过
function nextLunarBirthday(bd, fromDate) {
  if (!bd || !bd.m || !bd.d) return null;
  const today = fromDate ? new Date(fromDate.getTime()) : new Date();
  today.setHours(0, 0, 0, 0);
  const lt = solarToLunar(today);
  if (!lt) return null;
  for (let y = lt.year; y <= Math.min(lt.year + 3, 2100); y++) {
    const useLeap = !!bd.leap && lunarLeapMonth(y) === bd.m;
    const dim = useLeap ? lunarLeapDays(y) : lunarMonthDays(y, bd.m);
    if (!dim) continue;
    const day = Math.min(bd.d, dim);
    const s = lunarToSolar(y, bd.m, day, useLeap);
    if (!s) continue;
    const dt = new Date(s.y, s.m - 1, s.d);
    if (dt.getTime() >= today.getTime()) return dt;
  }
  return null;
}
