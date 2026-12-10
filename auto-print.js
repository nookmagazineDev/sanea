// ===============================================================
// Auto Print — Print Server ดึงออเดอร์จาก Google Sheet มาพิมพ์เอง
// ---------------------------------------------------------------
// ปัญหาเดิม: ออเดอร์ที่ลูกค้าสั่งเองผ่าน QR เกิดบนมือถือลูกค้า ไม่มีทาง
// สั่งเครื่องพิมพ์ในร้านได้ ต้องรอให้มีเครื่องเปิดหน้า "ครัว" ค้างไว้และ
// เปิดสวิตช์พิมพ์อัตโนมัติ ถ้าไม่มีใครเปิด ใบครัวก็ไม่ออก
//
// ไฟล์นี้ให้ Print Server (ซึ่งรันค้างอยู่แล้วในร้าน) คอยดึงชีต Orders
// เองทุก ๆ N วินาที เจอบิลสถานะ Pending ที่ยังไม่ได้พิมพ์ก็พิมพ์เลย
// เครื่องเดียวทำหน้าที่นี้ จึงไม่มีปัญหาพิมพ์ซ้ำแบบเปิดหลายจอ
//
// หมายเหตุ: บิลที่แคชเชียร์ปิดเองถูกเขียนเป็นสถานะ Completed อยู่แล้ว
// (พิมพ์ไปตั้งแต่ตอนกดส่งครัว) แถวที่เป็น Pending ในชีต Orders จึงมี
// แต่ออเดอร์จากคีออส/QR เท่านั้น
// ===============================================================

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { printTicket } from './print-ticket.js';
import os from 'node:os';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_FILE = path.join(HERE, 'print-auto-config.json');
// ชื่อเครื่องที่รัน Print Server — ส่งไปตอนดึงคิวใบครัว ระบบจะเตือนได้ถ้ามีหลายเครื่องพิมพ์ใบครัวสาขาเดียวกัน (ใบออกซ้ำ)
const AGENT_NAME = (() => { try { return os.hostname() || 'print-server'; } catch { return 'print-server'; } })();
const STATE_FILE = path.join(HERE, 'print-auto-state.json');

const DEFAULT_CONFIG = {
  enabled: false,
  gasUrl: '',
  // หัวใบของสาขานี้ (ชื่อร้าน ที่อยู่ ...) — หน้าตั้งค่าเครื่องพิมพ์ส่งมาให้ ใช้พิมพ์บนใบครัวอัตโนมัติ
  header: null,
  pollSeconds: 20,
  printers: [],
  // พิมพ์บิลที่ค้างอยู่ก่อนเปิดสวิตช์ด้วยไหม — ปกติไม่ กันพ่นย้อนหลังทีเดียวเป็นสิบใบ
  printBacklogOnStart: false
};

const PRINTED_MAX = 500;
const MENU_TTL_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 3; // พิมพ์ไม่ออกกี่รอบถึงจะเลิกลอง (กันวนพิมพ์ไม่จบเพราะเครื่องพิมพ์ดับ)

let config = { ...DEFAULT_CONFIG };
let printed = new Set();     // บิลที่พิมพ์แล้ว (หรือเลิกลองแล้ว) — คีย์ = เลขบิล|เวลาเปิดบิล
// ไฟล์สถานะรุ่นก่อน 1.16.2 จำแค่เลขบิล — ล้างยอดขายแล้วเลขบิลเริ่ม #001 ใหม่ บิลใหม่จะถูกข้ามเพราะเลขซ้ำ
// เลขเดิมเหล่านี้จึงนับเฉพาะบิลที่เปิดก่อนเวลาที่อัปเดต (legacyBefore) บิลหลังจากนั้นดูคีย์ใหม่อย่างเดียว
let legacyPrinted = new Set();
let legacyBefore = 0;
const orderKey = (o) => `${o.orderNumber}|${o.timestamp || ''}`;
const isPrinted = (o) => {
  if (printed.has(orderKey(o))) return true;
  if (!legacyPrinted.has(String(o.orderNumber))) return false;
  const t = Date.parse(o.timestamp || '');
  return !Number.isFinite(t) || t < legacyBefore;
};
let attempts = new Map();    // เลขบิล -> จำนวนครั้งที่พิมพ์ไม่สำเร็จ
let ticketsDone = new Map(); // บิล (orderKey) -> ใบที่พิมพ์ออกแล้ว ระหว่างลองใหม่ (ลองใหม่เฉพาะใบที่ไม่ออก)
let baselineDone = false;    // รอบแรกหลังเปิดสวิตช์ = ถือว่าบิลที่ค้างอยู่พิมพ์ไปแล้ว
let timer = null;
let polling = false;
let menuCache = { items: [], at: 0 };
// รายการเครื่องพิมพ์ของสาขาจากระบบ (ตั้งค่าเครื่องพิมพ์ในหลังบ้าน) — ดึงมาพร้อมเมนูทุก 5 นาที
// เดิมใช้แต่ชุดที่หน้าตั้งค่าส่งมาเก็บไว้ที่เครื่องนี้ ถ้าไปแก้หมวดจากเครื่องอื่น (มือถือ/หลังบ้าน)
// Print Server ไม่รู้ ใบของ QR ยังออกเครื่องเดิม (เช่น เครื่องดื่มยังไปครัว) — null = ยังไม่ได้ดึง/ระบบไม่มีรายการ ใช้ชุดที่เก็บไว้
let serverPrinters = null;
// สคริปต์ที่ deploy อยู่ยังไม่รู้จัก getKitchenQueue (เวอร์ชันเก่า) → ถอยไปใช้ getLive ตลอดทั้งรอบชีวิตโปรเซส
let legacyGas = false;

