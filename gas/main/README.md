# gas/main — สำรองโค้ด Apps Script ตัวที่ใช้งานจริง (backend หลักของแอพ)

- **โปรเจกต์:** "Chemical stock on real time" ที่ script.google.com
- **Deployment ที่แอพเรียกใช้:** `SCRIPT_URL` ใน `index.html` (Version 66, 29 Nov 2026 — safe delete; ก่อนหน้า Version 65)
- **ดึงมาเมื่อ:** 29 Nov 2026 ผ่าน Drive export ซึ่งได้โค้ดล่าสุดใน editor
  - ตรงกับ Version 65 ถ้าไม่มีการแก้หลัง deploy
- **ไฟล์:**
  - `Code.gs` — doGet/doPost: getAll, appendMany, LB, SR, P3, LINE
  - `LD01.gs`
  - `P3.gs`
  - `ChemCalcByPlot.gs`
  - `ChemPlotSummary.gs`
  - `MX01_FixDuplicates.gs`
  - `appsscript.json`

## กติกา
- ไฟล์นี้เป็น**สำเนาสำรอง** ตัวที่รันจริงอยู่ใน Apps Script ทุกครั้งที่แก้และ deploy ใหม่ ให้อัปเดตไฟล์ที่นี่ให้ตรงกันด้วย
- LINE token **ไม่อยู่ในโค้ด** อ่านจาก Script Properties (`LINE_TOKEN`, `LINE_TO`) หรือจากชีต AppConfig ของไฟล์ Rainfall ห้ามใส่ token ลงไฟล์ใน repo นี้ เพราะ repo เป็น public
- `Code_full.gs` ที่ root ของ repo เป็นเวอร์ชันเก่า (ไม่มี LB/SR/P3) ให้ใช้ไฟล์ในโฟลเดอร์นี้แทน
