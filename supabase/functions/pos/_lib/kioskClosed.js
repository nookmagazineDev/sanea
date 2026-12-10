// ── ปิดรับออเดอร์ QR ลูกค้าสั่งเอง (หน้าขาย › เพิ่มเติม › ปิดรับออเดอร์ QR) ──
// เก็บใน Settings 'kiosk_closed' = { [branchId]: { table, takeaway, tables: [ชื่อโต๊ะ], at, by } } — ไม่ต้องแก้โครงสร้างฐานข้อมูล
//   table    = ปิด QR โต๊ะทุกโต๊ะของสาขา
//   takeaway = ปิด QR สั่งกลับบ้าน (ป้ายที่เคาน์เตอร์)
//   tables   = ปิดเฉพาะโต๊ะเหล่านี้ (ใช้ตอน table = false)
// ข้ามวันยังปิดอยู่จนกว่าจะกดเปิด · ออเดอร์ที่ส่งเข้ามาก่อนปิดไม่ถูกแตะ
import { query } from './db.js';
import { branchForWrite } from './branch.js';

const KEY = 'kiosk_closed';
let cache = { value: null, at: 0 };

const clean = (s) => {
  const o = s && typeof s === 'object' ? s : {};
  const tables = [...new Set((Array.isArray(o.tables) ? o.tables : []).map(x => String(x || '').trim().slice(0, 50)).filter(Boolean))].slice(0, 300);
  return { table: o.table === true, takeaway: o.takeaway === true, tables, at: String(o.at || '').slice(0, 40), by: String(o.by || '').slice(0, 60) };
};
const isClosedState = (s) => !!(s && (s.table || s.takeaway || (s.tables && s.tables.length)));

async function readAll() {
  if (cache.value && Date.now() - cache.at < 5 * 1000) return cache.value;
  let v = {};
  try {
    const res = await query(`SELECT [value] FROM dbo.Settings WHERE [key] = @k`, { k: KEY });
    if (res.recordset.length) {
      const raw = JSON.parse(res.recordset[0].value || '{}');
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) v = raw;
    }
  } catch { v = cache.value || {}; }
  cache = { value: v, at: Date.now() };
  return v;
}

const keyOf = (id) => String(id || '').trim().toLowerCase();
const findState = (all, branchId) => {
  const k = keyOf(branchId);
  const hit = Object.keys(all).find(b => keyOf(b) === k);
  return hit ? clean(all[hit]) : null;
};

// สถานะของสาขา (มากับ getStatic ให้หน้าลูกค้าและหน้าขาย) — null = เปิดรับปกติ
export async function getKioskClosed(branchId) {
  if (!branchId) return null;
  const s = findState(await readAll(), branchId);
  return isClosedState(s) ? s : null;
}

// ออเดอร์จาก QR นี้รับได้ไหม — คืนข้อความเมื่อปิดอยู่ ('' = รับได้)
export async function kioskClosedReason(branchId, { takeaway = false, tableNumber = '' } = {}) {
  const s = await getKioskClosed(branchId);
  if (!s) return '';
  const msg = 'ขออภัย ตอนนี้ร้านปิดรับออเดอร์ผ่าน QR ชั่วคราว กรุณาสั่งกับพนักงาน';
  if (takeaway) return s.takeaway ? msg : '';
  if (s.table) return msg;
  const t = String(tableNumber || '').trim().toLowerCase();
  return t && s.tables.some(x => x.toLowerCase() === t) ? msg : '';
}

// หน้าขาย › เพิ่มเติม › ปิดรับออเดอร์ QR — บันทึกทันทีที่แตะ (เฉพาะสาขาของเครื่องนี้)
export async function setKioskClosed(data, user) {
  const branchId = await branchForWrite(data);
  if (!branchId) return { success: false, error: 'ยังไม่มีสาขาในระบบ — ตั้งค่าสาขาก่อน' };
  const next = clean({
    table: data && data.table === true,
    takeaway: data && data.takeaway === true,
    tables: data && data.tables,
    at: new Date().toISOString(),
    by: (user && (user.uid || user.username)) || ''
  });
  const all = { ...(await readAll()) };
  Object.keys(all).forEach(b => { if (keyOf(b) === keyOf(branchId)) delete all[b]; });
  if (isClosedState(next)) all[branchId] = next;
  const value = JSON.stringify(all);
  const res = await query(`UPDATE dbo.Settings SET [value] = @value WHERE [key] = @k`, { value, k: KEY });
  if (res.rowsAffected[0] === 0) await query(`INSERT INTO dbo.Settings ([key], [value]) VALUES (@k, @value)`, { value, k: KEY });
  cache = { value: null, at: 0 };
  return { success: true, branchId, kioskClosed: isClosedState(next) ? next : null };
}
