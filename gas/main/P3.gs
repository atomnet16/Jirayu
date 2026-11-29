// ═════════════════════════════════════════════════════════════════
//  P3 · แปลงข้าวโพด Pivot 3 (PL-01 บันทึกแปลง · SC-01 สำรวจศัตรูพืช · รูปประกอบ)
//  วิธีติดตั้ง: เพิ่มไฟล์นี้เป็นไฟล์ใหม่ในโปรเจกต์ Apps Script เดิม (ไฟล์ > ใหม่ > สคริปต์ ชื่อ P3)
//  แล้วเพิ่ม dispatch ใน doGet/doPost ตาม gas/PATCH_Code.gs.txt จากนั้น Deploy > Manage deployments > Edit > New version
//
//  ชีตที่สร้างอัตโนมัติ:
//    PL-01       กิจกรรมแปลง (ใส่ปุ๋ย ให้น้ำ เตรียมดิน/ปลูก พ่นสาร)
//    SC-01       สำรวจศัตรูพืช
//    P3-Deleted  ID ที่ลบแล้ว
//    P3-Photos   รูปที่อัปโหลดไป Drive (PhotoID → FileID)
//  หัวคอลัมน์ของ PL-01 / SC-01 มาจากแอป (ชุดเดียวกับ Export Excel) + คอลัมน์ Json ท้ายสุด
//
//  Script properties (ไม่บังคับ):
//    P3_PHOTO_FOLDER_ID  โฟลเดอร์ Drive สำหรับรูป (ไม่ตั้ง = สร้าง "Mega Farm · P3 Photos" ให้อัตโนมัติ)
//    P3_PHOTO_PUBLIC     'false' = ไม่เปิดลิงก์สาธารณะ (เครื่องอื่นจะดูรูปในแอปไม่ได้ ถ้าไม่ได้ล็อกอิน Google)
// ═════════════════════════════════════════════════════════════════
var P3_SHEETS = { 'PL-01': 1, 'SC-01': 1 };
var P3_DEL_SHEET = 'P3-Deleted';
var P3_PH_SHEET = 'P3-Photos';
var P3_PH_HEAD = ['PhotoID', 'RecordID', 'FileID', 'Url', 'Bytes', 'CreatedAt'];

function p3Sheet_(name, head) {
  var sh = SS.getSheetByName(name);
  if (!sh) {
    sh = SS.insertSheet(name);
    sh.setFrozenRows(1);
  }
  if (head && head.length) {
    var want = head.concat(['Json']);
    var cur = sh.getLastColumn() ? sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String) : [];
    if (cur.join('|') !== want.join('|')) {
      // หัวคอลัมน์เปลี่ยน (แอปเวอร์ชันใหม่) → เขียนหัวใหม่ แถวเก่าจะถูกเขียนทับเมื่อมีการแก้ไขครั้งถัดไป
      if (sh.getLastColumn() > want.length) sh.getRange(1, want.length + 1, 1, sh.getLastColumn() - want.length).clearContent();
      sh.getRange(1, 1, 1, want.length).setValues([want])
        .setBackground('#1a3d26').setFontColor('#3DDB72').setFontWeight('bold');
    }
  }
  return sh;
}
function p3DelSheet_() {
  var sh = SS.getSheetByName(P3_DEL_SHEET);
  if (!sh) { sh = SS.insertSheet(P3_DEL_SHEET); sh.appendRow(['ID', 'DeletedAt']); }
  return sh;
}
function p3PhSheet_() {
  var sh = SS.getSheetByName(P3_PH_SHEET);
  if (!sh) { sh = SS.insertSheet(P3_PH_SHEET); sh.appendRow(P3_PH_HEAD); sh.setFrozenRows(1); }
  return sh;
}
function p3DeletedIds_() {
  var sh = p3DelSheet_(), last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 1).getValues().map(function (r) { return String(r[0]); });
}
// คืน {sheet, row, json} ของเรคอร์ด id (ค้นทั้ง PL-01 และ SC-01) หรือ null
function p3Find_(id) {
  var names = Object.keys(P3_SHEETS);
  for (var n = 0; n < names.length; n++) {
    var sh = SS.getSheetByName(names[n]);
    if (!sh || sh.getLastRow() < 2) continue;
    var lc = sh.getLastColumn();
    var head = sh.getRange(1, 1, 1, lc).getValues()[0].map(String);
    var iId = head.indexOf('ID'), iJ = head.indexOf('Json');
    if (iId < 0 || iJ < 0) continue;
    var ids = sh.getRange(2, iId + 1, sh.getLastRow() - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === String(id)) {
        var j = null;
        try { j = JSON.parse(String(sh.getRange(i + 2, iJ + 1).getValue() || '')); } catch (e) { j = null; }
        return { sheet: sh, row: i + 2, json: j };
      }
    }
  }
  return null;
}
function p3PhotoIds_(rec) { return ((rec && rec.photos) || []).map(function (p) { return String(p.id); }); }

