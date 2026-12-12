// ── ลูกค้าสแกน QR จ่ายเอง → พนักงานยืนยันยอด ──
//
// 0) ลูกค้ากดไปหน้าชำระเงิน (เห็น QR) → kioskPaymentRequest stage 'qr' (สถานะ awaiting = เปิด QR แล้ว ยังไม่กดแจ้งโอน)
//    ย้อนกลับไปแก้ตะกร้า → kioskPaymentCancel (abandoned) · เปิดค้างไว้เฉย ๆ หลุดจากการ์ดเองหลัง AWAITING_MIN นาที
// 1) หน้าลูกค้ากด "ฉันโอนเงินแล้ว" → kioskPaymentRequest (สถานะ pending)
// 2) หน้าขายของสาขานั้นดึง getPendingKioskPayments ทุกไม่กี่วินาที → เด้งการ์ดแจ้งเตือน (ทั้ง awaiting และ pending)
// 3) พนักงานกด ได้รับเงินแล้ว → respondKioskPayment(approve) → ออกบิล/บันทึกยอด/ลงคิวครัว (handleKioskPaidOrder เดิม)
//    หรือ ยังไม่ได้รับเงิน → rejected (ลูกค้ากดแจ้งโอนใหม่ได้)
// 4) หน้าลูกค้าดึง getKioskPayment ทุก 3 วิ → ขึ้นชำระเงินสำเร็จ / ยังไม่พบยอด
//
// id = sessionId ของหน้าลูกค้า (คงเดิมทุกครั้งที่กดซ้ำ) — handleKioskPaidOrder ใช้ sessionId กันบิลซ้ำอยู่แล้ว
import { query } from './db.js';
import { thaiTimeISO } from './time.js';
import { branchForWrite } from './branch.js';
import { handleKioskPaidOrder, itemOptionText, couponDetailOf, kioskOrderOfSession, saveTakeawayPayment } from './write.js';
import { logActivity, staffOf } from './activity.js';
import { memberOnlyProblem } from './memberOnly.js';
import { holdMemberMenu, checkMemberMenu, releaseMemberMenu } from './memberMenu.js';
import { priceKioskOrder } from './kioskPricing.js';
import { kioskClosedReason } from './kioskClosed.js';
import { slipEnabledFor, resumeSlipRechecks } from './slipVerify.js';

const text = (v, max) => String(v ?? '').trim().slice(0, max);
const COLS = 'id, branchId, tableNo, dining, payloadJson, total, [status], requestedAt, respondedAt, respondedBy, orderNumber, slipJson, kitchenBy';
// ผู้ยืนยันเมื่อสลิปผ่านการตรวจอัตโนมัติ (slipVerify.js)
export const AUTO_BY = 'ตรวจสลิปอัตโนมัติ';

const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

// ลูกค้าเปิด QR ทิ้งไว้ (ไม่โอน ไม่กดย้อนกลับ ปิดเว็บไปเลย) → การ์ดที่หน้าขายหายเองหลังเวลานี้
const AWAITING_MIN = 60;   // ไม่มีปุ่มแจ้งโอนแล้ว — ลูกค้าบางคนโอนแล้วปิดหน้า การ์ดต้องค้างให้พนักงานเห็นนานพอ

// รายการแบบอ่านง่ายสำหรับการ์ดแจ้งเตือน / หน้ารอ
const displayItems = (items) => (Array.isArray(items) ? items : []).map(item => {
  const qty = Number(item.quantity) || 1;
  const unit = Number(item.food && item.food.price) || 0;
  return { name: (item.food && item.food.name) || '', qty, options: itemOptionText(item), amount: unit * qty };
});

