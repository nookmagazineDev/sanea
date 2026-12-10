// ── คำสั่งบันทึกฝั่งงานขาย: ออเดอร์ / โต๊ะ / ชำระเงิน / กะ (เดิมอยู่ใน doPost) ──
import { query, withTransaction, insertRows, lockKey } from './db.js';
import { holdMemberMenu, releaseMemberMenu } from './memberMenu.js';
import { toThaiClock, thaiTimeISO } from './time.js';
import { toText, toNum } from './rows.js';
import { deductStock } from './stock.js';
import { branchForWrite, requestedBranch, branchFilter } from './branch.js';
import { billPayload, queueBill, sendBillNow, flushCrmQueue } from './crm.js';
import { logActivity, staffOf } from './activity.js';
import { moveTableTimers } from './timed.js';

const ORDER_INSERT_COLS = ['Timestamp','OrderNumber','CustomerName','Address','ItemDetail','DiningOption','Price','TotalAmount','Status','OrderStartTime','CompletionTime','RecordedBy','Quantity','TsLocal','BranchId'];
const PAYMENT_COLS = ['timestamp','orderNumber','tableNo','paymentMethod','grandTotal','staff','shiftId','splitDetail','BranchId'];
const TABLE_COLS   = ['TableNumber','SessionId','ItemName','ItemNameEn','ItemPrice','Quantity','Options','Timestamp','Status','RecordedBy','BranchId'];

// รวมตัวเลือกของรายการอาหารเป็นข้อความบรรทัดเดียว (เหมือน itemOptionText เดิม)
// ใช้ทั้งออเดอร์จากเครื่องขายและออเดอร์ที่ลูกค้าสั่งเองจากคีออส ให้ได้รูปแบบเดียวกัน
export function itemOptionText(item) {
  const parts = [];
  if (item.food && item.food.priceName) parts.push(item.food.priceName);
  if (item.spice && item.spice.name) parts.push('ความเผ็ด: ' + item.spice.name);
  if (item.allPopups && item.allPopups.length > 0) item.allPopups.forEach(p => parts.push(p.name));
  if (item.promo && item.promo.id !== 'none' && item.promo.name) parts.push(item.promo.name);
  // ไม่ใส่ "พ่วงกับ <เมนูหลัก>" — ชื่อเมนูหลักขึ้นซ้ำในใบครัว ครัวเข้าใจว่าสั่งสองจาน
  if (item.note && String(item.note).trim()) parts.push('📝 ' + String(item.note).trim());
  return parts.join(', ');
}

// ── เลขบิล ──
// ทุกคำขอที่ออกเลขบิลของคำนำหน้าเดียวกันต่อคิวกันที่ lockKey('bill:<คำนำหน้า>') (สาขาเดียวกันทำทีละบิล ต่างสาขาไม่รอกัน)
// แล้วบวก 1 ที่ตาราง BillCounters — ไม่ต้องไล่อ่านบิลเก่าทั้งหมด จึงเร็วเท่าเดิมแม้บิลสะสมเป็นแสนใบ
// เลขออกในทรานแซกชันเดียวกับบิล: บันทึกบิลไม่สำเร็จ = ตัวนับย้อนกลับด้วย เลขจึงต่อเนื่องไม่ข้าม (เลขที่ใบกำกับภาษีอย่างย่อ)
const lockBill = (runner, prefix) => lockKey(runner, 'bill:' + prefix);

// ฐานข้อมูลที่ยังไม่ได้รัน sql:init ไม่มีตาราง BillCounters → ใช้วิธีเดิม (อ่านเลขสูงสุดจากบิล)
let countersReady = false;
async function hasBillCounters(runner) {
  if (countersReady) return true;
  try {
    const res = await runner(`SELECT OBJECT_ID('dbo.BillCounters', 'U') AS id`);
    countersReady = !!(res.recordset[0] && res.recordset[0].id);
  } catch { /* ถือว่ายังไม่มี */ }
  return countersReady;
}

// เลขสูงสุดที่มีอยู่ในบิลเดิมของคำนำหน้านี้ (ใช้ครั้งแรกตอนยังไม่มีตัวนับ / ฐานข้อมูลยังไม่มีตาราง)
async function maxBillNumber(runner, prefix) {
  const res = await runner(`SELECT OrderNumber FROM dbo.Orders WHERE OrderNumber LIKE @pat`, { pat: `${prefix}-#%` });
  const re = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-#(\\d+)$`);
  let max = 0;
  for (const row of res.recordset) {
    const m = re.exec(String(row.OrderNumber || '').trim());
    if (m) { const n = parseInt(m[1], 10); if (!isNaN(n) && n > max) max = n; }
  }
  return max;
}

const formatBill = (prefix, n) => `${prefix}-#${String(n).padStart(3, '0')}`;

// เลขบิลถัดไป (เช่น A-261203-#007 — prefix รวมวันที่แล้ว) — ต้องเรียกหลัง lockBill(runner, prefix) ในทรานแซกชันเดียวกัน
async function nextOrderNumber(runner, prefix) {
  if (!(await hasBillCounters(runner))) return formatBill(prefix, (await maxBillNumber(runner, prefix)) + 1);
  const up = await runner(
    `UPDATE dbo.BillCounters SET LastNo = LastNo + 1, UpdatedAt = SYSUTCDATETIME() OUTPUT inserted.LastNo AS n WHERE Prefix = @p`, { p: prefix });
  if (up.recordset.length) return formatBill(prefix, up.recordset[0].n);
  const n = (await maxBillNumber(runner, prefix)) + 1;
  await runner(`INSERT INTO dbo.BillCounters (Prefix, LastNo) VALUES (@p, @n)`, { p: prefix, n });
  return formatBill(prefix, n);
}

