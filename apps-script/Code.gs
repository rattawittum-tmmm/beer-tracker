/**
 * Beer Tracker - Google Apps Script backend (v3: JSON API สำหรับหน้าเว็บบน Cloudflare)
 * - อ่าน/เขียนคอลัมน์ตาม "ชื่อหัวตาราง" (ไม่ผูกกับลำดับคอลัมน์) จึงใช้กับชีตเวอร์ชันเก่าได้ทันที
 * - ตรวจสอบข้อมูลฝั่งเซิร์ฟเวอร์ทุกครั้งก่อนบันทึก
 * - รองรับ เพิ่ม / แก้ไข / ลบ / กู้คืน (เลิกทำ)
 * - v2: ดื่มกลุ่ม (หารเฉลี่ยตามจำนวนคน) และการตั้งเป้าหมาย (สัปดาห์/เดือน)
 */

const SHEET_NAME = 'Beer_Logs';
const TZ = 'Asia/Bangkok';
const HEADERS = [
  'ID', 'Date', 'Time', 'Brand', 'Type', 'Volume_ml', 'Price', 'Note', 'Created_At', 'Updated_At',
  'Group_People', 'Group_Items'
];
const DEFAULT_BRAND = 'Unknown';
const DEFAULT_TYPE = 'อื่นๆ';
const LIMITS = {
  brand: 50, type: 30, note: 200,
  maxVolume: 20000, maxPrice: 100000, maxBatch: 20,
  maxPeople: 30, maxGroupItems: 999
};
const SETTINGS_KEY = 'BEER_TRACKER_SETTINGS';
const DEFAULT_SETTINGS = { weeklyStdGoal: 0, monthlySpendGoal: 0 };

// ชื่อยี่ห้อภาษาไทยเดิม → ภาษาอังกฤษ (แปลงตอนอ่าน/เขียนอัตโนมัติ)
const LEGACY_BRANDS = {
  'สิงห์': 'Singha', 'ลีโอ': 'Leo', 'ช้าง': 'Chang', 'ไฮเนเก้น': 'Heineken', 'อาซาฮี': 'Asahi',
  'เชียร์': 'Cheers', 'ไทเกอร์': 'Tiger', 'โฮการ์เด้น': 'Hoegaarden', 'เฟดเดอร์บรอย': 'Federbräu',
  'อื่นๆ': 'Other', 'ไม่ระบุยี่ห้อ': 'Unknown', 'ไม่ระบุ': 'Unknown'
};

/* ------------------------------------------------------------------ */
/* JSON API (หน้าเว็บอยู่บน Cloudflare เรียกเข้ามาที่นี่)               */
/* ------------------------------------------------------------------ */

const TOKEN_KEY = 'BEER_TRACKER_API_TOKEN';

// คำสั่งที่หน้าเว็บเรียกได้ (นอกเหนือจากนี้จะถูกปฏิเสธ)
const API_ACTIONS = {
  bootstrap: () => ({ logs: getDrinkLogs(), settings: getSettings() }),
  getDrinkLogs: getDrinkLogs,
  addDrinkLogs: addDrinkLogs,
  updateDrinkLog: updateDrinkLog,
  deleteDrinkLog: deleteDrinkLog,
  deleteDrinkLogs: deleteDrinkLogs,
  restoreDrinkLog: restoreDrinkLog,
  getSettings: getSettings,
  saveSettings: saveSettings
};

/** หน้าเว็บส่ง POST: { action, token, args: [...] } → ตอบ { ok, data } หรือ { ok:false, error, code } */
function doPost(e) {
  let out;
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    checkToken_(body.token);
    const fn = API_ACTIONS[body.action];
    if (!fn) throw new Error('ไม่รู้จักคำสั่ง: ' + body.action);
    out = { ok: true, data: fn.apply(null, Array.isArray(body.args) ? body.args : []) };
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err), code: (err && err.code) || '' };
  }
  return json_(out);
}