const mapRow = (r) => {
  const payload = parse(r.payloadJson) || {};
  return {
    id: r.id,
    branchId: r.branchId || '',
    tableNo: r.tableNo || '',
    dining: r.dining || '',
    total: Number(r.total) || 0,
    status: r.status || 'pending',
    requestedAt: r.requestedAt || '',
    respondedAt: r.respondedAt || '',
    respondedBy: r.respondedBy || '',
    orderNumber: r.orderNumber || '',
    items: displayItems(payload.items),
    // { claimedTotal, serverTotal, problems[] } เมื่อราคาที่ลูกค้าส่งมาไม่ตรงเมนู
    priceCheck: payload.priceCheck || null,
    // ผลตรวจสลิปล่าสุด (EasySlip) — { result: passed|failed|error, reason, checkId, amount, at }
    slip: parse(r.slipJson) || null,
    kitchenBy: r.kitchenBy || '',
    // ลูกค้าสแกน QR สั่งกลับบ้าน (ไม่ผูกโต๊ะ) — จ่ายแล้วขึ้นช่องเลขบิล รอพนักงานกดชำระเรียบร้อย
    ...(payload.takeawayQr ? { takeaway: true, paidMethod: payload.paidMethod || '' } : {})
  };
};

export async function findById(id) {
  const res = await query(`SELECT ${COLS} FROM dbo.KioskPayments WHERE id = @id`, { id });
  return res.recordset[0] || null;
}

