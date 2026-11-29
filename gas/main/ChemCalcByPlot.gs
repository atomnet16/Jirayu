/**
 * ============================================================
 *  ChemCalcByPlot.gs  (v2 — MxId join + Auto Trigger)
 *  คำนวณปริมาณสารเคมีต่อแปลง โดยใช้น้ำเป็นตัวแบ่งสัดส่วน
 *  Sprayer APP Now · Mega Farm
 *
 *  หลักการ:
 *    SP-01.MxId → MX-01.ID  (tank-level link โดยตรง)
 *    WaterUsed = WaterBefore − WaterAfter  (หรือ WaterUsed)
 *
 *    สารเคมี/แปลง = สารเคมีรวม MX batch × (WaterUsed แปลงนั้น / Total Water ของ MX batch)
 *
 *  ข้าม records ที่:
 *    • ไม่มี MxId
 *    • WaterUsed = 0
 *    • MxId ไม่พบใน MX-01
 * ============================================================
 */

// ===== CONFIG =====
var CALC_CFG = {
  MX_SHEET     : 'MX-01',
  SP_SHEET     : 'SP-01',
  OUT_SHEET    : 'สรุปปริมาณสารเคมีรายแปลง',
  SEASON_START : '2026-01-01',
  TRIGGER_HOUR : 0,
  TRIGGER_NAME : 'calcChemByPlotAuto',
};

var MX_META_COLS = [
  'ID','Date','Time','Plot','Sprayer','Stage','Crop','Mixer',
  'Supervisor','Note','Water/Tank(L)','Total Water(L)',
  'WaterPerTank','TotalWater','Water per Tank','Total Water',
  'Action Day','Crop Period','Crop period','CreatedAt','UpdatedAt',
  'allChems','AllChems','Tank','Tanks','No. of Tanks','จำนวนถัง'
];

function calcChemByPlot() { _runCalc(true); }
function calcChemByPlotAuto() { _runCalc(false); }

function _runCalc(showUi) {
  var ui = showUi ? SpreadsheetApp.getUi() : null;
  function alert_(msg) { if (ui) ui.alert(msg); else Logger.log(msg); }
  try {
    var ss = SpreadsheetApp.openById('1j3KleOE--ZOJjK3I9PyXkyQj5_NJ3oQdJYzRmuzMKQU');
    var mxSheet = ss.getSheetByName(CALC_CFG.MX_SHEET);
    if (!mxSheet) { alert_('ไม่พบ Sheet ' + CALC_CFG.MX_SHEET); return; }
    var spSheet = ss.getSheetByName(CALC_CFG.SP_SHEET);
    if (!spSheet) { alert_('ไม่พบ Sheet ' + CALC_CFG.SP_SHEET); return; }

    var mxResult  = _parseMX01(mxSheet);
    var mxMap     = mxResult.mxMap;
    var chemNames = mxResult.chemNames;
    if (Object.keys(mxMap).length === 0) { alert_('ไม่พบข้อมูลใน MX-01'); return; }

    var spRows = _parseSP01(spSheet);
    if (spRows.length === 0) { alert_('ไม่พบข้อมูลใน SP-01'); return; }

    var plotMap  = {};
    var cntMatch = 0, cntNoMxId = 0, cntNoWater = 0, cntNoMxRec = 0;
    spRows.forEach(function(sp) {
      if (!sp.mxId)           { cntNoMxId++;  return; }
      var mx = mxMap[sp.mxId];
      if (!mx)                { cntNoMxRec++; return; }
      if (sp.waterUsed <= 0)  { cntNoWater++; return; }
      if (mx.totalWater <= 0) { cntNoWater++; return; }
      var ratio = sp.waterUsed / mx.totalWater;
      if (ratio > 1.05) ratio = 1;
      var key = sp.date + '|' + sp.plot;
      if (!plotMap[key]) plotMap[key] = { date: sp.date, plot: sp.plot, chems: {}, waterUsed: 0, mxIds: [] };
      var pg = plotMap[key];
      pg.waterUsed += sp.waterUsed;
      if (pg.mxIds.indexOf(sp.mxId) < 0) pg.mxIds.push(sp.mxId);
      chemNames.forEach(function(cn) {
        var qty = (mx.chems[cn] || 0) * ratio;
        if (qty > 0) pg.chems[cn] = (pg.chems[cn] || 0) + qty;
      });
      cntMatch++;
    });

    var results = Object.keys(plotMap).map(function(k) { return plotMap[k]; });
    results.sort(function(a, b) {
      if (a.date !== b.date) return a.date > b.date ? 1 : -1;
      return a.plot < b.plot ? -1 : 1;
    });

    _writeOutputSheet(ss, results, chemNames);

    alert_('คำนวณเสร็จ!\n' +
      'MX-01: ' + Object.keys(mxMap).length + ' records\n' +
      'SP-01: ' + spRows.length + ' records\n' +
      'Matched: ' + cntMatch + '\n' +
      'Date+Plot groups: ' + results.length + '\n' +
      (cntNoMxId  > 0 ? 'ไม่มี MxId (ข้าม): ' + cntNoMxId + '\n' : '') +
      (cntNoWater > 0 ? 'WaterUsed=0 (ข้าม): ' + cntNoWater + '\n' : '') +
      (cntNoMxRec > 0 ? 'MxId ไม่พบใน MX-01: ' + cntNoMxRec + '\n' : '') +
      '\nดูผลที่ชีต: ' + CALC_CFG.OUT_SHEET);
  } catch(e) {
    alert_('Error: ' + e.message + '\n' + e.stack);
  }
}

