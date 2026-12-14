// ประเภทการขาย (customerType) และชุดราคาที่ผูกกับโต๊ะ
// ใช้ร่วมกันระหว่างหน้าขายกับหน้าสรุปบิล จะได้ไม่ตีความคนละแบบ

// ค่าที่ส่งออกคือ customerType ซึ่งเป็นตัวกำหนดชุดราคาของทุกเมนู
// '' = ราคาปกติ, 'Takehome' = ห่อกลับบ้าน (ไม่ได้ตั้งราคา Takehome = ราคาปกติ), 'Deli' = ราคาเดลิเวอรี่
// 'Staff' = ราคาพนักงาน (ไม่ได้ตั้ง = ราคาปกติ) — ใช้กับโต๊ะในโซนที่ตั้งชุดราคาเป็น "ราคาพนักงาน"
export const SALE_TYPES = [
  { value: '',         th: '🍽️ ทานที่ร้าน',  en: '🍽️ Dine-in' },
  { value: 'Takehome', th: '🛍️ ห่อกลับบ้าน', en: '🛍️ Takeaway' },
  { value: 'Deli',     th: '🛵 เดลิเวอรี่',   en: '🛵 Delivery' },
  { value: 'Staff',    th: '🧑‍🍳 ราคาพนักงาน', en: '🧑‍🍳 Staff price' }
];

export const sameTable = (a, b) =>
  String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

// ผังโต๊ะทั้งก้อนที่หน้าจัดการโต๊ะเขียนลง localStorage (มีแถวโซน '__zones__' ปนอยู่ — ดู utils/tableZones.js)
export const readTablesLayout = () => {
  try {
    const saved = JSON.parse(localStorage.getItem('pos_tables_config') || '[]');
    if (Array.isArray(saved)) return saved;
  } catch { /* ยังไม่ได้ตั้งค่า */ }
  return [];
};

// โต๊ะที่ตั้งค่าไว้หลังบ้าน (เฉพาะโต๊ะที่เปิดใช้งาน ไม่รวมแถวโซน)
export const readTablesConfig = () =>
  readTablesLayout().filter(x => x && x.active !== false && x.id !== '__zones__');

