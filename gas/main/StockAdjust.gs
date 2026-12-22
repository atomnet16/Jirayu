// ═══ AJ-01 · บาลานซ์สต๊อกบนรถจากการนับจริง (2026-12-22, GAS v72) — BACKUP ═══
// โค้ดนี้อยู่ท้าย Code.gs ของโปรเจกต์จริง "Chemical stock on real time" พร้อมการแก้ในโค้ดเดิม:
//  - SCHEMA เพิ่ม 'AJ-01': ['ID','Date','Time','Location','CountedBy','Approver','Reason','Chemicals','Note','CreatedAt','UpdatedAt']
//  - STK_SHEETS เพิ่ม 'AJ-01' (แก้/ลบแถว AJ-01 แล้วคำนวณใหม่) · appendMany คำนวณสต๊อกใหม่เมื่อมี RT-01/AJ-01 ด้วย
//  - doGet: if (action === 'saveAJ') return jsonpOk(cb, ajSave_(p));   (ก่อน getAll)
//  - stkCompute_: อ่าน AJ = stkReadAJ_(chemSet, tz) แล้วแทน stkShort_(ev, ...) ด้วย
//      AJ.forEach(function (x) { if (x.ms >= start && x.cnt[n] !== undefined) ev.push({ ms: x.ms, k: 3, cnt: x.cnt[n], aj: x }); });
//      var tk = stkTruck_(ev, o.c0t || 0);  tk.short → marks เหมือนเดิม
//      o.adj = tk.adj; o.aj = Σ diff;  o.tr = c0t + ld − mx − rt + o.aj   (o.wh ไม่เปลี่ยน)
//  - stockForApp_: แถวมี aj (null ถ้าไม่มีการบาลานซ์) และคืน adj: ajList_(res.rows)
//  - stockWeeklyText_: L = L.concat(ajWeekLines_(rows, f)); ก่อน stkLowLines_
// ลบใบบาลานซ์ = action=delete&sheet=AJ-01&id=... (แอปทำให้ เมื่อใส่ PIN)
// ═══ AJ-01 · บาลานซ์สต๊อกบนรถ (2026-12-22) ═══
// ใบ AJ-01 = "นับบนรถจริง ณ เวลานั้น" ต่อสาร → ยอดบนรถถูกตั้งใหม่เป็นยอดนับ แล้วบวก/ลบรายการหลังเวลานับตามปกติ
// ยอดปรับ (diff) = ยอดนับ − ยอดระบบก่อนนับ · คำนวณใหม่ทุกครั้ง ถ้าคีย์ใบที่ลืม (เวลาก่อนนับ) ทีหลัง ยอดปรับจะลดลงเอง ไม่หักซ้ำ
// คลังไม่ถูกแตะ · ลบแถวใน AJ-01 = ยกเลิกการปรับ · Chemicals = JSON [{n, cnt}]
var AJ_SHEET = 'AJ-01';
function stkReadAJ_(chemSet, tz) {
  var sh = SS.getSheetByName(AJ_SHEET); if (!sh || sh.getLastRow() < 2) return [];
  var v = sh.getDataRange().getValues(), h = v[0].map(function (x) { return String(x).trim(); });
  var I = {}; ['ID','Date','Time','Location','CountedBy','Approver','Reason','Chemicals','Note','CreatedAt'].forEach(function (k) { I[k] = h.indexOf(k); });
  if (I.Chemicals < 0) return [];
  var byNorm = {}; Object.keys(chemSet).forEach(function (n) { byNorm[stkNorm_(n)] = n; });
  var g = function (r, k) { return I[k] >= 0 ? r[I[k]] : ''; }, out = [];
  for (var r = 1; r < v.length; r++) {
    var id = String(v[r][0] || '').trim(); if (!id) continue;
    var loc = String(g(v[r], 'Location') || '').trim(); if (loc && loc !== 'truck' && loc !== 'บนรถ') continue;
    var list = []; try { var p = JSON.parse(String(g(v[r], 'Chemicals') || '')); list = Array.isArray(p) ? p : []; } catch (e) { }
    var cnt = {}, any = false;
    list.forEach(function (c) {
      var n = chemSet[String(c.n).trim()] ? String(c.n).trim() : byNorm[stkNorm_(c.n)];
      var x = stkNum_(c.cnt); if (n && x !== null && x >= 0) { cnt[n] = x; any = true; }
    });
    var dt = stkDT_(g(v[r], 'Date'), tz), tm = stkDT_(g(v[r], 'Time'), tz).t;
    if (any) out.push({ id: id, row: r + 1, ms: stkRecMs_(g(v[r], 'Date'), g(v[r], 'Time'), g(v[r], 'CreatedAt'), tz), cnt: cnt,
      at: dt.d + (tm ? ' ' + tm : ''), by: String(g(v[r], 'CountedBy') || ''), ap: String(g(v[r], 'Approver') || ''),
      reason: String(g(v[r], 'Reason') || ''), note: String(g(v[r], 'Note') || '') });
  }
  return out;
}
// ยอดบนรถตามลำดับเวลา: แบ่งเป็นช่วงด้วยใบ AJ · ในแต่ละช่วงใช้กติกาเดิม (นับ LD ทั้งหมดของช่วงก่อน แล้วหัก MX/RT ตามเวลา)
// k: 0 = LD, 1 = MX, 2 = RT, 3 = AJ (รายการเวลาเดียวกับ AJ ถือว่าเกิดก่อนนับ)
function stkTruck_(ev, bal) {
  var aj = ev.filter(function (e) { return e.k === 3; }).sort(function (a, b) { return a.ms - b.ms; });
  var rest = ev.filter(function (e) { return e.k !== 3; }), short = [], adj = [], from = -Infinity;
  var seg = function (to) {
    var part = rest.filter(function (e) { return e.ms > from && e.ms <= to; });
    stkShort_(part, bal).forEach(function (s) { short.push(s); });
    part.forEach(function (e) { bal += e.k === 0 ? e.q : -e.q; });
  };
  aj.forEach(function (a) {
    seg(a.ms);
    adj.push({ aj: a.aj, sys: bal, cnt: a.cnt, diff: a.cnt - bal });
    bal = a.cnt; from = a.ms;
  });
  seg(Infinity);
  return { bal: bal, short: short, adj: adj };
}
function ajList_(rows) {
  var out = [];
  rows.forEach(function (o) {
    if (!o || !o.adj) return;
    o.adj.forEach(function (x) {
      out.push({ id: x.aj.id, at: x.aj.at, ms: x.aj.ms, n: o.n, u: o.u, cnt: stkR3_(x.cnt), sys: stkR3_(x.sys), diff: stkR3_(x.diff),
        by: x.aj.by, ap: x.aj.ap, reason: x.aj.reason, note: x.aj.note });
    });
  });
  out.sort(function (a, b) { return b.ms - a.ms || (a.n < b.n ? -1 : 1); });
  return out.slice(0, 200);
}
function ajWeekLines_(rows, f) {
  var since = Date.now() - 7 * 86400000, L = [];
  ajList_(rows).forEach(function (x) {
    if (x.ms >= since) L.push('• ' + x.n + ': ' + (x.diff > 0 ? '+' : '') + f(x.diff) + ' ' + x.u + ' (ระบบ ' + f(x.sys) + ' → นับ ' + f(x.cnt) + ') ' + x.at + (x.reason ? ' · ' + x.reason : ''));
  });
  if (!L.length) return [];
  return ['⚖️ ปรับยอดบนรถ 7 วันที่ผ่านมา ' + L.length + ' รายการ (AJ-01)'].concat(L, ['']);
}
// แอปส่งผ่าน JSONP: rec = {id,date,time,by,ap,reason,note,createdAt,chemicals:[{n,cnt}]}
function ajSave_(p) {
  var rec; try { rec = JSON.parse(String(p.rec || '')); } catch (e) { return { ok: false, error: 'ข้อมูลไม่ถูกต้อง' }; }
  var id = String(rec.id || '').trim();
  if (!/^AJ-[A-Z0-9]{3,12}$/.test(id)) return { ok: false, error: 'ID ไม่ถูกต้อง' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(rec.date || ''))) return { ok: false, error: 'วันที่ไม่ถูกต้อง' };
  var list = (Array.isArray(rec.chemicals) ? rec.chemicals : []).map(function (c) { return { n: String(c && c.n || '').trim(), cnt: stkNum_(c && c.cnt) }; })
    .filter(function (c) { return c.n && c.cnt !== null && c.cnt >= 0; });
  if (!list.length) return { ok: false, error: 'ไม่มีสารที่นับ' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { ok: false, error: 'ระบบกำลังบันทึกงานอื่น ลองใหม่อีกครั้ง' };
  var dup = false;
  try {
    var sh = ensureSheet(AJ_SHEET);
    var ids = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
    dup = ids.indexOf(id) >= 0;
    if (!dup) {
      var now = new Date().toISOString(), cut = function (x) { return String(x || '').slice(0, 200); };
      var row = { ID: id, Date: rec.date, Time: normTime(rec.time), Location: 'บนรถ', CountedBy: cut(rec.by), Approver: cut(rec.ap),
        Reason: cut(rec.reason), Chemicals: JSON.stringify(list), Note: cut(rec.note), CreatedAt: cut(rec.createdAt) || now, UpdatedAt: now };
      var h = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(function (x) { return String(x).trim(); });
      sh.appendRow(h.map(function (k) { return row.hasOwnProperty(k) ? row[k] : ''; }));
      if (h.indexOf('Time') >= 0) sh.getRange(sh.getLastRow(), h.indexOf('Time') + 1).setNumberFormat('@').setValue(row.Time);
      try { stockRecalc_(true); } catch (e) { }
    }
  } finally { lock.releaseLock(); }
  var st = null; try { st = stockForApp_(); } catch (e) { }
  return { ok: true, id: id, dup: dup, stock: st };
}

// ═══ เลขเวอร์ชันสต๊อก (2026-12-22, GAS v73) — BACKUP ═══
// แก้ในโค้ดเดิม: ทุกจุด "if (STK_SHEETS[sheetName]) {" (append/update/delete) และ appendMany เรียก stkBump_() ก่อน stockRecalc_
//  - stockOnEdit: if (n === STK_SHEET || STK_SHEETS[n]) stkBump_();   (แก้ตรงใน Sheet → แอปเห็น)
//  - ajSave_: stkBump_() เมื่อเพิ่มแถวใหม่
//  - doGet: if (action === 'stockVer') return jsonpOk(cb, { ok: true, ver: stkVer_() });
//  - stockForApp_: อ่าน ver = stkVer_() ก่อนคำนวณ แล้วคืน ver ไปด้วย
// แอปถาม stockVer ทุก 1 นาที (และทันทีที่กลับมาที่แอป) ถ้าเลขไม่ตรงกับที่มีจึงดึง getStock ใหม่
function stkBump_() { try { PropertiesService.getScriptProperties().setProperty('STK_VER', String(Date.now())); } catch (e) { } }
function stkVer_() { try { return PropertiesService.getScriptProperties().getProperty('STK_VER') || '0'; } catch (e) { return '0'; } }
