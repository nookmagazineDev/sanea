// โซนของผังโต๊ะ + ราคาประจำโซน
// API คัดลอกไฟล์นี้ไปไว้ที่ supabase/functions/pos/_lib/shared/ (node scripts/sync-api-shared.mjs) — ห้าม import อะไรเพิ่มในไฟล์นี้
//
// ผังโต๊ะของสาขาเก็บเป็นรายการเดียว (Settings 'branch_tables' → { [branchId]: [...] })
// รายการโซนฝากไว้ในรายการนั้นเป็นแถวพิเศษ { id: '__zones__', active: false, zones: [...] }
// เครื่อง/API รุ่นเก่าที่ไม่รู้จักแถวนี้จะข้ามไปเอง (active: false, ไม่มีชื่อโต๊ะ)
//
// โซน = { id, name, kind, priceSet, adjustType, adjustValue, color }
//   kind       'dine' ทานที่ร้าน · 'takehome' ห่อกลับบ้าน · 'delivery' เดลิเวอรี่ (ไม่มี QR โต๊ะ)
//   priceSet   ชุดราคาของเมนูที่ใช้ — '' ราคาปกติ · 'Staff' ราคาพนักงาน · 'Takehome' · 'Deli'
//              (ราคาพนักงาน/Takehome ที่เมนูไม่ได้ตั้งไว้ = ราคาปกติ)
//   adjustType 'none' · 'percent' บวก/ลด % · 'baht' บวก/ลด บาทต่อรายการ (ติดลบ = ลด)
//   ใช้กับเมนูที่ราคามากกว่า 0 เท่านั้น (ของแถม/ตัวเลือกฟรีคงเป็น 0)

export const ZONE_META_ID = '__zones__';

export const ZONE_KINDS = [
  { value: 'dine',     th: '🪑 ทานที่ร้าน',  en: '🪑 Dine-in' },
  { value: 'takehome', th: '🛍️ ห่อกลับบ้าน', en: '🛍️ Takeaway' },
  { value: 'delivery', th: '🛵 เดลิเวอรี่',   en: '🛵 Delivery' }
];

export const PRICE_SETS = [
  { value: '',         th: 'ราคาปกติ',      en: 'Normal price' },
  { value: 'Staff',    th: 'ราคาพนักงาน',   en: 'Staff price' },
  { value: 'Takehome', th: 'ห่อกลับ (ราคาปกติ)', en: 'Takeaway (normal price)' },
  { value: 'Deli',     th: 'ราคา Delivery',         en: 'Delivery price' }
];

export const ZONE_COLORS = ['#c8102e', '#141414', '#16a34a', '#b45309', '#2563eb', '#7c3aed', '#db2777', '#0891b2'];

// โซนตั้งต้น — id ตรงกับค่า zone ที่โต๊ะเดิมใช้อยู่ โต๊ะเก่าจึงอยู่โซนเดิมโดยไม่ต้องแก้
export const BUILTIN_ZONES = [
  { id: 'DineIn',   name: 'ทานที่ร้าน',  kind: 'dine',     priceSet: '',         adjustType: 'none', adjustValue: 0, color: '#c8102e' },
  { id: 'Takehome', name: 'ห่อกลับบ้าน', kind: 'takehome', priceSet: 'Takehome', adjustType: 'none', adjustValue: 0, color: '#141414' },
  { id: 'Delivery', name: 'Delivery',   kind: 'delivery', priceSet: 'Deli',     adjustType: 'none', adjustValue: 0, color: '#16a34a' },
  { id: 'VIP',      name: 'VIP',        kind: 'dine',     priceSet: '',         adjustType: 'none', adjustValue: 0, color: '#b45309' },
  { id: 'Staff',    name: 'พนักงาน',     kind: 'dine',     priceSet: 'Staff',    adjustType: 'none', adjustValue: 0, color: '#7c3aed' }
];

const KIND_VALUES = ['dine', 'takehome', 'delivery'];
const SET_VALUES = ['', 'Staff', 'Takehome', 'Deli'];

export const isZoneMeta = (row) => !!row && row.id === ZONE_META_ID;
export const tablesOnly = (list) => (Array.isArray(list) ? list : []).filter(r => r && !isZoneMeta(r));