const status = {
  lastPollAt: null,
  lastPrintAt: null,
  lastError: null,
  printedCount: 0,
  pendingSeen: 0
};

// ── config / state บนดิสก์ ───────────────────────────────────
const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return fallback;
  }
};

const loadConfig = () => {
  config = { ...DEFAULT_CONFIG, ...readJson(CONFIG_FILE, {}) };
  const state = readJson(STATE_FILE, {});
  const list = Array.isArray(state.printed) ? state.printed.map(String) : [];
  printed = new Set(list.filter(k => k.includes('|')));
  legacyPrinted = new Set(list.filter(k => !k.includes('|')));
  legacyBefore = legacyPrinted.size ? (Number(state.legacyBefore) || Date.now()) : 0;
  if (legacyPrinted.size && !Number(state.legacyBefore)) saveState();   // จำเวลาอัปเดตไว้ เปิดใหม่ครั้งหลังเวลาไม่เลื่อน
  return config;
};

const saveConfig = () => {
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
  } catch (e) {
    console.error('[auto-print] บันทึกไฟล์ตั้งค่าไม่สำเร็จ:', e.message);
  }
};

const saveState = () => {
  try {
    const keep = Array.from(printed).slice(-PRINTED_MAX);
    printed = new Set(keep);
    const legacy = Array.from(legacyPrinted).slice(-PRINTED_MAX);
    fs.writeFileSync(STATE_FILE, JSON.stringify(legacy.length ? { printed: [...legacy, ...keep], legacyBefore } : { printed: keep }, null, 2));
  } catch (e) {
    console.error('[auto-print] บันทึกสถานะไม่สำเร็จ:', e.message);
  }
};

