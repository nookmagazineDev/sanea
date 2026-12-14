// ===============================================================
// จับคู่รายการอาหารกับเครื่องพิมพ์ แล้วสั่งพิมพ์แยกใบตามเครื่อง
// ---------------------------------------------------------------
// ลำดับการเลือกเครื่องพิมพ์ของแต่ละรายการ:
//   1) เมนูตั้ง printerId ไว้ (จัดการเมนู / เมนูรายสาขา)
//   2) เครื่องครัว/บาร์ที่เลือกหมวดของเมนูนี้ไว้ (ตั้งค่าเครื่องพิมพ์ > หมวดที่พิมพ์) — ตรงหลายเครื่อง = ออกทุกเครื่อง
//   3) เครื่องครัวที่ไม่ได้จำกัดหมวด → บาร์ที่ไม่จำกัดหมวด → เครื่องครัวเครื่องแรก
// ===============================================================

import { sendPrintJob, checkPrintServer } from './printServer';

const PRINTERS_KEY = 'printers_config';

// ชื่อรายการจากชีตมีจำนวนต่อท้าย เช่น "ข้าวกะเพราหมู (x2)" — ตัดออกก่อนจับคู่เมนู
export const stripQty = (name) => String(name || '').replace(/\s*\(x\d+\)\s*$/, '').trim();

export const getPrinters = () => {
  try {
    const stored = localStorage.getItem(PRINTERS_KEY);
    if (stored) {
      const list = JSON.parse(stored);
      if (Array.isArray(list) && list.length > 0) return list;
    }
  } catch (e) { /* ค่าเสีย ให้ตกไปใช้ค่าเก่าด้านล่าง */ }

  // รองรับเครื่องที่ตั้งค่าไว้ก่อนมีหน้าจัดการหลายเครื่องพิมพ์
  const legacy = [];
  const receiptIp = localStorage.getItem('printer_receipt_ip');
  const kitchenIp = localStorage.getItem('printer_kitchen_ip');
  if (receiptIp) legacy.push({ id: 'legacy-receipt', name: 'ใบเสร็จ', ip: receiptIp, type: 'receipt' });
  if (kitchenIp) legacy.push({ id: 'legacy-kitchen', name: 'ครัว', ip: kitchenIp, type: 'kitchen' });
  return legacy;
};

// ชีตฝั่งเซิร์ฟเวอร์เก็บเครื่องพิมพ์ไว้ไม่ครบทุกฟิลด์ (สคริปต์รุ่นเก่าเก็บแค่ id/name/ip/type)
// ถ้าเอารายการจากเซิร์ฟเวอร์เขียนทับตรง ๆ ค่าที่ตั้งเพิ่มในเครื่องนี้ เช่น printMode (แยกใบ/รวมใบ)
// จะหายไปเองตอน sync รอบถัดไป — ตั้งเสร็จดูเหมือนบันทึกได้ แล้วอยู่ ๆ ก็เด้งกลับเป็นค่าเริ่มต้น
// จึงต้องรวมของเดิมในเครื่องเข้ากับรายการจากเซิร์ฟเวอร์ก่อนบันทึกทับเสมอ
export const mergeServerPrinters = (serverPrinters = [], localPrinters = getPrinters()) => {
  if (!Array.isArray(serverPrinters)) return [];

  const findLocal = (printer) =>
    localPrinters.find(local => String(local.id) === String(printer.id)) ||
    localPrinters.find(local => local.ip && local.ip === printer.ip) ||
    null;

  return serverPrinters.map(printer => {
    const local = findLocal(printer);
    if (!local) return printer;
    // ฟิลด์ที่เซิร์ฟเวอร์ไม่มี (หรือส่งมาเป็นค่าว่าง) ให้คงค่าที่ตั้งไว้ในเครื่องนี้
    const merged = { ...local, ...printer };
    Object.keys(printer).forEach(key => {
      const value = printer[key];
      if ((value === '' || value === undefined || value === null) && local[key] !== undefined) {
        merged[key] = local[key];
      }
    });
    return merged;
  });
};

export const getPrinterByType = (type, printers = getPrinters()) =>
  printers.find(p => p.type === type && p.ip) || null;

export const getPrinterById = (id, printers = getPrinters()) => {
  if (id === undefined || id === null || id === '') return null;
  return printers.find(p => String(p.id) === String(id) && p.ip) || null;
};