// หน้าลูกค้า: แจ้งว่าโอนแล้ว (กดซ้ำ/แจ้งใหม่หลังถูกปฏิเสธ = อัปเดตแถวเดิม)
export async function kioskPaymentRequest(data) {
  const id = text(data.sessionId, 60);
  // 'qr' = แค่เปิดหน้า QR (ยังไม่ได้กดแจ้งโอน) · อื่น ๆ = กด "ฉันโอนเงินแล้ว"
  const atQr = data.stage === 'qr';
  const newStatus = atQr ? 'awaiting' : 'pending';
  const sentItems = Array.isArray(data.items) ? data.items : [];
  if (!id) return { success: false, error: 'ไม่มีรหัสรายการ' };
  if (sentItems.length === 0) return { success: false, error: 'ไม่มีรายการอาหาร' };
  const claimedTotal = Number(data.total);
  if (!Number.isFinite(claimedTotal) || claimedTotal < 0) return { success: false, error: 'ยอดชำระไม่ถูกต้อง' };

  const branchId = await branchForWrite(data);
  // ราคาและยอดรวมคิดใหม่จากเมนูของสาขา ไม่ใช้ตัวเลขจากมือถือ (kioskPricing.js)
  // ยอด 0 ผ่านได้เมื่อราคาตามเมนูรวมได้ 0 จริง (เมนูราคา 0 / ป๊อปอัพฟรี / ของแถม / คูปองครอบคลุม) — ราคาที่ปลอมมาจะติดธงให้พนักงานเห็น
  const priced = await priceKioskOrder(sentItems, branchId, {
    takeaway: data.takeawayQr === true || String(data.dining || '') === 'ห่อกลับบ้าน',
    // ราคาโซนของโต๊ะ — QR กลับบ้านที่เคาน์เตอร์ไม่ผูกโต๊ะ
    tableNumber: data.takeawayQr === true ? '' : data.tableNumber,
    couponIds: data.couponIds, couponDiscount: data.couponDiscount, memberId: data.memberId, claimedTotal
  });
  if (!priced.success) return priced;
  const items = priced.items;
  const total = priced.total;
  // เมนูเฉพาะสมาชิก: ต้องล็อกอินสมาชิก (ตรวจกับระบบสมาชิกอีกชั้น)
  const mo = await memberOnlyProblem(items, { memberId: data.memberId, verifyToken: data.verifyToken }, branchId);
  if (mo) return mo;
  const takeawayQr = data.takeawayQr === true;
  const payload = JSON.stringify({
    branchId, tableNumber: takeawayQr ? '' : text(data.tableNumber, 50), items, total, timestamp: data.timestamp || thaiTimeISO(),
    // QR สั่งกลับบ้าน: ได้เลขบิลตอนจ่าย ยอดนับตอนพนักงานกดชำระเรียบร้อย (write.js TAKEAWAY_QR_ADDR)
    ...(takeawayQr ? { takeawayQr: true } : {}),
    // เลขสมาชิกที่ลูกค้าใส่ก่อนสั่ง (ค้นจากระบบสมาชิกแล้ว) — ได้แต้มตอนพนักงานยืนยันยอดโอน
    memberId: /^MB-\d{7}$/.test(String(data.memberId || '')) ? String(data.memberId) : null,
    // คูปองที่ลูกค้าใช้ในหน้าตะกร้า (จองไว้ในระบบสมาชิกแล้ว) — ตัดคูปองตอนพนักงานยืนยันยอดโอน
    couponIds: Array.isArray(data.couponIds) ? data.couponIds.map(String).slice(0, 5) : [],
    couponRef: text(data.couponRef, 80),
    couponDiscount: priced.couponDiscount,
    // ชื่อคูปอง + ยอดแยกทีละใบ (รายงานส่วนลด) — เฉพาะใบที่อยู่ใน couponIds · ผลรวมไม่เกินส่วนลดที่เซิร์ฟเวอร์อนุญาต
    couponDetail: couponDetailOf((Array.isArray(data.coupons) ? data.coupons : [])
      .filter(c => c && Array.isArray(data.couponIds) && data.couponIds.map(String).includes(String(c.id))), priced.couponDiscount),
    // ราคาที่มือถือส่งมาไม่ตรงเมนู → การ์ดที่หน้าขายขึ้นสีแดง (บิลออกตามราคาเมนูอยู่แล้ว)
    ...(priced.check.problems.length ? { priceCheck: priced.check } : {})
  });
  const now = thaiTimeISO();
  const row = {
    id, branchId, tableNo: takeawayQr ? '' : text(data.tableNumber, 50), dining: takeawayQr ? 'ห่อกลับบ้าน' : text(data.dining, 50), payloadJson: payload, total, at: now
  };

  const existing = await findById(id);
  if (existing && existing.status === 'approved') return { success: true, status: 'approved', orderNumber: existing.orderNumber || '' };
  if (existing && existing.status === 'approving') return { success: true, status: 'pending' };
  // กดแจ้งโอนไปแล้ว — เปิดหน้า QR ซ้ำ (รีเฟรช) ไม่ลดสถานะกลับเป็นแค่เปิด QR
  if (atQr && existing && existing.status === 'pending') return { success: true, status: 'pending' };
  // ร้านปิดรับออเดอร์ QR (หน้าขาย › เพิ่มเติม › ปิดรับออเดอร์ QR) → ลูกค้าเห็นข้อความให้สั่งกับพนักงาน
  // ลูกค้าที่อยู่หน้า QR ชำระเงินแล้วตอนร้านกดปิด (อาจโอนไปแล้ว) ยังกดแจ้งโอนต่อได้ — กันเฉพาะออเดอร์ที่เพิ่งเริ่มจ่าย
  if (!existing || !['awaiting', 'pending'].includes(existing.status)) {
    const closed = await kioskClosedReason(branchId, { takeaway: data.takeawayQr === true, tableNumber: data.tableNumber });
    if (closed) return { success: false, kioskClosed: true, error: closed };
  }
  // เมนูสมาชิก: ตรวจว่าสิทธิ์วันนี้ยังพอ (เกิน = ปฏิเสธก่อนโอน) · ยังไม่นับ — นับตอนชำระเงินสำเร็จ (approveKioskPayment)
  const quota = await checkMemberMenu({ memberId: data.memberId, items, channel: 'kiosk', ref: id });
  if (!quota.success) return quota;
  if (existing) {
    await query(
      `UPDATE dbo.KioskPayments SET branchId = @branchId, tableNo = @tableNo, dining = @dining, payloadJson = @payloadJson,
          total = @total, [status] = @status, requestedAt = @at, respondedAt = NULL, respondedBy = NULL,
          slipJson = CASE WHEN total = @total THEN slipJson ELSE NULL END
        WHERE id = @id AND [status] IN ('pending', 'rejected', 'awaiting', 'abandoned')`, { ...row, status: newStatus });
    return { success: true, status: newStatus };
  }
  await query(
    `INSERT INTO dbo.KioskPayments (id, branchId, tableNo, dining, payloadJson, total, [status], requestedAt)
     VALUES (@id, @branchId, @tableNo, @dining, @payloadJson, @total, @status, @at)`, { ...row, status: newStatus });
  return { success: true, status: newStatus };
}