// ชุดราคาที่ควรใช้เมื่อเลือกโต๊ะนั้น ๆ — โต๊ะแต่ละตัวตั้ง priceTier ไว้ตัวเดียว
// ยังไม่ได้ตั้งค่าโต๊ะไว้ ให้เดาจากชื่อโต๊ะแทน (Takehome 1 / LineMan / Grab ฯลฯ)
// ช่องของบิลที่ลูกค้าสแกน QR สั่งกลับบ้าน — ชื่อช่อง = เลขบิลเต็ม เช่น UHC-261206-#052 (api/_lib/write.js TAKEAWAY_QR_ADDR)
export const isQrTakeawayTable = (name) => /^.+-\d{6}-#\d+$/.test(String(name || '').trim());
// เลขบิลแบบสั้นที่ใช้เรียกลูกค้า: UHC-261206-#052 → #052
export const shortBillNo = (no) => { const m = /-(#\d+)$/.exec(String(no || '').trim()); return m ? m[1] : String(no || ''); };

export const priceTypeForTable = (name, configuredTables = []) => {
  if (isQrTakeawayTable(name)) return 'Takehome';
  const cfg = configuredTables.find(x => sameTable(x.name, name));
  if (cfg) {
    if (cfg.priceTier === 'takehome') return 'Takehome';
    if (cfg.priceTier === 'deli') return 'Deli';
    if (cfg.priceTier === 'staff') return 'Staff';
    return '';
  }
  const s = String(name).toLowerCase();
  if (s.startsWith('takehome') || s.includes('กลับบ้าน')) return 'Takehome';
  if (['lineman', 'grab', 'shopee', 'deli', 'delivery'].some(d => s.includes(d))) return 'Deli';
  return '';
};

// ประเภทการขายที่โต๊ะนี้เลือกได้ — ล็อกไว้ตาม priceTier ของโต๊ะ
// ยังไม่ได้เลือกโต๊ะ = โชว์ครบทุกแบบ ไว้ให้เห็นว่าร้านขายช่องทางไหนบ้าง
export const saleTypesForTable = (name, configuredTables = []) => {
  if (!name) return SALE_TYPES;
  const tier = priceTypeForTable(name, configuredTables);
  const only = SALE_TYPES.filter(o => o.value === tier);
  return only.length > 0 ? only : SALE_TYPES;
};

// ── ชื่อราคาที่เป็น "ช่องทางขาย" ไม่ใช่ขนาด/ตัวเลือกของเมนู ──
// เมนูที่มีแต่ราคาช่องทางพวกนี้ = ยังไม่ได้ตั้งราคาขายหน้าร้าน
export const TAKEHOME_ALIASES = ['takehome', 'take home', 'takeaway', 'ห่อกลับบ้าน', 'กลับบ้าน', 'ห่อกลับ'];
export const DELI_ALIASES = ['deli', 'delivery', 'เดลิเวอรี่', 'lineman', 'grab', 'shopee'];
// ราคาพนักงาน — ลูกค้าไม่เห็น (ไม่ขึ้นเป็นตัวเลือกราคา/ขนาด) ใช้เฉพาะโต๊ะโซนราคาพนักงาน
export const STAFF_ALIASES = ['staff', 'พนักงาน', 'ราคาพนักงาน'];

// ราคาเฉพาะคนในร้าน (เช่น sound / เจ้าของ) — พนักงานเลือกได้ที่หน้าขาย แต่ลูกค้าสแกน QR ไม่เห็นและส่งราคานี้มาไม่ได้
// ตรงกับ supabase/functions/pos/_lib/kioskPricing.js (HIDDEN)
export const INTERNAL_PRICE_ALIASES = ['sound', 'เจ้าของ', 'owner'];

export const normName = (v) => String(v || '').trim().toLowerCase();
// ชื่อราคาที่ต้องซ่อนจากหน้าลูกค้า = ราคาพนักงาน + ราคาเฉพาะคนในร้าน
export const isCustomerHiddenPriceName = (name) =>
  STAFF_ALIASES.includes(normName(name)) || INTERNAL_PRICE_ALIASES.includes(normName(name));
export const isChannelPriceName = (name) =>
  TAKEHOME_ALIASES.includes(normName(name)) || DELI_ALIASES.includes(normName(name)) || STAFF_ALIASES.includes(normName(name));

// ราคาที่เมนูตั้งไว้สำหรับประเภทการขายที่เลือกอยู่ — ไม่ได้ตั้งไว้คืน null
// '' (ขายปกติ/ทานที่ร้าน) = ต้องมีราคาที่ไม่ใช่ราคาช่องทางอย่างน้อยหนึ่งอัน
// เมนูที่ตั้งไว้แต่ราคา Takehome/Deli จึงถือว่ายังขายหน้าร้านไม่ได้
// ห่อกลับบ้าน / ราคาพนักงาน: ตั้งราคานั้นไว้ใช้ราคานั้น ไม่ได้ตั้ง = ราคาปกติ · เดลิเวอรี่ต้องตั้งราคาเอง
export const priceForSaleType = (priceOptions = [], saleType = '') => {
  if (!saleType) {
    return priceOptions.find(o => normName(o.name) === 'ปกติ')
      || priceOptions.find(o => !isChannelPriceName(o.name))
      || null;
  }
  const target = normName(saleType);
  const own = priceOptions.find(o => {
    const name = normName(o.name);
    if (name === target) return true;
    if (target === 'takehome' && TAKEHOME_ALIASES.includes(name)) return true;
    if (target === 'deli' && DELI_ALIASES.includes(name)) return true;
    if (target === 'staff' && STAFF_ALIASES.includes(name)) return true;
    return false;
  });
  if (own) return own;
  return target === 'takehome' || target === 'staff' ? priceForSaleType(priceOptions, '') : null;
};
