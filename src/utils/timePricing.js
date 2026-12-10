// ── เมนูคิดค่าบริการตามเวลา (เช่น Simulator Bay / เลนไดร์ฟ / โปรสอน) ──
// ใช้ร่วมกันทั้งหน้าเว็บและเซิร์ฟเวอร์ (api/_lib/timed.js) — คิดเงินสูตรเดียวกันเสมอ
//
// ตั้งค่าเก็บในคอลัมน์ Menu.timePricing (JSON):
//   { steps: [{ min: 15, price: 150 }, { min: 30, price: 280 }, ...]   ราคารวมของแต่ละช่วง (ทีละ 15 นาที ไม่ต้องเท่ากัน)
//     extra: 125      เกินช่วงสุดท้าย คิดเพิ่มต่อทุก 15 นาที
//     grace: 5        ผ่อนผัน (นาที): เกินช่วงไม่ถึงเท่านี้ ไม่คิดช่วงถัดไป
//     minMinutes: 30  คิดขั้นต่ำ (นาที) }
// null / ไม่มี steps และ extra = เมนูนี้ไม่ได้คิดตามเวลา

export const BLOCK_MIN = 15;
// ค่าเริ่มต้นตอนเปลี่ยนเมนูเป็นแบบคิดตามเวลา (ในหน้าแก้ไขเมนู)
export const DEFAULT_TIME_PRICING = { steps: [{ min: 15, price: '' }], extra: '', grace: 0, minMinutes: 0 };

const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };

// ทำค่าที่ตั้งให้อยู่ในรูปที่ใช้คำนวณได้ — ช่วงเรียงตามนาที ปัดเป็นทีละ 15 นาที ไม่ซ้ำ
export function normalizeTimePricing(cfg) {
  if (!cfg || typeof cfg !== 'object') return null;
  const seen = new Set();
  const steps = (Array.isArray(cfg.steps) ? cfg.steps : [])
    .map(s => ({ min: Math.round(num(s && s.min) / BLOCK_MIN) * BLOCK_MIN, price: Math.max(0, num(s && s.price, NaN)) }))
    .filter(s => s.min > 0 && Number.isFinite(s.price) && !seen.has(s.min) && seen.add(s.min))
    .sort((a, b) => a.min - b.min);
  const extra = Math.max(0, num(cfg.extra));
  if (!steps.length && !extra) return null;
  return {
    steps,
    extra,
    grace: Math.min(14, Math.max(0, Math.floor(num(cfg.grace)))),
    minMinutes: Math.max(0, Math.round(num(cfg.minMinutes) / BLOCK_MIN) * BLOCK_MIN)
  };
}

export const isTimedMenu = (item) => !!(item && normalizeTimePricing(item.timePricing));

// ราคาของการใช้งาน billedMin นาที (ทวีคูณของ 15) — ช่วงที่ตั้งไว้ใช้ราคานั้นตรง ๆ
// ไม่มีช่วงนั้น = ราคาช่วงที่ตั้งไว้ล่าสุดก่อนหน้า + ราคาเพิ่มต่อ 15 นาทีที่เหลือ
export function priceForMinutes(billedMin, cfg) {
  const c = normalizeTimePricing(cfg);
  if (!c || billedMin <= 0) return 0;
  let base = 0; let baseMin = 0;
  for (const s of c.steps) { if (s.min <= billedMin) { base = s.price; baseMin = s.min; } }
  return base + ((billedMin - baseMin) / BLOCK_MIN) * c.extra;
}

// ใช้ไป usedMin นาที (ทศนิยมได้) → คิดกี่นาที เท่าไร และอีกกี่นาทีราคาขึ้น
export function chargeFor(usedMin, cfg) {
  const c = normalizeTimePricing(cfg);
  const used = Math.max(0, num(usedMin));
  if (!c) return { usedMin: used, billedMin: 0, amount: 0, nextAt: null, nextAmount: null };
  const billable = Math.max(used, c.minMinutes);
  const blocks = Math.max(1, Math.ceil((billable - c.grace) / BLOCK_MIN));
  const billedMin = blocks * BLOCK_MIN;
  const amount = round2(priceForMinutes(billedMin, c));
  // ราคาขึ้นเมื่อใช้เกิน billedMin + ผ่อนผัน
  const nextAt = billedMin + c.grace;
  return { usedMin: used, billedMin, amount, nextAt, nextAmount: round2(priceForMinutes(billedMin + BLOCK_MIN, c)) };
}

