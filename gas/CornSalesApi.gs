/**
 * ============================================================
 *  CS-01 API — ขายข้าวโพด (สำหรับแอพ Chem Control)
 *  อ่านข้อมูลจาก: Sell_corn_final › Sell corn
 *  เขียนได้เฉพาะ updateCpf: เติมน้ำหนักปลายทาง / %MC (CPF) / Grade CPF ในช่องที่ยังว่าง (ต้องมี PIN)
 *  หรือแก้ค่าเดิมเมื่อส่ง edit:true — ทุกคันที่มีผลแล้ว รวมที่คีย์ในชีตเอง (เก็บค่าเดิมใน CPF_LOG)
 * ------------------------------------------------------------
 *  ติดตั้ง (ครั้งเดียว) — เป็นโปรเจกต์ Apps Script แยก ไม่แตะสคริปต์เดิม
 *   1. ไปที่ https://script.google.com > New project ตั้งชื่อ "CS-01 Corn Sales API"
 *      (ใช้บัญชีที่เปิดไฟล์ Sell_corn_final ได้)
 *   2. ลบโค้ดเดิมใน Code.gs แล้ววางไฟล์นี้ทั้งหมด > Save
 *   3. เลือกฟังก์ชัน testApi > Run (อนุญาตสิทธิ์อ่าน Sheets ครั้งแรก)
 *      ดู Log ว่า ok=true และจำนวนแถวถูกต้อง
 *   4. Deploy > New deployment > ⚙ Web app
 *        Execute as: Me   |   Who has access: Anyone
 *      > Deploy > คัดลอก Web app URL (ลงท้าย /exec) ไปใส่ CS_SCRIPT_URL ใน index.html
 *
 *   5. ตั้ง PIN สำหรับบันทึก: Project Settings > Script properties > เพิ่ม CS_PIN (อย่างน้อย 6 ตัว)
 *      ห้ามใส่ PIN ในโค้ด — repo เป็นสาธารณะ
 *
 *  POST {action:'updateCpf', pin, d, n, t, kg, mc, g, doc, photo(base64 jpeg), rid, edit, old:{w,mc,g}} -> {ok, already, row} | {ok:false, error}
 *  GET ?action=cornSales&callback=fn  -> fn({ok, updated, rows:[...]})
 *  row = {d:'yyyy-MM-dd' วันตัก, n:No., t:ทะเบียน, o:ตันต้นทาง, w:ตันปลายทาง|null,
 *         mm:%MC MGF|null, mc:%MC CPF|null, g:Grade CPF, x:'Return' ถ้าตีกลับ, e:1 ถ้าลงผลผ่านแอพ (แก้ไขได้)}
 *  คอลัมน์หาจากชื่อหัวตาราง (ไม่ผูกกับตัวอักษรคอลัมน์) — ย้ายคอลัมน์ได้ ถ้าชื่อหัวเหมือนเดิม
 * ============================================================
 */

var CS = {
  SPREADSHEET_ID: '15QC-F7oiRqFbSeJetGL17K4nXrvDSd7W00EMxf8f570',   // Sell_corn_final
  SHEET: 'Sell corn',
  CACHE_SEC: 60,              // แคช 1 นาที — ค่าที่แก้ในชีตขึ้นในแอพเร็ว
  CHUNK: 90000               // CacheService จำกัด 100KB ต่อ key
};

function doGet(e) {
  var p = (e && e.parameter) || {};
  var cb = String(p.callback || 'cb').replace(/[^\w$.]/g, '');
  var out;
  try {
    var action = p.action || 'cornSales';
    if (action !== 'cornSales') throw new Error('Unknown action: ' + action);
    out = csGetJson_(p.fresh === '1');
  } catch (err) {
    out = JSON.stringify({ ok: false, error: String(err && err.message || err) });
  }
  return ContentService.createTextOutput(cb + '(' + out + ')')
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}

function testSetup() {   // รันครั้งแรกเพื่อขอสิทธิ์ Drive + ตรวจว่าตั้ง PIN แล้ว (ไม่แก้ข้อมูลในชีต)
  Logger.log('โฟลเดอร์รูป: %s', csFolder_().getName());
  Logger.log('ตั้ง CS_PIN แล้ว: %s', String(PropertiesService.getScriptProperties().getProperty('CS_PIN') || '').length >= 6);
}

