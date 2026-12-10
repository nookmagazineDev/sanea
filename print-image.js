// ===============================================================
// ใบครัว/บาร์แบบ "พิมพ์เป็นรูป" ด้วยฟอนต์คณิต (Kanit)
// ---------------------------------------------------------------
// ฟอนต์ในเครื่องพิมพ์ความร้อนตัวบาง สระ/วรรณยุกต์เล็ก อ่านยาก — วาดใบเป็นรูปขาว-ดำด้วยฟอนต์ไทยแทน
// ใช้ @napi-rs/canvas (ติดตั้งเป็น optional) · ลงไม่ได้/วาดไม่สำเร็จ = คืน null ให้ print-ticket.js พิมพ์แบบตัวอักษรเหมือนเดิม
// ฟอนต์: fonts/Kanit-*.ttf (SIL Open Font License — fonts/OFL-Kanit.txt)
// ===============================================================

import path from 'path';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAMILY = 'SaneaKanit';
let canvasMod; // undefined = ยังไม่โหลด · null = ใช้ไม่ได้

const loadCanvas = async () => {
  if (canvasMod !== undefined) return canvasMod;
  try {
    const mod = await import('@napi-rs/canvas');
    const { GlobalFonts } = mod;
    for (const f of ['Kanit-Regular.ttf', 'Kanit-Medium.ttf', 'Kanit-SemiBold.ttf']) {
      GlobalFonts.registerFromPath(path.join(HERE, 'fonts', f), FAMILY);
    }
    canvasMod = mod;
  } catch (err) {
    console.warn('[print-image] วาดใบเป็นรูปไม่ได้ ใช้ฟอนต์ในเครื่องพิมพ์แทน:', err.message || err);
    canvasMod = null;
  }
  return canvasMod;
};

// ตัดข้อความเป็นบรรทัดตามความกว้างจริง (ตัดตามคำด้วย Intl.Segmenter — ภาษาไทยไม่มีเว้นวรรค)
const wrapText = (ctx, text, maxWidth) => {
  const words = [...new Intl.Segmenter('th', { granularity: 'word' }).segment(String(text))].map(s => s.segment);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (cur && ctx.measureText(cur + w).width > maxWidth) { lines.push(cur.trimEnd()); cur = w.trimStart(); }
    else cur += w;
    // คำเดียวยาวเกินบรรทัด — ตัดตามตัวอักษร (ไม่แยกสระ/วรรณยุกต์ออกจากพยัญชนะ)
    while (ctx.measureText(cur).width > maxWidth && cur.length > 1) {
      const chars = [...new Intl.Segmenter('th', { granularity: 'grapheme' }).segment(cur)].map(s => s.segment);
      let cut = chars.length - 1;
      while (cut > 1 && ctx.measureText(chars.slice(0, cut).join('')).width > maxWidth) cut--;
      lines.push(chars.slice(0, cut).join(''));
      cur = chars.slice(cut).join('');
    }
  }
  if (cur.trim()) lines.push(cur.trimEnd());
  return lines.length ? lines : [''];
};

