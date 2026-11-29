#!/usr/bin/env node
/**
 * precheck.js — ตรวจก่อน push ทุกครั้ง (รันจาก root ของ repo):  node tools/precheck.js
 * ออก exit code 1 ถ้ามีข้อผิดพลาด (ERROR) — ห้าม push จนกว่าจะผ่าน
 *
 * ตรวจ:
 *  1. JavaScript ใน index.html ทุก <script> และไฟล์ .gs ใน gas/ แปลได้ (ไม่มี syntax error)
 *  2. ไม่มีเครื่องหมาย merge conflict ค้าง (<<<<<<< ======= >>>>>>>)
 *  3. APP_VERSION และ sw.js CACHE สูงกว่าบน origin/main (มือถือจะได้โหลดตัวใหม่)
 *  4. ชื่อ callback ของ JSONP ไม่ได้สร้างจาก Date.now() อย่างเดียว (กันชื่อชนกัน)
 *  5. ไม่มีข้อความที่ดูเหมือนรหัสลับ (token / key) ในไฟล์ที่เปลี่ยน
 *  6. (คำเตือน) getElementById('…') ที่หา id ใน HTML ไม่เจอ
 */
const fs = require('fs');
const { execSync } = require('child_process');

let errors = 0, warns = 0;
const err = m => { errors++; console.log('  ❌ ' + m); };
const warn = m => { warns++; console.log('  ⚠️  ' + m); };
const ok = m => console.log('  ✅ ' + m);
const sh = c => { try { return execSync(c, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) { return ''; } };

const html = fs.readFileSync('index.html', 'utf8');
const sw = fs.readFileSync('sw.js', 'utf8');

console.log('1) Syntax');
const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)];
let bad = 0;
scripts.forEach((m, i) => { try { new Function(m[1]); } catch (e) { bad++; err('index.html <script> #' + i + ': ' + e.message); } });
if (!bad) ok('index.html: ' + scripts.length + ' inline scripts parse');
try { new Function(sw); ok('sw.js parses'); } catch (e) { err('sw.js: ' + e.message); }
const gasFiles = sh('git ls-files "gas/*.gs" "gas/**/*.gs"').split('\n').filter(Boolean);
gasFiles.forEach(f => { try { new Function(fs.readFileSync(f, 'utf8')); } catch (e) { err(f + ': ' + e.message); } });
ok('gas: ' + gasFiles.length + ' .gs files checked');

console.log('2) Merge conflict markers');
const conflict = /^(<<<<<<<|=======|>>>>>>>)( |$)/m;
const tracked = sh('git ls-files').split('\n').filter(f => /\.(html|js|gs|json|md)$/.test(f));
const withConflict = tracked.filter(f => { try { return conflict.test(fs.readFileSync(f, 'utf8')); } catch (e) { return false; } });
withConflict.length ? withConflict.forEach(f => err('conflict marker in ' + f)) : ok('none');

console.log('3) Version / cache bumped vs origin/main');
sh('git fetch -q origin');
const ver = (s) => (s.match(/var APP_VERSION = 'v([\d.]+)/) || [])[1] || '';
const cache = (s) => +((s.match(/chemcontrol-v(\d+)/) || [])[1] || 0);
const cmpVer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); } return 0; };
const oHtml = sh('git show origin/main:index.html'), oSw = sh('git show origin/main:sw.js');
const vNew = ver(html), vOld = ver(oHtml), cNew = cache(sw), cOld = cache(oSw);
const appChanged = html !== oHtml.replace(/\r\n/g, '\n') && html.replace(/\r\n/g, '\n') !== oHtml.replace(/\r\n/g, '\n');
if (!appChanged) ok('index.html same as origin/main (no bump needed)');
else {
  cmpVer(vNew, vOld) > 0 ? ok('APP_VERSION v' + vNew + ' > origin v' + vOld) : err('APP_VERSION v' + vNew + ' is not above origin v' + vOld);
  cNew > cOld ? ok('CACHE v' + cNew + ' > origin v' + cOld) : err('sw.js CACHE v' + cNew + ' is not above origin v' + cOld);
}

console.log('4) JSONP callback names');
const dateOnly = [...html.matchAll(/cbName\s*=\s*'[a-z]+'\s*\+\s*Date\.now\(\)\s*[,;]/g)];
dateOnly.length ? dateOnly.forEach(m => err('callback name from Date.now() only: ' + m[0])) : ok('all callback names are unique (jsonpName)');

console.log('5) Secrets in changed files');
const diff = sh('git diff origin/main --unified=0 -- . ":(exclude)tools/precheck.js"');
const secretRe = /(token|secret|password|api[_-]?key|bearer)\s*[:=]\s*['"][A-Za-z0-9+\/=_-]{16,}['"]/i;
const hits = diff.split('\n').filter(l => l.startsWith('+') && secretRe.test(l));
hits.length ? hits.forEach(l => err('possible secret: ' + l.slice(0, 80) + '…')) : ok('no secret-looking values added');

console.log('6) Element ids (warning only)');
const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]).concat([...html.matchAll(/\bid=\\?'([^']+)\\?'/g)].map(m => m[1])));
const dyn = html.match(/id="'\+|id=\\"'\+|\.id\s*=/) ? true : false;
const missing = [...new Set([...html.matchAll(/getElementById\('([^'+]+)'\)/g)].map(m => m[1]))].filter(id => !ids.has(id) && !html.includes("id=\"" + id) && !html.includes("id='" + id) && !html.includes(id + '"'));
missing.length ? warn(missing.length + ' getElementById ids not found in static HTML (may be created at runtime): ' + missing.slice(0, 12).join(', ')) : ok('all static ids found');

console.log('\n' + (errors ? '❌ FAIL — ' + errors + ' error(s), ' + warns + ' warning(s). Do NOT push.' : '✅ PASS — 0 errors, ' + warns + ' warning(s).'));
process.exit(errors ? 1 : 0);