function testApi() {
  var j = JSON.parse(csGetJson_(true));
  Logger.log('ok=%s rows=%s updated=%s', j.ok, j.rows.length, j.updated);
  Logger.log(JSON.stringify(j.rows.slice(-3)));
}

/* ---------------- cache ---------------- */

function csGetJson_(fresh) {
  var cache = CacheService.getScriptCache();
  if (!fresh) {
    var n = cache.get('cs_n');
    if (n) {
      var keys = [];
      for (var i = 0; i < +n; i++) keys.push('cs_' + i);
      var got = cache.getAll(keys), parts = [];
      for (var k = 0; k < keys.length; k++) { if (got[keys[k]] == null) { parts = null; break; } parts.push(got[keys[k]]); }
      if (parts) return parts.join('');
    }
  }
  var json = JSON.stringify(csBuild_());
  try {
    var map = {}, cnt = 0;
    for (var s = 0; s < json.length; s += CS.CHUNK) map['cs_' + (cnt++)] = json.substr(s, CS.CHUNK);
    map.cs_n = String(cnt);
    cache.putAll(map, CS.CACHE_SEC);
  } catch (e) { /* แคชไม่ได้ก็ส่งข้อมูลตรง */ }
  return json;
}

/* ---------------- build ---------------- */

var CS_MON = { jan:1, feb:2, mar:3, apr:4, may:5, jun:6, jul:7, aug:8, sep:9, oct:10, nov:11, dec:12 };

function csKey_(h) { return String(h == null ? '' : h).replace(/\s+/g, ' ').trim().toUpperCase(); }

/** หาเลขคอลัมน์จากหัวตาราง: exact = ต้องตรงทั้งคำ, ไม่งั้นขึ้นต้นด้วย */
function csFindCol_(hdr, name, exact) {
  for (var i = 0; i < hdr.length; i++) {
    var h = csKey_(hdr[i]);
    if (exact ? h === name : h.indexOf(name) === 0) return i;
  }
  return -1;
}

function csNum_(v) {
  if (v === '' || v == null) return null;
  var n = typeof v === 'number' ? v : parseFloat(String(v).replace(/,/g, ''));
  return isFinite(n) ? Math.round(n * 1000) / 1000 : null;
}

function csPad_(n) { return (n < 10 ? '0' : '') + n; }

/** วันที่ในคอลัมน์ A อาจเป็น Date หรือข้อความ เช่น "16 Dec 2026", "11/5/2026" (d/m/yyyy) */
function csDate_(v, tz) {
  if (v instanceof Date && !isNaN(v)) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  var s = String(v == null ? '' : v).trim(), m;
  if ((m = s.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{4})$/)) && CS_MON[m[2].toLowerCase()])
    return m[3] + '-' + csPad_(CS_MON[m[2].toLowerCase()]) + '-' + csPad_(+m[1]);
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)))
    return m[3] + '-' + csPad_(+m[2]) + '-' + csPad_(+m[1]);
  return '';
}

/** อ่านตารางหลัก + หาตำแหน่งหัวตารางและคอลัมน์ */
function csTable_(sh) {
  var lastRow = sh.getLastRow();
  // อ่านเฉพาะคอลัมน์ตารางหลัก (A..AC) — ด้านขวาเป็นตารางสรุปของ Sheet เอง
  var width = Math.min(sh.getLastColumn(), 40);
  var vals = sh.getRange(1, 1, lastRow, width).getValues();

  // หาแถวหัวตาราง (มี DATE และ TRUCK PLATE) ใน 10 แถวแรก
  var hr = -1;
  for (var r = 0; r < Math.min(10, vals.length); r++) {
    if (csFindCol_(vals[r], 'DATE', true) >= 0 && csFindCol_(vals[r], 'TRUCK PLATE') >= 0) { hr = r; break; }
  }
  if (hr < 0) throw new Error('ไม่พบหัวตาราง DATE / TRUCK PLATE');
  var H = vals[hr];
  var C = {
    d:  csFindCol_(H, 'DATE', true),
    n:  csFindCol_(H, 'NO.', true),
    t:  csFindCol_(H, 'TRUCK PLATE'),
    o:  csFindCol_(H, 'ORIGIN WEIGHT'),
    w:  csFindCol_(H, 'DESTINATION WEIGHT'),
    x:  csFindCol_(H, 'DESCRIPTION', true),
    mm: csFindCol_(H, '% MC (MGF)', true),
    mc: csFindCol_(H, '% MC (CPF)', true),
    g:  csFindCol_(H, 'GRADE CPF', true)
  };
  ['d', 't', 'o', 'w', 'mm', 'mc', 'g'].forEach(function (k) {
    if (C[k] < 0) throw new Error('ไม่พบคอลัมน์ ' + k + ' ในหัวตาราง');
  });
  return { vals: vals, hr: hr, C: C };
}

