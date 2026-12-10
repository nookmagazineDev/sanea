// ── ล็อกอินและสิทธิ์ของ API ──
//
// เดิม API เปิดให้ทุกคนเรียกได้ และหน้าล็อกอินเช็กรหัสในเบราว์เซอร์ (ส่งรหัสพนักงานทุกคนไปให้เครื่องลูกค้าด้วย)
// ตอนนี้: เช็กรหัสที่เซิร์ฟเวอร์ → ได้ token อายุ 12 ชั่วโมง → แนบไปกับทุกคำขอ
//
// ตรวจสิทธิ์จริงเมื่อเปิด "บังคับล็อกอินทุกเครื่อง" (ตั้งค่าร้าน) เท่านั้น
// ปิดอยู่ = เปิดกว้างแบบเดิม ร้านที่ยังไม่แจกรหัสพนักงานใช้ต่อได้
import crypto from 'node:crypto';
import { query } from './db.js';
import { defaultBranchId, isKnownBranch } from './branch.js';
import { permAllows } from './roles.js';
import { env } from './env.js';
import { Buffer } from 'node:buffer';

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;
const ALL_BRANCHES = '*';

// ── กุญแจเซ็น token ──
// ตั้ง API_SECRET ใน .env ได้ ไม่ตั้ง = สุ่มครั้งแรกแล้วเก็บในตาราง Settings (รีสตาร์ตแล้ว token เดิมยังใช้ได้)
let secretPromise = null;
const getSecret = () => {
  if (env('API_SECRET')) return Promise.resolve(env('API_SECRET'));
  if (!secretPromise) {
    secretPromise = (async () => {
      const res = await query(`SELECT [value] FROM dbo.Settings WHERE [key] = 'api_secret'`);
      if (res.recordset.length && res.recordset[0].value) return String(res.recordset[0].value);
      const fresh = crypto.randomBytes(32).toString('hex');
      await query(`INSERT INTO dbo.Settings ([key], [value]) VALUES ('api_secret', @v)`, { v: fresh });
      return fresh;
    })().catch(err => { secretPromise = null; throw err; });
  }
  return secretPromise;
};

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const hmac = (secret, text) => crypto.createHmac('sha256', secret).update(text).digest('base64url');

// กุญแจเฉพาะงาน (เช่น กุญแจของ Print Server แต่ละสาขา) — คำนวณจากกุญแจหลัก ไม่ต้องเก็บแยก
// เปลี่ยน API_SECRET เมื่อไหร่ กุญแจเหล่านี้เปลี่ยนตามทั้งหมด (ต้องเปิดรับงานพิมพ์จากมือถือใหม่)
export async function deriveKey(purpose) {
  return hmac(await getSecret(), `purpose:${purpose}`);
}

export async function signToken(payload) {
  const body = b64url(JSON.stringify({ ...payload, exp: Date.now() + TOKEN_TTL_MS }));
  return `${body}.${hmac(await getSecret(), body)}`;
}

export async function verifyToken(token) {
  const text = String(token || '');
  const dot = text.indexOf('.');
  if (dot <= 0) return null;
  const body = text.slice(0, dot);
  const sig = text.slice(dot + 1);
  let secret;
  try { secret = await getSecret(); } catch { return null; }
  const expected = hmac(secret, body);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload || typeof payload.exp !== 'number' || payload.exp < Date.now()) return null;
    return payload;
  } catch { return null; }
}

// ── เปิดบังคับล็อกอินอยู่ไหม (อ่านจากตั้งค่าร้าน cache 30 วิ) ──
let enforceCache = { value: false, at: 0 };
export async function loginEnforced() {
  if (Date.now() - enforceCache.at < 30 * 1000) return enforceCache.value;
  try {
    const res = await query(`SELECT [value] FROM dbo.Settings WHERE [key] = 'pos_settings'`);
    const settings = res.recordset.length ? JSON.parse(res.recordset[0].value || '{}') : {};
    enforceCache = { value: !!(settings && settings.requireLogin === true), at: Date.now() };
  } catch {
    enforceCache = { value: enforceCache.value, at: Date.now() }; // อ่านไม่ได้ → ใช้ค่าล่าสุดที่รู้
  }
  return enforceCache.value;
}
export const clearEnforceCache = () => { enforceCache = { value: enforceCache.value, at: 0 }; };

