// ── ส่งออกรายงานเป็นไฟล์ Excel (.xlsx) จริง — ไฟล์เดียวหลายชีต ภาษาไทยไม่เพี้ยน ตัวเลขเป็นตัวเลข (บวก/กรองใน Excel ได้) ──
// ไลบรารี exceljs ใหญ่ (~1 MB) โหลดเฉพาะตอนกด Export ไม่ถ่วงหน้าเว็บ
//
// sheets = [{
//   name,                    ชื่อชีต (ตัดให้ไม่เกิน 31 ตัวอักษร / ตัดอักขระที่ Excel ห้าม)
//   headers: ['...'],        หัวคอลัมน์
//   rows: [[...]],           แถวข้อมูล (ตัวเลขเก็บเป็นตัวเลข)
//   title?, subtitle?,       หัวรายงานเหนือตาราง
//   money?: [index...],      คอลัมน์เงิน → #,##0.00 (ไม่ใส่ = เดาจากชื่อหัวคอลัมน์)
//   percent?: [index...],    คอลัมน์ % (ค่า 0–1) → 0.0%
//   widths?: [n...],         ความกว้างคอลัมน์ (ไม่ใส่ = คำนวณจากข้อมูล)
//   totalRows?: [index...],  แถว (นับจาก 0 ใน rows) ที่เป็นแถวรวม → ตัวหนา พื้นสี
//   groupRows?: [index...],  แถวหัวกลุ่ม (เช่น ชื่อหมวด) → ตัวหนา พื้นอ่อน
// }]

const RED = 'FFC8102E';
const RED_SOFT = 'FFFBE0E4';
const GREY_SOFT = 'FFF3F3F3';
const MONEY_RE = /ยอด|ราคา|เงิน|รายได้|รายรับ|มูลค่า|ภาษี|ส่วนลด|ส่วนต่าง|บาท|รวม \(฿\)|฿/;

const safeSheetName = (name, used) => {
  let base = String(name || 'Sheet').replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'Sheet';
  let n = base; let i = 2;
  while (used.has(n.toLowerCase())) { const suffix = ` (${i++})`; n = base.slice(0, 31 - suffix.length) + suffix; }
  used.add(n.toLowerCase());
  return n;
};

const textWidth = (v) => {
  const s = v == null ? '' : (typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(v));
  // สระ/วรรณยุกต์ไทยที่ลอยบน-ล่างไม่กินที่ความกว้าง
  return s.replace(/[ัิ-ฺ็-๎]/g, '').length;
};

export async function downloadExcel(filename, sheets) {
  const mod = await import('exceljs');
  const ExcelJS = mod.default || mod;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'เสน่ห์ POS';
  wb.created = new Date();
  const used = new Set();

  for (const sh of sheets) {
    const headers = sh.headers || [];
    const rows = sh.rows || [];
    const ws = wb.addWorksheet(safeSheetName(sh.name, used), { views: [{ state: 'frozen', ySplit: 0 }] });
    const money = new Set(sh.money || headers.map((h, i) => (MONEY_RE.test(String(h)) ? i : -1)).filter(i => i >= 0));
    const pct = new Set(sh.percent || []);
    const totals = new Set(sh.totalRows || []);
    const groups = new Set(sh.groupRows || []);

    let r = 1;
    if (sh.title) {
      ws.getCell(r, 1).value = sh.title;
      ws.getCell(r, 1).font = { bold: true, size: 14, color: { argb: RED } };
      r++;
    }
    if (sh.subtitle) {
      ws.getCell(r, 1).value = sh.subtitle;
      ws.getCell(r, 1).font = { size: 10, color: { argb: 'FF5A5A5A' } };
      r++;
    }
    if (sh.title || sh.subtitle) r++;

    const headerRow = r;
    headers.forEach((h, c) => {
      const cell = ws.getCell(headerRow, c + 1);
      cell.value = h;
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: RED } };
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.border = { bottom: { style: 'thin', color: { argb: 'FF7A0A1C' } } };
    });
    ws.getRow(headerRow).height = 22;

    rows.forEach((row, i) => {
      const xr = headerRow + 1 + i;
      const isTotal = totals.has(i);
      const isGroup = groups.has(i);
      row.forEach((v, c) => {
        const cell = ws.getCell(xr, c + 1);
        const num = typeof v === 'number' && Number.isFinite(v);
        // ตัดเศษทศนิยมลอย (27387.019999… → 27387.02) — % เก็บละเอียดกว่า
        cell.value = v === undefined || v === null ? '' : (num ? (pct.has(c) ? Math.round(v * 1e6) / 1e6 : Math.round(v * 100) / 100) : v);
        if (num && pct.has(c)) cell.numFmt = '0.0%';
        else if (num && money.has(c)) cell.numFmt = '#,##0.00';
        else if (num) cell.numFmt = Number.isInteger(v) ? '#,##0' : '#,##0.00';
        if (isTotal) {
          cell.font = { bold: true };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: RED_SOFT } };
          cell.border = { top: { style: 'thin', color: { argb: RED } } };
        } else if (isGroup) {
          cell.font = { bold: true, color: { argb: 'FF7A0A1C' } };
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: GREY_SOFT } };
        }
      });
    });

    // ความกว้างคอลัมน์: ตามที่กำหนด หรือยาวสุดของข้อมูล (8–48 ตัวอักษร)
    headers.forEach((h, c) => {
      const w = sh.widths && sh.widths[c];
      const longest = Math.max(textWidth(h), ...rows.slice(0, 2000).map(row => textWidth(row[c])));
      ws.getColumn(c + 1).width = w || Math.min(48, Math.max(8, longest + 3));
    });

    ws.views = [{ state: 'frozen', ySplit: headerRow }];
    if (headers.length && rows.length) {
      // ตัวกรองไม่ครอบแถวรวมท้ายตาราง (กรองแล้วแถวรวมจะได้ไม่หาย/ไม่ถูกเรียงปน)
      let end = rows.length;
      while (end > 0 && totals.has(end - 1)) end--;
      ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow + Math.max(end, 1), column: headers.length } };
    }
    ws.pageSetup = { orientation: headers.length > 7 ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
  }

  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${String(filename).replace(/[\\/:*?"<>|]/g, '-')}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