/** เปิด URL ในเบราว์เซอร์เพื่อเช็กว่า Deploy สำเร็จ */
function doGet() {
  return json_({ ok: true, app: 'beer-tracker', message: 'API พร้อมใช้งาน (หน้าเว็บเรียกผ่าน POST)' });
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function checkToken_(token) {
  const expected = PropertiesService.getScriptProperties().getProperty(TOKEN_KEY);
  if (!expected) throw authError_('ยังไม่ได้ตั้งรหัสเข้าใช้ — รันฟังก์ชัน setupApiToken ใน Apps Script ก่อน');
  if (String(token || '') !== expected) throw authError_('รหัสเข้าใช้ไม่ถูกต้อง');
}

function authError_(message) {
  const err = new Error(message);
  err.code = 'AUTH';
  return err;
}

/**
 * รันครั้งเดียวจากหน้า Editor (เลือกฟังก์ชันนี้แล้วกด Run) เพื่อสร้างรหัสเข้าใช้
 * ดูรหัสได้ที่ Execution log — รันใหม่เมื่อไหร่ รหัสเก่าจะใช้ไม่ได้ทันที
 */
function setupApiToken() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789'; // ตัดตัวที่สับสนง่าย (i, l, o, 0, 1)
  const hex = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  let token = '';
  for (let i = 0; i < 12; i++) token += chars[parseInt(hex.substr(i * 2, 2), 16) % chars.length];
  PropertiesService.getScriptProperties().setProperty(TOKEN_KEY, token);
  console.log('รหัสเข้าใช้ใหม่: ' + token);
  return token;
}

/* ------------------------------------------------------------------ */
/* ฟังก์ชันหลัก (เรียกผ่าน API_ACTIONS ด้านบน)                          */
/* ------------------------------------------------------------------ */

function getDrinkLogs() {
  const ctx = getContext_();
  const lastRow = ctx.sheet.getLastRow();
  if (lastRow < 2) return [];

  const values = ctx.sheet.getRange(2, 1, lastRow - 1, ctx.lastCol).getValues();
  const logs = [];
  for (let i = 0; i < values.length; i++) {
    const rec = rowToRecord_(ctx, values[i]);
    if (rec) logs.push(rec);
  }
  return sortLogs_(logs);
}

function addDrinkLog(payload) {
  const res = addDrinkLogs([payload]);
  return { success: true, record: res.records[0] };
}

/** บันทึกหลายรายการในครั้งเดียว (ใช้กับปุ่มจำนวน ×2, ×3 และดื่มกลุ่มหลายชนิด) */
function addDrinkLogs(payloads) {
  if (!Array.isArray(payloads) || !payloads.length) throw new Error('ไม่มีข้อมูลที่จะบันทึก');
  if (payloads.length > LIMITS.maxBatch) throw new Error('บันทึกได้สูงสุดครั้งละ ' + LIMITS.maxBatch + ' รายการ');
  const recs = payloads.map(p => sanitize_(p));

  return withLock_(() => {
    const ctx = getContext_();
    const now = nowStr_();
    const rows = recs.map(rec => {
      rec.id = newId_();
      return buildRow_(ctx, rec, now);
    });
    ctx.sheet.getRange(ctx.sheet.getLastRow() + 1, 1, rows.length, ctx.lastCol).setValues(rows);
    return { success: true, records: recs };
  });
}

/** ลบหลายรายการ (ใช้กับปุ่ม "เลิกทำ" หลังบันทึกหลายชิ้น) */
function deleteDrinkLogs(ids) {
  if (!Array.isArray(ids) || !ids.length) return { success: true, count: 0 };
  return withLock_(() => {
    const ctx = getContext_();
    const rows = ids.map(id => findRow_(ctx, id)).filter(r => r > 0).sort((a, b) => b - a);
    rows.forEach(r => ctx.sheet.deleteRow(r));
    return { success: true, count: rows.length };
  });
}

/**
 * รันครั้งเดียวจากหน้า Editor (เลือกฟังก์ชันนี้แล้วกด Run)
 * เพื่อเปลี่ยนชื่อยี่ห้อภาษาไทยในชีตเดิมให้เป็นภาษาอังกฤษถาวร
 */
