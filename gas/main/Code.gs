var SR_LAST_ERR_ = '';
function aaRunSlim2() { slimFormSprayer2(); }
function aaRunSlim() { slimFormSprayer(); }
function aaRunFix() { addChemsAndRebuild(); }
// ═══════════════════════════════════════════════════════════════════
//  Chem Control · Mega Farm — Google Apps Script
//  Sheets: CR-01 | MX-01 | SP-01 | ST-01 | RT-01 | STOCK_INIT
//  Actions: getAll | append | appendMany | update | delete
// ═══════════════════════════════════════════════════════════════════
//
//  PATCH v4 (2026-08-06)
//  [1] action:'update' runs WITHOUT LockService.
//      Root cause of "edit reverts": appendMany (every 20s from every
//      device) held the script lock >15s, so every update POST was
//      rejected with 'busy'. cloudWrite is fire-and-forget no-cors, so
//      the app never noticed and the edit was silently lost.
//  [2] appendMany is INSERT-ONLY for existing IDs. It never touches a
//      row that already exists -> a stale device can no longer push old
//      values back over an edit. Real edits must use action:'update'.
//  [3] Heavy recalcs (StockInit / MXStages) only run when rows were
//      actually added, so the lock is released quickly.
//  [4] TIME COLUMN FIX. Sheets stores a pure time (08:14) as a Date on
//      1899-12-30. sheetToObjects formatted every Date as 'yyyy-MM-dd',
//      so Time/TStart/TEnd came back as the string "1899-12-30" and the
//      app then wrote that garbage back. Now formatted as 'HH:mm', and
//      normTime() blocks any non-HH:MM value from being written.
// ═══════════════════════════════════════════════════════════════════

var SS = SpreadsheetApp.openById('1j3KleOE--ZOJjK3I9PyXkyQj5_NJ3oQdJYzRmuzMKQU');

// -- Sheet column definitions ----------------------------------------
var SCHEMA = {
  'CR-01': ['ID','Date','Requester','Approver','Chemicals','Note','CreatedAt','UpdatedAt'],
  'LD-01': ['ID','Date','Time','LoadedBy','Truck','Season','Note','CreatedAt','UpdatedAt'],
  'MX-01': ['ID','Date','Time','Mixer','Plot','Sprayer',
             'WaterPerTank','TotalWater','SprayType','CropType','Season','Note','CreatedAt','UpdatedAt'],
  'SP-01': ['ID','Date','TStart','TEnd','Hrs','HaH','Operator',
             'Plot','Area','Weather','Wind','MxId',
             'WaterBefore','WaterAfter','WaterUsed','ChemDelivered','Note','CreatedAt','UpdatedAt'],
  'ST-01': ['ID','Date','Ref','Receiver','Approver','Chemicals','Note','CreatedAt','UpdatedAt'],
  'RT-01': ['ID','Date','Reason','ReturnedBy','Receiver','Chemicals','Note','CreatedAt','UpdatedAt']
};

// -- Spray type classification (priority: Burn down > Pre-emergence > Post-emergence > Insecticide) --
var SPRAY_TYPE_RULES_GAS = [
  {label:'Burn down',     chems:['Glyphosate','Glufosinate','2,4-D','Fluazifop']},
  {label:'Pre-emergence', chems:['Dual Gold','Pendimethalin','Acetochlor']},
  {label:'Post-emergence',chems:['Clio Pro','Atrazine','Nicosulfuron (Green)','Fomesafen (Flex)','Fomesafen (Farma)']},
  {label:'Insecticide',   chems:['Emamecthrin','Belt','Lufenuron','Fipronil','Altacor','Profenofos','Eforia','Amrarar','Spirotetramat','Chlorfenapyr','Bifentrin (Talstar)','Methomyl']}
];
function computeSprayType(allChems) {
  if (!allChems || typeof allChems !== 'object') return '';
  var chemNames = Object.keys(allChems).filter(function(k){ return parseFloat(allChems[k]) > 0; });
  for (var i = 0; i < SPRAY_TYPE_RULES_GAS.length; i++) {
    var rule = SPRAY_TYPE_RULES_GAS[i];
    if (rule.chems.some(function(c){ return chemNames.indexOf(c) >= 0; })) return rule.label;
  }
  return '';
}

// -- Corn growth stage (write Stage column in MX-01) -----------------
var STAGE_TABLE_GAS = [['Planting',0],['VE',4],['V1',7],['V2',10],['V3',13],['V4',16],['V5',19],['V6',22],['V7',25],['V8',28],['V9',31],['V10',33],['V11',36],['V12',39],['V13',42],['V14',45],['V15',48],['R1',51],['R2',60],['R3',70],['R4',80],['R5',90],['R6',105]];
function stageFromDaysGAS(d) {
  if (d == null || d < 0) return '';
  var s = STAGE_TABLE_GAS[0][0];
  for (var i = 0; i < STAGE_TABLE_GAS.length; i++) { if (d >= STAGE_TABLE_GAS[i][1]) s = STAGE_TABLE_GAS[i][0]; else break; }
  return s;
}
function updateMXStages() {
  var sh = SS.getSheetByName('MX-01');
  if (!sh) return;
  var tz = Session.getScriptTimeZone();
  var lastCol = sh.getLastColumn();
  var headers = sh.getRange(1,1,1,lastCol).getValues()[0].map(function(h){ return String(h).trim(); });
  var iStage = headers.indexOf('Stage');
  if (iStage < 0) {
    sh.getRange(1, lastCol+1).setValue('Stage')
      .setBackground('#1a3d26').setFontColor('#3DDB72').setFontWeight('bold');
    headers.push('Stage'); iStage = headers.length - 1;
  }
  var data = sh.getDataRange().getValues();
  if (data.length < 2) return;
  var iDate = headers.indexOf('Date'), iPlot = headers.indexOf('Plot'), iType = headers.indexOf('SprayType');
  if (iDate < 0 || iPlot < 0) return;
  var anchorChems = {};
  SPRAY_TYPE_RULES_GAS.forEach(function(rule){
    if (rule.label === 'Burn down' || rule.label === 'Pre-emergence')
      rule.chems.forEach(function(c){ anchorChems[c] = rule.label; });
  });
  function normDate(v){
    if (v instanceof Date && !isNaN(v)) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
    return String(v||'').substring(0,10);
  }
  function rowType(row){
    if (iType >= 0) { var t = String(row[iType]||'').trim(); if (t) return t; }
    var ac = {};
    headers.forEach(function(h,ci){ var v = parseFloat(row[ci]); if (!isNaN(v) && v>0 && anchorChems[h] !== undefined) ac[h] = v; });
    return computeSprayType(ac);
  }
  var anchorsByPlot = {};
  for (var i = 1; i < data.length; i++) {
    var plot = String(data[i][iPlot]||'').trim(), d = normDate(data[i][iDate]);
    if (!plot || !d) continue;
    var t = rowType(data[i]);
    if (t === 'Burn down' || t === 'Pre-emergence') {
      if (!anchorsByPlot[plot]) anchorsByPlot[plot] = [];
      anchorsByPlot[plot].push(d);
    }
  }
  Object.keys(anchorsByPlot).forEach(function(p){ anchorsByPlot[p].sort(); });
  var out = [];
  for (var j = 1; j < data.length; j++) {
    var plot2 = String(data[j][iPlot]||'').trim(), d2 = normDate(data[j][iDate]), stage = '';
    if (plot2 && d2 && anchorsByPlot[plot2]) {
      var best = null;
      anchorsByPlot[plot2].forEach(function(a){ if (a <= d2 && (best === null || a > best)) best = a; });
      if (best) {
        var diff = Math.round((new Date(d2+'T00:00:00') - new Date(best+'T00:00:00'))/86400000);
        stage = stageFromDaysGAS(diff);
      }
    }
    out.push([stage]);
  }
  if (out.length) sh.getRange(2, iStage+1, out.length, 1).setValues(out);
}
// -- TankNo: หมายเลขถังผสมรายวัน แยกตาม Sprayer ------------------------
// นับใหม่ทุกวัน แยกตาม Sprayer -> ถังที่ 1, 2, 3 ...
// ลำดับในกลุ่ม: Time (ถ้ามีเวลาจริง) -> CreatedAt -> ลำดับแถวในชีต
function updateMXTankNo() {
  var sh = SS.getSheetByName('MX-01');
  if (!sh) return;
  var tz = Session.getScriptTimeZone();
  var lastCol = sh.getLastColumn();
  var headers = sh.getRange(1,1,1,lastCol).getValues()[0].map(function(h){ return String(h).trim(); });
  var iTank = headers.indexOf('TankNo');
  if (iTank < 0) {
    sh.getRange(1, lastCol+1).setValue('TankNo')
      .setBackground('#1a3d26').setFontColor('#3DDB72').setFontWeight('bold');
    headers.push('TankNo'); iTank = headers.length - 1;
  }
  var data = sh.getDataRange().getValues();
  if (data.length < 2) return;
  var iDate = headers.indexOf('Date'),
      iSpr  = headers.indexOf('Sprayer'),
      iTime = headers.indexOf('Time'),
      iCrt  = headers.indexOf('CreatedAt');
  if (iDate < 0 || iSpr < 0) return;

  function normDate(v){
    if (v instanceof Date && !isNaN(v)) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
    return String(v||'').substring(0,10);
  }
  // นาทีตั้งแต่เที่ยงคืน - คืน -1 ถ้าไม่มีเวลาจริง (ว่าง / 1899-12-30 / 00:00)
  function minOfDay(v){
    if (v instanceof Date && !isNaN(v)) {
      var mm = v.getHours()*60 + v.getMinutes();
      return mm > 0 ? mm : -1;
    }
    var s = String(v||'').trim();
    var p = s.indexOf(':');
    if (p < 1) return -1;
    var hh = parseInt(s.substring(0,p),10), mi = parseInt(s.substring(p+1,p+3),10);
    if (isNaN(hh) || isNaN(mi)) return -1;
    var t = hh*60 + mi;
    return t > 0 ? t : -1;
  }

  var groups = {};
  for (var i = 1; i < data.length; i++) {
    if (!String(data[i][0]||'').trim()) continue;   // ข้ามแถวว่าง (ไม่มี ID)
    var d = normDate(data[i][iDate]);
    var s = String(data[i][iSpr]||'').trim();
    if (!d || !s) continue;                         // ไม่มีวันที่/Sprayer -> เว้นว่าง
    var key = d + '|' + s;
    if (!groups[key]) groups[key] = [];
    groups[key].push({
      row: i,
      t: iTime >= 0 ? minOfDay(data[i][iTime]) : -1,
      c: iCrt  >= 0 ? tsMs(data[i][iCrt]) : 0
    });
  }

  var nums = {};
  Object.keys(groups).forEach(function(key){
    groups[key].sort(function(a,b){
      if (a.t !== b.t) { if (a.t < 0) return 1; if (b.t < 0) return -1; return a.t - b.t; }
      if (a.c !== b.c) return a.c - b.c;
      return a.row - b.row;
    });
    groups[key].forEach(function(item, idx){ nums[item.row] = idx + 1; });
  });

  var out2 = [];
  for (var j = 1; j < data.length; j++) out2.push([nums[j] || '']);
  if (out2.length) sh.getRange(2, iTank+1, out2.length, 1).setValues(out2);
}


// -- Field value lookup ----------------------------------------------
// normTime blocks junk like "1899-12-30" from being written to a time column
function normTime(v) {
  var s = String(v == null ? '' : v).trim();
  return /^\d{1,2}:\d{2}/.test(s) ? s : '';
}
function getFieldValue(header, d) {
  var j = function(v) { return (v && typeof v === 'object') ? JSON.stringify(v) : (v !== undefined && v !== null ? String(v) : ''); };
  var map = {
    'ID':              d.id            || '',
    'Date':            d.date          || '',
    'Time':            normTime(d.time),
    'TStart':          normTime(d.tStart),
    'TEnd':            normTime(d.tEnd),
    'Hrs':             d.hrs           || '',
    'HaH':             d.haH           || '',
    'Mixer':           d.mixer         || '',
    'LoadedBy':       d.loadedBy      || '',
    'Truck':          d.truck         || '',
    'Supervisor':      d.supervisor    || '',
    'Operator':        d.operator      || '',
    'Plot':            d.plot          || '',
    'Sprayer':         d.sprayer       || '',
    'Area':            d.area          || '',
    'Weather':         d.weather       || '',
    'Wind':            d.wind          || '',
    'MxId':            d.mxId          || '',
    'WaterPerTank':    d.waterPerTank  || 0,
    'TotalWater':      d.totalWater    || 0,
    'SprayType':       d.allChems ? computeSprayType(d.allChems) : (d.sprayType || ''),
    'CropType':        d.cropType  || '',
    'Season':          d.season    || '',
    'WaterBefore':     d.waterBefore   || 0,
    'WaterAfter':      d.waterAfter    || 0,
    'WaterUsed':       d.waterUsed     || 0,
    'Water/Tank(L)':   d.waterPerTank  || 0,
    'Total Water(L)':  d.totalWater    || 0,
    'Water Used(L)':   d.waterUsed     || 0,
    'Area(ha)':        d.area          || '',
    'ChemDelivered':   j(d.chemDelivered),
    'Chemicals':       j(d.chemicals),
    'Requester':       d.requester     || '',
    'Approver':        d.approver      || '',
    'Receiver':        d.receiver      || '',
    'ReturnedBy':      d.returnedBy    || '',
    'Reason':          d.reason        || '',
    'Ref':             d.ref           || '',
    'Note':            d.note          || '',
    'CreatedAt':       d.createdAt     || '',
    'UpdatedAt':       d.updatedAt     || ''
  };
  return map.hasOwnProperty(header) ? map[header] : '';
}

// -- Row builder -----------------------------------------------------
function buildRow(sheetName, d, headers) {
  var h = (headers && headers.length > 0) ? headers : (SCHEMA[sheetName] || []);
  if (!h.length) return [];
  var hasChemicalsCol = h.indexOf('Chemicals') >= 0;
  var chemSheets = { 'CR-01': true, 'ST-01': true, 'RT-01': true };
  var j = function(v) { return (v && typeof v === 'object') ? JSON.stringify(v) : (v !== undefined && v !== null ? String(v) : ''); };
  return h.map(function(header) {
    if (header === 'Note' && !hasChemicalsCol && chemSheets[sheetName]) {
      return d.chemicals && d.chemicals.length ? j(d.chemicals) : (d.note || '');
    }
    return getFieldValue(header, d);
  });
}

// -- Write allChems to individual columns in MX-01 ------------------
function appendChemicals(sh, rowNum, allChems) {
  if (!allChems || typeof allChems !== 'object') return;
  var keys = Object.keys(allChems);
  if (keys.length === 0) return;
  var headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  function norm(s){ return String(s).replace(/\s*\([A-Za-z]+\)\s*$/, '').replace(/\s+/g,' ').trim().toLowerCase(); }
  var headerIdx = {};
  headers.forEach(function(h, i){ var n = norm(h); if (n && !(n in headerIdx)) headerIdx[n] = i; });
  keys.forEach(function(chemName) {
    var val = parseFloat(allChems[chemName]);
    if (isNaN(val) || val <= 0) return;
    var colIdx = headers.indexOf(chemName);
    if (colIdx < 0) {
      var nIdx = headerIdx[norm(chemName)];
      if (nIdx !== undefined) colIdx = nIdx;
    }
    if (colIdx >= 0) sh.getRange(rowNum, colIdx + 1).setValue(val);
  });
}

