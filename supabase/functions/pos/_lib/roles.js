// ── ตำแหน่งและสิทธิ์ ── เก็บใน Settings 'pos_roles' (ไม่ต้องแก้โครงสร้างฐานข้อมูล)
// นิยามสิทธิ์อยู่ที่ src/utils/permissions.js ใช้ร่วมกับหน้าเว็บ
import { query } from './db.js';
import { normalizeRoles, permsOf, ADMIN_ROLE } from './shared/permissions.js';

const KEY = 'pos_roles';
let cache = { value: null, at: 0 };

export async function getRolesConfig() {
  if (cache.value && Date.now() - cache.at < 10 * 1000) return cache.value;
  let raw = null;
  try {
    const res = await query(`SELECT [value] FROM dbo.Settings WHERE [key] = @k`, { k: KEY });
    if (res.recordset.length) raw = JSON.parse(res.recordset[0].value || 'null');
  } catch { raw = cache.value; }
  const value = normalizeRoles(raw);
  cache = { value, at: Date.now() };
  return value;
}

async function writeRolesConfig(cfg) {
  const value = JSON.stringify({ roles: cfg.roles.map(({ id, name, perms }) => ({ id, name, perms })), assign: cfg.assign });
  const res = await query(`UPDATE dbo.Settings SET [value] = @value WHERE [key] = @k`, { value, k: KEY });
  if (res.rowsAffected[0] === 0) await query(`INSERT INTO dbo.Settings ([key], [value]) VALUES (@k, @value)`, { value, k: KEY });
  cache = { value: null, at: 0 };
}

// หลังบ้าน › ตำแหน่งและสิทธิ์ › บันทึก (แอดมินสำนักงานใหญ่) — การกำหนดตำแหน่งให้แต่ละคนเก็บต่อจากของเดิม
export async function saveRoles(data) {
  const cur = await getRolesConfig();
  const next = normalizeRoles({ roles: data && data.roles, assign: cur.assign });
  await writeRolesConfig(next);
  return { success: true, roles: next.roles };
}

// หน้าผู้ใช้ระบบ POS บันทึก → อัปเดตว่าใครอยู่ตำแหน่งไหน (เฉพาะผู้ใช้ที่ส่งมา)
export async function saveRoleAssignments(users) {
  const cur = await getRolesConfig();
  const assign = {};
  (Array.isArray(users) ? users : []).forEach(u => {
    const id = String(u && u.id != null ? u.id : '').trim();
    const rid = String(u && u.roleId ? u.roleId : '').trim();
    if (id && rid && rid !== ADMIN_ROLE && cur.roles.some(r => r.id === rid)) assign[id] = rid;
  });
  await writeRolesConfig({ roles: cur.roles, assign });
}

// คำสั่งที่ตำแหน่งกำหนดได้ → ต้องมีสิทธิ์ข้อใดข้อหนึ่ง (แทนการเช็กแค่ แอดมิน/แคชเชียร์/พนักงาน)
// คำสั่งที่ไม่อยู่ในนี้ใช้กติกาเดิม · คำสั่งเฉพาะสำนักงานใหญ่ยังต้องเป็นแอดมินสำนักงานใหญ่เสมอ
export const ACTION_PERMS = {
  getActivityLog: ['bo.activity'],
  getSalesReport: ['bo.reports'],
  getDiscountReport: ['bo.reports', 'pos.summary', 'pos.closeDay'],
  getTaxInvoices: ['pos.taxInvoice', 'bo.reports'],
  issueTaxInvoice: ['pos.taxInvoice'], reissueTaxInvoice: ['pos.taxInvoice'], cancelTaxInvoice: ['pos.taxInvoice'],
  getTaxCustomers: ['pos.taxInvoice'], saveTaxCustomer: ['pos.taxInvoice'], deleteTaxCustomer: ['pos.taxInvoice'],
  getVoidableBills: ['pos.editBill', 'pos.voidBill'], editBill: ['pos.editBill', 'pos.voidBill'], voidBill: ['pos.voidBill'],
  getSlipStatus: ['pos.slipStatus'], getSlipImage: ['pos.slipStatus'],
  setMenuSoldOut: ['pos.soldOut'],
  setKioskClosed: ['pos.qrClose'],
  getMenuBranch: ['bo.branchMenu'], saveMenuBranch: ['bo.branchMenu'],
  saveBranchTables: ['bo.tables'],
  getEmployees: ['bo.employees', 'bo.addEmployee', 'bo.schedule', 'bo.attendance'], saveEmployee: ['bo.addEmployee'],
  getSchedule: ['bo.schedule', 'bo.attendance'], saveSchedule: ['bo.schedule'], saveShiftPresets: ['bo.schedule'],
  getStockCountSheet: ['bo.stockCount'], saveStockCountSheet: ['bo.stockCount'],
  getRequisitions: ['bo.stockCount', 'bo.receive'], receiveRequisition: ['bo.stockCount', 'bo.receive'], cancelRequisition: ['bo.stockCount', 'bo.receive'],
  getMonthClose: ['bo.monthClose'], saveMonthClose: ['bo.monthClose'],
  saveIngredientWaste: ['bo.waste'], getStockWaste: ['bo.waste'],
  adjustMenuStock: ['bo.menuStock'],
  getBOM: ['bo.bom'],
  savePrinters: ['bo.printers'], getPrintAgentKey: ['bo.printers'],
  // ฝากเครื่องดื่ม — เบิกขวดที่หมดอายุแล้วตรวจสิทธิ์ pos.depositExpired เพิ่มใน drinkDeposit.js
  getDrinkDeposits: ['pos.deposit'], createDrinkDeposit: ['pos.deposit'], takeDrinkDeposit: ['pos.deposit'], reprintDrinkDeposit: ['pos.deposit'],
  removeDrinkDeposit: ['pos.depositExpired'],
  saveDepositSettings: ['bo.deposit']
};

// null = คำสั่งนี้ไม่ได้ผูกกับสิทธิ์ (ใช้กติกาเดิม) · true/false = มี/ไม่มีสิทธิ์
// tokenUser = { uid, role, branch } จาก token
export async function permAllows(action, tokenUser) {
  const need = ACTION_PERMS[action];
  if (!need || !tokenUser) return null;
  if (tokenUser.role === 'admin') return true;
  const cfg = await getRolesConfig();
  const perms = permsOf({ id: tokenUser.uid, isAdmin: false, isCashier: tokenUser.role === 'cashier' }, cfg);
  return need.some(k => perms.has(k));
}

// ผู้ใช้ (จาก token) มีสิทธิ์ key นี้ไหม — ใช้ตรวจเงื่อนไขเพิ่มภายในคำสั่ง (เช่น เบิกขวดที่หมดอายุแล้ว)
export async function userHasPerm(tokenUser, key) {
  if (!tokenUser) return false;
  if (tokenUser.role === 'admin') return true;
  const cfg = await getRolesConfig();
  return permsOf({ id: tokenUser.uid, isAdmin: false, isCashier: tokenUser.role === 'cashier' }, cfg).has(key);
}