// ── กันเดารหัส: ผิด 5 ครั้งติดกัน ล็อกผู้ใช้นั้น 5 นาที ──
const failures = new Map(); // userId -> { count, until }
const LOCK_AFTER = 5;
const LOCK_MS = 5 * 60 * 1000;

const isTrue = (v) => v === true || v === 1 || v === '1' || String(v).toUpperCase() === 'TRUE';
export const roleOf = (u) => {
  if (isTrue(u.isAdmin) || String(u.username || '').toLowerCase() === 'admin') return 'admin';
  if (isTrue(u.isCashier)) return 'cashier';
  return 'staff';
};

export async function login(data) {
  const userId = String(data.userId ?? '').trim();
  const pin = String(data.pin ?? '');
  if (!userId || !pin) return { success: false, error: 'กรุณาเลือกผู้ใช้และกรอกรหัส' };

  const lock = failures.get(userId);
  if (lock && lock.until > Date.now()) {
    const mins = Math.ceil((lock.until - Date.now()) / 60000);
    return { success: false, error: `ใส่รหัสผิดหลายครั้ง — ลองใหม่ในอีก ${mins} นาที` };
  }

  const res = await query(
    `SELECT id, username, pin, canCheckout, isAdmin, isCashier, branch FROM dbo.Users WHERE CAST(id AS NVARCHAR(60)) = @id`,
    { id: userId }
  );
  const row = res.recordset[0];
  const stored = Buffer.from(row ? String(row.pin ?? '') : '');
  const entered = Buffer.from(pin);
  const ok = !!row && stored.length > 0 && stored.length === entered.length && crypto.timingSafeEqual(stored, entered);
  if (!ok) {
    const cur = failures.get(userId) || { count: 0, until: 0 };
    const count = cur.count + 1;
    failures.set(userId, count >= LOCK_AFTER ? { count: 0, until: Date.now() + LOCK_MS } : { count, until: 0 });
    return { success: false, error: 'รหัสผ่านไม่ถูกต้อง' };
  }
  failures.delete(userId);

  const user = {
    id: /^\d{1,15}$/.test(String(row.id)) ? Number(row.id) : String(row.id),
    username: row.username || '',
    branch: String(row.branch || '').trim(),
    canCheckout: row.canCheckout === null ? true : !!row.canCheckout,
    isAdmin: !!row.isAdmin,
    isCashier: !!row.isCashier
  };
  const token = await signToken({ uid: String(row.id), role: roleOf(row), branch: user.branch });
  return { success: true, token, user };
}

// ── นโยบายสิทธิ์ของแต่ละคำสั่ง ──
// ไม่ต้องล็อกอิน: หน้าลูกค้าสแกน QR สั่งเอง และ Print Server (ไม่มีคนล็อกอิน)
// kioskPaidOrder (ออกบิลทันทีไม่ผ่านพนักงาน) ไม่เปิดสาธารณะแล้ว — ลูกค้าแจ้งโอน (kioskPaymentRequest) แล้วพนักงานยืนยันเป็นคนออกบิล
// claimPrintJobs / reportPrintJob = Print Server ในร้าน (ตรวจด้วยกุญแจของสาขาแทนการล็อกอิน)
const PUBLIC = new Set(['ping', 'login', 'logActivity', 'getStatic', 'getKitchenQueue', 'kioskTableOrder', 'kioskPaymentRequest', 'kioskPaymentCancel', 'getKioskPayment', 'crmKioskMember',
  // ลูกค้าแนบสลิปโอนเงิน (ตรวจกับ EasySlip) — จำกัดครั้งต่อบิล/ต่อเครื่องใน slipVerify.js
  'kioskVerifySlip',
  'claimPrintJobs', 'reportPrintJob',
  // Print Server แจ้งใบครัวที่พิมพ์ไม่ออก — รับเฉพาะเลขบิลที่มีจริง (printQueue.js)
  'reportKitchenPrintFail',
  // จอเรียกคิวหน้าร้าน / ลูกค้าสแกน QR บนบัตรคิว — ไม่มีชื่อ/เบอร์ลูกค้าในผลลัพธ์
  'queueBoard', 'queueStatus', 'queueVoice',
  // ลูกค้าสแกน QR บนบิลเปิดเวลา ดูเวลาที่ใช้ไป (timed.js) — รหัสสุ่ม 24 หลัก ไม่มีชื่อพนักงานในผลลัพธ์
  'timedStatus',
  'memberMenuQuota', 'memberMenuConfig',
  'crmKioskJoinLink', 'crmKioskSendCode', 'crmKioskCheckCode', 'crmKioskWallet', 'crmKioskReserve', 'crmKioskRelease', 'crmKioskRedeem', 'crmKioskCancelRedeem']);

