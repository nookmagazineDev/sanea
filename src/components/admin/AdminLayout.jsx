import React, { useState } from 'react';
import { NavLink, Outlet, useNavigate, useLocation, Navigate } from 'react-router-dom';
import { permForPath } from '../../utils/permissions';
import {
  LayoutDashboard, UtensilsCrossed, Tag, LogOut, Store, Layers, FileSpreadsheet, Globe, Users, Settings,
  FlaskConical, BarChart2, Building2, Images, Receipt, Crown, Printer, LayoutGrid, ListChecks, Menu, X, History,
  UserPlus, CalendarDays, ScanFace, ClipboardList, CalendarCheck, Trash2, PackageCheck, Boxes, KeyRound, ChefHat, FileChartColumn, ShieldCheck, Wine } from 'lucide-react';
import './Admin.css';

// เมนูหลังบ้านจัดเป็นหมวด — ใครเห็นหน้าไหนกำหนดที่ หลังบ้าน › ตำแหน่งและสิทธิ์ (src/utils/permissions.js ผูกตาม path)
const NAV_GROUPS = [
  { th: 'ภาพรวม', en: 'Overview', items: [
    { to: '/admin', end: true, icon: LayoutDashboard, th: 'แดชบอร์ด', en: 'Dashboard' },
    { to: '/admin/reports', icon: BarChart2, th: 'รายงาน', en: 'Reports', admin: true },
    { to: '/admin/activity', icon: History, th: 'บันทึกการทำงาน', en: 'Activity log', admin: true }
  ] },
  { th: 'เมนูและการขาย', en: 'Menu & sales', items: [
    { to: '/admin/menu', icon: UtensilsCrossed, th: 'จัดการเมนู', en: 'Menu' },
    { to: '/admin/categories', icon: Layers, th: 'หมวดหมู่', en: 'Categories' },
    { to: '/admin/promotions', icon: Tag, th: 'ส่วนลด', en: 'Discounts' }
  ] },
  { th: 'หน้าร้าน', en: 'Storefront', items: [
    { to: '/admin/tables', icon: LayoutGrid, th: 'โต๊ะและราคา', en: 'Tables & prices' },
    { to: '/admin/drink-deposit', icon: Wine, th: 'ตั้งค่าฝากเครื่องดื่ม', en: 'Drink deposit', admin: true },
    { to: '/admin/banner', icon: Images, th: 'แบนเนอร์', en: 'Banner', admin: true }
  ] },
  { th: 'สต๊อก', en: 'Inventory', items: [
    { to: '/admin/menu-stock', icon: Boxes, th: 'ตั้ง / ปรับสต็อกเครื่องดื่ม', en: 'Drink stock' },
    { to: '/admin/bom', icon: FlaskConical, th: 'สูตรอาหาร (BOM)', en: 'Recipes (BOM)', admin: true },
    { to: '/admin/stock-count', icon: ClipboardList, th: 'นับสต๊อกและขอเบิก', en: 'Stock count & requisition' },
    { to: '/admin/month-close', icon: CalendarCheck, th: 'ปิดยอดสิ้นเดือน', en: 'Month-end close', admin: true },
    { to: '/admin/stock-waste', icon: Trash2, th: 'WASTE', en: 'Waste' },
    { to: '/admin/receive', icon: PackageCheck, th: 'รับสินค้า', en: 'Receive goods' }
  ] },
  { th: 'ตั้งค่า', en: 'Settings', items: [
    { to: '/admin/settings', icon: Settings, th: 'ตั้งค่าร้าน', en: 'Store settings', admin: true },
    { to: '/admin/receipt', icon: Receipt, th: 'ใบเสร็จ', en: 'Receipt', admin: true },
    { to: '/admin/printers', icon: Printer, th: 'เครื่องพิมพ์', en: 'Printers', admin: true },
    { to: '/admin/branches', icon: Building2, th: 'สาขา', en: 'Branches', admin: true },
    { to: '/admin/users', icon: KeyRound, th: 'ผู้ใช้ระบบ POS', en: 'POS accounts', admin: true },
    { to: '/admin/roles', icon: ShieldCheck, th: 'ตำแหน่งและสิทธิ์', en: 'Roles & permissions', admin: true }
  ] }
];

