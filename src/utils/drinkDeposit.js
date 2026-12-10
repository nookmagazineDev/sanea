// ── ฝากเครื่องดื่ม: เรียก API + วันที่แบบไทย + พิมพ์ป้ายแปะขวด ──
import { API_URL } from './api';
import { getPrinterByType, getReceiptPrinter, getQueuePrinter } from './printerRouting';
import { sendPrintJob, getReceiptHeader } from './printServer';
import { normalizeDepositSettings } from './drinkDepositRules';

export * from './drinkDepositRules';

const parse = async (res) => {
  const json = await res.json().catch(() => null);
  if (!json) throw new Error(`เซิร์ฟเวอร์ตอบกลับผิดรูปแบบ (HTTP ${res.status})`);
  if (json.success === false) throw new Error(json.error || 'ทำรายการไม่สำเร็จ');
  return json;
};

export const depositGet = async (action, params = {}) => {
  const qs = new URLSearchParams({ action });
  Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') qs.set(k, String(v)); });
  return parse(await fetch(`${API_URL}?${qs.toString()}`));
};

export const depositPost = async (action, body = {}) =>
  parse(await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ action, ...body }) }));

// ── วันที่ ──
const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
// '2026-12-10' → '10 ธ.ค. 69'
export const thaiShortDate = (ymd) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  if (!m) return '';
  return `${Number(m[3])} ${TH_MONTHS[Number(m[2]) - 1]} ${String(Number(m[1]) + 543).slice(-2)}`;
};
export const thaiTodayYmd = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
export const thaiClock = (isoStr) => {
  try {
    const d = new Date(String(isoStr).replace(' ', 'T') + (/[zZ]|[+-]\d{2}:?\d{2}$/.test(String(isoStr)) ? '' : 'Z'));
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Bangkok' });
  } catch { return ''; }
};

// ป้ายสถานะ: { text, tone } — tone: ok / near / expired / taken / removed
export const stateBadge = (dep) => {
  if (!dep) return { text: '', tone: 'ok' };
  if (dep.state === 'taken') return { text: 'เบิกแล้ว', tone: 'taken' };
  if (dep.state === 'removed') return { text: 'ลบแล้ว', tone: 'removed' };
  if (dep.state === 'expired') return { text: `หมดอายุ ${-dep.daysLeft} วัน`, tone: 'expired' };
  if (dep.daysLeft === 0) return { text: 'หมดอายุวันนี้', tone: 'near' };
  return { text: `เหลือ ${dep.daysLeft} วัน`, tone: dep.state === 'near' ? 'near' : 'ok' };
};

// ── พิมพ์ป้ายแปะขวด (Print Server 1.23.0 ขึ้นไป) ──
export const depositPrinter = (settings) => {
  const s = normalizeDepositSettings(settings);
  if (s.printer === 'queue') return getQueuePrinter();
  if (s.printer === 'bar') return getPrinterByType('bar') || getReceiptPrinter();
  return getReceiptPrinter();
};

const olderThan = (v, want) => {
  const a = String(v || '').split('.').map(n => parseInt(n, 10) || 0);
  const b = want.split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) { if ((a[i] || 0) !== b[i]) return (a[i] || 0) < b[i]; }
  return false;
};

export async function printDepositLabel(dep, settings) {
  const s = normalizeDepositSettings(settings);
  const printer = depositPrinter(s);
  if (!printer) return { success: false, error: 'ยังไม่ได้ตั้งค่าเครื่องพิมพ์ใบเสร็จ — ไปที่ หลังบ้าน > เครื่องพิมพ์' };
  const header = getReceiptHeader() || {};
  const res = await sendPrintJob({
    ip: printer.ip,
    printerType: 'deposit',
    orderData: {
      header,
      orderNumber: dep.no,
      deposit: {
        no: dep.no, name: dep.name, phone: dep.phone, liquor: dep.liquor, amount: dep.amount, bottles: dep.bottles,
        depositTh: thaiShortDate(dep.depositDate), expiryTh: thaiShortDate(dep.expiryDate),
        timeTh: dep.createdAt ? thaiClock(dep.createdAt) : '', staff: dep.staff, footer: s.footer, stub: s.printStub
      }
    }
  });
  // Print Server รุ่นก่อน 1.23.0 ไม่รู้จักป้ายนี้ (พิมพ์ออกเป็นใบว่าง) — บอกให้อัปเดต
  if (res && res.success && res.serverVersion && olderThan(res.serverVersion, '1.23.0')) {
    return { ...res, success: false, error: `Print Server ในร้านเป็นรุ่น ${res.serverVersion} ยังพิมพ์ป้ายฝากเครื่องดื่มไม่ได้ — อัปเดตเป็น 1.23.0 ขึ้นไป (หลังบ้าน › เครื่องพิมพ์ › ดาวน์โหลด Print Server)` };
  }
  return res;
}