// ข้อมูลสมาชิก (ชื่อ เบอร์ แต้ม) ต้องล็อกอินพนักงานเสมอ แม้ร้านไม่ได้เปิด "บังคับล็อกอิน" — กันคนนอกไล่ค้นข้อมูลลูกค้าจากเบอร์
// kioskPaidOrder = ออกบิลทันทีไม่ผ่านพนักงาน (หน้าลูกค้ารุ่นปัจจุบันไม่ใช้แล้ว ใช้ kioskPaymentRequest) — ห้ามคนนอกยิงตรงแม้ไม่ได้เปิดบังคับล็อกอิน
const ALWAYS_LOGIN = new Set(['setMenuSoldOut', 'setKioskClosed', 'voidBill', 'editBill', 'getActivityLog', 'getVoidableBills', 'kioskPaidOrder', 'staffMemberQuota', 'getMemberMenuToday', 'crmCancelRedeem', 'crmMemberLookup', 'crmRetry', 'crmSyncMenu', 'getCrmStatus', 'crmWallet', 'crmReserveCoupon', 'crmReleaseCoupon', 'crmRedeem',
  // ข้อมูลพนักงาน (เบอร์โทร ค่าแรง) — ต้องล็อกอินเสมอ API เปิดออกอินเทอร์เน็ตผ่าน Tunnel
  'getEmployees', 'saveEmployee', 'saveSchedule',
  // รูปสลิปโอนเงินของลูกค้า (ชื่อ/เลขบัญชี) + จองพิมพ์ใบครัวของบิลที่สลิปผ่านอัตโนมัติ
  'getSlipImage', 'getSlipChecks', 'getSlipStatus', 'claimSlipKitchen', 'releaseSlipKitchen',
  // QR กลับบ้าน: บันทึกยอดขายตอนลูกค้ามารับ — คนนอกห้ามยิงปิดบิลเอง
  'completeTakeawayOrder',
  // ฝากเครื่องดื่ม: ชื่อ/เบอร์ลูกค้า + ลงชื่อพนักงานที่รับฝาก/เบิก
  'getDrinkDeposits', 'createDrinkDeposit', 'takeDrinkDeposit', 'removeDrinkDeposit', 'reprintDrinkDeposit']);

// เฉพาะแอดมินสำนักงานใหญ่ — ของที่มีผลกับทุกสาขา
const HQ_ONLY = new Set([
  'saveRoles', 'saveBranches', 'saveBranchAliases', 'getCrmKeys', 'saveCrmKey', 'testCrmKey', 'deleteCrmKey', 'getEasySlipConfig', 'saveEasySlipConfig', 'testEasySlip', 'saveUsers', 'getUsers', 'saveSettings', 'saveReceiptSettings', 'saveMemberMenuSettings', 'resetAllSheetData', 'clearSalesData',
  'upsertMenu', 'deleteMenu', 'saveMenu', 'saveMenuOrder', 'upsertCategory', 'deleteCategory', 'saveCategories',
  'upsertPromotion', 'deletePromotion', 'savePromotions', 'saveDiscounts', 'uploadImage', 'uploadMenuImageHost',
  'saveBOM', 'upsertIngredient', 'deleteIngredient',
  // สต็อกของเมนู: นำเข้าเมนูจากชีท (แทนที่เมนูเดิม) · ค่าแจ้งเตือนขั้นต่ำ/หน่วย — แก้เมนูกลางเหมือน upsertMenu
  'importMenuSheet', 'saveMenuStockSettings',
  // ตั้งค่าฝากเครื่องดื่ม (อายุการฝาก ฯลฯ) ใช้ร่วมทุกสาขา
  'saveDepositSettings'
]);

