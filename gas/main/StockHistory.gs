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

// ═══ บันทึกประวัติอัตโนมัติเมื่อมีการนับ Stock รอบใหม่ (เพิ่ม 2026-12-15) ═══
// BACKUP ของโค้ดที่อยู่ใน Apps Script "Chemical stock on real time" (Code.gs)
// ต้องแก้ stockOnEdit: แทนเงื่อนไขเดิม
//   if (n === STK_SHEET) { if ([3,4,5,11,13].indexOf(e.range.getColumn()) < 0) return; }
// ด้วย
//   if (n === STK_SHEET) {
//     var c1 = e.range.getColumn(), c2 = e.range.getLastColumn();
//     if (![3, 4, 5, 11, 13].some(function (c) { return c >= c1 && c <= c2; })) return;
//     if (c1 <= 5 && c2 >= 5) { try { stockLogNewRounds_(); } catch (er) { Logger.log('log round: ' + er); } }
//   }
// เรียกเมื่อแก้ "วันที่นับ" (คอลัมน์ E) — กรอก C,D ก่อน แล้ว E เป็นลำดับสุดท้าย
function stockLogNewRounds_(dry, ov) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return [];
  try {
    var tz = stkTz_(), st = SS.getSheetByName(STK_SHEET);
    if (!st || st.getLastRow() < 2) return [];
    var v = st.getRange(2, 1, st.getLastRow() - 1, 15).getValues();
    var chemSet = {}; v.forEach(function (r) { var n = String(r[0]).trim(); if (n) chemSet[n] = 1; });
    var hs = histSheet_(), reg = histReg_();
    var hv = hs.getLastRow() > 1 ? hs.getRange(2, 1, hs.getLastRow() - 1, HIST_H.length).getValues() : [];
    var last = {}, have = {};
    var nz = function (x) { var q = stkNum_(x); return q === null ? '' : String(q); };
    hv.forEach(function (r) {
      var n = String(r[2]).trim(); if (!n || r[18] === 'ยอดเดิมระบบเก่า') return;
      have[[String(r[1]), n, nz(r[4]), nz(r[5])].join('|')] = 1;
      var d = stkDT_(r[1], tz), ms = stkMs_(d.d, d.t, tz);
      if (ms && (!last[n] || ms >= last[n].ms)) last[n] = { ms: ms, c: stkNum_(r[4]) || 0, t: stkNum_(r[5]) || 0, lab: String(r[1]) };
    });
    var LD = stkReadColSheet_('LD-01', chemSet, tz), MX = stkReadColSheet_('MX-01', chemSet, tz),
        ST = stkReadST_(chemSet, tz), RT = stkReadST_(chemSet, tz, 'RT-01');
    var now = histNow_(), add = [], R = function (x) { return Math.round(x * 1000) / 1000; };
    v.forEach(function (r) {
      var n = String(r[0]).trim(); if (!n) return;
      var raw = { d: r[4], c: r[2], t: r[3] };
      if (ov && ov.n === n) raw = { d: ov.d, c: ov.c, t: ov.t };
      if (raw.d === '' || raw.d === null || raw.d === undefined) return;
      var dt = stkDT_(raw.d, tz), ms = stkMs_(dt.d, dt.t, tz); if (!ms) return;
      var lab = dt.d + (dt.t ? ' ' + dt.t : '');
      var c = stkNum_(raw.c), t = stkNum_(raw.t);
      var key = [lab, n, c === null ? '' : String(c), t === null ? '' : String(t)].join('|');
      if (have[key]) return;
      var g = reg[n] || ['', '', ''], prev = last[n];
      var rec = 0, rt = 0, ld = 0, mx = 0, expW = '', expT = '', vw = '', vt = '', status = 'นับรอบใหม่', note = '';
      if (prev && ms > prev.ms) {
        var inR = function (x) { return x.ms >= prev.ms && x.ms < ms && x.q[n]; };
        ST.forEach(function (x) { if (inR(x)) rec += x.q[n]; });
        RT.forEach(function (x) { if (inR(x)) rt += x.q[n]; });
        LD.rows.forEach(function (x) { if (inR(x)) ld += x.q[n]; });
        MX.rows.forEach(function (x) { if (inR(x)) mx += x.q[n]; });
        expW = R(prev.c + rec + rt - ld); expT = R(prev.t + ld - mx - rt);
        if (c !== null) vw = R(c - expW);
        if (t !== null) vt = R(t - expT);
        note = 'เทียบจากรอบก่อน ' + prev.lab;
      } else if (prev) { status = 'แก้ไขยอดนับ'; note = 'วันที่นับไม่ใหม่กว่ารอบก่อน (' + prev.lab + ')'; }
      else note = 'รอบแรกของสารนี้ในประวัติ';
      add.push([now, lab, n, String(r[1] || ''), c === null ? '' : c, t === null ? '' : t, R(rec + rt), R(ld), expW, R(mx), expT,
        c === null ? '' : c, vw, t === null ? '' : t, vt, g[0], g[1], g[2], status, note]);
      have[key] = 1;
    });
    if (add.length && !dry) hs.getRange(hs.getLastRow() + 1, 1, add.length, HIST_H.length).setValues(add);
    return add;
  } finally { lock.releaseLock(); }
}
function stockLogRoundsNow() {
  var a = stockLogNewRounds_(false);
  var msg = 'บันทึกรอบนับใหม่ ' + a.length + ' แถวลง ' + HIST_SHEET;
  Logger.log(msg); return msg;
}
function stockLogRoundsTest() {
  var a = stockLogNewRounds_(true, { n: 'Glyphosate', c: 15000, t: 48, d: '2026-12-16 08:00' });
  a.forEach(function (r) { Logger.log(JSON.stringify(r)); });
  Logger.log('ทดสอบ (ไม่เขียน): ' + a.length + ' แถว');
  return a.length;
}