// -- SP-01 Summary Sheet ---------------------------------------------
function updateSPSummary() {
  var spSh = SS.getSheetByName('SP-01');
  if (!spSh) return;
  var data = spSh.getDataRange().getValues();
  if (data.length < 2) return;
  var headers = data[0].map(function(h){ return String(h).trim(); });
  var iDate = headers.indexOf('Date');
  var iPlot = headers.indexOf('Plot');
  var iArea = headers.indexOf('Area');
  var iOp   = headers.indexOf('Operator');
  var iHrs  = headers.indexOf('Hrs');
  var rows = data.slice(1).filter(function(r){ return r[0]; }).map(function(r){
    var rawDate = r[iDate] || '';
    var dateStr = rawDate instanceof Date
      ? Utilities.formatDate(rawDate, Session.getScriptTimeZone(), 'yyyy-MM-dd')
      : String(rawDate).substring(0, 10);
    return [dateStr, r[iPlot]||'', r[iOp]||'', parseFloat(r[iArea])||0, parseFloat(r[iHrs])||0];
  });
  rows.sort(function(a,b){ return b[0]>a[0]?1:b[0]<a[0]?-1:0; });
  var sumSh = SS.getSheetByName('สรุป SP-01');
  if (!sumSh) { sumSh = SS.insertSheet('สรุป SP-01'); } else { sumSh.clearContents(); }
  sumSh.getRange(1,1,1,5).setValues([['วันที่','แปลง','Operator','พื้นที่ (Ha)','ชั่วโมง (Hr)']])
    .setBackground('#1a3d26').setFontColor('#3DDB72').setFontWeight('bold');
  sumSh.setFrozenRows(1);
  if (rows.length > 0) {
    sumSh.getRange(2,1,rows.length,5).setValues(rows);
    for (var i=0;i<rows.length;i++) sumSh.getRange(i+2,1,1,5).setBackground(i%2===0?'#f4f8f5':'#ffffff');
  }
  var totRow = rows.length+2;
  sumSh.getRange(totRow,1,1,5).setValues([['รวม','','',
    rows.reduce(function(s,r){return s+r[3];},0),
    rows.reduce(function(s,r){return s+r[4];},0)]])
    .setBackground('#d4e4da').setFontWeight('bold');
  [100,120,100,110,110].forEach(function(w,i){ sumSh.setColumnWidth(i+1,w); });
}

