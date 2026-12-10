import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Wine, X, Printer, Search, Check, Trash2, Minus, Plus } from 'lucide-react';
import {
  depositGet, depositPost, printDepositLabel, thaiShortDate, thaiTodayYmd, stateBadge,
  normalizeDepositSettings, depositCategorySlugs, addDaysYmd
} from '../utils/drinkDeposit';

// ── หน้า POS > ปุ่ม "ฝากเครื่องดื่ม" (ถัดจากปุ่มคิว) ──
// ซ้าย: รับฝากใหม่ · กลาง: ตัวอย่างป้ายแปะขวด · ขวา: รายการที่ฝากไว้ (ค้นหา / เบิก / พิมพ์ซ้ำ / ลบ)
// menu, categories = เมนูของร้าน (ชนิดเหล้าดึงจากหมวดที่ตั้งในหลังบ้าน) · can(key) = สิทธิ์ของผู้ใช้
const FILTERS = [['active', 'ฝากอยู่'], ['near', 'ใกล้หมดอายุ'], ['expired', 'หมดอายุ'], ['history', 'เบิก / ลบแล้ว']];
const OTHER = '__other__';
const TONE = {
  ok: { border: '1.5px solid #141414', background: '#fff', color: '#141414' },
  near: { border: '1.5px solid #f59e0b', background: '#fbbf24', color: '#141414' },
  expired: { border: '1.5px solid #c8102e', background: '#c8102e', color: '#fff' },
  taken: { border: '1.5px solid #e5e5e5', background: '#e5e5e5', color: '#454545' },
  removed: { border: '1.5px solid #e5e5e5', background: '#f4f4f4', color: '#8a8a8a' }
};

const btn = (bg, color = '#fff', extra = {}) => ({
  border: 'none', background: bg, color, borderRadius: 10, padding: '0.5rem 0.8rem', fontWeight: 800, fontFamily: 'inherit',
  cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5, fontSize: '0.88rem', whiteSpace: 'nowrap', minHeight: 40, ...extra
});
const chip = (on, extra = {}) => ({
  border: `1.5px solid ${on ? '#c8102e' : '#d4d4d4'}`, background: on ? '#c8102e' : '#fff', color: on ? '#fff' : '#141414',
  borderRadius: 999, padding: '0.4rem 0.8rem', fontWeight: on ? 800 : 600, fontFamily: 'inherit', cursor: 'pointer', fontSize: '0.86rem', minHeight: 38, ...extra
});
const seg = (on) => ({
  border: `1.5px solid ${on ? '#141414' : '#d4d4d4'}`, background: on ? '#141414' : '#fff', color: on ? '#fff' : '#141414',
  borderRadius: 10, padding: '0.45rem 0.75rem', fontWeight: on ? 800 : 600, fontFamily: 'inherit', cursor: 'pointer', fontSize: '0.9rem', minHeight: 40
});
const input = { width: '100%', boxSizing: 'border-box', minHeight: 44, border: '1.5px solid #d4d4d4', borderRadius: 10, padding: '0 0.75rem', fontFamily: 'inherit', fontSize: '1rem', color: '#141414', background: '#fff' };
const label = { fontSize: '0.8rem', fontWeight: 700, color: '#454545', marginBottom: 4, display: 'block' };