// ── ดึงข้อมูลจาก API ของระบบ (เดิมคือ Google Apps Script ตอนนี้เป็น /api/pos บน SQL Server) ──
const fetchGas = async (action, timeoutMs = 20000) => {
  const url = `${config.gasUrl}${config.gasUrl.includes('?') ? '&' : '?'}action=${action}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
  if (!res.ok) throw new Error(`API ตอบกลับ HTTP ${res.status}`);
  const text = await res.text();
  return JSON.parse(text.replace(/^\uFEFF/, ''));
};

// คิวใบครัวแบบเบา ๆ — ถ้าปลายทางที่ตั้งไว้ยังไม่มี action นี้ ให้ถอยไปใช้ getLive แบบเดิม
const fetchQueue = async () => {
  if (!legacyGas) {
    // receipts=1 → ระบบส่งบิลที่สลิปผ่านอัตโนมัติมาให้พิมพ์ใบเสร็จด้วย (เฉพาะ Print Server ที่รู้สาขาของตัวเอง)
    const data = await fetchGas('getKitchenQueue&agent=' + encodeURIComponent(AGENT_NAME) + (configBranch() ? '&receipts=1' : ''));
    if (!data || data.error !== 'Unknown GET action') return data;
    legacyGas = true;
    console.warn('[auto-print] ปลายทางที่ตั้งไว้ยังไม่รู้จัก getKitchenQueue — ใช้ getLive แทน (อัปเดต API เป็นเวอร์ชันใหม่จะเบากว่า)');
  }
  return await fetchGas('getLive');
};

// เมนูใช้หาว่าแต่ละรายการต้องไปออกที่เครื่องไหน (printerId) — เปลี่ยนไม่บ่อย cache ไว้ 5 นาที
const getMenu = async () => {
  if (Date.now() - menuCache.at < MENU_TTL_MS) return menuCache.items;
  try {
    const data = await fetchGas('getStatic');
    const items = Array.isArray(data && data.menu) ? data.menu : [];
    menuCache = { items, at: Date.now() };
    serverPrinters = branchPrinters(data && data.printers);
  } catch (e) {
    console.warn('[auto-print] ดึงเมนูไม่สำเร็จ ใช้เครื่องพิมพ์ครัวเป็นค่าเริ่มต้น:', e.message);
    menuCache = { items: menuCache.items, at: Date.now() };
  }
  return menuCache.items;
};

// สาขาของ Print Server นี้ = ?branch= ใน URL ที่หน้าตั้งค่าส่งมา
const configBranch = () => {
  try { return new URL(config.gasUrl).searchParams.get('branch') || ''; } catch { return ''; }
};

// เครื่องพิมพ์ของสาขานี้จากระบบ รวมกับชุดที่เก็บไว้ (ฟิลด์ที่ระบบส่งมาว่าง ใช้ค่าที่เก็บไว้) — ตรรกะเดียวกับ mergeServerPrinters ของหน้าเว็บ
// ไม่รู้สาขา หรือระบบไม่มีเครื่องพิมพ์ของสาขานี้ → null (ใช้ชุดที่เก็บไว้เหมือนเดิม)
export const branchPrinters = (list, branch = configBranch(), local = config.printers || []) => {
  if (!branch || !Array.isArray(list)) return null;
  const mine = list.filter(p => p && (!p.branchId || String(p.branchId) === String(branch)));
  if (mine.length === 0) return null;
  return mine.map(p => {
    const old = local.find(l => String(l.id) === String(p.id)) || local.find(l => l.ip && l.ip === p.ip);
    if (!old) return p;
    const merged = { ...old, ...p };
    Object.keys(p).forEach(k => { if ((p[k] === '' || p[k] === undefined || p[k] === null) && old[k] !== undefined) merged[k] = old[k]; });
    return merged;
  });
};

// ── ประกอบบิลจากแถวในชีต Orders (ตรรกะเดียวกับหน้าเว็บ) ──────
// แถวที่ ItemDetail ขึ้นต้นด้วย ↳ คือตัวเลือกของรายการก่อนหน้า ไม่ใช่รายการใหม่
export const buildOrdersFromRows = (rows = []) => {
  const grouped = {};
  const order = [];
  rows.forEach(row => {
    const num = row.OrderNumber;
    if (!num) return;
    if (!grouped[num]) {
      grouped[num] = {
        id: num,
        orderNumber: num,
        customerDetails: { name: row.CustomerName, address: row.Address },
        items: [],
        total: parseFloat(row.TotalAmount) || 0,
        status: String(row.Status || 'pending').toLowerCase(),
        recordedBy: row.RecordedBy || '',
        timestamp: row.OrderStartTime || row.Timestamp
      };
      order.push(num);
    } else if (String(row.Status || '').toLowerCase() === 'pending') {
      grouped[num].status = 'pending';
    }
    const detail = typeof row.ItemDetail === 'string' ? row.ItemDetail : String(row.ItemDetail || '');
    const isSubItem = detail.trim().startsWith('↳');
    if (isSubItem && grouped[num].items.length > 0) {
      const last = grouped[num].items[grouped[num].items.length - 1];
      if (!last.subItems) last.subItems = [];
      last.subItems.push(detail);
    } else {
      const qty = Number(row.Quantity) || 1;
      grouped[num].items.push({
        isFlattened: true,
        name: qty > 1 ? `${detail} (x${qty})` : detail,
        dining: row.DiningOption
      });
    }
  });
  return order.map(num => grouped[num]);
};

// ── จับคู่รายการกับเครื่องพิมพ์ (ตรรกะเดียวกับ src/utils/printerRouting.js) ──
const stripQty = (name) => String(name || '').replace(/\s*\(x\d+\)\s*$/, '').trim();

const activePrinters = () => serverPrinters || config.printers || [];
const printersWithIp = () => activePrinters().filter(p => p && p.ip);

const printerByType = (type) => printersWithIp().find(p => p.type === type) || null;

const fallbackKitchenPrinter = () =>
  printerByType('kitchen') || printerByType('bar') || printersWithIp().find(p => p.type !== 'queue') || null;

const printerCategories = (p) => (Array.isArray(p && p.categories) ? p.categories : []).map(String).filter(Boolean);

// เมนูตั้งเครื่องไว้ → เครื่องครัว/บาร์ที่เลือกหมวดของเมนูนี้ (ทุกเครื่องที่ตรง) → เครื่องครัวที่ไม่จำกัดหมวด
const printersForItem = (item, menu) => {
  const name = stripQty(item.name);
  const menuItem = menu.find(m => stripQty(m.name) === name || (m.nameEn && stripQty(m.nameEn) === name));
  const byId = menuItem && menuItem.printerId
    ? printersWithIp().find(p => String(p.id) === String(menuItem.printerId))
    : null;
  if (byId) return [byId];

  const category = String((menuItem && menuItem.category) || '');
  if (category) {
    const byCategory = printersWithIp().filter(p =>
      ['kitchen', 'bar', 'receipt'].includes(p.type) && printerCategories(p).includes(category));
    if (byCategory.length > 0) return byCategory;
  }

  const general =
    printersWithIp().find(p => p.type === 'kitchen' && printerCategories(p).length === 0) ||
    printersWithIp().find(p => p.type === 'bar' && printerCategories(p).length === 0) ||
    fallbackKitchenPrinter();
  return general ? [general] : [];
};

// ขนาด/ฟอนต์ของใบครัว — ตรรกะเดียวกับ printerRouting.js (ครัว/บาร์ = ฟอนต์คณิตเป็นค่าเริ่มต้น)
const effectivePrintStyle = (printer) => {
  const st = printer && printer.printStyle && typeof printer.printStyle === 'object' && !Array.isArray(printer.printStyle) ? printer.printStyle : {};
  const kitchenish = ['kitchen', 'bar'].includes(printer && printer.type);
  return { ...st, font: kitchenish && st.font !== 'printer' ? 'kanit' : 'printer' };
};

const printsSeparately = (printer) =>
  !!printer && printer.printMode === 'separate' && ['kitchen', 'bar'].includes(printer.type);

// ตัวเลือกในป๊อปอัพที่เป็นเมนูของหมวดที่มีเครื่องเฉพาะ (เช่น เครื่องดื่มในชุด → บาร์) — ตรรกะเดียวกับ printerRouting.js
const parseOptionText = (raw) => {
  let name = String(raw || '').replace(/^\s*(↳|•)\s*/, '').trim();
  let count = 1;
  const m = name.match(/\s*×\s*(\d+)\s*$/);
  if (m) { count = parseInt(m[1], 10) || 1; name = name.slice(0, m.index).trim(); }
  return { name, count };
};
// (ตรรกะเดียวกับ printerRouting.js) ตัวเลือกหลายอย่างที่บันทึกรวมเป็นบรรทัดเดียว (บิลจากหน้าลูกค้าสั่งเอง/QR: "↳ เป๊บซี่, สละลอยแก้ว") → แยกทีละตัว
// ไม่งั้นจับคู่ชื่อเมนูไม่ได้ ของในชุดที่ต้องไปเครื่องอื่น (เครื่องดื่ม/ของหวาน) เลยค้างอยู่ในใบครัว
// หมายเหตุ (📝 …) อยู่ท้ายสุดเสมอและอาจมีจุลภาคในข้อความ → ไม่แยกตั้งแต่หมายเหตุเป็นต้นไป
// ข้อความทั้งบรรทัดตรงกับชื่อเมนูอยู่แล้ว (ชื่อเมนูมีจุลภาค) → ไม่แยก
const splitOptionList = (list = [], isMenuName = () => false) => (Array.isArray(list) ? list : []).flatMap(raw => {
  const s = String(raw ?? '');
  const prefix = (s.match(/^\s*↳\s*/) || [''])[0];
  const text = s.slice(prefix.length);
  if (!text.includes(', ') || /^\s*📝/.test(text) || isMenuName(text.trim())) return [raw];
  const parts = text.split(', ');
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    if (/^\s*📝/.test(parts[i])) { out.push(parts.slice(i).join(', ')); break; }
    if (parts[i].trim()) out.push(parts[i].trim());
  }
  return out.map(p => prefix + p);
});

const dedicatedPrintersFor = (menuItem) => {
  if (!menuItem) return [];
  const byId = menuItem.printerId ? printersWithIp().find(p => String(p.id) === String(menuItem.printerId)) : null;
  if (byId) return [byId];
  const category = String(menuItem.category || '');
  if (!category) return [];
  return printersWithIp().filter(p => ['kitchen', 'bar', 'receipt'].includes(p.type) && printerCategories(p).includes(category));
};

// เมนูที่เป็น "ชุด" ไม่มีอาหารของตัวเอง (ตรรกะเดียวกับ printerRouting.js): มีเมนูที่เพิ่มอัตโนมัติ
// หรือถูกเลือกจากป๊อปอัพของเมนูอื่นแบบแยกรายการ (เช่น SET B ที่สั่งพ่วงกับข้าวมันไก่)
// ป๊อปอัพของเมนู: [{ separate, items }] · ตัวเลือก = เมนูในหมวดที่ตั้ง (กรองเฉพาะรายการที่เลือกไว้ ถ้ามี) — แบบเดียวกับ OrderWizardModal
const popupsOfMenu = (m, menu) => {
  const cfg = m && m.popupConfig && typeof m.popupConfig === 'object' ? m.popupConfig : {};
  const out = [];
  [1, 2, 3, 4, 5, 6].forEach(n => {
    if (cfg[`hasPopup${n}`] === false) return;
    const only = (Array.isArray(cfg[`popup${n}Items`]) ? cfg[`popup${n}Items`] : []).map(x => String(x && typeof x === 'object' ? x.id : x));
    const cat = String(cfg[`popup${n}Category`] || '');
    if (!cat && !only.length) return;
    const items = menu.filter(o => (!cat || String(o.category || '') === cat) && (!only.length || only.includes(String(o.id))));
    out.push({ separate: cfg[`popup${n}Separate`] !== false, items });
  });
  return out;
};

// ชุด → id ของเมนูที่เลือกจากป๊อปอัพแบบแยกรายการของชุดนั้น (ของในชุด SET A ที่ขึ้นเป็นบรรทัดของตัวเอง)
const separateChildIds = (m, menu = []) => new Set(popupsOfMenu(m, menu).filter(pp => pp.separate).flatMap(pp => pp.items.map(o => String(o.id))));

const containerMenuIds = (menu = [], isDedicated = () => false) => {
  const popupsOf = (m) => popupsOfMenu(m, menu);
  // เมนูที่ถูกเลือกจากป๊อปอัพของเมนูอื่นแบบแยกรายการ (เช่น SET B ที่สั่งพ่วงกับข้าวมันไก่)
  const addOn = new Set();
  menu.forEach(m => popupsOf(m).forEach(pp => { if (pp.separate) pp.items.forEach(o => addOn.add(String(o.id))); }));
  const ids = new Set();
  menu.forEach(m => {
    const id = String(m && m.id);
    // มีเมนูที่เพิ่มอัตโนมัติ = อาหารพิมพ์เป็นบรรทัดของตัวเองอยู่แล้ว
    if (Array.isArray(m && m.bundledItems) && m.bundledItems.length) { ids.add(id); return; }
    // ชุดเสริมที่ไม่มีอาหารของตัวเอง: ป๊อปอัพของชุดแต่ละอันเป็นแบบ "แยกรายการ" (ของที่เลือกพิมพ์เป็นบรรทัดของตัวเอง เช่น SET A)
    // หรือมีแต่ของที่ออกเครื่องอื่น (เครื่องดื่ม/ของหวาน เช่น SET B)
    const own = popupsOf(m);
    if (addOn.has(id) && own.length && own.every(pp => pp.separate || (pp.items.length && pp.items.every(isDedicated)))) ids.add(id);
  });
  return ids;
};

// ชื่อราคาตามช่องทางขาย (ปกติ / Takehome / Deli / Grab …) ที่ติดมากับรายการ — ครัวไม่ต้องใช้ (หัวใบบอกประเภทอยู่แล้ว)
// ตัดออกจากใบครัว/บาร์ ไม่งั้นชุดเสริมดูเหมือนยังมีตัวเลือกเหลือ แล้วพิมพ์ "1x SET … › ปกติ" ออกมาเปล่า ๆ
const CHANNEL_PRICE_NAMES = new Set(['ปกติ', 'ราคาปกติ', 'takehome', 'take home', 'takeaway', 'ห่อกลับบ้าน', 'กลับบ้าน', 'ห่อกลับ',
  'deli', 'delivery', 'เดลิเวอรี่', 'lineman', 'grab', 'shopee']);
const isChannelPriceLabel = (raw) => CHANNEL_PRICE_NAMES.has(String(raw ?? '').replace(/^\s*(↳|•)\s*/, '').trim().toLowerCase());

// พิมพ์ 1 บิล แยกใบตามเครื่องพิมพ์ของแต่ละเมนู — คืน { success, printed, total, error, doneKeys, failedTickets }
// done = ใบที่พิมพ์ออกแล้วในรอบก่อน (ลองใหม่เฉพาะใบที่ไม่ออก — เครื่องดื่มไม่ออกซ้ำเพราะเครื่องครัวดับ)
const ticketKey = (printer, items) => `${String(printer.ip || printer.id).trim().toLowerCase()}|${JSON.stringify(items.map(i => [i.name, i.subItems || []]))}`;
const printOrder = async (order, menu, done = new Set()) => {
  const groups = new Map();
  // รวมตามเครื่องจริง (IP) — เครื่องเดียวกันที่ตั้งไว้สองรายการออกใบเดียว
  const keyOf = (printer) => String(printer.ip || printer.id).trim().toLowerCase();
  const add = (printer, item) => {
    const key = keyOf(printer);
    if (!groups.has(key)) groups.set(key, { printer, items: [] });
    const g = groups.get(key);
    if (!g.items.includes(item)) g.items.push(item);
  };
  const containerIds = containerMenuIds(menu, (m) => dedicatedPrintersFor(m).length > 0);
  // ของในชุดแบบแยกรายการ (SET A) ตามหลังบรรทัดชุดในออเดอร์ — ติดป้าย "จากชุด ..." ให้รายการเหล่านั้น
  let currentSet = null;   // { name, ids }
  const isMenuName = (n) => menu.some(m => stripQty(m.name) === stripQty(n) || (m.nameEn && stripQty(m.nameEn) === stripQty(n)));
  (order.items || []).forEach(original => {
    const rawItem = (original.subItems || []).some(x => String(x ?? '').includes(', '))
      ? { ...original, subItems: splitOptionList(original.subItems, isMenuName) }
      : original;
    let item = (rawItem.subItems || []).some(isChannelPriceLabel)
      ? { ...rawItem, subItems: rawItem.subItems.filter(x => !isChannelPriceLabel(x)) }
      : rawItem;
    const targets = printersForItem(item, menu);
    // ตัวเลือกที่เป็นเมนูของหมวดที่มีเครื่องเฉพาะ → ไปเครื่องนั้นเป็นรายการของตัวเอง และเอาออกจากใบของรายการหลัก
    const parentName = stripQty(item.name);
    const parentMenu = menu.find(m => stripQty(m.name) === parentName || (m.nameEn && stripQty(m.nameEn) === parentName));
    if (parentMenu && currentSet && currentSet.ids.has(String(parentMenu.id))) item = { ...item, subItems: [...(item.subItems || []), `↳ จากชุด ${currentSet.name}`] };
    else currentSet = parentMenu && containerIds.has(String(parentMenu.id)) ? { name: parentName, ids: separateChildIds(parentMenu, menu) } : null;
    const parentQty = parseInt((String(item.name || '').match(/\(x(\d+)\)\s*$/) || [])[1], 10) || 1;
    const parentKeys = new Set(targets.map(keyOf));
    const options = item.subItems || [];
    const moved = [];
    options.forEach((raw, idx) => {
      const { name: optName, count } = parseOptionText(raw);
      const optMenu = optName ? menu.find(m => stripQty(m.name) === optName || (m.nameEn && stripQty(m.nameEn) === optName)) : null;
      const elsewhere = dedicatedPrintersFor(optMenu).filter(p => !parentKeys.has(keyOf(p)));
      if (elsewhere.length) moved.push({ idx, printers: elsewhere, name: optName, count });
    });
    let parent = item;
    const movedIdx = new Set(moved.map(m => m.idx));
    const keepIdx = options.map((_, k) => k).filter(k => !movedIdx.has(k));
    const notes = keepIdx.map(k => options[k]).filter(o => /^\s*(↳\s*)?📝/.test(String(o || '')));
    // ชุดที่ไม่มีอาหารของตัวเอง (SET A: ของในชุดพิมพ์เป็นบรรทัดของตัวเอง · SET B: ของในชุดไปออกเครื่องอื่น) ไม่เหลืออะไรให้ครัวทำ → ไม่พิมพ์
    const isContainer = !!parentMenu && containerIds.has(String(parentMenu.id));
    if (isContainer && keepIdx.length === notes.length && (moved.length || !notes.length)) parent = null;
    else if (moved.length) parent = { ...item, subItems: keepIdx.map(k => options[k]) };
    if (parent) targets.forEach(printer => add(printer, parent));
    moved.forEach(m => {
      const q = parentQty * m.count;
      const sub = [`↳ จากชุด ${parentName}`, ...(parent ? [] : notes)];
      m.printers.forEach(printer => add(printer, { isFlattened: true, name: q > 1 ? `${m.name} (x${q})` : m.name, subItems: sub }));
    });
  });

  if (groups.size === 0) {
    return { success: false, printed: 0, total: 0, error: 'ไม่พบเครื่องพิมพ์ที่ใช้งานได้ (ยังไม่ได้ระบุ IP)' };
  }

  const results = [];
  for (const { printer, items } of groups.values()) {
    const tickets = printsSeparately(printer) ? items.map(i => [i]) : [items];
    for (const ticketItems of tickets) {
      const key = ticketKey(printer, ticketItems);
      if (done.has(key)) continue;
      // ใบสั่งอาหารเป็นใบครัวเสมอ แม้ไปออกเครื่องที่ตั้งเป็น "ใบเสร็จ" (เดิมออกเป็นใบเสร็จมีหัวร้าน + เปิดลิ้นชัก)
      const orderData = { ...order, items: ticketItems, printStyle: effectivePrintStyle(printer), ...(config.header ? { header: config.header } : {}) };
      const res = await printTicket({ ip: printer.ip, printerType: 'kitchen', orderData })
        .catch(e => ({ success: false, error: e.message }));
      results.push({ printer, key, orderData, ...res });
    }
  }

  const failed = results.filter(r => !r.success);
  return {
    success: failed.length === 0,
    printed: results.length - failed.length,
    total: results.length,
    doneKeys: results.filter(r => r.success).map(r => r.key),
    failedTickets: failed.map(f => ({ printer: f.printer.name || f.printer.ip, ip: f.printer.ip, error: f.error || 'พิมพ์ไม่สำเร็จ', orderData: f.orderData })),
    error: failed.length ? failed.map(f => `${f.printer.name || f.printer.ip}: ${f.error}`).join(' | ') : null
  };
};

// ใบครัวที่ลองครบแล้วยังไม่ออก → แจ้งระบบ หน้าขายของสาขาขึ้นเตือนพร้อมปุ่มพิมพ์ใหม่ (API รุ่นเก่าไม่รู้จัก = ข้ามไปเงียบ ๆ)
const reportKitchenFail = async (order, res) => {
  try {
    const r = await fetch(config.gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({
        action: 'reportKitchenPrintFail', branch: configBranch(), agent: AGENT_NAME,
        orderNumber: order.orderNumber, error: res.error || '', tickets: res.failedTickets || []
      }),
      signal: AbortSignal.timeout(15000)
    });
    const data = await r.json().catch(() => null);
    if (!data || !data.success) console.warn(`[auto-print] แจ้งหน้าขายเรื่องบิล ${order.orderNumber} ไม่สำเร็จ:`, (data && data.error) || `HTTP ${r.status}`);
  } catch (e) {
    console.warn(`[auto-print] แจ้งหน้าขายเรื่องบิล ${order.orderNumber} ไม่สำเร็จ:`, e.message);
  }
};

// ── ใบเสร็จของบิลที่ลูกค้าสแกน QR แล้วสลิปผ่านการตรวจอัตโนมัติ ──
// ระบบจองบิลให้เครื่องนี้แล้ว (ส่งมาครั้งเดียว) → พิมพ์ที่เครื่องใบเสร็จ ไม่เปิดลิ้นชัก (จ่ายด้วยการโอน)
// พิมพ์ไม่ออก (เครื่องพิมพ์ดับ) → ลองใหม่รอบถัดไป สูงสุด MAX_ATTEMPTS ครั้ง
let receiptQueue = [];   // [{ p, tries }]
const money2 = (n) => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const receiptPrinter = () => printerByType('receipt') || printersWithIp().find(p => p.type !== 'queue') || null;
export const slipReceiptOrder = (p, header = config.header) => {
  const table = String(p.tableNo || '');
  return {
    id: p.orderNumber,
    orderNumber: p.orderNumber,
    dining: p.dining || '',
    noDrawer: true,
    paid: true,
    customerDetails: { name: table ? `โต๊ะ ${table}` : (p.dining || '') },
    items: (p.items || []).map(it => ({
      isFlattened: true,
      name: it.qty > 1 ? `${it.name} (x${it.qty})` : it.name,
      amount: Number(it.amount) || 0,
      subItems: it.options ? String(it.options).split(', ').filter(Boolean) : []
    })),
    summary: [{ label: 'ชำระโดย', value: 'เงินโอน (ตรวจสลิปอัตโนมัติ)', group: 'pay' }],
    total: money2(p.total),
    ...(header ? { header } : {})
  };
};
const printSlipReceipts = async (incoming = []) => {
  incoming.forEach(p => { if (p && p.id && !receiptQueue.some(x => x.p.id === p.id)) receiptQueue.push({ p, tries: 0 }); });
  if (!receiptQueue.length) return 0;
  const printer = receiptPrinter();
  let ok = 0;
  const left = [];
  for (const r of receiptQueue) {
    const res = printer
      ? await printTicket({ ip: printer.ip, orderData: slipReceiptOrder(r.p), printerType: 'receipt' }).catch(e => ({ success: false, error: e.message }))
      : { success: false, error: 'ยังไม่ได้ตั้งเครื่องพิมพ์ใบเสร็จ' };
    if (res && res.success) { ok += 1; console.log(`[auto-print] ใบเสร็จบิล ${r.p.orderNumber} (สลิปผ่าน) พิมพ์แล้ว`); continue; }
    r.tries += 1;
    status.lastError = `ใบเสร็จบิล ${r.p.orderNumber}: ${(res && res.error) || 'พิมพ์ไม่สำเร็จ'}`;
    console.error(`[auto-print] ใบเสร็จบิล ${r.p.orderNumber} พิมพ์ไม่สำเร็จ (ครั้งที่ ${r.tries}): ${(res && res.error) || '-'}`);
    if (r.tries < MAX_ATTEMPTS) left.push(r);
  }
  receiptQueue = left;
  return ok;
};

// ── รอบการทำงานหลัก ─────────────────────────────────────────
export const pollOnce = async ({ force = false } = {}) => {
  if (!config.enabled && !force) return { skipped: 'ปิดสวิตช์อยู่' };
  if (!config.gasUrl) return { skipped: 'ยังไม่ได้ตั้งค่า URL ของ API' };
  if (polling) return { skipped: 'รอบก่อนยังทำงานอยู่' };
  polling = true;
  try {
    const data = await fetchQueue();
    status.lastPollAt = new Date().toISOString();
    status.lastError = null;

    // ใบเสร็จของบิลที่สลิปผ่าน พิมพ์ก่อนใบครัวของบิลเดียวกัน (ใบครัวอยู่ในคิวรอบนี้แล้ว)
    const slipReceipts = Array.isArray(data && data.receipts) ? data.receipts : [];
    if (slipReceipts.length || receiptQueue.length) await getMenu();   // โหลดรายการเครื่องพิมพ์ของสาขาก่อน (มากับเมนู)
    const receiptsPrinted = await printSlipReceipts(slipReceipts);
    const slipOrderNos = new Set(slipReceipts.map(p => String(p.orderNumber || '')));

    const orders = buildOrdersFromRows(Array.isArray(data && data.orders) ? data.orders : []);
    const pending = orders.filter(o => o.status === 'pending');
    status.pendingSeen = pending.length;

    // รอบแรกหลังเปิดเครื่อง/เปิดสวิตช์ — มาร์คของที่ค้างอยู่ว่าพิมพ์แล้ว กันพ่นย้อนหลัง
    if (!baselineDone) {
      baselineDone = true;
      if (!config.printBacklogOnStart) {
        // บิลสลิปผ่านที่เพิ่งได้ใบเสร็จรอบนี้ ยังต้องออกใบครัว — ไม่นับเป็นบิลค้าง
        pending.filter(o => !slipOrderNos.has(String(o.orderNumber))).forEach(o => printed.add(orderKey(o)));
        saveState();
        console.log(`[auto-print] เริ่มทำงาน — ข้ามบิลค้าง ${pending.length} ใบ (ตั้ง printBacklogOnStart=true ถ้าอยากให้พิมพ์ย้อนหลัง)`);
        if (!pending.some(o => slipOrderNos.has(String(o.orderNumber)))) return { baseline: pending.length };
      }
    }

    const fresh = pending.filter(o => !isPrinted(o));
    if (fresh.length === 0) return { printed: 0, pending: pending.length, receipts: receiptsPrinted };

    const menu = await getMenu();
    let okCount = 0;
    for (const order of fresh) {
      const key = String(order.orderNumber);
      const doneKey = orderKey(order);
      const done = ticketsDone.get(doneKey) || new Set();
      const res = await printOrder(order, menu, done);
      (res.doneKeys || []).forEach(k => done.add(k));
      if (res.success) {
        printed.add(doneKey);
        attempts.delete(key);
        ticketsDone.delete(doneKey);
        okCount += 1;
        status.printedCount += 1;
        status.lastPrintAt = new Date().toISOString();
        console.log(`[auto-print] พิมพ์บิล ${key} แล้ว (${res.printed} ใบ)`);
      } else {
        const tries = (attempts.get(key) || 0) + 1;
        attempts.set(key, tries);
        ticketsDone.set(doneKey, done);
        status.lastError = `บิล ${key}: ${res.error}`;
        console.error(`[auto-print] บิล ${key} พิมพ์ไม่สำเร็จ (ครั้งที่ ${tries}): ${res.error}`);
        if (tries >= MAX_ATTEMPTS) {
          printed.add(doneKey); // เลิกลอง ไม่งั้นจะวนพิมพ์บิลเดิมไม่จบ
          attempts.delete(key);
          ticketsDone.delete(doneKey);
          console.error(`[auto-print] เลิกลองบิล ${key} แล้ว — หน้าขายจะขึ้นเตือนให้กดพิมพ์ใหม่`);
          reportKitchenFail(order, res);
        }
      }
    }
    saveState();
    return { printed: okCount, pending: pending.length, tried: fresh.length, receipts: receiptsPrinted };
  } catch (e) {
    status.lastError = e.message;
    console.error('[auto-print] ดึงออเดอร์ไม่สำเร็จ:', e.message);
    return { error: e.message };
  } finally {
    polling = false;
  }
};

const restartTimer = () => {
  if (timer) clearInterval(timer);
  timer = null;
  if (!config.enabled) return;
  const seconds = Math.max(5, Number(config.pollSeconds) || 20);
  timer = setInterval(() => { pollOnce(); }, seconds * 1000);
  pollOnce();
  console.log(`[auto-print] เปิดใช้งาน — ดึงออเดอร์ทุก ${seconds} วินาที`);
};

const publicStatus = () => ({
  ...status,
  enabled: config.enabled,
  pollSeconds: config.pollSeconds,
  printerCount: printersWithIp().length,
  gasConfigured: !!config.gasUrl,
  alreadyPrinted: printed.size
});

// ผูก endpoint เข้ากับ Express app ของ Print Server
export const registerAutoPrint = (app) => {
  loadConfig();

  app.get('/auto-print', (req, res) => {
    res.json({ success: true, config: { ...config, printers: config.printers || [] }, status: publicStatus() });
  });

  // หน้าเว็บส่งค่าที่ตั้งไว้ในเบราว์เซอร์ (รายการเครื่องพิมพ์ + URL ของ API) มาเก็บไว้ที่เครื่องนี้
  // รับได้ทั้งชื่อเดิม gasUrl และชื่อใหม่ apiUrl — เครื่องที่ยังรันโค้ดเก่าจะได้ไม่พัง
  app.post('/auto-print', (req, res) => {
    const body = req.body || {};
    const wasEnabled = config.enabled;
    if (body.apiUrl !== undefined) config.gasUrl = String(body.apiUrl || '');
    if (body.gasUrl !== undefined) config.gasUrl = String(body.gasUrl || '');
    if (body.printers !== undefined) config.printers = Array.isArray(body.printers) ? body.printers : [];
    if (body.header !== undefined) config.header = body.header && typeof body.header === 'object' ? body.header : null;
    if (body.pollSeconds !== undefined) config.pollSeconds = Math.max(5, Number(body.pollSeconds) || 20);
    if (body.printBacklogOnStart !== undefined) config.printBacklogOnStart = !!body.printBacklogOnStart;
    if (body.enabled !== undefined) config.enabled = !!body.enabled;
    saveConfig();
    // ค่าใหม่จากหน้าตั้งค่า → ดึงเมนู/เครื่องพิมพ์ของสาขาใหม่รอบถัดไปเลย ไม่รอครบ 5 นาที
    menuCache = { items: menuCache.items, at: 0 };
    serverPrinters = null;
    // เพิ่งเปิดสวิตช์ = เริ่มนับ baseline ใหม่ ไม่พ่นบิลเก่าที่ค้างอยู่
    if (!wasEnabled && config.enabled) baselineDone = false;
    restartTimer();
    res.json({ success: true, config, status: publicStatus() });
  });

  // ปุ่มทดสอบ: ดึงเดี๋ยวนี้เลยหนึ่งรอบ ไม่ต้องรอครบเวลา
  app.post('/auto-print/run', async (req, res) => {
    const result = await pollOnce({ force: true });
    res.json({ success: !result.error, result, status: publicStatus() });
  });

  restartTimer();
};