// -- Deleted IDs -----------------------------------------------------
function getDeletedIds() {
  var sh = SS.getSheetByName('DELETED');
  if (!sh) return [];
  var vals = sh.getDataRange().getValues();
  if (vals.length < 2) return [];
  return vals.slice(1).map(function(r){ return String(r[0]); }).filter(Boolean);
}
function logDelete(id) {
  var sh = SS.getSheetByName('DELETED');
  if (!sh) {
    sh = SS.insertSheet('DELETED');
    sh.getRange(1,1,1,2).setValues([['ID','DeletedAt']]);
    sh.getRange(1,1,1,2).setBackground('#3d1a1a').setFontColor('#ff6666').setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  var existing = sh.getDataRange().getValues().slice(1).map(function(r){ return String(r[0]); });
  if (existing.indexOf(String(id)) < 0) sh.appendRow([String(id), new Date().toISOString()]);
}

// -- Ensure sheet exists ---------------------------------------------
function ensureSheet(name) {
  var sh = SS.getSheetByName(name);
  if (!sh) {
    sh = SS.insertSheet(name);
    var cols = SCHEMA[name] || ['ID'];
    sh.getRange(1,1,1,cols.length).setValues([cols])
      .setBackground('#1a3d26').setFontColor('#3DDB72').setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

// -- Ensure UpdatedAt column exists ----------------------------------
function ensureUpdatedAtCol(sh) {
  var lastCol = sh.getLastColumn();
  if (lastCol < 1) return;
  var headers = sh.getRange(1,1,1,lastCol).getValues()[0].map(function(h){ return String(h).trim(); });
  if (headers.indexOf('UpdatedAt') < 0) {
    sh.getRange(1, lastCol+1).setValue('UpdatedAt')
      .setBackground('#1a3d26').setFontColor('#3DDB72').setFontWeight('bold');
  }
}

// -- Run once: backfill UpdatedAt for old rows that are empty --------
function backfillUpdatedAt() {
  var sheets = ['CR-01','MX-01','SP-01','ST-01','RT-01'];
  var totalFilled = 0;
  sheets.forEach(function(name){
    var sh = SS.getSheetByName(name);
    if (!sh) return;
    ensureUpdatedAtCol(sh);
    var data = sh.getDataRange().getValues();
    if (data.length < 2) return;
    var headers = data[0].map(function(h){ return String(h).trim(); });
    var iU = headers.indexOf('UpdatedAt'), iC = headers.indexOf('CreatedAt');
    if (iU < 0) return;
    var filled = 0;
    for (var i = 1; i < data.length; i++) {
      if (!String(data[i][0]||'').trim()) continue;
      var cur = data[i][iU];
      var curStr = (cur instanceof Date) ? '' : String(cur||'').trim();
      if (curStr && /T.*Z$/.test(curStr)) continue;
      var ms = tsMs(cur) || (iC>=0 ? tsMs(data[i][iC]) : 0) || Date.now();
      sh.getRange(i+1, iU+1).setValue(new Date(ms).toISOString());
      filled++;
    }
    totalFilled += filled;
  });
  SpreadsheetApp.getActive().toast('backfill UpdatedAt: filled '+totalFilled+' rows', 'backfillUpdatedAt', 8);
  Logger.log('backfillUpdatedAt filled: '+totalFilled);
}

// -- Ensure water columns --------------------------------------------
function ensureWaterCols(sh, sheetName) {
  var lastCol = sh.getLastColumn();
  if (lastCol < 1) return;
  var headers = sh.getRange(1,1,1,lastCol).getValues()[0].map(function(h){ return String(h).trim(); });
  var pairs = sheetName === 'SP-01'
    ? [['MxId',''],['WaterBefore',''],['WaterAfter',''],['WaterUsed','Water Used(L)'],['ChemDelivered','']]
    : [['WaterPerTank','Water/Tank(L)'],['TotalWater','Total Water(L)']];
  var toAdd = [];
  pairs.forEach(function(pr){
    if (headers.indexOf(pr[0])<0 && (!pr[1]||headers.indexOf(pr[1])<0)) toAdd.push(pr[0]);
  });
  if (toAdd.length) {
    sh.getRange(1,sh.getLastColumn()+1,1,toAdd.length).setValues([toAdd])
      .setBackground('#1a3d26').setFontColor('#3DDB72').setFontWeight('bold');
  }
}

// -- Read sheet as objects -------------------------------------------
// Sheets stores a pure time (08:14) as a Date based on 1899-12-30.
// Formatting those as 'yyyy-MM-dd' produced the string "1899-12-30".
var TIME_COLS = {'Time':1,'TStart':1,'TEnd':1};
function sheetToObjects(name) {
  var sh = SS.getSheetByName(name);
  if (!sh) return [];
  var data = sh.getDataRange().getValues();
  if (data.length < 2) return [];
  var headers = data[0].map(function(h){ return String(h).trim(); });
  var tz = Session.getScriptTimeZone();
  return data.slice(1).map(function(row){
    var obj = {};
    headers.forEach(function(h,i){
      var v = row[i];
      if (v instanceof Date && !isNaN(v)) {
        obj[h] = (TIME_COLS[h] || v.getFullYear() < 1901)
          ? Utilities.formatDate(v, tz, 'HH:mm')
          : Utilities.formatDate(v, tz, 'yyyy-MM-dd');
      } else {
        obj[h] = v;
      }
    });
    return obj;
  }).filter(function(r){ return r.ID || r.id; });
}

// -- JSONP helpers ---------------------------------------------------
function jsonpOk(callback, payload) {
  return ContentService.createTextOutput(callback+'('+JSON.stringify(payload)+')')
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}
function jsonpErr(callback, msg) { return jsonpOk(callback,{ok:false,error:msg}); }

// ===================================================================
//  STOCK_INIT
// ===================================================================

var STOCK_INIT_SHEET = 'STOCK_INIT';

function getStockInit() {
  var sh = SS.getSheetByName(STOCK_INIT_SHEET);
  if (!sh) return [];
  var data = sh.getDataRange().getValues();
  if (data.length < 2) return [];
  var tz = Session.getScriptTimeZone();
  var H = data[0].map(function(x){ return String(x).trim(); });
  function col(name, fallback){ var i = H.indexOf(name); return i>=0 ? i : fallback; }
  function num(v){ return parseFloat(String(v).replace(/,/g,'')) || 0; }
  var iChem = col('Chemical',0), iUnit = col('Unit',1), iQty = col('SnapQty',2), iDate = col('SnapDate',3);
  var iRate = col('Rate / Ha',-1), iRemainHa = col('Remain (Ha)',-1);
  var out = [];
  for (var i = 1; i < data.length; i++) {
    var r = data[i];
    var chem = String(r[iChem]||'').trim();
    if (!chem) continue;
    var sd = r[iDate];
    if (sd instanceof Date && !isNaN(sd)) sd = Utilities.formatDate(sd,tz,'yyyy-MM-dd');
    else sd = String(sd||'').substring(0,10);
    out.push({
      chemical: chem,
      unit:     String(r[iUnit]||'').trim(),
      snapQty:  num(r[iQty]),
      snapDate: sd,
      rate:     iRate>=0     ? num(r[iRate])     : 0,
      remainHa: iRemainHa>=0 ? num(r[iRemainHa]) : 0
    });
  }
  return out;
}

function updateStockInitCalc() {
  var sh = SS.getSheetByName(STOCK_INIT_SHEET);
  if (!sh) return;
  var data = sh.getDataRange().getValues();
  if (data.length < 2) return;
  var tz = Session.getScriptTimeZone();
  var crSh = SS.getSheetByName('CR-01');
  var crRows = crSh ? crSh.getDataRange().getValues() : [];
  var crList = [];
  if (crRows.length > 1) {
    var h = crRows[0].map(function(x){ return String(x).trim(); });
    var iDate = h.indexOf('Date');
    var iChem = h.indexOf('Chemicals'); if (iChem<0) iChem = h.indexOf('Note');
    for (var i = 1; i < crRows.length; i++) {
      var rr = crRows[i];
      var d = rr[iDate];
      if (d instanceof Date && !isNaN(d)) d = Utilities.formatDate(d,tz,'yyyy-MM-dd');
      else d = String(d||'').substring(0,10);
      var chems = [];
      try { var p=JSON.parse(rr[iChem]); if(Array.isArray(p)) chems=p; } catch(e){}
      crList.push({date:d, chems:chems});
    }
  }
  for (var j = 1; j < data.length; j++) {
    var chem = String(data[j][0]||'').trim();
    if (!chem) continue;
    var snapQty = parseFloat(data[j][2])||0;
    var sd = data[j][3];
    if (sd instanceof Date && !isNaN(sd)) sd = Utilities.formatDate(sd,tz,'yyyy-MM-dd');
    else sd = String(sd||'').substring(0,10);
    var issued = 0;
    crList.forEach(function(cr){
      if (sd && cr.date && cr.date < sd) return;
      cr.chems.forEach(function(c){
        if (String(c.n).trim()===chem) issued += parseFloat(c.q)||0;
      });
    });
    sh.getRange(j+1,5).setValue(issued);
    sh.getRange(j+1,6).setValue(snapQty - issued);
  }
}

function seedStockInit() {
  var sh = SS.getSheetByName(STOCK_INIT_SHEET);
  if (sh) SS.deleteSheet(sh);
  sh = SS.insertSheet(STOCK_INIT_SHEET);
  var hdr = ['Chemical','Unit','SnapQty','SnapDate','CR_Issued','CalcQty','PhysCount','Variance','CountDate'];
  sh.getRange(1,1,1,hdr.length).setValues([hdr])
    .setBackground('#1a3d26').setFontColor('#3DDB72').setFontWeight('bold');
  sh.setFrozenRows(1);
  var SEED = [
    ['Emamecthrin','Kg',216.5],['Belt','Kg',280.7],['Lufenuron','L',944],
    ['Fipronil','L',0],['Altacor','Kg',0],['Profenofos','L',783.5],
    ['Actara (Thiamethoxam)','Kg',7.5],['Eforia','L',1745.5],['Amrarar','Kg',0],
    ['Spirotetramat','L',94.3],['Chlorfenapyr','L',1774],['Bifentrin (Talstar)','L',258],
    ['Methomyl','Kg',13],['Glyphosate','L',0],['Dual Gold','L',3639.5],
    ['2,4-D','L',750],['Clio Pro','L',124.4],['Atrazine','Kg',1797.9],
    ['Nicosulfuron (Green)','L',113.65],['Nicosulfuron (Yellow)','L',37],
    ['Sumisoya','Kg',53.7],['Glufosinate','L',3873],['Pendimethalin','L',3879],
    ['Acetochlor','L',640],['Imazetapyr (Pursuit)','L',874.6],
    ['Indaziflam (Becano)','L',19.3],['Metribuzin (Sencor)','Kg',162.25],
    ['Quizalofop (Clifton)','L',714],['Fomesafen (Flex)','L',112.75],
    ['Fomesafen (Farma)','L',1912],['Ametryn 80','Kg',145],['Fluazifop','L',2160],
    ['Carbendazim','L',0.5],['Nativo','Kg',0.3],['Atemis','L',1021],
    ['Mammoth Zinc','L',35],['Mammoth Ca+B','L',100],['Surfactant','L',1123.15],
    ['K30','L',2461.8],['CoMo','L',200],['Levos','Kg',1145],
    ['MgSO4','Kg',0],['Euro seed','L',0],['Fergan','L',0],
    ['Vetget oil','L',0],['Virtus','Kg',0]
  ];
  var SNAP_DATE = '2026-06-14';
  var rows = SEED.map(function(s){ return [s[0],s[1],s[2],SNAP_DATE,'','','','','']; });
  sh.getRange(2,1,rows.length,9).setValues(rows);
  for (var i = 0; i < rows.length; i++) {
    var r = i+2;
    sh.getRange(r,8).setFormula('=IF(G'+r+'="","",G'+r+'-F'+r+')');
  }
  sh.setColumnWidth(1,170); sh.setColumnWidth(4,100); sh.setColumnWidth(9,100);
  updateStockInitCalc();
  SpreadsheetApp.getActive().toast('STOCK_INIT ready: '+rows.length+' chemicals');
}

// ===================================================================
//  ONE-OFF CLEANUP: wipe junk "1899-12-30" values from time columns
//  Run manually once from the editor: select fixBadTimeCells -> Run
// ===================================================================
function fixBadTimeCells() {
  var targets = [['MX-01','Time'],['SP-01','TStart'],['SP-01','TEnd']];
  var total = 0;
  targets.forEach(function(t){
    var sh = SS.getSheetByName(t[0]);
    if (!sh) return;
    var lastRow = sh.getLastRow();
    if (lastRow < 2) return;
    var headers = sh.getRange(1,1,1,sh.getLastColumn()).getValues()[0].map(function(h){ return String(h).trim(); });
    var c = headers.indexOf(t[1]);
    if (c < 0) return;
    var vals = sh.getRange(2, c+1, lastRow-1, 1).getValues();
    var out = [], n = 0;
    for (var i = 0; i < vals.length; i++) {
      var v = vals[i][0];
      // a real time is a Date on 1899-12-30 with hh:mm > 00:00; only wipe exact midnight junk
      if (v instanceof Date && !isNaN(v) && v.getFullYear() < 1901
          && v.getHours() === 0 && v.getMinutes() === 0) { out.push(['']); n++; }
      else if (String(v).trim() === '1899-12-30') { out.push(['']); n++; }
      else out.push([v]);
    }
    if (n > 0) sh.getRange(2, c+1, out.length, 1).setValues(out);
    total += n;
    Logger.log(t[0]+'.'+t[1]+' cleared: '+n);
  });
  SpreadsheetApp.getActive().toast('Cleared '+total+' junk time cells', 'fixBadTimeCells', 8);
}

// ===================================================================
//  fixMXfromDataAN
// ===================================================================

var DATA_AN_ALIAS = {
  'Emamecthrin (Kg)':            'Emamecthrin',
  'Belt (Kg)':                   'Belt',
  'Lufenuron (L)':               'Lufenuron',
  'Fipronil (L)':                'Fipronil',
  'Altacor (Kg)':                'Altacor',
  'Profenofos (L)':              'Profenofos',
  'Actara (Thiamethoxam) (Kg)':  'Actara (Thiamethoxam)',
  'Methomyl (Kg)':               'Methomyl',
  'Eforia (L)':                  'Eforia',
  'Amrarar (Kg)':                'Amrarar',
  'Chlorfenapyr (L)':            'Chlorfenapyr',
  'Bifentrin (Talstar)':         'Bifentrin (Talstar)',
  'Glyphosate (L)':              'Glyphosate',
  'Dual Gold (L)':               'Dual Gold',
  '2,4-D (L)':                   '2,4-D',
  'Clio Pro (L)':                'Clio Pro',
  'Fluazipob (L)':               'Fluazifop',
  'Atrazine (Kg)':               'Atrazine',
  'Nicosulfuron (L)':            'Nicosulfuron (Green)',
  'Sumisoya (Kg)':               'Sumisoya',
  'Acetochlor (L)':              'Acetochlor',
  'Glufosinate (L)':             'Glufosinate',
  'Pendimethalin (L)':           'Pendimethalin',
  'Ametryn (Kg)':                'Ametryn 80',
  'Becano (Indaziflam)':         'Indaziflam (Becano)',
  'Nativo (Kg)':                 'Nativo',
  'Atemis (L)':                  'Atemis',
  'Mammoth Zinc (L)':            'Mammoth Zinc',
  'Mammoth Ca+B (L)':            'Mammoth Ca+B',
  'K30 (L)':                     'K30',
  'Euro seed (L)':               'Euro seed',
  'Virtus (Kg)':                 'Virtus',
  'MgSO4 (KG)':                  'MgSO4',
  'Fergan (L)':                  'Fergan',
  'Vetget oil (L)':              'Vetget oil',
  'Surfactant (L)':              'Surfactant',
};

function fixMXfromDataAN() {
  var tz = Session.getScriptTimeZone();
  var anSh  = SS.getSheetByName('DATA AN');
  var mxSh  = SS.getSheetByName('MX-01');
  if (!anSh) { SpreadsheetApp.getActive().toast('Sheet DATA AN not found'); return; }
  if (!mxSh) { SpreadsheetApp.getActive().toast('Sheet MX-01 not found');   return; }
  var anData    = anSh.getDataRange().getValues();
  var anHeaders = anData[0].map(function(h){ return String(h).trim(); });
  var iDate  = anHeaders.indexOf('Date');
  var iPlot  = anHeaders.indexOf('Plot');
  var mxData    = mxSh.getDataRange().getValues();
  var mxHeaders = mxData[0].map(function(h){ return String(h).trim(); });
  var needCols = Object.values(DATA_AN_ALIAS);
  var toAdd = needCols.filter(function(n){ return mxHeaders.indexOf(n) < 0; });
  if (toAdd.length > 0) {
    var startCol = mxSh.getLastColumn() + 1;
    mxSh.getRange(1, startCol, 1, toAdd.length).setValues([toAdd])
      .setBackground('#1a3d26').setFontColor('#3DDB72').setFontWeight('bold');
    mxData    = mxSh.getDataRange().getValues();
    mxHeaders = mxData[0].map(function(h){ return String(h).trim(); });
  }
  var iMxDate = mxHeaders.indexOf('Date');
  var iMxPlot = mxHeaders.indexOf('Plot');
  function normDate(v) {
    if (v instanceof Date && !isNaN(v)) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
    return String(v||'').substring(0,10);
  }
  function normPlot(v) { return String(v||'').trim().toLowerCase(); }
  var mxIndex = {};
  for (var i = 1; i < mxData.length; i++) {
    var key = normDate(mxData[i][iMxDate]) + '|' + normPlot(mxData[i][iMxPlot]);
    if (!mxIndex[key]) mxIndex[key] = [];
    mxIndex[key].push(i + 1);
  }
  var updated = 0, skipped = 0;
  for (var r = 1; r < anData.length; r++) {
    var row = anData[r];
    var hasData = false;
    anHeaders.forEach(function(h, ci) {
      if (DATA_AN_ALIAS[h] && parseFloat(row[ci]) > 0) hasData = true;
    });
    if (!hasData) { skipped++; continue; }
    var anDate = normDate(row[iDate]);
    var anPlot = normPlot(row[iPlot]);
    if (!anDate || !anPlot) { skipped++; continue; }
    var key = anDate + '|' + anPlot;
    var mxRows = mxIndex[key];
    if (!mxRows || mxRows.length === 0) { skipped++; continue; }
    mxRows.forEach(function(mxRowNum) {
      anHeaders.forEach(function(anCol, ci) {
        var chemName = DATA_AN_ALIAS[anCol];
        if (!chemName) return;
        var val = parseFloat(row[ci]);
        if (isNaN(val) || val <= 0) return;
        var colIdx = mxHeaders.indexOf(chemName);
        if (colIdx >= 0) mxSh.getRange(mxRowNum, colIdx + 1).setValue(val);
      });
    });
    updated++;
  }
  SpreadsheetApp.getActive().toast(
    'Updated ' + updated + ' days | Skipped ' + skipped + ' days',
    'fixMXfromDataAN', 8
  );
  Logger.log('Updated: ' + updated + ' | Skipped: ' + skipped);
}

// ===================================================================
//  doGet — JSONP
// ===================================================================
function doGet(e) {
  var p  = e.parameter || {};
  var cb = String(p.callback || 'cb').replace(/[^\w$.]/g, '') || 'cb';   // กันชื่อ callback แปลกปลอม
  var action = p.action || 'getAll';
  try {
    if (action === 'getAll') {
      // ?sheets=MX-01  ตอบเฉพาะชีตที่ขอ (ไม่ส่ง = พฤติกรรมเดิมครบ 5 ชีต)
      var only = String(p.sheets || '').trim();
      var names = only
        ? only.split(',').map(function(s){ return s.trim(); }).filter(function(n){ return SCHEMA[n]; })
        : ['CR-01','MX-01','SP-01','ST-01','RT-01'];
      var result = {};
      names.forEach(function(name){ result[name] = sheetToObjects(name); });
      return jsonpOk(cb, { ok:true, data:result, deletedIds:getDeletedIds(), stockInit: only ? [] : getStockInit() });
    }
    if (action === 'delete') {
      var sheetName = p.sheet, id = p.id;
      if (!sheetName||!id) return jsonpErr(cb,'Missing sheet or id');
      // ลบได้เฉพาะชีตข้อมูลของแอพใน SCHEMA (MX-01, LD-01, CR-01, ...) — กันการลบ STOCK_INIT / DELETED / ชีตอื่นจากลิงก์
      if (!SCHEMA[sheetName]) return jsonpErr(cb,'Delete not allowed: '+sheetName);
      var sh = SS.getSheetByName(sheetName);
      if (!sh) return jsonpErr(cb,'Sheet not found: '+sheetName);
      var vals = sh.getDataRange().getValues();
      for (var i = vals.length-1; i >= 1; i--) {
        if (String(vals[i][0])===String(id)) {
          sh.deleteRow(i+1);
          logDelete(id);
          return jsonpOk(cb,{ok:true,deleted:id});
        }
      }
      return jsonpErr(cb,'ID not found: '+id);
    }
    // SR-01 · Spray Request (added)
    if (action === 'getLabor') {
      return jsonpOk(cb, { ok:true, data: lbList_(), deletedIds: lbDeletedIds_() });
    }
    if (action === 'previewLaborSummary') {
      return jsonpOk(cb, { ok:true, text: lbSummaryText_(String(e.parameter.date || '')) });
    }
    if (action === 'sendLaborSummary') {
      var lbTxt = lbSummaryText_(String(e.parameter.date || ''));
      if (!lbTxt) return jsonpOk(cb, { ok:true, sent:false, reason:'no-data' });
      var lbLc = lineCfg_();
      if (!lbLc.token || !lbLc.to) return jsonpOk(cb, { ok:true, sent:false, reason:'no-line' });
      var lbCode = srLine_(lbTxt);
      return jsonpOk(cb, { ok:true, sent: lbCode === 200, code: lbCode, err: lbCode === 200 ? '' : SR_LAST_ERR_ });
    }
    if (action === 'lineStatus') {
      var lsC = lineCfg_();
      return jsonpOk(cb, { ok:true, configured: !!(lsC.token && lsC.to), src: lsC.src });
    }
    if (action === 'getSprayRequests') {
      return jsonpOk(cb, { ok:true, data: srList_(), deletedIds: srDeletedIds_() });
    }
    if (action === 'sendP3Summary') {
      return jsonpOk(cb, p3SendSummary_(String(p.key || '')));
    }
    if (action === 'getP3') {
      return jsonpOk(cb, { ok:true, data: p3List_(), deletedIds: p3DeletedIds_(), photos: p3PhotoMap_() });
    }
    return jsonpErr(cb,'Unknown GET action: '+action);
  } catch(err) {
    return jsonpErr(cb,err.message);
  }
}

// ===================================================================
//  doPost — no-cors write
// ===================================================================
function tsMs(v){
  if (v instanceof Date) return isNaN(v.getTime()) ? 0 : v.getTime();
  var s = String(v||'').trim();
  if (!s) return 0;
  var t = new Date(s).getTime();
  return isNaN(t) ? 0 : t;
}

// -- Update ONE row by ID. Runs WITHOUT the script lock. -------------
// A lock here would make edits get rejected as 'busy' and silently lost.
function doUpdate(payload) {
  var sheetName = payload.sheet, id = payload.id;
  if (!sheetName||!id||!SCHEMA[sheetName]) return ok('unknown sheet or missing id');
  var sh = ensureSheet(sheetName);
  if (sheetName==='MX-01'||sheetName==='SP-01') ensureWaterCols(sh,sheetName);
  ensureUpdatedAtCol(sh);
  var vals = sh.getDataRange().getValues();
  var shHeaders = vals[0].map(function(h){ return String(h).trim(); });
  var rowIdx = -1;
  for (var i=1;i<vals.length;i++) { if (String(vals[i][0])===String(id)){rowIdx=i+1;break;} }
  if (rowIdx<0) return ok('ID not found: '+id);
  if (sheetName==='MX-01') {
    // Clear old chemical columns so removed chemicals really disappear.
    // 'keep' = legacy/derived columns that must not be wiped.
    var schema11 = SCHEMA['MX-01'];
    var keep = {'Supervisor':1,'Water/Tank(L)':1,'Total Water(L)':1,'Stage':1};
    shHeaders.forEach(function(h,colIdx){
      if (schema11.indexOf(h)<0 && h && !keep[h]) sh.getRange(rowIdx,colIdx+1).clearContent();
    });
  }
  var row = buildRow(sheetName,payload,shHeaders);
  if (!row.length) return ok('empty row');
  sh.getRange(rowIdx,1,1,row.length).setValues([row]);
  if (sheetName==='MX-01'&&payload.allChems) appendChemicals(sh,rowIdx,payload.allChems);
  if (sheetName==='LD-01'&&payload.allChems) ld01AppendChems(sh,rowIdx,payload.allChems);
  if (sheetName==='MX-01') { try { updateMXStages(); } catch(e) {} }
  if (sheetName==='MX-01') { try { updateMXTankNo(); } catch(e) {} }
  if (sheetName==='SP-01') updateSPSummary();
  return ok('updated '+id);
}

function doPost(e) {
  var payload, action;
  try { payload = JSON.parse(e.postData.contents); action = payload.action; }
  catch (err) { return ok('bad json'); }

  // === action:'update' -> NO LOCK ===================================
  // update writes a single row identified by ID: no duplicate risk.
  // Never lock this path, or edits get dropped as 'busy'.
  if (action === 'update') {
    try { return doUpdate(payload); }
    catch (err) { return ok('error: '+err.message); }
  }

  // === append / appendMany -> LOCK (prevents duplicate rows) ========
  // P3 · RP-01 ฝากข้อความสรุป (ไม่ล็อก)
  if (action === 'stageP3Summary') {
    try { return ok(p3StageSummary_(payload)); }
    catch (err) { return ok('error: '+err.message); }
  }
  // P3 · อัปโหลดรูป (ไม่ล็อก, id ซ้ำ = ข้าม)
  if (action === 'uploadP3Photo') {
    try { return ok(p3UploadPhoto_(payload)); }
    catch (err) { return ok('error: '+err.message); }
  }

  var _lock = LockService.getScriptLock();
  if (!_lock.tryLock(60000)) return ok('busy');
  try {

    if (action === 'append') {
      var sheetName = payload.sheet;
      if (!sheetName||!SCHEMA[sheetName]) return ok('unknown sheet');
      var sh = ensureSheet(sheetName);
      if (sheetName==='MX-01'||sheetName==='SP-01') ensureWaterCols(sh,sheetName);
      ensureUpdatedAtCol(sh);
      var shHeaders = sh.getRange(1,1,1,sh.getLastColumn()).getValues()[0].map(function(h){ return String(h).trim(); });
      var row = buildRow(sheetName,payload,shHeaders);
      if (!row.length) return ok('empty row');
      var ids = sh.getDataRange().getValues().slice(1).map(function(r){ return String(r[0]); });
      if (ids.indexOf(String(payload.id))<0) {
        sh.appendRow(row);
        if (sheetName==='MX-01'&&payload.allChems) appendChemicals(sh,sh.getLastRow(),payload.allChems);
        if (sheetName==='LD-01'&&payload.allChems) ld01AppendChems(sh,sh.getLastRow(),payload.allChems);
        if (sheetName==='MX-01') { try { updateMXStages(); } catch(e) {} }
        if (sheetName==='MX-01') { try { updateMXTankNo(); } catch(e) {} }
        if (sheetName==='SP-01') updateSPSummary();
      }
      return ok('appended '+payload.id);
    }

    if (action === 'appendMany') {
      var sheets  = payload.sheets || {};
      var counts  = {};
      var totalAdded = 0;
      var deletedSet = {};
      getDeletedIds().forEach(function(id){ deletedSet[id]=true; });
      Object.keys(sheets).forEach(function(name){
        if (!SCHEMA[name]) return;
        var sh = ensureSheet(name);
        if (name==='MX-01'||name==='SP-01') ensureWaterCols(sh,name);
        ensureUpdatedAtCol(sh);
        var rows = sh.getDataRange().getValues();
        var headers = rows[0].map(function(h){ return String(h).trim(); });
        var idxUpdatedAt = headers.indexOf('UpdatedAt');
        var existingIds  = rows.slice(1).map(function(r){ return String(r[0]); });
        var added=0;
        var isMX = (name==='MX-01');
        (sheets[name]||[]).forEach(function(d){
          if (!d.id) return;
          if (deletedSet[String(d.id)]) return;
          var existIdx = existingIds.indexOf(String(d.id));
          if (existIdx >= 0) {
            // === INSERT-ONLY ===========================================
            // appendMany must NEVER touch a row that already exists.
            // Reason: another device still holding stale localStorage
            // would push old values back over an edit -> "data reverts".
            // Real edits must go through action:'update'.
            // Only exception: fill UpdatedAt if it is still empty.
            if (idxUpdatedAt>=0 && !String(rows[existIdx+1][idxUpdatedAt]||'').trim()) {
              var bf = tsMs(d.updatedAt) || tsMs(d.createdAt) || Date.now();
              sh.getRange(existIdx+2, idxUpdatedAt+1).setValue(new Date(bf).toISOString());
            }
            return;
          }
          var row = buildRow(name,d,headers);
          if (row.length) {
            sh.appendRow(row); added++;
            existingIds.push(String(d.id));
            if (isMX&&d.allChems) appendChemicals(sh,sh.getLastRow(),d.allChems);
            if (name==='LD-01'&&d.allChems) ld01AppendChems(sh,sh.getLastRow(),d.allChems);
          }
        });
        counts[name] = added;
        totalAdded += added;
        if (name==='SP-01'&&added>0) updateSPSummary();
      });
      // Heavy recalcs only when rows were actually added -> lock released fast.
      if (totalAdded > 0) {
        try { updateStockInitCalc(); } catch(e) {}
        if (counts['MX-01']>0) { try { updateMXStages(); } catch(e) {} }
        if (counts['MX-01']>0) { try { updateMXTankNo(); } catch(e) {} }
      }
      return ok(JSON.stringify(counts));
    }

    // SR-01 · Spray Request (added) — runs inside the lock above
    if (action === 'upsertLabor') { lbUpsert_(payload.record); return ok('lb upserted'); }
    if (action === 'deleteLabor') { lbDelete_(payload.id); return ok('lb deleted'); }
    if (action === 'upsertSprayRequest') { srUpsert_(payload.record); return ok('sr upserted'); }
    if (action === 'deleteSprayRequest') { srDelete_(payload.id);     return ok('sr deleted'); }
    // P3 · PL-01 / SC-01
    if (action === 'upsertP3') return ok(p3Upsert_(payload));
    if (action === 'deleteP3') return ok(p3Delete_(payload.id));
    return ok('unknown action: '+action);
  } catch(err) {
    return ok('error: '+err.message);
  } finally {
    _lock.releaseLock();
  }
}

function ok(msg) {
  return ContentService.createTextOutput(msg).setMimeType(ContentService.MimeType.TEXT);
}

// ===== one-off: Form Sprayer — กรอก No.Tank/Date/Sprayer แล้วแจกแจงสารจาก MX-01 =====
function fsColLetter_(n) {
  var s = '';
  while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = (n - m - 1) / 26; }
  return s;
}

function setupFormSprayer2() {
  var ss  = SS;
  var mx  = ss.getSheetByName('MX-01');
  var fsp = ss.getSheetByName('Form Sprayer');
  if (!mx)  throw new Error('ไม่พบชีต MX-01');
  if (!fsp) throw new Error('ไม่พบชีต Form Sprayer');
  var t = function(x){ return String(x).trim(); };

  // --- ตรวจหัวตาราง Form Sprayer A:G ---
  var fh = fsp.getRange(1, 1, 1, 7).getValues()[0].map(t);
  [[1,'No. Tank'],[2,'Date'],[3,'Plot'],[4,'Sprayer'],[5,'Water/Tank(L)'],[6,'Remain Water (L)'],[7,'Total Water(L)']]
    .forEach(function(e){
      if (fh[e[0]-1] !== e[1]) throw new Error('หัวตาราง Form Sprayer คอลัมน์ ' + e[0] + ' = "' + fh[e[0]-1] + '" ไม่ใช่ "' + e[1] + '"');
    });

  // --- ตรวจหัวตาราง MX-01 + หาช่วงสาร ---
  var mh = mx.getRange(1, 1, 1, mx.getLastColumn()).getValues()[0].map(t);
  [[2,'Date'],[7,'Sprayer'],[8,'TankNo'],[9,'Water/Tank(L)'],[10,'Total Water(L)']].forEach(function(e){
    if (mh[e[0]-1] !== e[1]) throw new Error('หัวตาราง MX-01 คอลัมน์ ' + e[0] + ' = "' + mh[e[0]-1] + '" ไม่ใช่ "' + e[1] + '"');
  });
  var cs = mh.indexOf('Emamecthrin'), ce = mh.indexOf('Virtus');
  if (cs < 0 || ce < cs) throw new Error('หาคอลัมน์สารใน MX-01 ไม่เจอ');
  var chems = mh.slice(cs, ce + 1);

  // --- กริดต้องพอ ---
  var needCols = 7 + chems.length;
  if (fsp.getMaxColumns() < needCols) fsp.insertColumnsAfter(fsp.getMaxColumns(), needCols - fsp.getMaxColumns());
  var R = fsp.getMaxRows();
  var M = mx.getMaxRows();
  var LC = fsColLetter_(mx.getMaxColumns());
  Logger.log('FormSprayer rows=' + R + ' cols=' + fsp.getMaxColumns() + ' | MX-01 rows=' + M + ' lastCol=' + LC);
  Logger.log('chem = ' + chems.length + ' ตัว: ' + chems[0] + ' … ' + chems[chems.length-1] +
             ' → คอลัมน์ H..' + fsColLetter_(needCols));

  // --- probe: เขียนติดจริงไหม ---
  fsp.getRange('H2').setFormula('=1+1');
  SpreadsheetApp.flush();
  if (!fsp.getRange('H2').getFormula()) throw new Error('เขียนลง Form Sprayer ไม่ได้ (probe ล้มเหลว) — หยุด');
  fsp.getRange('H2').clearContent();

  // --- หัวคอลัมน์สาร ---
  fsp.getRange(1, 8, 1, chems.length).setValues([chems])
     .setBackground('#1a3d26').setFontColor('#3DDB72').setFontWeight('bold');

  // --- เคลียร์คอลัมน์ที่จะเป็นสูตร (E, G, H..) ---
  fsp.getRange(2, 5, R - 1, 1).clearContent();
  fsp.getRange(2, 7, R - 1, 1).clearContent();
  fsp.getRange(2, 8, R - 1, chems.length).clearContent();

  var MXK = "'MX-01'";
  var crD = MXK + '!$B$2:$B$' + M;   // Date
  var crS = MXK + '!$G$2:$G$' + M;   // Sprayer
  var crN = MXK + '!$H$2:$H$' + M;   // TankNo
  var keys = crD + ',d,' + crS + ',s,' + crN + ',n';

  // --- E: น้ำเต็มถังจาก MX-01 ---
  fsp.getRange('E2').setFormula(
    '=ARRAYFORMULA(LET(n,$A2:$A' + R + ',d,$B2:$B' + R + ',s,$D2:$D' + R + ','
    + 'w,SUMIFS(' + MXK + '!$I$2:$I$' + M + ',' + keys + '),'
    + 'IF((n="")+(d="")+(w=0),"",w)))');

  // --- G: น้ำที่ลงแปลงนี้ = E - F ---
  fsp.getRange('G2').setFormula(
    '=ARRAYFORMULA(IF($A2:$A' + R + '="","",IF($E2:$E' + R + '="","",'
    + '$E2:$E' + R + '-IF($F2:$F' + R + '="",0,$F2:$F' + R + '))))');

  // --- H.. : แจกแจงสารตามสัดส่วนน้ำ ---
  var row = [];
  for (var i = 0; i < chems.length; i++) {
    var L = fsColLetter_(8 + i);
    row.push('=ARRAYFORMULA(LET(n,$A2:$A' + R + ',d,$B2:$B' + R + ',s,$D2:$D' + R + ',g,$G2:$G' + R + ','
      + 'col,INDEX(' + MXK + '!$A$2:$' + LC + '$' + M + ',0,MATCH(' + L + '$1,' + MXK + '!$A$1:$' + LC + '$1,0)),'
      + 'q,SUMIFS(col,' + keys + '),'
      + 'w,SUMIFS(' + MXK + '!$J$2:$J$' + M + ',' + keys + '),'
      + 'IF((n="")+(w=0)+(q=0),"",q*g/w)))');
  }
  fsp.getRange(2, 8, 1, chems.length).setFormulas([row]);

  // --- เก็บงาน ---
  fsp.setFrozenRows(1);
  SpreadsheetApp.flush();

  Logger.log('--- ผลลัพธ์ ---');
  Logger.log('E2 f: ' + fsp.getRange('E2').getFormula());
  Logger.log('H2 f: ' + fsp.getRange('H2').getFormula());
  var n = Math.min(fsp.getLastRow(), 8);
  var vals = fsp.getRange(2, 1, n - 1, 7 + chems.length).getDisplayValues();
  vals.forEach(function(r, i){
    var sum = 0;
    for (var j = 7; j < r.length; j++) { var x = parseFloat(r[j]); if (!isNaN(x)) sum += x; }
    Logger.log('row ' + (i+2) + ' | Tank=' + r[0] + ' | ' + r[1] + ' | ' + r[2] + ' | ' + r[3] +
               ' | E=' + r[4] + ' F=' + r[5] + ' G=' + r[6] + ' || SUM chem = ' + sum);
  });
  ss.toast('Form Sprayer พร้อมใช้ — กรอก No.Tank / Date / Plot / Sprayer', 'Setup', 8);
}


// ===== one-off v3: Form Sprayer — แจกแจงสารจาก MX-01 ตามสัดส่วนน้ำ =====
function fsColLetter_(n) {
  var s = '';
  while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = (n - m - 1) / 26; }
  return s;
}
function fsProbe_(sh, a1) {
  sh.getRange(a1).setFormula('=1+1');
  SpreadsheetApp.flush();
  var ok = sh.getRange(a1).getFormula() !== '';
  sh.getRange(a1).clearContent();
  return ok;
}

function setupFormSprayer3() {
  var ss  = SS;
  var mx  = ss.getSheetByName('MX-01');
  var fsp = ss.getSheetByName('Form Sprayer');
  if (!mx || !fsp) throw new Error('ไม่พบชีต MX-01 หรือ Form Sprayer');
  var t = function(x){ return String(x).trim(); };

  // --- ตรวจหัวตาราง ---
  var fh = fsp.getRange(1, 1, 1, 7).getValues()[0].map(t);
  [[1,'No. Tank'],[2,'Date'],[3,'Plot'],[4,'Sprayer'],[5,'Water/Tank(L)'],[6,'Remain Water (L)'],[7,'Total Water(L)']]
    .forEach(function(e){
      if (fh[e[0]-1] !== e[1]) throw new Error('หัวตาราง Form Sprayer คอลัมน์ ' + e[0] + ' = "' + fh[e[0]-1] + '" ไม่ใช่ "' + e[1] + '"');
    });
  var mh = mx.getRange(1, 1, 1, mx.getLastColumn()).getValues()[0].map(t);
  [[2,'Date'],[7,'Sprayer'],[8,'TankNo'],[9,'Water/Tank(L)'],[10,'Total Water(L)']].forEach(function(e){
    if (mh[e[0]-1] !== e[1]) throw new Error('หัวตาราง MX-01 คอลัมน์ ' + e[0] + ' = "' + mh[e[0]-1] + '" ไม่ใช่ "' + e[1] + '"');
  });
  var cs = mh.indexOf('Emamecthrin'), ce = mh.indexOf('Virtus');
  if (cs < 0 || ce < cs) throw new Error('หาคอลัมน์สารใน MX-01 ไม่เจอ');
  var chems = mh.slice(cs, ce + 1);

  // --- กริด ---
  var needCols = 7 + chems.length;
  if (fsp.getMaxColumns() < needCols) fsp.insertColumnsAfter(fsp.getMaxColumns(), needCols - fsp.getMaxColumns());
  var R = fsp.getMaxRows(), M = mx.getMaxRows(), LC = fsColLetter_(mx.getMaxColumns());
  Logger.log('FormSprayer rows=' + R + ' cols=' + fsp.getMaxColumns() + ' | MX-01 rows=' + M + ' lastCol=' + LC);
  Logger.log('chem=' + chems.length + ' → H..' + fsColLetter_(needCols));
  Logger.log('row2 hiddenByFilter=' + fsp.isRowHiddenByFilter(2) + ' hiddenByUser=' + fsp.isRowHiddenByUser(2));

  // --- probe + ถอด filter ถ้าจำเป็น ---
  var refilter = null;
  if (!fsProbe_(fsp, 'H2')) {
    Logger.log('probe H2 ล้มเหลว → ลองถอด filter');
    var f = fsp.getFilter();
    if (f) { refilter = f.getRange().getA1Notation(); f.remove(); SpreadsheetApp.flush(); Logger.log('ถอด filter ' + refilter + ' แล้ว'); }
    if (!fsProbe_(fsp, 'H2')) {
      Logger.log('probe H1000 = ' + fsProbe_(fsp, 'H1000') + ' | probe H3 = ' + fsProbe_(fsp, 'H3'));
      throw new Error('เขียนลง Form Sprayer ไม่ได้แม้ถอด filter — หยุด');
    }
    Logger.log('ถอด filter แล้วเขียนได้');
  }

  // --- หัวคอลัมน์สาร ---
  fsp.getRange(1, 8, 1, chems.length).setValues([chems])
     .setBackground('#1a3d26').setFontColor('#3DDB72').setFontWeight('bold');

  // --- เคลียร์คอลัมน์สูตร ---
  fsp.getRange(2, 5, R - 1, 1).clearContent();
  fsp.getRange(2, 7, R - 1, 1).clearContent();
  fsp.getRange(2, 8, R - 1, chems.length).clearContent();

  var K = "'MX-01'";
  var keys = K + '!$B$2:$B$' + M + ',d,' + K + '!$G$2:$G$' + M + ',s,' + K + '!$H$2:$H$' + M + ',n';

  fsp.getRange('E2').setFormula(
    '=ARRAYFORMULA(LET(n,$A2:$A' + R + ',d,$B2:$B' + R + ',s,$D2:$D' + R + ','
    + 'w,SUMIFS(' + K + '!$I$2:$I$' + M + ',' + keys + '),'
    + 'IF((n="")+(d="")+(w=0),"",w)))');

  fsp.getRange('G2').setFormula(
    '=ARRAYFORMULA(IF($A2:$A' + R + '="","",IF($E2:$E' + R + '="","",'
    + '$E2:$E' + R + '-IF($F2:$F' + R + '="",0,$F2:$F' + R + '))))');

  var row = [];
  for (var i = 0; i < chems.length; i++) {
    var L = fsColLetter_(8 + i);
    row.push('=ARRAYFORMULA(LET(n,$A2:$A' + R + ',d,$B2:$B' + R + ',s,$D2:$D' + R + ',g,$G2:$G' + R + ','
      + 'col,INDEX(' + K + '!$A$2:$' + LC + '$' + M + ',0,MATCH(' + L + '$1,' + K + '!$A$1:$' + LC + '$1,0)),'
      + 'q,SUMIFS(col,' + keys + '),'
      + 'w,SUMIFS(' + K + '!$J$2:$J$' + M + ',' + keys + '),'
      + 'IF((n="")+(w=0)+(q=0),"",q*g/w)))');
  }
  fsp.getRange(2, 8, 1, chems.length).setFormulas([row]);

  fsp.setFrozenRows(1);
  SpreadsheetApp.flush();

  // --- รายงานผล ---
  Logger.log('E2 f: ' + fsp.getRange('E2').getFormula());
  Logger.log('H2 f: ' + fsp.getRange('H2').getFormula());
  var n = Math.min(fsp.getLastRow(), 9);
  if (n >= 2) {
    var v = fsp.getRange(2, 1, n - 1, needCols).getDisplayValues();
    v.forEach(function(r, i){
      var sum = 0;
      for (var j = 7; j < r.length; j++) { var x = parseFloat(r[j]); if (!isNaN(x)) sum += x; }
      Logger.log('row ' + (i+2) + ' | Tank=' + r[0] + ' | ' + r[1] + ' | ' + r[2] + ' | ' + r[3] +
                 ' | E=' + r[4] + ' F=' + r[5] + ' G=' + r[6] + ' || SUMchem=' + sum);
    });
  }

  // --- ใส่ filter กลับ ---
  if (refilter) {
    fsp.getRange(1, 1, R, needCols).createFilter();
    Logger.log('ใส่ filter กลับแล้ว (A1:' + fsColLetter_(needCols) + R + ')');
  }
  ss.toast('Form Sprayer พร้อมใช้ — กรอก No.Tank / Date / Plot / Sprayer', 'Setup', 8);
}


// ===== one-off v4: Form Sprayer — แจกแจงสารจาก MX-01 ตามสัดส่วนน้ำ =====
// คีย์จับคู่ = Date|Sprayer|TankNo  (ใช้ VLOOKUP เพราะ SUMIFS ไม่ broadcast criteria แบบ array)
function setupFormSprayer4() {
  var ss  = SS;
  var mx  = ss.getSheetByName('MX-01');
  var fsp = ss.getSheetByName('Form Sprayer');
  if (!mx || !fsp) throw new Error('ไม่พบชีต MX-01 หรือ Form Sprayer');
  var t = function(x){ return String(x).trim(); };

  var fh = fsp.getRange(1, 1, 1, 7).getValues()[0].map(t);
  [[1,'No. Tank'],[2,'Date'],[3,'Plot'],[4,'Sprayer'],[5,'Water/Tank(L)'],[6,'Remain Water (L)'],[7,'Total Water(L)']]
    .forEach(function(e){
      if (fh[e[0]-1] !== e[1]) throw new Error('หัวตาราง Form Sprayer คอลัมน์ ' + e[0] + ' ไม่ตรง: ' + fh[e[0]-1]);
    });
  var mh = mx.getRange(1, 1, 1, mx.getLastColumn()).getValues()[0].map(t);
  [[2,'Date'],[7,'Sprayer'],[8,'TankNo'],[9,'Water/Tank(L)'],[10,'Total Water(L)']].forEach(function(e){
    if (mh[e[0]-1] !== e[1]) throw new Error('หัวตาราง MX-01 คอลัมน์ ' + e[0] + ' ไม่ตรง: ' + mh[e[0]-1]);
  });
  var cs = mh.indexOf('Emamecthrin'), ce = mh.indexOf('Virtus');
  if (cs < 0 || ce < cs) throw new Error('หาคอลัมน์สารใน MX-01 ไม่เจอ');
  var chems = mh.slice(cs, ce + 1);

  var needCols = 7 + chems.length;
  if (fsp.getMaxColumns() < needCols) fsp.insertColumnsAfter(fsp.getMaxColumns(), needCols - fsp.getMaxColumns());
  var R = fsp.getMaxRows(), M = mx.getMaxRows(), LC = fsColLetter_(mx.getMaxColumns());
  Logger.log('FormSprayer rows=' + R + ' cols=' + fsp.getMaxColumns() + ' | MX-01 rows=' + M + ' lastCol=' + LC);

  var refilter = null;
  if (!fsProbe_(fsp, 'H2')) {
    var f = fsp.getFilter();
    if (f) { refilter = f.getRange().getA1Notation(); f.remove(); SpreadsheetApp.flush(); Logger.log('ถอด filter ' + refilter); }
    if (!fsProbe_(fsp, 'H2')) throw new Error('เขียนลง Form Sprayer ไม่ได้แม้ถอด filter — หยุด');
  }

  fsp.getRange(1, 8, 1, chems.length).setValues([chems])
     .setBackground('#1a3d26').setFontColor('#3DDB72').setFontWeight('bold');
  fsp.getRange(2, 5, R - 1, 1).clearContent();
  fsp.getRange(2, 7, R - 1, 1).clearContent();
  fsp.getRange(2, 8, R - 1, chems.length).clearContent();

  var K = "'MX-01'";
  // คีย์ฝั่ง MX-01 และฝั่ง Form Sprayer
  var MK = 'TEXT(' + K + '!$B$2:$B$' + M + ',"yyyy-mm-dd")&"|"&' + K + '!$G$2:$G$' + M + '&"|"&' + K + '!$H$2:$H$' + M;
  var FK = 'TEXT(d,"yyyy-mm-dd")&"|"&s&"|"&n';
  var HEAD = 'n,$A2:$A' + R + ',d,$B2:$B' + R + ',s,$D2:$D' + R + ',mk,' + MK + ',k,' + FK;

  // E — น้ำเต็มถังจาก MX-01
  fsp.getRange('E2').setFormula(
    '=ARRAYFORMULA(LET(' + HEAD + ','
    + 'w,IFERROR(VLOOKUP(k,{mk,' + K + '!$I$2:$I$' + M + '},2,FALSE),0),'
    + 'IF((n="")+(d="")+(w=0),"",w)))');

  // G — น้ำที่ลงแปลงนี้ = E - F
  fsp.getRange('G2').setFormula(
    '=ARRAYFORMULA(IF($A2:$A' + R + '="","",IF($E2:$E' + R + '="","",'
    + '$E2:$E' + R + '-IF($F2:$F' + R + '="",0,$F2:$F' + R + '))))');

  // H.. — แจกแจงสาร
  var row = [];
  for (var i = 0; i < chems.length; i++) {
    var L = fsColLetter_(8 + i);
    row.push('=ARRAYFORMULA(LET(' + HEAD + ',g,$G2:$G' + R + ','
      + 'col,INDEX(' + K + '!$A$2:$' + LC + '$' + M + ',0,MATCH(' + L + '$1,' + K + '!$A$1:$' + LC + '$1,0)),'
      + 'q,IFERROR(VLOOKUP(k,{mk,col},2,FALSE),0),'
      + 'w,IFERROR(VLOOKUP(k,{mk,' + K + '!$J$2:$J$' + M + '},2,FALSE),0),'
      + 'IF((n="")+(w=0)+(q=0),"",q*g/w)))');
  }
  fsp.getRange(2, 8, 1, chems.length).setFormulas([row]);

  fsp.setFrozenRows(1);
  SpreadsheetApp.flush();

  Logger.log('H2 f: ' + fsp.getRange('H2').getFormula());
  var n = Math.min(fsp.getLastRow(), 12);
  if (n >= 2) {
    var v = fsp.getRange(2, 1, n - 1, needCols).getDisplayValues();
    v.forEach(function(r, i){
      var sum = 0;
      for (var j = 7; j < r.length; j++) { var x = parseFloat(r[j]); if (!isNaN(x)) sum += x; }
      Logger.log('row ' + (i+2) + ' | tank=' + r[0] + ' | ' + r[1] + ' | ' + r[3] + ' | ' + r[2] +
                 ' | E=' + r[4] + ' F=' + r[5] + ' G=' + r[6] + ' || SUMchem=' + Math.round(sum*1000)/1000);
    });
  }
  if (refilter) {
    fsp.getRange(1, 1, R, needCols).createFilter();
    Logger.log('ใส่ filter กลับแล้ว');
  }
  ss.toast('Form Sprayer พร้อมใช้', 'Setup', 8);
}


// ===== เพิ่มสารเคมีใหม่เข้า MX-01 แล้วสร้าง Form Sprayer ใหม่ =====
// ช่วงสาร = Emamecthrin → คอลัมน์ก่อน UpdatedAt (รองรับการเพิ่มสารครั้งต่อ ๆ ไป)
var NEW_CHEMS = ['CoMo','Levos','NEWGREEN','Urea','Aquacon','Reflect','Eysan','Vayego','Antracol'];

function addChemsAndRebuild() {
  var ss = SS, mx = ss.getSheetByName('MX-01');
  if (!mx) throw new Error('ไม่พบชีต MX-01');
  var t = function(x){ return String(x).trim(); };

  var mh = mx.getRange(1, 1, 1, mx.getLastColumn()).getValues()[0].map(t);
  var iU = mh.indexOf('UpdatedAt');
  if (iU < 0) throw new Error('ไม่พบคอลัมน์ UpdatedAt ใน MX-01');

  var missing = NEW_CHEMS.filter(function(n){ return mh.indexOf(n) < 0; });
  Logger.log('MX-01 เดิม ' + mh.length + ' คอลัมน์ | ต้องเพิ่ม ' + missing.length + ': ' + missing.join(', '));

  if (missing.length) {
    mx.insertColumnsBefore(iU + 1, missing.length);
    mx.getRange(1, iU + 1, 1, missing.length).setValues([missing])
      .setBackground('#1a3d26').setFontColor('#3DDB72').setFontWeight('bold');
    SpreadsheetApp.flush();
  }

  var mh2 = mx.getRange(1, 1, 1, mx.getLastColumn()).getValues()[0].map(t);
  var v = mh2.indexOf('Virtus');
  Logger.log('MX-01 ใหม่ ' + mh2.length + ' คอลัมน์ | ท้ายตาราง: ' + mh2.slice(v, mh2.length).join(' | '));

  rebuildFormSprayer_();
}

function rebuildFormSprayer_() {
  var ss  = SS;
  var mx  = ss.getSheetByName('MX-01');
  var fsp = ss.getSheetByName('Form Sprayer');
  if (!fsp) throw new Error('ไม่พบชีต Form Sprayer');
  var t = function(x){ return String(x).trim(); };

  var fh = fsp.getRange(1, 1, 1, 7).getValues()[0].map(t);
  [[1,'No. Tank'],[2,'Date'],[3,'Plot'],[4,'Sprayer'],[5,'Water/Tank(L)'],[6,'Remain Water (L)'],[7,'Total Water(L)']]
    .forEach(function(e){
      if (fh[e[0]-1] !== e[1]) throw new Error('หัวตาราง Form Sprayer คอลัมน์ ' + e[0] + ' ไม่ตรง: ' + fh[e[0]-1]);
    });

  var mh = mx.getRange(1, 1, 1, mx.getLastColumn()).getValues()[0].map(t);
  [[2,'Date'],[7,'Sprayer'],[8,'TankNo'],[9,'Water/Tank(L)'],[10,'Total Water(L)']].forEach(function(e){
    if (mh[e[0]-1] !== e[1]) throw new Error('หัวตาราง MX-01 คอลัมน์ ' + e[0] + ' ไม่ตรง: ' + mh[e[0]-1]);
  });
  var cs = mh.indexOf('Emamecthrin');
  var iU = mh.indexOf('UpdatedAt');
  if (cs < 0 || iU < 0 || iU <= cs) throw new Error('หาช่วงคอลัมน์สารใน MX-01 ไม่ได้');
  var chems = mh.slice(cs, iU);                    // Emamecthrin → ก่อน UpdatedAt
  chems.forEach(function(c, i){ if (!c) throw new Error('คอลัมน์สารที่ ' + (cs+i+1) + ' ไม่มีชื่อหัวคอลัมน์'); });

  var needCols = 7 + chems.length;
  if (fsp.getMaxColumns() < needCols) fsp.insertColumnsAfter(fsp.getMaxColumns(), needCols - fsp.getMaxColumns());
  var R = fsp.getMaxRows(), M = mx.getMaxRows(), LC = fsColLetter_(mx.getMaxColumns());
  Logger.log('สาร ' + chems.length + ' ตัว → Form Sprayer H..' + fsColLetter_(needCols) +
             ' | FS rows=' + R + ' cols=' + fsp.getMaxColumns() + ' | MX rows=' + M + ' lastCol=' + LC);

  var refilter = null;
  if (!fsProbe_(fsp, 'H2')) {
    var f = fsp.getFilter();
    if (f) { refilter = f.getRange().getA1Notation(); f.remove(); SpreadsheetApp.flush(); Logger.log('ถอด filter ' + refilter); }
    if (!fsProbe_(fsp, 'H2')) throw new Error('เขียนลง Form Sprayer ไม่ได้แม้ถอด filter — หยุด');
  }

  fsp.getRange(1, 8, 1, chems.length).setValues([chems])
     .setBackground('#1a3d26').setFontColor('#3DDB72').setFontWeight('bold');
  fsp.getRange(2, 5, R - 1, 1).clearContent();
  fsp.getRange(2, 7, R - 1, 1).clearContent();
  fsp.getRange(2, 8, R - 1, fsp.getMaxColumns() - 7).clearContent();

  var K = "'MX-01'";
  var MK = 'TEXT(' + K + '!$B$2:$B$' + M + ',"yyyy-mm-dd")&"|"&' + K + '!$G$2:$G$' + M + '&"|"&' + K + '!$H$2:$H$' + M;
  var HEAD = 'n,$A2:$A' + R + ',d,$B2:$B' + R + ',s,$D2:$D' + R + ',mk,' + MK + ',k,TEXT(d,"yyyy-mm-dd")&"|"&s&"|"&n';

  fsp.getRange('E2').setFormula(
    '=ARRAYFORMULA(LET(' + HEAD + ','
    + 'w,IFERROR(VLOOKUP(k,{mk,' + K + '!$I$2:$I$' + M + '},2,FALSE),0),'
    + 'IF((n="")+(d="")+(w=0),"",w)))');

  fsp.getRange('G2').setFormula(
    '=ARRAYFORMULA(IF($A2:$A' + R + '="","",IF($E2:$E' + R + '="","",'
    + '$E2:$E' + R + '-IF($F2:$F' + R + '="",0,$F2:$F' + R + '))))');

  var row = [];
  for (var i = 0; i < chems.length; i++) {
    var L = fsColLetter_(8 + i);
    row.push('=ARRAYFORMULA(LET(' + HEAD + ',g,$G2:$G' + R + ','
      + 'col,INDEX(' + K + '!$A$2:$' + LC + '$' + M + ',0,MATCH(' + L + '$1,' + K + '!$A$1:$' + LC + '$1,0)),'
      + 'q,IFERROR(VLOOKUP(k,{mk,col},2,FALSE),0),'
      + 'w,IFERROR(VLOOKUP(k,{mk,' + K + '!$J$2:$J$' + M + '},2,FALSE),0),'
      + 'IF((n="")+(w=0)+(q=0),"",q*g/w)))');
  }
  fsp.getRange(2, 8, 1, chems.length).setFormulas([row]);
  fsp.setFrozenRows(1);
  SpreadsheetApp.flush();

  var last = fsp.getRange(1, 8, 1, chems.length).getValues()[0];
  Logger.log('Form Sprayer หัวสารท้าย ๆ: ' + last.slice(-10).join(' | '));
  var n = Math.min(fsp.getLastRow(), 6);
  if (n >= 2) {
    fsp.getRange(2, 1, n - 1, needCols).getDisplayValues().forEach(function(r, i){
      var sum = 0;
      for (var j = 7; j < r.length; j++) { var x = parseFloat(r[j]); if (!isNaN(x)) sum += x; }
      Logger.log('row ' + (i+2) + ' | tank=' + r[0] + ' | ' + r[1] + ' | ' + r[3] +
                 ' | E=' + r[4] + ' F=' + r[5] + ' G=' + r[6] + ' || SUMchem=' + Math.round(sum*1000)/1000);
    });
  }
  if (refilter) { fsp.getRange(1, 1, R, needCols).createFilter(); Logger.log('ใส่ filter กลับแล้ว'); }
  ss.toast('เพิ่มสารใหม่ + สร้าง Form Sprayer ใหม่เรียบร้อย', 'Setup', 8);
}


// ===== ลดภาระสูตรใน Form Sprayer ให้ doGet กลับมาต่ำกว่า 9 วิ (JSONP timeout ของแอป) =====
// คงรูปสูตรเดิม เปลี่ยนแค่ช่วงแถว 1000 → FS_ROWS  และผูก MX-01 กับแถวที่มีข้อมูลจริง
var FS_ROWS = 200;

function slimFormSprayer() {
  var ss = SS, mx = ss.getSheetByName('MX-01'), fsp = ss.getSheetByName('Form Sprayer');
  var t = function(x){ return String(x).trim(); };

  // วัดก่อนแก้
  var t0 = Date.now();
  ['CR-01','MX-01','SP-01','ST-01','RT-01'].forEach(function(nm){
    var s = SS.getSheetByName(nm); if (s) s.getDataRange().getValues();
  });
  var before = Date.now() - t0;
  Logger.log('ก่อนแก้: อ่าน 5 ชีตแบบ doGet = ' + before + ' ms');

  var mh = mx.getRange(1,1,1,mx.getLastColumn()).getValues()[0].map(t);
  var cs = mh.indexOf('Emamecthrin'), iU = mh.indexOf('UpdatedAt');
  if (cs < 0 || iU < 0) throw new Error('หาช่วงคอลัมน์สารใน MX-01 ไม่ได้');
  var chems = mh.slice(cs, iU);
  var M = Math.max(mx.getLastRow(), 2);            // ผูกกับแถวที่มีข้อมูลจริง ไม่ใช่ทั้งกริด
  var R = Math.min(FS_ROWS, fsp.getMaxRows());
  Logger.log('สาร ' + chems.length + ' ตัว | Form Sprayer ถึงแถว ' + R + ' | MX-01 ถึงแถว ' + M);

  var refilter = null;
  if (!fsProbe_(fsp, 'H2')) {
    var f = fsp.getFilter();
    if (f) { refilter = f.getRange().getA1Notation(); f.remove(); SpreadsheetApp.flush(); }
    if (!fsProbe_(fsp, 'H2')) throw new Error('เขียนลง Form Sprayer ไม่ได้');
  }

  // ล้างของเดิมให้หมดก่อน (รวมแถวที่เกิน R ด้วย)
  var maxR = fsp.getMaxRows();
  fsp.getRange(2, 5, maxR-1, 1).clearContent();
  fsp.getRange(2, 7, maxR-1, 1).clearContent();
  fsp.getRange(2, 8, maxR-1, fsp.getMaxColumns()-7).clearContent();

  var K = "'MX-01'";
  var MK = 'TEXT(' + K + '!$B$2:$B$' + M + ',"yyyy-mm-dd")&"|"&' + K + '!$G$2:$G$' + M + '&"|"&' + K + '!$H$2:$H$' + M;
  var HEAD = 'n,$A2:$A' + R + ',d,$B2:$B' + R + ',s,$D2:$D' + R + ',mk,' + MK + ',k,TEXT(d,"yyyy-mm-dd")&"|"&s&"|"&n';

  fsp.getRange('E2').setFormula(
    '=ARRAYFORMULA(LET(' + HEAD + ','
    + 'w,IFERROR(VLOOKUP(k,{mk,' + K + '!$I$2:$I$' + M + '},2,FALSE),0),'
    + 'IF((n="")+(d="")+(w=0),"",w)))');

  fsp.getRange('G2').setFormula(
    '=ARRAYFORMULA(IF($A2:$A' + R + '="","",IF($E2:$E' + R + '="","",'
    + '$E2:$E' + R + '-IF($F2:$F' + R + '="",0,$F2:$F' + R + '))))');

  var row = [];
  for (var i = 0; i < chems.length; i++) {
    var L = fsColLetter_(8 + i);
    row.push('=ARRAYFORMULA(LET(' + HEAD + ',g,$G2:$G' + R + ','
      + 'col,INDEX(' + K + '!$A$2:$' + fsColLetter_(mx.getLastColumn()) + '$' + M + ',0,MATCH(' + L + '$1,' + K + '!$A$1:$' + fsColLetter_(mx.getLastColumn()) + '$1,0)),'
      + 'q,IFERROR(VLOOKUP(k,{mk,col},2,FALSE),0),'
      + 'w,IFERROR(VLOOKUP(k,{mk,' + K + '!$J$2:$J$' + M + '},2,FALSE),0),'
      + 'IF((n="")+(w=0)+(q=0),"",q*g/w)))');
  }
  fsp.getRange(2, 8, 1, chems.length).setFormulas([row]);
  SpreadsheetApp.flush();

  var n = Math.min(fsp.getLastRow(), 6);
  if (n >= 2) {
    fsp.getRange(2, 1, n-1, 7 + chems.length).getDisplayValues().forEach(function(r, i){
      var sum = 0;
      for (var j = 7; j < r.length; j++) { var x = parseFloat(r[j]); if (!isNaN(x)) sum += x; }
      Logger.log('row ' + (i+2) + ' | tank=' + r[0] + ' | ' + r[1] + ' | ' + r[3] +
                 ' | E=' + r[4] + ' G=' + r[6] + ' || SUMchem=' + Math.round(sum*1000)/1000);
    });
  }
  if (refilter) fsp.getRange(1, 1, maxR, 7 + chems.length).createFilter();

  // วัดหลังแก้
  var t1 = Date.now();
  ['CR-01','MX-01','SP-01','ST-01','RT-01'].forEach(function(nm){
    var s = SS.getSheetByName(nm); if (s) s.getDataRange().getValues();
  });
  var after = Date.now() - t1;
  Logger.log('หลังแก้: อ่าน 5 ชีตแบบ doGet = ' + after + ' ms  (ก่อนหน้า ' + before + ' ms)');
  ss.toast('ลดภาระสูตร Form Sprayer แล้ว: ' + before + ' → ' + after + ' ms', 'Slim', 10);
}

// ===== Form Sprayer เวอร์ชันเบา + อ้าง MX-01 แบบ open-ended (รองรับแถวใหม่ตลอด) =====
var FS_ROWS2 = 200;

function slimFormSprayer2() {
  var ss = SS, mx = ss.getSheetByName('MX-01'), fsp = ss.getSheetByName('Form Sprayer');
  var t = function(x){ return String(x).trim(); };

  var t0 = Date.now();
  ['CR-01','MX-01','SP-01','ST-01','RT-01'].forEach(function(nm){
    var s = SS.getSheetByName(nm); if (s) s.getDataRange().getValues();
  });
  var before = Date.now() - t0;

  var mh = mx.getRange(1,1,1,mx.getLastColumn()).getValues()[0].map(t);
  var cs = mh.indexOf('Emamecthrin'), iU = mh.indexOf('UpdatedAt');
  if (cs < 0 || iU < 0) throw new Error('หาช่วงคอลัมน์สารใน MX-01 ไม่ได้');
  var chems = mh.slice(cs, iU);
  var LC = fsColLetter_(mx.getLastColumn());
  var R = Math.min(FS_ROWS2, fsp.getMaxRows());
  Logger.log('ก่อนแก้ ' + before + ' ms | สาร ' + chems.length + ' | FS ถึงแถว ' + R + ' | MX-01 open-ended ถึงคอลัมน์ ' + LC);

  var refilter = null;
  if (!fsProbe_(fsp, 'H2')) {
    var f = fsp.getFilter();
    if (f) { refilter = f.getRange().getA1Notation(); f.remove(); SpreadsheetApp.flush(); }
    if (!fsProbe_(fsp, 'H2')) throw new Error('เขียนลง Form Sprayer ไม่ได้');
  }

  var maxR = fsp.getMaxRows();
  fsp.getRange(2, 5, maxR-1, 1).clearContent();
  fsp.getRange(2, 7, maxR-1, 1).clearContent();
  fsp.getRange(2, 8, maxR-1, fsp.getMaxColumns()-7).clearContent();

  var K = "'MX-01'";
  // open-ended: ไม่ระบุแถวสุดท้าย → ครอบคลุมแถวใหม่ที่แอปเพิ่มเข้ามาเสมอ
  var MK = 'TEXT(' + K + '!$B$2:$B,"yyyy-mm-dd")&"|"&' + K + '!$G$2:$G&"|"&' + K + '!$H$2:$H';
  var HEAD = 'n,$A2:$A' + R + ',d,$B2:$B' + R + ',s,$D2:$D' + R + ',mk,' + MK + ',k,TEXT(d,"yyyy-mm-dd")&"|"&s&"|"&n';

  fsp.getRange('E2').setFormula(
    '=ARRAYFORMULA(LET(' + HEAD + ','
    + 'w,IFERROR(VLOOKUP(k,{mk,' + K + '!$I$2:$I},2,FALSE),0),'
    + 'IF((n="")+(d="")+(w=0),"",w)))');

  fsp.getRange('G2').setFormula(
    '=ARRAYFORMULA(IF($A2:$A' + R + '="","",IF($E2:$E' + R + '="","",'
    + '$E2:$E' + R + '-IF($F2:$F' + R + '="",0,$F2:$F' + R + '))))');

  var row = [];
  for (var i = 0; i < chems.length; i++) {
    var L = fsColLetter_(8 + i);
    row.push('=ARRAYFORMULA(LET(' + HEAD + ',g,$G2:$G' + R + ','
      + 'col,INDEX(' + K + '!$A$2:$' + LC + ',0,MATCH(' + L + '$1,' + K + '!$A$1:$' + LC + '$1,0)),'
      + 'q,IFERROR(VLOOKUP(k,{mk,col},2,FALSE),0),'
      + 'w,IFERROR(VLOOKUP(k,{mk,' + K + '!$J$2:$J},2,FALSE),0),'
      + 'IF((n="")+(w=0)+(q=0),"",q*g/w)))');
  }
  fsp.getRange(2, 8, 1, chems.length).setFormulas([row]);
  SpreadsheetApp.flush();

  var n = Math.min(fsp.getLastRow(), 6);
  if (n >= 2) {
    fsp.getRange(2, 1, n-1, 7 + chems.length).getDisplayValues().forEach(function(r, i){
      var sum = 0;
      for (var j = 7; j < r.length; j++) { var x = parseFloat(r[j]); if (!isNaN(x)) sum += x; }
      Logger.log('row ' + (i+2) + ' | tank=' + r[0] + ' | ' + r[1] + ' | ' + r[3] +
                 ' | E=' + r[4] + ' G=' + r[6] + ' || SUMchem=' + Math.round(sum*1000)/1000);
    });
  }
  if (refilter) fsp.getRange(1, 1, maxR, 7 + chems.length).createFilter();

  var t1 = Date.now();
  ['CR-01','MX-01','SP-01','ST-01','RT-01'].forEach(function(nm){
    var s = SS.getSheetByName(nm); if (s) s.getDataRange().getValues();
  });
  var after = Date.now() - t1;
  Logger.log('หลังแก้: อ่าน 5 ชีตแบบ doGet = ' + after + ' ms (ก่อนหน้า ' + before + ' ms)');
  ss.toast('Form Sprayer เบาแล้ว + รองรับแถวใหม่ตลอด', 'Slim2', 8);
}


// ═════════════════════════════════════════════════════════════════
//  SR-01 · Spray Request (ขออนุมัติพ่นสาร) — added
//  ชีตที่สร้างอัตโนมัติ: "SR-01" (รายการคำขอ) และ "SR-Deleted" (ID ที่ลบแล้ว)
//  เรียก srUpsert_/srDelete_ จากส่วนที่ doPost ล็อกไว้แล้วเท่านั้น (ไม่ล็อกซ้ำ)
// ═════════════════════════════════════════════════════════════════
var SR_SHEET = 'SR-01';
var SR_DEL_SHEET = 'SR-Deleted';
var SR_HEADERS = ['ID', 'Season', 'RequestDate', 'Requester', 'Plot', 'AreaHa', 'Crop', 'Pest', 'BeforePct',
  'Sprayer', 'PlannedDate', 'Chemicals', 'Reason', 'Status', 'Approver', 'ApprovedDate', 'ApproverComment',
  'SprayDate', 'Evaluations', 'EfficiencyPct', 'UpdatedAt', 'Json'];
var SR_EXTRA = ['Kind', 'MixRounds', 'FinishDate', 'FinishHa', 'ShortReason', 'ClosedBy', 'EvalDue'];

function srSheet_() {
  var sh = SS.getSheetByName(SR_SHEET);
  if (!sh) {
    sh = SS.insertSheet(SR_SHEET);
    sh.appendRow(SR_HEADERS);
    sh.setFrozenRows(1);
  }
  if (sh.getRange(1, SR_HEADERS.length + 1).getValue() !== SR_EXTRA[0]) {
    sh.getRange(1, SR_HEADERS.length + 1, 1, SR_EXTRA.length).setValues([SR_EXTRA]);
  }
  return sh;
}

function srDelSheet_() {
  var sh = SS.getSheetByName(SR_DEL_SHEET);
  if (!sh) {
    sh = SS.insertSheet(SR_DEL_SHEET);
    sh.appendRow(['ID', 'DeletedAt']);
  }
  return sh;
}

function srDeletedIds_() {
  var sh = srDelSheet_();
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 1).getValues().map(function (r) { return String(r[0]); });
}

