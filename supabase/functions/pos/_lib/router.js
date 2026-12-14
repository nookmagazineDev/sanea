// ตัวกลางรับคำขอทั้งหมด — พูดภาษาเดียวกับ Apps Script เดิมเป๊ะ ๆ
//   อ่าน:  GET  ?action=getLive
//   เขียน: POST body JSON { action: 'insertOrder', ... }
// หน้าบ้านจึงเปลี่ยนแค่ URL ปลายทาง ไม่ต้องแก้ตรรกะการเรียก
import { handleGet, getStockLevels, getIngredientsList, getBomRows, generateSalesReport } from './read.js';
import * as write from './write.js';
import * as admin from './admin.js';
import { saveRoles } from './roles.js';
import { setKioskClosed, kioskClosedReason } from './kioskClosed.js';
import { deductStock, recordStockIn, saveBOM, upsertIngredient, deleteIngredient } from './stock.js';
import { getMenuStock, saveMenuStockSettings, adjustMenuStock, importMenuSheet } from './menuStock.js';
import { getTimedSessions, startTimedSession, pauseTimedSession, resumeTimedSession, adjustTimedStart, stopTimedSession, stopTableTimers, cancelTimedSession, timedStatus } from './timed.js';
import { query, explainConnectError } from './db.js';
import { nextIds } from './ids.js';
import { login, authorize, clearEnforceCache } from './auth.js';
import { kioskPaymentRequest, kioskPaymentCancel, getKioskPayment, getPendingKioskPayments, respondKioskPayment, completeTakeawayOrder } from './kioskPayment.js';
import { memberOnlyProblem } from './memberOnly.js';
import { kioskVerifySlip, getSlipImage, getSlipChecks, getSlipStatus, getEasySlipConfig, saveEasySlipConfig, testEasySlip, claimSlipKitchen, releaseSlipKitchen } from './slipVerify.js';
import { priceKioskOrder } from './kioskPricing.js';
import { memberQuota, memberMenuToday, saveMemberMenuSettings, getMemberMenuSettings } from './memberMenu.js';
import { getCrmKeys, saveCrmKey, testCrmKey, deleteCrmKey } from './crm.js';
import { syncMenuToCrm, lookupMember, crmStatus, flushCrmQueue, memberWallet, reserveCoupon, releaseCoupon, redeemReward, cancelRedeem, sendMemberCode, checkMemberCode, joinLink, checkVoucher, releaseVoucher, verifyKioskMember } from './crm.js';
import { branchForWrite, resolveBranchAlias, saveBranchAliases } from './branch.js';
import { enqueuePrint, getPrintQueue, cancelPrintJob, getPrintAgentKey, claimPrintJobs, reportPrintJob, noteKitchenPoll, kitchenAutoPrintStatus, reportKitchenPrintFail, getKitchenPrintFails, dismissKitchenPrintFail } from './printQueue.js';
import { getVoidableBills, voidBill } from './billVoid.js';
import { editBill } from './billEdit.js';
import { logClientActivity, getActivityLog } from './activity.js';
import { queueIssue, queueList, queueAction, queueBoard, queueStatus } from './queue.js';
import { queueVoice } from './tts.js';
import * as backoffice from './backoffice.js';
import { env } from './env.js';
import { Buffer } from 'node:buffer';
import { getDrinkDeposits, getDepositSettings, saveDepositSettings, createDrinkDeposit, takeDrinkDeposit, removeDrinkDeposit, reprintDrinkDeposit } from './drinkDeposit.js';
import { issueTaxInvoice, cancelTaxInvoice, reissueTaxInvoice, listTaxInvoices, listTaxCustomers, saveTaxCustomer, deleteTaxCustomer } from './taxInvoice.js';

export const BUILD = '2026-12-14-sanea-hide-internal-prices';

// ตารางคำสั่งเขียน — ชื่อ action ตรงกับของเดิมทุกตัว
// แก้เมนู/หมวดแล้วส่งเมนูล่าสุดไปให้ระบบสมาชิก
const MENU_ACTIONS = new Set(['upsertMenu', 'deleteMenu', 'saveMenu', 'upsertCategory', 'deleteCategory', 'saveCategories', 'importMenuSheet']);

