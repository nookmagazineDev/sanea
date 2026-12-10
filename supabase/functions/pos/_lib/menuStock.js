// ── สต็อกของเมนู: เมนูหนึ่งรายการ = วัตถุดิบหนึ่งตัว (dbo.Ingredients.id = dbo.Menu.id) ──
//
// ร้านขายของสำเร็จ (น้ำ ขนม เบียร์ ถุงมือ) ไม่ต้องตั้งสูตร BOM — ขาย 1 = ตัดสต็อก 1
// ใช้ตารางสต็อกเดิมทั้งหมด: คงเหลือของสาขา = StockIn − StockOut ของสาขานั้น
// หน้านับสต๊อก / รับสินค้า / WASTE / ปิดยอดสิ้นเดือน จึงเห็นเมนูพวกนี้เป็นวัตถุดิบตัวหนึ่งไปด้วย
//
// "เริ่มนับสต็อกแล้ว" = มีแถว StockIn ของสาขานั้นอย่างน้อยหนึ่งแถว (ตั้งสต็อกครั้งแรกจะเขียนแถวนี้ให้เสมอ แม้ยอดเป็น 0)
// ยังไม่เริ่มนับ → ขายได้ตามปกติ ไม่ตัดสต็อก ไม่ขึ้นป้าย (นำเข้าเมนูแล้วยังไม่ได้ตั้งสต็อก ร้านต้องยังขายได้)
import { query, withTransaction, insertRows, lockKey } from './db.js';
import { toThaiClock } from './time.js';
import { branchForWrite } from './branch.js';
import { nextIds } from './ids.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const round = (n, d = 3) => Math.round(n * 10 ** d) / 10 ** d;
const fail = (error) => ({ success: false, error });
const normName = (s) => str(s).toLowerCase().replace(/\s+/g, ' ');

export const DEFAULT_MIN_STOCK = 5;
export const MENU_UNITS = ['ชิ้น', 'ขวด', 'กระป๋อง', 'ซอง', 'ถุง', 'กล่อง', 'แพ็ค', 'คู่', 'แก้ว', 'ที่'];

const STOCK_IN_COLS  = ['ts','ingId','ingName','usageQty','usageUnit','costPerUsageUnit','total','staff','note','purchaseQty','purchaseUnit','pricePerPurchase','BranchId'];
const STOCK_OUT_COLS = ['ts','orderNumber','tableNo','menuId','menuName','menuQty','ingId','ingName','deductQty','unit','cost','BranchId'];

const branchWhere = (b, col = 'BranchId') => (b ? `${col} = @b` : '1 = 1');
const inList = (ids, params, prefix = 'i') => ids.map((id, i) => { params[`${prefix}${i}`] = String(id); return `@${prefix}${i}`; }).join(', ');

export const stockStatus = (r) => (!r.tracked ? 'UNSET' : r.current <= 0 ? 'OUT' : r.current <= r.min ? 'LOW' : 'OK');

// คงเหลือของเมนูที่มีสต็อก (เฉพาะเมนูที่มีวัตถุดิบรหัสเดียวกัน) ของสาขาหนึ่ง
// ids = จำกัดเฉพาะรหัสเหล่านี้ (ไม่ส่ง = ทุกเมนู)
export async function menuStockRows(branchId, ids = null, runner = query) {
  const params = { b: branchId || '' };
  const only = ids && ids.length ? `AND i.id IN (${inList(ids, params)})` : '';
  if (ids && !ids.length) return [];
  const res = await runner(`
    SELECT i.id, i.name, i.unit, i.minStock,
           ISNULL(si.q, 0) AS qIn, ISNULL(si.n, 0) AS nIn, ISNULL(so.q, 0) AS qOut
      FROM dbo.Ingredients i
      JOIN dbo.Menu m ON CAST(m.id AS NVARCHAR(60)) = i.id
      LEFT JOIN (SELECT ingId, SUM(ISNULL(usageQty, 0)) AS q, COUNT(*) AS n FROM dbo.StockIn WHERE ${branchWhere(branchId)} GROUP BY ingId) si ON si.ingId = i.id
      LEFT JOIN (SELECT ingId, SUM(ISNULL(deductQty, 0)) AS q FROM dbo.StockOut WHERE ${branchWhere(branchId)} GROUP BY ingId) so ON so.ingId = i.id
     WHERE 1 = 1 ${only}`, params);
  return res.recordset.map(r => {
    const row = {
      id: String(r.id), name: r.name || '', unit: r.unit || '',
      min: round(num(r.minStock)), current: round(num(r.qIn) - num(r.qOut)), tracked: num(r.nIn) > 0
    };
    row.status = stockStatus(row);
    return row;
  });
}