function srEff_(r) {
  var b = parseFloat(r.before), list = (r.evals || []), sum = 0, n = 0;
  for (var i = 0; i < list.length; i++) {
    var a = parseFloat(list[i].after);
    if (b > 0 && !isNaN(a)) { sum += (b - a) / b; n++; }
  }
  return n ? Math.round(sum / n * 1000) / 10 : '';
}

function srDue_(r) {
  if (!r.sdate) return '';
  var p = String(r.sdate).split('-');
  var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]) + 3);
  return Utilities.formatDate(d, 'Asia/Phnom_Penh', 'yyyy-MM-dd');
}

function srRow_(r) {
  var chems = (r.chems || []).map(function (c) {
    return c.name + ' ' + c.rate + ' ' + c.unit + '/Ha' + (c.actual != null ? ' (actual ' + c.actual + ')' : '');
  }).join(' | ');
  var evals = (r.evals || []).map(function (e) { return e.date + ': ' + e.after + '%'; }).join(' | ');
  var rounds = (r.rounds || []).map(function (x) { return x.mxId; }).join(' ');
  return [r.id, r.season || '', r.rdate || '', r.who || '', r.plot || '', r.area || '', r.crop || '', r.pest || '',
    r.before, r.sprayer || '', r.pdate || '', chems, r.reason || '', r.status || '', r.apv || '', r.adate || '',
    r.acom || '', r.sdate || '', evals, srEff_(r), r.updatedAt || '', JSON.stringify(r),
    r.kind === 'ev' ? 'EV' : 'SR', rounds, r.kind === 'ev' ? '' : (r.sdate || ''), r.farea || '', r.fshort || '', r.fby || '', srDue_(r)];
}

