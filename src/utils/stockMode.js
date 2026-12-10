// ── วิธีนับสต็อกของแต่ละหมวด (หลังบ้าน › หมวดหมู่) ──
// 'bom'  = เมนูอาหาร: ขายแล้วตัดวัตถุดิบตามสูตร (หลังบ้าน › สต๊อก › สูตรอาหาร (BOM))
// 'menu' = เครื่องดื่ม/ของสำเร็จ: นับสต็อกที่ตัวเมนู ขาย 1 ตัด 1 (หลังบ้าน › สต๊อก › ตั้ง / ปรับสต็อกเครื่องดื่ม)
// ค่าว่าง = เดาจากชื่อหมวด (เครื่องดื่ม/เบียร์/เหล้า … = 'menu' นอกนั้น 'bom') · เซิร์ฟเวอร์ใช้กติกาเดียวกัน (supabase/functions/pos/_lib/stock.js)
export const STOCK_MODE_BOM = 'bom';
export const STOCK_MODE_MENU = 'menu';

// ไม่ได้ตั้งไว้ (หมวดเก่า/นำเข้าจากชีท) → เดาจากชื่อหมวด แบบเดียวกับเซิร์ฟเวอร์ (_lib/rows.js categoryStockMode)
const DRINK_NAME = /(เบียร์|เหล้า|โชจู|มิกเซอร์|โซดา|น้ำอัดลม|ค็อกเทล|เครื่องดื่ม|ไวน์|beer|liquor|soju|mixer|drink|wine|whisky|soda|cocktail)/i;
export const stockModeOf = (category) => {
  const v = String((category && category.stockMode) || '').trim().toLowerCase();
  if (v === STOCK_MODE_MENU || v === STOCK_MODE_BOM) return v;
  if (!category) return STOCK_MODE_BOM;
  return DRINK_NAME.test(`${category.name || ''} ${category.nameEn || ''} ${category.slug || ''}`) ? STOCK_MODE_MENU : STOCK_MODE_BOM;
};

export const isMenuStockCategory = (category) => stockModeOf(category) === STOCK_MODE_MENU;

// ชุดรหัสหมวด (slug) ที่นับสต็อกที่ตัวเมนู
export const menuStockSlugs = (categories) =>
  new Set((Array.isArray(categories) ? categories : []).filter(isMenuStockCategory).map(c => String(c.slug)));

// เมนูนี้นับสต็อกที่ตัวเมนู (เครื่องดื่ม) ไหม — ตามหมวดหลักของเมนู
export const isMenuStockItem = (item, categories) =>
  !!item && menuStockSlugs(categories).has(String(item.category || ''));
