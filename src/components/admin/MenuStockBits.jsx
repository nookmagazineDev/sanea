// ชิ้นส่วนสต็อกของเมนูที่หน้า "จัดการเมนู" และ "ตั้ง / ปรับสต็อกเมนู" ใช้ร่วมกัน
import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { STOCK_STATUS, fmtQty, notifyMenuStockChanged, postJson } from '../../utils/menuStock';
import './menuStock.css';

export const StockBadge = ({ status, lang = 'th' }) => {
  const s = STOCK_STATUS[status];
  if (!s) return null;
  return <span className={`ms-badge ${s.cls}`}>● {lang === 'th' ? s.th : s.en}</span>;
};

// คงเหลือ + แถบ — info = แถวจาก getMenuStock (ไม่มี = เมนูนี้ไม่นับสต็อก)
export const StockCell = ({ info, lang = 'th' }) => {
  if (!info) return <span className="ms-muted">{lang === 'th' ? 'ไม่นับสต็อก' : 'Not tracked'}</span>;
  if (info.status === 'UNSET') return <span className="ms-muted">{lang === 'th' ? 'ยังไม่ตั้ง' : 'Not set'}</span>;
  const cls = info.status === 'OUT' ? 'out' : info.status === 'LOW' ? 'low' : '';
  const scale = Math.max(info.min * 4, 20);
  const pct = Math.max(4, Math.min(100, (Math.max(0, info.current) / scale) * 100));
  return (
    <div className="ms-stock">
      <span><b className={cls}>{fmtQty(info.current)}</b> <span className="ms-muted">{info.unit}</span></span>
      <span className={`ms-bar ${cls}`}><i style={{ width: `${pct}%` }} /></span>
    </div>
  );
};

export const KpiCards = ({ counts, filter, setFilter, lang = 'th' }) => {
  const th = lang === 'th';
  const card = (key, cls, label, value, extra) => (
    <button type="button" className={`ms-kpi ${cls} ${filter === key ? 'active' : ''}`} onClick={() => setFilter(filter === key ? '' : key)}>
      <small>{label}</small><b>{value}</b>{extra}
    </button>
  );
  return (
    <div className="ms-kpis">
      {card('', '', th ? 'เมนูที่เปิดขาย' : 'Menus on sale', counts.active, null)}
      {card('low', 'low', th ? 'ใกล้หมด (เหลือ ≤ ขั้นต่ำ)' : 'Low stock', counts.low, null)}
      {card('out', 'out', th ? 'หมดแล้ว · ปิดขายอัตโนมัติ' : 'Out of stock', counts.out, null)}
      {card('unset', '', th ? 'ยังไม่ตั้งสต็อก' : 'Stock not set', counts.unset, null)}
      {card('unpriced', 'np', th ? 'ยังไม่ตั้งราคา (ปิดขายไว้)' : 'No price (hidden)', counts.unpriced, null)}
    </div>
  );
};

// ช่องตัวเลขแก้ในตาราง — Enter หรือคลิกออกแล้วบันทึก · Esc ยกเลิก
export const InlineNumber = ({ value, onSave, placeholder = '', hint = null, title, width }) => {
  const shown = value === null || value === undefined ? '' : String(value);
  const [text, setText] = useState(shown);
  const [state, setState] = useState(''); // '' | saving | saved | err
  useEffect(() => { setText(shown); }, [shown]);
  const commit = async () => {
    const t = text.trim();
    if (t === shown) return;
    if (t !== '' && (!Number.isFinite(Number(t)) || Number(t) < 0)) { setState('err'); return; }
    setState('saving');
    try { await onSave(t === '' ? null : Number(t)); setState('saved'); setTimeout(() => setState(''), 1500); }
    catch (e) { setState('err'); alert(e.message || e); setText(shown); }
  };
  return (
    <input
      className={`ms-inline ${!shown && !text ? (hint != null ? 'hint' : 'empty') : ''} ${state}`}
      style={width ? { width } : undefined}
      inputMode="decimal"
      value={text}
      placeholder={hint != null ? `${hint} ?` : placeholder}
      title={title || (hint != null ? 'ราคาที่เดาจากชื่อสินค้า — พิมพ์ยืนยันแล้วกด Enter' : undefined)}
      disabled={state === 'saving'}
      onChange={e => { setText(e.target.value); setState(''); }}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
        if (e.key === 'Escape') { setText(shown); setState(''); }
      }}
      onBlur={commit}
    />
  );
};