function srUpsert_(rec) {
  if (!rec || !rec.id) return;
  var id = String(rec.id);
  if (srDeletedIds_().indexOf(id) >= 0) return;
  var sh = srSheet_();
  var last = sh.getLastRow();
  var ids = last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues() : [];
  var row = 0;
  for (var i = 0; i < ids.length; i++) { if (String(ids[i][0]) === id) { row = i + 2; break; } }
  var old = null;
  if (row) {
    var oldJson = String(sh.getRange(row, SR_HEADERS.length).getValue() || '');
    try {
      old = JSON.parse(oldJson);
      if (old && String(old.updatedAt || '') > String(rec.updatedAt || '')) return;
    } catch (err) { old = null; }
  }
  var vals = srRow_(rec);
  if (row) sh.getRange(row, 1, 1, vals.length).setValues([vals]);
  else sh.appendRow(vals);
  srEvents_(old, rec, !row);
}

function srDelete_(id) {
  if (!id) return;
  id = String(id);
  var sh = srSheet_();
  var last = sh.getLastRow();
  if (last >= 2) {
    var ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (var i = ids.length - 1; i >= 0; i--) { if (String(ids[i][0]) === id) sh.deleteRow(i + 2); }
  }
  if (srDeletedIds_().indexOf(id) < 0) srDelSheet_().appendRow([id, new Date().toISOString()]);
}