// บิลที่เครื่องส่งเลขมาเอง (หน้าเว็บรุ่นเก่า/บิลค้างเก่า) → ขยับตัวนับให้ไม่ต่ำกว่าเลขนั้น กันเลขชนกันภายหลัง
const parseBill = (no) => { const m = /^(.+)-#(\d+)$/.exec(String(no || '').trim()); return m ? { prefix: m[1], n: parseInt(m[2], 10) } : null; };
async function bumpCounter(runner, prefix, n) {
  if (!(await hasBillCounters(runner))) return;
  await runner(`UPDATE dbo.BillCounters SET LastNo = @n, UpdatedAt = SYSUTCDATETIME() WHERE Prefix = @p AND LastNo < @n`, { p: prefix, n });
}

// ตัวนำหน้าเลขบิลของสาขา (หลังบ้าน > สาขา) — ไม่ได้ตั้งใช้รหัสสาขา ตรงกับ branchPrefix() ฝั่งหน้าเว็บ
// เลขบิล = เลขที่ใบกำกับภาษีอย่างย่อ ต้องเรียงต่อเนื่องชุดเดียวต่อสาขา ทั้งบิลหน้าร้านและบิลที่ลูกค้าสแกน QR
const cleanPrefix = (v) => String(v || '').trim().toUpperCase().replace(/\s+/g, '').replace(/[^0-9A-Zก-๙]/g, '');
// เลขบิลเริ่ม #001 ใหม่ทุกวัน (ตามวันที่เวลาไทย) — ใส่วันที่ (ปีเดือนวัน ค.ศ.) ไว้ในเลข เช่น A-261203-#001
// เลขจึงไม่ซ้ำข้ามวัน (ยังใช้เป็นเลขที่ใบกำกับภาษีอย่างย่อได้) และตัวนับ BillCounters แยกแถวต่อสาขาต่อวันเอง
export const billDay = (iso = thaiTimeISO()) => iso.slice(2, 4) + iso.slice(5, 7) + iso.slice(8, 10);
async function branchBillPrefix(runner, branchId) {
  let set = '';
  try {
    const res = await runner(`SELECT billPrefix FROM dbo.Branches WHERE id = @id`, { id: String(branchId || '') });
    set = res.recordset.length ? res.recordset[0].billPrefix : '';
  } catch { /* ยังไม่มีตารางสาขา */ }
  return `${cleanPrefix(set) || cleanPrefix(branchId) || 'POS'}-${billDay()}`;
}

// ── จองเลขบิลตอนพิมพ์ใบแจ้งยอด (ตาราง BillReservations — ดู db/schema.sql) ──
// ใบแจ้งยอดกับใบเสร็จของโต๊ะเดียวกันได้เลขเดียวกัน · พิมพ์ซ้ำได้เลขเดิม · โต๊ะไม่จ่าย เลขค้างให้ลูกค้ากลุ่มถัดไปของโต๊ะนั้น
let reservationsReady = false;
async function hasReservations() {
  if (reservationsReady) return true;
  try {
    const res = await query(`SELECT OBJECT_ID('dbo.BillReservations', 'U') AS id`);
    reservationsReady = !!(res.recordset[0] && res.recordset[0].id);
  } catch { /* ถือว่ายังไม่มี */ }
  return reservationsReady;
}
// เลขที่จองค้างไว้ของโต๊ะนี้ (วันนี้ = คำนำหน้าเดียวกัน) — เรียกหลัง lockBill(prefix)
async function openReservation(runner, branchId, tableNo, prefix) {
  const r = await runner(
    `SELECT TOP (1) Id, OrderNumber FROM dbo.BillReservations
      WHERE BranchId = @b AND TableNo = @t AND Prefix = @p AND UsedAt IS NULL ORDER BY Id`,
    { b: branchId, t: tableNo, p: prefix });
  return r.recordset[0] || null;
}
export async function reservePreBillNumber(data) {
  const tableNo = toText(data.tableNo);
  if (!tableNo) return { success: false, error: 'ไม่มีเลขโต๊ะ' };
  if (!(await hasReservations())) return { success: false, outdated: true, error: 'ฐานข้อมูลยังไม่รองรับการจองเลขบิล — รัน update-api.bat' };
  const branchId = await branchForWrite(data);
  const prefix = await branchBillPrefix(query, branchId);
  return withTransaction(async (runner) => {
    await lockBill(runner, prefix);
    const cur = await openReservation(runner, branchId, tableNo, prefix);
    if (cur) return { success: true, orderNumber: cur.OrderNumber, reused: true };
    const orderNumber = await nextOrderNumber(runner, prefix);
    await runner(`INSERT INTO dbo.BillReservations (BranchId, TableNo, Prefix, OrderNumber) VALUES (@b, @t, @p, @no)`,
      { b: branchId, t: tableNo, p: prefix, no: orderNumber });
    return { success: true, orderNumber };
  }, { isolation: 'READ_COMMITTED' });
}

// PaymentSummary.ClientRef (กันบิลซ้ำตอนหน้าเว็บส่งซ้ำ) — ฐานข้อมูลที่ยังไม่ได้รัน sql:init ไม่มีคอลัมน์นี้
// จำเฉพาะตอนเจอแล้ว — รัน sql:init ทีหลังก็ใช้ได้ทันทีโดยไม่ต้องเปิด API ใหม่
let clientRefReady = false;
async function hasClientRef() {
  if (clientRefReady) return true;
  try {
    const res = await query(`SELECT COL_LENGTH('dbo.PaymentSummary', 'ClientRef') AS n`);
    clientRefReady = !!(res.recordset[0] && res.recordset[0].n);
  } catch { /* ถือว่ายังไม่มี */ }
  return clientRefReady;
}

// ส่วนลดของบิล (ชื่อ/ยอด/ประเภท) — ฐานข้อมูลที่ยังไม่ได้รัน sql:init ไม่มีคอลัมน์ → ข้ามไป บิลยังบันทึกได้ตามปกติ
let discountColsReady = false;
async function hasDiscountCols(runner) {
  if (discountColsReady) return true;
  try {
    const res = await runner(`SELECT COL_LENGTH('dbo.PaymentSummary', 'DiscountKind') AS n`);
    discountColsReady = !!(res.recordset[0] && res.recordset[0].n);
  } catch { /* ถือว่ายังไม่มี */ }
  return discountColsReady;
}
// ยอดแยกทีละคูปอง (คอลัมน์ DiscountDetail) — ฐานข้อมูลที่ยังไม่ได้รัน sql:init ไม่มีคอลัมน์ → บันทึกแค่ยอดรวมแบบเดิม
let discountDetailReady = false;
async function hasDiscountDetail(runner) {
  if (discountDetailReady) return true;
  try {
    const res = await runner(`SELECT COL_LENGTH('dbo.PaymentSummary', 'DiscountDetail') AS n`);
    discountDetailReady = !!(res.recordset[0] && res.recordset[0].n);
  } catch { /* ถือว่ายังไม่มี */ }
  return discountDetailReady;
}
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
// รายการคูปองของบิล [{ id, code, title, amount }] — ผลรวมต้องเท่ายอดส่วนลดจริงของบิล
// ยอดแยกมาจากหน้าเว็บ (ระบบสมาชิกคิดให้ทีละใบ) แต่ยอดรวมถูกจำกัดไม่ให้เกินยอดอาหาร → ถ้ารวมแล้วเกิน ปรับลดตามสัดส่วน
export function couponDetailOf(list, total) {
  const items = (Array.isArray(list) ? list : []).slice(0, 10).map(c => ({
    id: toText(c && c.id) ? String(c.id).slice(0, 60) : '',
    code: toText(c && c.code) ? String(c.code).slice(0, 80) : '',
    title: (toText(c && c.title) || 'คูปอง').slice(0, 120),
    amount: Math.max(0, r2(c && (c.amount ?? c.discount)))
  }));
  const cap = Math.max(0, r2(total));
  if (!items.length || !(cap > 0)) return [];
  const sum = r2(items.reduce((s, c) => s + c.amount, 0));
  if (sum > cap && sum > 0) {
    let left = cap;
    items.forEach((c, i) => { c.amount = i === items.length - 1 ? r2(left) : r2(c.amount * cap / sum); left = r2(left - c.amount); });
  }
  return items;
}
const cleanDiscount = (d) => {
  const amount = r2(d && d.amount);
  if (!(amount > 0)) return null;
  const kind = d.kind === 'coupon' ? 'coupon' : 'store';
  return { name: toText(d.name) ? String(d.name).slice(0, 200) : 'ส่วนลด', amount, kind, detail: kind === 'coupon' ? couponDetailOf(d.detail, amount) : [] };
};
async function saveBillDiscount(runner, orderNumber, discount) {
  const d = cleanDiscount(discount);
  if (!d || !orderNumber || !(await hasDiscountCols(runner))) return;
  const withDetail = d.detail.length > 0 && await hasDiscountDetail(runner);
  await runner(`UPDATE dbo.PaymentSummary SET DiscountName = @name, DiscountAmount = @amount, DiscountKind = @kind${withDetail ? ', DiscountDetail = @detail' : ''} WHERE orderNumber = @no`,
    { name: d.name, amount: d.amount, kind: d.kind, no: orderNumber, ...(withDetail ? { detail: JSON.stringify(d.detail) } : {}) });
}

// id ของกะที่เปิดค้างอยู่ — คีออสไม่รู้จักกะ จึงต้องให้ฝั่งเซิร์ฟเวอร์ผูกให้ตอนบันทึกยอด
async function openShiftId(runner) {
  const res = await runner(`SELECT TOP (1) id FROM dbo.Shifts WHERE LOWER(ISNULL([status], '')) = 'open' ORDER BY Seq DESC`);
  return res.recordset.length ? String(res.recordset[0].id) : '';
}

// เลขบิลของรายการชำระผ่าน QR นี้ (ถ้าบันทึกบิลไปแล้ว) — ใช้กู้รายการที่ค้าง "กำลังออกบิล"
export const kioskOrderOfSession = (sessionId) => findKioskOrderBySession(query, sessionId);

// อ้างอิงรายการชำระผ่าน QR ในบิล (PaymentSummary.ClientRef) — ใช้กันบิลซ้ำแม้ไม่มีแถวในโต๊ะ
// (สลิปผ่านอัตโนมัติไม่ลงโต๊ะ · QR กลับบ้านที่ปิดช่องแล้ว) เช่นตอนกู้รายการค้าง "กำลังออกบิล" หลังเครื่อง API ดับ
const kioskRef = (sessionId) => ('kiosk:' + String(sessionId || '')).slice(0, 60);

// ออเดอร์คีออสของ sessionId นี้ที่บันทึกไปแล้ว (ถ้ามี) — คืนเลขบิลเดิมเพื่อกันบิลซ้ำตอนยิงซ้ำ
async function findKioskOrderBySession(runner, sessionId) {
  if (!sessionId) return '';
  if (await hasClientRef()) {
    const byRef = await runner(`SELECT TOP (1) orderNumber FROM dbo.PaymentSummary WHERE ClientRef = @ref`, { ref: kioskRef(sessionId) });
    if (byRef.recordset[0] && byRef.recordset[0].orderNumber) return String(byRef.recordset[0].orderNumber);
  }
  const res = await runner(
    `SELECT TOP (50) [Options] FROM dbo.TableOrders WHERE SessionId = @sid ORDER BY RowId DESC`,
    { sid: String(sessionId) }
  );
  for (const row of res.recordset) {
    const m = /ชำระแล้ว\s+(\S+)/.exec(String(row.Options || ''));
    if (m) return m[1];
  }
  return '';
}

// ลูกค้าใช้คูปองสมาชิกในหน้าสั่งเอง → บันทึกเป็นส่วนลดของบิล (รายงานส่วนลด) — เรียกหลังมีแถว PaymentSummary แล้ว
// ชื่อคูปองที่ลูกค้าใช้ + ยอดแยกทีละใบ (หน้าลูกค้ารุ่นเก่าไม่ส่งรายละเอียดมา → ชื่อรวมแบบเดิม)
async function saveKioskDiscount(runner, orderNo, data) {
  const kioskCoupons = couponDetailOf(data.couponDetail, data.couponDiscount);
  await saveBillDiscount(runner, orderNo, {
    name: kioskCoupons.length ? `คูปอง ${kioskCoupons.map(c => c.title).join(' + ')} (สั่งเอง)` : 'คูปองสมาชิก (สั่งเอง)',
    amount: data.couponDiscount, kind: 'coupon', detail: kioskCoupons
  });
}

// ── QR สั่งกลับบ้าน (ลิงก์ /kiosk?mode=takeaway) ──
// จ่ายสำเร็จ = ได้เลขบิล + ส่งครัวทันที แต่ "ยังไม่นับยอดขาย" จนพนักงานกด ชำระเรียบร้อย ตอนลูกค้ามารับ (completeTakeawayOrder)
//   Orders ติดป้าย Address = TAKEAWAY_QR_ADDR · ยังไม่มีแถว PaymentSummary → รายงานยอดขายตัดบิลนี้ออก (TAKEAWAY_OPEN_SQL)
//   ช่องที่หน้าพนักงาน = แถว TableOrders สถานะ paid ที่ TableNumber = เลขบิลเต็ม (ไม่ซ้ำข้ามวัน) → หน้าขายโชว์ #052 ในโซนห่อกลับบ้าน
export const TAKEAWAY_QR_ADDR = 'QR กลับบ้าน';
// เงื่อนไข SQL: แถว Orders (alias o) ของบิล QR กลับบ้านที่พนักงานยังไม่กดชำระเรียบร้อย
export const TAKEAWAY_OPEN_SQL = (o = 'o') => `(ISNULL(${o}.Address, '') = N'${TAKEAWAY_QR_ADDR}' AND NOT EXISTS (SELECT 1 FROM dbo.PaymentSummary tq WHERE tq.orderNumber = ${o}.OrderNumber))`;
// ช่องของบิล QR กลับบ้าน (TableNumber = เลขบิลเต็ม เช่น UHC-261206-#052) — ห้ามปิด/ย้ายด้วยคำสั่งโต๊ะปกติ
// ไม่งั้นรายการที่ลูกค้าจ่ายแล้วหายไปโดยยอดไม่ถูกบันทึก (ต้องปิดด้วย completeTakeawayOrder)
export const isTakeawayTile = (name) => /^.+-\d{6}-#\d+$/.test(String(name || '').trim());
const TAKEAWAY_TILE_MSG = 'ช่องบิล QR กลับบ้าน — ปิดได้ด้วยปุ่ม "ชำระเรียบร้อย · พิมพ์บิล" ที่หน้าขายเท่านั้น (ย้าย/รวมโต๊ะไม่ได้)';
const shortBill = (no) => { const m = /-#(\d+)$/.exec(String(no || '')); return m ? '#' + m[1] : String(no || ''); };

export async function handleKioskPaidOrder(data) {
  const takeaway = !!data.takeawayQr;
  const table   = takeaway ? '' : String(data.tableNumber || '');
  const items   = data.items || [];
  const total   = Number(data.total) || 0;
  const method  = data.paymentMethod || 'เงินโอน (QR)';
  const time    = data.timestamp || thaiTimeISO();
  const by      = 'Self-Order';
  const session = String(data.sessionId || Date.now());
  if (items.length === 0) return { success: false, error: 'ไม่มีรายการอาหารในออเดอร์' };
  // สาขามาจากลิงก์ QR ของโต๊ะ (?b=) — ลิงก์แบบเก่าไม่มี ใช้สาขาหลัก
  const branchId = await branchForWrite(data);
  const prefix = await branchBillPrefix(query, branchId);

  const result = await withTransaction(async (runner) => {
    // ต่อคิวออกเลขบิลของสาขาก่อน — sessionId เดียวกันส่งซ้ำพร้อมกันก็ตรวจซ้ำได้ถูกต้อง
    await lockBill(runner, prefix);
    // ยิงซ้ำเพราะเน็ตมือถือหลุดกลางทางเป็นเรื่องปกติ — sessionId เดิมต้องได้เลขบิลเดิมกลับไป
    const dup = await findKioskOrderBySession(runner, session);
    if (dup) return { success: true, orderNumber: dup, duplicate: true };

    const orderNo = await nextOrderNumber(runner, prefix);
    const name    = takeaway ? `กลับบ้าน ${shortBill(orderNo)} (QR)` : table ? `โต๊ะ ${table} (สั่งเอง)` : 'สั่งเอง';
    const addr    = takeaway ? TAKEAWAY_QR_ADDR : table ? `โต๊ะ ${table}` : 'สั่งเอง';
    const tsLocal = toThaiClock(time);

    // 1) บิลในตาราง Orders — สถานะ Pending เพื่อให้จอครัวเห็นทันที
    const orderRows = [];
    for (const item of items) {
      const qty    = Number(item.quantity) || 1;
      const unit   = Number(item.food && item.food.price) || 0;
      const dining = takeaway ? 'ห่อกลับบ้าน' : (item.dining && item.dining.name) ? item.dining.name : 'ทานที่ร้าน';
      orderRows.push([time, orderNo, name, addr, (item.food && item.food.name) || '', dining, unit * qty, total, 'Pending', time, null, by, qty, tsLocal, branchId]);
      const opt = itemOptionText(item);
      if (opt) orderRows.push([time, orderNo, name, addr, '↳ ' + opt, dining, 0, total, 'Pending', time, null, by, null, tsLocal, branchId]);
    }
    await insertRows('Orders', ORDER_INSERT_COLS, orderRows, runner);

    // 2) ยอดชำระ — ผูกกับกะที่เปิดอยู่ ให้สรุปกะและรายงานนับยอดจากคีออสด้วย
    //    QR กลับบ้าน: ยังไม่บันทึก — บันทึกตอนพนักงานกดชำระเรียบร้อย (completeTakeawayOrder)
    if (!takeaway) {
      const shiftId = await openShiftId(runner);
      const payRow = [time, orderNo, table, method, total, by, shiftId, null, branchId];
      if (await hasClientRef()) await insertRows('PaymentSummary', [...PAYMENT_COLS, 'ClientRef'], [[...payRow, kioskRef(session)]], runner);
      else await insertRows('PaymentSummary', PAYMENT_COLS, [payRow], runner);
      await saveKioskDiscount(runner, orderNo, data);
    }

    // 3) รายการรายโต๊ะ สถานะ paid — โต๊ะยังโชว์ว่ามีลูกค้า แต่ระบบไม่เก็บเงินซ้ำ
    //    สลิปผ่านการตรวจอัตโนมัติ (skipTable) = จบในตัว ไม่ขึ้นที่โต๊ะหน้าพนักงาน — Print Server พิมพ์ใบเสร็จ + ใบครัวเอง
    //    QR กลับบ้าน = ขึ้นช่องเลขบิลเสมอ (รอพนักงานกดชำระเรียบร้อย)
    const tableRows = data.skipTable && !takeaway ? [] : items.map(item => {
      const opt = itemOptionText(item);
      const paidNote = '💳 ชำระแล้ว ' + orderNo;
      return [takeaway ? orderNo : table, session, (item.food && item.food.name) || '', (item.food && item.food.nameEn) || '',
        Number(item.food && item.food.price) || 0, Number(item.quantity) || 1,
        opt ? `${opt} | ${paidNote}` : paidNote, time, 'paid', by, branchId];
    });
    if (tableRows.length) await insertRows('TableOrders', TABLE_COLS, tableRows, runner);

    // 4) ส่งแต้มเข้าระบบสมาชิก (ลูกค้าใส่เลขสมาชิกก่อนสั่ง) — เข้าคิวพร้อมบิล
    await queueBill(runner, branchId, billPayload({
      orderNumber: orderNo, memberId: data.memberId, paidTotal: total, channel: 'kiosk',
      couponIds: data.couponIds, couponRef: data.couponRef, couponDiscount: data.couponDiscount,
      rows: items.map(item => ({ name: (item.food && item.food.name) || '', price: (Number(item.food && item.food.price) || 0) * (Number(item.quantity) || 1), qty: Number(item.quantity) || 1 }))
    }));

    return { success: true, orderNumber: orderNo };
  }, { isolation: 'READ_COMMITTED' });
  if (result.success && !result.duplicate) {
    sendBillNow(branchId, result.orderNumber).then(() => flushCrmQueue()).catch(() => {});
    await logActivity({ kind: takeaway ? 'order' : 'pay', branchId, tableNo: takeaway ? shortBill(result.orderNumber) : table, orderNumber: result.orderNumber, sessionId: session, amount: total,
      detail: method + (takeaway ? ' · QR กลับบ้าน (รอพนักงานกดชำระเรียบร้อย)' : ' · ลูกค้าสั่งและจ่ายเอง') + (data.memberId ? ' · สมาชิก ' + data.memberId : ''), staff: { name: 'ลูกค้าสั่งเอง' },
      items: items.map(item => ({ name: (item.food && item.food.name) || '', qty: Number(item.quantity) || 1, price: (Number(item.food && item.food.price) || 0) * (Number(item.quantity) || 1) })) });
  }

  // 4) ตัดสต็อกตาม BOM — อยู่นอกทรานแซกชันโดยตั้งใจ บิลกับยอดเงินบันทึกไปแล้ว
  //    ห้ามล้มทั้งคำขอเพราะตัดสต็อกไม่ได้ (ร้านที่ยังไม่ตั้ง BOM ก็ต้องขายได้)
  if (result.success && !result.duplicate) {
    try {
      const deduct = items
        .filter(item => item.food && item.food.id)
        .map(item => ({ menuId: String(item.food.id), menuName: item.food.name || '', qty: Number(item.quantity) || 1 }));
      if (deduct.length > 0) await deductStock({ orderNumber: result.orderNumber, tableNo: table, items: deduct, branchId });
    } catch (err) {
      console.error('kioskPaidOrder deductStock:', err);
    }
  }
  return result;
}

// ── QR กลับบ้าน: พนักงานกด "ชำระเรียบร้อย" ตอนลูกค้ามารับ → บันทึกยอด (PaymentSummary) + ปิดช่องเลขบิล ──
// ทำครั้งเดียวต่อบิล (กดซ้ำ/สองเครื่องพร้อมกัน = ได้ผลเดิม ไม่บันทึกยอดซ้ำ) · เวลา/กะ = ตอนกด (ยอดนับตอนนี้)
export async function saveTakeawayPayment({ orderNumber, branchId, total, method, staff, payload, sessionId }) {
  const orderNo = toText(orderNumber);
  return withTransaction(async (runner) => {
    await lockKey(runner, 'takeaway:' + orderNo);
    const orders = (await runner(`SELECT [Status], TotalAmount, Address, BranchId FROM dbo.Orders WHERE OrderNumber = @n`, { n: orderNo })).recordset;
    if (!orders.length) return { success: false, error: 'ไม่พบบิล ' + orderNo };
    if (!orders.some(o => String(o.Address || '') === TAKEAWAY_QR_ADDR)) return { success: false, error: 'บิลนี้ไม่ใช่บิล QR กลับบ้าน' };
    const clearTile = () => runner(`DELETE FROM dbo.TableOrders WHERE TableNumber = @n`, { n: orderNo });
    // บิลถูกยกเลิกไปแล้ว (หน้ายกเลิกบิล) → ไม่บันทึกยอด แค่ปิดช่อง
    if (orders.every(o => String(o.Status || '').toLowerCase() === 'cancelled')) { await clearTile(); return { success: true, cancelled: true, orderNumber: orderNo }; }
    const paid = (await runner(`SELECT TOP (1) [timestamp], paymentMethod, grandTotal FROM dbo.PaymentSummary WHERE orderNumber = @n`, { n: orderNo })).recordset[0];
    if (paid) { await clearTile(); return { success: true, already: true, orderNumber: orderNo, method: String(paid.paymentMethod || ''), total: Number(paid.grandTotal) || 0 }; }
    const amount = Number.isFinite(Number(total)) ? Number(total) : (Number(orders[0].TotalAmount) || 0);
    const bid = branchId || String(orders[0].BranchId || '');
    const time = thaiTimeISO();
    const shiftId = await openShiftId(runner);
    const payRow = [time, orderNo, `กลับบ้าน ${shortBill(orderNo)}`, method || 'เงินโอน (QR)', amount, toText(staff) || 'Self-Order', shiftId, null, bid];
    if (sessionId && await hasClientRef()) await insertRows('PaymentSummary', [...PAYMENT_COLS, 'ClientRef'], [[...payRow, kioskRef(sessionId)]], runner);
    else await insertRows('PaymentSummary', PAYMENT_COLS, [payRow], runner);
    await saveKioskDiscount(runner, orderNo, payload || {});
    await clearTile();
    return { success: true, orderNumber: orderNo, method: method || 'เงินโอน (QR)', total: amount, at: time, branchId: bid };
  }, { isolation: 'READ_COMMITTED' });
}

// ── รายการอาหารรายโต๊ะ ──
// ── GolfPlanet: ลูกค้าสแกน QR สั่งเข้าโต๊ะ จ่ายทีหลัง ──
// ไม่ออกบิล ไม่บันทึกยอด — แค่ลงรายการที่โต๊ะ (Status pending, RecordedBy Self-Order) เหมือนพนักงานคีย์ให้
// ใบครัวพิมพ์ผ่าน Print Server (getKitchenQueue หยิบรายการ Self-Order ที่ยังไม่ปิดโต๊ะ) · พนักงานพิมพ์ใบเรียกเก็บ/ปิดบิลตามปกติ
// items = ราคาที่ผ่าน priceKioskOrder แล้ว (router) · sessionId เดิมส่งซ้ำ = ไม่ลงซ้ำ
export async function kioskTableOrder(data) {
  const tableNumber = toText(data.tableNumber).slice(0, 50);
  const sessionId = toText(data.sessionId).slice(0, 80);
  const items = Array.isArray(data.items) ? data.items : [];
  if (!tableNumber) return { success: false, error: 'ไม่พบเลขโต๊ะ — สแกน QR ที่โต๊ะอีกครั้ง' };
  if (!sessionId) return { success: false, error: 'ข้อมูลออเดอร์ไม่ครบ ลองกดส่งอีกครั้ง' };
  if (items.length === 0) return { success: false, error: 'ไม่มีรายการอาหารในออเดอร์' };
  const branchId = await branchForWrite(data);
  const timestamp = thaiTimeISO();
  const dining = toText(data.dining);
  const dup = await query(
    `SELECT TOP (1) 1 AS x FROM dbo.TableOrders WHERE SessionId = @s AND ISNULL(TableNumber, '') = @t${branchFilter(branchId)}`,
    { s: sessionId, t: tableNumber, branchId });
  if (dup.recordset.length) return { success: true, sessionId, duplicate: true };
  const rows = items.map(item => {
    const opt = [itemOptionText(item), dining === 'ห่อกลับบ้าน' ? '🛍️ ห่อกลับบ้าน' : ''].filter(Boolean).join(', ');
    return [tableNumber, sessionId, (item.food && item.food.name) || '', (item.food && item.food.nameEn) || '',
      Number(item.food && item.food.price) || 0, Number(item.quantity) || 1, opt, timestamp, 'pending', 'Self-Order', branchId];
  });
  await insertRows('TableOrders', TABLE_COLS, rows);
  const amount = items.reduce((t, item) => t + (Number(item.food && item.food.price) || 0) * (Number(item.quantity) || 1), 0);
  await logActivity({ kind: 'order', branchId, tableNo: tableNumber, sessionId, at: timestamp, staff: { name: 'ลูกค้าสั่งเอง' },
    detail: 'ลูกค้าสแกน QR สั่งเข้าโต๊ะ (จ่ายทีหลัง)',
    items: items.map(item => ({ name: (item.food && item.food.name) || '', qty: Number(item.quantity) || 1, price: (Number(item.food && item.food.price) || 0) * (Number(item.quantity) || 1) })),
    amount });
  return { success: true, sessionId, total: amount };
}

export async function addTableOrder(data, user) {
  const tableNumber = data.tableNumber || '';
  const sessionId   = data.sessionId   || String(Date.now());
  const items       = data.items       || [];
  const timestamp   = data.timestamp   || thaiTimeISO();
  const recordedBy  = data.recordedBy  || '';
  const branchId    = await branchForWrite(data);
  // หน้าเว็บส่งซ้ำด้วย sessionId เดิม (รอบแรกบันทึกแล้วแต่คำตอบหายกลางทาง) → ไม่บันทึกรายการซ้ำ
  if (data.sessionId) {
    const dup = await query(
      `SELECT TOP (1) 1 AS x FROM dbo.TableOrders WHERE SessionId = @s AND ISNULL(TableNumber, '') = @t${branchFilter(branchId)}`,
      { s: String(sessionId), t: String(tableNumber), branchId });
    if (dup.recordset.length) return { success: true, sessionId, duplicate: true };
  }
  const rows = items.map(item => [
    tableNumber, sessionId, (item.food && item.food.name) || '', (item.food && item.food.nameEn) || '',
    Number(item.food && item.food.price) || 0, Number(item.quantity) || 1,
    itemOptionText(item), timestamp, 'pending', recordedBy, branchId
  ]);
  await insertRows('TableOrders', TABLE_COLS, rows);
  await logActivity({ kind: 'order', branchId, tableNo: tableNumber, sessionId, at: timestamp, staff: await staffOf(user, recordedBy),
    items: items.map(item => ({ name: (item.food && item.food.name) || '', qty: Number(item.quantity) || 1, price: (Number(item.food && item.food.price) || 0) * (Number(item.quantity) || 1) })),
    amount: items.reduce((t, item) => t + (Number(item.food && item.food.price) || 0) * (Number(item.quantity) || 1), 0) });
  return { success: true, sessionId };
}

export async function clearAllTableOrders(data = {}) {
  // ล้างทุกแถวรวมรายการที่ลูกค้าจ่ายมาแล้วจากคีออส — ของพวกนั้นถูกบันทึกเป็นบิลตั้งแต่ตอนจ่ายแล้ว
  // ระบุสาขามา = ล้างเฉพาะโต๊ะของสาขานั้น ไม่ไปล้างโต๊ะของสาขาอื่น
  const branchId = requestedBranch(data);
  // ยกเว้นช่อง QR กลับบ้านที่ยังรอลูกค้ามารับ (TableNumber = เลขบิล) — ยอดยังไม่ถูกบันทึก ต้องรอพนักงานกดชำระเรียบร้อย
  await query(`DELETE FROM dbo.TableOrders WHERE NOT (ISNULL([Status], '') = 'paid' AND ISNULL(TableNumber, '') LIKE N'%-[0-9][0-9][0-9][0-9][0-9][0-9]-#%')${branchFilter(branchId)}`, { branchId });
  return { success: true };
}

export async function clearTableOrders(data) {
  const tableNumber = String(data.tableNumber || '');
  // includePaid = ปิดโต๊ะจบจริง ๆ → ล้างรายการที่จ่ายแล้วด้วย
  // ช่อง QR กลับบ้าน: รายการที่ลูกค้าจ่ายแล้วยังไม่ถูกนับยอด — ล้างด้วยคำสั่งนี้ไม่ได้ (เช่น พนักงานคีย์เพิ่มแล้วชำระเงินปกติ)
  const includePaid = data.includePaid === true && !isTakeawayTile(tableNumber);
  // โต๊ะ 1 ของแต่ละสาขาคือคนละโต๊ะ — ต้องล้างเฉพาะของสาขาที่ขอ
  const branchId = requestedBranch(data);
  // ปิดบิล: หน้าเว็บส่ง sessionIds ของรายการที่อยู่ในบิลมา → ลบเฉพาะรายการพวกนั้น
  // รายการที่เครื่องอื่นสั่งเพิ่มเข้ามาระหว่างแคชเชียร์เปิดหน้าชำระเงิน (ยังไม่ได้คิดเงิน) ยังค้างอยู่ในโต๊ะ ไม่หายไปเฉย ๆ
  // (ส่งพร้อมกันทั้งรอบ = sessionId เดียวกัน รายการของรอบหนึ่งจึงอยู่ในบิลครบทั้งรอบเสมอ)
  if (Array.isArray(data.sessionIds)) {
    const ids = [...new Set(data.sessionIds.map(s => String(s ?? '')))].slice(0, 1500);
    const params = { t: tableNumber, branchId };
    const names = ids.map((s, i) => { params[`s${i}`] = s; return `@s${i}`; });
    const billed = names.length ? `(ISNULL(SessionId, '') IN (${names.join(', ')}) AND ISNULL([Status], '') <> 'paid')` : '1 = 0';
    const res = await query(
      `DELETE FROM dbo.TableOrders WHERE TableNumber = @t${branchFilter(branchId)}
         AND (${billed}${includePaid ? ` OR ISNULL([Status], '') = 'paid'` : ''})`,
      params
    );
    return { success: true, cleared: res.rowsAffected[0] };
  }
  await query(
    `DELETE FROM dbo.TableOrders WHERE TableNumber = @t${branchFilter(branchId)}
       ${includePaid ? '' : `AND ISNULL([Status], '') <> 'paid'`}`,
    { t: tableNumber, branchId }
  );
  return { success: true };
}

// ยกเลิกรายการในโต๊ะ (ยังไม่ชำระ) — ต้องมีเหตุผล · จดลงบันทึกการทำงาน
export async function deleteTableOrderItem(data, user) {
  const reason = String(data.reason || '').trim().slice(0, 300);
  if (reason.length < 2) return { success: false, error: 'กรุณาใส่เหตุผลที่ยกเลิกรายการ (ถ้าหน้าจอไม่มีช่องให้ใส่ ให้รีเฟรชหน้าเว็บ)' };
  const params = { t: String(data.tableNumber || ''), s: String(data.sessionId || ''), n: String(data.itemName || ''), branchId: requestedBranch(data) };
  const row = (await query(
    `SELECT TOP (1) RowId, ItemName, ItemPrice, Quantity, [Timestamp], RecordedBy FROM dbo.TableOrders
      WHERE TableNumber = @t AND SessionId = @s AND ISNULL(ItemName, '') = @n${branchFilter(requestedBranch(data))}
        ${isTakeawayTile(params.t) ? `AND ISNULL([Status], '') <> 'paid'` : ''}
      ORDER BY RowId DESC`, params)).recordset[0];
  if (!row) return { success: false };
  const res = await query(`DELETE FROM dbo.TableOrders WHERE RowId = @id`, { id: row.RowId });
  if (res.rowsAffected[0] > 0) {
    const qty = Number(row.Quantity) || 1;
    const mins = row.Timestamp ? Math.round((Date.now() - new Date(row.Timestamp).getTime()) / 60000) : null;
    await logActivity({ kind: 'cancel_item', branchId: requestedBranch(data) || await branchForWrite(data), tableNo: params.t, sessionId: params.s, reason,
      items: [{ name: row.ItemName, qty, price: (Number(row.ItemPrice) || 0) * qty }], amount: (Number(row.ItemPrice) || 0) * qty,
      detail: mins != null && mins >= 0 ? 'สั่งไปแล้ว ' + mins + ' นาที' : '', staff: await staffOf(user, data.staff) });
  }
  return { success: res.rowsAffected[0] > 0 };
}

export async function moveTable(data) {
  if (isTakeawayTile(data.fromTable) || isTakeawayTile(data.toTable)) return { success: false, error: TAKEAWAY_TILE_MSG };
  // ย้ายทั้งโต๊ะ = ลูกค้าย้ายที่นั่งจริง จึงยกรายการที่จ่ายมาแล้วจากคีออสไปด้วย
  const res = await query(
    `UPDATE dbo.TableOrders SET TableNumber = @to WHERE TableNumber = @from${branchFilter(requestedBranch(data))}`,
    { to: String(data.toTable || ''), from: String(data.fromTable || ''), branchId: requestedBranch(data) }
  );
  // เลขบิลที่จองไว้ (พิมพ์ใบแจ้งยอดแล้ว) ย้ายตามโต๊ะไปด้วย — ถ้าโต๊ะปลายทางยังไม่มีเลขจองของตัวเอง
  if (res.rowsAffected[0] > 0 && data.toTable && await hasReservations()) {
    try {
      const b = await branchForWrite(data);
      await query(
        `UPDATE dbo.BillReservations SET TableNo = @to
          WHERE BranchId = @b AND TableNo = @from AND UsedAt IS NULL
            AND NOT EXISTS (SELECT 1 FROM dbo.BillReservations x WHERE x.BranchId = @b AND x.TableNo = @to AND x.UsedAt IS NULL)`,
        { to: String(data.toTable), from: String(data.fromTable || ''), b });
    } catch (err) { console.error('[moveTable] reservation', err.message || err); }
  }
  // เมนูที่กำลังจับเวลาอยู่ย้ายตามโต๊ะ (โต๊ะที่มีแต่การจับเวลา ยังไม่มีรายการอื่น ก็ย้ายได้)
  let timers = 0;
  try { timers = await moveTableTimers(String(data.fromTable || ''), String(data.toTable || ''), requestedBranch(data)); }
  catch (err) { console.error('[moveTable] timers', err.message || err); }
  return { success: res.rowsAffected[0] > 0 || timers > 0 };
}

// ย้าย/แยกเฉพาะบางรายการไปอีกโต๊ะ (จับคู่ด้วย sessionId+itemName+options+price ตามจำนวนที่เลือก)
export async function moveTableItems(data) {
  const fromTable = String(data.fromTable || '');
  const toTable   = String(data.toTable   || '');
  if (isTakeawayTile(toTable)) return { success: false, error: TAKEAWAY_TILE_MSG };
  const need = {};
  (data.keys || []).forEach(k => {
    const sig = `${k.sessionId || ''}|${k.itemName || ''}|${k.options || ''}|${Number(k.price) || 0}`;
    need[sig] = (need[sig] || 0) + 1;
  });

  const res = await query(
    `SELECT RowId, SessionId, ItemName, [Options], ItemPrice FROM dbo.TableOrders
      WHERE TableNumber = @from AND ISNULL([Status], '') <> 'paid'${branchFilter(requestedBranch(data))}
      ORDER BY RowId ASC`,
    { from: fromTable, branchId: requestedBranch(data) }
  );

  const moving = [];
  for (const row of res.recordset) {
    const sig = `${row.SessionId ?? ''}|${row.ItemName ?? ''}|${row.Options ?? ''}|${Number(row.ItemPrice) || 0}`;
    if (need[sig] > 0) { moving.push(row.RowId); need[sig] -= 1; }
  }
  if (moving.length === 0) return { success: false };

  const params = { to: toTable };
  const names = moving.map((id, i) => { params[`r${i}`] = id; return `@r${i}`; });
  await query(`UPDATE dbo.TableOrders SET TableNumber = @to WHERE RowId IN (${names.join(', ')})`, params);
  return { success: true };
}

// ── บิล ──
// rows = อาเรย์ 13 ช่องเรียงตามหัวตารางเดิม (หน้าบ้านส่งมาแบบนี้ตั้งแต่ยุคชีท)
export async function insertOrder(data, user) {
  const rows = Array.isArray(data.rows) ? data.rows : [];
  // บิลค้างในเครื่องที่ส่งซ้ำจากหน้าเว็บรุ่นเก่าไม่มี branchId → ลงสาขาหลัก
  const branchId = await branchForWrite(data);
  // หน้าเว็บรุ่นใหม่ให้เซิร์ฟเวอร์ออกเลขบิล (assignNumber) — เลขเดียวต่อสาขา ออกในทรานแซกชันที่ล็อกอยู่ จึงไม่ซ้ำแม้มีหลายเครื่อง
  // หน้าเว็บรุ่นเก่า / บิลค้างเก่าที่มีเลขมาแล้ว ใช้เลขที่ส่งมาเหมือนเดิม
  const assign = !!data.assignNumber;
  const clientRef = toText(data.clientRef);
  const useRef = assign && !!clientRef && await hasClientRef();
  // เลขบิลที่เครื่องส่งมาเอง (ไม่ให้เซิร์ฟเวอร์ออกเลข) — ต่อคิวตามคำนำหน้าของเลขนั้น
  const givenNo = assign ? '' : (toText(data.payment && data.payment.orderNumber) || toText(rows[0] && rows[0][1]));
  const given = parseBill(givenNo);
  const prefix = given ? given.prefix : await branchBillPrefix(query, branchId);
  // บิลของโต๊ะที่พิมพ์ใบแจ้งยอดไว้ → ใช้เลขที่จองไว้ ใบแจ้งยอดกับใบเสร็จเลขเดียวกัน
  const resvTable = assign && data.payment ? toText(data.payment.tableNo) : '';
  const useResv = !!resvTable && await hasReservations();
  const result = await withTransaction(async (runner) => {
    await lockBill(runner, prefix);
    if (useRef) {
      // ส่งซ้ำ (เน็ตหลุดหลังเซิร์ฟเวอร์บันทึกแล้ว) → คืนเลขบิลเดิม ไม่บันทึกซ้ำ
      const dup = await runner(
        `SELECT TOP (1) orderNumber FROM dbo.PaymentSummary WHERE ClientRef = @ref`,
        { ref: clientRef }
      );
      if (dup.recordset.length) return { success: true, orderNumber: dup.recordset[0].orderNumber, duplicate: true };
    }
    let orderNo = givenNo;
    if (assign) {
      const resv = useResv ? await openReservation(runner, branchId, resvTable, prefix) : null;
      if (resv) {
        orderNo = resv.OrderNumber;
        await runner(`UPDATE dbo.BillReservations SET UsedAt = SYSUTCDATETIME() WHERE Id = @id`, { id: resv.Id });
      } else orderNo = await nextOrderNumber(runner, prefix);
    }
    if (given) await bumpCounter(runner, given.prefix, given.n);
    if (rows.length > 0) {
      const values = rows.map(r => {
        const row = Array.isArray(r) ? r : [];
        const cells = Array.from({ length: 13 }, (_, i) => (row[i] === undefined ? null : row[i]));
        if (assign) cells[1] = orderNo;
        // ช่องว่างในชีทคือ '' — ในตารางเก็บเป็น NULL เพื่อให้คอลัมน์ตัวเลขรับได้
        return [
          toText(cells[0]), toText(cells[1]), toText(cells[2]), toText(cells[3]), toText(cells[4]),
          toText(cells[5]), toNum(cells[6]), toNum(cells[7]), toText(cells[8]), toText(cells[9]),
          toText(cells[10]), toText(cells[11]), toNum(cells[12]), toThaiClock(cells[0]), branchId
        ];
      });
      await insertRows('Orders', ORDER_INSERT_COLS, values, runner);
    }
    // บันทึกข้อมูลการชำระเงินในคำขอเดียวกัน — กันกรณีบิลถูกบันทึกแต่ payment หาย
    if (data.payment) {
      const p = data.payment;
      const row = [
        thaiTimeISO(), assign ? orderNo : toText(p.orderNumber), toText(p.tableNo), toText(p.paymentMethod),
        Number(p.grandTotal) || 0, toText(p.staff), toText(p.shiftId), toText(p.splitDetail), branchId
      ];
      if (useRef) await insertRows('PaymentSummary', [...PAYMENT_COLS, 'ClientRef'], [[...row, clientRef]], runner);
      else await insertRows('PaymentSummary', PAYMENT_COLS, [row], runner);
      // ส่วนลดที่ใช้กับบิลนี้ (ชื่อ/ยอด/ประเภท) → หลังบ้าน > รายงาน > ส่วนลด
      if (data.discount) await saveBillDiscount(runner, assign ? orderNo : toText(p.orderNumber), data.discount);
      // ระบบสมาชิก: เข้าคิวในทรานแซกชันเดียวกับบิล (บิลไม่ใช่สมาชิกก็ส่ง เพื่อให้ CRM รู้สัดส่วนยอดขายสมาชิก)
      if (orderNo) {
        await queueBill(runner, branchId, billPayload({
          orderNumber: orderNo, memberId: data.memberId, paidTotal: p.grandTotal, storeDiscount: data.storeDiscount, staff: p.staff, channel: 'pos',
          couponIds: data.couponIds, couponRef: data.couponRef, couponDiscount: data.couponDiscount, vouchers: data.vouchers, voucherRef: data.voucherRef,
          rows: rows.filter(Array.isArray).map(r => ({ name: toText(r[4]), price: toNum(r[6]), qty: toNum(r[12]) }))
        }));
      }
    }
    return { success: true, orderNumber: orderNo };
  }, { isolation: 'READ_COMMITTED' });
  // สมาชิก: ส่งทันทีเพื่อเอาแต้มไปพิมพ์ลงใบเสร็จ (รอสั้น ๆ) · ส่งไม่ได้ก็อยู่ในคิว ส่งซ้ำเองภายหลัง
  if (result.success && result.orderNumber) {
    // เมนูสมาชิก: จดว่าสมาชิกคนนี้สั่งไปแล้ววันนี้ (โควตาต่อวัน) · รับเงินแล้วจึงไม่ปฏิเสธ หน้าขายตรวจโควตาให้ก่อนชำระแล้ว
    if (data.memberId) {
      await holdMemberMenu({ memberId: data.memberId, channel: 'staff', branchId, ref: result.orderNumber, status: 'used', orderNumber: result.orderNumber, enforce: false,
        items: rows.filter(Array.isArray).map(r => ({ name: toText(r[4]), qty: toNum(r[12]) || 1 })) }).catch(err => console.error('[memberMenu] staff', err));
    }
    // จ่ายด้วย Voucher ก็ส่งทันที ให้ CRM ตัด Voucher เป็นใช้แล้วเร็วที่สุด
    if (data.memberId || (Array.isArray(data.vouchers) && data.vouchers.length)) {
      const crm = await sendBillNow(branchId, result.orderNumber);
      if (crm) result.crm = crm;
    }
    flushCrmQueue().catch(() => {});
    if (data.payment && !result.duplicate) {
      const p = data.payment;
      const disc = data.discount && Number(data.discount.amount) > 0 ? ' · ส่วนลด ' + (data.discount.name || '') + ' ' + Number(data.discount.amount).toFixed(2) : '';
      await logActivity({ kind: 'pay', branchId, tableNo: p.tableNo, orderNumber: result.orderNumber, amount: Number(p.grandTotal) || 0,
        detail: String(p.paymentMethod || '') + disc + (data.memberId ? ' · สมาชิก ' + data.memberId : ''), staff: await staffOf(user, p.staff),
        items: rows.filter(Array.isArray).filter(r => toText(r[4]) && !String(r[4]).startsWith('↳')).map(r => ({ name: toText(r[4]), qty: toNum(r[12]) || 1, price: toNum(r[6]) || 0 })) });
    }
  }
  return result;
}

// ค้นบิลด้วยเลขบิลตรง ๆ (ใช้ดัชนี IX_Orders_OrderNumber อ่านแค่แถวของบิลนั้น)
//   เดิมเขียนเป็น ISNULL(OrderNumber,'') = @id OR ISNULL([Timestamp],'') = @id — ฐานข้อมูลใช้ดัชนีไม่ได้
//   ต้องอ่านบิลทุกแถวทุกครั้งที่ครัวกด "สำเร็จแล้ว"/"ยกเลิก" และล็อกตารางบิลไว้ระหว่างนั้น หน้าอื่นต้องรอ ช่วงคนเยอะช้าหลายวินาทีและชนกับการออกบิลจนล้ม
// บิลรุ่นเก่ามากที่ไม่มีเลขบิล หน้าเว็บส่งเวลาสั่ง (เช่น 2026-01-31T12:00:00) มาแทน → ค้นด้วยเวลาเป็นทางสำรองเฉพาะกรณีนั้น
const looksLikeTimestamp = (v) => /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(v);

export async function updateStatus(data) {
  const status = String(data.status || '');
  const id = String(data.orderId ?? '').trim();
  if (!id || !status) return { success: false, error: 'ไม่ได้ระบุเลขบิลหรือสถานะ' };
  const params = { status, completion: String(data.completionTime || ''), id };
  const SET = `SET [Status] = @status,
            CompletionTime = CASE WHEN LOWER(@status) = 'completed' AND @completion <> '' THEN @completion ELSE CompletionTime END`;
  // ทรานแซกชันเดียว = ชนกับการออกบิลแล้วลองใหม่เองอัตโนมัติ (withTransaction) ไม่ตอบ error ให้ครัวต้องกดซ้ำ
  const affected = await withTransaction(async (runner) => {
    let res = await runner(`UPDATE dbo.Orders ${SET} WHERE OrderNumber = @id`, params);
    if (res.rowsAffected[0] === 0 && looksLikeTimestamp(id)) {
      res = await runner(`UPDATE dbo.Orders ${SET} WHERE OrderNumber IS NULL AND [Timestamp] = @id`, params);
    }
    return res.rowsAffected[0];
  }, { isolation: 'READ_COMMITTED' });
  if (affected > 0 && /cancel/i.test(status)) await releaseMemberMenu(id);
  return { success: affected > 0 };
}

export async function cancelOrder(data) {
  const n = String(data.orderNumber || '').trim();
  // เลขบิลว่าง = ไม่ทำอะไร (เดิม ISNULL(OrderNumber,'') = '' จะไปยกเลิกทุกแถวที่ไม่มีเลขบิล)
  if (!n) return { success: false, error: 'ไม่ได้ระบุเลขบิล' };
  const affected = await withTransaction(async (runner) =>
    (await runner(`UPDATE dbo.Orders SET [Status] = 'cancelled' WHERE OrderNumber = @n`, { n })).rowsAffected[0],
  { isolation: 'READ_COMMITTED' });
  if (affected > 0) await releaseMemberMenu(n);   // ยกเลิกบิล = คืนสิทธิ์เมนูสมาชิก
  return { success: affected > 0 };
}

// ── บิลค้าง (ตอนปิดกะมีโต๊ะยังไม่ชำระ) ──
export async function saveOutstandingBills(data) {
  const rows = (data.bills || []).map(b => ([
    b.id || `OB-${Date.now()}-${b.tableNo}`,
    toText(b.shiftId), String(b.tableNo || ''), toText(b.customerName), toText(b.phone),
    Number(b.total) || 0,
    typeof b.items === 'string' ? b.items : JSON.stringify(b.items || []),
    b.createdAt || thaiTimeISO(),
    b.status || 'unpaid'
  ]));
  await insertRows('OutstandingBills', ['id','shiftId','tableNo','customerName','phone','total','items','createdAt','status'], rows);
  return { success: true };
}

// ── อนุมัติการโอนผ่าน QR ──
export async function createPaymentApproval(data) {
  await insertRows('PaymentApprovals', ['id','timestamp','tableNo','orderNumber','amount','requestedBy','status','approver','respondedAt'], [[
    data.id || `APV-${Date.now()}`, thaiTimeISO(), toText(data.tableNo), toText(data.orderNumber),
    Number(data.amount) || 0, toText(data.requestedBy), 'pending', null, null
  ]]);
  return { success: true };
}

export async function respondPaymentApproval(data) {
  const res = await query(
    `UPDATE dbo.PaymentApprovals
        SET [status] = @status, approver = @approver, respondedAt = @at
      WHERE ISNULL(id, '') = @id`,
    { status: data.status || 'approved', approver: toText(data.approver), at: thaiTimeISO(), id: String(data.id || '') }
  );
  return res.rowsAffected[0] > 0 ? { success: true } : { success: false, error: 'Not found' };
}

// ── กะ ──
export async function openShift(data) {
  const shiftId = `SHIFT-${Date.now()}`;
  await insertRows('Shifts',
    ['id','openTime','closeTime','openStaff','closeStaff','openCash','closeCash','totalSales','totalCash','totalCard','totalTransfer','totalOrders','status','note'],
    [[shiftId, thaiTimeISO(), null, toText(data.staff), null, Number(data.openCash) || 0, 0, 0, 0, 0, 0, 0, 'open', null]]
  );
  return { success: true, shiftId };
}

export async function closeShift(data) {
  const res = await query(
    `UPDATE dbo.Shifts
        SET closeTime = @closeTime, closeStaff = @staff, closeCash = @closeCash,
            totalSales = @totalSales, totalCash = @totalCash, totalCard = @totalCard,
            totalTransfer = @totalTransfer, totalOrders = @totalOrders,
            [status] = 'closed', note = @note
      WHERE id = @id`,
    {
      closeTime: thaiTimeISO(), staff: toText(data.staff), closeCash: Number(data.closeCash) || 0,
      totalSales: Number(data.totalSales) || 0, totalCash: Number(data.totalCash) || 0,
      totalCard: Number(data.totalCard) || 0, totalTransfer: Number(data.totalTransfer) || 0,
      totalOrders: Number(data.totalOrders) || 0, note: toText(data.note), id: String(data.shiftId || '')
    }
  );
  return res.rowsAffected[0] > 0 ? { success: true } : { success: false, error: 'ไม่พบกะ' };
}

export async function savePaymentRecord(data) {
  // รับ timestamp ได้ (ใช้ตอน backfill บิลย้อนหลังให้ตรงวันเดิม) — ไม่ส่งมาก็ใช้เวลาปัจจุบัน
  const ts = data.timestamp ? String(data.timestamp) : thaiTimeISO();
  await insertRows('PaymentSummary', PAYMENT_COLS, [[
    ts, toText(data.orderNumber), toText(data.tableNo), toText(data.paymentMethod),
    Number(data.grandTotal) || 0, toText(data.staff), toText(data.shiftId), toText(data.splitDetail),
    await branchForWrite(data)
  ]]);
  return { success: true };
}

// ── ฝากเหล้า / ของเสีย ──
export async function saveLiquorRecord(data) {
  await insertRows('LiquorStorage', ['timestamp','type','customerName','phone','productName','qty','note','staff','category','unit'], [[
    thaiTimeISO(), data.type || 'ฝาก', toText(data.customerName), toText(data.phone), toText(data.productName),
    Number(data.qty) || 0, toText(data.note), toText(data.staff), data.category || 'เหล้า', data.unit || 'ขวด'
  ]]);
  return { success: true };
}

// บันทึกการทิ้ง / การเตรียม / การนับสต็อก — ตาราง Waste เดียวกัน แยกด้วยคอลัมน์ kind (waste/prep/count)
// itemType: 'menu' (เมนูที่ขาย) / 'ingredient' (วัตถุดิบในระบบสต็อก)
const BACKDATE_DAYS = 7;   // เลือกวันที่ย้อนหลังได้ไม่เกิน 7 วัน (หน้าทิ้ง/เตรียม/นับ)
async function saveKitchenLog(data, kind) {
  const ts = data.timestamp || thaiTimeISO();
  const at = new Date(ts).getTime();
  if (data.timestamp && Number.isFinite(at)) {
    if (at > Date.now() + 10 * 60e3) return { success: false, error: 'วันเวลาที่เลือกยังไม่ถึง' };
    if (at < Date.now() - (BACKDATE_DAYS + 1) * 86400e3) return { success: false, error: `ลงย้อนหลังได้ไม่เกิน ${BACKDATE_DAYS} วัน` };
  }
  const itemType = ['ingredient', 'prep'].includes(data.itemType) ? data.itemType : 'menu';   // prep = รายการเตรียมที่ตั้งในหลังบ้าน
  const row = [ts, toText(data.branch), toText(data.itemName), toText(data.category),
    Number(data.qty) || 0, toText(data.unit), toText(data.note), toText(data.staff), toThaiClock(ts), kind, itemType];
  const cols = ['timestamp','branch','itemName','category','qty','unit','note','staff','TsLocal','kind','itemType'];
  // SourceCode = รหัสเมนู Office ของรายการเตรียม (ใช้คิดวัตถุดิบตามสูตรในรายงาน) · ยังไม่ได้รัน sql:init = บันทึกแบบเดิม
  const code = toText(data.sourceCode);
  if (code) await insertRows('Waste', [...cols, 'SourceCode'], [[...row, code.slice(0, 60)]]).catch(() => insertRows('Waste', cols, [row]));
  else await insertRows('Waste', cols, [row]);
  return { success: true };
}

export const saveWasteRecord = (data) => saveKitchenLog(data, 'waste');
export const saveStockCount = (data) => saveKitchenLog(data, 'count');