function migrateBrandsToEnglish() {
  return withLock_(() => {
    const ctx = getContext_();
    const lastRow = ctx.sheet.getLastRow();
    if (lastRow < 2) return 0;
    const range = ctx.sheet.getRange(2, ctx.col.Brand, lastRow - 1, 1);
    let changed = 0;
    const values = range.getValues().map(r => {
      const next = normBrand_(r[0]);
      if (next !== r[0]) changed++;
      return [next];
    });
    range.setValues(values);
    console.log('เปลี่ยนชื่อยี่ห้อแล้ว ' + changed + ' แถว');
    return changed;
  });
}

function updateDrinkLog(id, payload) {
  return withLock_(() => {
    const ctx = getContext_();
    const row = findRow_(ctx, id);
    if (!row) throw new Error('ไม่พบรายการที่ต้องการแก้ไข (อาจถูกลบไปแล้ว)');

    const rec = sanitize_(payload);
    rec.id = String(id);

    const range = ctx.sheet.getRange(row, 1, 1, ctx.lastCol);
    const values = range.getValues()[0];
    writeFields_(ctx, values, rec);
    values[ctx.col.Updated_At - 1] = nowStr_();
    range.setValues([values]);

    return { success: true, record: rec };
  });
}

function deleteDrinkLog(id) {
  return withLock_(() => {
    const ctx = getContext_();
    const row = findRow_(ctx, id);
    if (!row) return { success: false, message: 'ไม่พบรายการ (อาจถูกลบไปแล้ว)' };

    const values = ctx.sheet.getRange(row, 1, 1, ctx.lastCol).getValues()[0];
    const record = rowToRecord_(ctx, values);
    ctx.sheet.deleteRow(row);
    return { success: true, record: record };
  });
}

/** ใช้สำหรับปุ่ม "เลิกทำ" หลังลบ - เพิ่มรายการกลับด้วย ID เดิม */
function restoreDrinkLog(record) {
  return withLock_(() => {
    const ctx = getContext_();
    const id = String((record && record.id) || '');
    if (!/^BEER-[\w-]+$/.test(id)) throw new Error('ข้อมูลสำหรับกู้คืนไม่ถูกต้อง');
    if (findRow_(ctx, id)) return { success: true, record: record }; // มีอยู่แล้ว

    const rec = sanitize_(record);
    rec.id = id;
    appendRecord_(ctx, rec, nowStr_());
    return { success: true, record: rec };
  });
}

/** อ่านเป้าหมาย (เก็บใน Script Properties ให้ซิงก์ทุกอุปกรณ์) */
function getSettings() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty(SETTINGS_KEY);
    return Object.assign({}, DEFAULT_SETTINGS, raw ? JSON.parse(raw) : {});
  } catch (err) {
    return Object.assign({}, DEFAULT_SETTINGS);
  }
}

/** บันทึกเป้าหมาย: weeklyStdGoal = ดื่มมาตรฐานต่อสัปดาห์, monthlySpendGoal = บาทต่อเดือน (0 = ไม่ตั้ง) */
function saveSettings(payload) {
  const p = payload || {};
  const next = {
    weeklyStdGoal: clampNum_(p.weeklyStdGoal, 0, 200),
    monthlySpendGoal: clampNum_(p.monthlySpendGoal, 0, 1000000)
  };
  return withLock_(() => {
    PropertiesService.getScriptProperties().setProperty(SETTINGS_KEY, JSON.stringify(next));
    return { success: true, settings: next };
  });
}

/* ------------------------------------------------------------------ */
/* Sheet helpers                                                       */
/* ------------------------------------------------------------------ */

/**
 * คืนค่า { sheet, col: {HeaderName: columnIndex(1-based)}, lastCol, tz }
 * - สร้างชีตใหม่ถ้ายังไม่มี
 * - เพิ่มหัวตารางที่ขาดไว้ท้ายตาราง (ข้อมูลเดิมไม่เลื่อน)
 */