// payload: { record, sheet:'PL-01'|'SC-01', head:[...], row:[...] }  — เรียกจากใน lock ของ doPost
function p3Upsert_(payload) {
  var rec = payload && payload.record;
  if (!rec || !rec.id || !P3_SHEETS[payload.sheet]) return 'bad p3 payload';
  var id = String(rec.id);
  if (p3DeletedIds_().indexOf(id) >= 0) return 'p3 deleted';
  var found = p3Find_(id);
  if (found && found.json && String(found.json.updatedAt || '') > String(rec.updatedAt || '')) return 'p3 stale';
  var sh = p3Sheet_(payload.sheet, payload.head);
  var vals = (payload.row || []).slice(0, payload.head.length);
  while (vals.length < payload.head.length) vals.push('');
  vals = vals.map(function (v) { return (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) ? "'" + v : v; });  // กัน Sheets แปลงวันที่
  vals.push(JSON.stringify(rec));
  if (found && found.sheet.getName() !== payload.sheet) { found.sheet.deleteRow(found.row); found = null; }
  if (found) sh.getRange(found.row, 1, 1, vals.length).setValues([vals]);
  else sh.appendRow(vals);
  // รูปที่ถูกเอาออกตอนแก้ไข → ย้ายไปถังขยะ Drive (กู้คืนได้ 30 วัน)
  if (found && found.json) {
    var keep = p3PhotoIds_(rec);
    p3TrashPhotos_(p3PhotoIds_(found.json).filter(function (x) { return keep.indexOf(x) < 0; }));
  }
  return 'p3 upserted ' + id;
}
function p3Delete_(id) {
  if (!id) return 'no id';
  id = String(id);
  var found = p3Find_(id);
  if (found) {
    p3TrashPhotos_(p3PhotoIds_(found.json));
    found.sheet.deleteRow(found.row);
  }
  if (p3DeletedIds_().indexOf(id) < 0) p3DelSheet_().appendRow([id, new Date().toISOString()]);
  return 'p3 deleted ' + id;
}
function p3List_() {
  var out = [], seen = {};
  Object.keys(P3_SHEETS).forEach(function (name) {
    var sh = SS.getSheetByName(name);
    if (!sh || sh.getLastRow() < 2) return;
    var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
    var iJ = head.indexOf('Json');
    if (iJ < 0) return;
    sh.getRange(2, iJ + 1, sh.getLastRow() - 1, 1).getValues().forEach(function (r) {
      try { var o = JSON.parse(r[0]); if (o && o.id && !seen[o.id]) { seen[o.id] = 1; out.push(o); } } catch (e) { }
    });
  });
  return out;
}

