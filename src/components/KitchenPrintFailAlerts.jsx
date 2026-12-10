import React, { useState, useEffect, useCallback } from 'react';
import { API_URL } from '../utils/api';
import { sendPrintJob } from '../utils/printServer';

// ── ใบครัวที่ Print Server พิมพ์อัตโนมัติไม่ออก (ลองครบ 3 รอบแล้ว) → แถบแดงด้านบนของหน้าขาย ──
// เช่น เครื่องครัวกระดาษหมด/หลุดวงแลน ตอนลูกค้าสั่ง SET A → เครื่องดื่มออกที่บาร์ แต่ของทอดไม่ออกที่ครัว
// "พิมพ์ใหม่" = ส่งเฉพาะใบที่ไม่ออกไปที่เครื่องเดิม (ผ่าน Print Server / คิวงานพิมพ์ เหมือนการพิมพ์อื่นของหน้าขาย)
// ทุกเครื่องหน้าขายของสาขาเห็นชุดเดียวกัน — เครื่องไหนพิมพ์ใหม่สำเร็จหรือกดปิด เครื่องอื่นหายในรอบดึงถัดไป
const POLL_MS = 15000;

const clock = (iso) => {
  try { return new Date(iso).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }) + ' น.'; }
  catch { return ''; }
};

export default function KitchenPrintFailAlerts({ branchId }) {
  const [fails, setFails] = useState([]);
  const [busy, setBusy] = useState({});      // id → true ระหว่างพิมพ์ใหม่
  const [errors, setErrors] = useState({});  // id → ข้อความพิมพ์ใหม่ไม่สำเร็จ

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}?action=getKitchenPrintFails&branch=${encodeURIComponent(branchId || '')}`);
      const data = await res.json();
      if (data && data.success && Array.isArray(data.fails)) setFails(data.fails);
    } catch { /* เน็ตสะดุด — ลองรอบหน้า */ }
  }, [branchId]);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(load, POLL_MS);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [load]);

  const dismiss = async (id) => {
    setFails(prev => prev.filter(f => f.id !== id));
    try {
      await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ action: 'dismissKitchenPrintFail', branchId, id }) });
    } catch { /* รอบหน้าจะโผล่อีก กดปิดใหม่ได้ */ }
  };

  const reprint = async (f) => {
    setBusy(b => ({ ...b, [f.id]: true }));
    setErrors(e => ({ ...e, [f.id]: '' }));
    const failed = [];
    for (const t of f.tickets || []) {
      const res = await sendPrintJob({ ip: t.ip, printerType: 'kitchen', orderData: t.orderData }).catch(err => ({ success: false, error: err.message }));
      if (!res || !res.success) failed.push(`${t.printer}: ${(res && res.error) || 'พิมพ์ไม่สำเร็จ'}`);
    }
    setBusy(b => ({ ...b, [f.id]: false }));
    if (failed.length) setErrors(e => ({ ...e, [f.id]: failed.join(' · ') }));
    else dismiss(f.id);
  };

  if (!fails.length) return null;
  return (
    <div data-testid="kitchen-fail-alerts" role="alert"
      style={{ position: 'fixed', top: 10, left: '50%', transform: 'translateX(-50%)', zIndex: 950, width: 'min(560px, calc(100vw - 24px))', display: 'flex', flexDirection: 'column', gap: 6, fontFamily: 'inherit' }}>
      {fails.map(f => (
        <div key={f.id} data-testid="kitchen-fail-row"
          style={{ background: '#fef2f2', border: '2px solid #ef4444', borderRadius: 12, padding: '10px 12px', boxShadow: '0 10px 28px rgba(0,0,0,0.18)', display: 'flex', gap: 10, alignItems: 'flex-start' }}>
          <div style={{ fontSize: '1.4rem', lineHeight: 1 }} aria-hidden="true">🖨️</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 900, color: '#b91c1c', fontSize: '0.95rem' }}>
              ใบครัวบิล {f.orderNumber} พิมพ์ไม่ออก <span style={{ fontWeight: 600, color: '#991b1b', fontSize: '0.78rem' }}>{clock(f.at)}</span>
            </div>
            {(f.tickets || []).map((t, i) => (
              <div key={i} style={{ color: '#7f1d1d', fontSize: '0.82rem', lineHeight: 1.45 }}>
                <b>{t.printer}</b>: {(t.items || []).join(', ')}
              </div>
            ))}
            <div style={{ color: '#991b1b', fontSize: '0.74rem', marginTop: 2 }}>
              {errors[f.id] ? `พิมพ์ใหม่ไม่สำเร็จ — ${errors[f.id]}` : 'เช็กกระดาษ/ฝา/สายแลนของเครื่องพิมพ์ แล้วกดพิมพ์ใหม่ (ใบอื่นของบิลนี้ออกไปแล้ว)'}
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flexShrink: 0 }}>
            <button type="button" onClick={() => reprint(f)} disabled={!!busy[f.id]} data-testid="kitchen-fail-reprint"
              style={{ border: 'none', borderRadius: 9, padding: '8px 12px', fontWeight: 800, color: '#fff', background: busy[f.id] ? '#fca5a5' : '#dc2626', cursor: busy[f.id] ? 'default' : 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }}>
              {busy[f.id] ? 'กำลังพิมพ์…' : 'พิมพ์ใหม่'}
            </button>
            <button type="button" onClick={() => dismiss(f.id)} data-testid="kitchen-fail-dismiss"
              style={{ border: '1px solid #fecaca', borderRadius: 9, padding: '6px 12px', fontWeight: 700, color: '#991b1b', background: '#fff', cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }}>
              ทำแล้ว · ปิด
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
