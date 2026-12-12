import React, { useState, lazy, Suspense } from 'react';
import { Routes, Route, useNavigate, Navigate, useLocation } from 'react-router-dom';
import BundleOrderWizard from './components/BundleOrderWizard';
import QueueBoard from './components/QueueBoard';
import QueueStatus from './components/QueueStatus';
import TimerStatus from './components/TimerStatus';
import PosSalesScreen from './components/PosSalesScreen';
import PaymentApprovalListener from './components/PaymentApprovalListener';
import ChunkErrorBoundary from './components/ChunkErrorBoundary';
import PrintStatusToast from './components/PrintStatusToast';
import TableOrderView from './components/TableOrderView';
import LoginScreen from './components/LoginScreen';
import BranchPicker from './components/BranchPicker';
import BranchLanding from './components/BranchLanding';
import { isAllBranches } from './utils/branches';
import { notifyMenuStockChanged } from './utils/menuStock';
import { normalizeRoles, permsOf, hasBackoffice } from './utils/permissions';
// โหลดแบบ lazy: 2 โมดอลนี้ลากไลบรารีหนัก (html2canvas, qrcode) เปิดตอนกดเท่านั้น → bundle หน้าแรกเล็กลง
const SalesSummaryModal = lazy(() => import('./components/SalesSummaryModal'));
const TaxInvoicePage = lazy(() => import('./components/TaxInvoicePage'));
const VoidBillPage = lazy(() => import('./components/VoidBillPage'));
const KioskPaymentAlerts = lazy(() => import('./components/KioskPaymentAlerts'));
const KitchenPrintFailAlerts = lazy(() => import('./components/KitchenPrintFailAlerts'));
const CheckoutModal = lazy(() => import('./components/CheckoutModal'));
// โหลดแบบ lazy: หน้าหลังบ้าน/ครัว/เหล้า/บิลค้าง ไม่ต้องโหลดตอนเปิดหน้าร้าน → เริ่มแอปไวขึ้น
const AdminLayout = lazy(() => import('./components/admin/AdminLayout'));
const Dashboard = lazy(() => import('./components/admin/Dashboard'));
const ManageMenu = lazy(() => import('./components/admin/ManageMenu'));
const ManagePromotions = lazy(() => import('./components/admin/ManagePromotions'));
const ManageCategories = lazy(() => import('./components/admin/ManageCategories'));
const ManageTables = lazy(() => import('./components/admin/ManageTables'));
const ManagePrinters = lazy(() => import('./components/admin/ManagePrinters'));
const ManageReceipt = lazy(() => import('./components/admin/ManageReceipt'));
const ManageUsers = lazy(() => import('./components/admin/ManageUsers'));
const ManageRoles = lazy(() => import('./components/admin/ManageRoles'));
const ActivityLog = lazy(() => import('./components/admin/ActivityLog'));
const ManageBranches = lazy(() => import('./components/admin/ManageBranches'));
const ManageSettings = lazy(() => import('./components/admin/ManageSettings'));
const ManageBanner = lazy(() => import('./components/admin/ManageBanner'));
const Reports = lazy(() => import('./components/admin/Reports'));
const StockCount = lazy(() => import('./components/admin/backoffice/StockCount'));
const MonthClose = lazy(() => import('./components/admin/backoffice/MonthClose'));
const StockWaste = lazy(() => import('./components/admin/backoffice/StockWaste'));
const MenuStockPage = lazy(() => import('./components/admin/MenuStockPage'));
const ManageBOM = lazy(() => import('./components/admin/ManageBOM'));
const ManageDrinkDeposit = lazy(() => import('./components/admin/ManageDrinkDeposit'));
const ReceiveGoods = lazy(() => import('./components/admin/backoffice/ReceiveGoods'));
const OutstandingBills = lazy(() => import('./components/OutstandingBills'));
const LiquorStorage = lazy(() => import('./components/LiquorStorage'));
const StaffStockCount = lazy(() => import('./components/StaffStockCount'));
const CustomerKiosk = lazy(() => import('./components/CustomerKiosk'));
import { resolvePopupSource, flattenPopupConfig, getPriceOptions, categoryDining, resolveNoteConfig, isSetMenu } from './utils/popupConfig';
import { priceForSaleType, readTablesConfig, readTablesLayout, isQrTakeawayTable, sameTable } from './utils/salePricing';
import { tablesOnly, zoneForTable, adjustMenu } from './utils/tableZones';
import { fetchTableTimers } from './utils/timed';
import { categoryVisibleFor } from './utils/categoryVisibility';
import './index.css';
import { sendPrintJob, setReceiptHeader, setPrintBranch, getReceiptHeader } from './utils/printServer';
import { receiptHeaderStyle } from './utils/receiptStyle';
import { print80mm } from './utils/print80mm';
import { getPrinterByType, getPrinters, mergeServerPrinters, printKitchenOrder, printPreBill, printVoidBill } from './utils/printerRouting';
import { makePayQr } from './utils/payQr';
import CancelItemDialog from './components/CancelItemDialog';
import { API_URL, setAuthToken, hasAuthToken, AUTH_REQUIRED_EVENT } from './utils/api';

const MENU_ITEMS = [];

// รหัสสาขานำหน้าเลขบิล — ตัดช่องว่าง/อักขระพิเศษ เป็นตัวพิมพ์ใหญ่ (เช่น "xum" → "XUM")
// กันเลขบิลชนกันข้ามสาขา (แต่ละสาขานับเลขของตัวเองแยกกัน)
// วันที่ในเลขบิล (เวลาไทย ปีเดือนวัน ค.ศ. เช่น 261203) — ตรงกับ billDay() ฝั่งเซิร์ฟเวอร์ (api/_lib/write.js)
const thaiBillDay = () => new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(2, 10).replace(/-/g, '');

const branchPrefix = (b) => {
  const p = String(b || '').trim().toUpperCase().replace(/\s+/g, '').replace(/[^0-9A-Zก-๙]/g, '');
  return p || 'POS';
};

// หน้าพนักงานต้องล็อกอินเสมอ — ยกเว้นระบบที่ยังไม่มีพนักงานคนไหนตั้งรหัสเลย (ติดตั้งใหม่)
// ซึ่งหน้าล็อกอินจะมีปุ่มเข้าแบบตั้งค่าครั้งแรกเป็น DEFAULT_ADMIN ให้ไปสร้างพนักงานก่อน
// (สวิตช์ requireLogin ในตั้งค่าร้านยังมีผลที่ฝั่ง API: ให้เซิร์ฟเวอร์ปฏิเสธคำขอที่ไม่ได้ล็อกอิน)
const hasPin = (u) => u && (u.hasPin === true || String(u.pin ?? '').trim() !== '');
const DEFAULT_ADMIN = { id: 'admin', username: 'admin', branch: 'admin', canCheckout: true, isAdmin: true };


// สร้างข้อมูลใบครัวจากแถวของชีต TableOrders
// ส่งแบบ flattened: ชื่อมี (xN) ต่อท้ายให้เครื่องอ่านจำนวนออก และยัดตัวเลือก/หมายเหตุ
// ลง subItems เพื่อให้ครัวเห็นครบ (เช่น "📝 ไม่ใส่ผัก")
// ประเภทของโต๊ะตามโซนในผังโต๊ะ → หัวใบครัว (ทานที่ร้าน / ห่อกลับบ้าน / Delivery)
// tables = ผังเต็มของสาขา (มีแถวโซน) — ประเภทโซน (kind) ตั้งได้ที่หลังบ้าน > จัดโต๊ะ
const KIND_DINING = { takehome: 'ห่อกลับบ้าน', delivery: 'Delivery' };
const diningForTable = (tables, tableNo) => {
  const z = zoneForTable(tables, tableNo);
  return (z && KIND_DINING[z.kind]) || '';
};

const buildKitchenOrder = (rows, tableNo, id, timestamp, dining = '') => ({
  id,
  dining,
  orderNumber: `โต๊ะ ${tableNo}`,
  customerDetails: { name: `โต๊ะ ${tableNo}`, address: `โต๊ะ ${tableNo}` },
  items: rows.map(row => {
    const qty = Number(row.Quantity) || 1;
    return {
      isFlattened: true,
      name: qty > 1 ? `${row.ItemName} (x${qty})` : row.ItemName,
      subItems: row.Options ? String(row.Options).split(', ').filter(Boolean) : []
    };
  }),
  total: rows.reduce((sum, r) => sum + (Number(r.ItemPrice) || 0) * (Number(r.Quantity) || 1), 0),
  status: 'pending',
  timestamp
});

// ส่งบิลขึ้นระบบ — ถ้าไม่สำเร็จจะโยน Error ที่ message เป็นสาเหตุภาษาคนอ่านรู้เรื่อง
// (ใช้ทั้งตอนชำระเงินและตอนส่งบิลค้างซ้ำ เพื่อให้แถบแจ้งเตือนบอกได้ว่าพังที่เน็ตหรือที่ฐานข้อมูล)
async function postOrderPayload(payload) {
  let res;
  try {
    res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(payload)
    });
  } catch {
    throw new Error('ส่งไม่ถึงเซิร์ฟเวอร์ — เน็ตหลุด หรือ API ไม่ทำงาน');
  }
  const json = await res.json().catch(() => null);
  if (json && json.success === true) return json;
  if (!json) throw new Error(`เซิร์ฟเวอร์ตอบกลับผิดรูปแบบ (HTTP ${res.status})`);
  const raw = String(json.error || 'เซิร์ฟเวอร์ไม่ตอบ success');
  if (/ต่อ SQL Server|Failed to connect|ETIMEOUT|ESOCKET|ECONNREFUSED/i.test(raw)) {
    throw new Error('เซิร์ฟเวอร์ต่อฐานข้อมูล SQL Server ไม่ได้');
  }
  // ข้อความจากเซิร์ฟเวอร์อาจยาวหลายบรรทัด (มีวิธีแก้ต่อท้าย) — เอาแค่บรรทัดแรกพอ
  const firstLine = raw.split('\n')[0];
  throw new Error(firstLine.length > 120 ? firstLine.slice(0, 120) + '…' : firstLine);
}

// คำสั่งเขียนอื่น ๆ ของหน้าขาย (ลงรายการโต๊ะ ลบ/ย้ายรายการ ล้างโต๊ะ เปลี่ยนสถานะครัว)
// เดิมยิงแบบ no-cors ซึ่งอ่านคำตอบไม่ได้เลย — บันทึกพังก็ไม่มีใครรู้ (ครัวทำอาหารแล้วแต่รายการหายจากโต๊ะ ไม่ถูกคิดเงิน)
// คืน JSON ที่เซิร์ฟเวอร์ตอบ (success:false แบบไม่มี error = ไม่พบรายการ เช่นเครื่องอื่นลบไปแล้ว ให้ผู้เรียกตัดสินเอง)
// โยน Error เมื่อส่งไม่ถึง/เซิร์ฟเวอร์ตอบ error · err.retry = ลองซ้ำได้ (เน็ตหลุด / เซิร์ฟเวอร์ล่ม)
// บันทึกการทำงาน (หลังบ้าน > บันทึกการทำงาน) ของเหตุการณ์ที่เกิดที่หน้าเว็บ — ส่งไม่ได้ก็ช่างมัน ไม่กระทบการขาย
function logActivity(body) {
  fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ action: 'logActivity', ...body }) }).catch(() => {});
}
const kitchenItems = (rows) => (rows || []).filter(r => r && r.ItemName).map(r => ({ name: r.ItemName, qty: Number(r.Quantity) || 1, price: (Number(r.ItemPrice) || 0) * (Number(r.Quantity) || 1) }));

async function postApi(body) {
  let res;
  try {
    res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) });
  } catch {
    const err = new Error('ส่งไม่ถึงเซิร์ฟเวอร์ — เน็ตหลุด หรือ API ไม่ทำงาน');
    err.retry = true;
    throw err;
  }
  const json = await res.json().catch(() => null);
  if (json && (json.success === true || !json.error)) return json;
  const raw = String((json && json.error) || `เซิร์ฟเวอร์ตอบกลับผิดรูปแบบ (HTTP ${res.status})`);
  const firstLine = /ต่อ SQL Server|Failed to connect|ETIMEOUT|ESOCKET|ECONNREFUSED/i.test(raw) ? 'เซิร์ฟเวอร์ต่อฐานข้อมูล SQL Server ไม่ได้' : raw.split('\n')[0];
  const err = new Error(firstLine.length > 120 ? firstLine.slice(0, 120) + '…' : firstLine);
  err.retry = !json || res.status >= 500 || /SQL Server|ระบบกำลังบันทึกรายการอื่นอยู่/.test(firstLine);
  throw err;
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ส่งบิลค้างซ้ำเองทุก ๆ เท่านี้ — กรณีเน็ตเครื่องปกติแต่ API/ฐานข้อมูลล่ม จะไม่มี event 'online' มาปลุก
const PENDING_RETRY_MS = 90 * 1000;

// '1.6.2' < '1.7.0' — เทียบเลขเวอร์ชัน Print Server ทีละหลัก
const versionBelow = (v, min) => {
  const a = String(v).split('.').map(n => parseInt(n, 10) || 0);
  const b = String(min).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i++) { if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0); }
  return false;
};