function _parseMX01(sheet) {
  var data = sheet.getDataRange().getValues();
  var headers = data[0].map(function(h) { return String(h).trim(); });
  var chemNames = headers.filter(function(h) { return h && MX_META_COLS.indexOf(h) < 0; });
  var idxId = headers.indexOf('ID');
  var idxDate = headers.indexOf('Date');
  var idxWTotal = _firstIdx(headers, ['Total Water(L)', 'TotalWater', 'Total Water']);
  var idxWTank  = _firstIdx(headers, ['Water/Tank(L)', 'WaterPerTank', 'Water per Tank']);
  var chemIdx = {};
  chemNames.forEach(function(cn) { chemIdx[cn] = headers.indexOf(cn); });
  var mxMap = {};
  for (var r = 1; r < data.length; r++) {
    var row  = data[r];
    var mxId = idxId >= 0 ? String(row[idxId] || '').trim() : '';
    if (!mxId) continue;
    var dk = _toDateKey(idxDate >= 0 ? row[idxDate] : null);
    if (!dk) continue;
    if (CALC_CFG.SEASON_START && dk < CALC_CFG.SEASON_START) continue;
    var totalWater = idxWTotal >= 0 ? _n(row[idxWTotal]) : 0;
    if (totalWater <= 0 && idxWTank >= 0) totalWater = _n(row[idxWTank]);
    var chems = {};
    chemNames.forEach(function(cn) {
      var v = chemIdx[cn] >= 0 ? _n(row[chemIdx[cn]]) : 0;
      if (v > 0 && v < 99999) chems[cn] = v;
    });
    mxMap[mxId] = { date: dk, totalWater: totalWater, chems: chems };
  }
  return { mxMap: mxMap, chemNames: chemNames };
}

function _parseSP01(sheet) {
  var data = sheet.getDataRange().getValues();
  var headers = data[0].map(function(h) { return String(h).trim(); });
  var idxDate   = _firstIdx(headers, ['Date', 'วันที่']);
  var idxPlot   = _firstIdx(headers, ['Plot', 'แปลง']);
  var idxMxId   = _firstIdx(headers, ['MxId', 'Linked MX']);
  var idxWBefore= _firstIdx(headers, ['WaterBefore', 'Water Before(L)']);
  var idxWAfter = _firstIdx(headers, ['WaterAfter',  'Water After(L)']);
  var idxWUsed  = _firstIdx(headers, ['WaterUsed', 'Water Used(L)']);
  var records = [];
  for (var r = 1; r < data.length; r++) {
    var row = data[r];
    var dk  = _toDateKey(idxDate >= 0 ? row[idxDate] : null);
    if (!dk) continue;
    if (CALC_CFG.SEASON_START && dk < CALC_CFG.SEASON_START) continue;
    var plot = idxPlot  >= 0 ? String(row[idxPlot]  || '').trim() : '';
    var mxId = idxMxId  >= 0 ? String(row[idxMxId]  || '').trim() : '';
    if (!plot) continue;
    var wb = idxWBefore >= 0 ? _n(row[idxWBefore]) : 0;
    var wa = idxWAfter  >= 0 ? _n(row[idxWAfter])  : 0;
    var waterUsed = (wb > 0 && wb > wa) ? (wb - wa) : 0;
    if (waterUsed <= 0 && idxWUsed >= 0) waterUsed = _n(row[idxWUsed]);
    records.push({ date: dk, plot: plot, mxId: mxId, waterUsed: waterUsed });
  }
  return records;
}

