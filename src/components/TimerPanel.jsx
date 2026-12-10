// ── หน้าขาย: รอบจับเวลาของโต๊ะที่เลือก (เมนูคิดค่าบริการตามเวลา) ──
// นาฬิกาเดิน · ค่าบริการตอนนี้ · พัก/เล่นต่อ · หยุดเวลา (ลงบิล) · แก้เวลาเริ่ม · พิมพ์บิลเปิดเวลาซ้ำ · ยกเลิก
import React, { useState } from 'react';
import { timedApi, useTick, printTimerTicket, notifyTimedChanged } from '../utils/timed';
import { chargeFor, chargeBreakdown, elapsedMs, fmtBaht, fmtClock, fmtMinutes, thaiHM } from '../utils/timePricing';

const btn = (bg, color, border) => ({
  flex: '1 1 auto', padding: '0.4rem 0.5rem', borderRadius: 9, border: `1.5px solid ${border}`, background: bg, color,
  fontWeight: 800, fontSize: '0.78rem', fontFamily: 'inherit', cursor: 'pointer', whiteSpace: 'nowrap'
});
const overlay = { position: 'fixed', inset: 0, background: 'rgba(20,20,20,0.55)', zIndex: 3000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' };
const sheet = { background: '#fff', color: '#141414', borderRadius: 16, width: 'min(420px, 100%)', padding: '1.1rem', boxShadow: '0 20px 50px rgba(0,0,0,0.3)', textAlign: 'left' };

// เวลา HH:MM (เวลาไทย) → epoch ms ของวันเดียวกับ ref (ถ้าเลยเวลาปัจจุบัน = เมื่อวาน)
function hmToMs(hm, now) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hm || '').trim());
  if (!m) return null;
  const bkk = new Date(now + 7 * 3600000);
  const d = Date.UTC(bkk.getUTCFullYear(), bkk.getUTCMonth(), bkk.getUTCDate(), Number(m[1]), Number(m[2])) - 7 * 3600000;
  return d > now ? d - 86400000 : d;
}

