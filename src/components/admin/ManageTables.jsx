import React, { useState, useEffect } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Plus, Edit2, Trash2, QrCode, Printer, LayoutGrid, X, MapPin, Layers, ArrowLeft, ArrowRight } from 'lucide-react';
import QRCode from 'qrcode';
import { API_URL } from '../../utils/api';
import {
  BUILTIN_ZONES, ZONE_KINDS, PRICE_SETS, ZONE_COLORS, tablesOnly, zonesOf, withZones, normalizeZone,
  tierForPriceSet, hasAdjust, adjustPrice, adjustLabel
} from '../../utils/tableZones';
import './Admin.css';

export const DEFAULT_TABLES = [
  ...Array.from({ length: 16 }, (_, i) => ({ id: `dine_${i + 1}`, name: `${i + 1}`, zone: 'DineIn', priceTier: 'normal', seats: 4, active: true })),
  { id: 'th_1', name: 'Takehome 1', zone: 'Takehome', priceTier: 'takehome', seats: 0, active: true },
  { id: 'th_2', name: 'Takehome 2', zone: 'Takehome', priceTier: 'takehome', seats: 0, active: true },
  { id: 'th_3', name: 'Takehome 3', zone: 'Takehome', priceTier: 'takehome', seats: 0, active: true },
  { id: 'deli_1', name: 'LineMan', zone: 'Delivery', priceTier: 'deli', seats: 0, active: true },
  { id: 'deli_2', name: 'Grab', zone: 'Delivery', priceTier: 'deli', seats: 0, active: true },
  { id: 'deli_3', name: 'Shopee', zone: 'Delivery', priceTier: 'deli', seats: 0, active: true }
];

// ผังโต๊ะของสาขาที่เก็บไว้บนเซิร์ฟเวอร์ (ก้อน cache ที่หน้าร้านดึงมาแล้ว)
const serverTablesFor = (branchId) => {
  try {
    const d = JSON.parse(localStorage.getItem('gas_all_data') || '{}');
    const list = d.branchTables && d.branchTables[branchId];
    return Array.isArray(list) && list.length > 0 ? list : null;
  } catch { return null; }
};

// ลิงก์หน้าสั่งอาหารของโต๊ะ — ใช้ที่อยู่ของหน้าที่เปิดอยู่ (เปิดหลังบ้านจากที่อยู่ไหน QR ก็ชี้ที่อยู่นั้น)
// ?b= = สาขาของโต๊ะนี้ ออเดอร์ที่ลูกค้าสั่งเองจะเข้าโต๊ะของสาขานี้ (QR เก่าที่ไม่มี b ยังใช้ได้ — ลงสาขาหลัก)
const kioskLinkFor = (table, branchId) =>
  `${window.location.protocol}//${window.location.host}/kiosk?table=${encodeURIComponent(table.name)}${branchId ? `&b=${encodeURIComponent(branchId)}` : ''}`;