export const normalizeZone = (z, i = 0) => {
  const builtin = BUILTIN_ZONES.find(b => b.id === (z && z.id));
  const base = builtin || { kind: 'dine', priceSet: '', color: ZONE_COLORS[i % ZONE_COLORS.length] };
  const kind = KIND_VALUES.includes(z && z.kind) ? z.kind : base.kind;
  const priceSet = SET_VALUES.includes(z && z.priceSet) ? z.priceSet : base.priceSet;
  const adjustType = ['percent', 'baht'].includes(z && z.adjustType) ? z.adjustType : 'none';
  const v = Number(z && z.adjustValue);
  return {
    id: String((z && z.id) || `zone_${i}`),
    name: String((z && z.name) || (builtin && builtin.name) || (z && z.id) || 'โซน'),
    kind,
    priceSet,
    adjustType,
    adjustValue: adjustType === 'none' || !Number.isFinite(v) ? 0 : v,
    color: String((z && z.color) || base.color)
  };
};

// รายการโซนของผัง — ยังไม่เคยตั้ง = โซนตั้งต้น (ทานที่ร้าน / ห่อกลับบ้าน / Delivery / VIP / พนักงาน)
// โต๊ะที่อ้างโซนที่ไม่มีในรายการ (ข้อมูลเก่า/ลบโซนไปแล้ว) จะได้โซนชื่อเดียวกันต่อท้าย ไม่หายจากหน้าขาย
export const zonesOf = (list) => {
  const rows = Array.isArray(list) ? list : [];
  const meta = rows.find(isZoneMeta);
  const zones = (meta && Array.isArray(meta.zones) && meta.zones.length ? meta.zones : BUILTIN_ZONES).map(normalizeZone);
  tablesOnly(rows).forEach(t => {
    const id = String(t.zone || 'DineIn');
    if (!zones.some(z => z.id === id)) zones.push(normalizeZone({ id, name: id }, zones.length));
  });
  return zones;
};

export const withZones = (tables, zones) => [
  ...tablesOnly(tables),
  { id: ZONE_META_ID, active: false, zones: (Array.isArray(zones) ? zones : []).map(normalizeZone) }
];

export const sameName = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

export const zoneById = (zones, id) => (Array.isArray(zones) ? zones : []).find(z => z.id === String(id || 'DineIn')) || null;

// โซนของโต๊ะชื่อนี้ (ผังเต็มที่มีแถวโซน) — ไม่เจอโต๊ะคืน null
export const zoneForTable = (list, tableName) => {
  const t = tablesOnly(list).find(x => sameName(x.name, tableName));
  if (!t) return null;
  return zoneById(zonesOf(list), t.zone);
};

// priceTier ที่เขียนลงโต๊ะ (หน้าขาย/เครื่องรุ่นเก่าอ่านค่านี้) ให้ตรงกับชุดราคาของโซน
export const tierForPriceSet = (priceSet) => (priceSet === 'Takehome' ? 'takehome' : priceSet === 'Deli' ? 'deli' : priceSet === 'Staff' ? 'staff' : 'normal');

export const hasAdjust = (zone) => !!zone && zone.adjustType !== 'none' && Number(zone.adjustValue) !== 0;

// ราคาหลังปรับตามโซน — ปัดเป็นบาทเต็ม · ไม่ต่ำกว่า 0 · ราคา 0 คงเป็น 0
export const adjustPrice = (price, zone) => {
  const p = Number(price) || 0;
  if (!hasAdjust(zone) || p <= 0) return p;
  const v = Number(zone.adjustValue) || 0;
  const out = zone.adjustType === 'percent' ? Math.round((p * (100 + v)) / 100) : Math.round(p + v);
  return Math.max(0, out);
};

export const adjustFood = (food, zone) => {
  if (!food || !hasAdjust(zone)) return food;
  const out = { ...food, price: adjustPrice(food.price, zone) };
  if (Array.isArray(food.prices)) {
    out.prices = food.prices.map(p => (p && p.price !== '' && p.price != null ? { ...p, price: adjustPrice(p.price, zone) } : p));
  }
  return out;
};

export const adjustMenu = (menu, zone) => (hasAdjust(zone) && Array.isArray(menu) ? menu.map(m => adjustFood(m, zone)) : menu);

// ข้อความสั้น ๆ บอกราคาของโซน เช่น "ราคาปกติ +10%" / "ราคา Takehome +20 ฿"
export const adjustLabel = (zone) => {
  if (!hasAdjust(zone)) return '';
  const v = Number(zone.adjustValue);
  const sign = v > 0 ? '+' : '−';
  return zone.adjustType === 'percent' ? `${sign}${Math.abs(v)}%` : `${sign}${Math.abs(v)} ฿`;
};
