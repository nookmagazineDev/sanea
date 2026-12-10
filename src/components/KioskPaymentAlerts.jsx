import React, { useState, useEffect, useRef, useCallback } from 'react';
import { API_URL } from '../utils/api';
import { printKitchenOrder, getPrinterByType } from '../utils/printerRouting';
import { runAutoPrintNow, getKitchenAutoPrintStatus, sendPrintJob } from '../utils/printServer';

// ── ลูกค้าสแกน QR สั่งอาหาร → แถบมุมล่างซ้ายของหน้าขาย เฉพาะบิลที่พนักงานต้องตรวจเอง (ไม่เด้งบังจอ ไม่มีเสียง) ──
// ลูกค้ายังเปิดหน้า QR อยู่ (awaiting) = ไม่แสดง · pending = ลูกค้ากดแจ้งโอน (ไม่ได้แนบสลิป) / แนบสลิปแต่ตรวจไม่ผ่าน
// แตะรายการ = ดูรายละเอียด/ยืนยันเงินเข้าเอง
// สลิปผ่านการตรวจอัตโนมัติ = ออกบิลเอง ไม่ขึ้นที่หน้าพนักงานเลย — Print Server 1.19+ พิมพ์ใบเสร็จ + ใบครัวเอง
//   (Print Server รุ่นเก่า/ไม่ได้เปิดพิมพ์อัตโนมัติ → หน้าขายเครื่องแรกที่เห็นพิมพ์ให้แทนแบบเงียบ ๆ แจ้งเฉพาะตอนพิมพ์ไม่ออก)
// ทุกเครื่องหน้าขายของสาขาเดียวกันเห็นชุดเดียวกัน ใครกดก่อน เครื่องอื่นหายเองในรอบดึงถัดไป

const POLL_MS = 5000;
const DOCK_KEY = 'kiosk_pay_dock_open';

