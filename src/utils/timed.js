// ── หน้าขาย: เมนูคิดค่าบริการตามเวลา (api/_lib/timed.js) ──
// ดึงรอบที่จับเวลาอยู่ · เริ่ม/พัก/หยุด · พิมพ์บิลเปิดเวลาพร้อม QR ให้ลูกค้าสแกนดูเวลาที่ใช้ไป
import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { API_URL } from './api';
import { getReceiptPrinter } from './printerRouting';
import { sendPrintJob, getReceiptHeader } from './printServer';
import { normalizeTimePricing, BLOCK_MIN, fmtBaht, fmtMinutes } from './timePricing';

export const TIMED_EVENT = 'timed_sessions_changed';
export const notifyTimedChanged = () => { if (typeof window !== 'undefined') window.dispatchEvent(new Event(TIMED_EVENT)); };

export async function timedApi(action, body = {}) {
  let res;
  try {
    res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ action, ...body }) });
  } catch {
    throw new Error('ส่งไม่ถึงเซิร์ฟเวอร์ — เน็ตหลุด หรือ API ไม่ทำงาน');
  }
  const json = await res.json().catch(() => null);
  if (!json || json.success === false) {
    const msg = (json && json.error) || `เซิร์ฟเวอร์ตอบกลับผิดรูปแบบ (HTTP ${res.status})`;
    throw new Error(/Unknown action/i.test(msg) ? 'API ยังเป็นรุ่นเก่า — รัน update-all.bat ที่เครื่อง API ก่อน' : msg);
  }
  return json;
}

// รอบที่กำลังจับเวลา/พักของสาขา — { sessions, offset (เวลาเซิร์ฟเวอร์ − เวลาเครื่องนี้), refresh }
// เวลาเดินคิดจากนาฬิกาเซิร์ฟเวอร์ เครื่องหน้าร้านตั้งเวลาผิดก็ยังตรง
export function useTimedSessions(branchId, { pollMs = 20000, enabled = true } = {}) {
  const [sessions, setSessions] = useState([]);
  const [offset, setOffset] = useState(0);
  const seq = useRef(0);
  const refresh = useCallback(async () => {
    if (!enabled) return;
    const my = ++seq.current;
    try {
      const qs = new URLSearchParams({ action: 'getTimedSessions' });
      if (branchId) qs.set('branch', branchId);
      const sent = Date.now();
      const res = await fetch(`${API_URL}?${qs}`);
      const json = await res.json().catch(() => null);
      if (my !== seq.current || !json || json.success === false) return;
      const got = Date.now();
      if (Number(json.now)) setOffset(Number(json.now) - Math.round((sent + got) / 2));
      setSessions(Array.isArray(json.sessions) ? json.sessions : []);
    } catch { /* เน็ตหลุดชั่วคราว — ใช้ข้อมูลเดิม */ }
  }, [branchId, enabled]);
  useEffect(() => {
    if (!enabled) return undefined;
    const first = setTimeout(refresh, 0);
    const onChange = () => { setTimeout(refresh, 300); };
    window.addEventListener(TIMED_EVENT, onChange);
    const timer = pollMs > 0 ? setInterval(refresh, pollMs) : null;
    return () => { clearTimeout(first); window.removeEventListener(TIMED_EVENT, onChange); if (timer) clearInterval(timer); };
  }, [refresh, enabled, pollMs]);
  return { sessions, setSessions, offset, refresh };
}

// รอบที่ยังจับเวลาอยู่ของโต๊ะหนึ่ง (กันปิดบิลทั้งที่ยังไม่หยุดเวลา) — API รุ่นเก่า/เน็ตหลุด = ถือว่าไม่มี
export async function fetchTableTimers(branchId, tableNumber, sameTable) {
  try {
    const qs = new URLSearchParams({ action: 'getTimedSessions' });
    if (branchId) qs.set('branch', branchId);
    const json = await (await fetch(`${API_URL}?${qs}`)).json();
    if (!json || json.success === false || !Array.isArray(json.sessions)) return [];
    return json.sessions.filter(s => sameTable(s.tableNumber, tableNumber));
  } catch { return []; }
}

// นาฬิกาที่เดินทุกวินาที (ใช้เฉพาะตอนมีรอบจับเวลา)
export function useTick(on, ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return undefined;
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [on, ms]);
  return now;
}

export const timerStatusUrl = (id) => `${window.location.origin}/timer?t=${encodeURIComponent(id)}`;

// อัตราค่าบริการเป็นบรรทัด ๆ (พิมพ์ในบิล / โชว์ในหน้าลูกค้า)
export function priceLines(cfg) {
  const c = normalizeTimePricing(cfg);
  if (!c) return [];
  const out = c.steps.map(s => `${fmtMinutes(s.min)} ... ฿${fmtBaht(s.price)}`);
  if (c.extra > 0) out.push(c.steps.length ? `เกินจากนั้น +฿${fmtBaht(c.extra)} / ${BLOCK_MIN} นาที` : `฿${fmtBaht(c.extra)} / ${BLOCK_MIN} นาที`);
  if (c.minMinutes > 0) out.push(`คิดขั้นต่ำ ${fmtMinutes(c.minMinutes)}`);
  if (c.grace > 0) out.push(`ผ่อนผัน ${c.grace} นาที`);
  return out;
}

// พิมพ์บิลเปิดเวลา (เครื่องใบเสร็จ) — พิมพ์ไม่ออกไม่กระทบการจับเวลา
export async function printTimerTicket(session) {
  const printer = getReceiptPrinter();
  if (!printer) return { success: false, error: 'ยังไม่ได้ตั้งค่าเครื่องพิมพ์ใบเสร็จ — ไปที่ หลังบ้าน > เครื่องพิมพ์' };
  const header = getReceiptHeader() || {};
  let qr = null;
  try {
    const url = timerStatusUrl(session.id);
    const image = await QRCode.toDataURL(url, { width: Number(header.paper) === 58 ? 200 : 240, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
    qr = { image, url };
  } catch { /* พิมพ์บิลได้แม้ไม่มี QR */ }
  return sendPrintJob({
    ip: printer.ip,
    printerType: 'timer',
    orderData: {
      header,
      timer: { menuName: session.menuName, tableNumber: session.tableNumber, startedMs: session.startedMs, priceLines: priceLines(session.pricing), qr }
    }
  });
}