// ═══ อัตราใช้ต่อ Ha ในแท็บ STOCK (2026-12-15) — BACKUP ของโค้ดท้าย Code.gs ═══
// ใน stockForApp_ เพิ่ม: var rates = stkRates_(res.sh);  และส่ง rate: rates[o.n] || null ในแต่ละแถว
// หาคอลัมน์จากหัวตาราง จึงย้ายตำแหน่งได้ · ตัวคำนวณ STOCK ไม่เขียนทับคอลัมน์นี้
var STK_RATE_H = 'อัตราใช้/Ha';
function stkRateCol_(sh) {
  var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  for (var i = 0; i < h.length; i++) if (String(h[i]).trim() === STK_RATE_H) return i + 1;
  return 0;
}
function stkRates_(sh) {
  var out = {};
  try {
    var c = stkRateCol_(sh), n = sh.getLastRow() - 1; if (!c || n < 1) return out;
    var a = sh.getRange(2, 1, n, 1).getValues(), b = sh.getRange(2, c, n, 1).getValues();
    a.forEach(function (r, i) { var q = stkNum_(b[i][0]), k = String(r[0]).trim(); if (k && q > 0) out[k] = q; });
  } catch (e) { Logger.log('stkRates_: ' + e); }
  return out;
}
// stockAddRateCol(): สร้างช่องกรอกที่คอลัมน์ว่างถัดไป (หัวสีน้ำตาล + โน้ต + รับเฉพาะตัวเลข > 0) · รันซ้ำไม่สร้างเพิ่ม

// ═══ หัวข้อ "สารใกล้หมด" ในรายงาน LINE วันจันทร์ (2026-12-15) — BACKUP ═══
// ใน stockWeeklyText_ ก่อนหัวข้อ "📋 คงเหลือ" เพิ่ม: L = L.concat(stkLowLines_(rows, f));
// พอใช้ (Ha) = (คงคลัง + บนรถ) ÷ ช่อง "อัตราใช้/Ha" ในแท็บ STOCK · ต่ำกว่า 50 = แดง, ต่ำกว่า 100 = เหลือง
function stkLowLines_(rows, f) {
  var rates = stkRates_(SS.getSheetByName(STK_SHEET)), low = [], na = [];
  rows.forEach(function (o) {
    var q = (o.wh || 0) + (o.tr || 0); if (q <= 1e-9) return;   // หมดแล้ว อยู่ในหัวข้อ "หมดสต๊อก"
    if (!rates[o.n]) { na.push(o.n); return; }
    var ha = q / rates[o.n]; if (ha < 100) low.push({ o: o, q: q, ha: ha });
  });
  low.sort(function (a, b) { return a.ha - b.ha; });
  var L = [];
  if (low.length) {
    L.push('🔔 ใกล้หมด ' + low.length + ' ชนิด (🔴 ต่ำกว่า 50 Ha · 🟡 ต่ำกว่า 100 Ha)');
    low.forEach(function (x) { L.push((x.ha < 50 ? '🔴 ' : '🟡 ') + x.o.n + ': เหลือ ' + f(x.q) + ' ' + x.o.u + ' พอใช้ ' + (Math.floor(x.ha * 10 + 1e-6) / 10) + ' Ha'); });
  } else L.push('✅ ไม่มีสารใกล้หมด (ต่ำกว่า 100 Ha)');
  if (na.length) L.push('ℹ️ ยังไม่มีอัตรา/Ha: ' + na.join(', '));
  L.push('');
  return L;
}