// can(key) = ตำแหน่งของผู้ใช้มีสิทธิ์หน้านั้นไหม · ไม่ส่งมา = ใช้กติกาเดิม (แคชเชียร์ไม่เห็นหน้าที่ติด admin)
const AdminLayout = ({ lang, setLang, isCashier = false, isAdmin = !isCashier, can, onLogout }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const th = lang === 'th';
  // จอแคบ (มือถือ/แท็บเล็ต): เมนูซ่อนเป็นลิ้นชัก กด ☰ เปิด · เลือกหน้าแล้วปิดเอง
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  const allowed = (path) => {
    if (isAdmin) return true;
    const key = permForPath(path);
    if (!can) return !NAV_GROUPS.some(g => g.items.some(i => i.to === path && i.admin));
    return key ? can(key) : false;
  };
  const groups = NAV_GROUPS
    .map(g => ({ ...g, items: g.items.filter(i => allowed(i.to)) }))
    .filter(g => g.items.length);
  const current = groups.flatMap(g => g.items).find(i => (i.end ? location.pathname === i.to : location.pathname.startsWith(i.to)));
  // เปิดหน้าที่ตำแหน่งไม่มีสิทธิ์ (พิมพ์ลิงก์เอง / หน้าแรกแดชบอร์ดไม่ได้ติ๊ก) → ไปหน้าแรกที่เข้าได้
  const pageKey = permForPath(location.pathname);
  const blocked = !isAdmin && !!pageKey && !allowed(location.pathname.replace(/\/+$/, '') || '/admin');
  const firstAllowed = groups[0] && groups[0].items[0] ? groups[0].items[0].to : null;

  return (
    <div className={`admin-container${open ? ' nav-open' : ''}`}>
      {/* แถบบนสำหรับจอแคบ */}
      <header className="admin-topbar">
        <button type="button" className="admin-burger" onClick={() => setOpen(true)} aria-label={th ? 'เปิดเมนู' : 'Open menu'}>
          <Menu size={22} />
        </button>
        <span className="admin-topbar-title">{current ? (th ? current.th : current.en) : (th ? 'หลังบ้าน' : 'Admin')}</span>
      </header>
      <div className="admin-backdrop" onClick={close} />

      <aside className="admin-sidebar">
        <div className="admin-logo">
          <div className="admin-logo-row">
            <div>
              <h2>👑 {th ? 'หลังบ้าน' : 'Admin'}</h2>
              <p>เสน่ห์</p>
            </div>
            <button type="button" className="admin-close" onClick={close} aria-label={th ? 'ปิดเมนู' : 'Close menu'}>
              <X size={20} />
            </button>
          </div>
          <div className="admin-quick">
            <button type="button" onClick={() => navigate('/index')}>
              <Store size={15} /> {th ? 'หน้าร้าน' : 'Storefront'}
            </button>
            <button
              type="button"
              className="danger"
              onClick={() => { if (onLogout && window.confirm(th ? 'ออกจากระบบ?' : 'Log out?')) onLogout(); }}
            >
              <LogOut size={15} /> {th ? 'ออกจากระบบ' : 'Logout'}
            </button>
          </div>
        </div>

        <nav className="admin-nav">
          {groups.map(g => (
            <div className="admin-nav-group" key={g.en}>
              <div className="admin-nav-heading">{th ? g.th : g.en}</div>
              {g.items.map(item => (
                <NavLink key={item.to} to={item.to} end={item.end} onClick={close} className={({ isActive }) => (isActive ? 'admin-link active' : 'admin-link')}>
                  {React.createElement(item.icon, { size: 18 })} <span>{th ? item.th : item.en}</span>
                </NavLink>
              ))}
            </div>
          ))}
          {isAdmin && (
            <div className="admin-nav-group">
              <div className="admin-nav-heading">{th ? 'อื่น ๆ' : 'Other'}</div>
              <a href="https://docs.google.com/spreadsheets/" target="_blank" rel="noopener noreferrer" className="admin-link">
                <FileSpreadsheet size={18} /> <span>{th ? 'กูเกิลชีต (ข้อมูล)' : 'Google Sheets'}</span>
              </a>
            </div>
          )}
        </nav>

        <div className="admin-lang">
          <button type="button" onClick={() => setLang(th ? 'en' : 'th')}>
            <Globe size={16} /> {th ? 'English' : 'ภาษาไทย'}
          </button>
        </div>
      </aside>

      <main className="admin-main">
        {blocked
          ? (location.pathname.replace(/\/+$/, '') === '/admin' && firstAllowed && firstAllowed !== '/admin'
              ? <Navigate to={firstAllowed} replace />
              : <div style={{ padding: '2rem', color: 'var(--text-muted)', fontWeight: 700 }}>🔒 {th ? 'ตำแหน่งของคุณไม่มีสิทธิ์เข้าหน้านี้ — แอดมินแก้ได้ที่ หลังบ้าน › ตำแหน่งและสิทธิ์' : 'Your role has no access to this page.'}</div>)
          : <Outlet context={{ lang, isCashier, canSeeCost: isAdmin || (can ? can('bo.reports') : !isCashier) }} />}
      </main>
    </div>
  );
};

export default AdminLayout;