// แอดมิน (รวมผู้จัดการสาขา) — ตั้งค่าของสาขาตัวเอง
const ADMIN = new Set(['voidBill', 'getActivityLog', 'getPrintAgentKey', 'crmSyncMenu', 'cancelTaxInvoice', 'deleteTaxCustomer', 'savePrinters', 'saveMenuBranch', 'getMenuBranch', 'getBOM', 'nextId', 'getSalesReport', 'initSheets',
  // หลังบ้าน: พนักงาน/ตารางงาน/ปิดยอดสิ้นเดือน (ผู้จัดการสาขาขึ้นไป)
  'getEmployees', 'saveEmployee', 'saveSchedule', 'saveShiftPresets', 'getMonthClose', 'saveMonthClose']);

// แคชเชียร์ขึ้นไป — หน้าหลังบ้านที่แคชเชียร์เข้าได้
const BACKOFFICE = new Set(['editBill', 'getVoidableBills', 'getDiscountReport', 'getTaxInvoices', 'issueTaxInvoice', 'reissueTaxInvoice', 'getTaxCustomers', 'saveTaxCustomer', 'saveBranchTables', 'stockIn', 'getStock', 'getIngredients',
  // หลังบ้าน: ดูตารางงาน · นับสต๊อก/ขอเบิก · รับสินค้า · WASTE วัตถุดิบ
  'getSchedule', 'getStockCountSheet', 'saveStockCountSheet', 'getRequisitions', 'receiveRequisition', 'cancelRequisition', 'saveIngredientWaste', 'getStockWaste',
  // ตั้ง / ปรับสต็อกของเมนู (นับใหม่ · รับเข้า · ตัดเสีย)
  'adjustMenuStock',
  'getSlipChecks']);

// ของอันตราย — ต้องเป็นแอดมินสำนักงานใหญ่เสมอ แม้ร้านยังไม่ได้เปิด "บังคับล็อกอินทุกเครื่อง"
// (API เปิดออกอินเทอร์เน็ตผ่าน Tunnel: เดิมเรียก ?action=clearSalesData ลอย ๆ ก็ลบยอดขายทั้งร้าน / ?action=getUsers ก็ได้รหัสพนักงานทุกคน)
const ALWAYS_HQ = new Set(['clearSalesData', 'resetAllSheetData', 'getUsers', 'saveUsers', 'saveRoles',
  // กุญแจ POS ของระบบสมาชิก — ใครได้ไปส่งบิลให้แต้มในนามสาขาได้
  'getCrmKeys', 'saveCrmKey', 'testCrmKey', 'deleteCrmKey',
  // คีย์ EasySlip — ใครได้ไปใช้โควตาตรวจสลิปของร้านได้
  'getEasySlipConfig', 'saveEasySlipConfig', 'testEasySlip']);
// ติดตั้งใหม่ที่ยังไม่มีพนักงานคนไหนตั้งรหัส (หน้าล็อกอินมีปุ่มเข้าตั้งค่าครั้งแรก ไม่มี token) — ต้องเปิดหน้าพนักงานแล้วสร้างคนแรกได้
const SETUP_OK = new Set(['getUsers', 'saveUsers']);
async function noPinYet() {
  try {
    const res = await query(`SELECT TOP (1) 1 AS x FROM dbo.Users WHERE ISNULL(CAST(pin AS NVARCHAR(100)), '') <> ''`);
    return res.recordset.length === 0;
  } catch { return false; }
}