// ---------- รูป ----------
function p3Folder_() {
  var p = PropertiesService.getScriptProperties(), id = p.getProperty('P3_PHOTO_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { } }
  var f = DriveApp.createFolder('Mega Farm · P3 Photos');
  p.setProperty('P3_PHOTO_FOLDER_ID', f.getId());
  return f;
}
function p3PhotoMap_() {
  var sh = p3PhSheet_(), last = sh.getLastRow(), out = {};
  if (last < 2) return out;
  sh.getRange(2, 1, last - 1, P3_PH_HEAD.length).getValues().forEach(function (r) {
    if (r[0] && r[2]) out[String(r[0])] = { recordId: String(r[1]), fileId: String(r[2]), url: String(r[3]) };
  });
  return out;
}
function p3PhotoUrl_(fileId) { return 'https://drive.google.com/thumbnail?id=' + fileId + '&sz=w1600'; }
// payload: { id, recordId, date, mime, data(base64) } — ไม่ล็อก (ซ้ำ id = ข้าม)
function p3UploadPhoto_(payload) {
  if (!payload || !payload.id || !payload.data) return 'bad photo';
  var pid = String(payload.id);
  if (p3PhotoMap_()[pid]) return 'photo exists';
  if (payload.recordId && p3DeletedIds_().indexOf(String(payload.recordId)) >= 0) return 'record deleted';
  var bytes = Utilities.base64Decode(payload.data);
  var blob = Utilities.newBlob(bytes, payload.mime || 'image/jpeg',
    (payload.date || 'P3') + '_' + (payload.recordId || '') + '_' + pid + '.jpg');
  var file = p3Folder_().createFile(blob);
  if (PropertiesService.getScriptProperties().getProperty('P3_PHOTO_PUBLIC') !== 'false') {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  }
  if (p3PhotoMap_()[pid]) { file.setTrashed(true); return 'photo exists'; }   // อัปโหลดซ้อนกันพอดี
  p3PhSheet_().appendRow([pid, String(payload.recordId || ''), file.getId(), p3PhotoUrl_(file.getId()), bytes.length, new Date().toISOString()]);
  return 'photo saved ' + pid;
}
function p3TrashPhotos_(pids) {
  if (!pids || !pids.length) return;
  var sh = p3PhSheet_(), last = sh.getLastRow();
  if (last < 2) return;
  var vals = sh.getRange(2, 1, last - 1, 3).getValues();
  for (var i = vals.length - 1; i >= 0; i--) {
    if (pids.indexOf(String(vals[i][0])) < 0) continue;
    try { DriveApp.getFileById(String(vals[i][2])).setTrashed(true); } catch (e) { }
    sh.deleteRow(i + 2);
  }
}

// ---------- RP-01 · ส่งสรุปแปลงเข้า LINE ----------
// แอปสร้างข้อความเอง (สูตรอยู่ที่แอปที่เดียว) แล้วส่ง 2 ขั้น:
//   1) POST stageP3Summary {key, text}  → ฝากไว้ใน Script properties (ข้อความยาวเกิน URL ได้)
//   2) JSONP sendP3Summary?key=...      → ส่ง LINE ด้วย srLine_ เดิม แล้วตอบผลกลับให้แอป
var P3_SUM_PREFIX = 'P3_SUM_';
function p3StageSummary_(payload) {
  if (!payload || !payload.key || !payload.text) return 'bad summary';
  var p = PropertiesService.getScriptProperties(), now = Date.now();
  // ล้างข้อความค้างเกิน 1 ชม.
  var all = p.getProperties();
  Object.keys(all).forEach(function (k) {
    if (k.indexOf(P3_SUM_PREFIX) !== 0) return;
    try { if (now - JSON.parse(all[k]).t > 3600000) p.deleteProperty(k); } catch (e) { p.deleteProperty(k); }
  });
  p.setProperty(P3_SUM_PREFIX + String(payload.key).replace(/[^\w-]/g, ''), JSON.stringify({ t: now, text: String(payload.text).substring(0, 4900) }));
  return 'summary staged';
}
function p3SendSummary_(key) {
  key = String(key || '').replace(/[^\w-]/g, '');
  if (!key) return { ok: false, error: 'no key' };
  var p = PropertiesService.getScriptProperties(), raw = p.getProperty(P3_SUM_PREFIX + key);
  if (!raw) return { ok: true, sent: false, reason: 'not-ready' };
  var lc = lineCfg_();
  if (!lc.token || !lc.to) return { ok: true, sent: false, reason: 'no-line' };
  var text = '';
  try { text = JSON.parse(raw).text; } catch (e) { }
  p.deleteProperty(P3_SUM_PREFIX + key);           // ส่งครั้งเดียว กดซ้ำไม่ส่งซ้ำ
  var code = srLine_(text);
  return { ok: true, sent: code === 200, code: code, err: code === 200 ? '' : SR_LAST_ERR_ };
}

// ---------- ทดสอบจาก editor (ไม่แตะข้อมูลจริง) ----------
function p3SelfTest() {
  Logger.log('records=' + p3List_().length + ' deleted=' + p3DeletedIds_().length + ' photos=' + Object.keys(p3PhotoMap_()).length);
  Logger.log('photo folder: ' + p3Folder_().getUrl());
}