// หน้าลูกค้า: ออกจากหน้า QR (ย้อนกลับไปแก้ตะกร้า/เมนู) โดยยังไม่กดแจ้งโอน → เอาการ์ดออกจากหน้าขาย
// ยกเลิกได้เฉพาะที่ยังเป็นแค่เปิด QR — กดแจ้งโอนแล้ว/พนักงานกำลังยืนยัน ไม่แตะ
export async function kioskPaymentCancel(data) {
  const id = text(data.sessionId, 60);
  if (!id) return { success: false, error: 'ไม่มีรหัสรายการ' };
  const res = await query(
    `UPDATE dbo.KioskPayments SET [status] = 'abandoned', respondedAt = @at WHERE id = @id AND [status] = 'awaiting'`,
    { id, at: thaiTimeISO() });
  if (res.rowsAffected[0]) await releaseMemberMenu(id);   // คืนสิทธิ์เมนูสมาชิกที่กันไว้
  return { success: true, cancelled: !!res.rowsAffected[0] };
}

// หน้าลูกค้า: ถามสถานะ
export async function getKioskPayment(params) {
  let row = await findById(text(params.id, 60)).catch(() => null);
  if (!row) return { success: false, error: 'ไม่พบรายการ' };
  // ค้าง "กำลังออกบิล" นานผิดปกติ → กู้ก่อนตอบลูกค้า (ไม่ให้หน้าลูกค้ารอไปเรื่อย ๆ)
  if (row.status === 'approving' && !approvingNow.has(row.id)) {
    if (await recoverStuckApprovals(true).catch(() => 0)) row = (await findById(row.id).catch(() => null)) || row;
  }
  if (row.status === 'pending') resumeSlipRechecks().catch(() => {});   // ไม่มีหน้าขายเปิดอยู่ก็ยังตรวจซ้ำสลิปที่รอธนาคารต่อได้
  const status = row.status === 'approving' ? 'pending' : row.status;
  const slip = parse(row.slipJson);
  return { success: true, status, orderNumber: row.orderNumber || '', total: Number(row.total) || 0,
    slipEnabled: await slipEnabledFor(row.branchId), slip: slip ? { result: slip.result, reason: slip.reason || '', checks: slip.checks || null } : null };
}

