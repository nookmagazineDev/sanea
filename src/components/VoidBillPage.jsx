import React, { useState, useEffect, useCallback } from 'react';
import { X, RefreshCw, Search, Ban, AlertTriangle, Pencil, Trash2, Minus, Plus, RotateCcw, Printer } from 'lucide-react';
import { API_URL } from '../utils/api';
import { menuCategoryLookup, discountAmount as calcDiscount } from '../utils/discount';

// ── หน้ายกเลิกบิลที่ชำระแล้ว (หน้าขาย > เพิ่มเติม > ยกเลิกบิล) ──
// เฉพาะบิลของวันนี้ · ต้องใส่หมายเหตุ · ใช้ได้เฉพาะผู้จัดการ/แอดมิน (เซิร์ฟเวอร์ตรวจซ้ำ)
// ยกเลิกแล้ว: บิลหลุดจากยอดขาย · บิลสมาชิกหักแต้มคืนและคืนคูปอง/Voucher ในระบบสมาชิกให้อัตโนมัติ
// เงินลูกค้า: พนักงานคืนเองที่ร้าน (โอนคืน/เงินสด)

const QUICK_REASONS = ['ลูกค้ายกเลิก', 'คิดเงินผิด', 'สั่งผิดรายการ', 'ปิดบิลผิดโต๊ะ', 'ทดสอบระบบ'];
const EDIT_REASONS = ['ลูกค้าขอยกเลิกบางรายการ', 'คีย์รายการผิด', 'ของหมด', 'ให้ส่วนลดเพิ่ม'];

