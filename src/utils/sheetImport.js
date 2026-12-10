// ── อ่านไฟล์ชีท (.xlsx / .csv) ในเบราว์เซอร์ — ไม่ต้องลงไลบรารีเพิ่ม ──
// .xlsx = ไฟล์ zip ที่ข้างในเป็น XML: แตก zip เอง (DecompressionStream 'deflate-raw') แล้วอ่านชีทแรก
// คืนเป็นตาราง [[ค่าคอลัมน์ A, B, C, ...], ...] ตามแถวในชีท

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('เบราว์เซอร์นี้อ่านไฟล์ .xlsx ไม่ได้ — ใช้ Chrome/Edge รุ่นใหม่ หรือบันทึกเป็น .csv แล้วนำเข้าแทน');
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// รายการไฟล์ใน zip → { ชื่อไฟล์: () => Promise<ข้อความ> }
function readZip(buf) {
  const b = new Uint8Array(buf);
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
    if (u32(b, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('ไฟล์นี้ไม่ใช่ .xlsx (หรือไฟล์เสีย)');
  const count = u16(b, eocd + 10);
  let p = u32(b, eocd + 16);
  const files = {};
  const dec = new TextDecoder('utf-8');
  for (let n = 0; n < count; n++) {
    if (u32(b, p) !== 0x02014b50) break;
    const method = u16(b, p + 10);
    const size = u32(b, p + 20);
    const nameLen = u16(b, p + 28);
    const extraLen = u16(b, p + 30);
    const commentLen = u16(b, p + 32);
    const local = u32(b, p + 42);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nameLen));
    files[name] = async () => {
      const start = local + 30 + u16(b, local + 26) + u16(b, local + 28);
      const raw = b.subarray(start, start + size);
      const data = method === 0 ? raw : method === 8 ? await inflateRaw(raw) : null;
      if (!data) throw new Error('ไฟล์ .xlsx บีบอัดแบบที่อ่านไม่ได้');
      return dec.decode(data);
    };
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const xml = (text) => new DOMParser().parseFromString(text, 'application/xml');
const tags = (node, local) => Array.from(node.getElementsByTagNameNS('*', local));
const colIndex = (ref) => {
  const letters = String(ref || '').replace(/[^A-Z]/gi, '').toUpperCase();
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

async function readXlsx(buf) {
  const files = readZip(buf);
  const shared = files['xl/sharedStrings.xml']
    ? tags(xml(await files['xl/sharedStrings.xml']()), 'si').map(si => tags(si, 't').map(t => t.textContent).join(''))
    : [];
  // ชีทแรกตามลำดับในไฟล์ (workbook.xml → rels → path ของชีท)
  let sheetPath = 'xl/worksheets/sheet1.xml';
  if (files['xl/workbook.xml'] && files['xl/_rels/workbook.xml.rels']) {
    const first = tags(xml(await files['xl/workbook.xml']()), 'sheet')[0];
    const rid = first && (first.getAttribute('r:id') || first.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id'));
    const rel = tags(xml(await files['xl/_rels/workbook.xml.rels']()), 'Relationship').find(r => r.getAttribute('Id') === rid);
    if (rel) {
      const target = rel.getAttribute('Target') || '';
      sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    }
  }
  if (!files[sheetPath]) throw new Error('ไม่พบชีทในไฟล์');
  const rows = [];
  for (const row of tags(xml(await files[sheetPath]()), 'row')) {
    const out = [];
    for (const c of tags(row, 'c')) {
      const idx = colIndex(c.getAttribute('r'));
      const type = c.getAttribute('t');
      const v = tags(c, 'v')[0];
      let val = v ? v.textContent : '';
      if (type === 's') val = shared[Number(val)] ?? '';
      else if (type === 'inlineStr') val = tags(c, 't').map(t => t.textContent).join('');
      if (idx >= 0) out[idx] = val;
    }
    rows.push(Array.from(out, x => (x === undefined ? '' : String(x).trim())));
  }
  return rows;
}

// CSV แบบ Excel (มีเครื่องหมายคำพูดครอบได้ · คั่นด้วย , หรือ tab)
function readCsv(text) {
  const src = text.replace(/^\uFEFF/, '');
  const sep = (src.split('\n')[0].match(/\t/g) || []).length > (src.split('\n')[0].match(/,/g) || []).length ? '\t' : ',';
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell.trim()); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows;
}

export async function readSheetFile(file) {
  const name = String(file && file.name || '').toLowerCase();
  if (name.endsWith('.csv') || name.endsWith('.txt')) return readCsv(await file.text());
  if (name.endsWith('.xls')) throw new Error('ไฟล์ .xls รุ่นเก่าอ่านไม่ได้ — เปิดใน Excel แล้วบันทึกเป็น .xlsx ก่อน');
  return readXlsx(await file.arrayBuffer());
}

// ตาราง → รายการสินค้า { name, price (null = ไม่มีราคา), category, unit, minStock }
// หาแถวหัวตาราง (มีคำว่า "ชื่อ") — คอลัมน์ที่หัวว่าง/ไม่รู้จักถัดจากชื่อ = ราคา (แบบไฟล์ The_Golf_Planet_Stock)
const HEAD = {
  name: /ชื่อ|สินค้า|รายการ|เมนู|name|item|product/i,
  price: /ราคา|price/i,
  category: /หมวด|ประเภท|category/i,
  unit: /หน่วย|unit/i,
  minStock: /ขั้นต่ำ|แจ้งเตือน|min/i
};
export const parsePrice = (v) => {
  const s = String(v ?? '').replace(/[,฿\s]|บาท/g, '');
  if (!s || s === '-' || s === '—') return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

export function rowsToItems(rows) {
  const headerAt = rows.findIndex(r => r && r[0] && HEAD.name.test(r[0]) && r.filter(Boolean).length <= 8 && !/รายงาน/.test(r[0]));
  const head = headerAt >= 0 ? rows[headerAt] : [];
  const col = { name: 0, price: 1, category: -1, unit: -1, minStock: -1 };
  head.forEach((h, i) => {
    if (!h) return;
    for (const key of Object.keys(HEAD)) {
      if (key !== 'name' && HEAD[key].test(h) && col[key] === -1) col[key] = i;
      else if (key === 'price' && HEAD.price.test(h)) col.price = i;
    }
  });
  const body = rows.slice(headerAt >= 0 ? headerAt + 1 : 0);
  const items = [];
  for (const r of body) {
    const name = String((r && r[col.name]) || '').trim();
    if (!name || /^รายงาน/.test(name)) continue;
    items.push({
      name,
      price: parsePrice(r[col.price]),
      category: col.category >= 0 ? String(r[col.category] || '').trim() : '',
      unit: col.unit >= 0 ? String(r[col.unit] || '').trim() : '',
      minStock: col.minStock >= 0 && String(r[col.minStock] || '').trim() !== '' ? Number(r[col.minStock]) : null
    });
  }
  return items;
}

// ไฟล์ CSV (เปิดใน Excel ได้ ภาษาไทยไม่เพี้ยน) — ใช้สำรองเมนูเดิมก่อนนำเข้า
export function downloadCsv(filename, rows) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = '\uFEFF' + rows.map(r => r.map(esc).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