const POST_ACTIONS = {
  // ยิงตรงจากภายนอก (หน้าลูกค้าตอนนี้ใช้ kioskPaymentRequest) — เมนูเฉพาะสมาชิกต้องล็อกอินสมาชิกเหมือนกัน
  // ราคาคิดใหม่จากเมนูของสาขาเหมือน kioskPaymentRequest — ทางนี้ออกบิลทันทีไม่มีพนักงานตรวจ ราคาไม่ตรงจึงปฏิเสธเลย
  kioskPaidOrder:          async (data) => {
    const branchId = await branchForWrite(data);
    const closed = await kioskClosedReason(branchId, { tableNumber: data.tableNumber });
    if (closed) return { success: false, kioskClosed: true, error: closed };
    const priced = await priceKioskOrder(data.items, branchId, { tableNumber: data.tableNumber, couponIds: data.couponIds, couponDiscount: data.couponDiscount, memberId: data.memberId, claimedTotal: data.total });
    if (!priced.success) return priced;
    if (priced.check.problems.length) return { success: false, priceMismatch: true, error: 'ราคาไม่ตรงกับเมนู: ' + priced.check.problems.join(' · ') };
    const order = { ...data, items: priced.items, total: priced.total, couponDiscount: priced.couponDiscount };
    return (await memberOnlyProblem(order.items, order, branchId)) || write.handleKioskPaidOrder(order);
  },
  // GolfPlanet: ลูกค้าสั่งเข้าโต๊ะ จ่ายทีหลัง (ไม่มีหน้าชำระเงิน/แนบสลิป) — ราคาคิดใหม่จากเมนูของสาขาเสมอ
  kioskTableOrder:         async (data) => {
    const branchId = await branchForWrite(data);
    const takeaway = !!data.takeawayQr;
    const closed = await kioskClosedReason(branchId, { takeaway, tableNumber: data.tableNumber });
    if (closed) return { success: false, kioskClosed: true, error: closed };
    const priced = await priceKioskOrder(data.items, branchId, { takeaway, tableNumber: takeaway ? '' : data.tableNumber, claimedTotal: data.total });
    if (!priced.success) return priced;
    if (priced.check.problems.length) return { success: false, priceMismatch: true, error: 'ราคาไม่ตรงกับเมนูล่าสุด กรุณารีเฟรชหน้าแล้วสั่งใหม่' };
    return write.kioskTableOrder({ ...data, branchId, items: priced.items });
  },
  kioskPaymentRequest,
  kioskPaymentCancel,
  respondKioskPayment,
  // QR กลับบ้าน: ลูกค้ามารับ → พนักงานกดชำระเรียบร้อย (บันทึกยอด + ปิดช่องเลขบิล)
  completeTakeawayOrder,
  // ตรวจสลิปอัตโนมัติ (EasySlip · slipVerify.js): ลูกค้าแนบสลิป · หน้าขายจองพิมพ์ใบครัว · หลังบ้านตั้งค่าคีย์
  kioskVerifySlip,
  claimSlipKitchen,
  releaseSlipKitchen,
  getEasySlipConfig:       async () => getEasySlipConfig(),
  saveEasySlipConfig,
  testEasySlip:            async () => testEasySlip(),
  issueTaxInvoice,
  cancelTaxInvoice,
  reissueTaxInvoice,
  saveTaxCustomer,
  deleteTaxCustomer,
  // คิวงานพิมพ์: มือถือ/แท็บเล็ตฝากงาน → Print Server ในร้านดึงไปพิมพ์ (printQueue.js)
  enqueuePrint,
  cancelPrintJob,
  getPrintAgentKey,
  claimPrintJobs,
  reportPrintJob,
  reportKitchenPrintFail,
  dismissKitchenPrintFail,
  addTableOrder:           write.addTableOrder,
  clearAllTableOrders:     write.clearAllTableOrders,
  clearTableOrders:        write.clearTableOrders,
  deleteTableOrderItem:    write.deleteTableOrderItem,
  moveTable:               write.moveTable,
  moveTableItems:          write.moveTableItems,
  insertOrder:             write.insertOrder,
  // จองเลขบิลตอนพิมพ์ใบแจ้งยอด — ใบเสร็จตอนจ่ายใช้เลขเดียวกัน
  reservePreBillNumber:    write.reservePreBillNumber,
  updateStatus:            write.updateStatus,
  cancelOrder:             write.cancelOrder,
  // ยกเลิกบิลที่ชำระแล้ว (เฉพาะวันนี้ + หมายเหตุ) · ผู้จัดการ/แอดมิน · หักแต้มคืนใน CRM (billVoid.js)
  voidBill,
  editBill,
  // ระบบคิวหน้าร้าน (queue.js) · queueBoard/queueStatus = จอเรียกคิว/ลูกค้าดูคิว (ไม่ต้องล็อกอิน)
  queueIssue,
  queueList,
  queueAction,
  queueBoard,
  queueStatus,
  // เสียงเรียกคิวจาก Google Text-to-Speech (tts.js) · ไม่ตั้งกุญแจ = หน้าเว็บใช้เสียงของเครื่อง
  queueVoice,
  // บันทึกการทำงาน: เหตุการณ์ที่เกิดที่หน้าเว็บ (พิมพ์ใบครัว/ใบแจ้งยอด) · หน้าลูกค้าสั่งเองส่งได้โดยไม่ล็อกอิน
  logActivity: logClientActivity,
  saveOutstandingBills:    write.saveOutstandingBills,
  createPaymentApproval:   write.createPaymentApproval,
  respondPaymentApproval:  write.respondPaymentApproval,
  openShift:               write.openShift,
  closeShift:              write.closeShift,
  savePaymentRecord:       write.savePaymentRecord,
  saveLiquorRecord:        write.saveLiquorRecord,
  // ฝากเครื่องดื่ม (drinkDeposit.js)
  createDrinkDeposit:      createDrinkDeposit,
  takeDrinkDeposit:        takeDrinkDeposit,
  removeDrinkDeposit:      removeDrinkDeposit,
  reprintDrinkDeposit:     reprintDrinkDeposit,
  saveDepositSettings:     saveDepositSettings,
  saveWasteRecord:         write.saveWasteRecord,
  saveStockCount:          write.saveStockCount,

  upsertMenu:              admin.upsertMenu,
  deleteMenu:              admin.deleteMenu,
  saveMenu:                admin.saveMenu,
  upsertCategory:          admin.upsertCategory,
  deleteCategory:          admin.deleteCategory,
  saveCategories:          admin.saveCategories,
  upsertPromotion:         admin.upsertPromotion,
  deletePromotion:         admin.deletePromotion,
  savePromotions:          admin.savePromotions,
  login,
  saveUsers:               admin.saveUsers,
  saveRoles,
  saveBranches:            admin.saveBranches,
  saveBranchAliases,
  // หลังบ้าน > สาขา > เชื่อมระบบสมาชิก (กุญแจ POS ของ CRM ไม่ส่งกลับหน้าเว็บ)
  getCrmKeys,
  saveCrmKey,
  testCrmKey,
  deleteCrmKey,
  saveBranchTables:        admin.saveBranchTables,
  saveMenuBranch:          admin.saveMenuBranch,
  setMenuSoldOut:          admin.setMenuSoldOut,
  // หน้าขาย › เพิ่มเติม › ปิดรับออเดอร์ QR (kioskClosed.js)
  setKioskClosed,
  saveMenuOrder:           admin.saveMenuOrder,
  savePrinters:            admin.savePrinters,
  saveDiscounts:           admin.saveDiscounts,
  saveSettings:            admin.saveSettings,
  saveReceiptSettings:     admin.saveReceiptSettings,
  resetAllSheetData:       admin.resetAllSheetData,
  clearSalesData:          admin.clearSalesData,
  uploadImage:             admin.uploadImage,
  uploadMenuImageHost:     admin.uploadMenuImageHost,
  uploadSlip:              admin.uploadSlip,

  // หลังบ้าน > พนักงาน / สต๊อก (backoffice.js)
  saveEmployee:            backoffice.saveEmployee,
  saveSchedule:            backoffice.saveSchedule,
  saveShiftPresets:        backoffice.saveShiftPresets,
  saveStockCountSheet:     backoffice.saveStockCountSheet,
  receiveRequisition:      backoffice.receiveRequisition,
  cancelRequisition:       backoffice.cancelRequisition,
  saveIngredientWaste:     backoffice.saveIngredientWaste,
  saveMonthClose:          backoffice.saveMonthClose,

  deductStock,
  // สต็อกของเมนู (เมนู = วัตถุดิบในตัว · api/_lib/menuStock.js)
  saveMenuStockSettings,
  adjustMenuStock,
  importMenuSheet,
  // เมนูคิดค่าบริการตามเวลา (timed.js) · timedStatus = ลูกค้าสแกน QR บนบิลเปิดเวลา (ไม่ต้องล็อกอิน)
  startTimedSession,
  pauseTimedSession,
  resumeTimedSession,
  adjustTimedStart,
  stopTimedSession,
  stopTableTimers,
  cancelTimedSession,
  timedStatus,
  stockIn:                 recordStockIn,
  saveBOM:                 saveBOM,
  upsertIngredient,
  deleteIngredient,

  // ระบบสมาชิก: พนักงานค้นสมาชิกตอนปิดบิล (เห็นชื่อเต็ม แต้ม) · ลูกค้าหน้า QR ใส่เลขสมาชิก (เห็นแค่ชื่อย่อ)
  crmMemberLookup:   async (data) => lookupMember({ query: data.query, branchId: await branchForWrite(data), staff: true, ip: data._ip }),
  crmKioskMember:    async (data) => lookupMember({ query: data.query, branchId: await branchForWrite(data), staff: false, ip: data._ip }),
  crmRetry:          async () => ({ success: true, sent: await flushCrmQueue(100) }),
  crmSyncMenu:       async () => syncMenuToCrm({ force: true }),
  // คูปอง/แลกแต้ม — หน้าขายของพนักงาน
  crmWallet:         async (data) => memberWallet(data, await branchForWrite(data), false),
  crmReserveCoupon:  async (data) => reserveCoupon(data, await branchForWrite(data), false),
  crmReleaseCoupon:  async (data) => releaseCoupon(data, await branchForWrite(data)),
  crmRedeem:         async (data) => redeemReward(data, await branchForWrite(data), false),
  crmCancelRedeem:   async (data) => cancelRedeem(data, await branchForWrite(data), false),
  // Voucher (ใช้แทนเงิน) — หน้าเลือกวิธีชำระของพนักงาน
  crmVoucherCheck:   async (data) => checkVoucher(data, await branchForWrite(data)),
  crmVoucherRelease: async (data) => releaseVoucher(data, await branchForWrite(data)),
  // คูปอง/แลกแต้ม — หน้าลูกค้าสั่งเอง (CRM_KIOSK_VERIFY=1 = ต้องยืนยันรหัสจากบัตรสมาชิกก่อน ระบบสมาชิกตรวจ verifyToken เอง)
  crmKioskJoinLink:  async (data) => joinLink(await branchForWrite(data)),
  // เมนูสมาชิก: สิทธิ์ที่เหลือวันนี้ · หน้าลูกค้าต้องล็อกอินสมาชิก (ตรวจ verifyToken กับระบบสมาชิก) · หน้าขายพนักงานล็อกอินแล้ว
  // หน้าลูกค้าสั่งเอง: ต้องใส่รหัส 6 หลักไหม + จำสมาชิกไว้กี่วัน
  memberMenuConfig:  async () => {
    const s = await getMemberMenuSettings();
    // จำนวนสิทธิ์ต่อวัน (ให้หน้าลูกค้าบอกกติกาได้ตั้งแต่ยังไม่ล็อกอิน) · ปิดการจำกัด = null
    const limit = s.limitEnabled && s.applyKiosk ? { total: s.totalLimit || null, perMenu: s.perMenu || {} } : null;
    return { success: true, requireCode: s.requireCode, rememberDays: s.rememberDays, limit };
  },
  memberMenuQuota:   async (data) => {
    if (!(await getMemberMenuSettings()).requireCode) {
      return /^MB-\d{7}$/.test(String(data.memberId || '')) ? memberQuota(String(data.memberId), 'kiosk') : { success: false, needLogin: true, error: 'ไม่พบเลขสมาชิก' };
    }
    const v = await verifyKioskMember({ memberId: data.memberId, verifyToken: data.verifyToken }, await branchForWrite(data));
    // ล็อกอินหลุดจริง (ระบบสมาชิกบอกว่า token ใช้ไม่ได้) เท่านั้นจึงให้ล็อกอินใหม่ · ระบบสมาชิกช้า/ปิดอยู่ชั่วคราว ไม่ลบล็อกอินที่จำไว้
    if (!v || !v.success) return v && v.verify ? { success: false, needLogin: true, error: 'ล็อกอินสมาชิกหมดเวลา กรุณาล็อกอินใหม่' } : { success: false, error: (v && v.error) || 'เชื่อมระบบสมาชิกไม่ได้ชั่วคราว' };
    return memberQuota(String(data.memberId), 'kiosk');
  },
  staffMemberQuota:  async (data) => (/^MB-\d{7}$/.test(String(data.memberId || '')) ? memberQuota(String(data.memberId), 'staff') : { success: false, error: 'ไม่พบเลขสมาชิก' }),
  getMemberMenuToday:     async () => memberMenuToday(),
  saveMemberMenuSettings: async (data) => saveMemberMenuSettings(data),
  crmKioskSendCode:  async (data) => sendMemberCode(data, await branchForWrite(data)),
  crmKioskCheckCode: async (data) => checkMemberCode(data, await branchForWrite(data)),
  crmKioskWallet:    async (data) => memberWallet(data, await branchForWrite(data), true),
  crmKioskReserve:   async (data) => reserveCoupon(data, await branchForWrite(data), true),
  crmKioskRelease:   async (data) => releaseCoupon(data, await branchForWrite(data)),
  crmKioskRedeem:    async (data) => redeemReward(data, await branchForWrite(data), true),
  crmKioskCancelRedeem: async (data) => cancelRedeem(data, await branchForWrite(data), true)
};