function srList_() {
  var sh = srSheet_();
  var last = sh.getLastRow();
  if (last < 2) return [];
  var vals = sh.getRange(2, SR_HEADERS.length, last - 1, 1).getValues();
  var out = [];
  for (var i = 0; i < vals.length; i++) {
    try { var o = JSON.parse(vals[i][0]); if (o && o.id) out.push(o); } catch (err) { }
  }
  return out;
}

function srFmtD_(s) { var p = String(s || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : (s || '-'); }
function srN_(x) { x = parseFloat(x); return isNaN(x) ? '-' : String(Math.round(x * 100) / 100); }
function srAppUrl_() { return PropertiesService.getScriptProperties().getProperty('APP_URL') || 'https://atomnet16.github.io/Jirayu/'; }
function srChemLines_(r) {
  return (r.chems || []).map(function (c) {
    return '• ' + c.name + ' ' + srN_(c.rate) + ' ' + c.unit + '/Ha = ' + srN_(c.rate * r.area) + ' ' + c.unit;
  }).join('\n');
}

function srEvents_(old, r, isNew) {
  try {
    if (r.kind === 'ev') return;
    var head = r.id + ' · ' + (r.plot || '-') + ' · ' + srN_(r.area) + ' Ha';
    if (isNew) {
      srLine_('📝 ขออนุมัติการฉีดพ่น\n' + head + '\nผู้ขอ: ' + (r.who || '-') + '\nวันที่ขอ: ' + srFmtD_(r.rdate) +
        '\nปัญหา: ' + (r.pest || '-') + ' (ระบาดก่อนพ่น ' + srN_(r.before) + '%)\nแผนพ่น: ' + srFmtD_(r.pdate) + (r.sprayer ? ' · ' + r.sprayer : '') +
        '\nสารเคมี:\n' + srChemLines_(r) + (r.reason ? '\nเหตุผล: ' + r.reason : '') + '\n\nสถานะ: รออนุมัติ\n' + srAppUrl_());
      return;
    }
    if (!old) return;
    if ((r.editCount || 0) > (old.editCount || 0)) {
      srLine_('✏️ แก้ไขคำขอ (กลับเป็นรออนุมัติ)\n' + head + '\nผู้ขอ: ' + (r.who || '-') + '\nสารเคมี:\n' + srChemLines_(r) + '\n' + srAppUrl_());
      return;
    }
    if (old.status !== r.status && (r.status === 'approved' || r.status === 'rejected')) {
      srLine_((r.status === 'approved' ? '✅ อนุมัติแล้ว' : '❌ ไม่อนุมัติ') + '\n' + head + '\nโดย: ' + (r.apv || '-') +
        (r.acom ? '\nความเห็น: ' + r.acom : '') + (r.status === 'approved' ? '\nพิมพ์ใบเบิกและเริ่ม Mixing ได้ในแอป' : ''));
      return;
    }
    var oldN = (old.rounds || []).length, newN = (r.rounds || []).length;
    if (newN > oldN) {
      var x = r.rounds[newN - 1];
      var usedTxt = Object.keys(x.used || {}).map(function (k) { return '• ' + k + ' ' + srN_(x.used[k]); }).join('\n');
      var ad = 0; (r.rounds || []).forEach(function (q) { ad += parseFloat(q.area) || 0; });
      srLine_('⚗️ Mixing รอบที่ ' + newN + ' (' + x.mxId + ')\n' + head + '\nวันที่: ' + srFmtD_(x.date) +
        (x.area > 0 ? '\nพ่นรอบนี้: ' + srN_(x.area) + ' Ha (สะสม ' + srN_(ad) + ' / ' + srN_(r.area) + ' Ha)' : '') +
        '\nสารที่ผสม:\n' + (usedTxt || '-') + (x.fin === 'ongoing' ? '\nสถานะ: ยังพ่นไม่จบ' + (x.why ? ' (' + x.why + ')' : '') : ''));
    }
    if (!old.sdate && r.sdate) {
      var first = (r.rounds && r.rounds.length) ? r.rounds[0].date : r.sdate;
      var actual = (r.chems || []).map(function (c) {
        return '• ' + c.name + ' ใช้จริง ' + srN_(c.actual) + ' ' + c.unit + '/Ha (ขอ ' + srN_(c.rate) + ')';
      }).join('\n');
      srLine_('🏁 พ่นจบแปลง\n' + head + '\nช่วงพ่น: ' + srFmtD_(first) + ' – ' + srFmtD_(r.sdate) + ' (' + (r.rounds || []).length + ' รอบ Mixing)' +
        '\nพื้นที่: ' + srN_(r.farea) + ' / ' + srN_(r.area) + ' Ha' + (r.fshort ? '\nเหตุผลที่ไม่ครบ: ' + r.fshort : '') +
        '\n' + actual + '\nผู้ปิดงาน: ' + (r.fby || '-') + '\nนัดประเมินผล: ' + srFmtD_(srDue_(r)));
    }
    if (old.sdate && (r.evals || []).length > (old.evals || []).length) {
      var e = r.evals[r.evals.length - 1], b = parseFloat(r.before), a = parseFloat(e.after);
      srLine_('📊 บันทึกผลประเมินแล้ว\n' + head + '\nก่อนพ่น ' + srN_(b) + '% → หลังพ่น ' + srN_(a) + '%' +
        (b > 0 ? '\nประสิทธิภาพ: ' + Math.round((b - a) / b * 100) + '%' : '') + (e.phyto ? '\nพิษต่อพืช: ' + e.phyto : '') + '\nโดย: ' + (e.by || '-'));
    }
  } catch (err) { }
}

var RF_CFG_SS = '1bgFIKyiPiTKFln7YkWAsRiXg8UTMJR4ft6i4YlfruJ8';   // Rainfall Record (ชีต AppConfig)
// ใช้ LINE token/target เดียวกับแอป Rainfall: Script properties ก่อน ถ้าไม่มีอ่านจาก AppConfig ของ Rainfall
function lineCfg_() {
  var p = PropertiesService.getScriptProperties();
  var token = p.getProperty('LINE_TOKEN') || '', to = p.getProperty('LINE_TO') || '', src = 'props';
  if (!token || !to) {
    src = 'rainfall';
    try {
      var rows = SpreadsheetApp.openById(RF_CFG_SS).getSheetByName('AppConfig').getDataRange().getValues();
      var g = function (k) { for (var i = 0; i < rows.length; i++) if (rows[i][0] === k) return String(rows[i][1]).trim(); return ''; };
      token = token || g('LINE_TOKEN'); to = to || g('LINE_TARGET');
    } catch (err) { src = 'error'; }
  }
  return { token: token, to: to, src: src };
}

function srLine_(text) {
  try {
    var c = lineCfg_();
    if (!c.token || !c.to) return 0;
    var r = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/push', {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + c.token },
      payload: JSON.stringify({ to: c.to, messages: [{ type: 'text', text: String(text).substring(0, 4900) }] }),
      muteHttpExceptions: true
    });
    return r.getResponseCode();
  } catch (err) { SR_LAST_ERR_ = String(err && err.message ? err.message : err); return -1; }
}