// ═══ ตรวจ "ผสมไม่พอจากยอดบนรถ" ใหม่ทุก 1 ชั่วโมง (2026-12-16, GAS v71) — BACKUP ═══
// ใน stkCompute_ แทนบล็อก ev.sort(...) ถึงจบ ev.forEach(...) ด้วย:
//   stkShort_(ev, o.c0t || 0).forEach(function (s) {
//     if (MX.cols[n] !== undefined) marks[s.row + ':' + MX.cols[n]] = 'บนรถมี ' + Math.round(s.bal * 1000) / 1000 + ' ' + o.u + ' ไม่พอผสม ' + s.q;
//   });
// ใบ LD มักคีย์หลังผสมหน้าแปลงแล้ว จึงนับ LD ทุกใบในรอบนับก่อน แล้วค่อยหัก MX/RT ตามเวลา
// แดงเฉพาะเมื่อ LD ทั้งหมดที่คีย์แล้วยังไม่พอ (แดงที่ MX ใบท้าย ๆ) · k: 0 = LD, 1 = MX, 2 = RT
function stkShort_(ev, bal) {
  var out = [];
  ev.forEach(function (e) { if (e.k === 0) bal += e.q; });
  ev.filter(function (e) { return e.k !== 0; }).sort(function (a, b) { return a.ms - b.ms || a.k - b.k; }).forEach(function (e) {
    if (e.k === 1 && e.q > bal + 1e-6) out.push({ row: e.row, bal: bal, q: e.q });
    bal -= e.q;
  });
  return out;
}
function stockHourly() {
  var res = stockRecalc_(false);
  Logger.log(res ? 'ตรวจใหม่แล้ว · MX ที่ผสมเกินบนรถ ' + Object.keys(res.marks).length + ' ช่อง' : 'ระบบกำลังบันทึกอยู่ ข้ามรอบนี้');
}
function stockInstallHourly() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'stockHourly') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('stockHourly').timeBased().everyHours(1).create();
  Logger.log('ตั้งให้ตรวจใหม่ทุก 1 ชั่วโมงแล้ว');
}

// ═══ stkSheet_: จัดรูปแบบเฉพาะแถวของสารใหม่ (2026-12-26, GAS v74) — BACKUP ═══
// เดิม: เมื่อ MX-01 มีสารใหม่ stkSheet_ ตั้ง '0.###' ทั้งคอลัมน์ C–N ก่อน แล้วตั้ง '@' กลับที่ E
//   วันที่นับ (ข้อความ '2026-12-15 15:00') ของสารเดิมจึงกลายเป็น '46371.625' → stkDT_ อ่านไม่ได้ → ยอดทุกสารว่าง
// ใน stkSheet_ ส่วน if (add.length) { ... } ใช้โค้ดนี้แทนทั้งบล็อก:
//   var r0 = sh.getLastRow() + 1;
//   if (sh.getMaxRows() < r0 + add.length - 1) sh.insertRowsAfter(sh.getMaxRows(), r0 + add.length - 1 - sh.getMaxRows());
//   sh.getRange(r0, 3, add.length, 12).setNumberFormat('0.###');
//   sh.getRange(r0, 5, add.length, 1).setNumberFormat('@');
//   sh.getRange(r0, 15, add.length, 1).setNumberFormat('@');
//   sh.getRange(r0, 1, add.length, STK_H.length).setValues(add);