function App() {
  const navigate = useNavigate();
  const location = useLocation();
  const [activeCategory, setActiveCategory] = useState('food');
  const [lang, setLang] = useState('th');
  // ประเภทลูกค้าที่เลือกอยู่ (กำหนดราคาของทุกเมนู) — '' = ราคาปกติ
  const [customerType, setCustomerType] = useState('');
  // ชื่อลูกค้า (ไม่บังคับกรอก)
  const [customerName, setCustomerName] = useState('');
  // เริ่มต้นด้วยค่าว่างเพื่อให้ระบบบังคับให้ผู้ใช้เลือกโต๊ะก่อนสั่งอาหาร
  const [tableNumber, setTableNumber] = useState('');

  // Users & Auth — seed from cache so login shows immediately without waiting for the API
  const [users, setUsers] = useState(() => {
    try { return JSON.parse(localStorage.getItem('cached_users') || '[]'); } catch { return []; }
  });
  // ให้ล็อกอินใหม่ทุกครั้งที่เปิดโปรแกรม — ไม่กู้สถานะล็อกอินเดิมจาก localStorage
  // (ยังไม่เปิดบังคับล็อกอิน → ข้ามหน้าล็อกอิน เข้าเป็นแอดมินทันที)
  const [currentUser, setCurrentUser] = useState(null);
  // ล้าง key เก่าที่เคยจำล็อกอินไว้ (เผื่อเครื่องที่อัปเดตมาจากเวอร์ชันก่อน)
  React.useEffect(() => {
    try { localStorage.removeItem('current_user'); } catch {}
  }, []);

  // สิทธิ์แอดมิน: รองรับ flag isAdmin จากชีต และเผื่อ user ชื่อ admin
  const isAdmin = !!(currentUser && (currentUser.isAdmin === true || currentUser.isAdmin === 'TRUE' || String(currentUser.username || '').toLowerCase() === 'admin'));
  // ตำแหน่งและสิทธิ์ (หลังบ้าน › ตำแหน่งและสิทธิ์) — มากับ getStatic · ยังไม่ได้ตั้ง = สิทธิ์แบบเดิมของแอดมิน/แคชเชียร์/พนักงาน
  // ปิดรับออเดอร์ QR ของสาขานี้ (หน้าขาย › เพิ่มเติม › ปิดรับออเดอร์ QR) — มากับ getStatic · null = เปิดรับปกติ
  const [kioskClosed, setKioskClosed] = useState(() => {
    try { return JSON.parse(localStorage.getItem('gas_all_data') || '{}').kioskClosed || null; } catch { return null; }
  });
  const [rolesCfg, setRolesCfg] = useState(() => {
    try { return normalizeRoles(JSON.parse(localStorage.getItem('gas_all_data') || '{}').roles || null); } catch { return normalizeRoles(null); }
  });
  const perms = React.useMemo(() => permsOf(currentUser, rolesCfg), [currentUser, rolesCfg]);
  const can = React.useCallback((key) => isAdmin || perms.has(key), [isAdmin, perms]);
  // "แคชเชียร์" ในโค้ด = ผู้ใช้ที่ไม่ใช่แอดมินแต่เข้าหลังบ้านได้บางหน้า (ตำแหน่งที่ติ๊กเมนูหลังบ้านไว้อย่างน้อย 1 หน้า)
  const isCashier = !isAdmin && hasBackoffice(perms);
  // สาขาของเครื่องนี้ — เลือกที่หน้าแรก (เลือกสาขา → หน้าพนักงาน/หน้าลูกค้า) เครื่องจำไว้
  const [deviceBranch, setDeviceBranchState] = useState(() => {
    try { return localStorage.getItem('device_branch') || ''; } catch { return ''; }
  });
  const setDeviceBranch = (id) => {
    setDeviceBranchState(id || '');
    try { if (id) localStorage.setItem('device_branch', id); else localStorage.removeItem('device_branch'); } catch {}
  };
  // สาขาของผู้ใช้ปัจจุบัน = คอลัม A ของชีต Users (branch) — ใช้บันทึกลง Orders.RecordedBy และกรองรายงาน
  // ยังไม่บังคับล็อกอิน (เข้าเป็นแอดมินอัตโนมัติ) → ใช้สาขาที่เลือกไว้ที่หน้าแรกของเครื่องนี้
  const userBranch = String(currentUser?.branch || currentUser?.id || currentUser?.username || '').trim();
  const branch = currentUser === DEFAULT_ADMIN && deviceBranch ? deviceBranch : userBranch;
  const isLandingPath = location.pathname === '/';
  // สาขาที่หน้าจอนี้ทำงานอยู่ — หน้าลูกค้าสั่งเอง (QR โต๊ะ) ใช้ ?b= จากลิงก์ ส่วนหน้าร้านใช้สาขาของผู้ใช้ที่ล็อกอิน
  const isKioskPath = location.pathname.includes('/kiosk') || location.pathname.includes('/self-order');
  const kioskBranchParam = isKioskPath ? (new URLSearchParams(location.search).get('b') || '').trim() : '';
  // POS Settings (service charge, VAT)
  const [posSettings, setPosSettings] = useState(() => {
    try { return JSON.parse(localStorage.getItem('pos_settings') || '{}'); } catch { return {}; }
  });
  // QR/ลิงก์เก่าที่ใช้รหัสสาขาเดิม (เช่น ?b=admin) → สาขาจริง ตามที่ตั้งในหลังบ้าน > สาขา (settings.branchAliases)
  const rawActiveBranch = kioskBranchParam || branch;
  const activeBranch = React.useMemo(() => {
    const map = posSettings && posSettings.branchAliases;
    const hit = map && typeof map === 'object' ? map[String(rawActiveBranch).toLowerCase()] : '';
    return hit ? String(hit) : rawActiveBranch;
  }, [posSettings, rawActiveBranch]);

  // แจ้งเตือนเมื่อบันทึกบิล/การชำระเงินขึ้น Google Sheet ไม่สำเร็จ (เน็ตหลุด/แบ็กเอนด์ error)
  // — กันเคส payment หายเงียบ ๆ แบบช่วงบิล #233–#296 ที่ผ่านมา
  // ค่า: null | { type: 'error' | 'success', msg: string }
  const [saveAlert, setSaveAlert] = useState(null);

  // เวลาที่ล็อกอินเข้าระบบ — ใช้เช็ก auto-logout เมื่อครบ 8 ชั่วโมง
  const loginAtRef = React.useRef(null);

  const handleLogin = (user) => {
    setCurrentUser(user);
    loginAtRef.current = Date.now();
    // ไม่บันทึกลง localStorage — ปิด/รีเฟรชโปรแกรมแล้วต้องล็อกอินใหม่เสมอ
    // เข้าสู่ระบบใหม่ → ไปที่หน้าสั่งอาหารทันที
    setTableNumber('');
    navigate('/index', { replace: true });
  };

  const handleLogout = () => {
    setAuthToken('');
    setCurrentUser(null);
    loginAtRef.current = null;
    try { localStorage.removeItem('current_user'); } catch {}
    setTableNumber('');
    navigate('/', { replace: true });
  };

  // อยู่ในระบบเกิน 8 ชั่วโมง → ล็อกเอาต์อัตโนมัติ
  // เช็กทุก 1 นาที + เช็กซ้ำตอนแท็บกลับมาโฟกัส (กัน browser หน่วง timer ตอนพับจอ)
  React.useEffect(() => {
    if (!currentUser) return;
    const SESSION_MAX_MS = 8 * 60 * 60 * 1000;
    const check = () => {
      if (loginAtRef.current && Date.now() - loginAtRef.current >= SESSION_MAX_MS) {
        handleLogout();
        setSaveAlert({ type: 'error', msg: '⏰ อยู่ในระบบครบ 8 ชั่วโมงแล้ว ระบบล็อกเอาต์อัตโนมัติ — กรุณาล็อกอินใหม่' });
      }
    };
    const id = setInterval(check, 60 * 1000);
    document.addEventListener('visibilitychange', check);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', check); };
  }, [currentUser]);



  React.useEffect(() => {
    if (tableNumber) localStorage.setItem('table_number', tableNumber);
    else localStorage.removeItem('table_number');
  }, [tableNumber]);

  // ── Retry บิลที่ค้างใน localStorage (pending_orders) ──
  // เรียกตอนเปิดแอปและเมื่อเน็ตกลับมา — ส่งซ้ำเฉพาะที่ backend ยังไม่ตอบ success
  const flushingRef = React.useRef(false);
  const flushPendingOrders = React.useCallback(async () => {
    if (flushingRef.current) return; // กันรันซ้อน (mount + online event)
    let pending;
    try { pending = JSON.parse(localStorage.getItem('pending_orders') || '[]'); } catch { pending = []; }
    if (!Array.isArray(pending) || pending.length === 0) return;

    flushingRef.current = true;
    const stillPending = [];
    let lastReason = '';
    for (const entry of pending) {
      try {
        const json = await postOrderPayload(entry.payload);
        // บิลที่ตอนชำระบันทึกไม่ได้ ลูกค้าได้ใบเสร็จธรรมดาไปก่อน — ได้เลขแล้วพิมพ์ใบกำกับภาษีอย่างย่อตามให้
        const receiptPrinter = entry.receiptOrder ? getPrinterByType('receipt') : null;
        if (receiptPrinter && json && json.orderNumber && !json.duplicate) {
          sendPrintJob({ ip: receiptPrinter.ip, printerType: 'receipt', orderData: { ...entry.receiptOrder, id: json.orderNumber, orderNumber: json.orderNumber, paid: true, noDrawer: true } })
            .catch(err => console.error('Late receipt print failed:', err));
        }
      } catch (err) {
        lastReason = err.message;
        stillPending.push({ ...entry, error: err.message }); // ยังส่งไม่ได้ เก็บไว้รอบหน้า
      }
    }
    // ระหว่างส่งอาจมีบิลใหม่ที่พังเพิ่มเข้ามา — อ่านซ้ำแล้วเก็บตัวที่ไม่ได้อยู่ในรอบนี้ไว้ด้วย
    let added = [];
    try {
      const latest = JSON.parse(localStorage.getItem('pending_orders') || '[]');
      if (Array.isArray(latest)) added = latest.slice(pending.length);
    } catch {}
    localStorage.setItem('pending_orders', JSON.stringify([...stillPending, ...added]));
    flushingRef.current = false;

    const sent = pending.length - stillPending.length;
    if (sent > 0) {
      if (stillPending.length === 0) {
        setSaveAlert({ type: 'success', msg: `✅ ส่งบิลที่ค้าง ${sent} รายการขึ้นระบบสำเร็จแล้ว` });
        setTimeout(() => setSaveAlert(cur => (cur && cur.type === 'success' ? null : cur)), 5000);
      } else {
        setSaveAlert({ type: 'error', msg: `⚠️ ส่งบิลค้างได้ ${sent} รายการ เหลืออีก ${stillPending.length} รายการที่ยังส่งไม่ได้ — สาเหตุ: ${lastReason}` });
      }
    }
  }, []);

  React.useEffect(() => {
    flushPendingOrders();
    window.addEventListener('online', flushPendingOrders);
    const timer = setInterval(flushPendingOrders, PENDING_RETRY_MS);
    return () => {
      window.removeEventListener('online', flushPendingOrders);
      clearInterval(timer);
    };
  }, [flushPendingOrders]);

  // รายการบิลล่าสุด — เดิมใช้แสดงหน้าจอครัว (ตัดออกแล้ว) ยังอัปเดตไว้เผื่อหน้าอื่นใช้ภายหลัง
  const [, setOrders] = useState([]);
  // เลขบิลล่าสุดแยกตามสาขาและวัน — { 'สาขา|ปีเดือนวัน': เลขสูงสุด } แต่ละสาขานับของตัวเอง และเริ่มใหม่ทุกวัน
  const [branchMaxMap, setBranchMaxMap] = useState({});
  // ข้อมูลสาขาจากหลังบ้าน (ตาราง Branches) — อ่านจาก cache ก่อน เพื่อให้เลขบิลใช้ตัวนำหน้าที่ถูกตั้งแต่เปิดแอป
  const [branches, setBranches] = useState(() => {
    try { const d = JSON.parse(localStorage.getItem('gas_all_data') || '{}'); return Array.isArray(d.branches) ? d.branches : []; } catch { return []; }
  });
  // ตัวนำหน้าเลขบิลของสาขานี้ — ตั้งไว้ในหน้าตั้งค่าสาขา ถ้าไม่ได้ตั้งใช้รหัสสาขาแบบเดิม
  // (เลขที่นับต่อยังแยกตาม RecordedBy เหมือนเดิม เปลี่ยนตัวนำหน้าแล้วเลขไม่เริ่มใหม่)
  const billPrefix = React.useMemo(() => {
    const key = branch.toLowerCase();
    const info = branches.find(b => String(b.id || '').trim().toLowerCase() === key);
    return branchPrefix(info && info.billPrefix ? info.billPrefix : branch);
  }, [branches, branch]);
  // รหัสสาขาที่ส่งไปกับคำขอ — ต้องตรงกับรายการในหน้าตั้งค่าสาขา
  // ไม่ตรง/ยังโหลดรายการสาขาไม่ได้ → '' ให้เซิร์ฟเวอร์ลงสาขาหลัก และอ่านได้ทุกโต๊ะเหมือนเดิม
  const branchKey = React.useMemo(() => {
    const key = activeBranch.toLowerCase();
    const info = branches.find(b => String(b.id || '').trim().toLowerCase() === key);
    return info ? String(info.id).trim() : '';
  }, [branches, activeBranch]);
  // สาขาหลักจากเซิร์ฟเวอร์ (สาขาแรกที่เปิดใช้งาน) + ผังโต๊ะของทุกสาขา
  const [defaultBranch, setDefaultBranch] = useState(() => {
    try { return String(JSON.parse(localStorage.getItem('gas_all_data') || '{}').defaultBranch || ''); } catch { return ''; }
  });
  const [branchTables, setBranchTables] = useState(null);
  // รูปแบบใบเสร็จ (หลังบ้าน > ใบเสร็จ): โลโก้ ขนาด และรายละเอียดหัวใบ — ใช้ทุกสาขา
  const [receiptSettings, setReceiptSettings] = useState(() => {
    try { return JSON.parse(localStorage.getItem('gas_all_data') || '{}').receiptSettings || null; } catch { return null; }
  });
  // ปริ้นเตอร์จากเซิร์ฟเวอร์ (ทุกสาขา) — ใช้เฉพาะของสาขานี้ ดูเอฟเฟกต์ด้านล่าง
  const [serverPrinters, setServerPrinters] = useState(null);
  // สาขาที่ใช้เลือกผังโต๊ะและลิงก์ QR — ผู้ใช้ไม่ได้อยู่สาขาที่มีในรายการ ให้ถือเป็นสาขาหลัก
  const tablesBranch = branchKey || defaultBranch;
  const kioskPathRef = React.useRef(isKioskPath);
  kioskPathRef.current = isKioskPath;
  // ผังโต๊ะของสาขาสำหรับหน้าลูกค้า (เข้าจากหน้าแรกโดยไม่มีเลขโต๊ะ → ลูกค้าเลือกโต๊ะเอง)
  // ชื่อร้านของสาขานี้ (ตั้งที่หลังบ้าน > สาขา ค่าเดียวกับหัวใบเสร็จ) ใช้บนรูป QR ที่ลูกค้าบันทึก
  const kioskShopName = (() => { const b = branches.find(x => String(x.id) === String(tablesBranch)); return b ? String(b.name || b.id || '') : ''; })();
  // kioskLayout = ผังเต็ม (โต๊ะ + แถวโซน) ไว้หาโซน/ราคาโซนของโต๊ะ · kioskTables = เฉพาะโต๊ะ
  const kioskLayout = (branchTables && Array.isArray(branchTables[tablesBranch]) && branchTables[tablesBranch]) || readTablesLayout();
  const kioskTables = (branchTables && Array.isArray(branchTables[tablesBranch]) && branchTables[tablesBranch])
    ? tablesOnly(kioskLayout) : readTablesConfig();
  // ตัวดึงข้อมูลถูกเรียกจาก setInterval ที่ผูกไว้ตั้งแต่เปิดแอป — ต้องอ่านสาขาปัจจุบันผ่าน ref
  const branchKeyRef = React.useRef(branchKey);
  branchKeyRef.current = branchKey;
  const [liveMenu, setLiveMenu] = useState([...MENU_ITEMS]);
  const [categories, setCategories] = useState([
    { slug: 'food', name: 'อาหาร', nameEn: 'Food', icon: '🍲' },
    { slug: 'drink', name: 'เครื่องดื่ม', nameEn: 'Drinks', icon: '🥤' }
  ]);
  const [allCategories, setAllCategories] = useState([]);
  const [allMenu, setAllMenu] = useState([...MENU_ITEMS]);


  React.useEffect(() => {
    const handler = () => {
      try { setPosSettings(JSON.parse(localStorage.getItem('pos_settings') || '{}')); } catch {}
    };
    window.addEventListener('pos_settings_changed', handler);
    return () => window.removeEventListener('pos_settings_changed', handler);
  }, []);

  // เซิร์ฟเวอร์ตอบว่า token หมดอายุ/ไม่มี (เปิดบังคับล็อกอินอยู่) → กลับหน้าล็อกอิน
  React.useEffect(() => {
    const onAuthRequired = () => {
      if (kioskPathRef.current) return;
      // ยังไม่ได้ล็อกอิน (หน้าเลือกสาขา/หน้าล็อกอิน) → ตัวดึงข้อมูลโต๊ะทุก 20 วิ โดนปฏิเสธเป็นปกติ ไม่ใช่หมดเวลา
      // เดิมขึ้นแถบแดง "หมดเวลาใช้งาน" ค้างไว้จนล็อกอินเข้าไปแล้วก็ยังอยู่ · แจ้งเฉพาะตอนที่เคยล็อกอินแล้ว token หมดอายุจริง
      if (!hasAuthToken()) return;
      setAuthToken('');
      setCurrentUser(null);
      setSaveAlert({ type: 'error', msg: '🔒 หมดเวลาใช้งาน หรือยังไม่ได้ล็อกอิน — กรุณาล็อกอินใหม่' });
    };
    window.addEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
    return () => window.removeEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
  }, []);

  // พนักงานทุกสาขา + มีสาขาที่เปิดใช้งานอยู่สาขาเดียว → เลือกให้เลย ไม่ต้องกด
  React.useEffect(() => {
    if (!currentUser || !isAllBranches(currentUser.branch)) return;
    const active = branches.filter(b => b.isActive !== false);
    // หรือเลือกสาขาของเครื่องนี้ไว้แล้วที่หน้าแรก → ใช้สาขานั้นเลย
    const pick = active.length === 1 ? active[0] : active.find(b => String(b.id) === String(deviceBranch));
    if (pick) setCurrentUser(u => ({ ...u, branch: String(pick.id), allBranches: true }));
  }, [currentUser, branches, deviceBranch]);

  // โหลดรายการสาขาจากเซิร์ฟเวอร์ครั้งแรกเสร็จหรือยัง (หน้าแรกรอก่อนแสดง) — เซิร์ฟเวอร์ไม่ตอบ 8 วิ ก็ไปต่อ
  const [staticLoaded, setStaticLoaded] = useState(false);
  React.useEffect(() => {
    const t = setTimeout(() => setStaticLoaded(true), 8000);
    return () => clearTimeout(t);
  }, []);

  // เปลี่ยนสาขา (ล็อกอินคนละสาขา / เพิ่งโหลดรายการสาขาเสร็จ) → ดึงโต๊ะของสาขาใหม่ทันที ไม่รอรอบ 20 วิ
  const branchFetchReadyRef = React.useRef(false);
  React.useEffect(() => {
    if (!branchFetchReadyRef.current) { branchFetchReadyRef.current = true; return; }
    lastRawRef.current = null;
    fetchOrdersFromSheet();
    fetchStaticFromSheet(); // เมนู/ราคาของสาขาใหม่
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchKey]);

  // ปริ้นเตอร์ของสาขานี้เท่านั้น → ที่เดิม (printers_config) ที่หน้าขาย/หน้าครัวใช้พิมพ์
  // แถวที่ไม่มีสาขา (API รุ่นเก่า) ถือว่าเป็นของทุกสาขาเหมือนเดิม
  React.useEffect(() => {
    if (!serverPrinters || !tablesBranch) return;
    const mine = serverPrinters.filter(p => !p.branchId || String(p.branchId) === String(tablesBranch));
    // รวมกับค่าที่ตั้งไว้ในเครื่องก่อน ไม่งั้นค่าที่เซิร์ฟเวอร์ไม่มีคอลัมน์ให้ (เช่น แยกใบ/รวมใบ) จะถูกล้างทิ้ง
    const json = JSON.stringify(mergeServerPrinters(mine));
    try {
      if (localStorage.getItem('printers_config') !== json) {
        localStorage.setItem('printers_config', json);
        window.dispatchEvent(new Event('printers_changed'));
      }
    } catch {}
  }, [serverPrinters, tablesBranch]);

  // สาขาของงานพิมพ์ที่ฝากเข้าคิว (มือถือ/แท็บเล็ต) — Print Server ของสาขานี้เป็นคนรับไปพิมพ์
  React.useEffect(() => { setPrintBranch(tablesBranch); }, [tablesBranch]);

  // หัวใบเสร็จของสาขานี้ — แนบไปกับทุกงานพิมพ์
  React.useEffect(() => {
    const b = branches.find(x => String(x.id) === String(tablesBranch));
    setReceiptHeader(b ? {
      name: b.name || b.id, address: b.address || '', phone: b.phone || '',
      taxId: b.taxId || '', posId: b.posId || '', footer: b.receiptFooter || '',
      // ใบกำกับภาษีอย่างย่อ: สำนักงานใหญ่ / สาขาที่ 00001 · ชื่อผู้ประกอบการตาม ภ.พ.20
      taxBranch: b.taxBranch || '', legalName: b.legalName || '',
      // อัตรา VAT สำหรับแยกยอดในใบกำกับภาษีอย่างย่อ — ใช้ค่าเดียวกับใบกำกับเต็มรูป (ไม่ได้ตั้ง = 7)
      vatRate: Number(posSettings?.vat?.rate) > 0 ? Number(posSettings.vat.rate) : 7,
      ...receiptHeaderStyle(receiptSettings)
    } : null);
  }, [branches, tablesBranch, posSettings, receiptSettings]);

  // ผังโต๊ะของสาขานี้จากเซิร์ฟเวอร์ → เขียนลงที่เดิม (pos_tables_config) ที่หน้าขายอ่านอยู่แล้ว
  // สาขาที่ยังไม่เคยบันทึกผังขึ้นระบบ → ใช้ผังเดิมในเครื่องไปก่อน
  React.useEffect(() => {
    if (!branchTables || !tablesBranch) return;
    const list = branchTables[tablesBranch];
    if (!Array.isArray(list) || list.length === 0) return;
    const json = JSON.stringify(list);
    try {
      if (localStorage.getItem('pos_tables_config') !== json) localStorage.setItem('pos_tables_config', json);
    } catch {}
  }, [branchTables, tablesBranch]);

  // settings ที่ใช้จริงตอนเช็คบิล = ค่ากลาง + ทับด้วย QR เฉพาะสาขาที่ล็อกอินอยู่ (ถ้ามีตั้งไว้)
  // เก็บใน posSettings.branchQR[ชื่อสาขา] — ไม่มีของสาขานั้น จะ fallback ใช้ QR กลาง
  const checkoutSettings = React.useMemo(() => {
    const map = posSettings?.branchQR;
    const bq = map && typeof map === 'object' ? map[activeBranch] : null;
    if (!bq) return posSettings;
    const override = {};
    ['qrType', 'kshopRawPayload', 'promptPayId', 'staticQrUrl'].forEach(k => {
      if (bq[k] !== undefined && bq[k] !== '') override[k] = bq[k];
    });
    // ชื่อร้าน/บัญชีของสาขานี้ — ถ้าสาขาไม่ได้กรอกชื่อร้าน ให้โชว์ชื่อสาขาแทน
    // (กันไม่ให้ fallback ไปโชว์ชื่อร้านกลางที่เป็นของอีกสาขา)
    override.qrShopName = bq.qrShopName || activeBranch;
    if (bq.qrAccountName) override.qrAccountName = bq.qrAccountName;
    return { ...posSettings, ...override };
  }, [posSettings, activeBranch]);

  // POS Discounts
  const [posDiscounts, setPosDiscounts] = useState(() => {
    try { return JSON.parse(localStorage.getItem('pos_discounts') || '[]'); } catch { return []; }
  });

  React.useEffect(() => {
    const handler = () => {
      try { setPosDiscounts(JSON.parse(localStorage.getItem('pos_discounts') || '[]')); } catch {}
    };
    window.addEventListener('pos_discounts_changed', handler);
    return () => window.removeEventListener('pos_discounts_changed', handler);
  }, []);

  // TABLE ORDERS STATE
  const [tableOrders, setTableOrders] = useState([]);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // CHECKOUT (from table view)
  const [checkoutItems, setCheckoutItems] = useState([]);
  const [checkoutTotal, setCheckoutTotal] = useState(0);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [checkoutDiscount, setCheckoutDiscount] = useState(null);
  const [checkoutCrm, setCheckoutCrm] = useState(null);
  const [showSalesSummaryModal, setShowSalesSummaryModal] = useState(false);
  const [showTaxInvoicePage, setShowTaxInvoicePage] = useState(false);
  const [showVoidBillPage, setShowVoidBillPage] = useState(false);   // true หรือ เลขที่บิลที่จะค้นให้เลย (มาจากหน้าสถานะสลิป)
  const [salesSummaryMode, setSalesSummaryMode] = useState('daily'); // 'daily' | 'range'

  // เก็บ JSON ของแต่ละส่วนที่ apply ไปแล้ว → อัปเดต state เฉพาะส่วนที่เปลี่ยนจริง (กัน re-render ทั้งแอปทุก 10 วิ)
  const appliedRef = React.useRef({});
  const lastRawRef = React.useRef('');
  const lastStaticRef = React.useRef('');
  // กันยิงซ้อน: เซิร์ฟเวอร์ตอบช้า แต่ poll เป็นรอบ — ถ้ารอบก่อนยังไม่เสร็จให้ข้ามรอบนี้ไป
  const inFlightRef = React.useRef(false);
  const staticInFlightRef = React.useRef(false);
  // ถ้า Apps Script ที่ deploy อยู่ยังเป็นเวอร์ชันเก่า (ไม่รู้จัก getLive/getStatic)
  // ให้ถอยกลับไปใช้ getAllData แบบเดิม เพื่อไม่ให้ร้านใช้งานไม่ได้ระหว่างรอ deploy
  const legacyGasRef = React.useRef(false);
  const changed = (key, value) => {
    const json = JSON.stringify(value);
    if (appliedRef.current[key] === json) return false;
    appliedRef.current[key] = json;
    return true;
  };

  const processAppGASData = (data) => {
    if (data.categories && Array.isArray(data.categories) && changed('categories', data.categories)) {
      setAllCategories(data.categories);
      setCategories(data.categories.filter(c => c.isActive !== false));
    }
    if (data.orders && Array.isArray(data.orders) && changed('orders', data.orders)) {
      const groupedOrders = {};
      data.orders.forEach(row => {
        const num = row.OrderNumber;
        if (!num) return;
        if (!groupedOrders[num]) {
          groupedOrders[num] = {
            id: num,
            orderNumber: num,
            customerDetails: { name: row.CustomerName, address: row.Address },
            items: [],
            total: parseFloat(row.TotalAmount) || 0,
            status: (row.Status || 'pending').toLowerCase(),
            timestamp: row.OrderStartTime || row.Timestamp
          };
        } else if ((row.Status || '').toLowerCase() === 'pending') {
          groupedOrders[num].status = 'pending';
        }
        const isSubItem = typeof row.ItemDetail === 'string' && row.ItemDetail.trim().startsWith('↳');
        if (isSubItem && groupedOrders[num].items.length > 0) {
          const lastItem = groupedOrders[num].items[groupedOrders[num].items.length - 1];
          if (!lastItem.subItems) lastItem.subItems = [];
          lastItem.subItems.push(row.ItemDetail);
        } else {
          groupedOrders[num].items.push({ isFlattened: true, name: row.ItemDetail, dining: row.DiningOption });
        }
      });
      const sortedOrders = Object.values(groupedOrders).sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
      setOrders(sortedOrders);
      // หาเลขบิลสูงสุดแยกตามสาขา (RecordedBy) — บิลเก่าที่ไม่มี RecordedBy รวมเป็นสาขาว่าง
      // เลขบิลเริ่มใหม่ทุกวัน (XXX-261203-#031) → นับเฉพาะบิลของวันนี้ เก็บแยกคีย์ "สาขา|วัน" ข้ามเที่ยงคืนแล้วเริ่ม #001 เอง
      const branchMaxes = {};
      const day = thaiBillDay();
      data.orders.forEach(row => {
        if (!row.OrderNumber) return;
        const by = String(row.RecordedBy || '').trim();
        // เลขลำดับท้ายเลขบิลเท่านั้น (XXX-261203-#031 → 31) — ตัวนำหน้าที่มีตัวเลขไม่ทำให้เลขกระโดด
        const m = /-(\d{6})-#(\d+)\s*$/.exec(String(row.OrderNumber));
        if (!m || m[1] !== day) return;
        const key = by + '|' + day;
        branchMaxes[key] = Math.max(branchMaxes[key] || 0, parseInt(m[2], 10));
      });
      setBranchMaxMap(prev => {
        const merged = { ...prev };
        Object.keys(branchMaxes).forEach(k => { merged[k] = Math.max(merged[k] || 0, branchMaxes[k]); });
        return merged;
      });
    }
    if (data.menu && Array.isArray(data.menu) && changed('menu', data.menu)) {
      // flatten per-item popupConfig JSON onto each menu item for the wizard
      const flatMenu = data.menu.map(flattenPopupConfig);
      setAllMenu(flatMenu);
      setLiveMenu(flatMenu.filter(m => m.isActive !== false));
    }
    if (data.tableOrders && Array.isArray(data.tableOrders)) {
      // โต๊ะเป็นข้อมูลที่เปลี่ยนบ่อยและต้องตรงเสมอ → อัปเดตทุกครั้งที่ payload เปลี่ยน
      setTableOrders(data.tableOrders);
    }
    if (Array.isArray(data.branches)) setStaticLoaded(true);
    if (data.branches && Array.isArray(data.branches) && changed('branches', data.branches)) {
      setBranches(data.branches);
    }
    if (typeof data.defaultBranch === 'string') setDefaultBranch(data.defaultBranch);
    if ('receiptSettings' in data && changed('receiptSettings', data.receiptSettings)) setReceiptSettings(data.receiptSettings || null);
    if ('roles' in data && changed('roles', data.roles)) setRolesCfg(normalizeRoles(data.roles || null));
    if ('kioskClosed' in data && changed('kioskClosed', data.kioskClosed)) setKioskClosed(data.kioskClosed || null);
    if (data.branchTables && typeof data.branchTables === 'object' && changed('branchTables', data.branchTables)) {
      setBranchTables(data.branchTables);
    }
    if (data.users && Array.isArray(data.users) && changed('users', data.users)) {
      localStorage.setItem('cached_users', JSON.stringify(data.users));
      setUsers(data.users);
    }
    if (data.settings && typeof data.settings === 'object' && changed('settings', data.settings)) {
      localStorage.setItem('pos_settings', JSON.stringify(data.settings));
      setPosSettings(data.settings);
    }
    if (data.printers && Array.isArray(data.printers) && data.printers.length > 0 && changed('printers', data.printers)) {
      setServerPrinters(data.printers);
    }
    if (data.discounts && Array.isArray(data.discounts) && data.discounts.length > 0 && changed('discounts', data.discounts)) {
      localStorage.setItem('pos_discounts', JSON.stringify(data.discounts));
      setPosDiscounts(data.discounts);
    }
  };

  // เขียนทับเฉพาะส่วนที่ดึงมา ลงก้อน cache รวม 'gas_all_data'
  // (ชื่อคีย์ยังใช้ของเดิม เพราะหน้าหลังบ้านหลายหน้าอ่าน/แก้ก้อนนี้อยู่ และเครื่องที่ใช้งานอยู่มีข้อมูลค้างในคีย์นี้)
  const mergeIntoCache = (partial) => {
    try {
      const base = JSON.parse(localStorage.getItem('gas_all_data') || '{}') || {};
      const merged = { ...base, ...partial };
      delete merged.error; // กันข้อความ error จากเซิร์ฟเวอร์ค้างอยู่ในก้อน cache
      localStorage.setItem('gas_all_data', JSON.stringify(merged));
    } catch {}
  };

  // ยิง action ใหม่ก่อน ถ้าปลายทางเป็นเวอร์ชันเก่าจะตอบ {"error":"Unknown GET action"}
  // → จำไว้แล้วถอยไปใช้ getAllData ตลอดทั้ง session
  const fetchAction = async (action, signal) => {
    if (legacyGasRef.current) return await (await fetch(API_URL + '?action=getAllData', { signal })).text();
    // getLive ของแต่ละสาขา = โต๊ะและบิลของร้านตัวเองเท่านั้น / getStatic = เมนูที่ปรับตามสาขาแล้ว
    const branchQs = (action === 'getLive' || action === 'getStatic') && branchKeyRef.current
      ? '&branch=' + encodeURIComponent(branchKeyRef.current) : '';
    const text = await (await fetch(API_URL + '?action=' + action + branchQs, { signal })).text();
    if (text.indexOf('Unknown GET action') !== -1) {
      legacyGasRef.current = true;
      console.warn(`API ยังไม่รองรับ ?action=${action} — ใช้ getAllData แทน (ต้องอัปเดต API เป็นเวอร์ชันใหม่)`);
      return await (await fetch(API_URL + '?action=getAllData', { signal })).text();
    }
    return text;
  };

  // ข้อมูล "เย็น" — เมนู/หมวดหมู่/โปรโมชั่น/พนักงาน/ปริ้นเตอร์/ส่วนลด/ตั้งค่า
  // เปลี่ยนเฉพาะตอนแก้หลังบ้าน → ดึงนาทีละครั้งพอ
  const fetchStaticFromSheet = async () => {
    if (staticInFlightRef.current) return;
    staticInFlightRef.current = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const text = await fetchAction('getStatic', controller.signal);
      if (text === lastStaticRef.current) return; // เหมือนเดิมเป๊ะ → ไม่ต้องทำอะไรต่อ
      lastStaticRef.current = text;
      const data = JSON.parse(text);
      if (data) {
        mergeIntoCache(data);
        processAppGASData(data);
      }
    } catch (e) {
      if (e.name !== 'AbortError') console.error('Error fetching static from API:', e);
    } finally {
      clearTimeout(timer);
      staticInFlightRef.current = false;
    }
  };

  // ข้อมูล "ร้อน" — รายการอาหารรายโต๊ะ + ออเดอร์ล่าสุด ต้องสดเสมอ (อ่านแค่ 2 ชีท)
  const fetchOrdersFromSheet = async () => {
    if (kioskPathRef.current) return; // หน้าลูกค้าสั่งเองไม่ใช้ข้อมูลโต๊ะ/บิล (และไม่มีสิทธิ์อ่านเมื่อบังคับล็อกอิน)
    if (inFlightRef.current) return; // รอบก่อนยังค้างอยู่ → ข้าม กันคำขอกองซ้อนกัน
    inFlightRef.current = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000); // timeout 20 วิ
    try {
      const text = await fetchAction('getLive', controller.signal);
      clearTimeout(timer);
      // ถ้าข้อมูลเหมือนเดิมเป๊ะ → ข้ามทั้งหมด (ไม่ parse/ไม่เซ็ต state/ไม่เขียน localStorage)
      if (text === lastRawRef.current) return;
      lastRawRef.current = text;
      const data = JSON.parse(text);
      if (data) {
        // ต้อง merge ไม่ใช่เขียนทับ — ไม่งั้นเมนู/หมวดหมู่ที่ดึงมาจาก getStatic จะหายไปจาก cache
        mergeIntoCache(data);
        processAppGASData(data);
      }
    } catch (e) {
      clearTimeout(timer);
      if (e.name !== 'AbortError') console.error('Error fetching from API:', e);
      // ถ้า cache มีอยู่แล้ว ให้ใช้ cache แสดงแทน
      const cached = localStorage.getItem('gas_all_data');
      if (cached) {
        try { processAppGASData(JSON.parse(cached)); } catch {}
      }
    } finally {
      clearTimeout(timer);
      inFlightRef.current = false;
    }
  };

  // ปุ่มรีเฟรช = กดเอง จึงดึงทั้งของสดและเมนู/ตั้งค่าใหม่ทั้งคู่
  const refreshTableOrders = async () => {
    setIsRefreshing(true);
    await Promise.all([fetchOrdersFromSheet(), fetchStaticFromSheet()]);
    setIsRefreshing(false);
  };

  React.useEffect(() => {
    // แสดงเมนู/หมวดหมู่จาก cache ในเครื่องทันที ไม่ต้องรอเซิร์ฟเวอร์ตอบ
    // ของจริงจะ sync ทับเบื้องหลัง — changed() กันไม่ให้ re-render ซ้ำถ้าข้อมูลเหมือนเดิม
    const cached = localStorage.getItem('gas_all_data');
    if (cached) {
      try { processAppGASData(JSON.parse(cached)); } catch {}
    }
    fetchStaticFromSheet();
    fetchOrdersFromSheet();
    // แยกจังหวะ: ข้อมูลโต๊ะต้องสด → ทุก 20 วิ (อ่านแค่ 2 ชีท เร็ว)
    //            เมนู/พนักงาน/ตั้งค่า เปลี่ยนนาน ๆ ที → ทุก 1 นาที
    // หยุด poll เมื่อแท็บถูกซ่อน (พับจอ/สลับแอป) แล้วดึงทันทีตอนกลับมา
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') fetchOrdersFromSheet();
    }, 20000);
    const staticInterval = setInterval(() => {
      if (document.visibilityState === 'visible') fetchStaticFromSheet();
    }, 60000);
    const handleVisible = () => {
      if (document.visibilityState !== 'visible') return;
      fetchOrdersFromSheet();
      fetchStaticFromSheet();
    };
    document.addEventListener('visibilitychange', handleVisible);
    const handleLocalUpdate = () => {
      const cached = localStorage.getItem('gas_all_data');
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          if (parsed) processAppGASData(parsed);
        } catch (e) { }
      }
    };
    window.addEventListener('appDataChanged', handleLocalUpdate);
    return () => {
      clearInterval(interval);
      clearInterval(staticInterval);
      document.removeEventListener('visibilitychange', handleVisible);
      window.removeEventListener('appDataChanged', handleLocalUpdate);
    };
  }, []);

  // เมนู 1 รายการอยู่ได้หลายหมวด: เช็คทั้งหมวดหลัก (category) และหมวดเพิ่มเติม (categories[])
  const itemInCategory = (item, slug) => {
    const primary = item.category || 'food';
    const extra = Array.isArray(item.categories) ? item.categories : [];
    return primary === slug || extra.includes(slug);
  };

  React.useEffect(() => {
    const visibleCats = categories.filter(cat => categoryVisibleFor(cat, 'staff') && liveMenu.some(i => itemInCategory(i, cat.slug)));
    if (visibleCats.length > 0 && !visibleCats.find(c => c.slug === activeCategory)) {
      setActiveCategory(visibleCats[0].slug);
    }
  }, [categories, liveMenu]);

  const [selectedFood, setSelectedFood] = useState(null);
  const [cart, setCart] = useState([]);

  React.useEffect(() => {
    setCart([]);
  }, [tableNumber]);

  // ── ราคาประจำโซนของโต๊ะที่เปิดอยู่ (หลังบ้าน > จัดโต๊ะ › โซน: บวก/ลด % หรือบาท) ──
  // เมนูทั้งชุดที่หน้าขายเห็นถูกปรับราคาก่อน ราคาในตะกร้า/บิลจึงเป็นราคาโซนตั้งแต่กดเมนู
  const posZone = zoneForTable(kioskLayout, tableNumber);
  const posZoneKey = posZone ? `${posZone.adjustType}:${posZone.adjustValue}` : '';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const posMenu = React.useMemo(() => adjustMenu(liveMenu, posZone), [liveMenu, posZoneKey]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const posAllMenu = React.useMemo(() => adjustMenu(allMenu.length > 0 ? allMenu : liveMenu, posZone), [allMenu, liveMenu, posZoneKey]);

  // ราคาที่เมนูตั้งไว้สำหรับ "ประเภทลูกค้า/ช่องทาง" ที่เลือกอยู่ — ไม่ได้ตั้งไว้คืน null
  const priceForCustomerType = (food) => priceForSaleType(getPriceOptions(food), customerType);

  // เมนูนี้ขายในประเภทที่เลือกอยู่ได้ไหม
  // ขายปกติ/ทานที่ร้านก็ต้องเช็คเหมือนกัน — เมนูที่ตั้งไว้แต่ราคา Takehome/Deli
  // (เช่นของทานเล่น TD, โปรเฉพาะ Delivery) ยังขายหน้าร้านไม่ได้
  const hasPriceForCustomerType = (food) => !!priceForCustomerType(food);

  // ราคาตาม "ประเภทลูกค้า/ช่องทาง" ที่เลือก — ไม่มีของประเภทนั้นก็ตกไปใช้ราคาแรกไว้โชว์
  // (หน้าขายปิดไม่ให้กดสั่งเมนูพวกนี้อยู่แล้ว ตัวเลขนี้แค่กันพังตอนเรนเดอร์)
  const resolvePrice = (food) => {
    const opts = getPriceOptions(food);
    return priceForSaleType(opts, customerType) || opts[0];
  };

  // รายการหมายเหตุที่ร้านตั้งไว้ ใช้ในป๊อปอัพหน้าขาย
  const posNoteConfig = React.useMemo(() => resolveNoteConfig(posSettings), [posSettings]);

  // หน้าพนักงาน: กดเมนู = ลงตะกร้าทันที ไม่เด้งป๊อปอัพเลือกตัวเลือก (ป๊อปอัพมีเฉพาะหน้าลูกค้าสั่งเอง/QR)
  // ทานที่ร้าน/ห่อกลับใช้ตามปุ่มประเภทที่หัวโต๊ะ · ตัวเลือกอื่น (เช่น ชนิดไก่) พิมพ์ในช่องหมายเหตุของรายการ
  // เมนูชุดยังพ่วงเมนูในชุดมาให้เหมือนเดิม (ไม่มีตัวเลือก)
  // ยกเว้นเมนู Set (Set A / Set B ฯลฯ) ยังเด้งป๊อปอัพให้เลือกตัวเลือกของชุด (ไม่ถามทานที่ร้าน — ใช้ตามปุ่มหัวโต๊ะ)
  const staffDining = (food) => {
    const cats = allCategories.length > 0 ? allCategories : categories;
    const cfg = resolvePopupSource(food, cats);
    return customerType === 'Takehome'
      ? { id: 'takeaway', name: 'ห่อกลับบ้าน', nameEn: 'Takeaway' }
      : (cfg.hasDining === false
        ? categoryDining(food, cats)
        : { id: 'dine_in', name: 'ทานที่ร้าน', nameEn: 'Dine-in' });
  };
  const handleOrderClick = (food) => {
    const cats = allCategories.length > 0 ? allCategories : categories;
    if (isSetMenu(food, cats, allMenu.length > 0 ? allMenu : liveMenu)) { setSelectedFood(food); return; }
    handleConfirmOrder(food, { allPopups: [], dining: staffDining(food) });
  };
  // ป๊อปอัพเมนู Set ของหน้าพนักงาน → การรับประทานใช้ตามปุ่มประเภทที่หัวโต๊ะ
  const handleStaffWizardConfirm = (food, details, ...rest) => handleConfirmOrder(food, { ...details, dining: staffDining(food) }, ...rest);

  // เพิ่ม 1 รายการลงตะกร้า — ถ้ามีรายการเหมือนกันเป๊ะอยู่แล้ว (เมนู/ราคา/ตัวเลือก/ชื่อลูกค้า/การรับประทาน)
  // ให้บวกจำนวนแทนการเพิ่มบรรทัดใหม่
  const mergeIntoCart = (list, { food, popups = [], customerName: name = '', spice, promo, dining, fromPopupOf, note = '' }) => {
    const popupsIds = popups.map(p => p.id).sort().join('-') || 'no_popups';
    // หมายเหตุคนละแบบ = คนละบรรทัด ไม่งั้น "ไม่เผ็ด" กับ "เผ็ดมาก" จะถูกรวมเป็นจานเดียวกัน
    const cartItemId = `${food.id}_${food.priceName || ''}_${name}_${popupsIds}_${spice?.id}_${promo?.id}_${dining?.id}_${fromPopupOf || ''}_${note}`;
    const existingIndex = list.findIndex(item => item.cartItemId === cartItemId);
    if (existingIndex >= 0) {
      const next = [...list];
      next[existingIndex] = { ...next[existingIndex], quantity: next[existingIndex].quantity + 1 };
      return next;
    }
    return [...list, {
      cartId: Date.now() + Math.random(),
      cartItemId,
      food,
      quantity: 1,
      customerName: name,
      allPopups: popups,
      note,
      spice,
      promo,
      dining,
      // มาจากป๊อปอัพของเมนูไหน — ใช้โชว์ในตะกร้าว่าสั่งพ่วงมากับจานไหน
      fromPopupOf: fromPopupOf || null
    }];
  };

  const handleConfirmOrder = (rawFood, orderDetails, _wizardState, bundles = {}) => {
    // ราคาฐานมาจากราคาที่เลือกจาก popup (ถ้าเลือกไว้) หรือจาก "ประเภทลูกค้า" (fallback = ราคาปกติ)
    const chosen = orderDetails?.selectedPrice || resolvePrice(rawFood);
    const baseFood = chosen
      ? { ...rawFood, price: Number(chosen.price) || 0, priceName: chosen.name || '' }
      : rawFood;
    // เมนูที่เพิ่มอัตโนมัติเมื่อสั่ง (Bundled Items) = เมนูจริงที่แถมไปกับจานนี้
    // ลงตะกร้าเป็นรายการของตัวเองราคา ฿0 ครัวจะได้เห็นเป็นคนละรายการ และวิ่งไปเครื่องพิมพ์ของเมนูนั้นเอง
    // เมนูพ่วงที่มีป๊อปอัพ: ตัวเลือกที่เลือกไว้ (bundles[ลำดับ]) ห้อยใต้เมนูนั้น · ตัวเลือกที่มีราคาคิดเงินเพิ่ม
    const bundledFoods = [];
    if (baseFood.bundledItems && baseFood.bundledItems.length > 0) {
      baseFood.bundledItems.forEach((bundledId, idx) => {
        const bundledFood = liveMenu.find(m => String(m.id) === String(bundledId));
        if (bundledFood) {
          const picked = bundles && bundles[idx] && bundles[idx].details;
          bundledFoods.push({ food: { ...bundledFood, price: 0, priceName: '', isBundled: true }, details: picked || null });
        }
      });
    }
    const orderCustomerName = customerName.trim();

    // ทุกรายการจากป๊อปอัพหนึ่งครั้งรวมไว้ก่อน (จานหลัก + รายการแยกบรรทัด + ของแถม) แล้วค่อยลงตะกร้าเป็น "ชุด"
    let newCart = mergeIntoCart([], {
      food: baseFood,
      popups: orderDetails.allPopups || [],
      customerName: orderCustomerName,
      spice: orderDetails.spice,
      promo: orderDetails.promo,
      note: orderDetails.note || '',
      dining: orderDetails.dining
    });

    // ป๊อปอัพที่ตั้งให้ "แยกเป็นรายการต่างหาก" — ลงตะกร้าเป็นรายการของตัวเอง
    // จะได้ขึ้นเป็นคนละบรรทัดในบิล/ใบครัว และวิ่งไปเครื่องพิมพ์ของเมนูตัวเองได้
    (orderDetails.separateItems || []).forEach(row => {
      newCart = mergeIntoCart(newCart, {
        food: row.food,
        popups: row.options || [],
        customerName: orderCustomerName,
        dining: orderDetails.dining,
        fromPopupOf: baseFood.name
      });
    });

    // เมนูแถม — รายการของตัวเองราคา ฿0 (ซ้ำ id เดิมหลายครั้ง = จำนวนหลายชิ้น จะถูกรวมเป็นจำนวนให้เอง)
    bundledFoods.forEach(({ food: bundledFood, details }) => {
      newCart = mergeIntoCart(newCart, {
        food: bundledFood,
        popups: (details && details.allPopups) || [],
        note: (details && details.note) || '',
        customerName: orderCustomerName,
        dining: orderDetails.dining,
        fromPopupOf: baseFood.name
      });
      // ป๊อปอัพของเมนูพ่วงที่ตั้งให้แยกรายการ → รายการของตัวเอง (คิดราคาตามปกติ)
      ((details && details.separateItems) || []).forEach(row => {
        newCart = mergeIntoCart(newCart, {
          food: row.food,
          popups: row.options || [],
          customerName: orderCustomerName,
          dining: orderDetails.dining,
          fromPopupOf: bundledFood.name
        });
      });
    });

    if (newCart.length <= 1) {
      // จานเดี่ยว ไม่มีรายการพ่วง → รวมจำนวนกับบรรทัดเดิมที่เหมือนกันตามเดิม
      setCart(prev => newCart.reduce((list, row) => {
        const i = list.findIndex(x => x.cartItemId === row.cartItemId && !x.groupId);
        if (i < 0) return [...list, row];
        const next = [...list]; next[i] = { ...next[i], quantity: next[i].quantity + row.quantity }; return next;
      }, prev));
    } else {
      // ชุด = ผูกด้วย groupId: กดถังขยะรายการไหนในชุดก็ลบทั้งชุด · ปรับจำนวนที่จานหลัก = ปรับทั้งชุด
      // สั่งชุดเดิมเป๊ะซ้ำ → บวกจำนวนชุดเดิม (แต่ละรายการบวกตามจำนวนต่อชุด)
      const setSig = newCart.map(r => `${r.cartItemId}x${r.quantity}`).join('|');
      setCart(prev => {
        const main = prev.find(x => x.isSetMain && x.setSig === setSig);
        if (main) return prev.map(x => (x.groupId === main.groupId ? { ...x, quantity: x.quantity + (x.setQty || 1) } : x));
        const groupId = `set-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        return [...prev, ...newCart.map((r, i) => ({ ...r, groupId, setQty: r.quantity, ...(i === 0 ? { isSetMain: true, setSig } : {}) }))];
      });
    }
    setSelectedFood(null);
  };

  const handleUpdateQuantity = (cartId, delta) => {
    setCart(prev => {
      const row = prev.find(item => item.cartId === cartId);
      if (!row) return prev;
      // รายการในชุด: ปรับที่จานหลัก = ปรับทั้งชุด (จำนวนชุด × จำนวนต่อชุด) · รายการพ่วงปรับเองไม่ได้
      if (row.groupId) {
        if (!row.isSetMain) return prev;
        const sets = Math.max(1, Math.round((row.quantity || 1) / (row.setQty || 1)) + delta);
        return prev.map(item => (item.groupId === row.groupId ? { ...item, quantity: sets * (item.setQty || 1) } : item));
      }
      return prev.map(item => (item.cartId === cartId ? { ...item, quantity: Math.max(1, (item.quantity || 1) + delta) } : item));
    });
  };

  // ลบรายการ — ถ้าอยู่ในชุดเดียวกัน (มาจากป๊อปอัพเดียวกัน) ลบออกทั้งชุด
  const handleRemoveFromCart = (cartId) => {
    setCart(prev => {
      const row = prev.find(item => item.cartId === cartId);
      if (!row) return prev;
      return prev.filter(item => item.cartId !== cartId && !(row.groupId && item.groupId === row.groupId));
    });
  };

  // หมายเหตุอาหารต่อรายการ
  const handleUpdateCartNote = (cartId, note) => {
    setCart(cart.map(item => item.cartId === cartId ? { ...item, note } : item));
  };

  const handleDecreaseQuantity = (food) => {
    // รายการพ่วงในชุดลดเองไม่ได้ (ลดได้ที่จานหลักของชุด)
    const cartItems = cart.filter(c => c.food.id === food.id && (!c.groupId || c.isSetMain));
    if (cartItems.length > 0) {
      const lastItem = cartItems[cartItems.length - 1];
      if (lastItem.quantity > 1) handleUpdateQuantity(lastItem.cartId, -1);
      else handleRemoveFromCart(lastItem.cartId);
    }
  };

  const getThaiTimeISO = () => {
    const d = new Date();
    const thaiTzOptions = { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false };
    const parts = new Intl.DateTimeFormat('en-GB', thaiTzOptions).formatToParts(d);
    const p = {};
    parts.forEach(part => p[part.type] = part.value);
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}+07:00`;
  };

  // =============================================
  // NEW: Send cart items to TableOrders sheet
  // =============================================
  // กำลังส่งรายการเข้าโต๊ะอยู่ (กันกดซ้ำ และกันเปิดหน้าชำระเงินก่อนรายการบันทึกเสร็จ)
  const sendingTableRef = React.useRef(false);
  // รอบที่ส่งไม่สำเร็จล่าสุด { sig, sessionId } — กดส่งตะกร้าเดิมอีกครั้งใช้ sessionId เดิม
  // ถ้ารอบแรกบันทึกได้จริงแต่คำตอบหายกลางทาง เซิร์ฟเวอร์จะเห็น sessionId ซ้ำแล้วไม่บันทึกรายการซ้ำ
  const failedSendRef = React.useRef(null);

  // ── ใบครัวพิมพ์ได้ครั้งเดียวต่อรายการ ──
  // จำรายการที่ส่งเข้าบิลแล้วแต่ใบครัวพิมพ์ไม่ออก — เฉพาะรายการพวกนี้ที่กด "พิมพ์ใบครัว" ใหม่ได้
  // (พิมพ์ออกแล้ว = ล็อก · ใบหาย/ครัวขอดูใหม่ ผู้จัดการพิมพ์ "สำเนา — ไม่ต้องทำเพิ่ม" ได้)
  const KITCHEN_FAIL_KEY = `kitchen_print_fail_${branchKey}`;
  const kitchenRowKey = (r) => [r.TableNumber, r.SessionId, r.ItemName, r.Options || ''].map(v => String(v ?? '')).join('|');
  const [kitchenFails, setKitchenFails] = useState({});
  React.useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KITCHEN_FAIL_KEY) || '{}');
      const cutoff = Date.now() - 12 * 3600 * 1000;   // ค้างข้ามวันไม่ต้องจำ
      setKitchenFails(Object.fromEntries(Object.entries(saved || {}).filter(([, at]) => Number(at) > cutoff)));
    } catch { setKitchenFails({}); }
  }, [KITCHEN_FAIL_KEY]);
  const markKitchenRows = (rows, failed) => setKitchenFails(prev => {
    const next = { ...prev };
    rows.forEach(r => { if (failed) next[kitchenRowKey(r)] = Date.now(); else delete next[kitchenRowKey(r)]; });
    try { localStorage.setItem(KITCHEN_FAIL_KEY, JSON.stringify(next)); } catch { /* ไม่มีที่เก็บ */ }
    return next;
  });
  const isKitchenFailed = (row) => !!kitchenFails[kitchenRowKey(row)];

  const handleSendOrderToTable = async () => {
    if (cart.length === 0 || sendingTableRef.current) return;

    const sentCart = cart;
    const sentTable = tableNumber;
    const sig = JSON.stringify([String(sentTable), branchKey, cart.map(i => [i.food && i.food.id, i.food && i.food.name, i.food && i.food.price, i.quantity, i.note || '', (i.allPopups || []).map(p => p.name), i.spice && i.spice.name, i.promo && i.promo.id])]);
    const sessionId = failedSendRef.current && failedSendRef.current.sig === sig
      ? failedSendRef.current.sessionId
      : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const timestamp = getThaiTimeISO();

    // Optimistic update: add to local tableOrders immediately
    const newLocalItems = cart.map(item => {
      const parts = [];
      if (item.food.priceName) parts.push(item.food.priceName);
      if (item.customerName) parts.push('ลูกค้า: ' + item.customerName);
      if (item.spice && item.spice.name) parts.push('ความเผ็ด: ' + item.spice.name);
      if (item.allPopups && item.allPopups.length > 0) {
        // รวมตัวเลือกที่ซ้ำกันเป็นจำนวน เช่น "Leoขวด ×12"
        const grouped = [];
        item.allPopups.forEach(p => {
          const found = grouped.find(g => g.name === p.name);
          if (found) found.count += 1;
          else grouped.push({ name: p.name, count: 1 });
        });
        grouped.forEach(g => parts.push(g.count > 1 ? `${g.name} ×${g.count}` : g.name));
      }
      if (item.promo && item.promo.id !== 'none' && item.promo.name) parts.push(item.promo.name);
      // รายการที่แยกออกมาจากป๊อปอัพ: ไม่พิมพ์ "พ่วงกับ ..." ลงใบครัว/บิล (ชื่อเมนูหลักซ้ำ ครัวเข้าใจว่าสั่งสองจาน)
      if (item.note && item.note.trim()) parts.push('📝 ' + item.note.trim());

      let unitPrice = Number(item.food.price) || 0;
      if (item.allPopups && item.allPopups.length > 0) {
        item.allPopups.forEach(p => { unitPrice += Number(p.price || 0); });
      }
      if (item.promo && item.promo.price) {
        unitPrice += Number(item.promo.price) || 0;
      }

      return {
        TableNumber: tableNumber,
        SessionId: sessionId,
        ItemName: item.food.name,
        ItemNameEn: item.food.nameEn || item.food.name,
        ItemPrice: unitPrice,
        Quantity: Number(item.quantity) || 1,
        Options: parts.join(', '),
        Timestamp: timestamp,
        Status: 'pending',
        RecordedBy: branch
      };
    });

    const cartForServer = cart.map(item => {
      let unitPrice = Number(item.food.price) || 0;
      if (item.allPopups && item.allPopups.length > 0) {
        item.allPopups.forEach(p => { unitPrice += Number(p.price || 0); });
      }
      if (item.promo && item.promo.price) {
        unitPrice += Number(item.promo.price) || 0;
      }
      return {
        ...item,
        food: {
          ...item.food,
          price: unitPrice
        }
      };
    });

    setTableOrders(prev => [...prev, ...newLocalItems]);
    setCart([]);

    // ── บันทึกลงระบบก่อน แล้วค่อยพิมพ์ใบครัว ──
    // เดิมพิมพ์ใบครัวทันทีแล้วยิงบันทึกแบบ no-cors (ไม่รู้ผล): บันทึกพัง = ครัวทำอาหารไปแล้ว แต่รายการหายจากโต๊ะตอนดึงข้อมูลรอบถัดไป ไม่ถูกคิดเงิน
    // ตอนนี้รอผลบันทึก (ลองซ้ำเองสูงสุด 3 ครั้ง) · ไม่สำเร็จ = ไม่พิมพ์ใบครัว คืนรายการเข้าตะกร้าให้กดส่งใหม่
    sendingTableRef.current = true;   // ตั้งก่อน await แรก (โค้ดด้านบนไม่มี await จึงกดซ้ำแทรกไม่ได้)
    let saveError = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const json = await postApi({
          action: 'addTableOrder',
          branchId: branchKey,
          tableNumber: String(sentTable),
          sessionId,
          items: cartForServer,
          timestamp,
          recordedBy: branch
        });
        if (json.success !== true) throw new Error(json.error || 'เซิร์ฟเวอร์ไม่ตอบ success');
        saveError = null;
        break;
      } catch (err) {
        saveError = err;
        if (!err.retry) break;
        if (attempt < 2) await sleep(800 * (attempt + 1));
      }
    }
    sendingTableRef.current = false;

    if (saveError) {
      console.error('Error saving table order:', saveError);
      failedSendRef.current = { sig, sessionId };
      setTableOrders(prev => prev.filter(o => String(o.SessionId) !== sessionId));
      setCart(prev => [...sentCart, ...prev]);
      setSaveAlert({ type: 'error', msg: `⚠️ ส่งรายการโต๊ะ ${sentTable || '-'} เข้าระบบไม่สำเร็จ: ${saveError.message} — ยังไม่ได้พิมพ์ใบครัว รายการกลับไปอยู่ในตะกร้าแล้ว กด "ส่ง" อีกครั้ง (ส่งซ้ำแล้วรายการไม่ซ้ำ)` });
      setTimeout(() => fetchOrdersFromSheet(), 1500);
      return;
    }
    failedSendRef.current = null;
    setTimeout(() => fetchOrdersFromSheet(), 2000);

    // ── พิมพ์ใบครัวหลังบันทึกสำเร็จ ──
    // แยกใบไปตามเครื่องพิมพ์ที่ตั้งไว้ในแต่ละเมนู (printerId) ไม่ได้ตั้งก็ตกไปเครื่องประเภทครัว
    if (getPrinters().length > 0) {
      printKitchenOrder(buildKitchenOrder(newLocalItems, sentTable, sessionId, timestamp, diningForTable(kioskLayout, sentTable)), allMenu)
        .then(res => {
          logActivity({ kind: res.success ? 'kitchen_print' : 'kitchen_print_fail', branchId: branchKey, tableNo: String(sentTable || ''), sessionId, staff: currentUser?.username || '',
            items: kitchenItems(newLocalItems), detail: res.success ? `${res.printed ?? ''}/${res.total ?? ''} ใบ` : (res.error || 'ไม่ทราบสาเหตุ') });
          if (!res.success) {
            const idx = Array.isArray(res.failedRows) && res.failedRows.length ? res.failedRows : newLocalItems.map((_, i) => i);
            markKitchenRows(idx.map(i => newLocalItems[i]).filter(Boolean), true);
          }
          // เงียบตอนสำเร็จ แต่ต้องบอกให้รู้ตอนพิมพ์ไม่ออก ไม่งั้นครัวไม่ได้ใบแล้วไม่มีใครรู้
          if (!res.success) {
            setSaveAlert({ type: 'error', msg: `⚠️ ส่งรายการเข้าบิลแล้ว แต่พิมพ์ใบครัวไม่สำเร็จ: ${res.error || 'ไม่ทราบสาเหตุ'}` });
          }
        })
        .catch(err => {
          markKitchenRows(newLocalItems, true);
          logActivity({ kind: 'kitchen_print_fail', branchId: branchKey, tableNo: String(sentTable || ''), sessionId, staff: currentUser?.username || '', items: kitchenItems(newLocalItems), detail: String(err.message || err) });
          setSaveAlert({ type: 'error', msg: `⚠️ ส่งรายการเข้าบิลแล้ว แต่พิมพ์ใบครัวไม่สำเร็จ: ${err.message || err}` });
        });
    }
  };

  // ใบเสร็จของรายการที่ลูกค้าสแกน QR จ่ายเองแล้ว — แยกใบตามเลขบิล (ในหมายเหตุ "💳 ชำระแล้ว SELF-#008")
  // จ่ายด้วยการโอน จึงไม่เปิดลิ้นชักเก็บเงิน (noDrawer)
  // opts (QR กลับบ้าน) = { name: หัวใบเสร็จ, method: วิธีชำระ }
  const printSettledReceipts = async (tbl, opts = {}) => {
    const receiptPrinter = getPrinterByType('receipt');
    if (!receiptPrinter || !receiptPrinter.ip) return { success: false, error: 'ยังไม่ได้ตั้งเครื่องพิมพ์ใบเสร็จ' };
    const rows = tableOrders.filter(o => String(o.TableNumber) === tbl && o.Status === 'paid');
    const bills = new Map();
    rows.forEach(o => {
      const opts = String(o.Options || '');
      const m = /ชำระแล้ว\s+(\S+)/.exec(opts);
      const billNo = m ? m[1] : `โต๊ะ ${tbl}`;
      if (!bills.has(billNo)) bills.set(billNo, []);
      bills.get(billNo).push(o);
    });
    const money2 = (n) => (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    let failed = '';
    for (const [billNo, items] of bills) {
      const total = items.reduce((s, o) => s + (Number(o.ItemPrice) || 0) * (Number(o.Quantity) || 1), 0);
      const orderData = {
        id: billNo,
        orderNumber: billNo,
        noDrawer: true,
        paid: true,
        customerDetails: { name: opts.name || `โต๊ะ ${tbl}` },
        items: items.map(o => {
          const qty = Number(o.Quantity) || 1;
          const opt = String(o.Options || '').split('|')[0].replace(/💳.*$/, '').trim();
          return {
            isFlattened: true,
            name: qty > 1 ? `${o.ItemName} (x${qty})` : o.ItemName,
            amount: (Number(o.ItemPrice) || 0) * qty,
            subItems: opt ? opt.split(', ').filter(Boolean) : []
          };
        }),
        summary: [{ label: 'ชำระโดย', value: opts.method || 'เงินโอน (QR)', group: 'pay' }],
        total: money2(opts.total != null ? opts.total : total)
      };
      const res = await sendPrintJob({ ip: receiptPrinter.ip, printerType: 'receipt', orderData }).catch(e => ({ success: false, error: e.message }));
      if (!res || !res.success) failed = (res && res.error) || 'พิมพ์ไม่สำเร็จ';
    }
    return failed ? { success: false, error: failed } : { success: true };
  };

  // ปิดโต๊ะที่ลูกค้าสั่งเองและจ่ายครบแล้ว — ไม่ต้องออกบิลใหม่ (บิลถูกออกตอนพนักงานยืนยันการโอน)
  // พิมพ์ใบเสร็จให้ลูกค้า แล้วล้างรายการของโต๊ะให้กลับมาว่างสำหรับลูกค้าคนถัดไป
  const handleCloseSettledTable = async (targetTable) => {
    const tbl = String(targetTable || tableNumber);
    // ช่อง QR กลับบ้าน: ยอดยังไม่ถูกบันทึก — ต้องผ่าน "ชำระเรียบร้อย" (บันทึกยอด + ใบเสร็จ) ห้ามแค่ล้างโต๊ะ
    if (isQrTakeawayTable(tbl)) { if (await handleCompleteTakeaway(tbl)) navigate('/index'); return; }
    // พิมพ์ใบเสร็จก่อนล้างโต๊ะ (ข้อมูลรายการอยู่ในโต๊ะนี้) — พิมพ์ไม่ออกก็ยังคืนโต๊ะได้ แต่แจ้งให้รู้
    printSettledReceipts(tbl).then(res => {
      if (!res.success) setSaveAlert({ type: 'error', msg: `⚠️ คืนโต๊ะ ${tbl} แล้ว แต่พิมพ์ใบเสร็จไม่สำเร็จ: ${res.error}` });
    });
    // ล้างเฉพาะรายการที่จ่ายแล้ว — ถ้ามีเครื่องอื่นสั่งเพิ่มเข้ามา (ยังไม่จ่าย) รายการนั้นต้องค้างในโต๊ะให้เก็บเงิน
    setTableOrders(prev => prev.filter(o => !(String(o.TableNumber) === tbl && o.Status === 'paid')));
    localStorage.removeItem('customer_count_' + tbl);
    setTableNumber('');
    navigate('/index');
    try {
      await postApi({ action: 'clearTableOrders', branchId: branchKey, tableNumber: tbl, includePaid: true, sessionIds: [] });
    } catch (e) {
      console.error('Error clearing settled table:', e);
      setSaveAlert({ type: 'error', msg: `⚠️ คืนโต๊ะ ${tbl} ในระบบไม่สำเร็จ: ${e.message} — กดคืนโต๊ะอีกครั้ง` });
    }
    setTimeout(() => fetchOrdersFromSheet(), 1500);
  };

  // ── QR สั่งกลับบ้าน: ลูกค้ามารับ → พนักงานกด "ชำระเรียบร้อย · พิมพ์บิล" ──
  // บันทึกยอดที่เซิร์ฟเวอร์ก่อน (ตอนนี้ถึงนับยอดขาย) สำเร็จแล้วค่อยพิมพ์บิล (ไม่เปิดลิ้นชัก) และปิดช่อง
  // บันทึกไม่สำเร็จ = ช่องยังอยู่ กดใหม่ได้ (เซิร์ฟเวอร์กันบันทึกซ้ำ)
  const handleCompleteTakeaway = async (orderNo) => {
    const tbl = String(orderNo || '');
    const shortNo = (/-(#\d+)$/.exec(tbl) || [])[1] || tbl;
    let json = null;
    try {
      json = await postApi({ action: 'completeTakeawayOrder', orderNumber: tbl, by: currentUser?.username || '' });
    } catch (e) { json = { success: false, error: e.message }; }
    if (!json || !json.success) {
      setSaveAlert({ type: 'error', msg: `⚠️ บันทึกบิล ${shortNo} ไม่สำเร็จ: ${(json && json.error) || 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'} — กดใหม่อีกครั้ง` });
      return false;
    }
    if (!json.cancelled) {
      printSettledReceipts(tbl, { name: `กลับบ้าน ${shortNo}`, method: json.method || 'เงินโอน (QR)', total: json.total }).then(res => {
        if (!res.success) setSaveAlert({ type: 'error', msg: `⚠️ บันทึกบิล ${shortNo} แล้ว แต่พิมพ์บิลไม่สำเร็จ: ${res.error} — เช็กเครื่องพิมพ์ใบเสร็จ` });
      });
    }
    setTableOrders(prev => prev.filter(o => String(o.TableNumber) !== tbl));
    setTableNumber('');
    setSaveAlert({ type: 'success', msg: json.cancelled ? `บิล ${shortNo} ถูกยกเลิกไปแล้ว — ปิดช่องให้แล้ว` : `✅ บิล ${shortNo} ชำระเรียบร้อย · บันทึกยอดแล้ว` });
    setTimeout(() => setSaveAlert(cur => (cur && cur.type === 'success' ? null : cur)), 4000);
    setTimeout(() => fetchOrdersFromSheet(), 1500);
    return true;
  };

  // พิมพ์ใบครัวของรายการที่ส่งไปแล้ว
  //   mode 'retry' = รายการที่ใบครัวยังไม่ออก (พิมพ์ไม่สำเร็จตอนส่ง) — พิมพ์เป็นใบครัวปกติ ออกแล้วล็อก
  //   mode 'copy'  = ผู้จัดการพิมพ์สำเนา (ใบหาย) — ใบมีแถบ "สำเนา — ไม่ต้องทำเพิ่ม" ครัวไม่ทำซ้ำ
  const handlePrintKitchenAgain = async (rows, mode = 'retry') => {
    if (!rows || rows.length === 0) return;
    if (getPrinters().length === 0) {
      setSaveAlert({ type: 'error', msg: '⚠️ ยังไม่ได้ตั้งค่าเครื่องพิมพ์ — ไปที่ จัดการหลังบ้าน > ตั้งค่าเครื่องพิมพ์' });
      return;
    }
    const copy = mode === 'copy';
    if (copy && !isAdmin) {
      setSaveAlert({ type: 'error', msg: '⚠️ ใบครัวพิมพ์ไปแล้ว — พิมพ์สำเนาได้เฉพาะผู้จัดการ' });
      return;
    }
    const retryRows = copy ? rows : rows.filter(isKitchenFailed);
    if (!retryRows.length) {
      setSaveAlert({ type: 'error', msg: '⚠️ รายการนี้พิมพ์ใบครัวไปแล้ว (พิมพ์ได้ครั้งเดียว) — ถ้าใบหายให้ผู้จัดการพิมพ์สำเนา' });
      return;
    }
    const dining = diningForTable(kioskLayout, tableNumber);
    const base = buildKitchenOrder(retryRows, tableNumber, (copy ? 'copy-' : 'retry-') + Date.now(), getThaiTimeISO(), dining);
    // Print Server รุ่นเก่าไม่รู้จัก copy → หัวใบตัวใหญ่ (dining) ขึ้น "สำเนา ไม่ต้องทำเพิ่ม" แทน · รุ่นใหม่ใช้ copyDining
    const order = copy ? { ...base, copy: true, copyDining: dining, dining: 'สำเนา ไม่ต้องทำเพิ่ม' } : base;
    const res = await printKitchenOrder(order, allMenu);
    logActivity({ kind: res.success ? 'kitchen_print' : 'kitchen_print_fail', branchId: branchKey, tableNo: String(tableNumber || ''), staff: currentUser?.username || '',
      items: kitchenItems(retryRows), detail: (copy ? 'สำเนา (ไม่ต้องทำเพิ่ม) · ' : 'พิมพ์ใบที่ยังไม่ออก · ') + (res.success ? `${res.printed}/${res.total} ใบ` : (res.error || 'ไม่ทราบสาเหตุ')) });
    if (!copy) {
      const stillFailed = new Set(res.success ? [] : (Array.isArray(res.failedRows) && res.failedRows.length ? res.failedRows : retryRows.map((_, i) => i)));
      markKitchenRows(retryRows.filter((_, i) => !stillFailed.has(i)), false);
    }
    if (res.success) {
      setSaveAlert({ type: 'success', msg: copy ? `🖨️ พิมพ์สำเนาใบครัวแล้ว (มีแถบ "สำเนา — ไม่ต้องทำเพิ่ม")` : `🖨️ พิมพ์ใบครัวแล้ว (${res.printed}/${res.total} ใบ)` });
      setTimeout(() => setSaveAlert(cur => (cur && cur.type === 'success' ? null : cur)), 4000);
    } else {
      setSaveAlert({ type: 'error', msg: `⚠️ พิมพ์ใบครัวไม่สำเร็จ: ${res.error || 'ไม่ทราบสาเหตุ'}` });
    }
  };

  // =============================================
  // NEW: Open checkout from table view
  // =============================================
  // crm = { member, couponRef } สมาชิกและการจองคูปองที่ทำไว้แล้วที่หน้าขาย → หน้าชำระเงินไม่ต้องสแกนซ้ำ
  const handleOpenCheckoutFromTable = async (items, total, discount = null, crm = null) => {
    // รายการที่เพิ่งกดส่งยังบันทึกไม่เสร็จ — เปิดชำระเงินตอนนี้ รายการอาจบันทึกเข้าโต๊ะหลังปิดบิลไปแล้ว
    if (sendingTableRef.current) {
      setSaveAlert({ type: 'warning', msg: '⏳ กำลังส่งรายการเข้าโต๊ะ รอสักครู่แล้วกดชำระเงินอีกครั้ง' });
      setTimeout(() => setSaveAlert(cur => (cur && cur.type === 'warning' ? null : cur)), 4000);
      return;
    }
    // เมนูคิดตามเวลาที่ยังไม่หยุด = ค่าบริการยังไม่เข้าบิล — ให้หยุดเวลาที่หน้าขายก่อน
    const timers = await fetchTableTimers(branchKey, tableNumber, sameTable);
    if (timers.length) {
      setSaveAlert({ type: 'warning', msg: `⏱ โต๊ะ ${tableNumber} ยังจับเวลาอยู่ (${timers.map(s => s.menuName).join(', ')}) — หยุดเวลาที่หน้าขายก่อน แล้วค่อยชำระเงิน` });
      setTimeout(() => setSaveAlert(cur => (cur && cur.type === 'warning' ? null : cur)), 6000);
      return;
    }
    setCheckoutItems(items);
    setCheckoutTotal(total);
    setCheckoutDiscount(discount);
    setCheckoutCrm(crm);
    setIsCheckoutOpen(true);
  };

  // พิมพ์ใบแจ้งยอดให้ลูกค้าตรวจก่อนชำระเงิน (ไม่เปิดลิ้นชักเก็บเงิน)
  const handlePrintPreBill = async (order) => {
    // ใบแจ้งยอดของโต๊ะ (ยังไม่จ่าย) → จองเลขที่บิลจริงไว้ก่อน ใบเสร็จตอนจ่ายจะได้เลขเดียวกัน
    // พิมพ์ซ้ำได้เลขเดิม · API รุ่นเก่า/เน็ตสะดุด = พิมพ์แบบเดิม (ไม่มีเลขที่) ใบแจ้งยอดต้องออก
    if (/^โต๊ะ/.test(String(order.orderNumber || '')) && tableNumber) {
      try {
        const r = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' },
          body: JSON.stringify({ action: 'reservePreBillNumber', branchId: branchKey, tableNo: String(tableNumber) }) });
        const j = await r.json().catch(() => null);
        if (j && j.success && j.orderNumber) order = { ...order, orderNumber: j.orderNumber };
        else console.warn('reserve bill no skipped:', j && j.error);
      } catch (e) { console.warn('reserve bill no skipped:', e); }
    }
    // QR สแกนจ่ายท้ายใบแจ้งยอด (QR ของสาขานี้ ใส่ยอดสุทธิให้แล้ว) · สร้างไม่ได้ก็พิมพ์ใบแจ้งยอดแบบเดิม แล้วเตือนว่าทำไมไม่มี QR
    let payQr = null;
    let qrProblem = '';
    try { payQr = await makePayQr(checkoutSettings, order.totalAmount, getReceiptHeader()?.paper); } catch (e) { console.warn('pay QR skipped:', e); }
    if (!payQr && Number(order.totalAmount) > 0) qrProblem = 'สร้างรูป QR ไม่ได้ — เช็กการตั้งค่า QR ที่ หลังบ้าน > ตั้งค่าร้าน (ถ้าใช้รูป QR คงที่ ลองอัปโหลดรูปใหม่)';
    const res = await printPreBill(payQr ? { ...order, payQr } : order);
    {
      const tblMatch = /โต๊ะ\s*(\S+)/.exec(String((order.customerDetails && order.customerDetails.name) || order.orderNumber || ''));
      logActivity({ kind: 'prebill', branchId: branchKey, tableNo: tblMatch ? tblMatch[1] : '', orderNumber: /^โต๊ะ/.test(String(order.orderNumber || '')) ? '' : order.orderNumber,
        amount: Number(order.totalAmount) || 0, staff: currentUser?.username || '',
        detail: (payQr ? 'QR สแกนจ่าย' : 'ไม่มี QR') + (res.success ? '' : ' · พิมพ์ไม่สำเร็จ: ' + (res.error || '')) });
    }
    if (res.success) {
      if (payQr && res.serverVersion && versionBelow(res.serverVersion, '1.7.0')) {
        qrProblem = `Print Server ยังเป็นเวอร์ชันเก่า (v${res.serverVersion === '0' ? '?' : res.serverVersion}) — รัน update-printer.bat ที่คอมเครื่อง Print Server`;
      } else if (payQr && /QR/.test(res.warning || '')) {
        // Print Server ต่อข้อความเตือนหลายเรื่องด้วย ' · ' — เอาเฉพาะเรื่อง QR
        qrProblem = (res.warning.split(' · ').find(w => /QR/.test(w)) || res.warning).replace(/^ไม่มี QR สแกนจ่าย:\s*/, '');
      }
      if (qrProblem) {
        setSaveAlert({ type: 'warning', msg: `🧾 พิมพ์ใบแจ้งยอดแล้ว แต่ไม่มี QR สแกนจ่าย — ${qrProblem}` });
        setTimeout(() => setSaveAlert(cur => (cur && cur.type === 'warning' ? null : cur)), 12000);
        return { printed: true, qrProblem };
      }
      setSaveAlert({ type: 'success', msg: '🧾 พิมพ์ใบแจ้งยอดให้ลูกค้าแล้ว' });
      setTimeout(() => setSaveAlert(cur => (cur && cur.type === 'success' ? null : cur)), 4000);
      return { printed: true };
    }
    setSaveAlert({ type: 'error', msg: `⚠️ พิมพ์ใบแจ้งยอดไม่สำเร็จ: ${res.error || 'ไม่ทราบสาเหตุ'}` });
    return { printed: false, error: res.error || 'ไม่ทราบสาเหตุ' };
  };

  // =============================================
  // NEW: Complete payment - save to Orders, clear TableOrders
  // =============================================
  const handleCheckoutComplete = async (grandTotal, paymentMethod, paymentDetails, printInfo = {}) => {
    // ยอด 0 เป็นยอดจริงได้ (ส่วนลด/คูปองครอบคลุมทั้งบิล) — เดิม `grandTotal || checkoutTotal` ทำให้บิล 0 บาทถูกบันทึกเป็นยอดก่อนหักส่วนลด
    // ใช้ยอดก่อนหักเฉพาะตอนหน้าชำระเงินไม่ได้ส่งยอดมาเลย
    const finalTotal = typeof grandTotal === 'number' && Number.isFinite(grandTotal)
      ? Math.round(grandTotal * 100) / 100
      : checkoutTotal;

    const day = thaiBillDay();
    const maxKey = branch + '|' + day;
    const nextNum = (branchMaxMap[maxKey] || 0) + 1;
    setBranchMaxMap(prev => ({ ...prev, [maxKey]: nextNum }));
    const newOrderNumber = `${billPrefix}-${day}-#${String(nextNum).padStart(3, '0')}`;
    const timestamp = getThaiTimeISO();

    const count = localStorage.getItem('customer_count_' + tableNumber) || '';
    const countText = count ? ` (${count} ท่าน)` : '';
    const customerName = tableNumber ? `โต๊ะ ${tableNumber}${countText}` : 'ไม่ระบุ';
    const address = tableNumber ? `โต๊ะ ${tableNumber}` : 'ไม่ได้กรอกพิกัด';

    const rowsToSend = [];
    checkoutItems.forEach(item => {
      const qty = Number(item.Quantity) || 1;
      const price = (Number(item.ItemPrice) || 0) * qty;
      rowsToSend.push([
        timestamp, newOrderNumber, customerName, address,
        item.ItemName, 'ทานที่ร้าน', price,
        finalTotal, 'Completed', timestamp, timestamp, branch,
        qty
      ]);
      if (item.Options) {
        rowsToSend.push([
          timestamp, newOrderNumber, customerName, address,
          `↳ ${item.Options}`, 'ทานที่ร้าน', 0,
          finalTotal, 'Completed', timestamp, timestamp, branch,
          ""
        ]);
      }
    });

    const newOrder = {
      id: newOrderNumber,
      orderNumber: newOrderNumber,
      customerDetails: { name: customerName, address },
      items: checkoutItems.map(i => ({ isFlattened: true, name: i.ItemName, dining: 'ทานที่ร้าน' })),
      total: finalTotal,
      status: 'completed',
      timestamp
    };

    // รอบการสั่ง (sessionId) ที่อยู่ในบิลนี้ — ล้างเฉพาะพวกนี้ + รายการที่ลูกค้าจ่ายเองแล้ว
    // รายการที่เครื่องอื่นสั่งเพิ่มเข้ามาระหว่างเปิดหน้าชำระเงินยังไม่ถูกคิดเงิน ต้องค้างอยู่ในโต๊ะ
    const billedSessions = [...new Set(checkoutItems.map(i => String(i.SessionId ?? '')))];
    const billedSet = new Set(billedSessions);
    setTableOrders(prev => prev.filter(o => !(String(o.TableNumber) === String(tableNumber) && (o.Status === 'paid' || billedSet.has(String(o.SessionId ?? ''))))));
    setOrders(prev => [...prev, newOrder]);
    setCheckoutItems([]);
    setIsCheckoutOpen(false);
    localStorage.removeItem('customer_count_' + tableNumber);
    setTableNumber('');
    navigate('/index');

    // Save to Orders sheet + payment record ในคำขอเดียว (atomic) — กันบิลขึ้นแต่ payment หาย
    // ใช้ fetch แบบอ่าน response ได้ (ไม่ใช้ no-cors) เพื่อ "ตรวจจับ" ว่าบันทึกสำเร็จจริงหรือไม่
    // เซิร์ฟเวอร์เป็นคนออกเลขบิล (assignNumber) — เลขที่ใบกำกับภาษีอย่างย่อเรียงต่อเนื่องชุดเดียวต่อสาขา
    // แม้สาขามีหลายเครื่อง · clientRef กันบิลซ้ำเมื่อส่งซ้ำ · newOrderNumber เป็นแค่เลขชั่วคราวบนจอ
    const clientRef = (window.crypto && window.crypto.randomUUID)
      ? window.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const orderPayload = {
      action: 'insertOrder',
      assignNumber: true,
      clientRef,
      branchId: branchKey,
      rows: rowsToSend,
      // ระบบสมาชิก: เลขสมาชิกที่สแกน/ค้นตอนปิดบิล + ส่วนลดร้าน (แต้มคิดจากยอดหลังส่วนลด ก่อนค่าบริการ/VAT)
      memberId: printInfo.member ? printInfo.member.id : undefined,
      // ส่วนลดเป็นคูปองสมาชิก → ส่งเป็นคูปอง (ระบบสมาชิกตัดคูปองตอนบันทึกบิล) ไม่ใช่ส่วนลดร้าน
      storeDiscount: printInfo.crmCoupon ? 0 : (Number(printInfo.discountAmount) || 0),
      // บันทึกส่วนลดของบิล (ชื่อ/ยอด/ประเภท) → หลังบ้าน > รายงาน > ส่วนลด
      discount: Number(printInfo.discountAmount) > 0
        ? { name: printInfo.discountName || 'ส่วนลด', amount: Number(printInfo.discountAmount) || 0, kind: printInfo.crmCoupon ? 'coupon' : 'store',
            // คูปองหลายใบในบิลเดียว: ยอดแยกทีละใบ
            detail: printInfo.crmCoupon && Array.isArray(printInfo.crmCoupon.list) ? printInfo.crmCoupon.list : undefined }
        : undefined,
      couponIds: printInfo.crmCoupon ? printInfo.crmCoupon.ids : undefined,
      couponRef: printInfo.crmCoupon ? printInfo.crmCoupon.ref : undefined,
      couponDiscount: printInfo.crmCoupon ? printInfo.crmCoupon.discount : undefined,
      // Voucher ที่ใช้จ่ายบิลนี้ (ใช้แทนเงิน) → ระบบสมาชิกตัดเป็นใช้แล้วตอนบันทึกบิล
      vouchers: printInfo.vouchers && printInfo.vouchers.list.length ? printInfo.vouchers.list : undefined,
      voucherRef: printInfo.vouchers && printInfo.vouchers.list.length ? printInfo.vouchers.ref : undefined,
      payment: {
        orderNumber: newOrderNumber,
        tableNo: String(tableNumber),
        paymentMethod,
        grandTotal: finalTotal,
        staff: currentUser?.username || '',
        shiftId: '', // เลิกใช้ระบบกะแล้ว เก็บช่องไว้ให้โครงสร้างข้อมูลเดิมไม่เปลี่ยน
        splitDetail: paymentDetails ? JSON.stringify(paymentDetails) : ''
      }
    };
    let finalNo = '';
    let crm = null;
    try {
      const json = await postOrderPayload(orderPayload);
      finalNo = (json && json.orderNumber) || newOrderNumber;
      crm = json && json.crm;
    } catch (error) {
      console.error('Error saving order:', error);
      // เก็บบิลที่บันทึกไม่สำเร็จไว้ในเครื่อง เพื่อไม่ให้ข้อมูลหาย + ให้ retry/ตรวจสอบภายหลังได้
      try {
        const pending = JSON.parse(localStorage.getItem('pending_orders') || '[]');
        pending.push({ payload: orderPayload, receiptOrder: printInfo.receiptOrder || null, at: new Date().toISOString(), error: String(error.message || error) });
        localStorage.setItem('pending_orders', JSON.stringify(pending));
      } catch {}
      setSaveAlert({ type: 'error', msg: `⚠️ บันทึกบิลโต๊ะ ${tableNumber || '-'} (${paymentMethod}) ขึ้นระบบไม่สำเร็จ! สาเหตุ: ${error.message} — ข้อมูลถูกสำรองไว้ในเครื่องแล้ว ระบบจะลองส่งซ้ำเองทุก ${PENDING_RETRY_MS / 60000} นาที และพิมพ์ใบกำกับภาษีอย่างย่อตามให้เมื่อบันทึกได้` });
    }

    // ปิดบิลที่มีเมนูสมาชิกโดยไม่มีบัตรสมาชิก (สมาชิกหลุด) → บันทึกไว้ให้หัวหน้าตรวจย้อนหลังได้
    if (Array.isArray(printInfo.memberSkipped) && printInfo.memberSkipped.length) {
      logActivity({ kind: 'member_skip', branchId: branchKey, tableNo: String(tableNumber || ''), orderNumber: finalNo || newOrderNumber, amount: finalTotal,
        staff: currentUser?.username || '', detail: `เมนูสมาชิก: ${printInfo.memberSkipped.join(', ')}` });
    }

    // เลขจริงจากเซิร์ฟเวอร์ → แก้เลขชั่วคราวบนจอ
    if (finalNo && finalNo !== newOrderNumber) {
      setOrders(prev => prev.map(o => (o.id === newOrderNumber ? { ...o, id: finalNo, orderNumber: finalNo } : o)));
      const m = /-(\d{6})-#(\d+)\s*$/.exec(finalNo);
      if (m) { const k = branch + '|' + m[1]; setBranchMaxMap(prev => ({ ...prev, [k]: Math.max(prev[k] || 0, parseInt(m[2], 10)) })); }
    }

    // ── พิมพ์ใบเสร็จหลังได้เลขบิลจากเซิร์ฟเวอร์ ──
    // ได้เลขแล้ว = ใบกำกับภาษีอย่างย่อ · บันทึกไม่สำเร็จ = ใบเสร็จรับเงินธรรมดา (ยังไม่มีเลขที่ใบกำกับ) ใบกำกับพิมพ์ตามเมื่อส่งซ้ำสำเร็จ
    try {
      const receiptPrinter = getPrinterByType('receipt');
      const receiptNo = finalNo || 'รอบันทึกบิล';
      const base = printInfo.receiptOrder
        ? { ...printInfo.receiptOrder, id: receiptNo, orderNumber: receiptNo }
        : { ...newOrder, id: receiptNo, orderNumber: receiptNo };
      // แต้มที่ได้จากบิลนี้ (ระบบสมาชิกตอบทันเวลา) · ไม่ทัน = แต้มเข้าภายหลังและลูกค้าได้ข้อความแจ้งทาง LINE
      if (printInfo.member && Array.isArray(base.summary)) {
        base.summary = [...base.summary, crm && crm.sent
          ? { label: 'แต้มที่ได้', value: `+${Number(crm.points || 0).toLocaleString()}${crm.balance != null ? ` (คงเหลือ ${Number(crm.balance).toLocaleString()})` : ''}`, group: 'pay' }
          : { label: 'แต้ม', value: 'เข้าบัญชีภายหลัง แจ้งทาง LINE', group: 'pay' }];
      }
      if (receiptPrinter) {
        sendPrintJob({ ip: receiptPrinter.ip, printerType: 'receipt', orderData: { ...base, staff: base.staff || currentUser?.username || '', paid: !!finalNo } })
          .then(result => { if (!result.success) console.error('Silent print failed:', result.error); })
          .catch(err => console.error('Silent print failed:', err));
      } else if (printInfo.print && printInfo.buildReceiptHtml) {
        print80mm(printInfo.buildReceiptHtml(receiptNo, !!finalNo));
      }
    } catch (e) { console.error('Receipt print failed:', e); }

    // ล้างโต๊ะกับตัดสต็อกไม่ขึ้นต่อกัน ยิงพร้อมกันได้ ไม่ต้องรอทีละรอบ
    // ล้างโต๊ะแม้บันทึกบิลไม่สำเร็จ — บิลถูกสำรองไว้ใน pending_orders และส่งซ้ำเองแล้ว ถ้าปล่อยรายการค้างในโต๊ะ พนักงานจะเก็บเงินซ้ำ
    const deductItems = checkoutItems
      .map(item => {
        // ชื่อซ้ำกับเมนูเดิมที่ปิดใช้งาน (หลังนำเข้าจากชีท) → เลือกตัวที่เปิดขายก่อน
        const sameName = (m) => m.name === item.ItemName || m.nameEn === item.ItemNameEn;
        const menuItem = allMenu.find(m => sameName(m) && m.isActive !== false) || allMenu.find(sameName);
        return menuItem ? { menuId: String(menuItem.id), menuName: item.ItemName, qty: Number(item.Quantity) || 1 } : null;
      })
      .filter(Boolean);

    const paidTable = String(tableNumber);
    const clearBilledRows = async () => {
      // ปิดบิลแล้ว: ล้างเฉพาะรอบการสั่งที่อยู่ในบิลนี้ + รายการที่ลูกค้าจ่ายเองมาก่อนหน้า (sessionIds)
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          await postApi({ action: 'clearTableOrders', branchId: branchKey, tableNumber: paidTable, includePaid: true, sessionIds: billedSessions });
          return;
        } catch (err) {
          if (!err.retry || attempt === 2) {
            console.error('Error clearing table orders:', err);
            setSaveAlert({ type: 'error', msg: `⚠️ ปิดบิลโต๊ะ ${paidTable || '-'} แล้ว แต่ล้างรายการออกจากโต๊ะไม่สำเร็จ: ${err.message} — รายการจะยังโชว์ในโต๊ะ ห้ามเก็บเงินซ้ำ (ลบรายการออกเองหรือกดคืนโต๊ะ)` });
            return;
          }
          await sleep(800 * (attempt + 1));
        }
      }
    };
    const backgroundJobs = [clearBilledRows().finally(() => setTimeout(() => fetchOrdersFromSheet(), 1500))];

    if (deductItems.length > 0) {
      // Deduct stock based on BOM
      backgroundJobs.push(
        fetch(API_URL, {
          method: 'POST',
          mode: 'no-cors',
          headers: { 'Content-Type': 'text/plain' },
          body: JSON.stringify({ action: 'deductStock', branchId: branchKey, orderNumber: finalNo || newOrderNumber, tableNo: String(tableNumber), items: deductItems })
        }).then(() => notifyMenuStockChanged()).catch(error => console.error('Error deducting stock:', error))
      );
    }

    await Promise.all(backgroundJobs);

  };

  // =============================================
  // NEW: Move or Merge Table
  // =============================================
  // ลายเซ็นของแต่ละบรรทัดในตาราง ใช้จับคู่ตอนย้าย/แยกบางรายการ
  const tableRowSig = (o) => `${o.SessionId}|${o.ItemName}|${o.Options || ''}|${o.ItemPrice}`;

  // items = บรรทัดที่เลือก (ถ้า isAll = true จะย้ายทั้งโต๊ะ)
  const handleMoveMergeTable = async (fromTable, toTable, isMerge, items = null, isAll = true) => {
    const moveAll = isAll || !items || items.length === 0;

    // นับจำนวนต่อ signature สำหรับการย้ายบางรายการ
    const need = {};
    if (!moveAll) items.forEach(it => { const s = tableRowSig(it); need[s] = (need[s] || 0) + 1; });

    // Optimistic update
    setTableOrders(prev => prev.map(o => {
      if (String(o.TableNumber) !== String(fromTable)) return o;
      // ย้ายทั้งโต๊ะให้ยกรายการที่ลูกค้าจ่ายเองมาแล้วไปด้วย ส่วนการย้ายบางรายการเลือกได้เฉพาะที่ยังไม่จ่าย
      if (moveAll) return { ...o, TableNumber: toTable };
      if (o.Status === 'paid') return o;
      const s = tableRowSig(o);
      if (need[s] > 0) { need[s] -= 1; return { ...o, TableNumber: toTable }; }
      return o;
    }));

    // ย้ายจำนวนลูกค้าเฉพาะเมื่อย้ายทั้งโต๊ะ
    if (moveAll) {
      const count = localStorage.getItem('customer_count_' + fromTable);
      if (count) {
        if (isMerge) {
          const toCount = localStorage.getItem('customer_count_' + toTable);
          if (!toCount) localStorage.setItem('customer_count_' + toTable, count);
        } else {
          localStorage.setItem('customer_count_' + toTable, count);
        }
        localStorage.removeItem('customer_count_' + fromTable);
      }
    }

    setTableNumber(toTable);
    navigate('/table-orders');

    try {
      const body = moveAll
        ? { action: 'moveTable', branchId: branchKey, fromTable: String(fromTable), toTable: String(toTable) }
        : {
            action: 'moveTableItems',
            branchId: branchKey,
            fromTable: String(fromTable),
            toTable: String(toTable),
            keys: items.map(it => ({
              sessionId: String(it.SessionId ?? ''),
              itemName: String(it.ItemName ?? ''),
              options: String(it.Options ?? ''),
              price: Number(it.ItemPrice) || 0
            }))
          };
      const json = await postApi(body);
      if (json.success !== true) {
        setSaveAlert({ type: 'error', msg: `⚠️ ย้ายรายการจากโต๊ะ ${fromTable} ไม่สำเร็จ — ไม่พบรายการในระบบ (อาจถูกย้าย/ลบจากเครื่องอื่นแล้ว) ตรวจโต๊ะอีกครั้ง` });
      }
    } catch (e) {
      console.error('Error moving table:', e);
      setSaveAlert({ type: 'error', msg: `⚠️ ย้ายโต๊ะ ${fromTable} → ${toTable} ในระบบไม่สำเร็จ: ${e.message} — ลองย้ายอีกครั้ง` });
    }
    // ดึงข้อมูลจริงกลับมาทับเสมอ ไม่ให้จอโชว์ผลที่ระบบไม่ได้บันทึก
    setTimeout(() => fetchOrdersFromSheet(), 1500);
  };

  // =============================================
  // Delete a single item from table orders
  // =============================================
  // ยกเลิกรายการในโต๊ะ: ต้องใส่เหตุผลก่อน (หน้าต่างถาม) → บันทึกลงบันทึกการทำงาน
  const [cancelItem, setCancelItem] = useState(null);
  const handleDeleteTableItem = (item) => setCancelItem(item);
  const doDeleteTableItem = async (item, reason) => {
    // Optimistic remove
    setTableOrders(prev => {
      const idx = prev.findIndex(o =>
        String(o.TableNumber) === String(item.TableNumber) &&
        String(o.SessionId) === String(item.SessionId) &&
        String(o.ItemName) === String(item.ItemName)
      );
      if (idx === -1) return prev;
      const next = [...prev];
      next.splice(idx, 1);
      return next;
    });

    try {
      // success:false = ไม่พบรายการ (เครื่องอื่นลบไปแล้ว) — ดึงข้อมูลใหม่ก็ตรงกันเอง
      await postApi({
        action: 'deleteTableOrderItem',
        branchId: branchKey,
        tableNumber: String(item.TableNumber),
        sessionId: String(item.SessionId),
        itemName: String(item.ItemName),
        reason,
        staff: currentUser?.username || ''
      }).then(json => {
        if (json && json.success === false && json.error) throw new Error(json.error);
        // ลบสำเร็จจริง (ไม่ใช่เครื่องอื่นลบไปก่อน) → พิมพ์ใบยกเลิกเข้าครัว/บาร์เครื่องเดียวกับที่รายการนี้เคยออก
        if (json && json.success) printKitchenCancel(item, reason);
      });
    } catch (e) {
      console.error('Error deleting table item:', e);
      setSaveAlert({ type: 'error', msg: `⚠️ ลบ "${item.ItemName}" ออกจากโต๊ะ ${item.TableNumber} ในระบบไม่สำเร็จ: ${e.message} — รายการยังอยู่ในบิล ลบอีกครั้ง` });
      setTimeout(() => fetchOrdersFromSheet(), 500);
    }
  };

  // ── ใบยกเลิกเข้าครัว: หัวใบ "ยกเลิกรายการ" ตัวใหญ่ + รายการ + เหตุผล + คนยกเลิก + เวลาที่สั่ง ──
  // Print Server รุ่นเก่าก็ยังพิมพ์ได้ (หัวใบขึ้น "ยกเลิกรายการ" และมีบรรทัดเหตุผลใต้รายการ)
  const printKitchenCancel = async (item, reason) => {
    if (getPrinters().length === 0) return;
    const tbl = String(item.TableNumber || '');
    const staff = currentUser?.username || '';
    const order = buildKitchenOrder([item], tbl, 'cancel-' + Date.now(), getThaiTimeISO(), 'ยกเลิกรายการ');
    order.items = order.items.map(it => ({ ...it, subItems: [...it.subItems, `เหตุผลยกเลิก: ${reason}`] }));
    order.cancel = { reason, staff, orderedAt: item.Timestamp || null, dining: diningForTable(kioskLayout, tbl) };
    let res;
    try { res = await printKitchenOrder(order, allMenu); }
    catch (err) { res = { success: false, error: String(err.message || err) }; }
    logActivity({ kind: res.success ? 'kitchen_print' : 'kitchen_print_fail', branchId: branchKey, tableNo: tbl, sessionId: String(item.SessionId || ''), staff,
      items: kitchenItems([item]), detail: 'ใบยกเลิก · ' + (res.success ? `${res.printed}/${res.total} ใบ` : (res.error || 'ไม่ทราบสาเหตุ')) });
    if (res.success) {
      setSaveAlert({ type: 'success', msg: `🖨️ ยกเลิก "${item.ItemName}" แล้ว · ส่งใบยกเลิกเข้าครัวแล้ว` });
      setTimeout(() => setSaveAlert(cur => (cur && cur.type === 'success' ? null : cur)), 4000);
    } else {
      setSaveAlert({ type: 'error', msg: `⚠️ ยกเลิก "${item.ItemName}" ในระบบแล้ว แต่พิมพ์ใบยกเลิกเข้าครัวไม่สำเร็จ: ${res.error || 'ไม่ทราบสาเหตุ'} — แจ้งครัวด้วยตัวเอง` });
    }
  };

  const getCartTotal = () => {
    return cart.reduce((sum, item) => {
      let itemTotal = Number(item.food.price);
      if (item.allPopups && item.allPopups.length > 0) item.allPopups.forEach(p => { itemTotal += Number(p.price || 0); });
      if (item.promo && item.promo.price) itemTotal += Number(item.promo.price);
      return sum + (itemTotal * item.quantity);
    }, 0);
  };

  // ── GolfPlanet: ลูกค้าสั่งเข้าโต๊ะ จ่ายทีหลัง (หน้าคีออส) — ลงรายการที่โต๊ะ + Print Server พิมพ์ใบครัวให้ ──
  const handleKioskTableOrder = async (targetTableNo, cartItems, total, sessionId, diningLabel, takeawayQr) => {
    const cartForServer = cartItems.map(item => {
      let unitPrice = Number(item.food.price) || 0;
      if (item.allPopups && item.allPopups.length > 0) item.allPopups.forEach(p => { unitPrice += Number(p.price || 0); });
      return { ...item, food: { ...item.food, price: unitPrice } };
    });
    const payload = {
      action: 'kioskTableOrder', branchId: branchKey, tableNumber: String(targetTableNo || ''), dining: diningLabel || '',
      sessionId: String(sessionId), items: cartForServer, total: Number(total) || 0, takeawayQr: takeawayQr ? true : undefined
    };
    let lastError = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(payload) });
        const json = await res.json().catch(() => null);
        if (json && json.success) return { success: true };
        if (json && json.kioskClosed) return { success: false, kioskClosed: true, error: json.error };
        if (json && json.error) return { success: false, error: json.error };   // เซิร์ฟเวอร์ปฏิเสธ (ราคา/เมนูหมด) — ยิงซ้ำก็ไม่ผ่าน
        lastError = 'ส่งไม่สำเร็จ';
      } catch (e) {
        lastError = String(e.message || e);
      }
      await new Promise(r => setTimeout(r, 1200 * (attempt + 1)));
    }
    return { success: false, error: 'ส่งออเดอร์ไม่สำเร็จ (' + lastError + ') ลองกดส่งอีกครั้ง' };
  };

  // ── ลูกค้าแจ้งโอน (หน้าคีออส) → รอพนักงานหน้าขายกดยืนยัน ──
  // ส่งออเดอร์ทั้งก้อนไปเก็บไว้ก่อน บิลจริงออกตอนพนักงานกด "ได้รับเงินแล้ว" (respondKioskPayment)
  const handleKioskPaymentRequest = async (targetTableNo, cartItems, total, paySessionId, diningLabel, memberId, coupon, verifyToken, stage, opts) => {
    const cartForServer = cartItems.map(item => {
      let unitPrice = Number(item.food.price) || 0;
      if (item.allPopups && item.allPopups.length > 0) {
        item.allPopups.forEach(p => { unitPrice += Number(p.price || 0); });
      }
      return { ...item, food: { ...item.food, price: unitPrice } };
    });
    const payload = {
      action: 'kioskPaymentRequest',
      branchId: branchKey,
      tableNumber: String(targetTableNo || ''),
      dining: diningLabel || '',
      sessionId: String(paySessionId),
      items: cartForServer,
      total: Number(total) || 0,
      timestamp: getThaiTimeISO(),
      memberId: memberId || undefined,
      // คูปองสมาชิกที่ใช้ในตะกร้า (จองไว้แล้ว) — total ด้านบนหักส่วนลดนี้แล้ว
      couponIds: coupon ? coupon.ids : undefined,
      couponRef: coupon ? coupon.ref : undefined,
      couponDiscount: coupon ? coupon.discount : undefined,
      // ชื่อคูปอง + ยอดแยกทีละใบ (รายงานส่วนลด)
      coupons: coupon && Array.isArray(coupon.list) ? coupon.list : undefined,
      // ล็อกอินสมาชิก (รหัส 6 หลักในบัตร LINE) — เซิร์ฟเวอร์ใช้ตรวจเมนูเฉพาะสมาชิก
      verifyToken: verifyToken || undefined,
      // 'qr' = ลูกค้าแค่เปิดหน้า QR (หน้าขายขึ้นการ์ด "เปิด QR แล้ว รอโอน") · ไม่ส่ง = กด "ฉันโอนเงินแล้ว"
      stage: stage || undefined,
      // QR สั่งกลับบ้าน (/kiosk?mode=takeaway) — ได้เลขบิลตอนจ่าย นับยอดตอนพนักงานกดชำระเรียบร้อย
      takeawayQr: opts && opts.takeawayQr ? true : undefined
    };
    // เปิดหน้า QR: ยิงครั้งเดียวพอ (เปลี่ยนตะกร้า/กลับมาหน้า QR ก็ยิงใหม่อยู่แล้ว)
    const attempts = stage === 'qr' ? 1 : 3;
    let lastError = '';
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        const res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(payload) });
        const json = await res.json().catch(() => null);
        if (json && json.success) return { success: true, status: json.status || 'pending', orderNumber: json.orderNumber || '' };
        // เมนูเฉพาะสมาชิกแต่ยังไม่ได้ล็อกอิน/หมดเวลา → บอกหน้าลูกค้าทันที ไม่ต้องยิงซ้ำ
        if (json && json.memberOnly) return { success: false, memberOnly: true, error: json.error };
        if (json && json.memberQuota) return { success: false, memberQuota: true, error: json.error };
        // ร้านปิดรับออเดอร์ QR (หน้าขาย › เพิ่มเติม) → หน้าลูกค้าขึ้นจอปิดรับ ไม่ต้องยิงซ้ำ
        if (json && json.kioskClosed) return { success: false, kioskClosed: true, error: json.error };
        lastError = (json && json.error) || 'ส่งไม่สำเร็จ';
        if (/Unknown action/i.test(lastError)) break;
      } catch (e) {
        lastError = String(e.message || e);
      }
      await new Promise(r => setTimeout(r, 1200 * (attempt + 1)));
    }
    return { success: false, error: lastError };
  };

  // ลูกค้าออกจากหน้า QR โดยยังไม่กดแจ้งโอน → เอาการ์ดออกจากหน้าขาย (keepalive: ส่งได้แม้กำลังเปลี่ยนหน้า)
  const handleKioskPaymentCancel = async (paySessionId) => {
    try {
      await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, keepalive: true,
        body: JSON.stringify({ action: 'kioskPaymentCancel', branchId: branchKey, sessionId: String(paySessionId) }) });
    } catch { /* เน็ตหลุด — การ์ดหายเองเมื่อครบเวลา */ }
  };

  // ลูกค้าแนบสลิปโอนเงิน → เครื่อง API ตรวจกับ EasySlip · ผ่าน = ออกบิลทันที (api/_lib/slipVerify.js)
  // ไม่ยิงซ้ำเอง: ทุกครั้งที่ส่งตรวจใช้โควตา EasySlip
  const handleKioskVerifySlip = async (paySessionId, image) => {
    try {
      const res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ action: 'kioskVerifySlip', branchId: branchKey, sessionId: String(paySessionId), image }) });
      const json = await res.json().catch(() => null);
      return json || { success: false, error: 'ระบบร้านไม่ตอบ ลองใหม่อีกครั้ง' };
    } catch (e) {
      return { success: false, error: 'ส่งสลิปไม่สำเร็จ (เน็ตสะดุด) ลองใหม่อีกครั้ง' };
    }
  };

  const checkKioskPayment = async (paySessionId) => {
    try {
      const res = await fetch(`${API_URL}?action=getKioskPayment&id=${encodeURIComponent(paySessionId)}`);
      const json = await res.json();
      return json && json.success ? json : null;
    } catch { return null; }
  };

  // ออเดอร์จากคีออส — ลูกค้าโอนเงินและสลิปผ่านการตรวจมาแล้ว จึงต้องบันทึกเป็น "บิลที่จ่ายแล้ว"
  // ไม่ใช่แค่รายการรายโต๊ะ ไม่งั้นยอดไม่เข้ารายงาน/สรุปกะ และพนักงานอาจเก็บเงินซ้ำตอนปิดโต๊ะ
  // ฝั่งเซิร์ฟเวอร์ (action kioskPaidOrder) ออกเลขบิล + ลง Orders/PaymentSummary/TableOrders + ตัดสต็อก
  // ให้ครบในคำขอเดียวโดยมีล็อกกันหลายโต๊ะกดจ่ายพร้อมกัน
  const handleKioskSendOrder = async (targetTableNo, cartItems, total, paymentMethod, paySessionId) => {
    // sessionId มาจากหน้าคีออส และคงค่าเดิมทุกครั้งที่กดส่งซ้ำ → หลังบ้านใช้กันบิลซ้ำ
    const sessionId = String(paySessionId || (String(Date.now()) + '-' + Math.random().toString(36).slice(2, 8)));
    const timestamp = getThaiTimeISO();

    const cartForServer = cartItems.map(item => {
      let unitPrice = Number(item.food.price) || 0;
      if (item.allPopups && item.allPopups.length > 0) {
        item.allPopups.forEach(p => { unitPrice += Number(p.price || 0); });
      }
      return {
        ...item,
        food: { ...item.food, price: unitPrice }
      };
    });

    const payload = {
      action: 'kioskPaidOrder',
      branchId: branchKey,
      tableNumber: String(targetTableNo),
      sessionId,
      items: cartForServer,
      total: Number(total) || 0,
      paymentMethod: paymentMethod || 'เงินโอน (QR)',
      timestamp
    };

    // ลูกค้าจ่ายเงินไปแล้ว ห้ามเงียบหาย — ยิงซ้ำได้ 3 ครั้ง (เน็ตมือถือหลุดง่าย)
    // ยิงซ้ำแล้วบิลไม่ซ้ำ เพราะฝั่งเซิร์ฟเวอร์เช็ก sessionId เดิมแล้วคืนเลขบิลเดิมกลับมา
    let lastError = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(API_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: JSON.stringify(payload)
        });
        const json = await res.json().catch(() => null);
        if (json && json.success) {
          setTimeout(() => fetchOrdersFromSheet(), 1500);
          return { success: true, orderNumber: json.orderNumber || '' };
        }
        lastError = (json && json.error) || 'บันทึกไม่สำเร็จ';
      } catch (e) {
        lastError = String(e.message || e);
      }
      await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
    }
    // แบ็กเอนด์ยังเป็นสคริปต์เวอร์ชันเก่า (ยังไม่ได้ deploy ตัวใหม่) — ห้ามทิ้งออเดอร์ที่จ่ายเงินมาแล้ว
    // ถอยไปใช้วิธีเดิมคือส่งเข้ารายการโต๊ะ พร้อมทำเครื่องหมายว่าชำระแล้วไว้ในรายการให้พนักงานเห็น
    if (lastError.indexOf('Unknown action') !== -1) {
      try {
        const marked = cartForServer.map(item => ({
          ...item,
          note: `${item.note ? item.note + ' ' : ''}💳 ชำระผ่าน QR แล้ว (${paymentMethod || ''})`
        }));
        await fetch(API_URL, {
          method: 'POST',
          mode: 'no-cors',
          headers: { 'Content-Type': 'text/plain' },
          body: JSON.stringify({
            action: 'addTableOrder',
            branchId: branchKey,
            tableNumber: String(targetTableNo),
            sessionId,
            items: marked,
            timestamp,
            recordedBy: 'Self-Order'
          })
        });
        setTimeout(() => fetchOrdersFromSheet(), 1500);
        return { success: true, orderNumber: '', needStaff: true };
      } catch (e) {
        lastError = String(e.message || e);
      }
    }

    console.error('Error saving kiosk order:', lastError);
    return { success: false, error: lastError };
  };

  // ── ลูกค้าสแกน QR บนบิลเปิดเวลา (/timer?t=) ดูเวลาที่ใช้ไป/ค่าบริการ — ไม่ต้องล็อกอิน ──
  if (location.pathname === '/timer' || location.pathname === '/timer/') {
    const qs = new URLSearchParams(location.search);
    const branchName = (id) => { const b = branches.find(x => String(x.id) === String(id)); return b ? (b.name || b.id) : ''; };
    return <TimerStatus token={(qs.get('t') || '').trim()} nameOf={branchName} />;
  }

  // ── ระบบคิว: จอเรียกคิว (/queue/board?b=) และหน้าลูกค้าดูคิว (/queue/status?t=) — ไม่ต้องล็อกอิน ──
  if (location.pathname.startsWith('/queue/')) {
    const qs = new URLSearchParams(location.search);
    const branchName = (id) => { const b = branches.find(x => String(x.id) === String(id)); return b ? (b.name || b.id) : ''; };
    if (location.pathname.startsWith('/queue/board')) {
      const qb = (qs.get('b') || deviceBranch || '').trim();
      return <QueueBoard branchId={qb} shopName={branchName(qb)} />;
    }
    return <QueueStatus token={(qs.get('t') || '').trim()} nameOf={branchName} />;
  }

  // มีหลายสาขาแต่เครื่องนี้ยังไม่ได้เลือกสาขา → กลับไปหน้าแรกให้เลือกก่อน
  const activeBranchList = branches.filter(b => b.isActive !== false);
  if (!isKioskPath && !isLandingPath && activeBranchList.length > 1 &&
      !activeBranchList.some(b => String(b.id) === String(deviceBranch))) {
    return <Navigate to="/" replace />;
  }

  if (!currentUser && !isKioskPath && !isLandingPath) {
    return (
      <LoginScreen
        users={users}
        onLogin={handleLogin}
        lang={lang}
        isOfflineMode={users.length === 0}
        onRetry={fetchStaticFromSheet}
        branches={branches}
        deviceBranch={deviceBranch}
        onChangeBranch={() => navigate('/')}
        setupMode={users.length > 0 && !users.some(hasPin)}
        onSetupLogin={() => handleLogin(DEFAULT_ADMIN)}
      />
    );
  }

  // พนักงาน "ทุกสาขา" ต้องเลือกก่อนว่าจะทำงานที่สาขาไหน — หน้าขายต้องรู้ว่าบิลเป็นของสาขาใด
  if (currentUser && isAllBranches(currentUser.branch) && !isKioskPath && !isLandingPath) {
    return (
      <BranchPicker
        user={currentUser}
        branches={branches}
        lang={lang}
        onPick={(id) => setCurrentUser(u => ({ ...u, branch: id, allBranches: true }))}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <div className="app-container">
      {cancelItem && (
        <CancelItemDialog item={cancelItem} onClose={() => setCancelItem(null)}
          onConfirm={(reason) => { const it = cancelItem; setCancelItem(null); doDeleteTableItem(it, reason); }} />
      )}
      {saveAlert && (
        <div
          onClick={() => setSaveAlert(null)}
          style={{
            position: 'fixed', top: 0, left: 0, right: 0, zIndex: 5000,
            background: saveAlert.type === 'success' ? '#16a34a' : saveAlert.type === 'warning' ? '#c8102e' : '#dc2626',
            color: saveAlert.type === 'warning' ? '#1f2937' : 'white', padding: '0.85rem 1.25rem',
            fontSize: '0.9rem', fontWeight: 700, textAlign: 'center', cursor: 'pointer',
            boxShadow: '0 4px 20px rgba(0,0,0,0.4)', lineHeight: 1.4
          }}
        >
          {saveAlert.msg}
          <div style={{ fontSize: '0.72rem', fontWeight: 500, opacity: 0.85, marginTop: '2px' }}>
            (แตะเพื่อปิด)
          </div>
        </div>
      )}
      {/* สถานะทุกงานพิมพ์ (พิมพ์เสร็จ / พิมพ์ไม่ออกติดขั้นไหน) — ไม่ขึ้นบนหน้าลูกค้าสั่งเอง */}
      {!isKioskPath && <PrintStatusToast />}
      {/* key = เส้นทางปัจจุบัน — เปลี่ยนหน้าแล้วกล่องดักพังรีเซ็ตตัวเอง ไม่ค้างจอ error ข้ามหน้า */}
      <ChunkErrorBoundary lang={lang} key={location.pathname}>
      <Suspense fallback={<div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>{lang === 'th' ? 'กำลังโหลด...' : 'Loading...'}</div>}>
      <Routes>
        <Route path="/" element={
          <BranchLanding
            branches={branches}
            deviceBranch={deviceBranch}
            loaded={staticLoaded}
            lang={lang}
            onStaff={(id) => { setDeviceBranch(id); navigate('/index'); }}
            onCustomer={(id) => {
              setDeviceBranch(id);
              navigate(`/kiosk?b=${encodeURIComponent(id)}`);
            }}
          />
        } />
        <Route path="/kiosk" element={<CustomerKiosk liveMenu={liveMenu} categories={categories} settings={checkoutSettings} onTableOrder={handleKioskTableOrder} onSendOrder={handleKioskSendOrder} onRequestPayment={handleKioskPaymentRequest} onCancelPayment={handleKioskPaymentCancel} onCheckPayment={checkKioskPayment} onVerifySlip={handleKioskVerifySlip} lang={lang} tables={kioskTables} tablesLayout={kioskLayout} branchId={branchKey} shopName={kioskShopName} kioskClosed={kioskClosed} />} />
        <Route path="/self-order" element={<CustomerKiosk liveMenu={liveMenu} categories={categories} settings={checkoutSettings} onTableOrder={handleKioskTableOrder} onSendOrder={handleKioskSendOrder} onRequestPayment={handleKioskPaymentRequest} onCancelPayment={handleKioskPaymentCancel} onCheckPayment={checkKioskPayment} onVerifySlip={handleKioskVerifySlip} lang={lang} tables={kioskTables} tablesLayout={kioskLayout} branchId={branchKey} shopName={kioskShopName} kioskClosed={kioskClosed} />} />

        <Route path="/table-orders" element={
          !tableNumber ? <Navigate to="/index" replace /> :
            <TableOrderView
              tableNumber={tableNumber}
              tableOrders={tableOrders}
              lang={lang}
              currentUser={currentUser}
              settings={posSettings}
              onAddMore={() => navigate('/index')}
              onCheckout={handleOpenCheckoutFromTable}
              onCloseTable={handleCloseSettledTable}
              onDeleteItem={handleDeleteTableItem}
              onBack={() => {
                navigate('/index');
              }}
              onRefresh={refreshTableOrders}
              isRefreshing={isRefreshing}
              onMoveMerge={handleMoveMergeTable}
              customerType={customerType}
              setCustomerType={setCustomerType}
              customerName={customerName}
              setCustomerName={setCustomerName}
              onSelectTable={() => setTableNumber('')}
            />
        } />

        <Route path="/index" element={
          <PosSalesScreen
              lang={lang}
              branchId={branchKey}
              setLang={setLang}
              tableNumber={tableNumber}
              onSelectTable={setTableNumber}
              tableOrders={tableOrders}
              liveMenu={posMenu}
              categories={categories}
              itemInCategory={itemInCategory}
              activeCategory={activeCategory}
              setActiveCategory={setActiveCategory}
              cart={cart}
              onOrderClick={handleOrderClick}
              onDecreaseQuantity={handleDecreaseQuantity}
              onUpdateQuantity={handleUpdateQuantity}
              onRemoveFromCart={handleRemoveFromCart}
              onUpdateNote={handleUpdateCartNote}
              onClearCart={() => setCart([])}
              onSendOrder={handleSendOrderToTable}
              onCheckout={handleOpenCheckoutFromTable}
              onDeleteTableItem={handleDeleteTableItem}
              onPrintKitchen={handlePrintKitchenAgain}
              isKitchenFailed={isKitchenFailed}
              onPrintPreBill={handlePrintPreBill}
              onCloseTable={handleCloseSettledTable}
              onCompleteTakeaway={handleCompleteTakeaway}
              discounts={posDiscounts}
              resolvePrice={resolvePrice}
              hasPriceForCustomerType={hasPriceForCustomerType}
              customerType={customerType}
              setCustomerType={setCustomerType}
              customerName={customerName}
              setCustomerName={setCustomerName}
              settings={posSettings}
              isAdmin={isAdmin}
              isCashier={isCashier}
              can={can}
              branch={branch}
              currentUser={currentUser}
              onLogout={handleLogout}
              onRefresh={refreshTableOrders}
              isRefreshing={isRefreshing}
              onOpenBill={() => navigate('/table-orders')}
              onOpenAdmin={() => navigate('/admin')}
              onOpenStockCount={() => navigate('/stock-count')}
              onOpenSummary={(mode) => { setSalesSummaryMode(mode); setShowSalesSummaryModal(true); }}
              onOpenTaxInvoice={() => setShowTaxInvoicePage(true)}
              onOpenVoidBill={() => setShowVoidBillPage(true)}
              branchName={kioskShopName}
              // หน้าขาย › เพิ่มเติม › สินค้าหมด — เห็นผลทันทีในเครื่องนี้ แล้วดึงเมนูใหม่จากเซิร์ฟเวอร์ตามมา
              onMenuSoldOut={(menuId, soldOut) => {
                setLiveMenu(prev => prev.map(m => (String(m.id) === String(menuId) ? { ...m, isSoldOut: soldOut } : m)));
                fetchStaticFromSheet();
              }}
              // หน้าขาย › เพิ่มเติม › ปิดรับออเดอร์ QR
              kioskClosed={kioskClosed}
              qrTables={kioskLayout}
              onKioskClosedChanged={(state) => { setKioskClosed(state || null); fetchStaticFromSheet(); }}
            onOpenKiosk={() => window.open(`/kiosk?table=${tableNumber}`, '_blank')}
          />
        } />

        <Route path="/outstanding" element={
          <OutstandingBills lang={lang} onBack={() => navigate('/index')} />
        } />

        <Route path="/liquor" element={
          <LiquorStorage
            currentUser={currentUser}
            lang={lang}
            onBack={() => navigate('/index')}
            menu={allMenu.length > 0 ? allMenu : liveMenu}
            categories={allCategories.length > 0 ? allCategories : categories}
          />
        } />

        <Route path="/stock-count" element={
          <StaffStockCount
            onBack={() => navigate('/index')}
            branchId={tablesBranch}
            branches={branches}
            isAdmin={isAdmin}
            userName={currentUser?.username || ''}
          />
        } />


        <Route path="/admin" element={(isAdmin || isCashier) ? <AdminLayout lang={lang} setLang={setLang} onLogout={handleLogout} isCashier={isCashier} isAdmin={isAdmin} can={can} /> : <Navigate to="/index" replace />}>
          <Route index element={<Dashboard />} />
          <Route path="menu" element={<ManageMenu branchId={tablesBranch} branches={branches} userName={currentUser?.username || ''} />} />
          <Route path="categories" element={<ManageCategories />} />
          <Route path="tables" element={<ManageTables branchId={tablesBranch} branches={branches} />} />
          <Route path="drink-deposit" element={isAdmin ? <ManageDrinkDeposit categories={allCategories.length > 0 ? allCategories : categories} /> : <Navigate to="/admin" replace />} />
          <Route path="users" element={isAdmin ? <ManageUsers rolesCfg={rolesCfg} onSaved={fetchStaticFromSheet} /> : <Navigate to="/admin" replace />} />
          <Route path="roles" element={isAdmin ? <ManageRoles rolesCfg={rolesCfg} users={users} onSaved={(cfg) => { setRolesCfg(normalizeRoles(cfg)); fetchStaticFromSheet(); }} /> : <Navigate to="/admin" replace />} />
          <Route path="activity" element={can('bo.activity') ? <ActivityLog branch={branchKey} /> : <Navigate to="/admin" replace />} />
          <Route path="branches" element={isAdmin ? <ManageBranches /> : <Navigate to="/admin" replace />} />
          <Route path="promotions" element={<ManagePromotions />} />
          <Route path="printers" element={can('bo.printers') ? <ManagePrinters branchId={tablesBranch} branches={branches} /> : <Navigate to="/admin" replace />} />
          <Route path="receipt" element={isAdmin ? <ManageReceipt receiptSettings={receiptSettings} onSaved={setReceiptSettings} branches={branches} branchId={tablesBranch} /> : <Navigate to="/admin" replace />} />
          <Route path="settings" element={isAdmin ? <ManageSettings users={users} /> : <Navigate to="/admin" replace />} />
          <Route path="banner" element={isAdmin ? <ManageBanner categories={allCategories.length > 0 ? allCategories : categories} /> : <Navigate to="/admin" replace />} />
          {/* สต็อกวัตถุดิบ (คลัง POS) เลิกใช้ — นับสต๊อกและขอเบิกแทน */}
          <Route path="stock" element={<Navigate to="/admin/stock-count" replace />} />
          {/* หลังบ้าน > พนักงาน / สต๊อก (components/admin/backoffice) */}
          <Route path="menu-stock" element={can('bo.menuStock') ? <MenuStockPage branchId={tablesBranch} branches={branches} canPickBranch={isAdmin} userName={currentUser?.username || ''} /> : <Navigate to="/admin" replace />} />
          <Route path="bom" element={isAdmin ? <ManageBOM menu={allMenu.length > 0 ? allMenu : liveMenu} categories={allCategories.length > 0 ? allCategories : categories} /> : <Navigate to="/admin" replace />} />
          <Route path="stock-count" element={<StockCount branchId={tablesBranch} branches={branches} canPickBranch={isAdmin} canEditPar={isAdmin} userName={currentUser?.username || ''} />} />
          <Route path="month-close" element={can('bo.monthClose') ? <MonthClose branchId={tablesBranch} branches={branches} canPickBranch={isAdmin} userName={currentUser?.username || ''} /> : <Navigate to="/admin" replace />} />
          <Route path="stock-waste" element={<StockWaste branchId={tablesBranch} branches={branches} canPickBranch={isAdmin} userName={currentUser?.username || ''} />} />
          <Route path="receive" element={<ReceiveGoods branchId={tablesBranch} branches={branches} canPickBranch={isAdmin} userName={currentUser?.username || ''} />} />
          {/* เสน่ห์ใช้หน้าจอชุด GolfPlanet: ไม่มีเมนูรายสาขา / เมนูสมาชิก / รายการเตรียม · BOM ใช้กับเมนูอาหาร (เครื่องดื่มนับสต็อกที่ตัวเมนู) */}
          <Route path="branch-menu" element={<Navigate to="/admin" replace />} />
          <Route path="member-menu" element={<Navigate to="/admin" replace />} />
          <Route path="prep-items" element={<Navigate to="/admin" replace />} />
          <Route path="prep-report" element={<Navigate to="/admin" replace />} />
          <Route path="employees" element={<Navigate to="/admin" replace />} />
          <Route path="employees/new" element={<Navigate to="/admin" replace />} />
          <Route path="schedule" element={<Navigate to="/admin" replace />} />
          <Route path="attendance" element={<Navigate to="/admin" replace />} />
          <Route path="reports" element={can('bo.reports') ? <Reports allMenu={allMenu} categories={allCategories.length > 0 ? allCategories : categories} isAdmin={isAdmin} branch={branch} users={users} userName={currentUser?.username || ''} /> : <Navigate to="/admin" replace />} />
        </Route>

        <Route path="*" element={<Navigate to="/index" replace />} />
      </Routes>
      </Suspense>
      </ChunkErrorBoundary>

      {selectedFood && (
        <BundleOrderWizard
          food={selectedFood}
          lang={lang}
          liveMenu={posAllMenu}
          categories={allCategories.length > 0 ? allCategories : categories}
          basePrice={Number(resolvePrice(selectedFood)?.price) || 0}
          askDining={false}
          hasPriceForCustomerType={hasPriceForCustomerType}
          noteOptions={posNoteConfig.options}
          allowCustomNote={posNoteConfig.allowCustom}
          onClose={() => setSelectedFood(null)}
          onConfirm={handleStaffWizardConfirm}
        />
      )}

      {/* ลูกค้าสแกน QR แจ้งโอน → เด้งให้พนักงานสาขานี้ยืนยันยอด (ทุกหน้าของพนักงาน ยกเว้นหน้าลูกค้า/หน้าแรก) */}
      {currentUser && !isKioskPath && !isLandingPath && (
        <Suspense fallback={null}>
          <KioskPaymentAlerts
            branchId={branchKey}
            userName={currentUser?.username || ''}
            allMenu={allMenu.length > 0 ? allMenu : liveMenu}
            onApproved={() => { refreshTableOrders(); fetchOrdersFromSheet(); }}
          />
        </Suspense>
      )}

      {/* ใบครัวที่ Print Server พิมพ์อัตโนมัติไม่ออก → แถบแดงด้านบน + ปุ่มพิมพ์ใหม่ */}
      {currentUser && !isKioskPath && !isLandingPath && (
        <Suspense fallback={null}>
          <KitchenPrintFailAlerts branchId={branchKey} />
        </Suspense>
      )}

      {showVoidBillPage && (
        <Suspense fallback={null}>
          <VoidBillPage branchId={branchKey} discounts={posDiscounts} settings={checkoutSettings} menu={allMenu} onPrintPreBill={handlePrintPreBill} onPrintVoidSlip={printVoidBill} canVoid={can('pos.voidBill')} canDiscount={can('pos.voidBill')} initialSearch={typeof showVoidBillPage === 'string' ? showVoidBillPage : ''} onClose={() => setShowVoidBillPage(false)} />
        </Suspense>
      )}

      {showTaxInvoicePage && (
        <Suspense fallback={null}>
          <TaxInvoicePage
            isAdmin={isAdmin}
            userName={currentUser?.username || ''}
            branchId={branchKey}
            onClose={() => setShowTaxInvoicePage(false)}
          />
        </Suspense>
      )}

      {showSalesSummaryModal && (
        <Suspense fallback={null}>
          <SalesSummaryModal
            lang={lang}
            initialMode={salesSummaryMode}
            allMenu={allMenu}
            categories={allCategories.length > 0 ? allCategories : categories}
            isAdmin={isAdmin}
            branch={branch}
            users={users}
            userName={currentUser?.username || ''}
            // โต๊ะที่ยังไม่ชำระเงิน — หน้าพิมพ์ใบปิดยอดเตือนว่ายอดยังไม่ครบ
            openTables={[...new Set(tableOrders.filter(o => o.Status !== 'paid' && o.TableNumber).map(o => String(o.TableNumber)))]}
            onClose={() => setShowSalesSummaryModal(false)}
          />
        </Suspense>
      )}

      {/* หน้าชำระเงินอยู่นอกกรอบกันจอขาวของหน้าหลัก ต้องมีกรอบของตัวเอง (ไฟล์เวอร์ชันเก่าหายหลังอัปเดต → รีโหลดให้เอง) */}
      {isCheckoutOpen && (
        <ChunkErrorBoundary lang={lang} overlay>
        <Suspense fallback={null}>
          <CheckoutModal
            tableOrderItems={checkoutItems}
            total={checkoutTotal}
            lang={lang}
            orderNumber={`${billPrefix}-${thaiBillDay()}-#${String((branchMaxMap[branch + '|' + thaiBillDay()] || 0) + 1).padStart(3, '0')}`}
            onClose={() => setIsCheckoutOpen(false)}
            onComplete={handleCheckoutComplete}
            settings={checkoutSettings}
            initialDiscount={checkoutDiscount}
            initialMember={checkoutCrm ? checkoutCrm.member : null}
            initialCouponRef={checkoutCrm ? checkoutCrm.couponRef : null}
            initialVouchers={checkoutCrm ? checkoutCrm.vouchers || null : null}
            initialVoucherRef={checkoutCrm ? checkoutCrm.voucherRef || null : null}
            branchId={branchKey}
            users={users}
            currentUser={currentUser}
            tableNo={tableNumber}
            menu={allMenu.length > 0 ? allMenu : liveMenu}
            // ปุ่มเงินสด: ตามตำแหน่ง (หลังบ้าน › ตำแหน่งและสิทธิ์ › รับเงินสด) · แอดมินเห็นเสมอ
            allowCash={can('pos.cash')}
          />
        </Suspense>
        </ChunkErrorBoundary>
      )}

      {/* แจ้งเตือนคำขออนุมัติ QR — เฉพาะแอดมิน/แคชเชียร์ */}
      {(isAdmin || isCashier) && (
        <PaymentApprovalListener currentUser={currentUser} lang={lang} />
      )}
    </div>
  );
}

export default App;