const ADJUST_MODES = [
  { id: 'set',   th: 'นับใหม่ (ตั้งเป็น)', sub: 'นับของจริงแล้วกรอกยอด ระบบตั้งให้ตรง' },
  { id: 'add',   th: 'รับเข้า (+)',       sub: 'ของมาส่ง บวกเพิ่มจากยอดเดิม' },
  { id: 'waste', th: 'ตัดออก / เสีย (−)',  sub: 'แตก หมดอายุ แจกฟรี · ลงเป็น WASTE' }
];

export const ModePicker = ({ mode, setMode }) => (
  <div className="ms-modes">
    {ADJUST_MODES.map(m => (
      <button key={m.id} type="button" className={`ms-mode ${mode === m.id ? 'on' : ''}`} onClick={() => setMode(m.id)}>
        <span className="dot" /><span><b>{m.th}</b><small>{m.sub}</small></span>
      </button>
    ))}
  </div>
);

// ปรับสต็อกของเมนูเดียว (ปุ่ม "± สต็อก" ในหน้าจัดการเมนู)
export const StockAdjustModal = ({ item, info, branchId, branchName, userName, lang = 'th', onClose, onDone }) => {
  const [mode, setMode] = useState(info && info.status !== 'UNSET' ? 'add' : 'set');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const unit = (info && info.unit) || 'ชิ้น';
  const current = info && info.status !== 'UNSET' ? Number(info.current) || 0 : 0;
  const n = Number(qty);
  const valid = qty.trim() !== '' && Number.isFinite(n) && n >= 0 && (mode === 'set' || n > 0);
  const after = !valid ? null : mode === 'set' ? n : mode === 'add' ? current + n : current - n;

  const save = async () => {
    if (!valid) return;
    setBusy(true); setErr('');
    try {
      const r = await postJson('adjustMenuStock', { branchId, mode, staff: userName, note, items: [{ menuId: item.id, qty: n }] });
      notifyMenuStockChanged();
      onDone && onDone(r);
      onClose();
    } catch (e) { setErr(e.message || String(e)); }
    setBusy(false);
  };

  return (
    <div className="admin-modal-overlay" onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="admin-modal" style={{ maxWidth: 620 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1rem' }}>
          <div>
            <h2 style={{ margin: 0 }}>± {lang === 'th' ? 'ปรับสต็อก' : 'Adjust stock'}: {item.name}</h2>
            <div className="ms-muted">
              {branchName ? `🏠 ${branchName} · ` : ''}{lang === 'th' ? 'คงเหลือตอนนี้' : 'Now'}: {info && info.status !== 'UNSET' ? <b style={{ color: '#141414' }}>{fmtQty(current)} {unit}</b> : (lang === 'th' ? 'ยังไม่ตั้งสต็อก' : 'not set')}
            </div>
          </div>
          <button type="button" style={{ background: 'none', border: 'none', cursor: 'pointer' }} onClick={onClose}><X size={22} /></button>
        </div>
        <ModePicker mode={mode} setMode={setMode} />
        <div className="ms-grid3">
          <div className="admin-form-group" style={{ margin: 0 }}>
            <label>{mode === 'set' ? 'ยอดที่นับได้' : 'จำนวน'} ({unit})</label>
            <input autoFocus inputMode="decimal" value={qty} onChange={e => setQty(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') save(); }} />
          </div>
          <div className="admin-form-group" style={{ margin: 0, gridColumn: 'span 2' }}>
            <label>หมายเหตุ (ไม่บังคับ)</label>
            <input value={note} onChange={e => setNote(e.target.value)} placeholder={mode === 'waste' ? 'เช่น ขวดแตก / หมดอายุ' : mode === 'add' ? 'เช่น รับของจากร้านส่ง' : 'เช่น นับสต็อกเปิดระบบ'} />
          </div>
        </div>
        {after !== null && (
          <div className={after < 0 ? 'ms-warn' : 'ms-info'} style={{ marginTop: '0.8rem' }}>
            {lang === 'th' ? 'หลังบันทึกจะเหลือ' : 'After saving'}: <b>{fmtQty(after)} {unit}</b>
            {info && info.min > 0 && after <= info.min && after > 0 ? ` · ต่ำกว่าขั้นต่ำ (${fmtQty(info.min)}) จะขึ้น "ใกล้หมด"` : ''}
            {after <= 0 ? ' · เมนูนี้จะปิดขายอัตโนมัติ' : ''}
          </div>
        )}
        {err && <div className="ms-warn" style={{ marginTop: '0.8rem' }}>❌ {err}</div>}
        <div className="ms-foot">
          <button type="button" className="admin-btn secondary" onClick={onClose} disabled={busy}>ยกเลิก</button>
          <button type="button" className="admin-btn" onClick={save} disabled={!valid || busy}>{busy ? 'กำลังบันทึก…' : 'บันทึก'}</button>
        </div>
      </div>
    </div>
  );
};