function srDailyReminders_() {
  var today = Utilities.formatDate(new Date(), 'Asia/Phnom_Penh', 'yyyy-MM-dd');
  function diff(a, b) { var p = a.split('-'), q = b.split('-'); return Math.round((new Date(+q[0], +q[1] - 1, +q[2]) - new Date(+p[0], +p[1] - 1, +p[2])) / 86400000); }
  var due = [], closeIt = [];
  srList_().forEach(function (r) {
    if (r.kind === 'ev' || r.status !== 'approved') return;
    if (r.sdate && !(r.evals || []).length) {
      var d = diff(srDue_(r), today);
      if (d >= 0 && d <= 7) due.push('• ' + r.plot + ' (' + r.id + ') จบแปลง ' + srFmtD_(r.sdate) + (d === 0 ? ' · ครบกำหนดวันนี้' : ' · เลยกำหนด ' + d + ' วัน'));
    } else if (!r.sdate && (r.rounds || []).length) {
      var lastR = r.rounds[r.rounds.length - 1].date;
      if (lastR && diff(lastR, today) >= 3) closeIt.push('• ' + r.plot + ' (' + r.id + ') Mixing ล่าสุด ' + srFmtD_(lastR));
    }
  });
  if (due.length) srLine_('📊 ถึงกำหนดประเมินผลหลังพ่น (3 วัน)\n' + due.join('\n') + '\nบันทึก % ศัตรูพืชหลังพ่น: ' + srAppUrl_());
  if (closeIt.length) srLine_('🏁 พ่นต่อเนื่องเกิน 3 วันแล้ว — จบแปลงหรือยังพ่นอยู่?\n' + closeIt.join('\n') + '\n' + srAppUrl_());
}

function srInstallTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'srDailyReminders_') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('srDailyReminders_').timeBased().everyDays(1).atHour(8).inTimezone('Asia/Phnom_Penh').create();
}


// ═══════════════════════ LB-01 · คนงานรายวัน ═══════════════════════
var LB_SHEET = 'LB-01';
var LB_DEL_SHEET = 'LB-Deleted';
var LB_HEADERS = ['Date', 'RecordID', 'Recorder', 'Plot', 'Activity', 'Activity_EN', 'Contractor', 'Workers', 'Hours', 'ShortReason',
  'OTWorkers', 'OTHours', 'ManHours', 'OTManHours', 'ManDays', 'UpdatedAt', 'Json'];
var LB_EXTRA = ['Supervisor', 'Shift', 'OTDetail'];
var LB_STD_H = 8;
var LB_TH_MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

var LB_ACT_EN = { 'แม่ครัวกัมพูชา': 'Cambodian cook', 'แม่ครัวไทย': 'Thai cook', 'แม่บ้าน': 'Housekeeper', 'อบข้าวโพด': 'Corn drying', 'ระบบน้ำ': 'Irrigation system', 'ช่วยช่าง': 'Mechanic assistant', 'ขายข้าวโพด': 'Corn sales', 'เตรียมปูน': 'Lime preparation', 'ผสมยา': 'Chemical mixing', 'ถอนหญ้า': 'Weeding', 'ใส่ปุ๋ย': 'Fertilizing', 'ตัดแต่งกิ่ง': 'Pruning', 'ปลูก / ซ่อมปลูก': 'Planting / replanting', 'ปลูก': 'Planting', 'เก็บเกี่ยว': 'Harvesting', 'เก็บขยะ / ทำความสะอาดแปลง': 'Litter picking / field cleaning', 'ขนย้าย': 'Hauling', 'กวาดกองข้าวโพด': 'Corn pile sweeping', 'ถอนต้น': 'Plant pulling', 'กลบโคน': 'Earthing up', 'เก็บฝัก': 'Cob picking', 'เก็บฝักข้าวโพด': 'Corn cob picking', 'ทำรุ่น': 'Making rows', 'หว่านปุ๋ย': 'Fertilizer Spread' };
function lbActEn_(a) { a = String(a || '').trim(); if (!a) return ''; if (LB_ACT_EN[a]) return LB_ACT_EN[a]; return /^[\x20-\x7E]+$/.test(a) ? a : ''; }