// หน้าขาย: รายการที่รอยืนยันของสาขานี้ — รอนานสุดขึ้นก่อน (ตัดของเก่ากว่า 6 ชม. ทิ้ง กันค้างข้ามวัน)
export async function getPendingKioskPayments(params) {
  const branchId = text(params.branch, 60);
  const cutoff = thaiTimeISO(new Date(Date.now() - 6 * 3600 * 1000));
  const qrCutoff = thaiTimeISO(new Date(Date.now() - AWAITING_MIN * 60 * 1000));
  try {
    const res = await query(
      `SELECT TOP (50) ${COLS} FROM dbo.KioskPayments
        WHERE (([status] = 'pending' AND requestedAt >= @cutoff) OR ([status] = 'awaiting' AND requestedAt >= @qrCutoff))
          ${branchId ? 'AND branchId = @branchId' : ''}
        ORDER BY requestedAt ASC`,
      { cutoff, qrCutoff, branchId });
    // สลิปผ่านการตรวจอัตโนมัติ (ออกบิลแล้ว) ใน 10 นาทีล่าสุด → หน้าขายแจ้งให้รู้ + เครื่องแรกที่เห็นพิมพ์ใบครัว
    const autoCutoff = thaiTimeISO(new Date(Date.now() - 10 * 60 * 1000));
    const auto = await query(
      `SELECT TOP (20) ${COLS} FROM dbo.KioskPayments
        WHERE [status] = 'approved' AND respondedBy = @by AND respondedAt >= @autoCutoff ${branchId ? 'AND branchId = @branchId' : ''}
        ORDER BY respondedAt DESC`,
      { by: AUTO_BY, autoCutoff, branchId }).catch(() => ({ recordset: [] }));
    const payments = res.recordset.map(mapRow);
    resumeSlipRechecks().catch(() => {});   // สลิปที่รอธนาคารยืนยัน — ปลุกคิวตรวจซ้ำ (เช่นหลังรีสตาร์ทเครื่อง API)
    // รายการค้าง "กำลังออกบิล" (API ดับกลางทาง) → กู้ แล้วดึงรายการใหม่ให้การ์ดขึ้นในรอบนี้เลย
    if (await recoverStuckApprovals().catch(() => 0)) return getPendingKioskPayments(params);
    await markMaybePaid(payments, branchId);
    return { success: true, payments, autoApproved: auto.recordset.map(mapRow) };
  } catch {
    return { success: true, payments: [] }; // ยังไม่ได้รัน sql:init
  }
}

// การ์ดที่อาจชำระไปแล้วทางอื่น — โต๊ะเดียวกัน ยอดเท่ากัน มีบิลออกหลังลูกค้าเปิดหน้า QR
// (เช่น มือถือโหลดหน้าใหม่ตอนกลับจากแอปธนาคารแล้วได้รายการชำระใหม่ แนบสลิปผ่านในรายการใหม่ · หรือพนักงานคีย์บิลที่หน้าขายเอง)
// → การ์ดขึ้นเตือน "อาจชำระแล้ว บิล …" และหน้าขายถามก่อนกดได้รับเงิน กันออกบิลซ้ำ
const normTable = (t) => String(t || '').replace(/^\s*โต๊ะ\s*/, '').trim().toLowerCase();
async function markMaybePaid(payments, branchId) {
  if (!payments.length) return;
  const since = payments.map(p => p.requestedAt).filter(Boolean).sort()[0];
  if (!since) return;
  let bills = [];
  try {
    bills = (await query(
      `SELECT TOP (200) orderNumber, tableNo, grandTotal, [timestamp] AS at FROM dbo.PaymentSummary
        WHERE [timestamp] >= @since ${branchId ? 'AND BranchId = @branchId' : ''} ORDER BY RowId DESC`,
      { since: thaiTimeISO(new Date(new Date(since).getTime() - 2 * 60 * 1000)), branchId })).recordset;
  } catch { return; }
  for (const p of payments) {
    const t = normTable(p.tableNo);
    if (!t) continue;
    const startMs = new Date(p.requestedAt).getTime() - 2 * 60 * 1000;   // บิลที่ออกก่อนเปิด QR ไม่นับ (อีกออเดอร์)
    const hit = bills.find(b => b.orderNumber && normTable(b.tableNo) === t
      && Math.abs((Number(b.grandTotal) || 0) - p.total) < 0.01 && new Date(b.at).getTime() >= startMs);
    if (hit) p.maybePaid = { orderNumber: String(hit.orderNumber), at: String(hit.at || '') };
  }
}