// แจกแจงราคาให้ลูกค้าดู เช่น [{ label: '60 นาทีแรก', amount: 500 }, { label: '+ 15 นาที × 1', amount: 125 }]
export function chargeBreakdown(billedMin, cfg) {
  const c = normalizeTimePricing(cfg);
  if (!c || billedMin <= 0) return [];
  let base = null;
  for (const s of c.steps) if (s.min <= billedMin) base = s;
  const out = [];
  if (base) out.push({ label: `${fmtMinutes(base.min)}แรก`, amount: base.price });
  const rest = (billedMin - (base ? base.min : 0)) / BLOCK_MIN;
  if (rest > 0) out.push({ label: `+ ${BLOCK_MIN} นาที × ${rest}`, amount: round2(rest * c.extra) });
  return out;
}

// ราคาเริ่มต้นสำหรับโชว์บนการ์ด (15 นาทีแรก / ขั้นต่ำ)
export function startPrice(cfg) {
  const c = normalizeTimePricing(cfg);
  if (!c) return 0;
  return chargeFor(0, c).amount;
}
export function perBlockLabel(cfg) {
  const c = normalizeTimePricing(cfg);
  if (!c) return '';
  const first = c.steps.find(s => s.min === BLOCK_MIN);
  const v = first ? first.price : c.extra;
  return `฿${fmtBaht(v)} / ${BLOCK_MIN} นาที`;
}

// เวลาที่ใช้ไปของรอบ (มิลลิวินาที) — หักช่วงที่พัก
export function elapsedMs(s, now = Date.now()) {
  if (!s) return 0;
  const end = s.endedMs || (s.status === 'paused' && s.pausedAtMs ? s.pausedAtMs : now);
  return Math.max(0, end - num(s.startedMs) - num(s.pausedTotalMs));
}

export const round2 = (n) => Math.round(num(n) * 100) / 100;
export const fmtBaht = (n) => num(n).toLocaleString('th-TH', { maximumFractionDigits: 2 });

// 67 → "1 ชม. 7 นาที" · 45 → "45 นาที" · 60 → "1 ชม."
export function fmtMinutes(min) {
  const m = Math.max(0, Math.floor(num(min)));
  const h = Math.floor(m / 60); const r = m % 60;
  if (!h) return `${r} นาที`;
  return r ? `${h} ชม. ${r} นาที` : `${h} ชม.`;
}
// นาฬิกา 1:07:42
export function fmtClock(ms) {
  const t = Math.max(0, Math.floor(num(ms) / 1000));
  const h = Math.floor(t / 3600); const m = Math.floor((t % 3600) / 60); const s = t % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
// เวลาไทย HH:MM ของ epoch ms
export function thaiHM(ms) {
  if (!ms) return '-';
  return new Date(num(ms)).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Bangkok' });
}

// บรรทัดรายละเอียดที่ลงบิล/ใบเสร็จ เช่น "⏱ 13:20–14:27 · ใช้ 1 ชม. 7 นาที · คิด 75 นาที"
export function timedOptionText({ startedMs, endedMs, usedMin, billedMin, deductMin = 0, pausedTotalMs = 0 }) {
  const parts = [`⏱ ${thaiHM(startedMs)}–${thaiHM(endedMs)}`, `ใช้ ${fmtMinutes(usedMin)}`];
  if (num(pausedTotalMs) >= 60000) parts.push(`พัก ${fmtMinutes(num(pausedTotalMs) / 60000)}`);
  if (num(deductMin) > 0) parts.push(`ลด ${fmtMinutes(deductMin)}`);
  parts.push(`คิด ${fmtMinutes(billedMin)}`);
  return parts.join(' · ');
}
