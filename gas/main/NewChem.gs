// ═══ เพิ่มสารเคมีใหม่จากแอป (2026-12-26, GAS v75) — BACKUP ═══
// โค้ดนี้อยู่ท้าย Code.gs ของโปรเจกต์จริง "Chemical stock on real time" พร้อมการแก้ในโค้ดเดิม 3 จุด:
//  - doGet: if (action === 'addChem') return jsonpOk(cb, ncAdd_(p));   (ก่อน stockVer)
//  - stockForApp_: var reg = histReg_();  และแต่ละแถวเพิ่ม t: ประเภทจาก STOCK_INIT, mh: 1 ถ้ามีคอลัมน์ใน MX-01
//  - doUpdate: var ncK = ncKeep_(...) ไม่ล้าง/ไม่เขียนทับยอดของสารใหม่ที่เครื่องผู้แก้ยังไม่รู้จัก
// ═══ เพิ่มสารเคมีใหม่ (action=addChem) ═══
// rec = {rid,name,unit,type,qty,rate,by} · เติมเฉพาะส่วนที่ยังขาด จึงส่งซ้ำได้ถ้ารอบก่อนสะดุดกลางทาง
// ลำดับ: STOCK_INIT (ทะเบียน) → คอลัมน์ MX-01 → แถว STOCK → คาดการณ์ / Form Sprayer (สองแท็บท้ายพลาดได้ ไม่กระทบการเบิก)
// LD-01 งอกคอลัมน์เองตอนเบิกครั้งแรก (ld01EnsureChemCols) · ไม่แตะ DATA AN
var NC_UNITS = { 'Kg': 1, 'L': 1 };
var NC_TYPES = { 'Insecticide': 1, 'Herbicide': 1, 'Fungicide': 1, 'Fertilizer': 1, 'Adjuvant': 1 };
var NC_MAX_DAY = 10;   // กันลิงก์ถูกยิงจนคอลัมน์ล้น
function ncKey_(s) { return String(s === null || s === undefined ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase(); }
function ncNameErr_(n) {
  if (n.length < 2 || n.length > 40) return 'ชื่อสารต้องยาว 2–40 ตัวอักษร';
  if (!/^[A-Za-z0-9\u0E00-\u0E7F][A-Za-z0-9\u0E00-\u0E7F .,+\-\/%()]*$/.test(n)) return 'ชื่อสารมีอักขระที่ใช้ไม่ได้';
  if (/^[\d.,]+$/.test(n) || (n in {})) return 'ชื่อสารใช้ไม่ได้';
  if (/\((kg|l|g|ml|cc)\)$/i.test(n)) return 'ไม่ต้องใส่หน่วยในชื่อสาร';
  return '';
}
function ncNames_() { try { var a = JSON.parse(PropertiesService.getScriptProperties().getProperty('NC_NAMES') || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
/** แก้ใบ MX/LD จากเครื่องที่ยังไม่รู้จักสารใหม่ → คืน {คอลัมน์: ยอดเดิม} ที่ห้ามล้าง (เครื่องที่รู้จักแล้วส่งชื่อมาใน cx = ลบได้ปกติ) */
function ncKeep_(sheetName, payload, headers, old) {
  var out = {}; if (sheetName !== 'MX-01' && sheetName !== 'LD-01') return out;
  try {
    var cx = Array.isArray(payload.cx) ? payload.cx : [], ac = payload.allChems || {};
    ncNames_().forEach(function (n) {
      var c = headers.indexOf(n);
      if (c >= 0 && parseFloat(old[c]) > 0 && cx.indexOf(n) < 0 && !(parseFloat(ac[n]) > 0)) out[c] = old[c];
    });
  } catch (e) { Logger.log('ncKeep_: ' + e); }
  return out;
}
function ncFindRow_(sh, key, from) {
  var last = sh.getLastRow(); if (last < from) return 0;
  var v = sh.getRange(from, 1, last - from + 1, 1).getValues();
  for (var i = 0; i < v.length; i++) if (ncKey_(v[i][0]) === key) return i + from;
  return 0;
}
function ncAdd_(p) {
  var rec; try { rec = JSON.parse(String(p.rec || '')) || {}; } catch (e) { return { ok: false, error: 'ข้อมูลไม่ถูกต้อง' }; }
  var name = String(rec.name || '').replace(/\s+/g, ' ').trim(), unit = String(rec.unit || ''), type = String(rec.type || '');
  var qty = Number(rec.qty), rate = rec.rate === '' || rec.rate === null || rec.rate === undefined ? 0 : Number(rec.rate);
  var by = String(rec.by || '').trim().slice(0, 60), rid = String(rec.rid || '');
  var er = ncNameErr_(name); if (er) return { ok: false, error: er };
  if (NC_UNITS[unit] !== 1) return { ok: false, error: 'หน่วยต้องเป็น Kg หรือ L' };
  if (NC_TYPES[type] !== 1) return { ok: false, error: 'ประเภทไม่ถูกต้อง' };
  if (rec.qty === '' || rec.qty === null || !isFinite(qty) || qty < 0 || qty > 100000) return { ok: false, error: 'ปริมาณไม่ถูกต้อง' };
  if (!isFinite(rate) || rate < 0 || rate > 1000) return { ok: false, error: 'อัตราใช้/Ha ไม่ถูกต้อง' };
  if (!by) return { ok: false, error: 'ไม่มีชื่อผู้เพิ่ม' };
  if (!/^NC-[A-Z0-9]{3,12}$/.test(rid)) return { ok: false, error: 'ID ไม่ถูกต้อง' };
  var done = { ok: true, name: name, unit: unit, type: type, warn: [] }, key = ncKey_(name);
  var props = PropertiesService.getScriptProperties();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return { ok: false, error: 'ระบบกำลังบันทึกงานอื่น ลองใหม่อีกครั้ง' };
  try {
    if (props.getProperty('NC_LAST') === rid) { done.dup = true; return done; }
    var mx = SS.getSheetByName('MX-01'), si = SS.getSheetByName('STOCK_INIT'), st = SS.getSheetByName(STK_SHEET), ld = SS.getSheetByName('LD-01');
    if (!mx || !si || !st) return { ok: false, error: 'ไม่พบแท็บ MX-01 / STOCK_INIT / STOCK' };
    var head = function (sh) { return sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (x) { return String(x).trim(); }); };
    var mh = head(mx), a = mh.indexOf('CreatedAt'), b = mh.indexOf('UpdatedAt');
    if (a < 0 || b <= a) return { ok: false, error: 'หัวคอลัมน์ MX-01 ไม่ตรง — ยังไม่ได้เพิ่ม' };
    // ชื่อซ้ำ: ถ้ามีวันที่นับแล้ว = มีสารนี้อยู่จริง · ถ้ายังไม่มี = รอบก่อนสะดุด ทำต่อให้จบ (ต้องสะกดตรงกัน)
    var sr = ncFindRow_(st, key, 2);
    if (sr && String(st.getRange(sr, 5).getValue()).trim() !== '') return { ok: false, error: 'มีสาร "' + String(st.getRange(sr, 1).getValue()) + '" อยู่แล้ว' };
    var ir = ncFindRow_(si, key, 2), same = function (x) { return String(x).trim() === name; };
    if ((sr && !same(st.getRange(sr, 1).getValue())) || (ir && !same(si.getRange(ir, 1).getValue()))) return { ok: false, error: 'มีชื่อคล้ายกันอยู่แล้ว (ต่างแค่ตัวพิมพ์/ช่องว่าง)' };
    var mk = -1; mh.forEach(function (h, i) { if (ncKey_(h) === key) mk = i; });
    if (mk >= 0 && (mk <= a || mk >= b || mh[mk] !== name)) return { ok: false, error: 'ชื่อนี้ซ้ำกับหัวคอลัมน์ใน MX-01' };
    if (ld && head(ld).some(function (h) { return ncKey_(h) === key && h !== name; })) return { ok: false, error: 'ชื่อนี้ซ้ำกับหัวคอลัมน์ใน LD-01' };
    if (typeof LD01_META !== 'undefined' && LD01_META.some(function (h) { return ncKey_(h) === key; })) return { ok: false, error: 'ชื่อนี้ใช้ไม่ได้' };
    // ระบบเดิมจับคู่คอลัมน์โดยตัดวงเล็บท้ายชื่อ เช่น "X (Green)" = "X (Red)" → ถ้ายอมให้ซ้ำ ยอดเบิกจะไปลงสารเดิม
    var nn = stkNorm_(name), clash = mh.concat(st.getRange(2, 1, Math.max(st.getLastRow() - 1, 1), 1).getValues().map(function (r) { return String(r[0]).trim(); }), ld ? head(ld) : [])
      .filter(function (h) { return h && h !== name && stkNorm_(h) === nn; })[0];
    if (clash) return { ok: false, error: 'ชื่อซ้ำกับ "' + clash + '" (ระบบไม่นับวงเล็บท้ายชื่อ) — ใช้ชื่อที่ต่างกันก่อนวงเล็บ' };
    var day = Utilities.formatDate(new Date(), stkTz_(), 'yyyy-MM-dd'), cnt = String(props.getProperty('NC_DAY') || '').split('|');
    var used = cnt[0] === day ? (parseInt(cnt[1], 10) || 0) : 0;
    if (used >= NC_MAX_DAY) return { ok: false, error: 'วันนี้เพิ่มสารครบ ' + NC_MAX_DAY + ' ชนิดแล้ว' };
    props.setProperty('NC_DAY', day + '|' + (used + 1));
    var reg = ncNames_(); if (reg.indexOf(name) < 0) { reg.push(name); props.setProperty('NC_NAMES', JSON.stringify(reg)); }

    // 1) ทะเบียนสาร — '@' ก่อนใส่ชื่อ กัน Sheets แปลงชื่อแบบ 15-15-15 เป็นวันที่
    if (!ir) {
      ir = si.getLastRow() + 1;
      if (si.getMaxRows() < ir) si.insertRowsAfter(si.getMaxRows(), 1);
    }
    si.getRange(ir, 1).setNumberFormat('@').setValue(name).setNote('เพิ่มจากแอป ' + Utilities.formatDate(new Date(), stkTz_(), 'yyyy-MM-dd HH:mm') + ' โดย ' + by);
    si.getRange(ir, 2).setValue(unit);
    si.getRange(ir, 12).setNumberFormat('@').setValue(name);
    si.getRange(ir, 14).setValue(type);
    // 2) MX-01: แทรกก่อน UpdatedAt
    if (mk < 0) {
      mx.insertColumnBefore(b + 1);
      mx.getRange(1, b + 1).setNumberFormat('@').setValue(name).setBackground('#1a3d26').setFontColor('#3DDB72').setFontWeight('bold');
    }
    SpreadsheetApp.flush();
    // 3) STOCK: stkSheet_ เติมแถวของสารใหม่ให้ (จัดรูปแบบเฉพาะแถวใหม่) แล้วใส่ยอดนับตั้งต้น · วันที่นับใส่ท้ายสุด = เสร็จ
    stkSheet_();
    sr = ncFindRow_(st, key, 2);
    if (!sr) return { ok: false, error: 'เพิ่มแถวใน STOCK ไม่สำเร็จ — กดบันทึกอีกครั้ง' };
    st.getRange(sr, 1).setNumberFormat('@').setValue(name);
    st.getRange(sr, 2, 1, 3).setValues([[unit, qty, 0]]);
    var rc = stkRateCol_(st); if (rc && rate > 0) st.getRange(sr, rc).setValue(rate);
    st.getRange(sr, 5).setNumberFormat('@').setValue(Utilities.formatDate(new Date(), stkTz_(), 'yyyy-MM-dd HH:mm'));
    SpreadsheetApp.flush();
    props.setProperty('NC_LAST', rid);
    // 4) แท็บประกอบ
    try { ncForecast_(name, key, type); } catch (e) { done.warn.push('คาดการณ์สั่งสาร'); Logger.log('ncForecast_: ' + e); }
    try { ncFormSprayer_(name, key); } catch (e) { done.warn.push('Form Sprayer'); Logger.log('ncFormSprayer_: ' + e); }
    SpreadsheetApp.flush();
    stkBump_();
  } finally { lock.releaseLock(); }
  try { stockLogNewRounds_(); } catch (e) { Logger.log('nc log round: ' + e); }
  return done;
}
function ncForecast_(name, key, type) {
  var sh = SS.getSheetByName('คาดการณ์สั่งสาร'); if (!sh || ncFindRow_(sh, key, 12)) return;
  var v = sh.getRange(12, 1, sh.getLastRow() - 11, 1).getValues(), r = 11;
  while (r - 11 < v.length && String(v[r - 11][0]).trim() !== '') r++;
  if (r < 12) throw new Error('ไม่พบแถวสาร');
  sh.insertRowAfter(r);
  sh.getRange(r, 1, 1, 21).copyTo(sh.getRange(r + 1, 1, 1, 21));
  sh.getRange(r + 1, 1).setNumberFormat('@').setValue(name);
  sh.getRange(r + 1, 3).setValue(type);
  sh.getRange(r + 1, 5).clearContent(); sh.getRange(r + 1, 9).clearContent();   // จำนวนครั้ง = ผู้ใช้กรอก
  sh.getRange(r + 1, 18).setValue(0); sh.getRange(r + 1, 20).setValue(0);
}
function ncFormSprayer_(name, key) {
  var sh = SS.getSheetByName('Form Sprayer'); if (!sh) return;
  var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(ncKey_);
  if (h.indexOf(key) >= 0) return;
  var c = h.length, f = sh.getRange(2, c).getFormula(), L = fsColLetter_(c);
  if (c < 8 || f.indexOf('MATCH(' + L + '$1') < 0) throw new Error('สูตรคอลัมน์ท้ายไม่ตรง');
  if (sh.getMaxColumns() <= c) sh.insertColumnAfter(c);
  sh.getRange(1, c).copyTo(sh.getRange(1, c + 1));
  sh.getRange(1, c + 1).setNumberFormat('@').setValue(name);
  sh.getRange(2, c + 1).setFormula(f.split('MATCH(' + L + '$1').join('MATCH(' + fsColLetter_(c + 1) + '$1'));
}