function csBuild_() {
  var ss = SpreadsheetApp.openById(CS.SPREADSHEET_ID);
  var tz = ss.getSpreadsheetTimeZone();
  var sh = ss.getSheetByName(CS.SHEET);
  if (!sh) throw new Error('ไม่พบ sheet ' + CS.SHEET);
  var T = csTable_(sh), vals = T.vals, hr = T.hr, C = T.C;

  var log = csLog_(ss, tz), rows = [];
  for (var i = hr + 1; i < vals.length; i++) {
    var v = vals[i];
    var d = csDate_(v[C.d], tz), t = String(v[C.t] || '').trim();
    if (!d || !t) continue;
    var desc = C.x >= 0 ? String(v[C.x] || '').trim() : '';
    var w = csNum_(v[C.w]);
    var g = String(v[C.g] == null ? '' : v[C.g]).trim();
    var row = {
      d: d,
      n: C.n >= 0 ? csNum_(v[C.n]) : null,
      t: t,
      o: csNum_(v[C.o]),
      w: w ? w : null,                       // 0 / ว่าง = ยังไม่มีผลจาก CPF
      mm: csNum_(v[C.mm]),
      mc: csNum_(v[C.mc]) || null,
      g: g === '-' ? '' : g
    };
    if (/return/i.test(desc)) row.x = 'Return';
    var lg = log[csLogKey_(d, row.n, t)];
    if (lg && lg.url) row.e = 1;           // มีรูปใบ CPF ในระบบแล้ว
    rows.push(row);
  }
  return {
    ok: true,
    updated: Utilities.formatDate(new Date(), tz, "yyyy-MM-dd'T'HH:mm"),
    rows: rows
  };
}

/* ---------------- บันทึกผล CPF ---------------- */

var CS_LOG_H = ['บันทึกเมื่อ', 'วันที่ตัก', 'No.', 'ทะเบียน', 'น้ำหนักปลายทาง (kg)', '%MC CPF', 'Grade CPF', 'Document No.', 'รูปใบรับ', 'ประเภท', 'ค่าเดิม'];

