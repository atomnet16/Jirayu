// สำรองโค้ดส่วนที่เพิ่มต่อท้าย Code.gs ของโปรเจกต์ "Chemical stock on real time" (2026-12-15)
// ใช้ร่วมกับ STK_SHEET, STK_SHEETS, SS, stockRecalc_ ที่มีอยู่แล้วในโปรเจกต์จริง (ไม่อยู่ใน repo นี้)
// รันจากหน้า Apps Script (เลือกฟังก์ชัน > Run) — โปรเจกต์นี้ไม่ผูกกับชีต จึงไม่มีเมนูในชีต

// ═══ STOCK_HISTORY — บันทึกรอบนับ ═══════════════
// STOCK = ยอดปัจจุบัน (ผู้ใช้กรอก C/D/E) · STOCK_HISTORY = ประวัติทุกรอบนับ เพิ่มต่อท้ายอย่างเดียว ไม่ลบ ไม่แก้
var HIST_SHEET = 'STOCK_HISTORY';
var HIST_H = ['บันทึกเมื่อ','วันที่นับ','Chemical','Unit','นับตั้งต้น-คลัง','นับตั้งต้น-บนรถ','รับเข้า (ST-01)','เบิกขึ้นรถ (LD-01)','คงคลัง (ระบบ)','ใช้ผสม (MX-01)','บนรถ (ระบบ)','นับจริง-คลัง','ผลต่าง-คลัง','นับจริง-บนรถ','ผลต่าง-บนรถ','ชื่อการค้า','สารออกฤทธิ์','ประเภท','สถานะ','หมายเหตุ'];
function histCell_(x) {
  if (x instanceof Date) return Utilities.formatDate(x, Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm');
  return (x === null || x === undefined) ? '' : x;
}
function histSheet_() {
  var sh = SS.getSheetByName(HIST_SHEET);
  if (!sh) {
    sh = SS.insertSheet(HIST_SHEET);
    sh.getRange(1, 1, 1, HIST_H.length).setValues([HIST_H]).setFontWeight('bold').setFontColor('#ffffff').setBackground('#1a3d26').setWrap(true);
    sh.setFrozenRows(1); sh.setFrozenColumns(3);
    sh.getRange(2, 1, sh.getMaxRows() - 1, 2).setNumberFormat('@');
    sh.setColumnWidth(1, 120); sh.setColumnWidth(2, 120); sh.setColumnWidth(3, 170);
  }
  return sh;
}
function histReg_() {
  var m = {}, sh = SS.getSheetByName('STOCK_INIT');
  if (!sh || sh.getLastRow() < 2 || sh.getLastColumn() < 14) return m;
  sh.getRange(2, 1, sh.getLastRow() - 1, 14).getValues().forEach(function (r) {
    var n = String(r[0]).trim(); if (n) m[n] = [r[11], r[12], r[13]];
  });
  return m;
}
function histNow_() { return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm:ss'); }
// "ยืนยันรอบนับ": เก็บภาพ STOCK ทุกสารที่มีวันที่นับ ลง STOCK_HISTORY (รอบเดิมที่ซ้ำเป๊ะจะไม่ลงซ้ำ)
function stockConfirmRound() {
  stockRecalc_();
  var st = SS.getSheetByName(STK_SHEET);
  if (!st || st.getLastRow() < 2) throw new Error('ไม่พบแท็บ STOCK');
  var v = st.getRange(2, 1, st.getLastRow() - 1, 15).getValues();
  var reg = histReg_(), sh = histSheet_();
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var have = {};
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, HIST_H.length).getValues().forEach(function (r) {
      have[[r[1], r[2], r[4], r[5], r[11], r[13], r[18]].join('|')] = 1;
    });
    var now = histNow_(), add = [];
    v.forEach(function (r) {
      var n = String(r[0]).trim(); if (!n || r[4] === '' || r[4] === null) return;
      var g = reg[n] || ['', '', ''];
      var row = [now, histCell_(r[4]), n, r[1], r[2], r[3], r[5], r[6], r[7], r[8], r[9], r[10], r[11], r[12], r[13], g[0], g[1], g[2], 'ยืนยันรอบนับ', ''];
      var k = [row[1], row[2], row[4], row[5], row[11], row[13], row[18]].join('|');
      if (!have[k]) { add.push(row); have[k] = 1; }
    });
    if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, HIST_H.length).setValues(add);
    var msg = 'ยืนยันรอบนับ: บันทึก ' + add.length + ' แถวลง ' + HIST_SHEET + ' (ซ้ำเดิมข้าม ' + (v.length - add.length) + ')';
    Logger.log(msg); try { SpreadsheetApp.getActive().toast(msg, 'STOCK', 8); } catch (e) {}
    return msg;
  } finally { lock.releaseLock(); }
}
// เก็บยอดตั้งต้นเดิม (มิ.ย. ระบบเก่า ใน STOCK_INIT) ลง STOCK_HISTORY · รันได้ครั้งเดียว
function stockArchiveLegacy() {
  var si = SS.getSheetByName('STOCK_INIT');
  if (!si || si.getLastRow() < 2) throw new Error('ไม่พบ STOCK_INIT');
  var sh = histSheet_();
  if (sh.getLastRow() > 1 && sh.getRange(2, 19, sh.getLastRow() - 1, 1).getValues().some(function (r) { return r[0] === 'ยอดเดิมระบบเก่า'; })) {
    var m0 = 'เคยเก็บยอดเดิมแล้ว — ไม่ทำซ้ำ'; Logger.log(m0); return m0;
  }
  var reg = histReg_(), now = histNow_(), add = [];
  si.getRange(2, 1, si.getLastRow() - 1, 9).getValues().forEach(function (r) {
    var n = String(r[0]).trim(); if (!n) return;
    var g = reg[n] || ['', '', ''];
    if (r[2] !== '' && r[2] !== null) add.push([now, histCell_(r[3]), n, r[1], r[2], '', '', '', '', '', '', '', '', '', '', g[0], g[1], g[2], 'ยอดเดิมระบบเก่า', 'SnapQty/SnapDate เดิมใน STOCK_INIT']);
    if (r[6] !== '' && r[6] !== null) add.push([now, histCell_(r[8]), n, r[1], '', '', '', '', '', '', '', r[6], r[7], '', '', g[0], g[1], g[2], 'ยอดเดิมระบบเก่า', 'PhysCount/Variance เดิมใน STOCK_INIT']);
  });
  if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, HIST_H.length).setValues(add);
  var msg = 'เก็บยอดเดิม ' + add.length + ' แถวลง ' + HIST_SHEET;
  Logger.log(msg); try { SpreadsheetApp.getActive().toast(msg, 'STOCK', 8); } catch (e) {}
  return msg;
}
// คำนวณ STOCK ใหม่อัตโนมัติเมื่อมีคนแก้ MX-01 / LD-01 / ST-01 หรือช่องนับใน STOCK ด้วยมือ (installable trigger)
function stockOnEdit(e) {
  try {
    var sh = e && e.range && e.range.getSheet(); if (!sh) return;
    var n = sh.getName();
    if (n === STK_SHEET) { if ([3, 4, 5, 11, 13].indexOf(e.range.getColumn()) < 0) return; }
    else if (!STK_SHEETS[n]) return;
    stockRecalc_();
  } catch (err) { Logger.log('stockOnEdit: ' + err); }
}
function stockInstallTrigger() {
  var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'stockOnEdit'; });
  if (!has) ScriptApp.newTrigger('stockOnEdit').forSpreadsheet(SS).onEdit().create();
  var msg = has ? 'ตัวคำนวณอัตโนมัติติดตั้งอยู่แล้ว' : 'ติดตั้งตัวคำนวณอัตโนมัติแล้ว';
  Logger.log(msg); try { SpreadsheetApp.getActive().toast(msg, 'STOCK', 8); } catch (e) {}
  return msg;
}
// หมายเหตุ: ในโปรเจกต์จริงมี function onOpen() สร้างเมนู 'Stock' ท้าย Code.gs ด้วย (ใช้ไม่ได้ผลเพราะโปรเจกต์ไม่ผูกกับชีต)

