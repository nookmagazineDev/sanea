// ── ตำแหน่งและสิทธิ์ (หลังบ้าน › ตั้งค่า › ตำแหน่งและสิทธิ์) ──
// ใช้ร่วมกันทั้งหน้าเว็บและเซิร์ฟเวอร์ (api/_lib/roles.js import ไฟล์นี้) — ห้าม import อะไรเพิ่มในไฟล์นี้
// เก็บใน Settings 'pos_roles' = { roles: [{ id, name, perms: [key] }], assign: { [userId]: roleId } }
// ผู้ใช้ที่ยังไม่ได้กำหนดตำแหน่ง → ใช้ตามสิทธิ์เดิม: ติ๊กแอดมิน = แอดมิน · ติ๊กแคชเชียร์ = แคชเชียร์ · นอกนั้น = พนักงาน

export const PERM_GROUPS = [
  { th: 'หน้าขาย (หน้าพนักงาน)', items: [
    { key: 'pos.cash', th: 'รับเงินสด' },
    { key: 'pos.move', th: 'ย้าย / รวมโต๊ะ' },
    { key: 'pos.summary', th: 'สรุปยอดขายวันนี้ / ระหว่างวัน' },
    { key: 'pos.closeDay', th: 'พิมพ์ใบปิดยอดวันนี้' },
    { key: 'pos.taxInvoice', th: 'ใบกำกับภาษี' },
    { key: 'pos.editBill', th: 'แก้ไขบิล (วันนี้)' },
    { key: 'pos.voidBill', th: 'ยกเลิกบิล (วันนี้)' },
    { key: 'pos.soldOut', th: 'สินค้าหมด' },
    { key: 'pos.qrClose', th: 'ปิด / เปิดรับออเดอร์ QR ลูกค้าสั่งเอง' },
    { key: 'pos.records', th: 'บันทึกการนับสต็อก' },
    { key: 'pos.deposit', th: 'ฝาก / เบิกเครื่องดื่ม' },
    { key: 'pos.depositExpired', th: 'เบิกขวดที่หมดอายุแล้ว / ลบรายการฝาก' },
    { key: 'pos.kiosk', th: 'เปิดหน้าลูกค้าสั่งเอง' }
  ] },
  { th: 'หลังบ้าน › ภาพรวม', items: [
    { key: 'bo.dashboard', th: 'แดชบอร์ด', path: '/admin' },
    { key: 'bo.reports', th: 'รายงาน', path: '/admin/reports' },
    { key: 'bo.activity', th: 'บันทึกการทำงาน', path: '/admin/activity' }
  ] },
  { th: 'หลังบ้าน › เมนูและการขาย', items: [
    { key: 'bo.menu', th: 'จัดการเมนู', path: '/admin/menu' },
    { key: 'bo.categories', th: 'หมวดหมู่', path: '/admin/categories' },
    { key: 'bo.promotions', th: 'ส่วนลด', path: '/admin/promotions' }
  ] },
  { th: 'หลังบ้าน › หน้าร้าน', items: [
    { key: 'bo.tables', th: 'โต๊ะและราคา', path: '/admin/tables' },
    { key: 'bo.deposit', th: 'ตั้งค่าฝากเครื่องดื่ม', path: '/admin/drink-deposit', adminOnly: true },
    { key: 'bo.banner', th: 'แบนเนอร์', path: '/admin/banner', adminOnly: true }
  ] },
  { th: 'หลังบ้าน › สต๊อก', items: [
    { key: 'bo.menuStock', th: 'ตั้ง / ปรับสต็อกเครื่องดื่ม', path: '/admin/menu-stock' },
    { key: 'bo.bom', th: 'สูตรอาหาร (BOM)', path: '/admin/bom', adminOnly: true },
    { key: 'bo.stockCount', th: 'นับสต๊อกและขอเบิก', path: '/admin/stock-count' },
    { key: 'bo.monthClose', th: 'ปิดยอดสิ้นเดือน', path: '/admin/month-close' },
    { key: 'bo.waste', th: 'WASTE', path: '/admin/stock-waste' },
    { key: 'bo.receive', th: 'รับสินค้า', path: '/admin/receive' }
  ] },
  { th: 'หลังบ้าน › ตั้งค่า', items: [
    { key: 'bo.settings', th: 'ตั้งค่าร้าน', path: '/admin/settings', adminOnly: true },
    { key: 'bo.receipt', th: 'ใบเสร็จ', path: '/admin/receipt', adminOnly: true },
    { key: 'bo.printers', th: 'เครื่องพิมพ์', path: '/admin/printers' },
    { key: 'bo.branches', th: 'สาขา', path: '/admin/branches', adminOnly: true },
    { key: 'bo.users', th: 'ผู้ใช้ระบบ POS', path: '/admin/users', adminOnly: true },
    { key: 'bo.roles', th: 'ตำแหน่งและสิทธิ์', path: '/admin/roles', adminOnly: true }
  ] }
];