// GET getMenuStock — หน้าขายใช้ขึ้นป้ายคงเหลือ / ใกล้หมด / ปิดขายเมื่อหมด
export async function getMenuStock(params = {}) {
  const b = str(await branchForWrite({ branchId: params.branch }));
  const rows = await menuStockRows(b);
  const items = {};
  for (const r of rows) items[r.id] = { name: r.name, current: r.current, min: r.min, unit: r.unit, status: r.status, tracked: r.tracked };
  return { success: true, branchId: b, items };
}

// รหัสเมนูที่เริ่มนับสต็อกแล้วและหมด — ใช้ปิดขายในหน้าลูกค้าสั่งเอง (getStatic) และตรวจซ้ำตอนลูกค้าจ่าย
export async function outOfStockMenuIds(branchId) {
  try {
    const rows = await menuStockRows(str(branchId));
    return new Set(rows.filter(r => r.status === 'OUT').map(r => r.id));
  } catch {
    return new Set();   // ยังไม่ได้รัน sql:init / ไม่มีตาราง — ไม่ปิดขายอะไร
  }
}

// ปิดขายเมนูที่สต็อกหมด (เฉพาะเมนูที่สาขานี้เริ่มนับสต็อกแล้ว) — ใช้กับเมนูของสาขาที่ส่งให้หน้าขาย/หน้าลูกค้า
// soldOutBy: 'stock' = หมดเพราะสต็อก (หน้าขายเปิดคืนเองเมื่อมีของเข้า) · ที่พนักงานกด "สินค้าหมด" เองยังเป็นแบบเดิม
export async function markStockOut(menu, branchId) {
  if (!branchId || !Array.isArray(menu) || !menu.length) return menu;
  const out = await outOfStockMenuIds(branchId);
  if (!out.size) return menu;
  return menu.map(m => (out.has(String(m.id)) && m.isSoldOut !== true ? { ...m, isSoldOut: true, soldOutBy: 'stock' } : m));
}

// สร้าง/อัปเดตวัตถุดิบของเมนู (รหัสเดียวกับเมนู) — ชื่อตามเมนูเสมอ
async function upsertMenuIngredient(run, { id, name, unit, minStock, category }) {
  const p = { id: String(id), name: str(name).slice(0, 300), unit: str(unit).slice(0, 40) || 'ชิ้น', minStock: num(minStock), category: str(category).slice(0, 100) };
  const res = await run(`UPDATE dbo.Ingredients SET name = @name, unit = @unit, minStock = @minStock, category = @category,
                                purchaseUnit = NULL, unitsPerPurchase = 1 WHERE id = @id`, p);
  if (!res.rowsAffected[0]) {
    await run(`INSERT INTO dbo.Ingredients (id, name, nameEn, unit, minStock, costPerUnit, category, note, purchaseUnit, unitsPerPurchase)
               VALUES (@id, @name, NULL, @unit, @minStock, 0, @category, N'สต็อกของเมนู', NULL, 1)`, p);
  }
}

