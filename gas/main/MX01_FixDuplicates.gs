/**
 * MX01_FixDuplicates.gs  (v2 — ครอบคลุมทุกวัน/ทุกแปลง)
 * ============================================================
 *  วิธีใช้งาน:
 *    1. เปิด Apps Script ของ MX01_Mixing_Record
 *    2. สร้างไฟล์ใหม่ชื่อ MX01_FixDuplicates แล้ววางโค้ดนี้
 *    3. เลือกฟังก์ชัน fixAll → ▶ Run → Allow Permission
 *
 *  ฟังก์ชัน:
 *    fixAll()           — ลบ duplicate ทุกแถวตั้งแต่ 14 ก.ค. 2026
 *                         + แก้ไข 4 records (Aug 5 Jackfruit 2)
 *    previewDuplicates()— ดู log ก่อน fix (dry-run)
 *    setupDailyCleanup()— ตั้ง trigger รัน dedup ทุกคืน 01:00
 * ============================================================
 */

var SRC_FILE_ID   = '1j3KleOE--ZOJjK3I9PyXkyQj5_NJ3oQdJYzRmuzMKQU';
var AUDIT_FROM    = '2026-07-14';   // ตรวจสอบตั้งแต่วันนี้เป็นต้นไป

// ============================================================
//  MAIN: รันฟังก์ชันนี้เพียงครั้งเดียว (หรือซ้ำได้ — ปลอดภัย)
// ============================================================
function fixAll() {
  var sheet = SpreadsheetApp.openById(SRC_FILE_ID).getSheetByName('MX-01');
  if (!sheet) { Logger.log('❌ ไม่พบชีต MX-01'); return; }

  // Step 1: ลบ duplicates ทุกวัน ทุกแปลง (ตั้งแต่ AUDIT_FROM)
  var deleted = _removeDuplicatesAll(sheet, AUDIT_FROM);

  // Step 2: แก้ไข 4 records (Aug 5 Jackfruit 2 — Sumisoya÷10, น้ำ=1300)
  var fixIds  = ['MX-V09Y8', 'MX-30GST', 'MX-W4WSA', 'MX-ICQD7'];
  var updated = _fixRecords(sheet, fixIds);

  var msg = '✅ เสร็จสิ้น\nลบ duplicate: ' + deleted + ' แถว\nแก้ไข records: ' + updated + ' รายการ';
  Logger.log(msg);
  try { SpreadsheetApp.getUi().alert(msg); } catch(e) { /* triggered run — no UI */ }
}

// ============================================================
//  ลบ duplicate rows ทุกวัน ทุกแปลง (เก็บแถวแรกของแต่ละ ID)
//  dateFrom: "YYYY-MM-DD" — ข้ามแถวก่อนหน้านี้
// ============================================================
function _removeDuplicatesAll(sheet, dateFrom) {
  var data    = sheet.getDataRange().getValues();
  var headers = data[0];
  var idIdx   = headers.indexOf('ID');
  var dateIdx = headers.indexOf('Date');

  if (idIdx < 0 || dateIdx < 0) {
    Logger.log('❌ ไม่พบคอลัมน์ ID หรือ Date');
    return 0;
  }

  var seen     = {};
  var toDelete = [];

  for (var i = 1; i < data.length; i++) {
    var id  = (data[i][idIdx]   || '').toString().trim();
    var raw = data[i][dateIdx];
    var dateStr = raw instanceof Date
      ? Utilities.formatDate(raw, 'UTC', 'yyyy-MM-dd')
      : (raw || '').toString().trim();

    if (!id || !dateStr) continue;
    if (dateFrom && dateStr < dateFrom) continue;   // ข้ามข้อมูลเก่า

    if (seen[id] !== undefined) {
      toDelete.push(i + 1);  // 1-based sheet row
      Logger.log('🗑️ ซ้ำ: ' + id + ' วันที่ ' + dateStr + ' (แถว ' + (i + 1) + ')');
    } else {
      seen[id] = i + 1;
    }
  }

  // ลบจากล่างขึ้นบน (ป้องกัน row index เลื่อน)
  toDelete.sort(function(a, b) { return b - a; });
  toDelete.forEach(function(r) { sheet.deleteRow(r); });

  Logger.log('✅ ลบ duplicate: ' + toDelete.length + ' แถว');
  return toDelete.length;
}