// คำสั่งอ่านที่ไม่ได้อยู่ใน read.handleGet (ของเบ็ดเตล็ด/ของที่ใช้ตรวจระบบ)
async function handleExtraGet(action, params = {}, user = null) {
  switch (action) {
    case 'getBOM':            return await getBomRows();
    // รหัสถัดไปสำหรับเมนู/หมวดหมู่ที่กำลังจะสร้าง (SN00001, SN00002, …)
    // หน้าหลังบ้านเรียกตอนกดเพิ่มรายการใหม่ เพื่อให้รหัสเดินต่อจากของเดิมเสมอ
    case 'nextId':            return { success: true, ids: await nextIds(query, Math.min(50, Math.max(1, Number(params.count) || 1))) };
    case 'getSalesReport':    return await generateSalesReport();
    case 'getKioskPayment':         return await getKioskPayment(params);
    case 'getPendingKioskPayments': return await getPendingKioskPayments(params);
    case 'getSlipImage':      return await getSlipImage(params, user);
    case 'getSlipChecks':     return await getSlipChecks(params);
    case 'getSlipStatus':     return await getSlipStatus(params);
    case 'getPrintQueue':     return await getPrintQueue(params);
    case 'getCrmStatus':      return { success: true, ...(await crmStatus()) };
    // มี Print Server ดึงใบครัว (QR) ของสาขานี้อยู่ไหม / กี่เครื่อง
    case 'getKitchenAutoPrint': return { success: true, ...kitchenAutoPrintStatus(params.branch) };
    case 'getKitchenPrintFails': return getKitchenPrintFails(params);
    case 'getVoidableBills':  return await getVoidableBills(params);
    // ดูได้เฉพาะหัวหน้า/แอดมิน (ตรวจซ้ำแม้ไม่ได้เปิดบังคับล็อกอิน)
    case 'getActivityLog':    return user && user.role === 'admin' ? await getActivityLog(params) : { success: false, auth: 'forbidden', error: 'รายงานนี้ดูได้เฉพาะหัวหน้าและแอดมิน' };
    case 'getTaxInvoices':    return { success: true, invoices: await listTaxInvoices() };
    case 'getTaxCustomers':   return { success: true, customers: await listTaxCustomers() };
    case 'getStock':          return await getStockLevels(String(params.branch || '').trim());
    // คงเหลือของเมนูที่นับสต็อก — หน้าขายขึ้นป้ายเหลือ/ใกล้หมด/หมด
    case 'getMenuStock':      return await getMenuStock(params);
    case 'getTimedSessions':  return await getTimedSessions(params);
    case 'getDrinkDeposits':  return await getDrinkDeposits(params);
    case 'getDepositSettings': return await getDepositSettings();
    case 'getIngredients':    return await getIngredientsList();
    case 'getEmployees':      return await backoffice.getEmployees(params);
    case 'getSchedule':       return await backoffice.getSchedule(params);
    case 'getStockCountSheet': return await backoffice.getStockCountSheet(params);
    case 'getRequisitions':   return await backoffice.getRequisitions(params);
    case 'getStockWaste':     return await backoffice.getStockWaste(params);
    case 'getMonthClose':     return await backoffice.getMonthClose(params);
    // resetAllSheetData / clearSalesData ไม่รับทาง GET แล้ว — ลิงก์เดียว (หรือตัวพรีวิวลิงก์ใน LINE) ไม่ควรลบข้อมูลได้ · ใช้ POST + แอดมินสำนักงานใหญ่
    // ของเดิมมี initSheets ไว้สร้างชีทที่ขาด — ตอนนี้โครงตารางสร้างด้วย db/schema.sql
    case 'initSheets':        return { success: true, message: 'ตารางอยู่ใน Supabase แล้ว (schema dbo · supabase/migrations)' };
    default: return null;
  }
}