export const ALL_PERMS = PERM_GROUPS.flatMap(g => g.items.map(i => i.key));
// adminOnly = หน้าที่บันทึกได้เฉพาะแอดมินสำนักงานใหญ่ (เซิร์ฟเวอร์ล็อกไว้) — ตำแหน่งอื่นติ๊กไม่ได้
export const ADMIN_ONLY_PERMS = new Set(PERM_GROUPS.flatMap(g => g.items.filter(i => i.adminOnly).map(i => i.key)));
const KNOWN = new Set(ALL_PERMS.filter(k => !ADMIN_ONLY_PERMS.has(k)));

// หน้าหลังบ้านตาม path (ยาวสุดก่อน — /admin/employees/new ต้องไม่ไปตรงกับ /admin/employees)
const BO_PATHS = PERM_GROUPS.flatMap(g => g.items).filter(i => i.path).sort((a, b) => b.path.length - a.path.length);
export const permForPath = (pathname) => {
  const p = String(pathname || '').replace(/\/+$/, '') || '/';
  const hit = BO_PATHS.find(i => (i.path === '/admin' ? p === '/admin' : p === i.path || p.startsWith(`${i.path}/`)));
  return hit ? hit.key : null;
};

// ค่าตั้งต้น = สิทธิ์ที่ใช้อยู่ก่อนมีหน้านี้ (ร้านไม่มีอะไรเปลี่ยนจนกว่าจะแก้เอง)
const STAFF = ['pos.move', 'pos.summary', 'pos.soldOut', 'pos.records', 'pos.kiosk'];
const CASHIER = [...STAFF, 'pos.cash', 'pos.deposit', 'pos.qrClose', 'pos.closeDay', 'pos.taxInvoice', 'pos.editBill',
  'bo.dashboard', 'bo.menu', 'bo.categories', 'bo.promotions', 'bo.tables',
  'bo.menuStock', 'bo.stockCount', 'bo.waste', 'bo.receive'];
const MANAGER = [...CASHIER.filter(k => k !== 'bo.menu' && k !== 'bo.categories'), 'pos.voidBill', 'pos.depositExpired',
  'bo.reports', 'bo.activity', 'bo.monthClose', 'bo.printers'];

export const ADMIN_ROLE = 'admin';
export const DEFAULT_ROLES = [
  { id: 'admin', name: 'แอดมิน', perms: ALL_PERMS, builtin: true },
  { id: 'manager', name: 'ผู้จัดการสาขา', perms: MANAGER, builtin: true },
  { id: 'cashier', name: 'แคชเชียร์', perms: CASHIER, builtin: true },
  { id: 'staff', name: 'พนักงาน', perms: STAFF, builtin: true }
];
const BUILTIN_IDS = new Set(DEFAULT_ROLES.map(r => r.id));
export const isBuiltinRole = (id) => BUILTIN_IDS.has(String(id || ''));

const isTrue = (v) => v === true || v === 1 || v === '1' || String(v).toUpperCase() === 'TRUE';

// ทำความสะอาดค่าที่อ่าน/รับมา — ตำแหน่งตั้งต้นต้องมีครบเสมอ · แอดมินได้ทุกสิทธิ์เสมอ
export function normalizeRoles(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const list = Array.isArray(src.roles) ? src.roles : [];
  const seen = new Set();
  const roles = [];
  for (const r of list) {
    const id = String(r && r.id != null ? r.id : '').trim().slice(0, 40);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = String(r.name || '').trim().slice(0, 40) || id;
    const perms = id === ADMIN_ROLE ? ALL_PERMS : [...new Set((Array.isArray(r.perms) ? r.perms : []).map(String).filter(k => KNOWN.has(k)))];
    roles.push({ id, name, perms, builtin: BUILTIN_IDS.has(id) });
  }
  for (const d of DEFAULT_ROLES) {
    if (!seen.has(d.id)) roles.splice(DEFAULT_ROLES.indexOf(d), 0, { ...d, perms: [...d.perms] });
  }
  const ids = new Set(roles.map(r => r.id));
  const assign = {};
  Object.entries(src.assign && typeof src.assign === 'object' ? src.assign : {}).forEach(([uid, rid]) => {
    if (uid && ids.has(String(rid))) assign[String(uid)] = String(rid);
  });
  return { roles, assign };
}

// ตำแหน่งของผู้ใช้ — กำหนดไว้ในหน้าผู้ใช้ระบบ POS หรือเดาจากสิทธิ์เดิม (ติ๊กแอดมิน/แคชเชียร์)
export function roleIdOf(user, cfg) {
  if (!user) return 'staff';
  if (isTrue(user.isAdmin) || String(user.username || '').toLowerCase() === 'admin') return ADMIN_ROLE;
  const id = String(user.id ?? user.uid ?? '');
  const assigned = cfg && cfg.assign && cfg.assign[id];
  if (assigned && assigned !== ADMIN_ROLE && cfg.roles.some(r => r.id === assigned)) return assigned;
  return isTrue(user.isCashier) ? 'cashier' : 'staff';
}

export function permsOf(user, cfg) {
  const c = cfg && Array.isArray(cfg.roles) ? cfg : normalizeRoles(cfg);
  const rid = roleIdOf(user, c);
  if (rid === ADMIN_ROLE) return new Set(ALL_PERMS);
  const role = c.roles.find(r => r.id === rid);
  return new Set(role ? role.perms : []);
}

export const hasBackoffice = (perms) => [...perms].some(k => k.startsWith('bo.'));