// อ่านข้อมูลรายสาขาของหลังบ้าน — พนักงานสาขาเห็นเฉพาะสาขาตัวเองเสมอ (แม้ไม่ได้ส่ง ?branch= มา)
const BRANCH_READS = new Set(['getKitchenPrintFails', 'getSlipChecks', 'getSlipStatus', 'getSlipImage', 'getEmployees', 'getSchedule', 'getStockCountSheet', 'getRequisitions', 'getStockWaste', 'getMonthClose', 'getMenuStock', 'getTimedSessions', 'getDrinkDeposits']);

const RANK = { staff: 1, cashier: 2, admin: 3 };
const need = (action) => {
  if (HQ_ONLY.has(action)) return 'hq';
  if (ADMIN.has(action)) return 'admin';
  if (BACKOFFICE.has(action)) return 'cashier';
  return 'staff';
};

const deny = (auth, error) => ({ ok: false, response: { success: false, auth, error } });

// ตรวจสิทธิ์ก่อนทำคำสั่ง
//   token ถูกต้อง + พนักงานผูกสาขาเดียว → บังคับใช้สาขาใน token (กันส่ง branchId ของสาขาอื่นมาเอง)
//   แอดมินสำนักงานใหญ่ = สาขา "ทุกสาขา" หรือสาขาหลัก → ทำได้ทุกสาขา
export async function authorize(action, token, data, params) {
  const user = token ? await verifyToken(token) : null;
  let hq = false;
  if (user) {
    const main = await defaultBranchId();
    hq = user.role === 'admin' && (user.branch === ALL_BRANCHES || (!!main && user.branch === main));
    // สาขาใน token ที่ไม่มีในหน้าตั้งค่าสาขา (พิมพ์ผิด/สาขาถูกลบ) → ไม่บังคับ ให้ลงสาขาหลักแบบเดิม
    if (!hq && user.branch && user.branch !== ALL_BRANCHES && await isKnownBranch(user.branch)) {
      if (data && typeof data === 'object') data.branchId = user.branch;
      if (params && typeof params === 'object' && ('branch' in params || action === 'getLive' || action === 'getMenuBranch' || action === 'getStock' || BRANCH_READS.has(action))) params.branch = user.branch;
    }
  }

  if (ALWAYS_HQ.has(action) && !hq && !(SETUP_OK.has(action) && await noPinYet())) {
    return user ? deny('forbidden', 'คำสั่งนี้ใช้ได้เฉพาะแอดมินสำนักงานใหญ่') : deny('required', 'ต้องล็อกอินแอดมินสำนักงานใหญ่ก่อน');
  }
  if (ALWAYS_LOGIN.has(action) && !user) return deny('required', 'ต้องล็อกอินพนักงานก่อน (หรือหมดเวลาใช้งาน กรุณาล็อกอินใหม่)');
  // ตำแหน่งและสิทธิ์ (หลังบ้าน › ตำแหน่งและสิทธิ์) — ล็อกอินอยู่แต่ตำแหน่งไม่ได้ติ๊กเมนูนี้ → ไม่ให้ใช้
  const allowed = await permAllows(action, user);
  if (allowed === false) return deny('forbidden', 'ตำแหน่งของคุณไม่มีสิทธิ์ใช้เมนูนี้ (แอดมินแก้ได้ที่ หลังบ้าน › ตำแหน่งและสิทธิ์)');
  if (PUBLIC.has(action) || !(await loginEnforced())) return { ok: true, user };
  if (!user) return deny('required', 'ต้องล็อกอินก่อน (หรือหมดเวลาใช้งาน กรุณาล็อกอินใหม่)');

  const level = need(action);
  if (level === 'hq') {
    return hq ? { ok: true, user } : deny('forbidden', 'คำสั่งนี้ใช้ได้เฉพาะแอดมินสำนักงานใหญ่');
  }
  if (allowed === true) return { ok: true, user }; // ตำแหน่งติ๊กเมนูนี้ไว้ → ใช้ได้แม้เดิมต้องเป็นแคชเชียร์/แอดมิน
  if ((RANK[user.role] || 0) < RANK[level]) return deny('forbidden', 'ไม่มีสิทธิ์ใช้คำสั่งนี้');
  return { ok: true, user };
}