function getContext_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);

  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    styleHeader_(sheet.getRange(1, 1, 1, HEADERS.length));
    sheet.setFrozenRows(1);
    setTextFormat_(sheet, 2);
    setTextFormat_(sheet, 3);
  }

  let lastCol = Math.max(sheet.getLastColumn(), 1);
  let headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h).trim());

  // ชีตว่าง (ไม่มีหัวตาราง)
  if (headers.every(h => h === '')) {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    styleHeader_(sheet.getRange(1, 1, 1, HEADERS.length));
    sheet.setFrozenRows(1);
    lastCol = HEADERS.length;
    headers = HEADERS.slice();
  }

  const missing = HEADERS.filter(h => headers.indexOf(h) === -1);
  if (missing.length) {
    const start = lastCol + 1;
    sheet.getRange(1, start, 1, missing.length).setValues([missing]);
    styleHeader_(sheet.getRange(1, start, 1, missing.length));
    headers = headers.concat(missing);
    lastCol = headers.length;
  }

  const col = {};
  headers.forEach((h, i) => { if (h && !(h in col)) col[h] = i + 1; });

  return { sheet: sheet, col: col, lastCol: lastCol, tz: ss.getSpreadsheetTimeZone() || TZ };
}

function styleHeader_(range) {
  range.setFontWeight('bold').setBackground('#f59e0b').setFontColor('#ffffff');
}

function setTextFormat_(sheet, colIndex) {
  sheet.getRange(1, colIndex, sheet.getMaxRows(), 1).setNumberFormat('@');
}

function findRow_(ctx, id) {
  const lastRow = ctx.sheet.getLastRow();
  if (lastRow < 2 || !id) return 0;
  const cell = ctx.sheet
    .getRange(2, ctx.col.ID, lastRow - 1, 1)
    .createTextFinder(String(id))
    .matchEntireCell(true)
    .findNext();
  return cell ? cell.getRow() : 0;
}

function buildRow_(ctx, rec, createdAt) {
  const row = new Array(ctx.lastCol).fill('');
  row[ctx.col.ID - 1] = rec.id;
  writeFields_(ctx, row, rec);
  row[ctx.col.Created_At - 1] = createdAt;
  return row;
}

function appendRecord_(ctx, rec, createdAt) {
  ctx.sheet.appendRow(buildRow_(ctx, rec, createdAt));
}

function normBrand_(b) {
  const s = String(b == null ? '' : b).trim();
  return LEGACY_BRANDS[s] || s || DEFAULT_BRAND;
}

function writeFields_(ctx, row, rec) {
  // ใส่ ' นำหน้าเพื่อบังคับให้ Sheets เก็บเป็นข้อความ (กันแปลงเป็นวันที่/เวลาอัตโนมัติ)
  row[ctx.col.Date - 1] = "'" + rec.date;
  row[ctx.col.Time - 1] = "'" + rec.time;
  row[ctx.col.Brand - 1] = rec.brand;
  row[ctx.col.Type - 1] = rec.type;
  row[ctx.col.Volume_ml - 1] = rec.volume;
  row[ctx.col.Price - 1] = rec.price;
  row[ctx.col.Note - 1] = rec.note;
  row[ctx.col.Group_People - 1] = rec.groupPeople || 0;
  row[ctx.col.Group_Items - 1] = rec.groupItems || 0;
}

function rowToRecord_(ctx, row) {
  const c = ctx.col;
  const id = row[c.ID - 1];
  if (!id) return null;

  return {
    id: String(id),
    date: normalizeDate_(row[c.Date - 1], ctx.tz),
    time: normalizeTime_(row[c.Time - 1], ctx.tz),
    brand: normBrand_(row[c.Brand - 1]),
    type: String(row[c.Type - 1] || ''),
    volume: Number(row[c.Volume_ml - 1]) || 0,
    price: Number(row[c.Price - 1]) || 0,
    note: String(row[c.Note - 1] || ''),
    groupPeople: Number(row[c.Group_People - 1]) || 0,
    groupItems: Number(row[c.Group_Items - 1]) || 0
  };
}