// หน้าขาย: ยืนยัน / ปฏิเสธ — กดพร้อมกันหลายเครื่อง ใครกดก่อนได้ คนหลังได้ข้อความว่าจัดการไปแล้ว
export async function respondKioskPayment(data) {
  const id = text(data.id, 60);
  const by = text(data.by, 120);
  const at = thaiTimeISO();
  if (!id) return { success: false, error: 'ไม่ได้ระบุรายการ' };

  if (data.approve !== true) {
    const res = await query(
      `UPDATE dbo.KioskPayments SET [status] = 'rejected', respondedAt = @at, respondedBy = @by
        WHERE id = @id AND [status] IN ('pending', 'awaiting')`, { id, at, by });
    if (!res.rowsAffected[0]) return { success: false, error: 'รายการนี้ถูกจัดการไปแล้ว' };
    await releaseMemberMenu(id);   // ปฏิเสธ = คืนสิทธิ์เมนูสมาชิก
    return { success: true, status: 'rejected' };
  }

  // ลูกค้าสั่งผ่าน QR แต่มาจ่ายเงินสดที่เคาน์เตอร์ → บิลเป็นเงินสด (รายงาน/ปิดกะนับเป็นเงินสด)
  return approveKioskPayment(id, by, data.method === 'cash' ? 'เงินสด' : 'เงินโอน (QR พนักงานยืนยัน)');
}

// ── กู้รายการที่ค้าง "กำลังออกบิล" (approving) — เครื่อง API ดับ/รีสตาร์ทกลางการออกบิล ──
// ปกติออกบิลเสร็จในไม่กี่วินาที · ค้างเกิน STUCK_SEC และเครื่องนี้ไม่ได้ออกบิลรายการนั้นอยู่ = งานหายไปกลางทาง
//   มีบิลแล้ว (บันทึกเสร็จก่อนดับ) → ปิดเป็น "ชำระแล้ว" พร้อมเลขบิลเดิม (ไม่ออกซ้ำ)
//   ยังไม่มีบิล (ธุรกรรมถูกยกเลิกทั้งก้อน) → กลับเป็น "รอยืนยัน" การ์ดขึ้นที่หน้าขายอีกครั้ง พนักงานกดใหม่ได้
const STUCK_SEC = 90;
const approvingNow = new Set();   // รายการที่เครื่องนี้กำลังออกบิลอยู่จริง (ช้าแต่ยังไม่ตาย ห้ามแตะ)
let lastRecover = 0;
export async function recoverStuckApprovals(force = false) {
  if (!force && Date.now() - lastRecover < 30000) return 0;
  lastRecover = Date.now();
  const cutoff = thaiTimeISO(new Date(Date.now() - STUCK_SEC * 1000));
  let rows = [];
  try {
    rows = (await query(`SELECT TOP (20) ${COLS} FROM dbo.KioskPayments
                          WHERE [status] = 'approving' AND (respondedAt IS NULL OR respondedAt < @cutoff)`, { cutoff })).recordset;
  } catch { return 0; }
  let fixed = 0;
  for (const row of rows) {
    if (approvingNow.has(row.id)) continue;
    try {
      const no = await kioskOrderOfSession(row.id);
      if (no) {
        const res = await query(`UPDATE dbo.KioskPayments SET [status] = 'approved', orderNumber = @no WHERE id = @id AND [status] = 'approving'`, { id: row.id, no });
        if (!res.rowsAffected[0]) continue;
        const payload = parse(row.payloadJson) || {};
        await holdMemberMenu({ memberId: payload.memberId, items: payload.items, channel: 'kiosk', branchId: row.branchId || payload.branchId,
          ref: row.id, status: 'used', orderNumber: no, enforce: false }).catch(() => {});
        console.error('[kioskPayment] recovered stuck approval → approved', row.id, no);
      } else {
        const res = await query(`UPDATE dbo.KioskPayments SET [status] = 'pending', respondedAt = NULL, respondedBy = NULL
                                  WHERE id = @id AND [status] = 'approving'`, { id: row.id });
        if (!res.rowsAffected[0]) continue;
        // สลิปผ่านอัตโนมัติแล้วแต่ออกบิลไม่ทัน → แจ้งบนการ์ดให้พนักงานยืนยัน (ดูสลิปได้)
        if (row.respondedBy === AUTO_BY) {
          const ref = (await query(`SELECT TOP (1) CheckId FROM dbo.SlipRefs WHERE PaymentId = @id`, { id: row.id }).catch(() => ({ recordset: [] }))).recordset[0];
          const slip = { result: 'error', reason: 'สลิปถูกต้อง แต่ระบบขัดข้องระหว่างออกบิล — พนักงานกด "ได้รับเงินโอนแล้ว"', checkId: ref ? ref.CheckId : null, checks: null, at: thaiTimeISO() };
          await query(`UPDATE dbo.KioskPayments SET slipJson = @j WHERE id = @id`, { id: row.id, j: JSON.stringify(slip) }).catch(() => {});
        }
        console.error('[kioskPayment] recovered stuck approval → pending', row.id);
      }
      fixed++;
    } catch (err) { console.error('[kioskPayment] recover', row.id, err && err.message); }
  }
  return fixed;
}