function lbSheet_() {
  var sh = SS.getSheetByName(LB_SHEET);
  if (!sh) { sh = SS.insertSheet(LB_SHEET); sh.appendRow(LB_HEADERS); sh.setFrozenRows(1); }
  else if (String(sh.getRange(1, 6).getValue()) !== 'Activity_EN') {   // migrate: insert Activity_EN next to Activity (col F)
    sh.insertColumnAfter(5); sh.getRange(1, 6).setValue('Activity_EN');
    var lastR = sh.getLastRow();
    if (lastR >= 2) { var acts = sh.getRange(2, 5, lastR - 1, 1).getValues(); sh.getRange(2, 6, lastR - 1, 1).setValues(acts.map(function (r) { return [lbActEn_(r[0])]; })); }
  }
  if (sh.getRange(1, LB_HEADERS.length + LB_EXTRA.length).getValue() !== LB_EXTRA[LB_EXTRA.length - 1]) {
    sh.getRange(1, LB_HEADERS.length + 1, 1, LB_EXTRA.length).setValues([LB_EXTRA]);
  }
  return sh;
}
function lbDelSheet_() {
  var sh = SS.getSheetByName(LB_DEL_SHEET);
  if (!sh) { sh = SS.insertSheet(LB_DEL_SHEET); sh.appendRow(['ID', 'DeletedAt']); }
  return sh;
}
function lbDeletedIds_() {
  var sh = lbDelSheet_(), last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 1).getValues().map(function (r) { return String(r[0]); });
}
function lbRowsOf_(id) {
  var sh = lbSheet_(), last = sh.getLastRow(), out = [];
  if (last < 2) return out;
  var ids = sh.getRange(2, 2, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === id) out.push(i + 2);
  return out;
}
function lbOtGroups_(x) { var a = Array.isArray(x.ot) ? x.ot : ((Number(x.otW) > 0 || Number(x.otH) > 0) ? [{ n: x.otW, h: x.otH }] : []); return a.map(function (g) { return { n: Number(g.n) || 0, h: Number(g.h) || 0 }; }).filter(function (g) { return g.n > 0 || g.h > 0; }); }
function lbOtMH_(x) { return lbOtGroups_(x).reduce(function (s, g) { return s + g.n * g.h; }, 0); }
function lbOtText_(x) { return lbOtGroups_(x).map(function (g) { return g.n + ' คน × ' + g.h + ' ชม.'; }).join(' + '); }
function lbUpsert_(rec) {
  if (!rec || !rec.id) return;
  var id = String(rec.id);
  if (lbDeletedIds_().indexOf(id) >= 0) return;
  var sh = lbSheet_(), rows = lbRowsOf_(id);
  if (rows.length) {
    try {
      var old = JSON.parse(String(sh.getRange(rows[0], LB_HEADERS.length).getValue() || ''));
      if (old && String(old.updatedAt || '') > String(rec.updatedAt || '')) return;
    } catch (err) { }
    for (var j = rows.length - 1; j >= 0; j--) sh.deleteRow(rows[j]);
  }
  var json = JSON.stringify(rec);
  (rec.rows || []).forEach(function (x) {
    sh.appendRow(lbRowVals_(rec, x, json));
  });
}
function lbDelete_(id) {
  if (!id) return;
  id = String(id);
  var sh = lbSheet_(), rows = lbRowsOf_(id);
  for (var j = rows.length - 1; j >= 0; j--) sh.deleteRow(rows[j]);
  if (lbDeletedIds_().indexOf(id) < 0) lbDelSheet_().appendRow([id, new Date().toISOString()]);
}
// ── LB-01: ให้ Sheet กับข้อมูลในแอปตรงกันเสมอ ──
// แอปอ่านจากคอลัมน์ Json ; ถ้ามีคนแก้ค่าในแถวของ Sheet (หรือลบแถว) ค่าในแถวจะไม่ตรงกับ Json
// → ถือว่าค่าที่แก้ใน Sheet ชนะ: สร้างบันทึกใหม่จากแถว, updatedAt = ตอนนี้, เขียนแถว + Json กลับ (ในตำแหน่งเดิม)
// บันทึกที่เคยมีแต่แถวหายหมด (ลบใน Sheet) → บันทึกเป็นลบแล้วใน LB-Deleted แอปจะลบตาม
function lbRowVals_(rec, x, json) {
  var w = Number(x.workers) || 0, h = x.hours === '' || x.hours == null ? LB_STD_H : Number(x.hours), omh = lbOtMH_(x), ow = lbOtGroups_(x).reduce(function (a, g) { return a + g.n; }, 0), oh = ow > 0 ? omh / ow : 0;
  return ["'" + rec.date, String(rec.id), rec.who || '', x.plot || '', x.act || '', lbActEn_(x.act), x.con || '', w, h, x.short || '', ow, oh,
    w * h, omh, Math.round(w * h / LB_STD_H * 100) / 100, rec.updatedAt || '', json, x.sup || '', x.shift || 'Day', lbOtText_(x)];
}
function lbCol_(n) { var i = LB_HEADERS.indexOf(n); return i >= 0 ? i : LB_HEADERS.length + LB_EXTRA.indexOf(n); }
function lbTxt_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, SS.getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  return String(v == null ? '' : v).replace(/^'/, '').trim();
}
function lbNumC_(v) { var n = Number(v); return isNaN(n) ? 0 : n; }
function lbCells_(r) {
  return { date: lbTxt_(r[lbCol_('Date')]), who: lbTxt_(r[lbCol_('Recorder')]), plot: lbTxt_(r[lbCol_('Plot')]), act: lbTxt_(r[lbCol_('Activity')]),
    con: lbTxt_(r[lbCol_('Contractor')]), w: lbNumC_(r[lbCol_('Workers')]), h: lbNumC_(r[lbCol_('Hours')]), short: lbTxt_(r[lbCol_('ShortReason')]),
    ow: lbNumC_(r[lbCol_('OTWorkers')]), oh: lbNumC_(r[lbCol_('OTHours')]), sup: lbTxt_(r[lbCol_('Supervisor')]), shift: lbTxt_(r[lbCol_('Shift')]) || 'Day' };
}
function lbEqN_(a, b) { return Math.abs(a - b) < 1e-6; }
function lbSameCells_(a, b) {
  return a.date === b.date && a.who === b.who && a.plot === b.plot && a.act === b.act && a.con === b.con && lbEqN_(a.w, b.w) && lbEqN_(a.h, b.h)
    && a.short === b.short && lbEqN_(a.ow, b.ow) && lbEqN_(a.oh, b.oh) && a.sup === b.sup && a.shift === b.shift;
}
function lbSupNick_(full) {
  var m = { 'suthisa sudsalai': 'Ning', 'nirut phayachai': 'Nirut', 'ariyapas pattanapornpaisarn': 'M', 'so cheata': 'Cheata', 'jirayu nantalakha': 'Jirayu', 'academy': 'Tee', 'krissanapon intayung': 'Bo', 'kridsada': 'Aw' };
  return m[String(full || '').trim().toLowerCase()] || '';
}
// คืนบันทึกใหม่ถ้าแถวใน Sheet ถูกแก้ ; คืน null ถ้าตรงกับ Json อยู่แล้ว
function lbFromSheet_(rec, rows) {
  var cur = rows.map(lbCells_), src = rec.rows || [];
  var exp = src.map(function (x) { return lbCells_(lbRowVals_(rec, x, '')); });
  if (cur.length === exp.length && cur.every(function (c, i) { return lbSameCells_(c, exp[i]); })) return null;
  var used = {}, out = [];
  cur.forEach(function (c, i) {
    var k = -1, j;
    if (cur.length === exp.length) k = i;
    else {
      for (j = 0; j < exp.length && k < 0; j++) if (!used[j] && lbSameCells_(c, exp[j])) k = j;
      for (j = 0; j < exp.length && k < 0; j++) if (!used[j] && c.plot === exp[j].plot && c.act === exp[j].act && c.shift === exp[j].shift && c.con === exp[j].con) k = j;
    }
    if (k >= 0) used[k] = 1;
    var x = k >= 0 ? JSON.parse(JSON.stringify(src[k])) : { ot: [], otW: 0, otH: 0 }, e = k >= 0 ? exp[k] : null;
    x.plot = c.plot; x.act = c.act; x.con = c.con; x.shift = c.shift;
    if (!e || c.sup !== e.sup) { x.sup = c.sup; x.supS = lbSupNick_(c.sup); }
    if (!e || !lbEqN_(c.w, e.w) || !lbEqN_(c.h, e.h)) { x.workers = c.w; x.hours = c.h; delete x.fullW; delete x.fullH; delete x.part; delete x.why; }
    if (!e || c.short !== e.short) { x.short = c.short; if (x.fullW !== undefined) x.why = c.short; }
    if (!e || !lbEqN_(c.ow, e.ow) || !lbEqN_(c.oh, e.oh)) { x.ot = (c.ow > 0 && c.oh > 0) ? [{ n: c.ow, h: c.oh }] : []; x.otW = c.ow; x.otH = c.oh; }
    out.push(x);
  });
  var nr = JSON.parse(JSON.stringify(rec));
  nr.rows = out;
  for (var i = 0; i < cur.length; i++) { if (cur[i].date && cur[i].date !== rec.date) { nr.date = cur[i].date; break; } }
  for (i = 0; i < cur.length; i++) { if (cur[i].who && cur[i].who !== rec.who) { nr.who = cur[i].who; break; } }
  nr.updatedAt = new Date().toISOString(); nr.editCount = (rec.editCount || 0) + 1; nr.sheetEditedAt = nr.updatedAt;
  return nr;
}
function lbIndexSheet_() {
  var sh = SS.getSheetByName('LB-Index');
  if (!sh) { sh = SS.insertSheet('LB-Index'); sh.appendRow(['ID', 'FirstSeen']); try { sh.hideSheet(); } catch (e) { } }
  return sh;
}
// ทะเบียน id ที่เคยมีใน LB-01: id ที่เคยมีแต่แถวหายหมด = ถูกลบใน Sheet → ใส่ LB-Deleted
function lbTrackIds_(present) {
  var ix = lbIndexSheet_(), last = ix.getLastRow();
  var known = last >= 2 ? ix.getRange(2, 1, last - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
  var del = lbDeletedIds_(), now = new Date().toISOString(), kn = {};
  known.forEach(function (id) {
    kn[id] = 1;
    if (id && !present[id] && del.indexOf(id) < 0) lbDelSheet_().appendRow([id, now, 'removed in sheet']);
  });
  var add = Object.keys(present).filter(function (id) { return !kn[id]; }).map(function (id) { return [id, now]; });
  if (add.length) ix.getRange(ix.getLastRow() + 1, 1, add.length, 2).setValues(add);
}
function lbList_() {
  var lock = LockService.getScriptLock(), locked = false;
  try { locked = lock.tryLock(15000); } catch (e) { }
  try {
    var sh = lbSheet_(), last = sh.getLastRow(), W = LB_HEADERS.length + LB_EXTRA.length, JC = LB_HEADERS.length - 1;
    var vals = last >= 2 ? sh.getRange(2, 1, last - 1, W).getValues() : [];
    var groups = {}, order = [];
    for (var i = 0; i < vals.length; i++) {
      var id = String(vals[i][1] || '').trim(); if (!id) continue;
      if (!groups[id]) { groups[id] = []; order.push(id); }
      groups[id].push(i);
    }
    if (locked) {   // เติม/แก้ Activity_EN ให้ตรงตารางชื่อ (เมื่อเพิ่มชื่อใหม่ แถวเก่าจะได้ด้วย)
      var AE = lbCol_('Activity_EN'), AC = lbCol_('Activity');
      for (var q = 0; q < vals.length; q++) { var en = lbActEn_(vals[q][AC]); if (String(vals[q][1] || '') && lbTxt_(vals[q][AE]) !== en) { sh.getRange(q + 2, AE + 1).setValue(en); vals[q][AE] = en; } }
    }
    var out = [];
    order.forEach(function (id) {
      var g = groups[id], rec = null;
      for (var k = 0; k < g.length && !rec; k++) { try { var o = JSON.parse(vals[g[k]][JC]); if (o && String(o.id) === id) rec = o; } catch (err) { } }
      if (!rec) return;
      if (locked) {
        var nr = null;
        try { nr = lbFromSheet_(rec, g.map(function (r) { return vals[r]; })); } catch (err) { nr = null; }
        if (nr) {
          var json = JSON.stringify(nr);
          nr.rows.forEach(function (x, j) { sh.getRange(g[j] + 2, 1, 1, W).setValues([lbRowVals_(nr, x, json)]); });
          rec = nr;
        }
      }
      out.push(rec);
    });
    if (locked) { try { lbTrackIds_(groups); } catch (err) { } }
    return out;
  } finally { if (locked) lock.releaseLock(); }
}
function lbR_(x) { return Math.round(x * 10) / 10; }
function lbH_(x) { return x.hours === '' || x.hours == null ? LB_STD_H : Number(x.hours); }
function lbSup_(x) { var m = { ning: 'SUTHISA SUDSALAI', nirut: 'NIRUT PHAYACHAI', m: 'ARIYAPAS PATTANAPORNPAISARN', cheata: 'So Cheata', jirayu: 'JIRAYU NANTALAKHA', tee: 'Academy', bo: 'KRISSANAPON INTAYUNG', aw: 'Kridsada' }; var v = String(x.sup || x.supS || '').trim(); return m[v.toLowerCase()] || v; }
// ข้อความสรุปรายวัน (จัดกลุ่มตามสถานที่) รูปแบบเดียวกับแอป Rainfall
function lbSummaryText_(date) {
  if (!date) return '';
  var all = lbList_(), day = all.filter(function (r) { return r.date === date; });
  if (!day.length) return '';
  var by = {}, order = [], n = 0, tw = 0, tn = 0, tmh = 0, tot = 0;
  day.forEach(function (r) {
    (r.rows || []).forEach(function (x) {
      var pl = x.plot || '-';
      if (!by[pl]) { by[pl] = { lines: [], w: 0, night: 0 }; order.push(pl); }
      var s = by[pl], w = Number(x.workers) || 0, h = lbH_(x), omh = lbOtMH_(x), sp = lbSup_(x);
      s.w += w; if (x.shift === 'Night') s.night += w; n++; tw += w; if (x.shift === 'Night') tn += w; tmh += w * h; tot += omh;
      s.lines.push('• ' + x.act + ' ' + w + (x.shift === 'Night' ? ' กะดึก' : '') +
        (sp ? ' (' + sp + ')' : '') + (x.con ? ' [' + x.con + ']' : '') +
        (h < LB_STD_H ? ' ' + h + ' ชม.' + (x.short ? ' ' + x.short : '') : '') + (omh > 0 ? ' | OT ' + lbOtText_(x) : ''));
    });
  });
  order.sort(function (a, b) { var r = { Office: 0, Silo: 1 }; var ra = r[a] === undefined ? 2 : r[a], rb = r[b] === undefined ? 2 : r[b]; return ra - rb || (a < b ? -1 : 1); });
  var p = date.split('-');
  var msg = '👷 Mega Farm Daily Labor\n📅 ' + Number(p[2]) + '/' + Number(p[1]) + '/' + p[0] + ' — ' + n + ' รายการ\n';
  order.forEach(function (pl) {
    var s = by[pl];
    msg += '\n📍 ' + pl + ' — ' + s.w + ' คน' + (s.night > 0 ? ' (กะดึก ' + s.night + ')' : '') + '\n' + s.lines.join('\n') + '\n';
  });
  msg += '\n📊 รวมวันนี้: ' + tw + ' คน' + (tn > 0 ? ' (กะดึก ' + tn + ')' : '') + ' · ' + lbR_(tmh / LB_STD_H) + ' แรง-วัน' + (tot > 0 ? ' · OT ' + lbR_(tot) + ' คน·ชม.' : '');
  var ym = p[0] + '-' + p[1], mon = {}, monOrder = [], days = {}, mmd = 0;
  all.forEach(function (r) {
    if (String(r.date).slice(0, 7) !== ym || r.date > date) return;
    days[r.date] = 1;
    (r.rows || []).forEach(function (x) {
      var pl = x.plot || '-', md = (Number(x.workers) || 0) * lbH_(x) / LB_STD_H;
      if (!mon[pl]) { mon[pl] = 0; monOrder.push(pl); }
      mon[pl] += md; mmd += md;
    });
  });
  msg += '\n\n📆 สะสมเดือน ' + LB_TH_MONTH[Number(p[1]) - 1] + ' ' + p[0] + ' (ถึงวันที่ ' + Number(p[2]) + ')\nรวม: ' + lbR_(mmd) + ' แรง-วัน · ' + Object.keys(days).length + ' วันทำงาน';
  monOrder.sort(function (a, b) { return mon[b] - mon[a]; });
  monOrder.forEach(function (pl) { msg += '\n' + pl + ': ' + lbR_(mon[pl]) + ' แรง-วัน'; });
  return msg;
}
function lbToday_() { return Utilities.formatDate(new Date(), 'Asia/Phnom_Penh', 'yyyy-MM-dd'); }
// รันอัตโนมัติ 18:00 (ติดตั้งด้วย lbInstallTrigger ครั้งเดียว) — ส่งเฉพาะวันที่มีข้อมูล
function lbDailyLine_() { var t = lbSummaryText_(lbToday_()); if (t) srLine_(t); }
function lbInstallTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'lbDailyLine_') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('lbDailyLine_').timeBased().everyDays(1).atHour(18).inTimezone('Asia/Phnom_Penh').create();
}
// ดูตัวอย่างข้อความใน Execution log โดยไม่ส่ง LINE
function lbPreview() { Logger.log(lbSummaryText_(lbToday_()) || '(ยังไม่มีข้อมูลวันนี้)'); }

// รันครั้งเดียวจาก editor เพื่อขอสิทธิ์ 'เชื่อมต่อบริการภายนอก' (UrlFetchApp) และตรวจว่า LINE token ใช้ได้ — ไม่ส่งข้อความ
function srAuthorize() {
  var c = lineCfg_();
  if (!c.token) { Logger.log('ไม่พบ LINE token (src=' + c.src + ')'); return; }
  var r = UrlFetchApp.fetch('https://api.line.me/v2/bot/info', { headers: { Authorization: 'Bearer ' + c.token }, muteHttpExceptions: true });
  Logger.log('LINE bot/info HTTP ' + r.getResponseCode() + (r.getResponseCode() === 200 ? ' OK (token ใช้ได้, src=' + c.src + ', target ตั้งแล้ว=' + !!c.to + ')' : ' — token ใช้ไม่ได้'));
}