export default function DrinkDepositPanel({ branchId = '', menu = [], categories = [], itemInCategory, can = () => true, onClose, onCounts }) {
  const [data, setData] = useState(null);        // { settings, deposits, counts, today }
  const [history, setHistory] = useState(null);  // รายการเบิก/ลบแล้ว (โหลดเมื่อเปิดแท็บ)
  const [found, setFound] = useState(null);      // ผลค้นหาจากเซิร์ฟเวอร์ (ทุกสถานะ)
  const [err, setErr] = useState('');
  const [filter, setFilter] = useState('active');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState(null);      // { type: ok|error, msg, retry }
  const [confirm, setConfirm] = useState(null);  // { dep, mode: take|remove, reason }
  const [preview, setPreview] = useState(null);  // รายการที่เพิ่งบันทึก/พิมพ์ซ้ำ (แสดงแทนฟอร์ม)
  const [form, setForm] = useState({ name: '', phone: '', liquor: '', menuId: '', other: '', amount: '', bottles: 1, date: thaiTodayYmd() });

  const settings = useMemo(() => normalizeDepositSettings(data && data.settings), [data]);
  const today = (data && data.today) || thaiTodayYmd();

  const load = useCallback(async () => {
    try {
      const res = await depositGet('getDrinkDeposits', { branch: branchId });
      setData(res); setErr('');
      if (onCounts) onCounts(res.counts);
    } catch (e) { setErr(e.message); }
  }, [branchId, onCounts]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  // ค้นหา: พิมพ์แล้วหยุด 0.35 วิ ค้นจากเซิร์ฟเวอร์ (รวมที่เบิก/ลบแล้ว)
  useEffect(() => {
    const term = q.trim();
    if (!term) { const t = setTimeout(() => setFound(null), 0); return () => clearTimeout(t); }
    let stop = false;
    const t = setTimeout(() => {
      depositGet('getDrinkDeposits', { branch: branchId, q: term }).then(r => { if (!stop) setFound(r.deposits || []); }).catch(e => { if (!stop) setErr(e.message); });
    }, 350);
    return () => { stop = true; clearTimeout(t); };
  }, [q, branchId]);

  useEffect(() => {
    if (filter !== 'history') return undefined;
    let stop = false;
    depositGet('getDrinkDeposits', { branch: branchId, view: 'history' }).then(r => { if (!stop) setHistory(r.deposits || []); }).catch(e => { if (!stop) setErr(e.message); });
    return () => { stop = true; };
  }, [filter, branchId, data]);

  // ชนิดเหล้า = เมนูในหมวดที่ตั้งไว้ (ชื่อไม่ซ้ำ เรียงตามราคา)
  const liquors = useMemo(() => {
    const slugs = new Set(depositCategorySlugs(settings, categories));
    const inCat = (m) => (itemInCategory ? [...slugs].some(s => itemInCategory(m, s)) : slugs.has(String(m.category || '')));
    const seen = new Set();
    return (menu || []).filter(m => m && m.name && inCat(m))
      .sort((a, b) => (Number(a.price) || 0) - (Number(b.price) || 0))
      .filter(m => { const k = String(m.name).trim(); if (seen.has(k)) return false; seen.add(k); return true; })
      .map(m => ({ id: String(m.id || ''), name: String(m.name).trim() }));
  }, [menu, categories, settings, itemInCategory]);

  const amount = form.amount || settings.amounts[Math.min(2, settings.amounts.length - 1)] || settings.amounts[0];
  const liquorName = form.liquor === OTHER ? form.other.trim() : form.liquor;
  const expiry = /^\d{4}-\d{2}-\d{2}$/.test(form.date) ? addDaysYmd(form.date, settings.days) : '';
  const setF = (patch) => { setForm(f => ({ ...f, ...patch })); setPreview(null); };

  const flash = (type, msg, extra = {}) => {
    setToast({ type, msg, ...extra });
    if (type === 'ok') setTimeout(() => setToast(cur => (cur && cur.msg === msg ? null : cur)), 6000);
  };

  const doPrint = async (dep, s = settings) => {
    const pr = await printDepositLabel(dep, s);
    if (!pr || !pr.success) flash('error', `พิมพ์ป้าย ${dep.no} ไม่สำเร็จ: ${(pr && pr.error) || 'ไม่ทราบสาเหตุ'}`, { retry: dep });
    return pr;
  };

  const save = async (print) => {
    if (busy) return;
    const name = form.name.trim();
    if (!name) return flash('error', 'กรุณาใส่ชื่อลูกค้า');
    if (settings.requirePhone && form.phone.replace(/\D/g, '').length < 9) return flash('error', 'กรุณาใส่เบอร์โทรลูกค้า');
    if (!liquorName) return flash('error', form.liquor === OTHER ? 'กรุณาพิมพ์ชื่อเหล้า' : 'กรุณาเลือกชนิดเหล้า');
    if (form.date > today) return flash('error', 'วันที่ฝากเป็นวันในอนาคตไม่ได้');
    setBusy(true);
    try {
      const res = await depositPost('createDrinkDeposit', {
        branchId, name, phone: form.phone.trim(), liquor: liquorName, menuId: form.liquor === OTHER ? '' : form.menuId,
        amount, bottles: form.bottles, depositDate: form.date, print: !!print
      });
      const dep = res.deposit;
      setForm(f => ({ ...f, name: '', phone: '', bottles: 1, other: '' }));
      setPreview(dep);
      setFilter('active'); setQ('');
      load();
      if (print) {
        flash('ok', `บันทึก ${dep.no} แล้ว · กำลังพิมพ์ป้ายแปะขวด…`);
        const pr = await doPrint(dep, res.settings || settings);
        if (pr && pr.success) flash('ok', `บันทึก ${dep.no} แล้ว · พิมพ์ป้ายแปะขวดแล้ว`);
      } else {
        flash('ok', `บันทึก ${dep.no} แล้ว (ยังไม่พิมพ์ป้าย — กด "พิมพ์ซ้ำ" ที่รายการได้)`);
      }
    } catch (e) { flash('error', e.message); }
    setBusy(false);
  };

  const reprint = async (dep) => {
    try {
      const res = await depositPost('reprintDrinkDeposit', { branchId, id: dep.id });
      setPreview(res.deposit);
      const pr = await doPrint(res.deposit, res.settings || settings);
      if (pr && pr.success) flash('ok', `พิมพ์ป้าย ${dep.no} ซ้ำแล้ว`);
    } catch (e) { flash('error', e.message); }
  };

  const runConfirm = async () => {
    if (!confirm || busy) return;
    const { dep, mode } = confirm;
    if (mode === 'remove' && !String(confirm.reason || '').trim()) return flash('error', 'กรุณาใส่เหตุผลที่ลบ');
    setBusy(true);
    try {
      if (mode === 'take') {
        await depositPost('takeDrinkDeposit', { branchId, id: dep.id });
        flash('ok', `เบิก ${dep.no} ให้ ${dep.name} แล้ว`);
      } else {
        await depositPost('removeDrinkDeposit', { branchId, id: dep.id, reason: confirm.reason });
        flash('ok', `ลบ ${dep.no} ออกแล้ว`);
      }
      setConfirm(null);
      setFound(null); setQ('');
      load();
    } catch (e) { flash('error', e.message); }
    setBusy(false);
  };

  const active = (data && data.deposits) || [];
  const rows = q.trim()
    ? (found || [])
    : filter === 'history' ? (history || [])
      : filter === 'near' ? active.filter(d => d.state === 'near')
        : filter === 'expired' ? active.filter(d => d.state === 'expired')
          : active;
  const counts = (data && data.counts) || { active: 0, near: 0, expired: 0 };
  const canExpired = can('pos.depositExpired');

  const pv = preview || {
    no: 'D-____', name: form.name.trim() || 'ชื่อลูกค้า', phone: form.phone.trim(), liquor: liquorName || 'ชนิดเหล้า',
    amount, bottles: form.bottles, depositDate: form.date, expiryDate: expiry
  };

  const row = (d) => {
    const b = stateBadge(d);
    const isConfirm = confirm && confirm.dep.id === d.id;
    return (
      <div key={d.id} style={{ border: '1.5px solid #ececec', borderRadius: 12, padding: '0.6rem 0.75rem', background: '#fff' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 220px', minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
              <b style={{ fontSize: '0.98rem' }}>{d.no}</b>
              <span style={{ fontWeight: 700 }}>{d.name}</span>
              {d.phone && <span style={{ fontSize: '0.82rem', color: '#5a5a5a' }}>{d.phone}</span>}
            </div>
            <div style={{ fontSize: '0.88rem', color: '#333' }}>{d.liquor} · {d.amount} × {d.bottles}</div>
            <div style={{ fontSize: '0.8rem', color: '#5a5a5a' }}>
              ฝาก {thaiShortDate(d.depositDate)} · หมด {thaiShortDate(d.expiryDate)}{d.staff ? ` · รับโดย ${d.staff}` : ''}
              {d.state === 'taken' && d.takenBy ? ` · เบิกโดย ${d.takenBy}` : ''}
              {d.state === 'removed' ? ` · ลบโดย ${d.removedBy || '-'}${d.removeReason ? ` (${d.removeReason})` : ''}` : ''}
            </div>
          </div>
          <span style={{ ...TONE[b.tone], borderRadius: 999, padding: '0.2rem 0.65rem', fontSize: '0.76rem', fontWeight: 800, whiteSpace: 'nowrap' }}>{b.text}</span>
          {d.status === 'active' && !isConfirm && (
            <div style={{ display: 'flex', gap: 6 }}>
              <button style={btn('#fff', '#141414', { border: '1.5px solid #d4d4d4' })} onClick={() => reprint(d)} title="พิมพ์ป้ายซ้ำ"><Printer size={15} /> พิมพ์ซ้ำ</button>
              <button style={btn('#c8102e')} onClick={() => setConfirm({ dep: d, mode: 'take' })}>เบิก</button>
              {canExpired && <button style={btn('#fff', '#b91c1c', { border: '1.5px solid #fecaca', padding: '0.5rem 0.55rem' })} onClick={() => setConfirm({ dep: d, mode: 'remove', reason: d.state === 'expired' ? 'หมดอายุ' : '' })} aria-label={`ลบ ${d.no}`} title="ลบรายการ"><Trash2 size={15} /></button>}
            </div>
          )}
        </div>
        {isConfirm && (
          <div style={{ marginTop: 8, padding: '0.6rem 0.7rem', borderRadius: 10, background: confirm.mode === 'take' ? '#fdf2f4' : '#fef2f2', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {confirm.mode === 'take'
              ? <span style={{ flex: '1 1 200px', fontWeight: 700 }}>
                  ยืนยันเบิก {d.no} ({d.liquor}) ให้ {d.name}?
                  {d.state === 'expired' && <span style={{ color: '#b91c1c' }}> · หมดอายุแล้ว {-d.daysLeft} วัน{canExpired ? '' : ' — ต้องให้ผู้จัดการเบิก'}</span>}
                </span>
              : <label style={{ flex: '1 1 220px', fontWeight: 700, fontSize: '0.88rem' }}>เหตุผลที่ลบ {d.no}
                  <input autoFocus value={confirm.reason || ''} onChange={e => setConfirm(c => ({ ...c, reason: e.target.value.slice(0, 200) }))} placeholder="เช่น หมดอายุ ร้านเคลียร์ขวด / บันทึกผิด" style={{ ...input, marginTop: 4 }} />
                </label>}
            <button style={btn('#fff', '#141414', { border: '1.5px solid #d4d4d4' })} onClick={() => setConfirm(null)} disabled={busy}>ไม่ใช่</button>
            <button style={btn(confirm.mode === 'take' ? '#c8102e' : '#b91c1c', '#fff', { opacity: busy ? 0.6 : 1 })} onClick={runConfirm} disabled={busy}>
              <Check size={15} /> {confirm.mode === 'take' ? 'เบิกให้ลูกค้า' : 'ลบรายการ'}
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1300, background: 'rgba(20,20,20,0.6)', display: 'flex', alignItems: 'stretch', justifyContent: 'center', padding: '1rem' }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} role="dialog" aria-label="ฝากเครื่องดื่ม" style={{ background: '#fff', borderRadius: 18, width: '100%', maxWidth: 1240, display: 'flex', flexDirection: 'column', overflow: 'hidden', fontFamily: 'inherit', color: '#141414' }}>
        <div style={{ background: '#141414', color: '#fff', padding: '0.8rem 1.1rem', display: 'flex', alignItems: 'center', gap: '0.7rem', flexWrap: 'wrap' }}>
          <Wine size={24} color="#f5b7c1" />
          <div>
            <div style={{ fontSize: '1.3rem', fontWeight: 800, lineHeight: 1.15 }}>ฝากเครื่องดื่ม</div>
            <div style={{ fontSize: '0.85rem', color: '#d4d4d4' }}>ฝากอยู่ {counts.active} รายการ · ใกล้หมดอายุ {counts.near} · หมดอายุแล้ว {counts.expired}</div>
          </div>
          <span style={{ marginLeft: 'auto' }} />
          <button style={btn('transparent', '#fff', { border: '1.5px solid #555', width: 44, height: 44, padding: 0, borderRadius: 999 })} onClick={onClose} aria-label="ปิด"><X size={20} /></button>
        </div>

        <div style={{ flex: 1, overflow: 'auto', display: 'flex', flexWrap: 'wrap', alignItems: 'stretch' }}>
          {/* ── รับฝากใหม่ ── */}
          <div style={{ flex: '1 1 380px', minWidth: 0, padding: '1rem 1.1rem', display: 'flex', flexDirection: 'column', gap: 12, borderRight: '1px solid #eee' }}>
            <div style={{ fontWeight: 800, fontSize: '1.02rem' }}>รับฝากใหม่</div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <label style={{ flex: '1 1 150px' }}><span style={label}>ชื่อลูกค้า *</span>
                <input value={form.name} onChange={e => setF({ name: e.target.value.slice(0, 80) })} placeholder="เช่น คุณเอ็ม" style={input} /></label>
              <label style={{ flex: '1 1 130px' }}><span style={label}>เบอร์โทร{settings.requirePhone ? ' *' : ' (ไม่บังคับ)'}</span>
                <input value={form.phone} onChange={e => setF({ phone: e.target.value.replace(/[^0-9+\- ]/g, '').slice(0, 20) })} inputMode="tel" placeholder="08x-xxx-xxxx" style={input} /></label>
            </div>
            <div>
              <span style={label}>ชนิดเหล้า</span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: 190, overflowY: 'auto', paddingBottom: 2 }}>
                {liquors.map(l => (
                  <button key={l.id || l.name} style={chip(form.liquor === l.name)} onClick={() => setF({ liquor: l.name, menuId: l.id })}>{l.name}</button>
                ))}
                {settings.allowOther && <button style={chip(form.liquor === OTHER)} onClick={() => setF({ liquor: OTHER, menuId: '' })}>อื่น ๆ (พิมพ์เอง)</button>}
                {liquors.length === 0 && !settings.allowOther && <span style={{ fontSize: '0.85rem', color: '#b91c1c' }}>ยังไม่มีหมวดเหล้า — ตั้งที่ หลังบ้าน › ตั้งค่าฝากเครื่องดื่ม</span>}
              </div>
              {form.liquor === OTHER && <input autoFocus value={form.other} onChange={e => setF({ other: e.target.value.slice(0, 120) })} placeholder="ชื่อเหล้า เช่น Chivas 12 ปี 700 ml." style={{ ...input, marginTop: 6 }} />}
            </div>
            <div>
              <span style={label}>ปริมาณที่เหลือ</span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                {settings.amounts.map(a => <button key={a} style={seg(amount === a)} onClick={() => setF({ amount: a })}>{a}</button>)}
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginLeft: 4 }}>
                  <button style={btn('#fff', '#141414', { border: '1.5px solid #d4d4d4', width: 40, padding: 0 })} onClick={() => setF({ bottles: Math.max(1, form.bottles - 1) })} aria-label="ลดจำนวนขวด"><Minus size={16} /></button>
                  <span style={{ minWidth: 56, textAlign: 'center', fontWeight: 800 }}>{form.bottles} ขวด</span>
                  <button style={btn('#fff', '#141414', { border: '1.5px solid #d4d4d4', width: 40, padding: 0 })} onClick={() => setF({ bottles: Math.min(50, form.bottles + 1) })} aria-label="เพิ่มจำนวนขวด"><Plus size={16} /></button>
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <label style={{ flex: '1 1 150px' }}><span style={label}>วันที่ฝาก</span>
                <input type="date" value={form.date} max={today} onChange={e => setF({ date: e.target.value || today })} style={input} /></label>
              <div style={{ flex: '1 1 150px' }}><span style={label}>วันหมดอายุ (คำนวณให้)</span>
                <div style={{ minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, borderRadius: 10, padding: '0 0.75rem', background: '#fde8eb', color: '#a50d25', fontWeight: 800, fontSize: '1rem' }}>
                  {thaiShortDate(expiry) || '-'}<span style={{ fontSize: '0.78rem', fontWeight: 700 }}>+{settings.days} วัน</span>
                </div>
              </div>
            </div>
            <div style={{ fontSize: '0.8rem', color: '#5a5a5a' }}>อายุการฝาก {settings.days} วัน ตั้งได้ที่ หลังบ้าน › ตั้งค่าฝากเครื่องดื่ม</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 'auto' }}>
              <button style={btn('#c8102e', '#fff', { flex: '2 1 200px', minHeight: 50, fontSize: '1rem', opacity: busy ? 0.6 : 1 })} disabled={busy} onClick={() => save(settings.autoPrint)}>
                {settings.autoPrint ? <><Printer size={17} /> บันทึก + พิมพ์ป้ายแปะขวด</> : 'บันทึก'}
              </button>
              <button style={btn('#fff', '#141414', { flex: '1 1 120px', minHeight: 50, border: '1.5px solid #d4d4d4', opacity: busy ? 0.6 : 1 })} disabled={busy} onClick={() => save(!settings.autoPrint)}>
                {settings.autoPrint ? 'บันทึกอย่างเดียว' : 'บันทึก + พิมพ์ป้าย'}
              </button>
            </div>
          </div>

          {/* ── ตัวอย่างป้าย ── */}
          <div style={{ flex: '0 1 290px', minWidth: 250, padding: '1rem', background: '#f4f4f4', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontWeight: 800, fontSize: '1.02rem' }}>{preview ? `ป้าย ${preview.no}` : 'ตัวอย่างป้ายแปะขวด'}</div>
            <div style={{ background: '#fff', padding: '0.8rem 0.85rem 0.7rem', color: '#000', boxShadow: '0 6px 18px rgba(0,0,0,.12)', borderTop: '2px dashed #bbb', borderBottom: '2px dashed #bbb', fontFamily: "Kanit, 'Noto Sans Thai', inherit" }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', fontWeight: 600 }}><span>เสน่ห์ SA-NAE</span><span>ฝากเครื่องดื่ม</span></div>
              <div style={{ fontSize: '2rem', fontWeight: 800, lineHeight: 1.1, marginTop: 4 }}>{pv.no}</div>
              <div style={{ fontSize: '1.2rem', fontWeight: 700, lineHeight: 1.2, marginTop: 2, overflowWrap: 'anywhere' }}>{pv.name}</div>
              {pv.phone && <div style={{ fontSize: '0.8rem' }}>โทร {pv.phone}</div>}
              <div style={{ borderTop: '1px solid #000', margin: '6px 0 5px' }} />
              <div style={{ fontSize: '0.98rem', fontWeight: 700, lineHeight: 1.25, overflowWrap: 'anywhere' }}>{pv.liquor}</div>
              <div style={{ fontSize: '0.9rem' }}>ปริมาณ <b>{pv.amount}</b> × {pv.bottles} ขวด</div>
              <div style={{ fontSize: '0.8rem', marginTop: 5 }}>วันที่ฝาก {thaiShortDate(pv.depositDate)}</div>
              <div style={{ marginTop: 4, background: '#000', color: '#fff', padding: '5px 8px', fontSize: '1.02rem', fontWeight: 800 }}>หมดอายุ {thaiShortDate(pv.expiryDate) || '-'}</div>
              <div style={{ fontSize: '0.68rem', marginTop: 5, lineHeight: 1.35 }}>นำป้ายนี้แจ้งพนักงานเพื่อเบิก{settings.footer ? ` · ${settings.footer}` : ''}</div>
              {settings.printStub && <div style={{ fontSize: '0.68rem', marginTop: 6, paddingTop: 5, borderTop: '1.5px dashed #999', color: '#333' }}>+ ใบรับฝากให้ลูกค้า (ตัดแยก)</div>}
            </div>
            <div style={{ fontSize: '0.8rem', color: '#5a5a5a' }}>พิมพ์ออกเครื่องพิมพ์ใบเสร็จ ตัดแล้วแปะคอขวดได้เลย</div>
          </div>

          {/* ── รายการที่ฝากไว้ ── */}
          <div style={{ flex: '999 1 420px', minWidth: 0, padding: '1rem 1.1rem', display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <div style={{ fontWeight: 800, fontSize: '1.02rem' }}>รายการที่ฝากไว้</div>
              <label style={{ position: 'relative', flex: '0 1 250px' }}>
                <Search size={16} style={{ position: 'absolute', left: 12, top: 14, color: '#8a8a8a' }} aria-hidden="true" />
                <input value={q} onChange={e => setQ(e.target.value.slice(0, 60))} aria-label="ค้นหารายการฝาก" placeholder="ค้นหา ชื่อ / เบอร์ / เลขที่" style={{ ...input, borderRadius: 999, paddingLeft: 34 }} />
              </label>
            </div>
            {!q.trim() && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {FILTERS.map(([k, l]) => (
                  <button key={k} style={{ ...seg(filter === k), borderRadius: 999, minHeight: 36, padding: '0.3rem 0.8rem' }} onClick={() => setFilter(k)}>
                    {l}{k === 'active' ? ` (${counts.active})` : k === 'near' ? ` (${counts.near})` : k === 'expired' ? ` (${counts.expired})` : ''}
                  </button>
                ))}
              </div>
            )}
            {err && <div style={{ color: '#b91c1c', fontWeight: 700 }}>⚠️ {err}</div>}
            {!data && !err && <div style={{ color: '#5a5a5a' }}>กำลังโหลด…</div>}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {rows.map(row)}
              {data && rows.length === 0 && !(filter === 'history' && history === null) && !(q.trim() && found === null) && (
                <div style={{ padding: '1.5rem', textAlign: 'center', color: '#5a5a5a', fontWeight: 600 }}>{q.trim() ? 'ไม่พบรายการ' : 'ไม่มีรายการ'}</div>
              )}
            </div>
          </div>
        </div>

        {toast && (
          <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0.7rem 1.1rem', background: toast.type === 'ok' ? '#141414' : '#b91c1c', color: '#fff', fontWeight: 700, flexWrap: 'wrap' }}>
            {toast.type === 'ok' ? <Check size={18} color="#fbbf24" /> : <span aria-hidden="true">⚠️</span>}
            <span style={{ flex: '1 1 260px' }}>{toast.msg}</span>
            {toast.retry && <button style={btn('#fff', '#b91c1c', { minHeight: 34, padding: '0.3rem 0.7rem' })} onClick={() => { const d = toast.retry; setToast(null); doPrint(d).then(pr => { if (pr && pr.success) flash('ok', `พิมพ์ป้าย ${d.no} แล้ว`); }); }}>ลองพิมพ์อีกครั้ง</button>}
            <button style={btn('transparent', '#fff', { minHeight: 34, padding: '0.3rem 0.5rem' })} onClick={() => setToast(null)} aria-label="ปิดข้อความ"><X size={16} /></button>
          </div>
        )}
      </div>
    </div>
  );
}