const baht = (n) => (Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const timeOf = (ts) => {
  try { return new Date(ts).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }); }
  catch { return String(ts || ''); }
};
const thaiDay = (ymd) => {
  try { return new Date(ymd + 'T12:00:00+07:00').toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Bangkok' }); }
  catch { return ymd; }
};

const overlay = { position: 'fixed', inset: 0, background: 'rgba(20,20,20,0.55)', zIndex: 900, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '2vh 1rem', overflowY: 'auto' };
const panel = { background: '#fff', borderRadius: 16, width: '100%', maxWidth: 880, padding: '1.1rem 1.25rem', color: '#141414', fontFamily: 'inherit', boxShadow: '0 20px 50px rgba(0,0,0,0.25)' };
const tabBtn = (on) => ({ padding: '0.55rem 0.9rem', border: 'none', borderBottom: `3px solid ${on ? '#dc2626' : 'transparent'}`, background: 'none', fontWeight: on ? 700 : 500, color: on ? '#141414' : '#5a5a5a', cursor: 'pointer', fontFamily: 'inherit', fontSize: '0.92rem' });
const card = { border: '1px solid #e4e4e4', borderRadius: 12, padding: '0.75rem 0.9rem', display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' };
const badge = (c, bg) => ({ padding: '0.12rem 0.5rem', borderRadius: 999, fontSize: '0.72rem', fontWeight: 700, color: c, background: bg, whiteSpace: 'nowrap' });
const btn = (bg, c = '#fff', border = bg) => ({ padding: '0.55rem 0.95rem', borderRadius: 10, border: `1.5px solid ${border}`, background: bg, color: c, fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit', fontSize: '0.88rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' });

// canVoid/canDiscount = หัวหน้า/แอดมิน · แคชเชียร์: แก้ไขบิลได้แค่ลบ/ลดรายการ ยกเลิกบิลไม่ได้ ใส่/เปลี่ยนส่วนลดไม่ได้
export default function VoidBillPage({ onClose, branchId = '', discounts = [], settings = {}, menu = [], onPrintPreBill, onPrintVoidSlip, canVoid = false, canDiscount = false, initialSearch = '' }) {
  const [tab, setTab] = useState('open');
  const [day, setDay] = useState('');
  const [bills, setBills] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState(initialSearch);
  const [target, setTarget] = useState(null);     // บิลที่กำลังจะยกเลิก
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [done, setDone] = useState(null);          // ผลการยกเลิกล่าสุด
  const [editing, setEditing] = useState(null);    // บิลที่กำลังแก้ไข (หน้าตัวอย่าง)

  const load = useCallback(async () => {
    setLoading(true); setError('');
    let list = null;
    try {
      const res = await fetch(`${API_URL}?action=getVoidableBills&branch=${encodeURIComponent(branchId)}`);
      const json = await res.json();
      if (!json || !json.success) throw new Error((json && json.error) || 'โหลดรายการบิลไม่สำเร็จ');
      list = Array.isArray(json.bills) ? json.bills : [];
      setDay(json.day || ''); setBills(list);
    } catch (e) { setError(e.message || 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'); }
    setLoading(false);
    return list;
  }, [branchId]);
  useEffect(() => { load(); }, [load]);

  const q = search.trim().toLowerCase();
  const match = (b) => !q || [b.orderNumber, b.tableNo, b.customerName, b.memberId, b.paymentMethod].some(v => String(v || '').toLowerCase().includes(q));
  const open = bills.filter(b => !b.cancelled && match(b));
  const voided = bills.filter(b => b.cancelled && match(b));
  const shown = tab === 'open' ? open : voided;

  // พิมพ์ใบแจ้งยอด (ยอดปัจจุบันของบิล + QR) ซ้ำ — ใช้หลังแก้ไขบิลแล้วพิมพ์ไม่ออก หรือลูกค้าทำใบหาย
  const [printing, setPrinting] = useState('');
  const printStatement = async (b) => {
    if (!onPrintPreBill) return;
    setPrinting(b.orderNumber);
    const summary = [];
    if (b.edits && b.edits.length) summary.push({ label: 'แก้ไขบิล', value: `ครั้งที่ ${b.edits.length} (แทนใบแจ้งยอดเดิม)` });
    if (b.discount) {
      summary.push({ label: 'ยอดอาหาร', value: money2(b.items.reduce((t, i) => t + (Number(i.price) || 0), 0)) });
      summary.push({ label: `ส่วนลด ${b.discount.name}`, value: `-${money2(b.discount.amount)}` });
    }
    try {
      await onPrintPreBill({
        orderNumber: b.orderNumber,
        customerDetails: { name: b.tableNo ? `โต๊ะ ${b.tableNo}` : '' },
        items: b.items.map(i => ({ isFlattened: true, name: i.qty > 1 ? `${i.name} (x${i.qty})` : i.name, amount: Number(i.price) || 0, subItems: i.options || [] })),
        summary, total: money2(b.total), totalAmount: Number(b.total) || 0
      });
    } finally { setPrinting(''); }
  };

  // ใบยกเลิกบิล — พิมพ์อัตโนมัติหลังยกเลิก · พิมพ์ซ้ำได้จากแท็บ "ยกเลิกแล้ว"
  const slipOf = (b, extra = {}) => ({
    orderNumber: b.orderNumber, tableNo: b.tableNo || '', billAt: b.timestamp || '', paymentMethod: b.paymentMethod || '',
    staff: b.staff || '', memberId: b.memberId || '',
    items: (b.items || []).map(i => ({ name: i.name, qty: i.qty, price: i.price, options: i.options || [] })),
    discount: b.discount ? { name: b.discount.name, amount: b.discount.amount } : null,
    total: Number(b.total) || 0,
    reason: b.void ? b.void.reason : '', voidedBy: b.void ? b.void.by : '', voidedAt: b.void ? b.void.at : '',
    crmLabel: b.void ? b.void.crmLabel : '', pointsReversed: b.void ? b.void.pointsReversed : null,
    ...extra
  });
  const printSlip = async (slip) => {
    if (!onPrintVoidSlip) return { success: false, error: 'หน้านี้ยังสั่งพิมพ์ไม่ได้' };
    setPrinting(`void:${slip.orderNumber}`);
    try { return (await onPrintVoidSlip(slip)) || { success: false, error: 'พิมพ์ไม่สำเร็จ' }; }
    catch (e) { return { success: false, error: e.message || 'พิมพ์ไม่สำเร็จ' }; }
    finally { setPrinting(''); }
  };
  const reprintSlip = async (b) => {
    const r = await printSlip(slipOf(b, { reprint: true }));
    setDone({ slipOnly: true, orderNumber: b.orderNumber, slipPrinted: r.success, slipError: r.success ? '' : (r.error || '') });
  };

  const startVoid = (b) => { setTarget(b); setReason(''); setFormError(''); setDone(null); };
  const confirmVoid = async () => {
    const r = reason.trim();
    if (r.length < 3) { setFormError('กรุณาใส่หมายเหตุว่ายกเลิกเพราะอะไร (อย่างน้อย 3 ตัวอักษร)'); return; }
    setBusy(true); setFormError('');
    try {
      const res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ action: 'voidBill', orderNumber: target.orderNumber, reason: r, branchId }) });
      const json = await res.json().catch(() => null);
      if (!json || json.success !== true) throw new Error((json && json.error) || 'ยกเลิกบิลไม่สำเร็จ');
      const voided = target;
      setDone({ ...json, total: voided.total, slipPrinting: !!onPrintVoidSlip });
      setTarget(null);
      const list = await load();
      // ใบยกเลิกบิล: ใช้ข้อมูลที่บันทึกแล้วจากเซิร์ฟเวอร์ (ผู้ยกเลิก/เวลา) · โหลดไม่ได้ = ใช้ข้อมูลบนจอ
      if (onPrintVoidSlip) {
        const fresh = list && list.find(x => x.orderNumber === voided.orderNumber && x.void);
        const slip = fresh ? slipOf(fresh) : slipOf(voided, { reason: r, voidedAt: new Date().toISOString(), crmLabel: json.crmLabel || '', pointsReversed: json.pointsReversed ?? null });
        const pr = await printSlip(slip);
        setDone(d => d && d.orderNumber === voided.orderNumber ? { ...d, slipPrinting: false, slipPrinted: pr.success, slipError: pr.success ? '' : (pr.error || '') } : d);
      }
    } catch (e) { setFormError(e.message); }
    setBusy(false);
  };

  return (
    <div style={overlay} onClick={onClose}>
      <div style={panel} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
          <Ban size={22} color="#dc2626" />
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: '1.15rem', fontWeight: 800 }}>{canVoid ? 'ยกเลิก / แก้ไขบิลที่ชำระแล้ว' : 'แก้ไขบิลที่ชำระแล้ว'}</div>
            <div style={{ fontSize: '0.8rem', color: '#5a5a5a' }}>เฉพาะบิลของวันนี้{day ? ` · ${thaiDay(day)}` : ''}</div>
          </div>
          <button onClick={load} title="โหลดใหม่" style={{ ...btn('#fff', '#333333', '#d0d0d0'), padding: '0.45rem 0.6rem' }}><RefreshCw size={16} className={loading ? 'spin' : ''} /></button>
          <button onClick={onClose} title="ปิด" style={{ ...btn('#fff', '#333333', '#d0d0d0'), padding: '0.45rem 0.6rem' }}><X size={16} /></button>
        </div>

        {done && (
          <div style={{ marginTop: '0.8rem', background: '#f0fdf4', border: '1px solid #bbf7d0', color: '#166534', borderRadius: 10, padding: '0.65rem 0.8rem', fontSize: '0.86rem', lineHeight: 1.55 }}>
            {done.slipOnly ? null : done.edited ? <>
              <b>แก้ไขบิล {done.orderNumber} ครั้งที่ {done.editNo} แล้ว</b> · ยอดใหม่ ฿{baht(done.newTotal)}{done.crmLabel ? ` · ${done.crmLabel}` : ''}{done.pointsReversed ? ` (${done.pointsReversed} แต้ม)` : ''}
              <div style={{ color: done.printed ? undefined : '#b91c1c', fontWeight: done.printed ? 400 : 700 }}>{done.printed ? 'พิมพ์ใบแจ้งยอดใหม่พร้อม QR ยอดใหม่แล้ว' : `พิมพ์ใบแจ้งยอดใหม่ไม่สำเร็จ${done.printError ? ` (${done.printError})` : ''} — บิลแก้ไขแล้ว พิมพ์ใหม่ได้ด้วยปุ่มเครื่องพิมพ์ข้างบิล`}</div>
            </> : <>
              <b>ยกเลิกบิล {done.orderNumber} แล้ว</b> · {done.crmLabel}{done.pointsReversed ? ` (${done.pointsReversed} แต้ม)` : ''}
              <div>อย่าลืมคืนเงิน ฿{baht(done.total)} ให้ลูกค้า (โอนคืน/เงินสด)</div>
            </>}
            {done.crmError ? <div style={{ color: '#8e0b20' }}>{done.crmError}</div> : null}
            {(done.slipPrinting || done.slipPrinted !== undefined) && (
              <div style={{ color: done.slipPrinting || done.slipPrinted ? undefined : '#b91c1c', fontWeight: done.slipPrinted === false ? 700 : 400 }}>
                {done.slipPrinting ? '🖨️ กำลังพิมพ์ใบยกเลิกบิล…'
                  : done.slipPrinted ? `🖨️ พิมพ์ใบยกเลิกบิล ${done.orderNumber} แล้ว — เก็บแนบกับรายงานปิดยอด`
                  : `พิมพ์ใบยกเลิกบิลไม่สำเร็จ${done.slipError ? ` (${done.slipError})` : ''} — พิมพ์ใหม่ได้จากแท็บ "ยกเลิกแล้ว"`}
              </div>
            )}
          </div>
        )}

        <div style={{ display: 'flex', gap: '0.25rem', marginTop: '0.8rem', borderBottom: '1px solid #e4e4e4' }}>
          <button style={tabBtn(tab === 'open')} onClick={() => setTab('open')}>บิลวันนี้ ({bills.filter(b => !b.cancelled).length})</button>
          <button style={tabBtn(tab === 'voided')} onClick={() => setTab('voided')}>ยกเลิกแล้ว ({bills.filter(b => b.cancelled).length})</button>
        </div>

        <div style={{ position: 'relative', margin: '0.75rem 0' }}>
          <Search size={16} style={{ position: 'absolute', left: 10, top: 11, color: '#7a7a7a' }} />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ค้นหาเลขบิล โต๊ะ เลขสมาชิก วิธีชำระ"
            style={{ width: '100%', boxSizing: 'border-box', padding: '0.55rem 0.7rem 0.55rem 2rem', borderRadius: 10, border: '1px solid #d0d0d0', fontFamily: 'inherit', fontSize: '0.9rem' }} />
        </div>

        {error && <div style={{ color: '#b91c1c', fontWeight: 600, margin: '0.5rem 0' }}>❌ {error}</div>}
        {!loading && !error && shown.length === 0 && (
          <div style={{ color: '#5a5a5a', textAlign: 'center', padding: '2rem 0' }}>{tab === 'open' ? 'ยังไม่มีบิลที่ชำระแล้วในวันนี้' : 'วันนี้ยังไม่มีบิลที่ถูกยกเลิก'}</div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
          {shown.map(b => (
            <div key={b.orderNumber} style={{ ...card, background: b.cancelled ? '#f8f8f8' : '#fff' }}>
              <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center', flexWrap: 'wrap' }}>
                  <b style={{ fontSize: '0.98rem', textDecoration: b.cancelled ? 'line-through' : 'none' }}>{b.orderNumber}</b>
                  <span style={{ color: '#5a5a5a', fontSize: '0.82rem' }}>{timeOf(b.timestamp)}{b.tableNo ? ` · โต๊ะ ${b.tableNo}` : ''}</span>
                  {b.paymentMethod && <span style={badge('#141414', '#efefef')}>{b.paymentMethod}</span>}
                  {b.memberId && <span style={badge('#7c2d12', '#fbe0e4')}>{b.memberId}{b.points ? ` · +${b.points} แต้ม` : ''}</span>}
                  {b.taxInvoiceNo && <span style={badge('#854d0e', '#fdecee')}>ใบกำกับ {b.taxInvoiceNo}</span>}
                </div>
                <div style={{ color: '#454545', fontSize: '0.82rem', marginTop: '0.2rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {b.items.map(i => `${i.name}${i.qty > 1 ? ` ×${i.qty}` : ''}`).join(', ') || '—'}
                </div>
                {b.edits && b.edits.length > 0 && (
                  <div style={{ fontSize: '0.78rem', marginTop: '0.25rem', color: '#141414' }}>
                    {b.edits.map(e => <div key={e.no}>แก้ไขครั้งที่ {e.no} · {timeOf(e.at)} โดย {e.by || '—'} · ฿{baht(e.oldTotal)} → ฿{baht(e.newTotal)} · {e.reason}</div>)}
                  </div>
                )}
                {b.cancelled && (
                  <div style={{ fontSize: '0.8rem', marginTop: '0.3rem', color: '#991b1b' }}>
                    {b.void ? <>ยกเลิก {timeOf(b.void.at)} โดย {b.void.by || '—'} · หมายเหตุ: <b>{b.void.reason}</b>
                      <div style={{ color: b.void.crmStatus === 'failed' ? '#b91c1c' : '#5a5a5a' }}>{b.void.crmLabel}{b.void.pointsReversed ? ` (${b.void.pointsReversed} แต้ม)` : ''}</div></>
                      : 'ยกเลิกแล้ว (ก่อนมีระบบหมายเหตุ)'}
                  </div>
                )}
              </div>
              <div style={{ fontSize: '1.1rem', fontWeight: 900, color: b.cancelled ? '#7a7a7a' : '#141414', minWidth: 90, textAlign: 'right' }}>฿{baht(b.total)}</div>
              {b.cancelled && b.void && onPrintVoidSlip && (
                <button onClick={() => reprintSlip(b)} disabled={printing === `void:${b.orderNumber}`} title="พิมพ์ใบยกเลิกบิลซ้ำ"
                  style={{ ...btn('#fff', '#991b1b', '#fecaca'), opacity: printing === `void:${b.orderNumber}` ? 0.5 : 1 }}>
                  <Printer size={15} /> ใบยกเลิก
                </button>
              )}
              {!b.cancelled && onPrintPreBill && (
                <button onClick={() => printStatement(b)} disabled={printing === b.orderNumber} title="พิมพ์ใบแจ้งยอด (QR ยอดปัจจุบัน)"
                  style={{ ...btn('#fff', '#333333', '#d0d0d0'), padding: '0.55rem 0.65rem', opacity: printing === b.orderNumber ? 0.5 : 1 }}>
                  <Printer size={15} />
                </button>
              )}
              {!b.cancelled && (
                <button onClick={() => setEditing(b)} disabled={!!b.taxInvoiceNo}
                  title={b.taxInvoiceNo ? 'ยกเลิกใบกำกับภาษีก่อน' : (b.editBlocked || '')}
                  style={{ ...btn('#fff', b.taxInvoiceNo || b.editBlocked ? '#7a7a7a' : '#141414', b.taxInvoiceNo || b.editBlocked ? '#d0d0d0' : '#141414'), cursor: b.taxInvoiceNo ? 'not-allowed' : 'pointer' }}>
                  <Pencil size={15} /> แก้ไข
                </button>
              )}
              {!b.cancelled && canVoid && (
                <button onClick={() => startVoid(b)} disabled={!!b.taxInvoiceNo}
                  title={b.taxInvoiceNo ? 'ยกเลิกใบกำกับภาษีก่อน' : ''}
                  style={{ ...btn('#fff', b.taxInvoiceNo ? '#7a7a7a' : '#dc2626', b.taxInvoiceNo ? '#d0d0d0' : '#dc2626'), cursor: b.taxInvoiceNo ? 'not-allowed' : 'pointer' }}>
                  <Ban size={15} /> ยกเลิกบิล
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {editing && <EditBillModal bill={editing} discounts={discounts} settings={settings} menu={menu} branchId={branchId} onPrintPreBill={onPrintPreBill} canDiscount={canDiscount}
        onClose={() => setEditing(null)} onDone={(r) => { setEditing(null); setDone({ ...r, edited: true, total: r.newTotal }); load(); }} />}

      {target && (
        <div style={{ ...overlay, zIndex: 950, alignItems: 'center' }} onClick={(e) => { e.stopPropagation(); if (!busy) setTarget(null); }}>
          <div style={{ ...panel, maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '1.1rem', fontWeight: 800 }}>
              <AlertTriangle size={22} color="#dc2626" /> ยกเลิกบิล {target.orderNumber}?
            </div>
            <div style={{ background: '#f8f8f8', borderRadius: 10, padding: '0.65rem 0.8rem', marginTop: '0.75rem', fontSize: '0.86rem', lineHeight: 1.6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>เวลา</span><b>{timeOf(target.timestamp)}{target.tableNo ? ` · โต๊ะ ${target.tableNo}` : ''}</b></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>ชำระด้วย</span><b>{target.paymentMethod || '—'}</b></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>ยอดชำระ</span><b style={{ color: '#dc2626' }}>฿{baht(target.total)}</b></div>
              {target.memberId && <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>สมาชิก</span><b>{target.memberId}</b></div>}
              <div style={{ borderTop: '1px dashed #d0d0d0', marginTop: '0.4rem', paddingTop: '0.4rem', color: '#454545' }}>
                {target.items.map((i, k) => <div key={k} style={{ display: 'flex', justifyContent: 'space-between' }}><span>{i.name}{i.qty > 1 ? ` ×${i.qty}` : ''}</span><span>{baht(i.price)}</span></div>)}
              </div>
            </div>

            <label style={{ display: 'block', fontWeight: 700, marginTop: '0.85rem', fontSize: '0.9rem' }}>หมายเหตุ (จำเป็น) <span style={{ fontWeight: 500, color: '#5a5a5a', fontSize: '0.78rem' }}>· พิมพ์ลงใบยกเลิกบิลด้วย</span></label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', margin: '0.4rem 0' }}>
              {QUICK_REASONS.map(r => (
                <button key={r} onClick={() => setReason(reason.trim() ? `${reason.trim()} · ${r}` : r)}
                  style={{ padding: '0.3rem 0.65rem', borderRadius: 999, border: '1px solid #d0d0d0', background: '#fff', fontFamily: 'inherit', fontSize: '0.8rem', cursor: 'pointer' }}>{r}</button>
              ))}
            </div>
            <textarea value={reason} onChange={(e) => setReason(e.target.value.slice(0, 300))} rows={3} autoFocus
              placeholder="เช่น ลูกค้ายกเลิก รออาหารนาน โอนเงินคืนแล้ว"
              style={{ width: '100%', boxSizing: 'border-box', padding: '0.55rem 0.7rem', borderRadius: 10, border: `1.5px solid ${formError ? '#dc2626' : '#d0d0d0'}`, fontFamily: 'inherit', fontSize: '0.9rem', resize: 'vertical' }} />
            <div style={{ fontSize: '0.74rem', color: '#7a7a7a', textAlign: 'right' }}>{reason.length}/300</div>

            <ul style={{ fontSize: '0.8rem', color: '#454545', paddingLeft: '1.1rem', margin: '0.4rem 0 0', lineHeight: 1.6 }}>
              <li>บิลจะหลุดจากยอดขายและสรุปยอดวันนี้ ยกเลิกแล้วย้อนกลับไม่ได้</li>
              {onPrintVoidSlip && <li>พิมพ์<b>ใบยกเลิกบิล</b>ออกเครื่องใบเสร็จให้อัตโนมัติ (มีหมายเหตุ + ช่องเซ็นชื่อ) เก็บแนบรายงานปิดยอด</li>}
              {target.memberId && <li>ระบบสมาชิกจะหักแต้มที่ได้จากบิลนี้คืน และคืนคูปอง/Voucher ที่ใช้ในบิล</li>}
              <li><b>ระบบไม่คืนเงินให้เอง</b> — คืนเงินลูกค้า ฿{baht(target.total)} ที่ร้าน (โอนคืน/เงินสด)</li>
            </ul>

            {formError && <div style={{ color: '#b91c1c', fontWeight: 600, fontSize: '0.85rem', marginTop: '0.5rem' }}>❌ {formError}</div>}
            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.9rem' }}>
              <button onClick={() => setTarget(null)} disabled={busy} style={{ ...btn('#fff', '#333333', '#d0d0d0'), flex: 1, justifyContent: 'center' }}>ไม่ยกเลิก</button>
              <button onClick={confirmVoid} disabled={busy} style={{ ...btn('#dc2626'), flex: 1, justifyContent: 'center', opacity: busy ? 0.6 : 1 }}>
                <Ban size={16} /> {busy ? 'กำลังยกเลิก…' : 'ยืนยันยกเลิกบิล'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── แก้ไขบิล: ใช้เลขบิลเดิม · ลบ/ลดจำนวนรายการ · ใส่ส่วนลด (ที่ตั้งในหลังบ้าน) · พิมพ์ใบแจ้งยอดใหม่พร้อม QR ยอดใหม่ ──
// คิดเงินแบบเดียวกับหน้าชำระเงิน: ส่วนลด (เฉพาะหมวดได้) → เซอร์วิสชาร์จ → VAT
const calcCharges = (subtotal, settings = {}, discountIn = 0) => {
  const discountAmount = Math.min(Math.max(0, Number(discountIn) || 0), subtotal);
  const afterDiscount = subtotal - discountAmount;
  const scRate = settings?.serviceCharge?.enabled ? (settings.serviceCharge.rate || 0) : 0;
  const vatRate = settings?.vat?.enabled ? (settings.vat.rate || 0) : 0;
  const sc = Math.round(afterDiscount * scRate) / 100;
  const vat = Math.round((afterDiscount + sc) * vatRate) / 100;
  return { discountAmount, sc, vat, grand: Math.round((afterDiscount + sc + vat) * 100) / 100 };
};
const money2 = (n) => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function EditBillModal({ bill, discounts = [], settings = {}, menu = [], branchId = '', onPrintPreBill, onClose, onDone, canDiscount = false }) {
  const [rows, setRows] = useState(() => bill.items.map(i => ({ line: i.line, name: i.name, options: i.options || [], unit: (Number(i.price) || 0) / (Number(i.qty) || 1), orig: Number(i.qty) || 1, qty: Number(i.qty) || 1 })));
  const [discountId, setDiscountId] = useState(() => {
    const cur = bill.discount && bill.discount.kind !== 'coupon' ? discounts.find(d => d.name === bill.discount.name) : null;
    return cur ? String(cur.id) : '';
  });
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const categoriesOf = React.useMemo(() => menuCategoryLookup(menu), [menu]);
  const setQty = (line, q) => setRows(rs => rs.map(r => (r.line === line ? { ...r, qty: Math.max(0, Math.min(r.orig, q)) } : r)));
  const subtotal = Math.round(rows.reduce((s, r) => s + r.unit * r.qty, 0) * 100) / 100;
  const disc = discounts.find(d => String(d.id) === String(discountId)) || null;
  const lines = rows.filter(r => r.qty > 0).map(r => ({ name: r.name, amount: r.unit * r.qty }));
  const { discountAmount: off, sc, vat, grand: newTotal } = calcCharges(subtotal, settings, calcDiscount(disc, lines, categoriesOf));
  const itemsChanged = rows.some(r => r.qty !== r.orig);
  const changed = itemsChanged || Math.abs(newTotal - Number(bill.total)) > 0.005 || (disc ? disc.name : null) !== (bill.discount ? bill.discount.name : null);
  const allGone = rows.every(r => r.qty === 0);
  const diff = Number(bill.total) - newTotal;
  const blocked = bill.editBlocked || '';

  const submit = async () => {
    if (!changed) { setErr('ยังไม่ได้แก้ไขรายการหรือส่วนลด'); return; }
    if (allGone) { setErr('ลบทุกรายการไม่ได้ ใช้ปุ่ม "ยกเลิกบิล" แทน'); return; }
    if (newTotal > Number(bill.total) + 0.005) { setErr('แก้ไขบิลได้แค่ลดยอด'); return; }
    if (reason.trim().length < 3) { setErr('กรุณาใส่หมายเหตุว่าแก้ไขเพราะอะไร'); return; }
    setBusy(true); setErr('');
    try {
      const res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({
        action: 'editBill', orderNumber: bill.orderNumber, branchId, reason: reason.trim(),
        lines: rows.map(r => ({ line: r.line, qty: r.qty })),
        discountId: disc ? String(disc.id) : '', discountAmount: off, serviceCharge: sc, vat, newTotal
      }) });
      const json = await res.json().catch(() => null);
      if (!json || json.success !== true) throw new Error((json && json.error) || 'แก้ไขบิลไม่สำเร็จ');
      // ใบแจ้งยอดใหม่ เลขบิลเดิม + QR ยอดใหม่ (ใช้ตัวพิมพ์ใบแจ้งยอดเดียวกับหน้าขาย)
      const summary = [{ label: 'แก้ไขบิล', value: `ครั้งที่ ${json.editNo} (แทนใบแจ้งยอดเดิม)` }];
      if (json.discount || json.serviceCharge > 0 || json.vat > 0) summary.push({ label: 'ยอดอาหาร', value: money2(json.subtotal) });
      if (json.discount) summary.push({ label: `ส่วนลด ${json.discount.name}`, value: `-${money2(json.discount.amount)}` });
      if (json.serviceCharge > 0) summary.push({ label: `เซอร์วิสชาร์จ ${settings.serviceCharge.rate}%`, value: money2(json.serviceCharge) });
      if (json.vat > 0) summary.push({ label: `VAT ${settings.vat.rate}%`, value: money2(json.vat) });
      let printed = false; let printError = 'ไม่มีเครื่องพิมพ์ใบแจ้งยอด';
      if (onPrintPreBill) {
        try {
          const pr = await onPrintPreBill({
            orderNumber: bill.orderNumber,
            customerDetails: { name: bill.tableNo ? `โต๊ะ ${bill.tableNo}` : '' },
            items: json.items.map(i => ({ isFlattened: true, name: i.qty > 1 ? `${i.name} (x${i.qty})` : i.name, amount: i.price, subItems: i.options || [] })),
            summary,
            total: money2(json.newTotal),
            totalAmount: json.newTotal
          });
          printed = !!(pr && pr.printed);
          printError = (pr && pr.error) || '';
        } catch (e) { printError = e.message || String(e); }
      }
      onDone({ ...json, printed, printError });
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const chip = (on) => ({ padding: '0.35rem 0.7rem', borderRadius: 999, border: `1.5px solid ${on ? '#141414' : '#d0d0d0'}`, background: on ? '#efefef' : '#fff', color: on ? '#141414' : '#333333', fontWeight: on ? 800 : 500, fontFamily: 'inherit', fontSize: '0.82rem', cursor: 'pointer' });
  const line = (k, v, style = {}) => <div style={{ display: 'flex', justifyContent: 'space-between', ...style }}><span>{k}</span><span>{v}</span></div>;
  return (
    <div style={{ ...overlay, zIndex: 950, alignItems: 'center' }} onClick={(e) => { e.stopPropagation(); if (!busy) onClose(); }}>
      <div style={{ ...panel, maxWidth: 540 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '1.1rem', fontWeight: 800 }}>
          <Pencil size={20} color="#141414" /> แก้ไขบิล {bill.orderNumber}
        </div>
        {blocked ? (
          <>
            <div style={{ marginTop: '0.75rem', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', borderRadius: 10, padding: '0.65rem 0.8rem', fontSize: '0.88rem' }}>{blocked}</div>
            <button onClick={onClose} style={{ ...btn('#fff', '#333333', '#d0d0d0'), width: '100%', justifyContent: 'center', marginTop: '0.9rem' }}>ปิด</button>
          </>
        ) : (<>
        <div style={{ marginTop: '0.6rem', background: '#f5f5f5', border: '1px solid #d0d0d0', color: '#1e3a8a', borderRadius: 10, padding: '0.55rem 0.75rem', fontSize: '0.82rem', lineHeight: 1.55 }}>
          ใช้<b>เลขบิลเดิม {bill.orderNumber}</b> · {canDiscount ? 'ลบรายการหรือใส่ส่วนลดได้' : 'ลบ/ลดรายการได้'} · กดบันทึกแล้ว<b>พิมพ์ใบแจ้งยอดใหม่พร้อม QR ยอดใหม่</b>
          {bill.edits && bill.edits.length ? <div>แก้ไขไปแล้ว {bill.edits.length} ครั้ง</div> : null}
        </div>

        <div style={{ marginTop: '0.75rem', border: '1px solid #e4e4e4', borderRadius: 12, overflow: 'hidden' }}>
          {rows.map(r => {
            const gone = r.qty === 0;
            return (
              <div key={r.line} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.55rem 0.7rem', borderBottom: '1px solid #f1f1f1', background: gone ? '#fef2f2' : '#fff' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: '0.92rem', textDecoration: gone ? 'line-through' : 'none', color: gone ? '#b91c1c' : '#141414' }}>{r.name}</div>
                  {r.options.length > 0 && <div style={{ fontSize: '0.75rem', color: '#454545' }}>↳ {r.options.join(', ')}</div>}
                  <div style={{ fontSize: '0.75rem', color: '#5a5a5a' }}>฿{baht(r.unit)} / ชิ้น{r.qty !== r.orig && !gone ? ` · เดิม ${r.orig}` : ''}{gone ? ' · ลบออก' : ''}</div>
                </div>
                {gone ? (
                  <button onClick={() => setQty(r.line, r.orig)} style={{ ...btn('#fff', '#333333', '#d0d0d0'), padding: '0.35rem 0.6rem', fontSize: '0.8rem' }}><RotateCcw size={14} /> คืนรายการ</button>
                ) : (
                  <>
                    {r.orig > 1 && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                        <button onClick={() => setQty(r.line, r.qty - 1)} style={{ ...btn('#fff', '#333333', '#d0d0d0'), padding: '0.3rem' }}><Minus size={14} /></button>
                        <b style={{ minWidth: 22, textAlign: 'center' }}>{r.qty}</b>
                        <button onClick={() => setQty(r.line, r.qty + 1)} disabled={r.qty >= r.orig} style={{ ...btn('#fff', r.qty >= r.orig ? '#d0d0d0' : '#333333', '#d0d0d0'), padding: '0.3rem' }}><Plus size={14} /></button>
                      </div>
                    )}
                    <div style={{ minWidth: 70, textAlign: 'right', fontWeight: 700 }}>฿{baht(r.unit * r.qty)}</div>
                    <button onClick={() => setQty(r.line, 0)} title="ลบรายการ" style={{ ...btn('#fff', '#dc2626', '#fecaca'), padding: '0.35rem' }}><Trash2 size={15} /></button>
                  </>
                )}
              </div>
            );
          })}
        </div>

        <label style={{ display: 'block', fontWeight: 700, marginTop: '0.8rem', fontSize: '0.9rem' }}>ส่วนลด <span style={{ fontWeight: 500, color: '#5a5a5a', fontSize: '0.78rem' }}>(ตั้งที่หลังบ้าน &gt; ส่วนลด)</span></label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginTop: '0.4rem', opacity: canDiscount ? 1 : 0.55 }}>
          <button style={chip(!discountId)} disabled={!canDiscount} onClick={() => setDiscountId('')}>ไม่มีส่วนลด</button>
          {discounts.map(d => (
            <button key={d.id} style={chip(String(discountId) === String(d.id))} disabled={!canDiscount} onClick={() => setDiscountId(String(d.id))}>
              {d.name}{d.type === 'percent' && !String(d.name || '').includes('%') ? ` (${d.value}%)` : ''}
            </button>
          ))}
        </div>
        {!canDiscount && <div style={{ fontSize: '0.78rem', color: '#8e0b20', marginTop: '0.3rem' }}>🔒 ใส่/เปลี่ยนส่วนลดได้เฉพาะหัวหน้าและแอดมิน · แคชเชียร์แก้ได้แค่ลบ/ลดรายการ</div>}

        <div style={{ marginTop: '0.75rem', background: '#f8f8f8', borderRadius: 10, padding: '0.6rem 0.8rem', fontSize: '0.88rem', lineHeight: 1.7 }}>
          {line('ยอดบิลเดิม', <span style={{ textDecoration: changed ? 'line-through' : 'none', color: '#5a5a5a' }}>฿{baht(bill.total)}</span>)}
          {line('รวมรายการ', `฿${baht(subtotal)}`)}
          {off > 0 && line(`ส่วนลด ${disc.name}`, <span style={{ color: '#16a34a' }}>-฿{baht(off)}</span>)}
          {sc > 0 && line(`เซอร์วิสชาร์จ ${settings.serviceCharge.rate}%`, `+฿${baht(sc)}`)}
          {vat > 0 && line(`VAT ${settings.vat.rate}%`, `+฿${baht(vat)}`)}
          {line(<b>ยอดใหม่ (QR ในใบแจ้งยอด)</b>, <b style={{ color: '#141414', fontSize: '1.1rem' }}>฿{baht(newTotal)}</b>, { borderTop: '1px dashed #d0d0d0', marginTop: '0.3rem', paddingTop: '0.3rem' })}
          {diff > 0.005 && line('ส่วนต่างจากยอดเดิม', <span style={{ color: '#dc2626', fontWeight: 700 }}>-฿{baht(diff)}</span>)}
          {diff < -0.005 && <div style={{ color: '#b91c1c', fontWeight: 700 }}>ยอดใหม่สูงกว่ายอดเดิม — แก้ไขบิลได้แค่ลดยอด</div>}
          {bill.memberId && <div style={{ fontSize: '0.78rem', color: '#5a5a5a' }}>สมาชิก {bill.memberId}: แต้มคิดใหม่จากยอดใหม่</div>}
        </div>

        <label style={{ display: 'block', fontWeight: 700, marginTop: '0.8rem', fontSize: '0.9rem' }}>หมายเหตุ (จำเป็น)</label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', margin: '0.4rem 0' }}>
          {EDIT_REASONS.map(x => (
            <button key={x} onClick={() => setReason(reason.trim() ? `${reason.trim()} · ${x}` : x)}
              style={{ padding: '0.3rem 0.65rem', borderRadius: 999, border: '1px solid #d0d0d0', background: '#fff', fontFamily: 'inherit', fontSize: '0.8rem', cursor: 'pointer' }}>{x}</button>
          ))}
        </div>
        <textarea value={reason} onChange={(e) => setReason(e.target.value.slice(0, 300))} rows={2}
          placeholder="เช่น ลูกค้ายกเลิกไก่ทอด ให้ส่วนลดสมาชิก"
          style={{ width: '100%', boxSizing: 'border-box', padding: '0.55rem 0.7rem', borderRadius: 10, border: '1.5px solid #d0d0d0', fontFamily: 'inherit', fontSize: '0.9rem', resize: 'vertical' }} />

        {err && <div style={{ color: '#b91c1c', fontWeight: 600, fontSize: '0.85rem', marginTop: '0.5rem' }}>❌ {err}</div>}
        <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.9rem' }}>
          <button onClick={onClose} disabled={busy} style={{ ...btn('#fff', '#333333', '#d0d0d0'), flex: 1, justifyContent: 'center' }}>ไม่แก้ไข</button>
          <button onClick={submit} disabled={busy} style={{ ...btn('#141414'), flex: 1.6, justifyContent: 'center', opacity: busy ? 0.6 : (changed && !allGone ? 1 : 0.5) }}>
            <Pencil size={16} /> {busy ? 'กำลังบันทึก…' : 'บันทึก + พิมพ์ใบแจ้งยอดใหม่'}
          </button>
        </div>
        </>)}
      </div>
    </div>
  );
}