// ออกบิลของคำขอชำระนี้ (พนักงานกดได้รับเงินแล้ว หรือสลิปผ่านการตรวจอัตโนมัติ)
export async function approveKioskPayment(id, by, paymentMethod, opts = {}) {
  approvingNow.add(id);
  try { return await approveKioskPaymentNow(id, by, paymentMethod, opts); }
  finally { approvingNow.delete(id); }
}
async function approveKioskPaymentNow(id, by, paymentMethod, opts) {
  const at = thaiTimeISO();
  // จองรายการก่อน (pending/awaiting → approving) กันสองเครื่องออกบิลซ้อนกัน
  // awaiting = ลูกค้ายังไม่กดแจ้งโอน แต่พนักงานเห็นเงินเข้าแล้ว ยืนยันได้เลย
  const claim = await query(
    `UPDATE dbo.KioskPayments SET [status] = 'approving', respondedAt = @at, respondedBy = @by
      WHERE id = @id AND [status] IN ('pending', 'awaiting')`, { id, at, by });
  if (!claim.rowsAffected[0]) {
    const cur = await findById(id);
    if (cur && cur.status === 'approved') return { success: true, status: 'approved', already: true, payment: mapRow(cur) };
    return { success: false, error: 'รายการนี้ถูกจัดการไปแล้ว' };
  }

  const row = await findById(id);
  const payload = parse(row && row.payloadJson) || {};
  let result;
  try {
    result = await handleKioskPaidOrder({
      ...payload,
      branchId: row.branchId || payload.branchId,
      sessionId: id,
      paymentMethod,
      skipTable: !!opts.skipTable
    });
  } catch (err) {
    result = { success: false, error: err.message };
  }
  if (!result || !result.success) {
    await query(`UPDATE dbo.KioskPayments SET [status] = 'pending', respondedAt = NULL, respondedBy = NULL WHERE id = @id`, { id });
    return { success: false, error: (result && result.error) || 'บันทึกบิลไม่สำเร็จ' };
  }
  // QR กลับบ้าน: จำวิธีชำระไว้ใช้ตอนพนักงานกดชำระเรียบร้อย (บันทึกยอดตอนนั้น)
  const savedPayload = payload.takeawayQr ? { ...payload, paidMethod: paymentMethod } : null;
  await query(`UPDATE dbo.KioskPayments SET [status] = 'approved', orderNumber = @no${savedPayload ? ', payloadJson = @pj' : ''} WHERE id = @id`,
    { id, no: result.orderNumber || '', ...(savedPayload ? { pj: JSON.stringify(savedPayload) } : {}) });
  // ชำระเงินสำเร็จ = นับสิทธิ์เมนูสมาชิก (รับเงินแล้ว จึงจดตามจริง ไม่ปฏิเสธ) · จดไม่สำเร็จไม่ทำให้การออกบิลล้ม
  await holdMemberMenu({ memberId: payload.memberId, items: payload.items, channel: 'kiosk', branchId: row.branchId || payload.branchId,
    ref: id, status: 'used', orderNumber: result.orderNumber || null, enforce: false }).catch(err => console.error('[memberMenu] kiosk', err));
  return { success: true, status: 'approved', payment: { ...mapRow(savedPayload ? { ...row, payloadJson: JSON.stringify(savedPayload) } : row), status: 'approved', orderNumber: result.orderNumber || '' } };
}