// ═══ v69 (2026-12-15): นับใบคืนสาร RT-01 ในสต๊อก ═══
// แก้ใน Code.gs ของโปรเจกต์จริง (stkReadST_, stkCompute_, STK_SHEETS):
//  - stkReadST_(chemSet, tz, shName) อ่านชีตอื่นได้ (ค่าเริ่มต้น 'ST-01')
//  - RT = stkReadST_(chemSet, tz, 'RT-01') · ใบคืน (นับตั้งแต่เวลานับ) = บนรถ − , คลัง +
//    wh = c0w + recv + rt − ld   ·   tr = c0t + ld − mx − rt   (คอลัมน์ F "รับเข้า" รวม rt แล้ว)
//  - STK_SHEETS เพิ่ม 'RT-01' → แก้ RT-01 แล้วคำนวณใหม่
// ตอนนี้ RT-01 ไม่มีฟอร์มในแอพ (3 แถวเดิม มิ.ย.–ก.ค. อยู่ก่อนเวลานับ จึงไม่มีผล)

// ═══ รายงาน Stock เข้า LINE ทุกวันจันทร์ 05:00 (2026-12-15) ═══
// ฟังก์ชันอยู่ท้าย Code.gs ของโปรเจกต์จริง: stockWeeklyText_, stockWeeklyChunks_, stockWeeklyPreview (ดูข้อความ ไม่ส่ง),
// stockWeeklySend (ส่งเข้า LINE ผ่าน srLine_ กลุ่มเดียวกับแจ้งเตือน SR-01), stockInstallWeekly (ตั้ง trigger จันทร์ 05:00 Asia/Phnom_Penh)
// รูปแบบ: ข้อความตัวอักษร (ติดลบ / ผลต่างจากการนับ / คงเหลือ / หมดสต๊อก) แบ่งข้อความละไม่เกิน 4,500 ตัวอักษร