// เช็กว่า API ที่หน้าเว็บเรียกอยู่เป็นโค้ดตัวไหน และต่อฐานข้อมูลได้จริงไหม
// เปิด <URL>?action=ping ในเบราว์เซอร์แล้วดูผลได้เลย
async function ping() {
  const out = { success: true, build: BUILD, backend: 'supabase', crm: !!env('CRM_URL') };
  try {
    const res = await query('SELECT COUNT(*) AS n FROM dbo.Menu');
    out.db = 'connected';
    out.menuRows = res.recordset[0].n;
  } catch (err) {
    out.success = false;
    out.db = 'error';
    out.error = explainConnectError(err);
  }
  return out;
}

// body อาจมาเป็น object (เมื่อ Content-Type: application/json) หรือข้อความดิบ
// (หน้าบ้านส่ง text/plain มาตั้งแต่ยุค GAS เพื่อเลี่ยง preflight — ต้องรับได้ทั้งคู่)
export function parseBody(body) {
  if (!body) return {};
  if (typeof body === 'object' && !Buffer.isBuffer(body)) return body;
  try { return JSON.parse(Buffer.isBuffer(body) ? body.toString('utf8') : String(body)); }
  catch { return null; }
}

// ip = เครื่องที่ส่งคำขอมา (ใช้นับจำนวนครั้งค้นหาสมาชิกต่อเครื่อง) — ส่งมาจาก server ไม่รับจาก body
export async function route({ method, params = {}, body, ip = '' }) {
  if (method === 'GET') {
    params = { ...params };
    const token = params.token; delete params.token;
    const action = params.action || 'getAllData';
    // QR/ลิงก์เก่าที่ใช้รหัสสาขาเดิม (เช่น ?b=admin) → สาขาจริงตามที่ตั้งในหลังบ้าน > สาขา
    if (params.branch) params.branch = await resolveBranchAlias(params.branch);
    const auth = await authorize(action, token, null, params);
    if (!auth.ok) return auth.response;
    if (action === 'ping') return await ping();
    // Print Server พิมพ์ออเดอร์ QR อัตโนมัติ มาดึงคิวใบครัว — จำไว้ว่าสาขานี้มีใครพิมพ์ให้อยู่ (agent = ชื่อเครื่อง จาก Print Server 1.16.0+)
    // receipts=1 = Print Server 1.19+ พิมพ์ใบเสร็จของบิลที่สลิปผ่านเองด้วย (หน้าขายไม่ต้องพิมพ์)
    if (action === 'getKitchenQueue') noteKitchenPoll(params.branch, params.agent, ip, params.receipts === '1' && !!params.branch);
    const fromRead = await handleGet(action, params);
    if (fromRead) return fromRead;
    const extra = await handleExtraGet(action, params, auth.user || null);
    if (extra) return extra;
    return { error: 'Unknown GET action' };
  }

  if (method === 'POST') {
    const data = parseBody(body);
    if (data === null) return { success: false, error: 'Invalid Content' };
    const action = data.action || 'insertOrder';
    if (data.branchId) data.branchId = await resolveBranchAlias(data.branchId);
    if (typeof data.branch === 'string' && data.branch) data.branch = await resolveBranchAlias(data.branch);
    const handler = POST_ACTIONS[action];
    if (!handler) return { success: false, error: 'Unknown action' };
    const token = data._token; delete data._token;
    data._ip = String(ip || '').slice(0, 64);
    const auth = await authorize(action, token, data, null);
    if (!auth.ok) return auth.response;
    if (action === 'voidBill' || action === 'editBill') data._user = auth.user || null;   // ต้องรู้ว่าใครยกเลิก
    // ผู้ใช้ที่ล็อกอิน (ถ้ามี) — ใช้ลงชื่อในบันทึกการทำงาน
    const result = await handler(data, auth.user || null);
    if (MENU_ACTIONS.has(action) && result && result.success !== false) syncMenuToCrm().catch(() => {});   // CRM ใช้เลือกของฟรี/เงื่อนไขสินค้าในคูปอง
    if (action === 'saveSettings') clearEnforceCache(); // เปิด/ปิดบังคับล็อกอินมีผลทันที
    return result;
  }

  return { success: false, error: 'Method not allowed' };
}
