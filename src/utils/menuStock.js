// ── สต็อกของเมนู (เมนู = วัตถุดิบในตัว · api/_lib/menuStock.js) ──
// หน้าขายและหลังบ้านใช้ร่วมกัน: ดึงคงเหลือของสาขา · สถานะ · ป้าย
import { useCallback, useEffect, useRef, useState } from 'react';
import { API_URL } from './api';

// มีการขาย/ปรับสต็อก → หน้าอื่นในเครื่องเดียวกันดึงยอดใหม่ทันที
export const MENU_STOCK_EVENT = 'menu_stock_changed';
export const notifyMenuStockChanged = () => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(MENU_STOCK_EVENT));
};

export const DEFAULT_MIN_STOCK = 5;
export const MENU_UNITS = ['ชิ้น', 'ขวด', 'กระป๋อง', 'ซอง', 'ถุง', 'กล่อง', 'แพ็ค', 'คู่', 'แก้ว', 'ที่'];

// UNSET = เปิดนับสต็อกแล้วแต่ยังไม่ได้ตั้งยอด (ขายได้ ไม่ตัด) · null = เมนูนี้ไม่นับสต็อก
export const STOCK_STATUS = {
  OK:    { th: 'ปกติ',          en: 'In stock',  cls: 'ok' },
  LOW:   { th: 'ใกล้หมด',       en: 'Low',       cls: 'low' },
  OUT:   { th: 'หมด',           en: 'Out',       cls: 'out' },
  UNSET: { th: 'ยังไม่ตั้งสต็อก', en: 'Not set',   cls: 'unset' }
};

export const fmtQty = (n) => {
  const v = Number(n);
  if (!Number.isFinite(v)) return '-';
  return v.toLocaleString('th-TH', { maximumFractionDigits: 2 });
};

// POST ที่อ่านผลได้ (ไม่ใช่ no-cors) — ผิดพลาดโยน Error ข้อความภาษาไทย
export async function postJson(action, body = {}) {
  let res;
  try {
    res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ action, ...body }) });
  } catch {
    throw new Error('ส่งไม่ถึงเซิร์ฟเวอร์ — เน็ตหลุด หรือ API ไม่ทำงาน');
  }
  const json = await res.json().catch(() => null);
  if (!json || json.success === false || json.error) {
    const msg = (json && json.error) || `เซิร์ฟเวอร์ตอบกลับผิดรูปแบบ (HTTP ${res.status})`;
    throw new Error(/Unknown action/i.test(msg) ? 'API ยังเป็นรุ่นเก่า — รัน update-all.bat ที่เครื่อง API ก่อน' : msg);
  }
  return json;
}

export async function fetchMenuStock(branchId) {
  const qs = new URLSearchParams({ action: 'getMenuStock' });
  if (branchId) qs.set('branch', branchId);
  const res = await fetch(`${API_URL}?${qs}`);
  const json = await res.json().catch(() => null);
  if (!json || json.success === false) throw new Error((json && json.error) || 'ดึงสต็อกไม่ได้');
  return json.items || {};
}

// คงเหลือของเมนูทุกตัวในสาขา — { items: { [menuId]: { current, min, unit, status, tracked } }, loaded, error, refresh }
// pollMs = ดึงซ้ำทุกกี่มิลลิวินาที (0 = ไม่ดึงซ้ำ) · ฟัง MENU_STOCK_EVENT ด้วย
export function useMenuStock(branchId, { pollMs = 30000, enabled = true } = {}) {
  const [items, setItems] = useState({});
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const seq = useRef(0);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    const my = ++seq.current;
    try {
      const next = await fetchMenuStock(branchId);
      if (my !== seq.current) return;
      setItems(next); setLoaded(true); setError('');
    } catch (e) {
      if (my !== seq.current) return;
      setError(e.message || String(e));
    }
  }, [branchId, enabled]);

  useEffect(() => {
    if (!enabled) return undefined;
    const first = setTimeout(refresh, 0);
    // ตัดสต็อกทำหลังปิดบิล (ส่งแบบไม่รอ) — หน่วงนิดให้เซิร์ฟเวอร์บันทึกก่อน
    const onChange = () => { setTimeout(refresh, 1200); };
    window.addEventListener(MENU_STOCK_EVENT, onChange);
    const timer = pollMs > 0 ? setInterval(refresh, pollMs) : null;
    return () => { clearTimeout(first); window.removeEventListener(MENU_STOCK_EVENT, onChange); if (timer) clearInterval(timer); };
  }, [refresh, enabled, pollMs]);

  return { items, loaded, error, refresh, setItems };
}

// เดาหมวด/หน่วยจากชื่อสินค้า (ไฟล์ชีทไม่มีหมวด) — ผู้ใช้แก้ได้ในหน้าตรวจก่อนนำเข้า
const CATEGORY_RULES = [
  { name: 'อาหาร',        unit: 'ซอง', re: /มาม่า|ไวไว|ยำยำ|bread|ขนมปัง|แซนด์วิช|sandwich/i },
  { name: 'เบียร์ / สุรา',  unit: 'ขวด', re: /เบียร์|beer|ไฮเนเก้น|heineken|โคโรน่า|corona|สเมอร์นอฟ|smirnoff|ไวน์|wine|รีเจนซี่|regency|ลีโอ|leo|ช้าง|chang|เหล้า|วิสกี้|whisky/i },
  { name: 'ของใช้กอล์ฟ',   unit: 'ชิ้น', re: /ถุงมือ|ถุงเท้า|glove|sock|ลูกกอล์ฟ|ball|tee|patch|ครีม|cream|กันแดด|sun|madecassoside|johnie|johine/i },
  { name: 'ขนม',          unit: 'ซอง', re: /คอนเน่|ทวิตตี้|ปาปริก้า|ป๊อกกี้|pocky|ฟริงเกอร์|สาหร่าย|เถ้าแก่น้อย|สแน็คแจ็ค|เลย์|lay|โดริโทส|doritos|โปเต้|ฮานามิ|waffle|วาฟเฟิล|ขนม|snack|ช็อก/i }
];
export function guessCategory(name) {
  const n = String(name || '');
  const hit = CATEGORY_RULES.find(r => r.re.test(n));
  return hit ? { category: hit.name, unit: hit.unit } : { category: 'เครื่องดื่ม', unit: 'ขวด' };
}

// ไม่มีราคาในชีทแต่มีตัวเลขในชื่อ (เช่น "ถุงมือ 350 บาท") → เสนอเป็นราคา ให้ผู้ใช้กดยืนยันเอง
export function priceHintFromName(name) {
  const m = String(name || '').match(/(\d{2,5})\s*(บาท|฿)?\s*$/);
  if (!m) return null;
  // ตัวเลขที่เป็นขนาด (500 มล., 25 กรัม, 700 ml) ไม่ใช่ราคา
  if (/\d\s*(มล|ml|กรัม|g|ลิตร|l)\b/i.test(name)) return null;
  const v = Number(m[1]);
  return v > 0 ? v : null;
}