const money = (n) => (Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const minutesAgo = (iso) => {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const m = Math.floor((Date.now() - t) / 60000);
  return m <= 0 ? 'เมื่อสักครู่' : `รอมา ${m} นาที`;
};
const clock = (iso) => {
  try { return new Date(iso).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }) + ' น.'; }
  catch { return ''; }
};
// QR สั่งกลับบ้าน: ไม่มีโต๊ะ — จ่ายแล้วได้เลขบิล (#052) ไว้เรียกลูกค้า
const shortBill = (no) => { const m = /-(#\d+)$/.exec(String(no || '')); return m ? m[1] : ''; };
const takeawayName = (p) => `กลับบ้าน${shortBill(p.orderNumber) ? ' ' + shortBill(p.orderNumber) : ''}`;
const tableLabel = (p) => {
  if (p.takeaway) return '🛍️ ' + takeawayName(p);
  const t = String(p.tableNo || '').trim();
  if (!t || t === p.dining || /^(takehome|ทานที่ร้าน|ห่อกลับบ้าน)$/i.test(t)) return p.dining || 'สั่งเอง';
  return /^\d+$/.test(t) ? `โต๊ะ ${t}` : t;
};

// ใบครัวของบิลที่เพิ่งยืนยัน — ปกติ Print Server (พิมพ์อัตโนมัติ) พิมพ์เอง สั่งให้ดึงเดี๋ยวนี้เลยจะได้ไม่ต้องรอรอบ
// Print Server ยังไม่ได้ตั้งพิมพ์อัตโนมัติ (ไม่มี URL API) หรือเพิ่งเริ่มรอบแรก → เครื่องนี้สั่งพิมพ์เองแทน
// ห้ามสั่งพิมพ์เองถ้ามี Print Server พิมพ์อัตโนมัติอยู่ — ไม่งั้นใบครัวออก 2 ใบ (ใบจากเครื่องนี้ + ใบที่ Print Server ดึงไปพิมพ์เองรอบถัดไป)
const printKitchen = async (payment, allMenu) => {
  const r = await runAutoPrintNow().catch(() => null);
  const res = r && r.result;
  // ติดต่อ Print Server ได้และเปิดพิมพ์อัตโนมัติอยู่ = Print Server พิมพ์ให้ (รอบนี้ไม่สำเร็จ เช่นเน็ตสะดุด ก็ลองเองรอบถัดไป)
  if (res && !('baseline' in res) && !(res.skipped && /URL/.test(res.skipped))) return { success: true };
  // เครื่องนี้ติดต่อ Print Server ตรงไม่ได้ (แท็บเล็ต/มือถือ/หน้าเว็บ https) — ถามระบบว่ามี Print Server ดึงใบครัวสาขานี้อยู่ไหม
  if (!res) {
    const st = await getKitchenAutoPrintStatus();
    if (st && st.active) return { success: true, auto: true };
  }
  const table = String(payment.tableNo || '');
  const who = payment.takeaway ? `${takeawayName(payment)} (QR)` : `โต๊ะ ${table}`;
  return printKitchenOrder({
    id: payment.orderNumber,
    orderNumber: payment.orderNumber,
    dining: payment.dining || '',
    customerDetails: { name: who, address: who },
    items: (payment.items || []).map(it => ({
      isFlattened: true,
      name: it.qty > 1 ? `${it.name} (x${it.qty})` : it.name,
      subItems: it.options ? String(it.options).split(', ').filter(Boolean) : []
    }))
  }, allMenu);
};

// ใบเสร็จที่แคชเชียร์ของบิลที่สลิปผ่านอัตโนมัติ — จ่ายด้วยการโอน ไม่เปิดลิ้นชัก (noDrawer)
const money2 = (n) => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// cash = ลูกค้าจ่ายเงินสดที่เคาน์เตอร์ → เปิดลิ้นชัก และพิมพ์ว่าชำระโดยเงินสด
const printSlipReceipt = async (payment, cash = false) => {
  const printer = getPrinterByType('receipt');
  if (!printer || !printer.ip) return { success: false, error: 'ยังไม่ได้ตั้งเครื่องพิมพ์ใบเสร็จ' };
  const table = String(payment.tableNo || '');
  const orderData = {
    id: payment.orderNumber,
    orderNumber: payment.orderNumber,
    dining: payment.dining || '',
    noDrawer: !cash,
    paid: true,
    customerDetails: { name: table ? `โต๊ะ ${table}` : (payment.dining || '') },
    items: (payment.items || []).map(it => ({
      isFlattened: true,
      name: it.qty > 1 ? `${it.name} (x${it.qty})` : it.name,
      amount: Number(it.amount) || 0,
      subItems: it.options ? String(it.options).split(', ').filter(Boolean) : []
    })),
    summary: [{ label: 'ชำระโดย', value: cash ? 'เงินสด' : 'เงินโอน (ตรวจสลิปอัตโนมัติ)', group: 'pay' }],
    total: money2(payment.total)
  };
  return sendPrintJob({ ip: printer.ip, printerType: 'receipt', orderData }).catch(e => ({ success: false, error: e.message }));
};

// เซิร์ฟเวอร์ตรวจแล้วว่าราคาที่ลูกค้าส่งมาไม่ตรงเมนู (api/_lib/kioskPricing.js)
const isAwaiting = (p) => p && p.status === 'awaiting';
// ลูกค้าเปิดหน้า QR ค้างไว้นานเกินนี้โดยไม่แนบสลิป (อาจโอนแล้วปิดหน้าไป) → ขึ้นให้พนักงานเช็กเงินเข้าเอง
const AWAITING_SHOW_MIN = 3;
const stillOrdering = (p) => isAwaiting(p) && (Date.now() - new Date(p.requestedAt).getTime()) < AWAITING_SHOW_MIN * 60000;
// ลูกค้าแนบสลิปแล้วแต่ตรวจอัตโนมัติไม่ผ่าน (failed) / ตรวจไม่ได้ (error) — api/_lib/slipVerify.js
const slipOf = (p) => (p && p.slip && (p.slip.result === 'failed' || p.slip.result === 'error') ? p.slip : null);
// สลิปที่ธนาคารยังไม่ยืนยัน (เช่น กรุงไทย) — ระบบตรวจซ้ำเองทุก 1-2 นาที ไม่เกิน 10 นาที
const bankWaitOf = (p) => (p && p.slip && p.slip.result === 'waiting' ? p.slip : null);
const hasPriceProblem = (p) => !!(p && p.priceCheck && Array.isArray(p.priceCheck.problems) && p.priceCheck.problems.length);

export default function KioskPaymentAlerts({ branchId = '', userName = '', allMenu = [], onApproved }) {
  const [payments, setPayments] = useState([]);
  const [busy, setBusy] = useState({});          // id → 'approve' | 'reject'
  const [notice, setNotice] = useState('');
  const hidden = useRef(new Set());              // เพิ่งกดไป — ซ่อนไว้ก่อนระหว่างรอรอบดึงถัดไป
  // แถบเปิด/ย่อ (จำไว้ต่อเครื่อง) · รายการที่แตะดูรายละเอียดอยู่
  const [dockOpen, setDockOpen] = useState(() => { try { return localStorage.getItem(DOCK_KEY) !== '0'; } catch { return true; } });
  const toggleDock = () => setDockOpen(o => { try { localStorage.setItem(DOCK_KEY, o ? '0' : '1'); } catch { /* ไม่เป็นไร */ } return !o; });
  const [openId, setOpenId] = useState(null);
  // สลิปผ่านการตรวจอัตโนมัติ (ออกบิลแล้ว ไม่ต้องกด) → แถบเขียวแจ้ง 90 วิ · เครื่องแรกที่เห็นพิมพ์ใบครัว
  const autoSeen = useRef(new Set());           // เครื่องนี้จัดการแล้ว (จองพิมพ์/แจ้ง) — ไม่ทำซ้ำทุกรอบ
  const [slipView, setSlipView] = useState(null);   // { table, url, error } รูปสลิปที่กดดู

  const handleAutoRef = useRef(() => {});
  const load = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}?action=getPendingKioskPayments&branch=${encodeURIComponent(branchId || '')}`);
      const json = await res.json();
      if (json && json.success && Array.isArray(json.payments)) {
        setPayments(json.payments.filter(p => !hidden.current.has(p.id) && !stillOrdering(p)));
      }
      if (json && json.success && Array.isArray(json.autoApproved)) handleAutoRef.current(json.autoApproved);
    } catch { /* เน็ตหลุด — รอบหน้าลองใหม่ */ }
  }, [branchId]);

  // บิลที่สลิปผ่านอัตโนมัติ: แจ้งบนจอ 90 วิ (กดปิดได้) · ยังไม่มีใครพิมพ์ใบครัว → จองสิทธิ์ (เครื่องเดียวได้) แล้วพิมพ์
  const allMenuRef = useRef(allMenu);
  const onApprovedRef = useRef(onApproved);
  useEffect(() => { allMenuRef.current = allMenu; onApprovedRef.current = onApproved; });
  useEffect(() => { handleAutoRef.current = (list) => {
    list.forEach(async (p) => {
      if (autoSeen.current.has(p.id)) return;
      autoSeen.current.add(p.id);
      onApprovedRef.current && onApprovedRef.current(p);
      if (p.kitchenBy) return;
      try {
        const res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' },
          body: JSON.stringify({ action: 'claimSlipKitchen', id: p.id, by: userName || 'pos' }) });
        const json = await res.json().catch(() => null);
        // Print Server ของสาขาพิมพ์เองอยู่ → สะกิดให้ดึงคิวทันที (ได้เฉพาะเครื่องที่ต่อ Print Server ตรง) ไม่ต้องรอรอบ
        if (json && json.printServer) { runAutoPrintNow().catch(() => {}); return; }
        if (!json || !json.claimed) return;
        // ใบเสร็จที่แคชเชียร์ก่อน → ปล่อยใบครัว (เซิร์ฟเวอร์พักไว้รอ) → ใบครัว
        // QR กลับบ้าน = ใบครัวอย่างเดียว (ใบเสร็จพิมพ์ตอนพนักงานกดชำระเรียบร้อยที่ช่องเลขบิล)
        const rc = p.takeaway ? { success: true } : await printSlipReceipt(p);
        await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' },
          body: JSON.stringify({ action: 'releaseSlipKitchen', id: p.id }) }).catch(() => null);
        const pr = await printKitchen(p, allMenuRef.current);
        const fails = [
          !rc || !rc.success ? `ใบเสร็จ (${(rc && rc.error) || 'เช็กเครื่องพิมพ์'})` : '',
          !pr || !pr.success ? `ใบครัว (${(pr && pr.error) || 'เช็ก Print Server'})` : ''
        ].filter(Boolean);
        if (fails.length) setNotice(`⚠️ ${tableLabel(p)} สลิปผ่านแล้ว (บิล ${p.orderNumber || '-'}) แต่พิมพ์${fails.join(' และ ')}ไม่สำเร็จ — พิมพ์ซ้ำได้ที่โต๊ะนั้น`);
      } catch { autoSeen.current.delete(p.id); }   // เน็ตสะดุด → รอบหน้าลองจองใหม่
    });
  }; });

  // ดูรูปสลิปที่ลูกค้าแนบ (ต้องล็อกอิน · รูปอยู่ในฐานข้อมูลร้าน ไม่ได้เปิดสาธารณะ)
  const openSlip = async (p) => {
    const s = slipOf(p);
    if (!s || !s.checkId) return;
    setSlipView({ table: tableLabel(p), url: '', error: '' });
    try {
      const res = await fetch(`${API_URL}?action=getSlipImage&id=${encodeURIComponent(s.checkId)}`);
      const json = await res.json();
      setSlipView(v => v && { ...v, url: json && json.success ? json.dataUrl : '', error: json && json.success ? '' : ((json && json.error) || 'โหลดรูปไม่ได้') });
    } catch { setSlipView(v => v && { ...v, error: 'โหลดรูปไม่ได้' }); }
  };

  useEffect(() => {
    load();
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [load]);

  const respond = async (p, approve, method = '') => {
    if (busy[p.id]) return;
    const cash = approve && method === 'cash';
    // ลูกค้าแนบสลิปโอนมาแล้ว → รับเงินสดซ้ำ = ลูกค้าจ่ายสองทาง
    if (cash && (slipOf(p) || bankWaitOf(p)) && !window.confirm(`⚠️ ${tableLabel(p)} แนบสลิปโอนเงินมาแล้ว${bankWaitOf(p) ? ' (ธนาคารกำลังยืนยัน ระบบตรวจซ้ำอยู่)' : ''}\n\nรับเงินสดด้วยเฉพาะกรณีลูกค้ายังไม่ได้โอนจริง — ถ้าโอนแล้วให้กด "ยกเลิก" แล้วรอระบบตรวจ / ดูสลิป\nกดตกลง = รับเงินสดต่อ`)) return;
    if (cash && !window.confirm(p.takeaway
      ? `💵 รับเงินสด ฿${money(p.total)} จาก ${tableLabel(p)} แล้ว?\n\nระบบออกเลขบิล (เงินสด) และส่งครัว · ใบเสร็จพิมพ์ตอนลูกค้ามารับ (กดชำระเรียบร้อยที่ช่องเลขบิล)`
      : `💵 รับเงินสด ฿${money(p.total)} จาก ${tableLabel(p)} แล้ว?\n\nระบบออกบิลเป็น "เงินสด" เปิดลิ้นชัก พิมพ์ใบเสร็จ และส่งครัว`)) return;
    // ราคาที่ลูกค้าส่งมาไม่ตรงเมนู — เซิร์ฟเวอร์คิดตามราคาเมนูแล้ว ต้องได้รับเงินครบตามยอดนั้นจริงก่อนยืนยัน
    // โต๊ะเดียวกันยอดเท่ากันมีบิลออกไปแล้วหลังลูกค้าเปิด QR → อาจเป็นการ์ดค้าง กดได้รับเงิน = บิลซ้ำ
    if (approve && p.maybePaid && !window.confirm(`⚠️ ${tableLabel(p)} ยอด ฿${money(p.total)} อาจชำระไปแล้ว — มีบิล ${p.maybePaid.orderNumber} (${clock(p.maybePaid.at)}) ยอดเท่ากัน\n\nถ้าเป็นรายการเดียวกัน ให้กด "ยกเลิก" แล้วกด "ยังไม่ได้รับเงิน" เพื่อปิดการ์ดนี้\nกดตกลง = ออกบิลใหม่อีกใบ (เฉพาะกรณีลูกค้าสั่งอีกรอบและโอนเงินมาอีกครั้งจริง)`)) return;
    if (approve && hasPriceProblem(p) && !window.confirm(`⚠️ ราคาที่ลูกค้าส่งมาไม่ตรงกับเมนู\n${p.priceCheck.problems.join('\n')}\n\nกดตกลง = ออกบิลตามราคาเมนู ฿${money(p.total)}\nตรวจในแอปธนาคารว่าได้รับเงินครบ ฿${money(p.total)} แล้วจริงหรือไม่?`)) return;
    // ธนาคารยังไม่ยืนยันสลิป (ระบบตรวจซ้ำอยู่) — ลูกค้าโอนแล้วแน่ ๆ กดยังไม่ได้รับเงิน = ลูกค้าต้องจ่ายใหม่
    if (!approve && bankWaitOf(p) && !window.confirm(`⚠️ ${tableLabel(p)} แนบสลิปแล้ว ธนาคารกำลังยืนยันรายการ (ระบบตรวจซ้ำเองไม่เกิน 10 นาที)\n\nแนะนำรอระบบตรวจ หรือตรวจยอดในแอปธนาคาร · กด "ยังไม่ได้รับเงิน" ตอนนี้ ลูกค้าจะต้องชำระใหม่\nกดตกลง = ยกเลิกรายการนี้ต่อ`)) return;
    if (!approve && !window.confirm(isAwaiting(p)
      ? `ยกเลิกรายการของ ${tableLabel(p)} ยอด ฿${money(p.total)}? (ลูกค้าอาจกำลังโอนอยู่)\nหน้าลูกค้าจะกลับไปที่ตะกร้า ลูกค้ากดชำระใหม่ได้ (การ์ดใหม่จะขึ้นอีกใบ)`
      : `ยืนยันว่ายังไม่ได้รับเงินจาก ${tableLabel(p)} ยอด ฿${money(p.total)}?\nหน้าลูกค้าจะกลับไปที่ตะกร้า ลูกค้ากดชำระใหม่ได้ (การ์ดใหม่จะขึ้นอีกใบ)`)) return;
    setBusy(b => ({ ...b, [p.id]: cash ? 'cash' : approve ? 'approve' : 'reject' }));
    setNotice('');
    try {
      const res = await fetch(API_URL, {
        method: 'POST', headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ action: 'respondKioskPayment', id: p.id, approve, by: userName, ...(cash ? { method: 'cash' } : {}) })
      });
      const json = await res.json().catch(() => null);
      if (!json || !json.success) {
        setNotice(`❌ ${tableLabel(p)}: ${(json && json.error) || 'ทำรายการไม่สำเร็จ'}`);
        if (json && /จัดการไปแล้ว/.test(json.error || '')) { hidden.current.add(p.id); setPayments(list => list.filter(x => x.id !== p.id)); }
      } else {
        hidden.current.add(p.id);
        setPayments(list => list.filter(x => x.id !== p.id));
        setOpenId(null);
        if (approve) {
          const paid = { ...p, ...(json.payment || {}) };
          setNotice(`✅ ${tableLabel(p)} ยืนยันแล้ว · บิล ${paid.orderNumber || '-'} · กำลังพิมพ์ใบครัว`);
          onApproved && onApproved(paid);
          if (!json.already) {
            if (cash && !paid.takeaway) printSlipReceipt(paid, true).catch(() => {});   // ใบเสร็จเงินสด + เปิดลิ้นชัก (QR กลับบ้าน: พิมพ์ตอนลูกค้ามารับ)
            const pr = await printKitchen(paid, allMenu);
            setNotice(pr && pr.success
              ? `✅ ${tableLabel(p)} ยืนยันแล้ว · บิล ${paid.orderNumber || '-'} · ส่งใบครัวแล้ว`
              : `⚠️ ${tableLabel(p)} ยืนยันแล้ว (บิล ${paid.orderNumber || '-'}) แต่พิมพ์ใบครัวไม่สำเร็จ: ${(pr && pr.error) || 'เช็ก Print Server'} — พิมพ์ซ้ำได้ที่โต๊ะนั้น`);
          }
        } else {
          setNotice(`${tableLabel(p)}: แจ้งลูกค้าแล้วว่ายังไม่ได้รับเงิน`);
        }
        setTimeout(() => hidden.current.delete(p.id), 30000);
      }
    } catch (e) {
      setNotice(`❌ ${tableLabel(p)}: เชื่อมต่อเซิร์ฟเวอร์ไม่ได้`);
    }
    setBusy(b => { const n = { ...b }; delete n[p.id]; return n; });
  };

  // หน้าต่างดูรูปสลิปที่ลูกค้าแนบ
  const slipModal = (
    <>
      {slipView && (
        <div onClick={() => setSlipView(null)} role="dialog" aria-modal="true" aria-label="รูปสลิป"
          style={{ position: 'fixed', inset: 0, zIndex: 3200, background: 'rgba(20,20,20,0.8)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: '#fff', borderRadius: 14, padding: 12, maxWidth: 420, width: '100%', maxHeight: '94vh', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800 }}><span>สลิปที่ลูกค้าแนบ · {slipView.table}</span>
              <button onClick={() => setSlipView(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '1.1rem' }}>✕</button></div>
            {slipView.url ? <img src={slipView.url} alt="สลิปโอนเงิน" style={{ width: '100%', maxHeight: '80vh', objectFit: 'contain', borderRadius: 8 }} />
              : <div style={{ padding: '2rem', textAlign: 'center', color: slipView.error ? '#b91c1c' : '#5a5a5a' }}>{slipView.error || 'กำลังโหลดรูป…'}</div>}
          </div>
        </div>
      )}
    </>
  );


  // สถานะของแต่ละบิล: ข้อความสั้น + สี
  const stateOf = (p) => {
    const sl = slipOf(p);
    if (hasPriceProblem(p)) return { text: 'ราคาไม่ตรงเมนู', color: '#b91c1c', bg: '#fef2f2' };
    const bw = bankWaitOf(p);
    if (bw) return { text: `รอธนาคารยืนยันสลิป · ระบบตรวจซ้ำเอง${bw.recheck ? ` (${bw.recheck.n || 0}/${bw.recheck.max || 6})` : ''}`, color: '#141414', bg: '#f5f5f5' };
    if (sl) return sl.result === 'failed'
      ? { text: 'สลิปไม่ผ่าน · ตรวจเอง', color: '#b91c1c', bg: '#fef2f2' }
      : { text: 'แนบสลิปแล้ว · ตรวจเอง', color: '#8e0b20', bg: '#fdf2f4' };
    if (isAwaiting(p)) return { text: 'เปิด QR นานแล้ว · ยังไม่แนบสลิป · ตรวจเอง', color: '#8e0b20', bg: '#fdf2f4' };
    return { text: 'แจ้งโอนแล้ว · รอแนบสลิป', color: '#8e0b20', bg: '#fdf2f4' };
  };

  if (payments.length === 0 && !notice) return slipModal;

  const total = payments.reduce((sum, p) => sum + (Number(p.total) || 0), 0);
  const needsHand = payments.filter(p => slipOf(p) || hasPriceProblem(p)).length;
  const rowStyle = { display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '0.45rem 0.6rem', border: 'none', borderTop: '1px solid #f1f1f1', background: '#fff', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left', color: '#141414' };

  return (<>{slipModal}
    <div data-testid="kiosk-pay-dock" style={{ position: 'fixed', left: 12, bottom: 12, zIndex: 900, width: 'min(360px, calc(100vw - 24px))', display: 'flex', flexDirection: 'column', gap: 6, fontFamily: 'inherit' }}>
      {notice && (
        <div style={{ background: '#141414', color: '#fff', borderRadius: 10, padding: '0.5rem 0.75rem', fontWeight: 700, fontSize: '0.82rem', display: 'flex', gap: 8, alignItems: 'flex-start', boxShadow: '0 8px 20px rgba(0,0,0,0.2)' }}>
          <span style={{ flex: 1 }}>{notice}</span>
          <button onClick={() => setNotice('')} aria-label="ปิด" style={{ background: 'none', border: 'none', color: '#7a7a7a', cursor: 'pointer', padding: 0 }}>✕</button>
        </div>
      )}
      {payments.length > 0 && (
        <div style={{ background: '#fff', borderRadius: 12, border: '1px solid #e4e4e4', boxShadow: '0 8px 24px rgba(20,20,20,0.18)', overflow: 'hidden' }}>
          <button onClick={toggleDock} data-testid="kiosk-pay-dock-head"
            style={{ ...rowStyle, borderTop: 'none', background: '#141414', color: '#fff', padding: '0.5rem 0.7rem', fontWeight: 800, fontSize: '0.86rem' }}>
            <span style={{ flex: 1 }}>📱 สั่งผ่าน QR · รอตรวจเงินเข้า {payments.length} บิล · ฿{money(total)}</span>
            {needsHand > 0 && <span style={{ background: '#dc2626', borderRadius: 999, padding: '0 0.5rem', fontSize: '0.72rem' }}>ตรวจเอง {needsHand}</span>}
            <span style={{ fontSize: '0.75rem', color: '#7a7a7a' }}>{dockOpen ? '▾ ย่อ' : '▸ ดู'}</span>
          </button>
          {dockOpen && (
            <div style={{ maxHeight: '55vh', overflowY: 'auto' }}>
              {payments.map(p => {
                const st = stateOf(p);
                const isOpen = openId === p.id;
                const sl = slipOf(p);
                const flagged = hasPriceProblem(p);
                const b = busy[p.id];
                return (
                  <div key={p.id} data-testid="kiosk-pay-row">
                    <button onClick={() => setOpenId(isOpen ? null : p.id)} style={{ ...rowStyle, background: isOpen ? '#f8f8f8' : '#fff' }}>
                      <span style={{ width: 8, height: 8, borderRadius: 99, background: st.color, flexShrink: 0 }} />
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <b style={{ fontSize: '0.86rem' }}>{tableLabel(p)}</b>
                        {p.maybePaid && <span data-testid="kiosk-pay-maybe-paid" style={{ display: 'block', fontSize: '0.74rem', color: '#8e0b20', fontWeight: 800 }}>⚠️ อาจชำระแล้ว · บิล {p.maybePaid.orderNumber}</span>}
                        <span style={{ display: 'block', fontSize: '0.74rem', color: st.color, fontWeight: 700 }}>{st.text} · {minutesAgo(p.requestedAt)}</span>
                      </span>
                      <b style={{ fontSize: '0.84rem' }}>฿{money(p.total)}</b>
                      <span style={{ color: '#7a7a7a', fontSize: '0.75rem' }}>{isOpen ? '▴' : '▾'}</span>
                    </button>
                    {isOpen && (
                      <div style={{ padding: '0.4rem 0.7rem 0.65rem', background: '#f8f8f8', fontSize: '0.8rem' }}>
                        <div style={{ color: '#5a5a5a', fontSize: '0.74rem' }}>{p.dining || ''}{p.dining ? ' · ' : ''}{isAwaiting(p) ? 'เปิดหน้า QR' : 'แจ้งโอน'} {clock(p.requestedAt)}</div>
                        {bankWaitOf(p) && (
                          <div data-testid="kiosk-pay-bank-wait" style={{ marginTop: 4, background: '#f5f5f5', border: '1.5px solid #93c5fd', borderRadius: 8, padding: '0.35rem 0.5rem', color: '#1d4ed8', fontWeight: 700, display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                            <span style={{ flex: 1 }}>🏦 ลูกค้าแนบสลิปแล้ว ธนาคารยังไม่ยืนยันรายการ (กรุงไทยอาจใช้ 5-7 นาที) — ระบบตรวจซ้ำเองไม่เกิน 10 นาที ผ่านแล้วออกบิล/ส่งครัวเอง · เห็นเงินเข้าแอปธนาคารแล้วกดยืนยันได้เลย</span>
                            {p.slip.checkId && <button onClick={() => openSlip(p)} style={{ flexShrink: 0, background: '#fff', border: '1.5px solid currentColor', color: 'inherit', borderRadius: 6, padding: '0.1rem 0.45rem', fontWeight: 800, fontSize: '0.74rem', cursor: 'pointer', fontFamily: 'inherit' }}>ดูสลิป</button>}
                          </div>
                        )}
                        {p.maybePaid && (
                          <div style={{ marginTop: 4, background: '#fdf2f4', border: '1.5px solid #c8102e', borderRadius: 8, padding: '0.35rem 0.5rem', color: '#7a0a1c', fontWeight: 700 }}>
                            ⚠️ โต๊ะนี้มีบิล {p.maybePaid.orderNumber} ยอดเท่ากันออกไปแล้ว ({clock(p.maybePaid.at)}) — น่าจะเป็นการ์ดค้าง ถ้าใช่ให้กด "ยังไม่ได้รับเงิน" เพื่อปิด อย่ากดได้รับเงิน (จะได้บิลซ้ำ)
                          </div>
                        )}
                        {(sl || flagged) && (
                          <div style={{ marginTop: 4, background: st.bg, border: `1.5px solid ${st.color}`, borderRadius: 8, padding: '0.35rem 0.5rem', color: st.color, fontWeight: 700, display: 'flex', gap: 6, alignItems: 'flex-start' }}>
                            <span style={{ flex: 1 }}>
                              {sl ? (sl.result === 'failed' ? `ตรวจสลิปไม่ผ่าน: ${sl.reason || '-'}` : `ตรวจสลิปอัตโนมัติไม่ได้ (${sl.reason || '-'})`) : ''}
                              {flagged ? `${sl ? ' · ' : ''}ราคาที่ลูกค้าส่งมาไม่ตรงเมนู — บิลออกตามราคาเมนู` : ''}
                            </span>
                            {sl && sl.checkId && <button onClick={() => openSlip(p)} style={{ flexShrink: 0, background: '#fff', border: '1.5px solid currentColor', color: 'inherit', borderRadius: 6, padding: '0.1rem 0.45rem', fontWeight: 800, fontSize: '0.74rem', cursor: 'pointer', fontFamily: 'inherit' }}>ดูสลิป</button>}
                          </div>
                        )}
                        <div style={{ marginTop: 4 }}>
                          {p.items.map((it, i) => (
                            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '0.05rem 0' }}>
                              <span>{it.qty}× {it.name}{it.options ? <span style={{ color: '#5a5a5a' }}> ({it.options})</span> : null}</span>
                              <span>฿{Number(it.amount || 0).toLocaleString()}</span>
                            </div>
                          ))}
                        </div>
                        <div style={{ color: '#5a5a5a', fontSize: '0.72rem', marginTop: 4 }}>
                          ลูกค้าแนบสลิปที่ผ่าน = ออกบิล พิมพ์ใบเสร็จและใบครัวเอง · ยืนยันเองได้เมื่อเห็นเงินเข้าแอปธนาคารครบ
                        </div>
                        <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                          <button disabled={!!b} onClick={() => respond(p, false)}
                            style={{ flex: 1, borderRadius: 8, padding: '0.45rem', fontWeight: 800, fontSize: '0.8rem', border: '1.5px solid #fecaca', background: '#fff', color: '#dc2626', cursor: b ? 'wait' : 'pointer', fontFamily: 'inherit' }}>
                            {b === 'reject' ? 'กำลังส่ง...' : 'ยังไม่ได้รับเงิน'}
                          </button>
                          <button disabled={!!b} onClick={() => respond(p, true, 'cash')} data-testid="kiosk-pay-cash"
                            style={{ flex: 1, borderRadius: 8, padding: '0.45rem', fontWeight: 800, fontSize: '0.8rem', border: '1.5px solid #86efac', background: '#f0fdf4', color: '#15803d', cursor: b ? 'wait' : 'pointer', fontFamily: 'inherit' }}>
                            {b === 'cash' ? 'กำลังยืนยัน...' : '💵 รับเงินสด'}
                          </button>
                        </div>
                        <button disabled={!!b} onClick={() => respond(p, true)} data-testid="kiosk-pay-approve"
                          style={{ width: '100%', marginTop: 6, borderRadius: 8, padding: '0.5rem', fontWeight: 800, fontSize: '0.84rem', border: 'none', background: '#16a34a', color: '#fff', cursor: b ? 'wait' : 'pointer', fontFamily: 'inherit' }}>
                          {b === 'approve' ? 'กำลังยืนยัน...' : 'ได้รับเงินโอนแล้ว · ส่งครัว'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div></>
  );
}
