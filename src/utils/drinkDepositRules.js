// ── ฝากเครื่องดื่ม: ค่าตั้งต้น + กติกาที่หน้าเว็บกับ API ใช้ร่วมกัน ──
// API คัดลอกไฟล์นี้ไปไว้ที่ supabase/functions/pos/_lib/shared/ (node scripts/sync-api-shared.mjs) — ห้าม import อะไรเพิ่มในไฟล์นี้
// เก็บใน Settings 'drink_deposit' (หลังบ้าน › ตั้งค่าฝากเครื่องดื่ม)

export const DEPOSIT_SETTINGS_KEY = 'drink_deposit';
export const DEPOSIT_DAY_PRESETS = [7, 15, 30, 60, 90];
export const DEPOSIT_PRINTER_TYPES = [
  { id: 'receipt', th: 'เครื่องใบเสร็จ (แคชเชียร์)' },
  { id: 'queue', th: 'เครื่องบัตรคิว (ไม่ได้ตั้ง = เครื่องใบเสร็จ)' },
  { id: 'bar', th: 'เครื่องบาร์ (ไม่ได้ตั้ง = เครื่องใบเสร็จ)' }
];

export const DEFAULT_DEPOSIT_SETTINGS = {
  days: 30,              // อายุการฝาก (วัน) — วันหมดอายุ = วันที่ฝาก + days
  warnDays: 7,           // เหลือไม่เกินกี่วันขึ้นป้าย "ใกล้หมดอายุ"
  categories: null,      // หมวดเมนูที่ให้เลือกเป็นชนิดเหล้า (slug) · null = เลือกให้เองจากชื่อหมวด (เหล้า/วิสกี้/ไวน์)
  amounts: ['เต็มขวด', '3/4 ขวด', 'ครึ่งขวด', '1/4 ขวด'],
  allowOther: true,      // พิมพ์ชื่อเหล้าเองได้ (ของที่ไม่มีในเมนู)
  autoPrint: true,       // กดบันทึกแล้วพิมพ์ป้ายทันที
  printStub: true,       // พิมพ์ใบรับฝากให้ลูกค้าต่อท้ายป้าย (ตัดแยก)
  requirePhone: false,   // บังคับใส่เบอร์โทร
  footer: 'เกินวันหมดอายุร้านขอสงวนสิทธิ์',
  printer: 'receipt'     // พิมพ์ออกเครื่องประเภทไหน
};

const clampInt = (v, min, max, dflt) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
};
const cleanText = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);

export function normalizeDepositSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const d = DEFAULT_DEPOSIT_SETTINGS;
  const amounts = Array.isArray(src.amounts)
    ? [...new Set(src.amounts.map(a => cleanText(a, 30)).filter(Boolean))].slice(0, 10)
    : [];
  const categories = Array.isArray(src.categories)
    ? [...new Set(src.categories.map(c => cleanText(c, 60)).filter(Boolean))].slice(0, 50)
    : null;
  return {
    days: clampInt(src.days, 1, 365, d.days),
    warnDays: clampInt(src.warnDays, 0, 60, d.warnDays),
    categories,
    amounts: amounts.length ? amounts : [...d.amounts],
    allowOther: src.allowOther === undefined ? d.allowOther : !!src.allowOther,
    autoPrint: src.autoPrint === undefined ? d.autoPrint : !!src.autoPrint,
    printStub: src.printStub === undefined ? d.printStub : !!src.printStub,
    requirePhone: !!src.requirePhone,
    footer: src.footer === undefined ? d.footer : cleanText(src.footer, 120),
    printer: DEPOSIT_PRINTER_TYPES.some(p => p.id === src.printer) ? src.printer : d.printer
  };
}

// วันที่แบบ YYYY-MM-DD (ไม่มีเวลา) — คิดเป็นวันล้วน ไม่ขึ้นกับเขตเวลาของเครื่อง
export const isYmd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))
  && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
export const addDaysYmd = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const daysBetween = (fromYmd, toYmd) => Math.round((Date.parse(`${toYmd}T00:00:00Z`) - Date.parse(`${fromYmd}T00:00:00Z`)) / 86400000);

// สถานะของรายการฝาก ณ วันนี้ (เวลาไทย): ok / near / expired / taken / removed · left = เหลืออีกกี่วัน (ติดลบ = เลยมาแล้ว)
export function depositState(dep, todayYmd, warnDays = DEFAULT_DEPOSIT_SETTINGS.warnDays) {
  if (!dep) return { state: 'removed', left: 0 };
  if (dep.status === 'taken') return { state: 'taken', left: 0 };
  if (dep.status === 'removed') return { state: 'removed', left: 0 };
  const left = isYmd(dep.expiryDate) && isYmd(todayYmd) ? daysBetween(todayYmd, dep.expiryDate) : 0;
  return { state: left < 0 ? 'expired' : left <= warnDays ? 'near' : 'ok', left };
}

// หมวดที่ให้เลือกชนิดเหล้า — ตั้งไว้ในหลังบ้าน หรือเดาจากชื่อหมวด
const LIQUOR_CATEGORY = /(เหล้า|วิสกี้|วิสกี|ไวน์|บรั่นดี|วอดก้า|รัม|จิน|whisk|liquor|spirit|wine|brandy|vodka|rum|gin)/i;
export function depositCategorySlugs(settings, categories = []) {
  const s = normalizeDepositSettings(settings);
  if (Array.isArray(s.categories)) return s.categories;
  return (categories || []).filter(c => c && LIQUOR_CATEGORY.test(`${c.name || ''} ${c.nameEn || ''}`)).map(c => String(c.slug || c.id || ''));
}
