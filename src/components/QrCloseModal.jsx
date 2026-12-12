import React, { useState } from 'react';
import { X } from 'lucide-react';
import { API_URL } from '../utils/api';
import { zonesOf, tablesOnly } from '../utils/tableZones';

// ── หน้าขาย › เพิ่มเติม › ปิดรับออเดอร์ QR ──
// ปิดชั่วคราวตอนร้านยุ่ง/ครัวไม่ทัน/ใกล้ปิดร้าน — ลูกค้าที่สแกน QR เห็นข้อความ "ปิดรับออเดอร์ชั่วคราว กรุณาสั่งกับพนักงาน"
// บันทึกทันทีที่แตะ (เฉพาะสาขานี้) · ข้ามวันยังปิดอยู่จนกว่าจะกดเปิด · ลูกค้าที่อยู่หน้า QR ชำระเงินแล้วจ่ายต่อได้
// state = { table, takeaway, tables: [ชื่อโต๊ะ] } | null (เปิดรับปกติ)
// tables = ผังเต็มของสาขา (มีแถวโซน) — โซนประเภทเดลิเวอรี่ไม่มี QR
const qrTablesOf = (tables) => {
  const zones = zonesOf(tables);
  return tablesOnly(tables).filter(t => t && t.active !== false && String(t.name || '').trim()
    && ((zones.find(z => z.id === String(t.zone || 'DineIn')) || {}).kind !== 'delivery'));
};