function csLogKey_(d, n, t) { return d + '|' + (n == null || n === '' ? '' : Number(n)) + '|' + String(t).replace(/^'/, '').trim(); }

/** รายการล่าสุดของแต่ละคันใน CPF_LOG → {key: {doc, url}} */
function csLog_(ss, tz) {
  var lg = ss.getSheetByName('CPF_LOG'), out = {};
  if (!lg || lg.getLastRow() < 2) return out;
  lg.getRange(2, 1, lg.getLastRow() - 1, 9).getValues().forEach(function (v) {
    var d = /^\d{4}-\d\d-\d\d$/.test(String(v[1])) ? String(v[1]) : csDate_(v[1], tz);
    out[csLogKey_(d, v[2], v[3])] = { doc: String(v[7] == null ? '' : v[7]), url: String(v[8] || '') };
  });
  return out;
}

function doPost(e) {
  var out;
  try {
    var p = JSON.parse(e.postData.contents);
    if (p.action !== 'updateCpf') throw new Error('Unknown action');
    csCheckPin_(p.pin);
    out = csUpdateCpf_(p);
  } catch (err) {
    out = { ok: false, error: String(err && err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/** PIN อยู่ใน Script properties เท่านั้น · ใส่ผิด 10 ครั้งใน 10 นาที = พักการบันทึก */
function csCheckPin_(pin) {
  var real = String(PropertiesService.getScriptProperties().getProperty('CS_PIN') || '');
  if (real.length < 6) throw new Error('ยังไม่ได้ตั้ง CS_PIN ใน Script properties (อย่างน้อย 6 ตัว)');
  var cache = CacheService.getScriptCache(), lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('ระบบกำลังบันทึกรายการอื่น ลองใหม่อีกครั้ง');
  try {
    var bad = +(cache.get('cs_bad') || 0);
    if (bad >= 10) throw new Error('ใส่ PIN ผิดหลายครั้ง รอ 10 นาทีแล้วลองใหม่');
    if (String(pin || '') !== real) { cache.put('cs_bad', String(bad + 1), 600); throw new Error('PIN ไม่ถูกต้อง'); }
  } finally { lock.releaseLock(); }
}

function csFolder_() {
  var pr = PropertiesService.getScriptProperties(), id = pr.getProperty('CS_FOLDER');
  if (id) { try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) {} }
  var n = DriveApp.createFolder('CPF Slips (CS-01)');   // ส่วนตัวของเจ้าของบัญชี ไม่แชร์
  pr.setProperty('CS_FOLDER', n.getId());
  return n;
}

/** โฟลเดอร์ย่อยรายวัน ชื่อ = วันตัก เช่น 2026-12-21 (สร้างให้เองครั้งแรกของวัน) */
function csDayFolder_(d) {
  var root = csFolder_(), it = root.getFoldersByName(d);
  while (it.hasNext()) { var f = it.next(); if (!f.isTrashed()) return f; }
  return root.createFolder(d);
}

/** รันเองเมื่อต้องการ: ย้ายรูปที่ยังอยู่รวมในโฟลเดอร์หลักเข้าโฟลเดอร์วันตามชื่อไฟล์ (ลิงก์เดิมใช้ได้ ไม่ลบอะไร) */
function csSortPhotos() {
  var it = csFolder_().getFiles(), list = [], moved = 0, left = 0;
  while (it.hasNext()) list.push(it.next());
  list.forEach(function (f) {
    var m = f.getName().match(/^(\d{4}-\d\d-\d\d)_/);
    if (m) { f.moveTo(csDayFolder_(m[1])); moved++; } else left++;
  });
  Logger.log('ย้าย %s รูป · ไม่ย้าย %s ไฟล์ (ชื่อไม่มีวันที่)', moved, left);
}

function csUpdateCpf_(p) {
  var kg = Number(p.kg), mc = Number(p.mc), g = String(p.g || '').trim().toUpperCase();
  if (!(kg >= 1000 && kg <= 60000)) throw new Error('น้ำหนักต้องเป็นกิโลกรัม 1,000–60,000');
  if (!(mc >= 5 && mc <= 35)) throw new Error('%MC ต้องอยู่ระหว่าง 5–35');
  if (!/^[1-5]S?$/.test(g)) throw new Error('Grade ไม่ถูกต้อง');
  var doc = String(p.doc || '').trim();
  if (doc && !/^\d{1,20}$/.test(doc)) throw new Error('Document No. ต้องเป็นตัวเลข');
  var photo = String(p.photo || '');
  if (photo.length > 6000000) throw new Error('รูปใหญ่เกินไป');
  var edit = p.edit === true, old0 = p.old || {}, rid = String(p.rid || '').replace(/[^\w\-]/g, '').slice(0, 40);

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('ระบบกำลังบันทึกรายการอื่น ลองใหม่อีกครั้ง');
  try {
    var cache = CacheService.getScriptCache();
    if (rid && cache.get('cs_r_' + rid)) return { ok: true, already: true };   // คำขอเดิมที่บันทึกไปแล้ว
    var ss = SpreadsheetApp.openById(CS.SPREADSHEET_ID), tz = ss.getSpreadsheetTimeZone(), sh = ss.getSheetByName(CS.SHEET);
    var T = csTable_(sh), C = T.C, hit = [];
    for (var i = T.hr + 1; i < T.vals.length; i++) {
      var v = T.vals[i];
      if (csDate_(v[C.d], tz) !== p.d || String(v[C.t] || '').trim() !== String(p.t)) continue;
      if (C.n >= 0 && p.n != null && csNum_(v[C.n]) !== Number(p.n)) continue;
      if (C.x >= 0 && /return/i.test(String(v[C.x]))) continue;
      hit.push(i);
    }
    if (hit.length !== 1) throw new Error(hit.length ? 'พบหลายแถวที่ตรงกัน ให้แก้ในชีต' : 'ไม่พบรถคันนี้ในชีต กดรีเฟรชแล้วลองใหม่');
    var row = hit[0] + 1, cur = T.vals[hit[0]];
    var last = csLog_(ss, tz)[csLogKey_(p.d, C.n >= 0 ? csNum_(cur[C.n]) : null, cur[C.t])];
    var items = [
      { k: 'w', c: C.w, v: Math.round(kg) / 1000, name: 'น้ำหนักปลายทาง' },
      { k: 'mc', c: C.mc, v: Math.round(mc * 100) / 100, name: '%MC CPF' },
      { k: 'g', c: C.g, v: /S$/.test(g) ? g : Number(g), name: 'Grade CPF' }
    ], todo = [], was = [];
    var isBlank = function (it) { var o = cur[it.c]; return o === '' || o == null || o === '-' || (it.c !== C.g && Number(o) === 0); };
    // ลงผลใหม่ต้องมีรูป · แก้คันที่ผลครบแล้ว (รวมที่คีย์ในชีตเอง) ไม่บังคับรูป
    if (!photo && !(edit && ((last && last.url) || !items.some(isBlank)))) throw new Error('ไม่มีรูปใบ CPF');
    items.forEach(function (it) {
      var old = cur[it.c], blank = isBlank(it);
      if (blank) { todo.push(it); return; }
      was.push(it.name + ' ' + old);
      var same = it.c === C.g ? String(old).trim().toUpperCase() === g : Math.abs(csNum_(old) - it.v) < 0.0005;
      if (same) return;
      if (!edit) throw new Error('ช่อง ' + it.name + ' มีค่า ' + old + ' อยู่แล้ว ไม่เขียนทับ — กดรีเฟรชแล้วใช้ปุ่มแก้ไข');
      var seen = old0[it.k], okSeen = it.c === C.g ? String(seen == null ? '' : seen).trim().toUpperCase() === String(old).trim().toUpperCase() : seen != null && Math.abs(Number(seen) - csNum_(old)) < 0.0005;
      if (!okSeen) throw new Error('ช่อง ' + it.name + ' ในชีตเปลี่ยนเป็น ' + old + ' แล้ว กดรีเฟรชแล้วลองใหม่');
      todo.push(it);
    });
    todo.forEach(function (it) { if (sh.getRange(row, it.c + 1).getFormula()) throw new Error('ช่อง ' + it.name + ' เป็นสูตร ไม่เขียนทับ'); });
    var newDoc = edit && doc && (!last || doc !== last.doc);
    if (!todo.length && !(edit && (photo || newDoc))) return { ok: true, already: true, row: row };   // ส่งซ้ำ (เน็ตหลุดหลังบันทึกแล้ว) = ไม่ทำอะไร

    var name = p.d + '_' + String(p.t).replace(/[^\w\-]+/g, '-') + (doc ? '_' + doc : '') + '.jpg';
    var url = photo ? csDayFolder_(p.d).createFile(Utilities.newBlob(Utilities.base64Decode(photo), 'image/jpeg', name)).getUrl() : (last ? last.url : '');   // รูปเดิมไม่ลบ
    todo.forEach(function (it) { sh.getRange(row, it.c + 1).setValue(it.v); });
    var lg = ss.getSheetByName('CPF_LOG');
    if (!lg) { lg = ss.insertSheet('CPF_LOG', ss.getSheets().length); lg.appendRow(CS_LOG_H); lg.setFrozenRows(1); }
    else if (lg.getLastColumn() < CS_LOG_H.length) lg.getRange(1, 1, 1, CS_LOG_H.length).setValues([CS_LOG_H]);
    lg.appendRow([Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm'), p.d, p.n == null ? '' : Number(p.n), "'" + String(cur[C.t]).trim(), Math.round(kg), mc, g, doc || (last ? last.doc : ''), url,
      edit ? 'แก้ไข' + (last ? '' : ' (เดิมคีย์ในชีต)') + (photo ? ' + รูปใหม่' : '') : 'ลงผล', was.join(' · ')]);
    SpreadsheetApp.flush();
    cache.remove('cs_n');
    if (rid) cache.put('cs_r_' + rid, '1', 21600);
    return { ok: true, already: false, row: row };
  } finally { lock.releaseLock(); }
}