// POST saveMenuStockSettings — หลังบ้าน › จัดการเมนู: เปิด/ปิดนับสต็อก หน่วย และค่าแจ้งเตือนขั้นต่ำของแต่ละเมนู
//   items: [{ menuId, track (true/false), unit, minStock }]
export async function saveMenuStockSettings(data) {
  const list = (Array.isArray(data.items) ? data.items : []).filter(i => i && str(i.menuId));
  if (!list.length) return fail('ไม่มีรายการเมนู');
  const params = {};
  const menus = await query(`SELECT CAST(id AS NVARCHAR(60)) AS id, name, category FROM dbo.Menu WHERE CAST(id AS NVARCHAR(60)) IN (${inList(list.map(i => i.menuId), params, 'm')})`, params);
  const byId = new Map(menus.recordset.map(m => [String(m.id), m]));
  let saved = 0; let removed = 0;
  await withTransaction(async (run) => {
    for (const i of list) {
      const m = byId.get(str(i.menuId));
      if (!m) continue;
      if (i.track === false) {
        // เลิกนับสต็อก: ลบเฉพาะวัตถุดิบของเมนู (ประวัติรับ/ตัดยังอยู่ เปิดนับใหม่ยอดก็กลับมา)
        removed += (await run(`DELETE FROM dbo.Ingredients WHERE id = @id`, { id: String(m.id) })).rowsAffected[0];
        continue;
      }
      const min = i.minStock === '' || i.minStock === null || i.minStock === undefined ? DEFAULT_MIN_STOCK : Math.max(0, num(i.minStock));
      await upsertMenuIngredient(run, { id: m.id, name: m.name, unit: i.unit, minStock: min, category: m.category });
      saved++;
    }
  }, { isolation: 'READ_COMMITTED' });
  return { success: true, saved, removed };
}

// POST adjustMenuStock — ตั้ง / ปรับสต็อกของเมนู
//   mode: 'set' = นับใหม่ (ตั้งยอดให้เท่าที่กรอก) · 'add' = รับเข้า (+) · 'waste' = ตัดออก/เสีย (−)
//   items: [{ menuId, qty }] · staff · note
export async function adjustMenuStock(data, user = null) {
  const mode = ['set', 'add', 'waste'].includes(data.mode) ? data.mode : '';
  if (!mode) return fail('ไม่รู้ว่าจะปรับสต็อกแบบไหน');
  const staff = (str(data.staff) || str(user && user.name) || 'admin').slice(0, 120);
  const note = str(data.note).slice(0, 300);
  const list = (Array.isArray(data.items) ? data.items : [])
    .filter(i => i && str(i.menuId) && i.qty !== '' && i.qty !== null && i.qty !== undefined && Number.isFinite(Number(i.qty)) && Number(i.qty) >= 0)
    .filter(i => mode === 'set' || Number(i.qty) > 0);
  if (!list.length) return fail(mode === 'set' ? 'ยังไม่ได้กรอกยอดที่นับได้' : 'ยังไม่ได้กรอกจำนวน');
  const b = str(await branchForWrite(data));
  const ids = [...new Set(list.map(i => str(i.menuId)))];

  return withTransaction(async (run) => {
    await lockKey(run, `menustock:${b}`);
    // เมนูที่ยังไม่เคยเปิดนับสต็อก → เปิดให้เลย (ตั้งสต็อกครั้งแรกจากหน้านี้ได้ทันที)
    const params = {};
    const menus = await run(`SELECT CAST(m.id AS NVARCHAR(60)) AS id, m.name, m.category, i.id AS ingId
                               FROM dbo.Menu m LEFT JOIN dbo.Ingredients i ON i.id = CAST(m.id AS NVARCHAR(60))
                              WHERE CAST(m.id AS NVARCHAR(60)) IN (${inList(ids, params, 'm')})`, params);
    for (const m of menus.recordset) {
      if (!m.ingId) await upsertMenuIngredient(run, { id: m.id, name: m.name, unit: 'ชิ้น', minStock: DEFAULT_MIN_STOCK, category: m.category });
    }
    const cur = new Map((await menuStockRows(b, ids, run)).map(r => [r.id, r]));
    const now = toThaiClock(new Date());
    const ins = []; const outs = []; const counts = [];
    const results = [];
    for (const i of list) {
      const r = cur.get(str(i.menuId));
      if (!r) continue;
      const qty = round(num(i.qty));
      let after = r.current;
      if (mode === 'add') {
        ins.push([now, r.id, r.name, qty, r.unit, 0, 0, staff, note || 'รับเข้า', qty, r.unit, 0, b || null]);
        after = r.current + qty;
      } else if (mode === 'waste') {
        outs.push([now, 'WASTE', staff, null, note || 'ตัดออก / เสีย', null, r.id, r.name, qty, r.unit, 0, b || null]);
        after = r.current - qty;
      } else {
        const diff = round(qty - r.current);
        // ตั้งครั้งแรกต้องมีแถวรับเข้าเสมอ (แม้ 0) — เป็นเครื่องหมายว่าเมนูนี้เริ่มนับสต็อกแล้ว
        if (diff > 0 || !r.tracked) ins.push([now, r.id, r.name, Math.max(0, diff), r.unit, 0, 0, staff, note || 'นับใหม่ (ตั้งยอด)', Math.max(0, diff), r.unit, 0, b || null]);
        if (diff < 0) outs.push([now, 'COUNT', staff, null, note || 'นับใหม่ (ตั้งยอด)', null, r.id, r.name, -diff, r.unit, 0, b || null]);
        counts.push([b || null, now, r.id, r.name, r.current, qty, staff, null]);
        after = qty;
      }
      results.push({ menuId: r.id, before: r.current, after: round(after) });
    }
    await insertRows('StockIn', STOCK_IN_COLS, ins, run);
    await insertRows('StockOut', STOCK_OUT_COLS, outs, run);
    // ประวัติการนับ — หน้านับสต๊อกเดิมโชว์ "นับล่าสุด" ได้ด้วย
    await insertRows('StockCounts', ['BranchId', 'TsLocal', 'IngId', 'IngName', 'SystemQty', 'CountQty', 'Staff', 'ReqId'], counts, run);
    return { success: true, branchId: b, mode, saved: results.length, results };
  }, { isolation: 'READ_COMMITTED' });
}