const tableLabel = (name) => (isNaN(name) ? String(name) : `โต๊ะ ${name}`);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// พิมพ์สติกเกอร์ QR (โต๊ะเดียวหรือหลายโต๊ะ) ในหน้าต่างใหม่ — กระดาษ A4 แผ่นละ 6 ดวง มีเส้นประให้ตัด
// เปิดหน้าต่างก่อน (ต้องอยู่ในจังหวะกดปุ่ม ไม่งั้นเบราว์เซอร์บล็อก) แล้วค่อยใส่ QR ที่สร้างเสร็จ
async function printQrStickers(list, branchId, branchName = '') {
  const win = window.open('', '_blank');
  if (!win) { window.alert('เบราว์เซอร์บล็อกหน้าต่างพิมพ์ — อนุญาตป๊อปอัปของเว็บนี้แล้วกดใหม่'); return; }
  win.document.write('<meta charset="utf-8"><p style="font-family:sans-serif">กำลังสร้าง QR...</p>');
  const items = await Promise.all(list.map(async (t) => ({
    t, qr: await QRCode.toDataURL(kioskLinkFor(t, branchId), { width: 600, margin: 2, errorCorrectionLevel: 'H' })
  })));
  const host = window.location.host;
  const logo = `${window.location.origin}/logo.png`;
  const cards = items.map(({ t, qr }) => `
    <div class="card"><div class="in">
      <img class="logo" src="${logo}" alt="">
      <div class="shop">เสน่ห์</div>
      <div class="table">${esc(tableLabel(t.name))}</div>
      <img class="qr" src="${qr}" alt="">
      <div class="cap">📱 สแกน QR เพื่อสั่งอาหาร &amp; ชำระเงินได้ด้วยตนเอง</div>
      <div class="host">${esc(host)}${branchName ? ' · ' + esc(branchName) : ''}</div>
    </div></div>`).join('');
  win.document.open();
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>QR โต๊ะ ${esc(branchName)}</title>
<style>
  @page { size: A4; margin: 8mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, "Segoe UI", Tahoma, sans-serif; color: #141414; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; }
  .card { height: 93mm; border: 1px dashed #7a7a7a; padding: 3mm; overflow: hidden; break-inside: avoid; page-break-inside: avoid; }
  .in { height: 100%; border: 2px solid #141414; border-radius: 5mm; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.6mm; text-align: center; padding: 2.5mm 2mm; overflow: hidden; }
  .logo { height: 9mm; max-width: 40mm; object-fit: contain; }
  .shop { font-weight: 900; font-size: 12pt; line-height: 1.15; }
  .table { font-weight: 900; font-size: 19pt; line-height: 1.1; color: #c8102e; }
  .qr { width: 46mm; height: 46mm; }
  .cap { font-size: 8.5pt; line-height: 1.2; font-weight: 700; color: #454545; }
  .host { font-size: 7pt; line-height: 1.2; color: #7a7a7a; }
  .tip { font-size: 10pt; color: #454545; padding: 4mm 0; }
  @media print { .tip { display: none; } }
</style></head><body>
<div class="tip">${items.length} ดวง · กระดาษ A4 แผ่นละ 6 ดวง · ตัดตามเส้นประ · QR ชี้ไปที่ <b>${esc(host)}</b></div>
<div class="grid">${cards}</div>
<script>
  // รอรูปโลโก้/QR โหลดครบก่อนพิมพ์ ไม่งั้นรูปหายในกระดาษ
  const imgs = Array.from(document.images);
  Promise.all(imgs.map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))).then(() => setTimeout(() => window.print(), 200));
</script></body></html>`);
  win.document.close();
}

// ── QR สั่งกลับบ้าน (ใบเดียวใช้ได้ทุกคน วางที่เคาน์เตอร์) ──
// ลูกค้าสแกน → เมนูราคากลับบ้าน ไม่ต้องเลือกโต๊ะ → จ่ายแล้วได้เลขบิล + ส่งครัว
// หน้าพนักงานขึ้นช่องเลขบิลในโซนห่อกลับบ้าน ยอดนับตอนพนักงานกด "ชำระเรียบร้อย" ตอนลูกค้ามารับ
const takeawayLinkFor = (branchId) =>
  `${window.location.protocol}//${window.location.host}/kiosk?mode=takeaway${branchId ? `&b=${encodeURIComponent(branchId)}` : ''}`;

async function printTakeawayPoster(branchId, branchName = '') {
  const win = window.open('', '_blank');
  if (!win) { window.alert('เบราว์เซอร์บล็อกหน้าต่างพิมพ์ — อนุญาตป๊อปอัปของเว็บนี้แล้วกดใหม่'); return; }
  win.document.write('<meta charset="utf-8"><p style="font-family:sans-serif">กำลังสร้าง QR...</p>');
  const qr = await QRCode.toDataURL(takeawayLinkFor(branchId), { width: 800, margin: 2, errorCorrectionLevel: 'H' });
  const host = window.location.host;
  const logo = `${window.location.origin}/logo.png`;
  win.document.open();
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>QR สั่งกลับบ้าน ${esc(branchName)}</title>
<style>
  @page { size: A5; margin: 8mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, "Segoe UI", Tahoma, sans-serif; color: #141414; }
  .p { border: 3px solid #c8102e; border-radius: 6mm; padding: 6mm; text-align: center; height: 190mm; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2mm; }
  .logo { height: 14mm; max-width: 60mm; object-fit: contain; }
  .shop { font-weight: 900; font-size: 15pt; color: #b91c1c; }
  .big { font-weight: 900; font-size: 30pt; color: #c8102e; line-height: 1.1; }
  .sub { font-weight: 700; font-size: 12pt; color: #454545; }
  .qr { width: 78mm; height: 78mm; }
  .steps { text-align: left; font-size: 12pt; line-height: 1.7; background: #fdf2f4; border-radius: 4mm; padding: 2mm 5mm; font-weight: 600; }
  .host { font-size: 8pt; color: #7a7a7a; }
  .tip { font-size: 10pt; color: #454545; padding: 3mm 0; }
  @media print { .tip { display: none; } }
</style></head><body>
<div class="tip">ป้าย QR สั่งกลับบ้าน · กระดาษ A5 (พิมพ์ A4 ได้) · QR ชี้ไปที่ <b>${esc(host)}</b></div>
<div class="p">
  <img class="logo" src="${logo}" alt="">
  <div class="shop">เสน่ห์${branchName ? ' · ' + esc(branchName) : ''}</div>
  <div class="big">🛍️ สั่งกลับบ้าน</div>
  <div class="sub">สแกนสั่ง + จ่ายได้เลย ไม่ต้องรอคิว</div>
  <img class="qr" src="${qr}" alt="">
  <div class="steps">1) สแกน เลือกเมนู<br>2) โอนเงิน แนบสลิป<br>3) จำ <b>เลขที่บิล</b> รอเรียกรับที่เคาน์เตอร์</div>
  <div class="host">${esc(host)}</div>
</div>
<script>
  const imgs = Array.from(document.images);
  Promise.all(imgs.map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))).then(() => setTimeout(() => window.print(), 200));
</script></body></html>`);
  win.document.close();
}


const blankZone = (i) => ({ id: '', name: '', kind: 'dine', priceSet: '', adjustType: 'none', adjustValue: 0, color: ZONE_COLORS[i % ZONE_COLORS.length] });
const zonePriceText = (zone, lang) => {
  if (!zone) return '';
  const set = PRICE_SETS.find(p => p.value === zone.priceSet) || PRICE_SETS[0];
  const adj = adjustLabel(zone);
  return `${lang === 'th' ? set.th : set.en}${adj ? ` ${adj}` : ''}`;
};
const kindText = (kind, lang) => {
  const k = ZONE_KINDS.find(x => x.value === kind) || ZONE_KINDS[0];
  return lang === 'th' ? k.th : k.en;
};
const tint = (hex, a = 0.12) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return `rgba(200,16,46,${a})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

const inputStyle = { width: '100%', padding: '0.65rem 0.85rem', borderRadius: '10px', border: '1.5px solid #d0d0d0', fontSize: '0.95rem', fontWeight: '700', boxSizing: 'border-box', background: 'white' };
const labelStyle = { display: 'block', fontWeight: '700', fontSize: '0.88rem', marginBottom: '0.35rem', color: '#141414' };
const segBtn = (on, color = '#c8102e') => ({
  flex: 1, padding: '0.55rem 0.5rem', borderRadius: 10, cursor: 'pointer', fontWeight: 800, fontSize: '0.85rem',
  border: `2px solid ${on ? color : '#d0d0d0'}`, background: on ? tint(color, 0.1) : 'white', color: on ? color : '#454545'
});

// branchId = สาขาที่กำลังจัดผังโต๊ะ (สาขาของผู้ใช้ที่ล็อกอิน หรือสาขาหลัก)
const ManageTables = ({ branchId = '', branches = [] }) => {
  const { lang } = useOutletContext();
  const th = lang === 'th';
  const [syncMsg, setSyncMsg] = useState('');
  const branchName = (() => {
    const b = branches.find(x => String(x.id) === String(branchId));
    return b ? (b.name || b.id) : branchId;
  })();
  const [tables, setTables] = useState([]);
  const [zones, setZones] = useState(BUILTIN_ZONES);
  // โซนที่กดดูอยู่ ('' = ทุกโซน)
  const [activeZone, setActiveZone] = useState('');

  // ฟอร์มโต๊ะ
  const [showModal, setShowModal] = useState(false);
  const [editingTable, setEditingTable] = useState(null);
  const [tableName, setTableName] = useState('');
  const [tableZone, setTableZone] = useState('DineIn');
  const [seats, setSeats] = useState(4);

  // ฟอร์มเพิ่มหลายโต๊ะ
  const [bulk, setBulk] = useState(null); // { zone, prefix, from, to, seats }

  // ฟอร์มโซน
  const [zoneForm, setZoneForm] = useState(null); // { ...zone, isNew }

  // QR Code preview modal state
  const [qrModalTable, setQrModalTable] = useState(null);
  const [qrUrl, setQrUrl] = useState('');

  const zoneOf = (table) => zones.find(z => z.id === String(table.zone || 'DineIn')) || null;
  // โต๊ะเดลิเวอรี่ (LineMan/Grab ฯลฯ) ไม่มีลูกค้านั่ง ไม่ต้องมี QR
  const qrTablesOf = (list) => list.filter(t => t.active !== false && (zoneOf(t) || {}).kind !== 'delivery');

  // บันทึกผังโต๊ะขึ้นเซิร์ฟเวอร์ — ทุกเครื่องของสาขาเดียวกันจะได้ผังเดียวกัน
  const pushTables = async (list) => {
    if (!branchId) return;
    try {
      const res = await fetch(API_URL, {
        method: 'POST', headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ action: 'saveBranchTables', branchId, tables: list })
      });
      const json = await res.json().catch(() => null);
      if (!json || json.success !== true) throw new Error((json && json.error) || 'เซิร์ฟเวอร์ไม่ตอบ success');
      try {
        const d = JSON.parse(localStorage.getItem('gas_all_data') || '{}');
        d.branchTables = { ...(d.branchTables || {}), [branchId]: list };
        localStorage.setItem('gas_all_data', JSON.stringify(d));
      } catch {}
      setSyncMsg('');
    } catch (e) {
      setSyncMsg(`⚠️ บันทึกผังโต๊ะขึ้นระบบไม่สำเร็จ (${e.message || e}) — เครื่องอื่นจะยังเห็นผังเดิม`);
    }
  };

  useEffect(() => {
    const load = (list) => {
      setTables(tablesOnly(list));
      setZones(zonesOf(list));
      localStorage.setItem('pos_tables_config', JSON.stringify(list));
    };
    const fromServer = serverTablesFor(branchId);
    if (fromServer) { load(fromServer); return; }
    let local = null;
    try { local = JSON.parse(localStorage.getItem('pos_tables_config') || 'null'); } catch { local = null; }
    const initial = Array.isArray(local) && local.length > 0 ? local : DEFAULT_TABLES;
    load(initial);
    // สาขานี้ยังไม่เคยมีผังบนระบบ → ส่งผังที่ใช้อยู่ในเครื่องนี้ขึ้นไปเป็นผังตั้งต้น
    pushTables(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId]);

  // บันทึกโต๊ะ + โซนพร้อมกัน — priceTier ของทุกโต๊ะตามชุดราคาของโซน (หน้าขายรุ่นเก่าอ่านค่านี้)
  const saveLayout = (nextTables, nextZones = zones) => {
    const synced = nextTables.map(t => {
      const z = nextZones.find(x => x.id === String(t.zone || 'DineIn'));
      return z ? { ...t, priceTier: tierForPriceSet(z.priceSet) } : t;
    });
    const list = withZones(synced, nextZones);
    setTables(synced);
    setZones(zonesOf(list));
    localStorage.setItem('pos_tables_config', JSON.stringify(list));
    pushTables(list);
  };

  // ── โต๊ะ ──
  const handleOpenAddModal = (zoneId) => {
    setEditingTable(null);
    setTableName('');
    setTableZone(zoneId || activeZone || (zones[0] && zones[0].id) || 'DineIn');
    setSeats(4);
    setShowModal(true);
  };

  const handleOpenEditModal = (table) => {
    setEditingTable(table);
    setTableName(table.name);
    setTableZone(table.zone || 'DineIn');
    setSeats(table.seats ?? 4);
    setShowModal(true);
  };

  const nameTaken = (name, exceptId) => tables.some(t => t.id !== exceptId && String(t.name).trim().toLowerCase() === String(name).trim().toLowerCase());

  const handleSaveTable = (e) => {
    e.preventDefault();
    const name = tableName.trim();
    if (!name) return;
    if (nameTaken(name, editingTable && editingTable.id)) {
      window.alert(th ? `มีโต๊ะชื่อ "${name}" อยู่แล้ว — ชื่อโต๊ะต้องไม่ซ้ำกัน` : `Table "${name}" already exists`);
      return;
    }
    if (editingTable) {
      saveLayout(tables.map(t => t.id === editingTable.id ? { ...t, name, zone: tableZone, seats: Number(seats) || 0 } : t));
    } else {
      saveLayout([...tables, { id: 'tb_' + Date.now(), name, zone: tableZone, seats: Number(seats) || 0, active: true }]);
    }
    setShowModal(false);
  };

  const bulkNames = (b) => {
    if (!b) return [];
    const from = Math.floor(Number(b.from)); const to = Math.floor(Number(b.to));
    if (!Number.isFinite(from) || !Number.isFinite(to) || to < from || to - from > 99) return [];
    const prefix = String(b.prefix || '').trim();
    return Array.from({ length: to - from + 1 }, (_, i) => (prefix ? `${prefix}${from + i}` : String(from + i)));
  };
  const handleSaveBulk = (e) => {
    e.preventDefault();
    const names = bulkNames(bulk);
    if (names.length === 0) return;
    const fresh = names.filter(n => !nameTaken(n));
    const skipped = names.length - fresh.length;
    if (fresh.length === 0) { window.alert(th ? 'ทุกชื่อมีอยู่แล้ว' : 'All names already exist'); return; }
    const stamp = Date.now();
    saveLayout([...tables, ...fresh.map((n, i) => ({ id: `tb_${stamp}_${i}`, name: n, zone: bulk.zone, seats: Number(bulk.seats) || 0, active: true }))]);
    if (skipped > 0) window.alert(th ? `ข้ามชื่อที่มีอยู่แล้ว ${skipped} โต๊ะ` : `Skipped ${skipped} existing names`);
    setBulk(null);
  };

  const handleDeleteTable = (id, name) => {
    if (window.confirm(th ? `ลบโต๊ะ "${name}" หรือไม่?` : `Delete table "${name}"?`)) {
      saveLayout(tables.filter(t => t.id !== id));
    }
  };

  const handleToggleActive = (id) => {
    saveLayout(tables.map(t => t.id === id ? { ...t, active: !t.active } : t));
  };

  // ── โซน ──
  const openNewZone = () => setZoneForm({ ...blankZone(zones.length), isNew: true });
  const openEditZone = (z) => setZoneForm({ ...z, isNew: false });

  const handleSaveZone = (e) => {
    e.preventDefault();
    const name = String(zoneForm.name || '').trim();
    if (!name) return;
    if (zones.some(z => z.id !== zoneForm.id && z.name.trim().toLowerCase() === name.toLowerCase())) {
      window.alert(th ? `มีโซนชื่อ "${name}" อยู่แล้ว` : `Zone "${name}" already exists`);
      return;
    }
    const { isNew, ...rest } = zoneForm;
    const zone = normalizeZone({ ...rest, name, id: isNew ? `z_${Date.now()}` : rest.id }, zones.length);
    const nextZones = isNew ? [...zones, zone] : zones.map(z => (z.id === zone.id ? zone : z));
    saveLayout(tables, nextZones);
    if (isNew) setActiveZone(zone.id);
    setZoneForm(null);
  };

  const handleDeleteZone = (zone) => {
    if (zones.length <= 1) { window.alert(th ? 'ต้องมีอย่างน้อย 1 โซน' : 'Keep at least one zone'); return; }
    const inZone = tables.filter(t => String(t.zone || 'DineIn') === zone.id);
    const target = zones.find(z => z.id !== zone.id);
    const msg = inZone.length > 0
      ? (th ? `ลบโซน "${zone.name}"?\nโต๊ะในโซนนี้ ${inZone.length} โต๊ะจะย้ายไปโซน "${target.name}"` : `Delete zone "${zone.name}"? ${inZone.length} tables move to "${target.name}".`)
      : (th ? `ลบโซน "${zone.name}"?` : `Delete zone "${zone.name}"?`);
    if (!window.confirm(msg)) return;
    const nextZones = zones.filter(z => z.id !== zone.id);
    saveLayout(tables.map(t => (String(t.zone || 'DineIn') === zone.id ? { ...t, zone: target.id } : t)), nextZones);
    setActiveZone('');
    setZoneForm(null);
  };

  const moveZone = (zone, dir) => {
    const i = zones.findIndex(z => z.id === zone.id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= zones.length) return;
    const next = [...zones];
    [next[i], next[j]] = [next[j], next[i]];
    saveLayout(tables, next);
  };

  const handleGenerateQR = (table) => {
    setQrModalTable(table);
    setQrUrl('');
    QRCode.toDataURL(kioskLinkFor(table, branchId), { width: 300, margin: 2, errorCorrectionLevel: 'H' })
      .then(url => setQrUrl(url))
      .catch(err => console.error('Failed to generate QR Code:', err));
  };

  const countIn = (zoneId) => tables.filter(t => String(t.zone || 'DineIn') === zoneId).length;
  const selectedZone = zones.find(z => z.id === activeZone) || null;
  const groups = (selectedZone ? [selectedZone] : zones)
    .map(z => ({ zone: z, list: tables.filter(t => String(t.zone || 'DineIn') === z.id) }));

  const renderTableCard = (table) => {
    const z = zoneOf(table) || BUILTIN_ZONES[0];
    const active = table.active !== false;
    return (
      <div
        key={table.id}
        data-testid="table-card"
        style={{
          background: 'var(--bg-card)',
          border: `2px solid ${active ? '#d0d0d0' : '#f1f1f1'}`,
          borderTop: `5px solid ${z.color}`,
          borderRadius: '14px', padding: '0.9rem 1rem',
          opacity: active ? 1 : 0.6,
          boxShadow: '0 4px 15px rgba(0,0,0,0.03)',
          display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '0.6rem'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
          <div style={{ minWidth: 0 }}>
            <span style={{ fontSize: '0.72rem', fontWeight: '800', color: z.color }}>{z.name}</span>
            <h3 style={{ fontSize: '1.25rem', fontWeight: '900', margin: '0.1rem 0 0 0', color: 'var(--text-main)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {isNaN(table.name) ? table.name : `${th ? 'โต๊ะ' : 'Table'} ${table.name}`}
            </h3>
            {Number(table.seats) > 0 && (
              <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 700 }}>{th ? `${table.seats} ที่นั่ง` : `${table.seats} seats`}</span>
            )}
          </div>
          <button
            onClick={() => handleToggleActive(table.id)}
            style={{
              background: active ? '#dcfce7' : '#fee2e2', color: active ? '#15803d' : '#b91c1c',
              border: 'none', borderRadius: '20px', padding: '0.25rem 0.6rem',
              fontWeight: '800', fontSize: '0.72rem', cursor: 'pointer', whiteSpace: 'nowrap'
            }}
          >
            {active ? (th ? 'เปิดใช้งาน' : 'Active') : (th ? 'ปิดใช้งาน' : 'Disabled')}
          </button>
        </div>

        <div style={{ background: tint(z.color, 0.08), color: '#141414', padding: '0.4rem 0.6rem', borderRadius: '8px', fontWeight: '700', fontSize: '0.78rem', display: 'flex', justifyContent: 'space-between', gap: 6 }}>
          <span style={{ color: '#5a5a5a' }}>{th ? 'ราคา' : 'Price'}</span>
          <span style={{ textAlign: 'right' }}>{zonePriceText(z, lang)}</span>
        </div>

        <div style={{ display: 'flex', gap: '0.4rem', borderTop: '1px solid #e4e4e4', paddingTop: '0.6rem' }}>
          {z.kind !== 'delivery' && (
            <button
              onClick={() => handleGenerateQR(table)}
              style={{ flex: 1, background: '#141414', color: '#ffffff', border: 'none', borderRadius: '8px', padding: '0.4rem', fontWeight: '700', fontSize: '0.8rem', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}
              title={th ? 'สร้าง QR สั่งเองสำหรับโต๊ะนี้' : 'Generate Self-Order QR'}
            >
              <QrCode size={14} /><span>QR</span>
            </button>
          )}
          <button onClick={() => handleOpenEditModal(table)} style={{ flex: z.kind === 'delivery' ? 1 : 'none', background: '#f1f1f1', color: '#141414', border: '1px solid #d0d0d0', borderRadius: '8px', padding: '0.4rem 0.6rem', cursor: 'pointer' }} title={th ? 'แก้ไข' : 'Edit'}>
            <Edit2 size={14} />
          </button>
          <button onClick={() => handleDeleteTable(table.id, table.name)} style={{ background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca', borderRadius: '8px', padding: '0.4rem 0.6rem', cursor: 'pointer' }} title={th ? 'ลบ' : 'Delete'}>
            <Trash2 size={14} />
          </button>
        </div>
      </div>
    );
  };

  const previewBase = 100;

  return (
    <div className="admin-page">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', gap: '1rem', flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ fontSize: '1.5rem', fontWeight: '800', margin: 0, color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <LayoutGrid color="#c8102e" size={28} />
            {th ? 'จัดโต๊ะ & โซนราคา' : 'Tables & Price Zones'}
          </h1>
          <p style={{ margin: '0.25rem 0 0 0', color: 'var(--text-muted)', fontSize: '0.9rem' }}>
            {th ? 'แบ่งร้านเป็นโซน ตั้งราคาประจำโซน (บวก/ลด % หรือบาท) แล้วใส่โต๊ะในแต่ละโซน · หน้าขายจะมีปุ่มโซนให้กดสลับ' : 'Split the shop into zones, set a price rule per zone, then add tables. The sales screen gets one button per zone.'}
          </p>
          {branchId && (
            <p style={{ margin: '0.35rem 0 0 0', fontSize: '0.85rem', fontWeight: 700, color: 'var(--text-main)' }}>
              🏠 {th ? `ผังโต๊ะของสาขา: ${branchName}` : `Branch: ${branchName}`}
            </p>
          )}
          {syncMsg && <p style={{ margin: '0.35rem 0 0 0', fontSize: '0.82rem', color: '#b91c1c' }}>{syncMsg}</p>}
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <button
            onClick={() => printQrStickers(qrTablesOf(tables), branchId, branchName)}
            disabled={qrTablesOf(tables).length === 0}
            className="admin-btn secondary"
            style={{ padding: '0.65rem 1.1rem', fontWeight: '800', display: 'flex', alignItems: 'center', gap: '0.5rem', borderRadius: '10px' }}
            title={th ? 'ทุกโต๊ะที่เปิดใช้งาน ยกเว้นโซนเดลิเวอรี่ · A4 แผ่นละ 6 ดวง' : 'All active tables except delivery zones · 6 per A4 page'}
          >
            <Printer size={18} />
            {th ? `พิมพ์ QR ทุกโต๊ะ (${qrTablesOf(tables).length})` : `Print all QR (${qrTablesOf(tables).length})`}
          </button>
        </div>
      </div>
      {/vercel\.app$/i.test(window.location.hostname) && (
        <div style={{ background: '#fdf2f4', border: '1px solid #f07a8a', color: '#7a0a1c', borderRadius: 12, padding: '0.7rem 0.9rem', marginBottom: '1rem', fontSize: '0.88rem', fontWeight: 600 }}>
          {th
            ? `⚠️ ตอนนี้เปิดหลังบ้านจากที่อยู่เดิม (${window.location.host}) — QR ที่พิมพ์จะชี้ไปที่ Vercel · ถ้าจะพิมพ์ QR ชุดใหม่ ให้เปิดหลังบ้านจากที่อยู่ใหม่ของร้านก่อน`
            : `⚠️ You are on the old address (${window.location.host}) — printed QR codes will point to Vercel. Open the admin from the new address to print new QR codes.`}
        </div>
      )}

      {/* QR สั่งกลับบ้าน — ใบเดียวต่อสาขา ไม่ผูกโต๊ะ */}
      <div data-testid="takeaway-qr-card" style={{ background: '#fdf2f4', border: '2px solid #f07a8a', borderRadius: 16, padding: '0.85rem 1.1rem', marginBottom: '1.25rem', display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 320px', minWidth: 0 }}>
          <div style={{ fontWeight: 900, fontSize: '1rem', color: '#7a0a1c' }}>🛍️ {th ? 'QR สั่งกลับบ้าน (วางที่เคาน์เตอร์)' : 'Take-away QR (counter)'}</div>
          <div style={{ fontSize: '0.83rem', color: '#7c2d12', marginTop: 4, lineHeight: 1.6 }}>
            {th
              ? <>ลูกค้าสแกน → สั่ง (ราคากลับบ้าน) + แนบสลิป → ได้<b>เลขที่บิล</b> และส่งใบครัวทันที · หน้าพนักงานขึ้นช่อง <b>#เลขบิล</b> ในโซนห่อกลับบ้าน · ยอดนับเมื่อพนักงานกด <b>"ชำระเรียบร้อย"</b> ตอนลูกค้ามารับ</>
              : <>Customers order at take-away prices and pay; the bill number appears as a tile in the Takehome zone. Sales count when staff press "Paid · print bill".</>}
          </div>
          <div style={{ fontSize: '0.75rem', color: '#7a0a1c', marginTop: 4, wordBreak: 'break-all', fontFamily: 'monospace' }}>{takeawayLinkFor(branchId)}</div>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button onClick={() => printTakeawayPoster(branchId, branchName)} className="admin-btn primary" data-testid="takeaway-qr-print"
            style={{ padding: '0.6rem 1rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6, borderRadius: 10 }}>
            <Printer size={16} /> {th ? 'พิมพ์ป้าย QR' : 'Print poster'}
          </button>
          <button onClick={() => window.open(takeawayLinkFor(branchId), '_blank')} className="admin-btn secondary"
            style={{ padding: '0.6rem 1rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6, borderRadius: 10 }}>
            <QrCode size={16} /> {th ? 'เปิดลองสั่ง' : 'Open'}
          </button>
        </div>
      </div>

      {/* ── ปุ่มโซน ── */}
      <div data-testid="zone-bar" style={{ background: 'var(--bg-card)', border: '1px solid #e4e4e4', borderRadius: 16, padding: '0.9rem', marginBottom: '1rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.65rem', gap: 8, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: '1rem', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: 6 }}><MapPin size={18} color="#c8102e" /> {th ? `โซนในร้าน (${zones.length})` : `Zones (${zones.length})`}</strong>
          <button onClick={openNewZone} data-testid="zone-add" className="admin-btn primary" style={{ padding: '0.5rem 0.95rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 6, borderRadius: 10 }}>
            <Plus size={16} /> {th ? 'เพิ่มโซน' : 'Add zone'}
          </button>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button
            onClick={() => setActiveZone('')}
            style={{ padding: '0.6rem 0.95rem', borderRadius: 12, cursor: 'pointer', fontWeight: 800, fontSize: '0.9rem', border: `2px solid ${activeZone === '' ? '#141414' : '#d0d0d0'}`, background: activeZone === '' ? '#141414' : 'white', color: activeZone === '' ? 'white' : '#141414' }}
          >
            {th ? 'ทุกโซน' : 'All'} <span style={{ opacity: 0.7 }}>({tables.length})</span>
          </button>
          {zones.map(z => {
            const on = activeZone === z.id;
            return (
              <button
                key={z.id}
                data-testid="zone-chip"
                onClick={() => setActiveZone(on ? '' : z.id)}
                style={{ padding: '0.45rem 0.85rem', borderRadius: 12, cursor: 'pointer', textAlign: 'left', border: `2px solid ${on ? z.color : tint(z.color, 0.35)}`, background: on ? z.color : tint(z.color, 0.07), color: on ? 'white' : '#141414', minWidth: 120 }}
              >
                <div style={{ fontWeight: 900, fontSize: '0.92rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <i style={{ width: 9, height: 9, borderRadius: 9, background: on ? 'white' : z.color, display: 'inline-block' }} />
                  {z.name} <span style={{ opacity: 0.75, fontWeight: 700 }}>({countIn(z.id)})</span>
                </div>
                <div style={{ fontSize: '0.72rem', fontWeight: 700, opacity: on ? 0.9 : 0.75, marginTop: 1 }}>{zonePriceText(z, lang)}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* ── โซนที่เลือก: ราคา + ปุ่มจัดการ ── */}
      {selectedZone && (
        <div data-testid="zone-detail" style={{ border: `2px solid ${selectedZone.color}`, background: tint(selectedZone.color, 0.05), borderRadius: 16, padding: '0.9rem 1rem', marginBottom: '1rem', display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ flex: '1 1 260px' }}>
            <div style={{ fontWeight: 900, fontSize: '1.15rem', color: selectedZone.color }}>{selectedZone.name}</div>
            <div style={{ fontSize: '0.85rem', color: '#454545', fontWeight: 700, marginTop: 2 }}>
              {kindText(selectedZone.kind, lang)} · {th ? 'ราคา' : 'Price'}: {zonePriceText(selectedZone, lang)}
              {hasAdjust(selectedZone) && <> · {th ? 'เมนู' : 'Item'} {previewBase} ฿ → <b>{adjustPrice(previewBase, selectedZone)} ฿</b></>}
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
            <button onClick={() => handleOpenAddModal(selectedZone.id)} className="admin-btn primary" style={{ padding: '0.5rem 0.9rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 5, borderRadius: 10 }}>
              <Plus size={15} /> {th ? 'เพิ่มโต๊ะ' : 'Add table'}
            </button>
            <button onClick={() => setBulk({ zone: selectedZone.id, prefix: '', from: 1, to: 10, seats: 4 })} className="admin-btn secondary" style={{ padding: '0.5rem 0.9rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 5, borderRadius: 10 }}>
              <Layers size={15} /> {th ? 'เพิ่มหลายโต๊ะ' : 'Add many'}
            </button>
            {selectedZone.kind !== 'delivery' && (
              <button onClick={() => printQrStickers(qrTablesOf(tables.filter(t => String(t.zone || 'DineIn') === selectedZone.id)), branchId, branchName)} disabled={qrTablesOf(tables.filter(t => String(t.zone || 'DineIn') === selectedZone.id)).length === 0} className="admin-btn secondary" style={{ padding: '0.5rem 0.9rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 5, borderRadius: 10 }}>
                <Printer size={15} /> {th ? 'พิมพ์ QR โซนนี้' : 'Print zone QR'}
              </button>
            )}
            <button onClick={() => openEditZone(selectedZone)} data-testid="zone-edit" className="admin-btn secondary" style={{ padding: '0.5rem 0.9rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 5, borderRadius: 10 }}>
              <Edit2 size={15} /> {th ? 'แก้ไขโซน/ราคา' : 'Edit zone'}
            </button>
          </div>
        </div>
      )}

      {/* ── โต๊ะ แยกตามโซน ── */}
      {groups.map(({ zone: z, list }) => (
        <section key={z.id} style={{ marginBottom: '1.4rem' }}>
          {!selectedZone && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: '0.6rem', flexWrap: 'wrap' }}>
              <i style={{ width: 12, height: 12, borderRadius: 4, background: z.color, display: 'inline-block' }} />
              <strong style={{ fontSize: '1.02rem', color: 'var(--text-main)' }}>{z.name}</strong>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', fontWeight: 700 }}>{list.length} {th ? 'โต๊ะ' : 'tables'} · {zonePriceText(z, lang)}</span>
              <button onClick={() => setActiveZone(z.id)} style={{ marginLeft: 'auto', background: 'none', border: 'none', color: z.color, fontWeight: 800, cursor: 'pointer', fontSize: '0.82rem' }}>
                {th ? 'จัดการโซนนี้ ›' : 'Manage ›'}
              </button>
            </div>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '0.85rem' }}>
            {list.map(renderTableCard)}
            <button
              onClick={() => handleOpenAddModal(z.id)}
              style={{ minHeight: 120, border: `2px dashed ${tint(z.color, 0.5)}`, borderRadius: 14, background: 'transparent', color: z.color, fontWeight: 800, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4 }}
            >
              <Plus size={20} /> {th ? `เพิ่มโต๊ะใน ${z.name}` : `Add table to ${z.name}`}
            </button>
          </div>
        </section>
      ))}

      {/* ─── Add/Edit Table Modal ─── */}
      {showModal && (
        <div className="admin-modal-overlay" onClick={() => setShowModal(false)}>
          <div className="admin-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '460px', borderRadius: '20px' }}>
            <div className="admin-modal-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ fontSize: '1.2rem', fontWeight: '800', margin: 0 }}>
                {editingTable ? (th ? '✏️ แก้ไขข้อมูลโต๊ะ' : 'Edit Table') : (th ? '➕ เพิ่มโต๊ะใหม่' : 'Add New Table')}
              </h2>
              <button onClick={() => setShowModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}><X size={20} /></button>
            </div>

            <form onSubmit={handleSaveTable} style={{ marginTop: '1rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div>
                <label style={labelStyle}>{th ? 'ชื่อโต๊ะ / หมายเลขโต๊ะ *' : 'Table Name / Number *'}</label>
                <input type="text" value={tableName} onChange={e => setTableName(e.target.value)} placeholder={th ? 'เช่น 1, A1, VIP 1, Takehome 1' : 'e.g. 1, A1, VIP 1'} required autoFocus style={inputStyle} />
              </div>

              <div>
                <label style={labelStyle}>{th ? 'โซน (กดเลือก)' : 'Zone'}</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                  {zones.map(z => (
                    <button type="button" key={z.id} onClick={() => setTableZone(z.id)} style={{ ...segBtn(tableZone === z.id, z.color), flex: '1 1 45%', textAlign: 'left' }}>
                      <div>{z.name}</div>
                      <div style={{ fontSize: '0.7rem', fontWeight: 700, opacity: 0.8 }}>{zonePriceText(z, lang)}</div>
                    </button>
                  ))}
                </div>
                <span style={{ fontSize: '0.78rem', color: '#5a5a5a', marginTop: '0.35rem', display: 'block' }}>
                  {th ? 'ราคาเมนูของโต๊ะนี้ใช้ตามราคาของโซนที่เลือกโดยอัตโนมัติ' : 'Menu prices for this table follow the zone price.'}
                </span>
              </div>

              <div>
                <label style={labelStyle}>{th ? 'จำนวนที่นั่ง' : 'Seats'}</label>
                <input type="number" min="0" value={seats} onChange={e => setSeats(e.target.value)} style={{ ...inputStyle, maxWidth: 140 }} />
              </div>

              <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.25rem' }}>
                <button type="button" onClick={() => setShowModal(false)} className="admin-btn secondary" style={{ flex: 1 }}>{th ? 'ยกเลิก' : 'Cancel'}</button>
                <button type="submit" className="admin-btn primary" style={{ flex: 1, fontWeight: '800' }}>{th ? 'บันทึก' : 'Save'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── เพิ่มหลายโต๊ะ ─── */}
      {bulk && (
        <div className="admin-modal-overlay" onClick={() => setBulk(null)}>
          <div className="admin-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '440px', borderRadius: '20px' }}>
            <div className="admin-modal-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ fontSize: '1.2rem', fontWeight: '800', margin: 0 }}>{th ? `เพิ่มหลายโต๊ะ · ${(zones.find(z => z.id === bulk.zone) || {}).name || ''}` : 'Add many tables'}</h2>
              <button onClick={() => setBulk(null)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}><X size={20} /></button>
            </div>
            <form onSubmit={handleSaveBulk} style={{ marginTop: '1rem', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              <div>
                <label style={labelStyle}>{th ? 'ตัวอักษรนำหน้า (ไม่ใส่ก็ได้)' : 'Prefix (optional)'}</label>
                <input value={bulk.prefix} onChange={e => setBulk({ ...bulk, prefix: e.target.value })} placeholder={th ? 'เช่น A, B, VIP ' : 'e.g. A, B'} style={inputStyle} />
              </div>
              <div style={{ display: 'flex', gap: '0.6rem' }}>
                <div style={{ flex: 1 }}><label style={labelStyle}>{th ? 'ตั้งแต่เลข' : 'From'}</label><input type="number" value={bulk.from} onChange={e => setBulk({ ...bulk, from: e.target.value })} style={inputStyle} /></div>
                <div style={{ flex: 1 }}><label style={labelStyle}>{th ? 'ถึงเลข' : 'To'}</label><input type="number" value={bulk.to} onChange={e => setBulk({ ...bulk, to: e.target.value })} style={inputStyle} /></div>
                <div style={{ flex: 1 }}><label style={labelStyle}>{th ? 'ที่นั่ง' : 'Seats'}</label><input type="number" min="0" value={bulk.seats} onChange={e => setBulk({ ...bulk, seats: e.target.value })} style={inputStyle} /></div>
              </div>
              <div style={{ fontSize: '0.82rem', color: '#454545', background: '#f6f6f6', borderRadius: 10, padding: '0.55rem 0.7rem', fontWeight: 700 }}>
                {bulkNames(bulk).length > 0
                  ? <>{th ? 'จะได้' : 'Creates'} {bulkNames(bulk).length} {th ? 'โต๊ะ' : 'tables'}: {bulkNames(bulk).slice(0, 6).join(', ')}{bulkNames(bulk).length > 6 ? ` … ${bulkNames(bulk).slice(-1)[0]}` : ''}</>
                  : (th ? 'ช่วงเลขไม่ถูกต้อง (ได้สูงสุดครั้งละ 100 โต๊ะ)' : 'Invalid range (max 100)')}
              </div>
              <div style={{ display: 'flex', gap: '0.75rem' }}>
                <button type="button" onClick={() => setBulk(null)} className="admin-btn secondary" style={{ flex: 1 }}>{th ? 'ยกเลิก' : 'Cancel'}</button>
                <button type="submit" disabled={bulkNames(bulk).length === 0} className="admin-btn primary" style={{ flex: 1, fontWeight: '800' }}>{th ? 'สร้างโต๊ะ' : 'Create'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── เพิ่ม/แก้ไขโซน ─── */}
      {zoneForm && (
        <div className="admin-modal-overlay" onClick={() => setZoneForm(null)}>
          <div className="admin-modal" data-testid="zone-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '500px', borderRadius: '20px' }}>
            <div className="admin-modal-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ fontSize: '1.2rem', fontWeight: '800', margin: 0 }}>{zoneForm.isNew ? (th ? '➕ เพิ่มโซนใหม่' : 'New zone') : (th ? '✏️ แก้ไขโซน & ราคา' : 'Edit zone')}</h2>
              <button onClick={() => setZoneForm(null)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}><X size={20} /></button>
            </div>
            <form onSubmit={handleSaveZone} style={{ marginTop: '1rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div>
                <label style={labelStyle}>{th ? 'ชื่อโซน *' : 'Zone name *'}</label>
                <input value={zoneForm.name} onChange={e => setZoneForm({ ...zoneForm, name: e.target.value })} placeholder={th ? 'เช่น ห้อง VIP, ริมน้ำ, ชั้น 2, บาร์' : 'e.g. VIP room, Riverside, Bar'} required autoFocus style={inputStyle} />
              </div>

              <div>
                <label style={labelStyle}>{th ? 'ประเภทโซน' : 'Zone type'}</label>
                <div style={{ display: 'flex', gap: '0.4rem' }}>
                  {ZONE_KINDS.map(k => (
                    <button type="button" key={k.value} onClick={() => setZoneForm({ ...zoneForm, kind: k.value, priceSet: k.value === 'takehome' ? 'Takehome' : k.value === 'delivery' ? 'Deli' : (zoneForm.kind === k.value ? zoneForm.priceSet : '') })} style={segBtn(zoneForm.kind === k.value)}>
                      {th ? k.th : k.en}
                    </button>
                  ))}
                </div>
                <span style={{ fontSize: '0.76rem', color: '#5a5a5a', marginTop: '0.3rem', display: 'block' }}>
                  {th ? 'ใช้กำหนดหัวใบครัว · โซนเดลิเวอรี่ไม่มี QR โต๊ะ' : 'Sets the kitchen-ticket header · delivery zones have no table QR'}
                </span>
              </div>

              <div style={{ border: '2px solid #c8102e', background: '#fdf2f4', borderRadius: 14, padding: '0.85rem' }}>
                <div style={{ fontWeight: 900, color: '#a50d25', marginBottom: '0.6rem' }}>💰 {th ? 'ราคาของโซนนี้' : 'Zone price'}</div>
                <label style={labelStyle}>{th ? 'ใช้ชุดราคาของเมนู' : 'Menu price set'}</label>
                <select value={zoneForm.priceSet} onChange={e => setZoneForm({ ...zoneForm, priceSet: e.target.value })} style={{ ...inputStyle, marginBottom: '0.75rem' }}>
                  {PRICE_SETS.map(p => <option key={p.value} value={p.value}>{th ? p.th : p.en}</option>)}
                </select>

                <label style={labelStyle}>{th ? 'ปรับราคาจากชุดราคานี้' : 'Adjust from that price'}</label>
                <div style={{ display: 'flex', gap: '0.4rem', marginBottom: '0.6rem' }}>
                  {[
                    { v: 'none', th: 'ไม่ปรับ', en: 'None' },
                    { v: 'percent', th: '% เปอร์เซ็นต์', en: '% Percent' },
                    { v: 'baht', th: '฿ บาท/รายการ', en: '฿ per item' }
                  ].map(o => (
                    <button type="button" key={o.v} onClick={() => setZoneForm({ ...zoneForm, adjustType: o.v, adjustValue: o.v === 'none' ? 0 : (zoneForm.adjustValue || 10) })} style={segBtn(zoneForm.adjustType === o.v)}>
                      {th ? o.th : o.en}
                    </button>
                  ))}
                </div>
                {zoneForm.adjustType !== 'none' && (
                  <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                    <button type="button" onClick={() => setZoneForm({ ...zoneForm, adjustValue: Math.abs(Number(zoneForm.adjustValue) || 0) })} style={{ ...segBtn(Number(zoneForm.adjustValue) >= 0, '#16a34a'), flex: 'none', padding: '0.55rem 0.8rem' }}>{th ? '+ บวกเพิ่ม' : '+ Add'}</button>
                    <button type="button" onClick={() => setZoneForm({ ...zoneForm, adjustValue: -Math.abs(Number(zoneForm.adjustValue) || 0) })} style={{ ...segBtn(Number(zoneForm.adjustValue) < 0, '#2563eb'), flex: 'none', padding: '0.55rem 0.8rem' }}>{th ? '− ลดราคา' : '− Discount'}</button>
                    <input
                      type="number" min="0" step="1" data-testid="zone-adjust-value"
                      value={Math.abs(Number(zoneForm.adjustValue) || 0)}
                      onChange={e => { const n = Math.abs(Number(e.target.value) || 0); setZoneForm({ ...zoneForm, adjustValue: Number(zoneForm.adjustValue) < 0 ? -n : n }); }}
                      style={{ ...inputStyle, width: 90 }}
                    />
                    <span style={{ fontWeight: 900 }}>{zoneForm.adjustType === 'percent' ? '%' : '฿'}</span>
                  </div>
                )}
                <div style={{ marginTop: '0.7rem', background: 'white', borderRadius: 10, padding: '0.55rem 0.7rem', fontSize: '0.85rem', fontWeight: 700, color: '#141414' }}>
                  {th ? 'ตัวอย่าง: ' : 'Example: '}
                  {[60, 100, 250].map((p, i) => (
                    <span key={p}>{i > 0 ? ' · ' : ''}{p} ฿ → <b style={{ color: '#c8102e' }}>{adjustPrice(p, normalizeZone(zoneForm))} ฿</b></span>
                  ))}
                </div>
              </div>

              <div>
                <label style={labelStyle}>{th ? 'สีของโซน' : 'Colour'}</label>
                <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                  {ZONE_COLORS.map(c => (
                    <button type="button" key={c} onClick={() => setZoneForm({ ...zoneForm, color: c })} aria-label={c}
                      style={{ width: 32, height: 32, borderRadius: 10, background: c, cursor: 'pointer', border: zoneForm.color === c ? '3px solid #141414' : '3px solid white', boxShadow: '0 0 0 1px #d0d0d0' }} />
                  ))}
                </div>
              </div>

              {!zoneForm.isNew && (
                <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                  <button type="button" onClick={() => moveZone(zoneForm, -1)} className="admin-btn secondary" style={{ display: 'flex', alignItems: 'center', gap: 4 }}><ArrowLeft size={14} /> {th ? 'เลื่อนซ้าย' : 'Move left'}</button>
                  <button type="button" onClick={() => moveZone(zoneForm, 1)} className="admin-btn secondary" style={{ display: 'flex', alignItems: 'center', gap: 4 }}>{th ? 'เลื่อนขวา' : 'Move right'} <ArrowRight size={14} /></button>
                  <button type="button" onClick={() => handleDeleteZone(zoneForm)} style={{ marginLeft: 'auto', background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca', borderRadius: 10, padding: '0.5rem 0.8rem', fontWeight: 800, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4 }}>
                    <Trash2 size={14} /> {th ? 'ลบโซน' : 'Delete'}
                  </button>
                </div>
              )}

              <div style={{ display: 'flex', gap: '0.75rem' }}>
                <button type="button" onClick={() => setZoneForm(null)} className="admin-btn secondary" style={{ flex: 1 }}>{th ? 'ยกเลิก' : 'Cancel'}</button>
                <button type="submit" data-testid="zone-save" className="admin-btn primary" style={{ flex: 1, fontWeight: '800' }}>{th ? 'บันทึกโซน' : 'Save zone'}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── QR Code Sticker Modal ─── */}
      {qrModalTable && (
        <div className="admin-modal-overlay" onClick={() => setQrModalTable(null)}>
          <div className="admin-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '380px', borderRadius: '24px', textAlign: 'center', padding: '1.75rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <span style={{ fontSize: '0.9rem', fontWeight: '800', color: '#c8102e' }}>QR Self-Ordering Sticker</span>
              <button onClick={() => setQrModalTable(null)} style={{ background: 'none', border: 'none', cursor: 'pointer' }}><X size={20} /></button>
            </div>

            <div id="table-qr-sticker" style={{ background: '#ffffff', border: '2px solid #141414', borderRadius: '20px', padding: '1.25rem', boxShadow: '0 8px 25px rgba(0,0,0,0.08)' }}>
              <img src="/logo.png" alt="Logo" style={{ width: '48px', height: '48px', borderRadius: '12px', marginBottom: '0.5rem' }} />
              <h3 style={{ fontSize: '1.1rem', fontWeight: '900', margin: '0 0 0.15rem 0', color: '#141414' }}>เสน่ห์</h3>
              <div style={{ fontSize: '1.25rem', fontWeight: '900', color: '#c8102e', margin: '0.25rem 0 0.75rem 0' }}>
                {th ? `โต๊ะ ${qrModalTable.name}` : `Table ${qrModalTable.name}`}
              </div>

              {qrUrl ? (
                <img src={qrUrl} alt="Table QR" style={{ width: '200px', height: '200px', margin: '0 auto', display: 'block' }} />
              ) : (
                <div style={{ height: '200px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>กำลังสร้าง QR...</div>
              )}

              <p style={{ fontSize: '0.8rem', color: '#454545', fontWeight: '700', marginTop: '0.75rem', marginBottom: 0 }}>
                📱 สแกน QR เพื่อสั่งอาหาร & ชำระเงินง่ายๆ ได้ด้วยตนเอง
              </p>
            </div>

            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '1.25rem' }}>
              <button
                onClick={() => printQrStickers([qrModalTable], branchId, branchName)}
                className="admin-btn primary"
                style={{ flex: 1, fontWeight: '800', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}
              >
                <Printer size={16} /> {th ? 'พิมพ์สติกเกอร์' : 'Print Sticker'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ManageTables;