// ── หน้าขาย: QR กลับบ้าน — ลูกค้ามารับ พนักงานกด "ชำระเรียบร้อย · พิมพ์บิล" ──
// บันทึกยอดขาย (ตอนนี้ถึงนับยอด) + ปิดช่องเลขบิล → คืนข้อมูลบิลให้หน้าขายพิมพ์ใบเสร็จ (ไม่เปิดลิ้นชัก)
export async function completeTakeawayOrder(data, user) {
  const orderNumber = text(data.orderNumber, 60);
  if (!orderNumber) return { success: false, error: 'ไม่ได้ระบุเลขบิล' };
  const res = await query(`SELECT TOP (1) ${COLS} FROM dbo.KioskPayments WHERE orderNumber = @n AND [status] = 'approved'`, { n: orderNumber }).catch(() => ({ recordset: [] }));
  const row = res.recordset[0] || null;
  const payload = parse(row && row.payloadJson) || {};
  const method = payload.paidMethod || (row && row.respondedBy === AUTO_BY ? 'เงินโอน (ตรวจสลิปอัตโนมัติ)' : 'เงินโอน (QR)');
  const staff = text(data.by, 120) || (user && (user.name || user.username)) || '';
  const done = await saveTakeawayPayment({ orderNumber, branchId: row ? row.branchId : '', total: row ? Number(row.total) : undefined, method, staff, payload, sessionId: row ? row.id : '' });
  if (!done.success) return done;
  if (!done.already && !done.cancelled) {
    await logActivity({ kind: 'pay', branchId: done.branchId, tableNo: 'กลับบ้าน (QR)', orderNumber, sessionId: row ? row.id : '', amount: done.total,
      detail: method + ' · QR กลับบ้าน ลูกค้ามารับแล้ว', staff: await staffOf(user, staff),
      items: displayItems(payload.items).map(i => ({ name: i.name, qty: i.qty, price: i.amount })) }).catch(() => {});
  }
  return { ...done, payment: row ? { ...mapRow(row), method: done.method } : null };
}

// ── Print Server: บิลที่สลิปผ่านอัตโนมัติ (10 นาทีล่าสุด) ที่ยังไม่มีใครพิมพ์ใบเสร็จ ──
// จองทีละบิล (kitchenBy) กันพิมพ์ซ้ำหลายเครื่อง และปล่อยใบครัวที่พักไว้ (holdUntil) — ใบครัวมาในคิวรอบเดียวกัน หลังใบเสร็จ
export async function claimSlipReceipts(branchIds, by) {
  const ids = [...new Set((branchIds || []).map(b => text(b, 60)).filter(Boolean))];
  if (!ids.length) return [];
  const autoCutoff = thaiTimeISO(new Date(Date.now() - 10 * 60 * 1000));
  const params = { by: text(by, 120) || 'print-server', auto: AUTO_BY, autoCutoff };
  ids.forEach((b, i) => { params['b' + i] = b; });
  try {
    const res = await query(
      `UPDATE dbo.KioskPayments SET kitchenBy = @by, holdUntil = NULL
         OUTPUT ${COLS.split(', ').map(c => 'inserted.' + c).join(', ')}
        WHERE [status] = 'approved' AND respondedBy = @auto AND kitchenBy IS NULL AND respondedAt >= @autoCutoff
          AND ISNULL(payloadJson, '') NOT LIKE '%"takeawayQr":true%'   -- QR กลับบ้าน: ใบเสร็จพิมพ์ตอนพนักงานกดชำระเรียบร้อย (ใบครัวมาจากคิวตามปกติ)
          AND branchId IN (${ids.map((_, i) => '@b' + i).join(', ')})`, params);
    return res.recordset.map(mapRow).sort((a, b) => String(a.respondedAt).localeCompare(String(b.respondedAt)));
  } catch (err) {
    console.error('claimSlipReceipts:', err.message);
    return [];
  }
}