// คืนสต็อกของบิลที่ยกเลิก — ใส่แถวติดลบเท่ายอดที่ตัดไปของบิลนั้น (ทำซ้ำได้ ไม่คืนเกิน)
export async function returnStockForBill(orderNumber, reason = 'ยกเลิกบิล') {
  const n = str(orderNumber);
  if (!n) return { success: true, returned: 0 };
  const res = await query(`SELECT ingId, MAX(ingName) AS ingName, MAX(unit) AS unit, MAX(BranchId) AS BranchId, MAX(tableNo) AS tableNo,
                                  SUM(ISNULL(deductQty, 0)) AS q, SUM(ISNULL(cost, 0)) AS cost
                             FROM dbo.StockOut WHERE orderNumber = @n GROUP BY ingId, BranchId HAVING SUM(ISNULL(deductQty, 0)) > 0`, { n });
  if (!res.recordset.length) return { success: true, returned: 0 };
  const now = toThaiClock(new Date());
  const rows = res.recordset.map(r => [now, n, r.tableNo, null, reason, null, r.ingId, r.ingName, -num(r.q), r.unit, -num(r.cost), r.BranchId]);
  await insertRows('StockOut', STOCK_OUT_COLS, rows);
  return { success: true, returned: rows.length };
}

// POST importMenuSheet — นำเข้าเมนูจากไฟล์ชีท แทนที่เมนูเดิม
//   items: [{ name, price (null = ไม่มีราคา), category (ชื่อหมวด), unit }]
//   ทำในทรานแซกชันเดียว:
//     1) ปิดใช้งานเมนูเดิมทั้งหมด (ไม่ลบ — รายงานย้อนหลัง/กู้คืนยังได้)
//     2) ชื่อตรงกับเมนูเดิม → ใช้รหัสเดิม อัปเดตราคา/หมวด แล้วเปิดใช้ · ไม่ตรง → สร้างเมนูใหม่
//     3) หมวดที่ยังไม่มี → สร้างหมวดใหม่ (ไม่มีป๊อปอัพ ไม่ถามทานที่ร้าน)
//     4) ทุกเมนูเปิดนับสต็อก (วัตถุดิบรหัสเดียวกัน) สต็อกเริ่มที่ "ยังไม่ตั้ง" ให้ร้านตั้งเอง
//   เมนูที่ไม่มีราคา → นำเข้าแต่ปิดขายไว้ (ราคา 0 จะกลายเป็นของฟรี) ใส่ราคาแล้วเปิดเองที่หน้าจัดการเมนู
export async function importMenuSheet(data) {
  const seen = new Set();
  const items = (Array.isArray(data.items) ? data.items : [])
    .map(i => ({
      name: str(i && i.name).slice(0, 300),
      price: i && i.price !== null && i.price !== undefined && i.price !== '' && Number.isFinite(Number(i.price)) && Number(i.price) >= 0 ? Number(i.price) : null,
      category: str(i && i.category).slice(0, 100) || 'สินค้า',
      unit: str(i && i.unit).slice(0, 40) || 'ชิ้น',
      minStock: i && i.minStock !== undefined && i.minStock !== '' && i.minStock !== null ? Math.max(0, num(i.minStock)) : DEFAULT_MIN_STOCK
    }))
    .filter(i => i.name && !seen.has(normName(i.name)) && seen.add(normName(i.name)));
  if (!items.length) return fail('ไม่พบรายการสินค้าในไฟล์');
  if (items.length > 1000) return fail('รายการเยอะเกินไป (สูงสุด 1,000 รายการต่อครั้ง)');

  return withTransaction(async (run) => {
    await lockKey(run, 'menu-import');
    const oldMenus = (await run(`SELECT CAST(id AS NVARCHAR(60)) AS id, name FROM dbo.Menu`)).recordset;
    const menuByName = new Map();
    for (const m of oldMenus) if (!menuByName.has(normName(m.name))) menuByName.set(normName(m.name), String(m.id));
    const cats = (await run(`SELECT slug, name FROM dbo.Categories`)).recordset;
    const catByName = new Map(cats.map(c => [normName(c.name), String(c.slug)]));

    const newCatNames = [...new Set(items.map(i => i.category))].filter(n => !catByName.has(normName(n)));
    const newMenuCount = items.filter(i => !menuByName.has(normName(i.name))).length;
    const fresh = await nextIds(run, newCatNames.length + newMenuCount || 1);
    let k = 0;

    for (const name of newCatNames) {
      const slug = fresh[k++];
      // ป๊อปอัพทุกชุดปิด · hasDining = 0 → กดแล้วลงตะกร้าทันที ไม่ถามทานที่ร้าน/กลับบ้าน
      await run(`INSERT INTO dbo.Categories (slug, name, nameEn, icon, isActive, hasPopup1, hasPopup2, hasPopup3, hasPopup4, hasPopup5, hasPopup6, hasDining)
                 VALUES (@slug, @name, NULL, @icon, 1, 0, 0, 0, 0, 0, 0, 0)`, { slug, name, icon: '🛒' });
      catByName.set(normName(name), slug);
    }

    const deactivated = (await run(`UPDATE dbo.Menu SET isActive = 0 WHERE ISNULL(isActive, 1) <> 0`)).rowsAffected[0];

    let created = 0; let updated = 0; let unpriced = 0;
    for (let idx = 0; idx < items.length; idx++) {
      const it = items[idx];
      const slug = catByName.get(normName(it.category));
      const priced = it.price !== null;
      if (!priced) unpriced++;
      const prices = priced ? JSON.stringify([{ name: 'ปกติ', price: it.price }, { name: 'Takehome', price: it.price }]) : '[]';
      const p = { name: it.name, slug, price: priced ? it.price : 0, prices, active: priced ? 1 : 0, sort: idx + 1 };
      let id = menuByName.get(normName(it.name));
      if (id) {
        await run(`UPDATE dbo.Menu SET category = @slug, categories = '[]', price = @price, prices = @prices, isActive = @active, sortOrder = @sort
                    WHERE CAST(id AS NVARCHAR(60)) = @id`, { ...p, id });
        updated++;
      } else {
        id = fresh[k++];
        await run(`INSERT INTO dbo.Menu (id, category, name, nameEn, description, descriptionEn, price, image, isActive, bundledItems, popupConfig, prices, categories, printerId, sortOrder)
                   VALUES (@id, @slug, @name, NULL, NULL, NULL, @price, NULL, @active, '[]', '{}', @prices, '[]', NULL, @sort)`, { ...p, id });
        menuByName.set(normName(it.name), id);
        created++;
      }
      await upsertMenuIngredient(run, { id, name: it.name, unit: it.unit, minStock: it.minStock, category: it.category });
    }
    return { success: true, imported: items.length, created, updated, unpriced, deactivated: Math.max(0, deactivated - updated), categoriesCreated: newCatNames.length };
  }, { isolation: 'SERIALIZABLE' });
}