// เครื่องสำรอง = เครื่องแรกที่มี IP ยกเว้นเครื่องบัตรคิว (เครื่องหน้าร้านสำหรับลูกค้า ไม่ให้ใบครัว/ใบเสร็จไปออก)
export const firstGeneralPrinter = (printers = getPrinters()) => printers.find(p => p.ip && p.type !== 'queue') || null;

// เครื่องสำหรับใบเสร็จ/ใบแจ้งยอด/ใบกำกับภาษี/ปิดยอด: เครื่องใบเสร็จ → เครื่องแรก (ไม่ใช่เครื่องบัตรคิว)
export const getReceiptPrinter = (printers = getPrinters()) => getPrinterByType('receipt', printers) || firstGeneralPrinter(printers);

// บัตรคิว: เครื่องประเภท "บัตรคิว" ถ้าตั้งไว้ → ไม่มีก็ออกเครื่องใบเสร็จ (แคชเชียร์)
export const getQueuePrinter = (printers = getPrinters()) => getPrinterByType('queue', printers) || getReceiptPrinter(printers);

// เครื่องสำรองสำหรับใบครัว: ครัว → บาร์ → เครื่องแรกที่มี IP (ไม่ใช่เครื่องบัตรคิว)
const fallbackKitchenPrinter = (printers) =>
  getPrinterByType('kitchen', printers) ||
  getPrinterByType('bar', printers) ||
  firstGeneralPrinter(printers) ||
  null;

// หมวดที่เครื่องพิมพ์เลือกไว้ ([] = ไม่จำกัด พิมพ์ได้ทุกหมวด)
export const printerCategories = (printer) =>
  (Array.isArray(printer && printer.categories) ? printer.categories : []).map(String).filter(Boolean);

// เครื่องใบเสร็จเลือกหมวดได้ด้วย — ร้านที่ใช้เครื่องเดียวทั้งใบเสร็จและใบครัวของบางหมวด
const CATEGORY_PRINTER_TYPES = ['kitchen', 'bar', 'receipt'];

// เครื่องพิมพ์ที่รายการนี้ต้องไปออก (อาจมากกว่า 1 เครื่อง) — ดูลำดับที่หัวไฟล์
export const printersForMenuItem = (menuItem, printers = getPrinters()) => {
  const byId = getPrinterById(menuItem?.printerId, printers);
  if (byId) return [byId];

  // ใช้หมวดหลักของเมนู (หมวดเสริมมีไว้แสดงหน้าขายเท่านั้น ไม่งั้นเมนูที่อยู่หลายหมวดจะพิมพ์ซ้ำ)
  const category = String(menuItem?.category || '');
  if (category) {
    const byCategory = printers.filter(p =>
      p.ip && CATEGORY_PRINTER_TYPES.includes(p.type) && printerCategories(p).includes(category)
    );
    if (byCategory.length > 0) return byCategory;
  }

  const general =
    printers.find(p => p.ip && p.type === 'kitchen' && printerCategories(p).length === 0) ||
    printers.find(p => p.ip && p.type === 'bar' && printerCategories(p).length === 0) ||
    fallbackKitchenPrinter(printers);
  return general ? [general] : [];
};


// ── ตัวเลือกในป๊อปอัพที่เป็นเมนูของหมวดที่มีเครื่องเฉพาะ (เช่น เครื่องดื่มในชุด → บาร์) ──
// ใบครัวยังพิมพ์ตัวเลือกใต้รายการหลักเหมือนเดิม และส่งตัวเลือกนั้นไปพิมพ์เป็นรายการของตัวเองที่เครื่องของหมวดนั้นด้วย
// ตัวเลือกจากหน้าขาย: "เป๊ปซี่ ×2" · จากระบบ: "↳ เป๊ปซี่" — ตัดเครื่องหมาย/จำนวนออกก่อนจับคู่ชื่อเมนู
export const parseOptionText = (raw) => {
  let name = String(raw || '').replace(/^\s*(↳|•)\s*/, '').trim();
  let count = 1;
  const m = name.match(/\s*×\s*(\d+)\s*$/);
  if (m) { count = parseInt(m[1], 10) || 1; name = name.slice(0, m.index).trim(); }
  return { name, count };
};

