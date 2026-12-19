/**
 * smoke-test.js — ทดสอบแอพในเบราว์เซอร์ก่อน push (อ่านข้อมูลจริงอย่างเดียว ไม่เขียนอะไรขึ้น Sheet)
 * วิธีใช้: เปิด http://localhost:8766/Jirayu/index.html แล้วรันในหน้าเว็บ:
 *   await (await import('/Jirayu/tools/smoke-test.js?'+Date.now())).run()
 * ผล: {pass:true/false, checks:[...]}  — pass ต้องเป็น true ก่อน push
 */
export async function run() {
  const checks = [], add = (name, ok, info) => checks.push({ name, ok: !!ok, info: info === undefined ? '' : info });
  const wait = (ms) => new Promise(r => setTimeout(r, ms));
  const errs = []; const onErr = e => errs.push(String(e.message || e));
  window.addEventListener('error', onErr);

  // กันการเขียนขึ้น Sheet ระหว่างทดสอบ
  const realWrite = window.cloudWrite; const writes = [];
  window.cloudWrite = p => writes.push(p && p.action);

  try {
    add('APP_VERSION', typeof APP_VERSION === 'string', APP_VERSION);

    // 1) ทุกฟอร์มเปิด/ปิดได้
    ['mx', 'ld', 'sr', 'ev', 'lb', 'p3', 'cu', 'cs'].forEach(f => {
      try { showForm(f); const on = document.getElementById('fw-' + f).classList.contains('on'); hideForm(); add('form ' + f + ' opens', on); }
      catch (e) { add('form ' + f + ' opens', false, e.message); }
    });
    add('home visible after hideForm', getComputedStyle(document.getElementById('pg-home')).display !== 'none');

    // 2) อ่านข้อมูลพร้อมกันหลายคำขอ — คำตอบต้องไปถึงตัวรับที่ถูกต้อง
    const got = {};
    const ask = (a) => new Promise(res => cloudJSONP({ action: a }, d => { got[a] = d; res(); }));
    await Promise.all(['getLabor', 'getSprayRequests', 'getP3'].map(ask));
    const okList = (d, re) => d && d.ok && Array.isArray(d.data) && d.data.every(x => !x || !x.id || re.test(x.id));
    add('getLabor ok & only LB ids', okList(got.getLabor, /^LB-/), got.getLabor && got.getLabor.data && got.getLabor.data.length);
    add('getSprayRequests ok & only SR ids', okList(got.getSprayRequests, /^SR-/), got.getSprayRequests && got.getSprayRequests.data && got.getSprayRequests.data.length);
    add('getP3 ok (no LB/SR ids)', got.getP3 && got.getP3.ok && got.getP3.data.every(x => !/^(LB|SR)-/.test(x.id || '')), got.getP3 && got.getP3.data && got.getP3.data.length);
    const mx = await new Promise(res => cloudRead(res));
    add('getAll MX-01/LD-01 ok', mx && mx.ok && mx.data && Array.isArray(mx.data['MX-01']), mx && mx.data && mx.data['MX-01'] && mx.data['MX-01'].length);

    // 3) CU-01 โหลดข้อมูล + สร้างรายงาน (ไม่ export ไฟล์)
    showForm('cu'); cuOpen();
    for (let i = 0; i < 100 && (!cuData || _cuLoading); i++) await wait(300);
    add('CU-01 data loaded', cuData && cuData.events && cuData.events.length > 0, cuData && cuData.events && cuData.events.length);
    if (cuData) {
      const R = cuBuild(cuSt.plot, cuSt.period);
      const h = document.createElement('div'); h.innerHTML = cuSummaryHtml(R);
      add('CU-01 one-sheet summary renders', h.textContent.includes('สรุปการใช้สารเคมีรายแปลง'), cuSt.plot + ' / ' + cuSt.period);
      add('CU-01 sections render', document.querySelectorAll('#cu-body .cu-sec').length >= 2);
    }
    hideForm();

    // 4) คิวรอส่ง
    add('pending queue counts', typeof sqCounts === 'function' && typeof sqCounts().total === 'number', JSON.stringify(sqCounts()));

    await wait(1500);
    add('no writes attempted during test', writes.length === 0, writes.join(','));
    const realErrs = errs.filter(m => !/ServiceWorker|fetching the script/i.test(m));
    add('no page errors', realErrs.length === 0, realErrs.join(' | '));
  } finally {
    window.cloudWrite = realWrite;
    window.removeEventListener('error', onErr);
  }
  const pass = checks.every(c => c.ok);
  return { pass, failed: checks.filter(c => !c.ok), checks };
}
