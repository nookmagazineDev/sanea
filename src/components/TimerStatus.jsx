import Wordmark from './Wordmark';
import React, { useEffect, useState } from 'react';
import { timedApi, useTick, priceLines } from '../utils/timed';
import { chargeFor, elapsedMs, fmtBaht, fmtClock, fmtMinutes, thaiHM } from '../utils/timePricing';
import { LOGO_WIDE } from '../utils/banner';

// ── ลูกค้าสแกน QR บนบิลเปิดเวลา · /timer?t=<token> ──
// ใช้ไปแล้วกี่นาที · ค่าบริการตอนนี้ · อีกกี่นาทีราคาขึ้น — นาฬิกาเดินทุกวินาที ดึงสถานะใหม่ทุก 15 วินาที
const POLL_MS = 15000;

export default function TimerStatus({ token = '', nameOf = () => '' }) {
  const [data, setData] = useState(null);
  const [offset, setOffset] = useState(0);
  const [err, setErr] = useState('');

  useEffect(() => {
    let stop = false;
    const poll = async () => {
      try {
        const sent = Date.now();
        const r = await timedApi('timedStatus', { token });
        if (stop) return;
        if (Number(r.now)) setOffset(Number(r.now) - Math.round((sent + Date.now()) / 2));
        setData(r.session); setErr('');
      } catch (e) { if (!stop) setErr(e.message); }
    };
    poll();
    const id = setInterval(poll, POLL_MS);
    return () => { stop = true; clearInterval(id); };
  }, [token]);

  const s = data;
  const running = !!s && s.status === 'running';
  const tick = useTick(running, 1000);
  const now = tick + offset;

  let body = null;
  if (s) {
    const ms = elapsedMs(s, now);
    const stopped = s.status === 'stopped';
    const c = stopped
      ? { billedMin: Number(s.billedMin) || 0, amount: Number(s.amount) || 0, nextAt: null }
      : chargeFor(ms / 60000, s.pricing);
    const left = !stopped && c.nextAt != null ? Math.max(0, Math.ceil(c.nextAt - ms / 60000)) : null;
    const look = {
      running: { bg: '#f0fdf4', color: '#15803d', title: '● กำลังจับเวลา' },
      paused: { bg: '#fdf2f4', color: '#8e0b20', title: '⏸ พักเวลาอยู่ — ไม่คิดเวลาช่วงนี้' },
      stopped: { bg: '#f1f1f1', color: '#333333', title: '✓ หยุดเวลาแล้ว' },
      cancelled: { bg: '#fef2f2', color: '#b91c1c', title: 'รอบนี้ถูกยกเลิก' }
    }[s.status] || { bg: '#f1f1f1', color: '#333333', title: s.status };
    body = (
      <>
        <div style={{ fontSize: '1.15rem', fontWeight: 900, marginTop: '0.8rem' }}>{s.menuName}</div>
        <div style={{ fontWeight: 700, color: '#454545' }}>โต๊ะ {s.tableNumber} · เริ่ม {thaiHM(s.startedMs)} น.{stopped && s.endedMs ? ` – ${thaiHM(s.endedMs)} น.` : ''}</div>
        <div style={{ background: look.bg, color: look.color, borderRadius: 14, padding: '0.6rem', marginTop: '0.9rem', fontWeight: 800 }}>{look.title}</div>
        {s.status !== 'cancelled' && (
          <>
            <div style={{ fontSize: '0.85rem', color: '#5a5a5a', fontWeight: 700, marginTop: '1rem' }}>ใช้ไปแล้ว</div>
            <div data-testid="timer-clock" style={{ fontSize: '3.2rem', fontWeight: 900, fontFamily: 'ui-monospace, monospace', lineHeight: 1.1 }}>{fmtClock(ms)}</div>
            <div style={{ fontWeight: 800, color: '#333333' }}>{fmtMinutes(ms / 60000)}</div>
            {Number(s.pausedTotalMs) >= 60000 && <div style={{ fontSize: '0.8rem', color: '#5a5a5a' }}>ไม่นับช่วงพัก {fmtMinutes(Number(s.pausedTotalMs) / 60000)}</div>}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', border: '1px solid #e4e4e4', borderRadius: 14, padding: '0.75rem 0.9rem', marginTop: '1rem', textAlign: 'left' }}>
              <div>
                <div style={{ fontSize: '0.8rem', color: '#5a5a5a', fontWeight: 700 }}>{stopped ? 'ค่าบริการ' : 'ค่าบริการตอนนี้'}</div>
                <div style={{ fontSize: '0.8rem', color: '#5a5a5a' }}>คิด {fmtMinutes(c.billedMin)}{stopped && Number(s.deductMin) > 0 ? ` (ลดให้ ${fmtMinutes(s.deductMin)})` : ''}</div>
              </div>
              <div style={{ fontSize: '1.8rem', fontWeight: 900, color: '#c8102e' }}>฿{fmtBaht(c.amount)}</div>
            </div>
            {left != null && s.status === 'running' && (
              <div style={{ fontSize: '0.85rem', color: '#454545', marginTop: '0.5rem' }}>อีก {left} นาที ค่าบริการขึ้นเป็น ฿{fmtBaht(c.nextAmount)}</div>
            )}
            <div style={{ fontSize: '0.78rem', color: '#5a5a5a', marginTop: '0.9rem', textAlign: 'left', background: '#f8f8f8', borderRadius: 12, padding: '0.6rem 0.75rem' }}>
              <b>อัตราค่าบริการ</b>
              {priceLines(s.pricing).map((l, i) => <div key={i}>{l}</div>)}
            </div>
          </>
        )}
        <div style={{ fontSize: '0.78rem', color: '#7a7a7a', marginTop: '0.9rem' }}>
          {stopped ? 'ชำระเงินที่เคาน์เตอร์ · ขอบคุณที่ใช้บริการ' : 'ชำระเงินที่เคาน์เตอร์เมื่อเลิกใช้บริการ · ยอดจริงตามที่พนักงานหยุดเวลา'}
        </div>
      </>
    );
  }

  return (
    <div style={{ minHeight: '100vh', background: '#f8f8f8', fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', boxSizing: 'border-box' }}>
      <div style={{ width: '100%', maxWidth: 380, background: '#fff', borderRadius: 22, padding: '1.4rem 1.2rem', textAlign: 'center', boxShadow: '0 10px 30px rgba(0,0,0,0.08)', color: '#141414' }}>
        <div style={{ textAlign: 'center', margin: '0 auto 0.3rem' }}><Wordmark size={34} /></div>
        <div style={{ fontWeight: 800, color: '#454545', fontSize: '0.92rem' }}>{(s && nameOf(s.branchId)) || 'เวลาใช้บริการ'}</div>
        {err && <div style={{ color: '#b91c1c', fontWeight: 700, marginTop: '1rem' }}>{err}</div>}
        {!s && !err && <div style={{ color: '#5a5a5a', marginTop: '1rem' }}>กำลังโหลด…</div>}
        {body}
      </div>
    </div>
  );
}