function normalizeDate_(v, tz) {
  if (v instanceof Date) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  const s = String(v || '').replace(/^'/, '').trim();
  // รองรับ d/m/yyyy (ค.ศ. หรือ พ.ศ.) กรณีมีคนแก้ในชีตเอง
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    let y = Number(m[3]);
    if (y > 2400) y -= 543;
    return y + '-' + pad2_(m[2]) + '-' + pad2_(m[1]);
  }
  return s;
}

function normalizeTime_(v, tz) {
  if (v instanceof Date) return Utilities.formatDate(v, tz, 'HH:mm');
  const s = String(v || '').replace(/^'/, '').trim();
  const m = s.match(/^(\d{1,2}):(\d{2})/);
  return m ? pad2_(m[1]) + ':' + m[2] : s;
}

/* ------------------------------------------------------------------ */
/* Validation & utils                                                  */
/* ------------------------------------------------------------------ */

function sanitize_(p) {
  p = p || {};
  const now = new Date();

  const date = String(p.date || Utilities.formatDate(now, TZ, 'yyyy-MM-dd')).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(new Date(date + 'T00:00:00').getTime())) {
    throw new Error('รูปแบบวันที่ไม่ถูกต้อง');
  }

  const time = String(p.time || Utilities.formatDate(now, TZ, 'HH:mm')).trim();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new Error('รูปแบบเวลาไม่ถูกต้อง');
  }

  const volume = Math.round(Number(p.volume));
  if (!isFinite(volume) || volume <= 0 || volume > LIMITS.maxVolume) {
    throw new Error('ปริมาณต้องอยู่ระหว่าง 1 - ' + LIMITS.maxVolume + ' ml');
  }

  const price = Math.round(Number(p.price || 0) * 100) / 100;
  if (!isFinite(price) || price < 0 || price > LIMITS.maxPrice) {
    throw new Error('ค่าใช้จ่ายไม่ถูกต้อง');
  }

  // ดื่มกลุ่ม: groupPeople = 0 คือรายการปกติ, groupItems = จำนวนชิ้นของบรรทัดนี้ (ทั้งโต๊ะ)
  const groupPeople = clampInt_(p.groupPeople, 0, LIMITS.maxPeople);
  const groupItems = groupPeople ? clampInt_(p.groupItems, 1, LIMITS.maxGroupItems) : 0;

  return {
    date: date,
    time: time,
    brand: normBrand_(cleanText_(p.brand, LIMITS.brand)),
    type: cleanText_(p.type, LIMITS.type) || DEFAULT_TYPE,
    volume: volume,
    price: price,
    note: cleanText_(p.note, LIMITS.note),
    groupPeople: groupPeople,
    groupItems: groupItems
  };
}

/** ตัดช่องว่าง จำกัดความยาว และกันสูตร (=, +, -, @) ไม่ให้ Sheets ตีความเป็นฟอร์มูลา */
function cleanText_(v, max) {
  let s = String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}

function clampInt_(v, min, max) {
  const n = Math.round(Number(v));
  if (!isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function clampNum_(v, min, max) {
  const n = Number(v);
  if (!isFinite(n)) return min;
  return Math.min(max, Math.max(min, Math.round(n * 100) / 100));
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('ระบบกำลังบันทึกรายการอื่นอยู่ ลองใหม่อีกครั้ง');
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function sortLogs_(logs) {
  // ใหม่สุดก่อน (เรียงตามวัน+เวลาที่ดื่มจริง ไม่ใช่ลำดับที่บันทึก)
  return logs.sort((a, b) => {
    const ka = a.date + ' ' + a.time;
    const kb = b.date + ' ' + b.time;
    if (ka !== kb) return ka < kb ? 1 : -1;
    return a.id < b.id ? 1 : -1;
  });
}

function newId_() {
  return 'BEER-' + Date.now() + '-' + Utilities.getUuid().slice(0, 8);
}

function nowStr_() {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss');
}

function pad2_(n) {
  return ('0' + n).slice(-2);
}
