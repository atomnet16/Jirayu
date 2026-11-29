function RUN_ChemPlotSummary() { return buildChemPlotSummary(); }

// ═══════════════════════════════════════════════════════════════════
//  สรุปสาร-แปลง  (Chemical per plot per day)
//  1 แถว = วันที่ · แปลง · สาร 1 ตัว  →  เอาไป Pivot ต่อได้ทันที
//
//  ที่มาของตัวเลข: สารในถัง × (น้ำที่แปลงนั้นใช้ ÷ น้ำรวมในถัง)
//  - SP ใหม่ผูกกับถังด้วย MxId
//  - SP เก่าไม่มี MxId → เทียบ วันที่ + แปลง กับ MX-01 (อาจได้หลายถัง รวมกันแล้วเฉลี่ย)
//
//  ใช้งาน: รัน buildChemPlotSummary() หนึ่งครั้งเพื่อสร้าง/รีเฟรชทั้งแท็บ
// ═══════════════════════════════════════════════════════════════════

var CHEM_PLOT_SHEET = 'สรุปสาร-แปลง';

// หน่วยของสารแต่ละตัว (ตรงกับ CHEMS ใน index.html)
var CHEM_UNITS = {
  'Emamecthrin':'Kg','Belt':'Kg','Lufenuron':'L','Fipronil':'L','Altacor':'Kg','Profenofos':'L',
  'Actara (Thiamethoxam)':'Kg','Eforia':'L','Amrarar':'Kg','Spirotetramat':'L','Chlorfenapyr':'L',
  'Bifentrin (Talstar)':'L','Methomyl':'Kg','Glyphosate':'L','Dual Gold':'L','2,4-D':'L','Clio Pro':'L',
  'Atrazine':'Kg','Nicosulfuron (Green)':'L','Nicosulfuron (Yellow)':'L','Sumisoya':'Kg','Glufosinate':'L',
  'Pendimethalin':'L','Acetochlor':'L','Imazetapyr (Pursuit)':'L','Indaziflam (Becano)':'L',
  'Metribuzin (Sencor)':'Kg','Quizalofop (Clifton)':'L','Fomesafen (Flex)':'L','Fomesafen (Farma)':'L',
  'Ametryn 80':'Kg','Fluazifop':'L','Carbendazim':'L','Nativo':'Kg','Atemis':'L','Mammoth Zinc':'L',
  'Mammoth Ca+B':'L','Surfactant':'L','K30':'L','CoMo':'L','Levos':'Kg','MgSO4':'Kg','Euro seed':'L',
  'Fergan':'L','Vetget oil':'L','Virtus':'Kg','NEWGREEN':'Kg','Urea':'Kg',
  'Aquacon':'L','Reflect':'L','Eysan':'L','Vayego':'L','Antracol':'Kg'
};

// คอลัมน์ของ MX-01 ที่ "ไม่ใช่" ชื่อสาร — ที่เหลือถือเป็นสารทั้งหมด
var MX_NON_CHEM_COLS = ['ID','Date','Time','Mixer','Plot','Sprayer','WaterPerTank','TotalWater',
  'SprayType','CropType','Season','Note','CreatedAt','UpdatedAt',
  'Water/Tank(L)','Total Water(L)','Tanks','Chemicals','v2',
  'TankNo','Stage','Supervisor'];