function _writeOutputSheet(ss, results, chemNames) {
  var sheet = ss.getSheetByName(CALC_CFG.OUT_SHEET);
  if (!sheet) sheet = ss.insertSheet(CALC_CFG.OUT_SHEET);
  sheet.clearContents();
  sheet.clearFormats();
  var headers = ['Date', 'Plot'].concat(chemNames);
  sheet.getRange(1, 1, 1, headers.length).setValues([headers])
    .setFontWeight('bold').setFontColor('#FFFFFF').setBackground('#1a6b3a')
    .setHorizontalAlignment('center').setVerticalAlignment('middle');
  sheet.setRowHeight(1, 36);
  sheet.setFrozenRows(1);
  sheet.setFrozenColumns(2);
  if (results.length === 0) {
    sheet.getRange(2, 1).setValue('ไม่มีข้อมูล (ตรวจสอบ MxId และ WaterUsed ใน SP-01)');
    return;
  }
  var rows = results.map(function(r) {
    var row = [r.date, r.plot];
    chemNames.forEach(function(cn) {
      var v = r.chems[cn];
      row.push((v && v > 0) ? Math.round(v * 10000) / 10000 : '');
    });
    return row;
  });
  sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
  sheet.getRange(2, 1, rows.length, 1).setNumberFormat('yyyy-MM-dd').setFontWeight('bold');
  if (chemNames.length > 0) sheet.getRange(2, 3, rows.length, chemNames.length).setNumberFormat('0.0000');
  sheet.setColumnWidth(1, 105);
  sheet.setColumnWidth(2, 150);
  for (var ci = 3; ci <= headers.length; ci++) sheet.setColumnWidth(ci, 95);
  var metaRow = rows.length + 3;
  sheet.getRange(metaRow, 1).setValue(
    'อัปเดต: ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm') +
    '  |  ' + results.length + ' Date+Plot groups  |  SP-01.MxId → MX-01 (water proportional)'
  ).setFontColor('#888888').setFontSize(8).setFontStyle('italic');
  SpreadsheetApp.flush();
}

function setupAutoTrigger() {
  _removeTriggerByName(CALC_CFG.TRIGGER_NAME);
  ScriptApp.newTrigger(CALC_CFG.TRIGGER_NAME).timeBased().everyDays(1).atHour(CALC_CFG.TRIGGER_HOUR).create();
  var msg = 'ตั้ง Auto Trigger สำเร็จ!\nรันทุกวัน เวลา ' + CALC_CFG.TRIGGER_HOUR + ':00 น.\nอัปเดตชีต: ' + CALC_CFG.OUT_SHEET;
  try { SpreadsheetApp.getUi().alert(msg); } catch(e) { Logger.log(msg); }
}

function removeAutoTrigger() {
  var removed = _removeTriggerByName(CALC_CFG.TRIGGER_NAME);
  var msg = removed ? 'ลบ Auto Trigger เรียบร้อย' : 'ไม่พบ Auto Trigger';
  try { SpreadsheetApp.getUi().alert(msg); } catch(e) { Logger.log(msg); }
}

function checkTriggerStatus() {
  var triggers = ScriptApp.getProjectTriggers().filter(function(t) { return t.getHandlerFunction() === CALC_CFG.TRIGGER_NAME; });
  var msg = triggers.length === 0
    ? 'ยังไม่มี Auto Trigger'
    : 'Auto Trigger ทำงานอยู่ (' + triggers.length + ')  รันทุกวัน ' + CALC_CFG.TRIGGER_HOUR + ':00 น.';
  try { SpreadsheetApp.getUi().alert(msg); } catch(e) { Logger.log(msg); }
}

function _removeTriggerByName(fnName) {
  var removed = false;
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === fnName) { ScriptApp.deleteTrigger(t); removed = true; }
  });
  return removed;
}

function _firstIdx(arr, names) {
  for (var i = 0; i < names.length; i++) { var idx = arr.indexOf(names[i]); if (idx >= 0) return idx; }
  return -1;
}

function _toDateKey(d) {
  if (!d) return '';
  if (d instanceof Date) {
    var yr = d.getFullYear();
    if (yr < 2020) return '';
    return yr + '-' + ('0'+(d.getMonth()+1)).slice(-2) + '-' + ('0'+d.getDate()).slice(-2);
  }
  var s = String(d).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  var m = s.match(/^(\d{1,2})([A-Za-z]{3})(\d{2,4})$/);
  if (m) {
    var mos = {jan:'01',feb:'02',mar:'03',apr:'04',may:'05',jun:'06',jul:'07',aug:'08',sep:'09',oct:'10',nov:'11',dec:'12'};
    var y2 = m[3].length===2?'20'+m[3]:m[3], m2 = mos[m[2].toLowerCase()];
    if (m2) return y2+'-'+m2+'-'+('0'+m[1]).slice(-2);
  }
  return '';
}

function _n(v) {
  if (typeof v==='number') return v;
  var n = parseFloat(String(v||'').replace(/,/g,''));
  return isNaN(n)?0:n;
}

function onOpen_ChemCalc() { addChemCalcMenu(SpreadsheetApp.getUi()); }

function addChemCalcMenu(ui) {
  ui.createMenu('Chem by Plot')
    .addItem('คำนวณสารเคมีต่อแปลง', 'calcChemByPlot')
    .addSeparator()
    .addItem('ตั้ง Auto Trigger (ทุกวัน เที่ยงคืน)', 'setupAutoTrigger')
    .addItem('ตรวจสอบสถานะ Trigger', 'checkTriggerStatus')
    .addItem('ลบ Auto Trigger', 'removeAutoTrigger')
    .addToUi();
}