// ticket = { dining, tableLine, tableLineBig, info: [ข้อความบรรทัดเล็ก], rows: [{ text, subs: [ข้อความ] }], footer }
// style = { size: normal|large|xlarge, sub: bool, bold: bool } · widthDots = 576 (80mm) / 384 (58mm)
export async function renderKitchenTicket(ticket, style = {}, widthDots = 576) {
  const mod = await loadCanvas();
  if (!mod) return null;
  try {
    const W = widthDots;
    const k = W / 576;
    const pad = Math.round(14 * k);
    const itemPx = Math.round(({ large: 42, xlarge: 56 }[style.size] || 30) * k);
    const subPx = style.sub === false ? Math.round(26 * k) : Math.round(itemPx * 0.8);
    const itemWeight = style.bold ? 600 : 500;
    const subWeight = style.bold ? 500 : 400;

    // วางเลย์เอาต์ก่อน (วัดความกว้าง/ตัดบรรทัด) แล้วค่อยวาดบนผืนที่สูงพอดี
    const measure = mod.createCanvas(W, 10).getContext('2d');
    const ops = [];
    // เว้นขอบบนให้วรรณยุกต์ที่ซ้อนบนสระบน (เช่น ที่) ของบรรทัดแรกไม่ถูกตัด
    let y = Math.round(28 * k);
    const text = (str, px, weight, align = 'left', indent = 0, lineGap = 1.32) => {
      measure.font = `${weight} ${px}px ${FAMILY}`;
      wrapText(measure, str, W - 2 * pad - indent).forEach((line, i) => {
        ops.push({ kind: 'text', str: line, px, weight, align, x: pad + indent + (i > 0 && align === 'left' ? Math.round(px * 0.6) : 0), y });
        y += Math.round(px * lineGap);
      });
    };
    const rule = () => { ops.push({ kind: 'rule', y: y + Math.round(6 * k) }); y += Math.round(18 * k); };

    // แถบตัวกลับสี (เช่น "สำเนา — ไม่ต้องทำเพิ่ม") บนสุดของใบ
    if (ticket.banner) {
      const px = Math.round(40 * k);
      ops.push({ kind: 'box', y: y - Math.round(10 * k), h: Math.round(px * 1.5) });
      ops.push({ kind: 'text', str: ticket.banner, px, weight: 600, align: 'center', x: pad, y, color: '#fff' });
      y += Math.round(px * 1.5) + Math.round(8 * k);
    }
    if (ticket.dining) text(ticket.dining, Math.round(60 * k), 600, 'center', 0, 1.25);
    // tableLineBig = เลขบิล QR กลับบ้าน — ตัวใหญ่กว่าหัวใบ ให้เห็นแต่ไกล
    if (ticket.tableLine) text(ticket.tableLine, Math.round((ticket.tableLineBig ? 96 : 60) * k), 600, 'center', 0, ticket.tableLineBig ? 1.2 : 1.25);
    rule();
    (ticket.info || []).forEach(s => text(s, Math.round(24 * k), 400));
    rule();
    (ticket.rows || []).forEach(r => {
      text(r.text, itemPx, itemWeight);
      (r.subs || []).forEach(s => text(s, subPx, subWeight, 'left', Math.round(30 * k)));
    });
    rule();
    if (ticket.footer) text(ticket.footer, Math.round(22 * k), 400, 'center');
    const H = y + Math.round(10 * k);

    const canvas = mod.createCanvas(W, H);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#000';
    ctx.textBaseline = 'top';
    for (const op of ops) {
      if (op.kind === 'rule') { ctx.fillRect(pad, op.y, W - 2 * pad, Math.max(2, Math.round(3 * k))); continue; }
      if (op.kind === 'box') { ctx.fillRect(pad, op.y, W - 2 * pad, op.h); continue; }
      ctx.font = `${op.weight} ${op.px}px ${FAMILY}`;
      const x = op.align === 'center' ? Math.round((W - ctx.measureText(op.str).width) / 2) : op.x;
      ctx.fillStyle = op.color || '#000';
      ctx.fillText(op.str, x, op.y);
    }
    // ขาว-ดำล้วน (เครื่องพิมพ์ความร้อนพิมพ์ได้แค่จุดดำ) — ขอบตัวอักษรที่จางกว่าเกณฑ์ตัดเป็นขาว
    const img = ctx.getImageData(0, 0, W, H);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const v = (d[i] + d[i + 1] + d[i + 2]) / 3 < 150 ? 0 : 255;
      d[i] = d[i + 1] = d[i + 2] = v;
      d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return canvas.toBuffer('image/png');
  } catch (err) {
    console.error('[print-image] วาดใบครัวไม่สำเร็จ ใช้ฟอนต์ในเครื่องพิมพ์แทน:', err.message || err);
    return null;
  }
}