export default function QrCloseModal({ state, tables = [], branchName = '', lang = 'th', onChanged, onClose }) {
  const t = (th, en) => (lang === 'th' ? th : en);
  const cur = { table: !!(state && state.table), takeaway: !!(state && state.takeaway), tables: (state && Array.isArray(state.tables)) ? state.tables.map(String) : [] };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const list = qrTablesOf(tables);

  const save = async (next) => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const res = await fetch(API_URL, {
        method: 'POST', headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ action: 'setKioskClosed', table: next.table, takeaway: next.takeaway, tables: next.tables })
      });
      const json = await res.json().catch(() => null);
      if (!json || json.success !== true) {
        throw new Error(json && /Unknown action/i.test(json.error || '')
          ? 'API ที่เครื่อง SQL ยังเป็นรุ่นเก่า — รัน update-all.bat ก่อน'
          : (json && json.error) || 'บันทึกไม่สำเร็จ');
      }
      onChanged && onChanged(json.kioskClosed || null);
    } catch (e) {
      setError(String(e.message || e));
    }
    setBusy(false);
  };

  const toggleTable = (name) => {
    const has = cur.tables.includes(name);
    save({ ...cur, tables: has ? cur.tables.filter(x => x !== name) : [...cur.tables, name] });
  };

  const row = ({ testid, icon, title, sub, closed, onToggle }) => (
    <div key={testid} style={{ display: 'flex', alignItems: 'center', gap: '0.9rem', border: `1.5px solid ${closed ? '#fca5a5' : '#e4e4e4'}`, background: closed ? '#fef2f2' : '#fff', borderRadius: 14, padding: '0.85rem 1rem' }}>
      <span style={{ fontSize: '1.6rem' }} aria-hidden="true">{icon}</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 900, fontSize: '1rem', color: closed ? '#991b1b' : '#141414' }}>{title}</div>
        <div style={{ fontSize: '0.8rem', color: '#5a5a5a', marginTop: 2 }}>{sub}</div>
      </div>
      <button data-testid={testid} aria-pressed={closed} disabled={busy} onClick={onToggle}
        style={{ minWidth: 132, padding: '0.6rem 0.9rem', borderRadius: 999, border: 'none', cursor: busy ? 'wait' : 'pointer', fontFamily: 'inherit', fontWeight: 900, fontSize: '0.9rem',
          background: closed ? '#dc2626' : '#16a34a', color: '#fff', opacity: busy ? 0.6 : 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
        <span style={{ width: 10, height: 10, borderRadius: 999, background: '#fff', opacity: 0.9 }} />
        {closed ? t('ปิดอยู่ · กดเปิด', 'Closed · open') : t('เปิดรับอยู่ · กดปิด', 'Open · close')}
      </button>
    </div>
  );

  return (
    <div onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: 'fixed', inset: 0, background: 'rgba(20,20,20,0.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
      <div data-testid="qrclose-modal" style={{ background: '#fff', borderRadius: 18, width: 'min(720px, 100%)', maxHeight: 'min(760px, 94vh)', display: 'flex', flexDirection: 'column', boxShadow: '0 24px 60px rgba(0,0,0,0.25)', overflow: 'hidden' }}>
        <div style={{ padding: '1rem 1.2rem 0.7rem', borderBottom: '1px solid #e4e4e4', display: 'flex', alignItems: 'flex-start', gap: '0.8rem' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: '1.2rem', fontWeight: 900, color: '#141414' }}>
              📵 {t('ปิดรับออเดอร์ QR', 'Pause QR ordering')}
              {branchName && <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#5a5a5a' }}> · {branchName}</span>}
            </div>
            <div style={{ fontSize: '0.8rem', color: '#5a5a5a', marginTop: 2 }}>
              {t('ร้านยุ่ง ครัวไม่ทัน หรือใกล้ปิดร้าน → ปิดไว้ชั่วคราว ลูกค้าที่สแกน QR จะเห็นข้อความให้สั่งกับพนักงาน',
                'Customers who scan the QR will be asked to order with staff.')}
            </div>
          </div>
          <button onClick={onClose} aria-label={t('ปิด', 'Close')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#7a7a7a', padding: 4 }}><X size={22} /></button>
        </div>

        <div style={{ padding: '1rem 1.2rem', display: 'flex', flexDirection: 'column', gap: '0.7rem', overflowY: 'auto', flex: 1 }}>
          {row({ testid: 'qrclose-table', icon: '🪑', closed: cur.table,
            title: t('QR สั่งที่โต๊ะ — ทุกโต๊ะ', 'Table QR — all tables'),
            sub: t('QR ที่ติดบนโต๊ะทุกตัวของสาขานี้', 'Every table QR in this branch'),
            onToggle: () => save({ ...cur, table: !cur.table }) })}
          {row({ testid: 'qrclose-takeaway', icon: '🛍️', closed: cur.takeaway,
            title: t('QR สั่งกลับบ้าน', 'Take-away QR'),
            sub: t('ป้าย QR ที่เคาน์เตอร์ (สั่งแล้วรอเรียกเลขบิล)', 'Counter QR sign'),
            onToggle: () => save({ ...cur, takeaway: !cur.takeaway }) })}

          {list.length > 0 && (
            <div style={{ border: '1.5px solid #e4e4e4', borderRadius: 14, padding: '0.85rem 1rem', opacity: cur.table ? 0.55 : 1 }}>
              <div style={{ fontWeight: 900, fontSize: '0.95rem' }}>{t('ปิดเฉพาะบางโต๊ะ', 'Close some tables only')}</div>
              <div style={{ fontSize: '0.8rem', color: '#5a5a5a', margin: '2px 0 0.65rem' }}>
                {cur.table
                  ? t('ตอนนี้ปิดทุกโต๊ะอยู่ — เปิด "QR สั่งที่โต๊ะ" ก่อนถึงจะเลือกรายโต๊ะได้', 'All tables are closed')
                  : t('แตะโต๊ะที่จะปิด (เช่น โต๊ะที่สั่งกับพนักงานแล้ว / โต๊ะจอง) · แตะอีกครั้งเพื่อเปิด', 'Tap a table to close its QR')}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(88px, 1fr))', gap: '0.5rem' }}>
                {list.map(tb => {
                  const name = String(tb.name).trim();
                  const off = cur.table || cur.tables.includes(name);
                  return (
                    <button key={name} data-testid={`qrclose-t-${name}`} aria-pressed={off} disabled={busy || cur.table} onClick={() => toggleTable(name)}
                      style={{ padding: '0.55rem 0.3rem', borderRadius: 12, fontFamily: 'inherit', fontWeight: 800, fontSize: '0.88rem', cursor: busy || cur.table ? 'default' : 'pointer',
                        border: `1.5px solid ${off ? '#fca5a5' : '#e4e4e4'}`, background: off ? '#fef2f2' : '#fff', color: off ? '#991b1b' : '#141414', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                      <span>{/^\d+$/.test(name) ? t(`โต๊ะ ${name}`, `Table ${name}`) : name}</span>
                      <span style={{ fontSize: '0.7rem', fontWeight: 800, color: off ? '#dc2626' : '#16a34a' }}>{off ? t('ปิด QR', 'Closed') : t('เปิด', 'Open')}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {error && (
            <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', borderRadius: 10, padding: '0.5rem 0.8rem', fontSize: '0.84rem', fontWeight: 700 }}>⚠️ {error}</div>
          )}
        </div>

        <div style={{ padding: '0.7rem 1.2rem', borderTop: '1px solid #e4e4e4', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.8rem', fontSize: '0.78rem', color: '#5a5a5a' }}>
          <span>{t('บันทึกทันทีที่แตะ · เฉพาะสาขานี้ · ข้ามวันยังปิดอยู่จนกว่าจะกดเปิด · ลูกค้าที่อยู่หน้าโอนเงินแล้วจ่ายต่อได้', 'Saved on tap · this branch only · stays closed until reopened')}</span>
          <button onClick={onClose} style={{ background: '#141414', color: '#fff', fontWeight: 800, padding: '0.5rem 1.4rem', borderRadius: 10, fontSize: '0.88rem', border: 'none', cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }}>{t('เสร็จ', 'Done')}</button>
        </div>
      </div>
    </div>
  );
}