// ตัวเลือกหลายอย่างที่บันทึกรวมเป็นบรรทัดเดียว (บิลจากหน้าลูกค้าสั่งเอง/QR: "↳ เป๊บซี่, สละลอยแก้ว") → แยกทีละตัว
// ไม่งั้นจับคู่ชื่อเมนูไม่ได้ ของในชุดที่ต้องไปเครื่องอื่น (เครื่องดื่ม/ของหวาน) เลยค้างอยู่ในใบครัว
// หมายเหตุ (📝 …) อยู่ท้ายสุดเสมอและอาจมีจุลภาคในข้อความ → ไม่แยกตั้งแต่หมายเหตุเป็นต้นไป
// ข้อความทั้งบรรทัดตรงกับชื่อเมนูอยู่แล้ว (ชื่อเมนูมีจุลภาค) → ไม่แยก
export const splitOptionList = (list = [], isMenuName = () => false) => (Array.isArray(list) ? list : []).flatMap(raw => {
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

// เครื่องเฉพาะของเมนู: เมนูตั้งเครื่องไว้เอง หรือเครื่องที่เลือกหมวดของเมนูนี้ (ไม่รวมเครื่องครัวหลัก)
const dedicatedPrinters = (menuItem, printers) => {
  const byId = getPrinterById(menuItem?.printerId, printers);
  if (byId) return [byId];
  const category = String(menuItem?.category || '');
  if (!category) return [];
  return printers.filter(p => p.ip && CATEGORY_PRINTER_TYPES.includes(p.type) && printerCategories(p).includes(category));
};

// เมนูที่เป็น "ชุด" ไม่มีอาหารของตัวเอง: มีเมนูที่เพิ่มอัตโนมัติ (อาหารพิมพ์เป็นบรรทัดของตัวเองอยู่แล้ว)
// หรือถูกเลือกจากป๊อปอัพของเมนูอื่นแบบแยกรายการ (เช่น SET B ที่สั่งพ่วงกับข้าวมันไก่)
// ป๊อปอัพของเมนู: [{ separate, items }] · ตัวเลือก = เมนูในหมวดที่ตั้ง (กรองเฉพาะรายการที่เลือกไว้ ถ้ามี) — แบบเดียวกับ OrderWizardModal
const popupsOfMenu = (m, allMenu) => {
  const cfg = m && m.popupConfig && typeof m.popupConfig === 'object' ? m.popupConfig : {};
  const out = [];
  [1, 2, 3, 4, 5, 6].forEach(n => {
    if (cfg[`hasPopup${n}`] === false) return;
    const only = (Array.isArray(cfg[`popup${n}Items`]) ? cfg[`popup${n}Items`] : []).map(x => String(x && typeof x === 'object' ? x.id : x));
    const cat = String(cfg[`popup${n}Category`] || '');
    if (!cat && !only.length) return;
    const items = allMenu.filter(o => (!cat || String(o.category || '') === cat) && (!only.length || only.includes(String(o.id))));
    out.push({ separate: cfg[`popup${n}Separate`] !== false, items });
  });
  return out;
};

// ชุด → id ของเมนูที่เลือกจากป๊อปอัพแบบแยกรายการของชุดนั้น (ของในชุด SET A ที่ขึ้นเป็นบรรทัดของตัวเอง)
export const separateChildIds = (m, allMenu = []) => new Set(popupsOfMenu(m, allMenu).filter(pp => pp.separate).flatMap(pp => pp.items.map(o => String(o.id))));

export const containerMenuIds = (allMenu = [], isDedicated = () => false) => {
  const popupsOf = (m) => popupsOfMenu(m, allMenu);
  // เมนูที่ถูกเลือกจากป๊อปอัพของเมนูอื่นแบบแยกรายการ (เช่น SET B ที่สั่งพ่วงกับข้าวมันไก่)
  const addOn = new Set();
  allMenu.forEach(m => popupsOf(m).forEach(pp => { if (pp.separate) pp.items.forEach(o => addOn.add(String(o.id))); }));
  const ids = new Set();
  allMenu.forEach(m => {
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

// ชื่อราคาตามช่องทางขาย (ปกติ / Takehome / Deli / Grab / พนักงาน …) ที่ติดมากับรายการ — ครัวไม่ต้องใช้ (หัวใบบอกประเภทอยู่แล้ว)
// ตัดออกจากใบครัว/บาร์ ไม่งั้นชุดเสริมดูเหมือนยังมีตัวเลือกเหลือ แล้วพิมพ์ "1x SET … › ปกติ" ออกมาเปล่า ๆ
const CHANNEL_PRICE_NAMES = new Set(['ปกติ', 'ราคาปกติ', 'takehome', 'take home', 'takeaway', 'ห่อกลับบ้าน', 'กลับบ้าน', 'ห่อกลับ',
  'deli', 'delivery', 'เดลิเวอรี่', 'lineman', 'grab', 'shopee', 'staff', 'พนักงาน', 'ราคาพนักงาน']);
const isChannelPriceLabel = (raw) => CHANNEL_PRICE_NAMES.has(String(raw ?? '').replace(/^\s*(↳|•)\s*/, '').trim().toLowerCase());

// แบ่งรายการอาหารออกเป็นกลุ่มตามเครื่องพิมพ์ที่ต้องไป
export const groupItemsByPrinter = (items = [], allMenu = [], printers = getPrinters()) => {
  const groups = new Map();
  const unrouted = [];

  // รวมตามเครื่องจริง (IP) — เครื่องเดียวกันที่ตั้งไว้สองรายการ (เช่น ใบเสร็จ + ครัว) ออกใบเดียว ไม่แยกสองใบ
  const keyOf = (printer) => String(printer.ip || printer.id).trim().toLowerCase();
  const findMenu = (n) => allMenu.find(m => stripQty(m.name) === n || (m.nameEn && stripQty(m.nameEn) === n));
  const containerIds = containerMenuIds(allMenu, (m) => dedicatedPrinters(m, printers).length > 0);
  const isContainer = (m) => !!m && containerIds.has(String(m.id));
  const add = (printer, item) => {
    const key = keyOf(printer);
    if (!groups.has(key)) groups.set(key, { printer, items: [] });
    const g = groups.get(key);
    if (!g.items.includes(item)) g.items.push(item);
  };
  // ของในชุดแบบแยกรายการ (SET A) ตามหลังบรรทัดชุดในออเดอร์ — จำชุดล่าสุดไว้ติดป้าย "จากชุด ..." ให้รายการเหล่านั้น
  let currentSet = null;   // { name, ids }
  const withSetLabel = (it, setName) => (it.isFlattened
    ? { ...it, subItems: [...(it.subItems || []), `↳ จากชุด ${setName}`] }
    : { ...it, allPopups: [...(it.allPopups || []), { name: `จากชุด ${setName}`, price: 0 }] });
  const isMenuName = (n) => !!findMenu(stripQty(n));
  items.forEach(original => {
    let rawItem = original;
    if (rawItem.isFlattened && (rawItem.subItems || []).some(x => String(x ?? '').includes(', '))) {
      rawItem = { ...rawItem, subItems: splitOptionList(rawItem.subItems, isMenuName) };
    }
    let item = rawItem.isFlattened && (rawItem.subItems || []).some(isChannelPriceLabel)
      ? { ...rawItem, subItems: rawItem.subItems.filter(x => !isChannelPriceLabel(x)) }
      : rawItem;
    const name = stripQty(item.isFlattened ? item.name : item.food?.name);
    const menuItem = allMenu.find(m => stripQty(m.name) === name || (m.nameEn && stripQty(m.nameEn) === name));
    if (menuItem && currentSet && currentSet.ids.has(String(menuItem.id))) item = withSetLabel(item, currentSet.name);
    else currentSet = isContainer(menuItem) ? { name, ids: separateChildIds(menuItem, allMenu) } : null;
    const targets = printersForMenuItem(menuItem, printers);

    if (targets.length === 0) {
      unrouted.push(item);
      return;
    }
    // ตัวเลือกที่เป็นเมนูของหมวดที่มีเครื่องเฉพาะ → ไปเครื่องนั้นเป็นรายการของตัวเอง และเอาออกจากใบของรายการหลัก
    const parentQty = item.isFlattened
      ? (parseInt((String(item.name || '').match(/\(x(\d+)\)\s*$/) || [])[1], 10) || 1)
      : (Number(item.quantity) || 1);
    const parentKeys = new Set(targets.map(keyOf));
    const options = item.isFlattened ? (item.subItems || []) : (item.allPopups || []).map(p => p && p.name);
    const moved = [];   // [{ idx, printers, name, count }]
    options.forEach((raw, idx) => {
      const { name: optName, count } = parseOptionText(raw);
      const optMenu = optName ? findMenu(optName) : null;
      if (!optMenu) return;
      const elsewhere = dedicatedPrinters(optMenu, printers).filter(p => !parentKeys.has(keyOf(p)));
      if (elsewhere.length) moved.push({ idx, printers: elsewhere, name: optName, count });
    });

    let parent = item;
    let notes = [];
    const movedIdx = new Set(moved.map(m => m.idx));
    const keepIdx = options.map((_, k) => k).filter(k => !movedIdx.has(k));
    notes = keepIdx.map(k => options[k]).filter(o => /^\s*(↳\s*)?📝/.test(String(o || '')));
    // ชุดที่ไม่มีอาหารของตัวเอง (SET A: ของในชุดพิมพ์เป็นบรรทัดของตัวเอง · SET B: ของในชุดไปออกเครื่องอื่น)
    // ไม่เหลืออะไรให้ครัวทำ → ไม่พิมพ์บรรทัดชุด (หมายเหตุของชุดตามไปกับของที่ย้ายไป ถ้าไม่มีของที่ย้าย ยังพิมพ์ชุดพร้อมหมายเหตุ)
    if (isContainer(menuItem) && keepIdx.length === notes.length && (moved.length || !notes.length)) parent = null;
    else if (moved.length) parent = item.isFlattened
      ? { ...item, subItems: keepIdx.map(k => item.subItems[k]) }
      : { ...item, allPopups: keepIdx.map(k => item.allPopups[k]) };
    if (parent) targets.forEach(printer => add(printer, parent));

    moved.forEach(m => {
      const q = parentQty * m.count;
      // หมายเหตุของชุด (เช่น ไม่ใส่น้ำแข็ง) ตามไปด้วยเมื่อชุดไม่ได้พิมพ์ที่ครัว
      const sub = [`↳ จากชุด ${name}`, ...(parent ? [] : notes)];
      m.printers.forEach(printer => add(printer, { isFlattened: true, name: q > 1 ? `${m.name} (x${q})` : m.name, subItems: sub, fromOption: true, _row: item._row }));
    });
  });

  return { groups: Array.from(groups.values()), unrouted };
};

// เครื่องพิมพ์ครัว/บาร์ ตั้งได้ว่าจะพิมพ์รวมใบเดียว หรือแยกใบละรายการ
// (ตั้งที่ จัดการหลังบ้าน > ตั้งค่าเครื่องพิมพ์) ไม่ได้ตั้ง = รวมใบเดียวเหมือนเดิม
// เลือกได้เฉพาะครัวกับบาร์ — ใบเสร็จต้องรวมใบเดียวเสมอ ถึงจะมีค่าค้างอยู่ก็ไม่สน
const SEPARATE_ALLOWED_TYPES = ['kitchen', 'bar'];
// ขนาด/ฟอนต์ที่ส่งไปกับใบครัว — เครื่องครัว/บาร์ใช้ฟอนต์คณิต (พิมพ์เป็นรูป) เป็นค่าเริ่มต้น เลือกกลับเป็นฟอนต์ในเครื่องพิมพ์ได้
// เครื่องประเภทอื่น (เช่น ใบเสร็จที่รับใบครัวบางหมวด) ใช้ฟอนต์ในเครื่องพิมพ์
export const effectivePrintStyle = (printer) => {
  const st = printer && printer.printStyle && typeof printer.printStyle === 'object' && !Array.isArray(printer.printStyle) ? printer.printStyle : {};
  const kitchenish = ['kitchen', 'bar'].includes(printer && printer.type);
  return { ...st, font: kitchenish && st.font !== 'printer' ? 'kanit' : 'printer' };
};

export const printsSeparately = (printer) =>
  !!printer && printer.printMode === 'separate' && SEPARATE_ALLOWED_TYPES.includes(printer.type);

// พิมพ์ใบครัวของออเดอร์ แยกใบไปตามเครื่องพิมพ์ของแต่ละเมนู
// คืนค่า { success, printed, total, error } โดย total = จำนวน "ใบ" ที่สั่งพิมพ์
export const printKitchenOrder = async (order, allMenu = []) => {
  const printers = getPrinters();
  if (printers.length === 0) {
    return { success: false, printed: 0, total: 0, error: 'ยังไม่ได้ตั้งค่าเครื่องพิมพ์ — ไปที่ ตั้งค่าแอดมิน > ตั้งค่าเครื่องพิมพ์' };
  }

  // _row = ลำดับรายการในออเดอร์ — ใช้บอกว่ารายการไหนอยู่ในใบที่พิมพ์ไม่ออก (ให้หน้าขายเปิดให้พิมพ์ใหม่เฉพาะรายการนั้น)
  const { groups } = groupItemsByPrinter((order.items || []).map((it, i) => ({ ...it, _row: i })), allMenu, printers);
  if (groups.length === 0) {
    return { success: false, printed: 0, total: 0, error: 'ไม่พบเครื่องพิมพ์ที่ใช้งานได้ (ยังไม่ได้ระบุ IP Address)' };
  }

  const results = [];
  // ยิงขนานกันได้เฉพาะข้ามเครื่อง — งานของเครื่องเดียวกันต้องส่งทีละใบรอให้จบก่อน
  // เพราะเครื่องความร้อนรับงานได้ทีละงาน ยิงพร้อมกันหลายใบมีสิทธิ์พิมพ์ปนกันหรือหล่นหาย
  await Promise.all(groups.map(async ({ printer, items }) => {
    const tickets = printsSeparately(printer) ? items.map(item => [item]) : [items];
    for (const ticketItems of tickets) {
      const res = await sendPrintJob({
        ip: printer.ip,
        // ใบสั่งอาหารเป็นใบครัวเสมอ แม้ไปออกเครื่องที่ตั้งเป็น "ใบเสร็จ" (ร้านที่มีเครื่องเดียว)
        // — เดิมส่งเป็นใบเสร็จ เลยมีหัวร้าน/ที่อยู่ และเปิดลิ้นชักเก็บเงินทุกครั้งที่ส่งครัว
        printerType: 'kitchen',
        orderData: { ...order, items: ticketItems, printStyle: effectivePrintStyle(printer) }
      });
      results.push({ printer, rows: ticketItems.map(t => t._row), ...res });
    }
  }));

  const failed = results.filter(r => !r.success);
  return {
    success: failed.length === 0,
    failedRows: [...new Set(failed.flatMap(f => f.rows || []))].filter(i => Number.isInteger(i)),
    printed: results.length - failed.length,
    total: results.length,
    error: failed.length
      ? failed.map(f => `${f.printer.name || f.printer.ip}: ${f.error}`).join(' | ')
      : null
  };
};

// ─────────────────────────────────────────────
// ใบแจ้งยอด (check bill) — ให้ลูกค้าตรวจรายการและยอดก่อนจ่าย
// ใช้เครื่องประเภทใบเสร็จเป็นหลัก ไม่มีก็ใช้เครื่องแรกที่มี IP
// printerType 'prebill' บอก Print Server ว่าอย่าเปิดลิ้นชักเก็บเงิน
// ─────────────────────────────────────────────
export const printPreBill = async (order) => {
  const printers = getPrinters();
  const printer = getReceiptPrinter(printers);
  if (!printer) {
    return { success: false, error: 'ยังไม่ได้ตั้งค่าเครื่องพิมพ์ใบเสร็จ — ไปที่ จัดการหลังบ้าน > ตั้งค่าเครื่องพิมพ์' };
  }
  return await sendPrintJob({ ip: printer.ip, printerType: 'prebill', orderData: order });
};

// ใบยกเลิกบิล — ออกเครื่องใบเสร็จ (ไม่เปิดลิ้นชัก)
// Print Server รุ่นเก่าไม่รู้จักใบนี้ จะพิมพ์ออกมาเป็นหัว "ใบเสร็จรับเงิน" → เช็กก่อน ไม่ส่งไปให้พิมพ์ผิดแบบ
// (ต่อ Print Server ตรง ๆ ไม่ได้ เช่นแท็บเล็ต = ส่งผ่านคิวตามปกติ)
export const printVoidBill = async (voidBill) => {
  const printer = getReceiptPrinter(getPrinters());
  if (!printer) {
    return { success: false, error: 'ยังไม่ได้ตั้งค่าเครื่องพิมพ์ใบเสร็จ — ไปที่ จัดการหลังบ้าน > ตั้งค่าเครื่องพิมพ์' };
  }
  const health = await checkPrintServer(2500).catch(() => null);
  const features = health && health.online && health.info ? health.info.features : null;
  if (Array.isArray(features) && !features.includes('voidBill')) {
    return { success: false, outdated: true, error: 'Print Server ยังเป็นรุ่นเก่า พิมพ์ใบยกเลิกบิลไม่ได้ — รัน update-printer.bat ที่คอมเครื่อง Print Server แล้วกดพิมพ์ใหม่' };
  }
  return await sendPrintJob({ ip: printer.ip, printerType: 'voidbill', orderData: { orderNumber: voidBill.orderNumber, voidBill } });
};