export default function TimerPanel({ sessions = [], offset = 0, lang = 'th', onStopped }) {
  const t = (th, en) => (lang === 'th' ? th : en);
  const tick = useTick(sessions.length > 0, 1000);
  const now = tick + offset;
  const [busy, setBusy] = useState('');
  const [stopFor, setStopFor] = useState(null);
  const [deduct, setDeduct] = useState(0);
  const [editFor, setEditFor] = useState(null);
  const [editHM, setEditHM] = useState('');

  if (!sessions.length) return null;

  const call = async (key, action, body, after) => {
    if (busy) return;
    setBusy(key);
    try {
      const res = await timedApi(action, body);
      notifyTimedChanged();
      if (after) await after(res);
    } catch (e) {
      alert(e.message);
    } finally { setBusy(''); }
  };

  const reprint = async (s) => {
    setBusy('print' + s.id);
    try {
      const r = await printTimerTicket(s);
      if (r && r.success === false) alert(r.error || t('พิมพ์ไม่สำเร็จ', 'Print failed'));
    } finally { setBusy(''); }
  };
  const cancel = (s) => {
    const reason = window.prompt(t(`ยกเลิกรอบจับเวลา "${s.menuName}" (ไม่ลงบิล)\nใส่เหตุผล:`, `Cancel timer "${s.menuName}" (not billed). Reason:`), '');
    if (reason == null) return;
    if (reason.trim().length < 2) { alert(t('กรุณาใส่เหตุผล', 'Please enter a reason')); return; }
    call('cancel' + s.id, 'cancelTimedSession', { id: s.id, reason: reason.trim() });
  };

  const stopping = stopFor && sessions.find(s => s.id === stopFor);
  const stopUsed = stopping ? elapsedMs(stopping, now) / 60000 : 0;
  const stopCalc = stopping ? chargeFor(Math.max(0, stopUsed - (Number(deduct) || 0)), stopping.pricing) : null;
  const editing = editFor && sessions.find(s => s.id === editFor);

  return (
    <div data-testid="pos-timers" style={{ marginBottom: '0.5rem' }}>
      <div className="pos2-sec-head">
        <span>⏱ {t('จับเวลา', 'Timers')} ({sessions.length})</span>
      </div>
      {sessions.map(s => {
        const ms = elapsedMs(s, now);
        const c = chargeFor(ms / 60000, s.pricing);
        const paused = s.status === 'paused';
        const left = c.nextAt != null ? Math.max(0, Math.ceil(c.nextAt - ms / 60000)) : null;
        return (
          <div key={s.id} className="pos2-line-item" style={{ borderColor: paused ? '#c8102e' : '#16a34a', background: paused ? '#fdf2f4' : '#f0fdf4', marginBottom: '0.4rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '0.5rem' }}>
              <b style={{ fontSize: '0.92rem' }}>{s.menuName}</b>
              <span style={{ fontSize: '0.72rem', fontWeight: 800, color: paused ? '#8e0b20' : '#15803d' }}>
                {paused ? `⏸ ${t('พักอยู่', 'Paused')}` : `● ${t('กำลังจับเวลา', 'Running')}`}
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '0.2rem 0' }}>
              <span style={{ fontFamily: 'ui-monospace, monospace', fontSize: '1.5rem', fontWeight: 800, letterSpacing: 1 }}>{fmtClock(ms)}</span>
              <span style={{ textAlign: 'right' }}>
                <b style={{ fontSize: '1.15rem', color: '#c8102e' }}>฿{fmtBaht(c.amount)}</b>
                <div style={{ fontSize: '0.7rem', color: '#5a5a5a' }}>{t('คิด', 'billed')} {fmtMinutes(c.billedMin)}</div>
              </span>
            </div>
            <div style={{ fontSize: '0.72rem', color: '#5a5a5a', marginBottom: '0.35rem' }}>
              {t('เริ่ม', 'Start')} {thaiHM(s.startedMs)}
              {s.pausedTotalMs >= 60000 ? ` · ${t('พักไป', 'paused')} ${fmtMinutes(s.pausedTotalMs / 60000)}` : ''}
              {!paused && left != null ? ` · ${t(`อีก ${left} นาที ขึ้นเป็น`, `in ${left} min →`)} ฿${fmtBaht(c.nextAmount)}` : ''}
            </div>
            <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
              {paused ? (
                <button style={btn('#dcfce7', '#15803d', '#16a34a')} disabled={!!busy} onClick={() => call('resume' + s.id, 'resumeTimedSession', { id: s.id })}>
                  ▶ {t('เล่นต่อ', 'Resume')}
                </button>
              ) : (
                <button style={btn('#fbe0e4', '#8e0b20', '#c8102e')} disabled={!!busy} onClick={() => call('pause' + s.id, 'pauseTimedSession', { id: s.id })}>
                  ⏸ {t('พัก', 'Pause')}
                </button>
              )}
              <button data-testid="timer-stop" style={btn('#fee2e2', '#b91c1c', '#dc2626')} disabled={!!busy} onClick={() => { setDeduct(0); setStopFor(s.id); }}>
                ⏹ {t('หยุดเวลา', 'Stop')}
              </button>
              <button style={btn('#fff', '#333333', '#d0d0d0')} disabled={!!busy} onClick={() => reprint(s)} title={t('พิมพ์บิลเปิดเวลาซ้ำ', 'Reprint start ticket')}>
                🖨 {t('บิล', 'Ticket')}
              </button>
              <button style={btn('#fff', '#333333', '#d0d0d0')} disabled={!!busy} onClick={() => { setEditHM(thaiHM(s.startedMs)); setEditFor(s.id); }} title={t('แก้เวลาเริ่ม', 'Edit start time')}>
                ✎
              </button>
              <button style={btn('#fff', '#7a7a7a', '#e4e4e4')} disabled={!!busy} onClick={() => cancel(s)} title={t('ยกเลิกรอบนี้ (ไม่ลงบิล)', 'Cancel (not billed)')}>
                ✕
              </button>
            </div>
          </div>
        );
      })}

      {stopping && (
        <div style={overlay} onClick={() => setStopFor(null)}>
          <div style={sheet} onClick={e => e.stopPropagation()}>
            <h3 style={{ margin: '0 0 0.5rem' }}>⏹ {t('หยุดเวลา', 'Stop timer')} · {stopping.menuName}</h3>
            <div style={{ fontSize: '0.88rem', color: '#454545', lineHeight: 1.7 }}>
              {t('โต๊ะ', 'Table')} {stopping.tableNumber} · {thaiHM(stopping.startedMs)}–{thaiHM(now)}<br />
              {t('ใช้ไป', 'Used')} <b>{fmtMinutes(stopUsed)}</b>
              {stopping.pausedTotalMs >= 60000 ? ` (${t('ไม่นับที่พัก', 'excl. pause')} ${fmtMinutes(stopping.pausedTotalMs / 60000)})` : ''}
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', margin: '0.6rem 0', fontSize: '0.88rem' }}>
              {t('ลดเวลาให้ลูกค้า', 'Deduct')}
              <input type="number" min="0" value={deduct} onChange={e => setDeduct(e.target.value)} style={{ width: 80, padding: '0.3rem', borderRadius: 8, border: '1px solid #d0d0d0' }} />
              {t('นาที', 'min')}
            </label>
            <div style={{ border: '1px solid #e4e4e4', borderRadius: 12, padding: '0.6rem 0.75rem', background: '#f8f8f8', fontSize: '0.86rem' }}>
              {chargeBreakdown(stopCalc.billedMin, stopping.pricing).map((p, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between' }}><span>{p.label}</span><b>฿{fmtBaht(p.amount)}</b></div>
              ))}
              <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid #e4e4e4', marginTop: 4, paddingTop: 4, fontSize: '1.05rem' }}>
                <b>{t('ค่าบริการ', 'Charge')} ({fmtMinutes(stopCalc.billedMin)})</b><b style={{ color: '#c8102e' }}>฿{fmtBaht(stopCalc.amount)}</b>
              </div>
            </div>
            <div style={{ fontSize: '0.75rem', color: '#5a5a5a', margin: '0.5rem 0 0.75rem' }}>
              {t('ยืนยันแล้วค่าบริการจะเข้าบิลของโต๊ะนี้ — ชำระพร้อมรายการอื่นได้เลย', 'The charge is added to this table’s bill.')}
            </div>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button style={btn('#fff', '#333333', '#d0d0d0')} onClick={() => setStopFor(null)}>{t('กลับ', 'Back')}</button>
              <button data-testid="timer-stop-confirm" style={{ ...btn('#dc2626', '#fff', '#dc2626'), fontSize: '0.95rem', padding: '0.6rem' }} disabled={!!busy}
                onClick={() => call('stop' + stopping.id, 'stopTimedSession', { id: stopping.id, deductMin: Number(deduct) || 0 }, async () => { setStopFor(null); if (onStopped) await onStopped(); })}>
                {busy ? t('กำลังบันทึก…', 'Saving…') : t(`หยุดและลงบิล ฿${fmtBaht(stopCalc.amount)}`, `Stop & bill ฿${fmtBaht(stopCalc.amount)}`)}
              </button>
            </div>
          </div>
        </div>
      )}

      {editing && (
        <div style={overlay} onClick={() => setEditFor(null)}>
          <div style={sheet} onClick={e => e.stopPropagation()}>
            <h3 style={{ margin: '0 0 0.5rem' }}>✎ {t('แก้เวลาเริ่ม', 'Edit start time')} · {editing.menuName}</h3>
            <div style={{ fontSize: '0.82rem', color: '#5a5a5a', marginBottom: '0.5rem' }}>
              {t('เช่น ลูกค้ามาก่อนแต่ลืมกดเปิด — ย้อนได้ไม่เกิน 12 ชม.', 'e.g. the customer started earlier — up to 12 h back')}
            </div>
            <input type="time" value={editHM} onChange={e => setEditHM(e.target.value)} style={{ fontSize: '1.3rem', padding: '0.4rem', borderRadius: 8, border: '1px solid #d0d0d0', width: '100%' }} />
            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
              <button style={btn('#fff', '#333333', '#d0d0d0')} onClick={() => setEditFor(null)}>{t('กลับ', 'Back')}</button>
              <button style={{ ...btn('#141414', '#fff', '#141414'), padding: '0.6rem' }} disabled={!!busy}
                onClick={() => {
                  const ms = hmToMs(editHM, now);
                  if (!ms) { alert(t('เวลาไม่ถูกต้อง', 'Invalid time')); return; }
                  call('edit' + editing.id, 'adjustTimedStart', { id: editing.id, startedMs: ms }, () => setEditFor(null));
                }}>
                {t('บันทึก', 'Save')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