function cpsNormDate(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  var s = String(v || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.substring(0, 10);
  if (/^\d{4}\/\d{2}\/\d{2}$/.test(s)) return s.replace(/\//g, '-');
  return s;
}
function cpsNum(v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; }
function cpsUnit(name) { return CHEM_UNITS[name] || ''; }

// ── อ่าน MX-01 เป็น object: id → {date, plot, water, chems{}} ────────
function cpsReadMix() {
  var sh = SS.getSheetByName('MX-01');
  if (!sh) return [];
  var data = sh.getDataRange().getValues();
  if (data.length < 2) return [];
  var h = data[0].map(function(x){ return String(x).trim(); });
  var iId = h.indexOf('ID'), iDate = h.indexOf('Date'), iPlot = h.indexOf('Plot');
  var iTot = h.indexOf('TotalWater'); if (iTot < 0) iTot = h.indexOf('Total Water(L)');
  var iWpt = h.indexOf('WaterPerTank'); if (iWpt < 0) iWpt = h.indexOf('Water/Tank(L)');
  // คอลัมน์ที่เหลือ = สาร
  var chemCols = [];
  h.forEach(function(name, i){
    if (!name) return;
    if (MX_NON_CHEM_COLS.indexOf(name) >= 0) return;
    chemCols.push({ name: name, i: i });
  });
  var out = [];
  for (var r = 1; r < data.length; r++) {
    var row = data[r];
    if (!String(row[iId] || '').trim()) continue;
    var chems = {}, any = false;
    chemCols.forEach(function(c){
      var q = cpsNum(row[c.i]);
      if (q > 0) { chems[c.name] = (chems[c.name] || 0) + q; any = true; }
    });
    var water = iTot >= 0 ? cpsNum(row[iTot]) : 0;
    if (!water && iWpt >= 0) water = cpsNum(row[iWpt]);
    out.push({
      id: String(row[iId]).trim(),
      date: cpsNormDate(row[iDate]),
      plot: iPlot >= 0 ? String(row[iPlot] || '').trim() : '',
      water: water,
      chems: chems,
      hasChem: any
    });
  }
  return out;
}

// ── สารที่ลงแปลงจริงของ SP หนึ่งแถว ────────────────────────────────
function cpsDeliveredChems(sp, mixes) {
  var out = {};
  // 1) ใช้ค่าที่แอพบันทึกไว้ก่อน
  if (sp.chemDelivered) {
    try {
      var cd = JSON.parse(sp.chemDelivered);
      var ks = Object.keys(cd || {});
      if (ks.length) {
        ks.forEach(function(n){
          var v = cd[n];
          var q = cpsNum(typeof v === 'object' ? v.qty : v);
          if (q > 0) out[n] = { qty: q, unit: (v && v.unit) ? v.unit : cpsUnit(n) };
        });
        if (Object.keys(out).length) return { chems: out, src: 'SP' };
      }
    } catch (e) {}
  }
  if (!(sp.waterUsed > 0)) return { chems: out, src: '' };
  // 2) หาถังที่เกี่ยวข้อง
  var list = [];
  if (sp.mxId) {
    list = mixes.filter(function(m){ return m.id === sp.mxId; });
  } else if (sp.plot) {
    list = mixes.filter(function(m){ return m.date === sp.date && m.plot === sp.plot && m.hasChem; });
  }
  if (!list.length) return { chems: out, src: '' };
  var totWater = 0, pool = {};
  list.forEach(function(m){
    totWater += m.water;
    Object.keys(m.chems).forEach(function(n){ pool[n] = (pool[n] || 0) + m.chems[n]; });
  });
  if (!(totWater > 0)) return { chems: out, src: '' };
  var ratio = sp.waterUsed / totWater;
  if (ratio > 1) ratio = 1;   // กันข้อมูลเก่าที่น้ำพ่นมากกว่าน้ำที่บันทึกว่าผสม
  Object.keys(pool).forEach(function(n){
    out[n] = { qty: pool[n] * ratio, unit: cpsUnit(n) };
  });
  return { chems: out, src: sp.mxId ? 'MxId' : 'Date+Plot' };
}

// ── รวมเป็น วันที่ · แปลง · สาร ─────────────────────────────────────
function cpsBuildRows() {
  var spSh = SS.getSheetByName('SP-01');
  if (!spSh) return [];
  var data = spSh.getDataRange().getValues();
  if (data.length < 2) return [];
  var h = data[0].map(function(x){ return String(x).trim(); });
  var iDate = h.indexOf('Date'), iPlot = h.indexOf('Plot'), iArea = h.indexOf('Area');
  if (iArea < 0) iArea = h.indexOf('Area(ha)');
  var iWu = h.indexOf('WaterUsed'); if (iWu < 0) iWu = h.indexOf('Water Used(L)');
  var iWb = h.indexOf('WaterBefore'), iWa = h.indexOf('WaterAfter');
  var iMx = h.indexOf('MxId'), iCd = h.indexOf('ChemDelivered'), iId = h.indexOf('ID');

  var mixes = cpsReadMix();
  var deleted = {};
  getDeletedIds().forEach(function(id){ deleted[String(id)] = true; });

  var agg = {};   // key = date|plot
  for (var r = 1; r < data.length; r++) {
    var row = data[r];
    var id = String(row[iId] || '').trim();
    if (!id || deleted[id]) continue;
    var wu = iWu >= 0 ? cpsNum(row[iWu]) : 0;
    if (!wu && iWb >= 0 && iWa >= 0) {
      var d1 = cpsNum(row[iWb]) - cpsNum(row[iWa]);
      wu = d1 > 0 ? d1 : 0;
    }
    var sp = {
      date: cpsNormDate(row[iDate]),
      plot: iPlot >= 0 ? String(row[iPlot] || '').trim() : '',
      area: iArea >= 0 ? cpsNum(row[iArea]) : 0,
      waterUsed: wu,
      mxId: iMx >= 0 ? String(row[iMx] || '').trim() : '',
      chemDelivered: iCd >= 0 ? row[iCd] : ''
    };
    if (!sp.date || !sp.plot) continue;
    var key = sp.date + '|' + sp.plot;
    if (!agg[key]) agg[key] = { date: sp.date, plot: sp.plot, area: 0, water: 0, rounds: 0, chems: {}, srcs: {} };
    var e = agg[key];
    e.rounds++;
    e.area  += sp.area;
    e.water += sp.waterUsed;
    var got = cpsDeliveredChems(sp, mixes);
    if (got.src) e.srcs[got.src] = true;
    Object.keys(got.chems).forEach(function(n){
      if (!e.chems[n]) e.chems[n] = { qty: 0, unit: got.chems[n].unit };
      e.chems[n].qty += got.chems[n].qty;
    });
  }

  var rows = [];
  Object.keys(agg).sort().reverse().forEach(function(k){
    var e = agg[k];
    var src = Object.keys(e.srcs).join('+') || 'ไม่มีข้อมูลถัง';
    var names = Object.keys(e.chems).sort();
    if (!names.length) {
      rows.push([e.date, e.plot, e.area, e.water, e.rounds, '—', '', '', '', src]);
      return;
    }
    names.forEach(function(n){
      var c = e.chems[n];
      rows.push([
        e.date, e.plot, e.area, e.water, e.rounds,
        n, Math.round(c.qty * 1000) / 1000, c.unit,
        e.area > 0 ? Math.round(c.qty / e.area * 1000) / 1000 : '',
        src
      ]);
    });
  });
  return rows;
}

// ── สร้าง / รีเฟรชแท็บ ──────────────────────────────────────────────
function buildChemPlotSummary() {
  var headers = ['Date','Plot','Area(ha)','Water(L)','Rounds','Chemical','Qty','Unit','Qty/ha','Source'];
  var rows = cpsBuildRows();
  var sh = SS.getSheetByName(CHEM_PLOT_SHEET);
  if (!sh) sh = SS.insertSheet(CHEM_PLOT_SHEET);
  else sh.clear();

  sh.getRange(1, 1, 1, headers.length).setValues([headers])
    .setBackground('#1a3d26').setFontColor('#3DDB72').setFontWeight('bold');
  sh.setFrozenRows(1);

  if (rows.length) {
    sh.getRange(2, 1, rows.length, headers.length).setValues(rows);
    sh.getRange(2, 3, rows.length, 1).setNumberFormat('0.00');   // Area
    sh.getRange(2, 4, rows.length, 1).setNumberFormat('0');      // Water
    sh.getRange(2, 7, rows.length, 1).setNumberFormat('0.000');  // Qty
    sh.getRange(2, 9, rows.length, 1).setNumberFormat('0.000');  // Qty/ha
    // แถวที่ไม่มีข้อมูลถัง → ไฮไลต์ส้ม จะได้ตามแก้ที่ต้นทางได้
    for (var i = 0; i < rows.length; i++) {
      if (rows[i][5] === '—') sh.getRange(i + 2, 1, 1, headers.length).setBackground('#fdf0dc');
    }
  }
  [92, 130, 78, 78, 66, 190, 84, 56, 84, 110].forEach(function(w, i){ sh.setColumnWidth(i + 1, w); });
  SpreadsheetApp.getActive().toast('✅ ' + CHEM_PLOT_SHEET + ': ' + rows.length + ' แถว', 'สรุปสาร-แปลง', 8);
  return rows.length;
}