// ============================================================
//  แก้ไข records: Sumisoya ÷ 10, Water/Tank = Total Water = 1300
// ============================================================
function _fixRecords(sheet, ids) {
  var data    = sheet.getDataRange().getValues();
  var headers = data[0];
  var idIdx         = headers.indexOf('ID');
  var sumisoyaIdx   = headers.indexOf('Sumisoya');
  var waterTankIdx  = headers.indexOf('Water/Tank(L)');
  var totalWaterIdx = headers.indexOf('Total Water(L)');

  var updated = 0;

  for (var i = 1; i < data.length; i++) {
    var id = (data[i][idIdx] || '').toString().trim();
    if (ids.indexOf(id) < 0) continue;

    var sheetRow = i + 1;

    if (sumisoyaIdx >= 0) {
      var old    = parseFloat(data[i][sumisoyaIdx]) || 0;
      var newVal = Math.round(old / 10 * 1000) / 1000;
      sheet.getRange(sheetRow, sumisoyaIdx + 1).setValue(newVal);
      Logger.log('✏️ ' + id + ' Sumisoya: ' + old + ' → ' + newVal);
    }
    if (waterTankIdx  >= 0) sheet.getRange(sheetRow, waterTankIdx  + 1).setValue(1300);
    if (totalWaterIdx >= 0) sheet.getRange(sheetRow, totalWaterIdx + 1).setValue(1300);

    Logger.log('✏️ ' + id + ' Water → 1300L');
    updated++;
  }

  return updated;
}

// ============================================================
//  Dry-run: ดู log ว่ามี duplicate อะไรบ้าง (ไม่แก้ไขข้อมูล)
// ============================================================
function previewDuplicates() {
  var sheet = SpreadsheetApp.openById(SRC_FILE_ID).getSheetByName('MX-01');
  if (!sheet) { Logger.log('❌ ไม่พบ MX-01'); return; }

  var data    = sheet.getDataRange().getValues();
  var headers = data[0];
  var idIdx   = headers.indexOf('ID');
  var dateIdx = headers.indexOf('Date');

  var seen  = {};
  var dups  = [];

  for (var i = 1; i < data.length; i++) {
    var id  = (data[i][idIdx]   || '').toString().trim();
    var raw = data[i][dateIdx];
    var dateStr = raw instanceof Date
      ? Utilities.formatDate(raw, 'UTC', 'yyyy-MM-dd')
      : (raw || '').toString().trim();

    if (!id || !dateStr || dateStr < AUDIT_FROM) continue;

    if (seen[id]) {
      dups.push({ id: id, date: dateStr, row: i + 1 });
    } else {
      seen[id] = true;
    }
  }

  var msg = 'Preview duplicate (ตั้งแต่ ' + AUDIT_FROM + ')\n';
  msg += 'พบ: ' + dups.length + ' แถวที่ซ้ำ\n\n';
  dups.forEach(function(d) {
    msg += '  ' + d.id + ' | ' + d.date + ' | แถว ' + d.row + '\n';
    Logger.log('DUP: ' + d.id + ' | ' + d.date + ' | row ' + d.row);
  });

  try {
    SpreadsheetApp.getUi().alert(msg);
  } catch(e) {
    Logger.log(msg);
  }
}

// ============================================================
//  ตั้ง Time-based Trigger: รัน fixAll() ทุกคืน 01:00
//  (Layer 3 — Safety net สำหรับ duplicate ที่หลุดเข้ามา)
// ============================================================
function setupDailyCleanup() {
  // ลบ trigger เดิมก่อน (ป้องกัน duplicate trigger)
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === 'fixAll') ScriptApp.deleteTrigger(t);
  });

  ScriptApp.newTrigger('fixAll')
    .timeBased()
    .atHour(1)
    .everyDays(1)
    .create();

  var msg = '✅ ตั้ง Auto Cleanup สำเร็จ!\n\nระบบจะลบ duplicate อัตโนมัติทุกคืน 01:00';
  Logger.log(msg);
  try { SpreadsheetApp.getUi().alert(msg); } catch(e) {}
}

function removeDailyCleanup() {
  var removed = 0;
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === 'fixAll') {
      ScriptApp.deleteTrigger(t);
      removed++;
    }
  });
  var msg = removed > 0 ? '🛑 ปิด Auto Cleanup แล้ว' : 'ไม่พบ trigger ที่ตั้งไว้';
  try { SpreadsheetApp.getUi().alert(msg); } catch(e) {}
}