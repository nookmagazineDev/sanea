// ฟังก์ชันที่หน้าหลังบ้าน "พนักงาน" และ "สต๊อก" ใช้ร่วมกัน: เรียก API, เลือกสาขา, วันที่, ตัวเลข
import React, { useState } from 'react';
import { API_URL } from '../../../utils/api';

export const fmt = (n, d = 2) => (n === null || n === undefined || n === '' || !Number.isFinite(Number(n)))
  ? '-' : Number(n).toLocaleString('th-TH', { maximumFractionDigits: d });
export const baht = (n) => '฿' + Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// วันที่ตามเวลาไทย (YYYY-MM-DD) — เครื่องลูกข่ายตั้งเขตเวลาผิดก็ยังได้วันของร้าน
export const thaiToday = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
export const addDays = (ymd, n) => { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
export const thDate = (ymd, withYear = true) => {
  if (!ymd) return '-';
  const [y, m, d] = ymd.split('-').map(Number);
  return `${d} ${TH_MONTHS[m - 1]}${withYear ? ' ' + (y + 543) : ''}`;
};
export const thMonth = (ym) => { const [y, m] = ym.split('-').map(Number); return `${TH_MONTHS[m - 1]} ${y + 543}`; };

export async function apiGet(action, params = {}) {
  const qs = new URLSearchParams({ action, ...Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null)) });
  const res = await fetch(`${API_URL}?${qs}`);
  const json = await res.json().catch(() => null);
  if (!json || json.success === false) throw new Error((json && json.error) || 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้');
  return json;
}
export async function apiPost(action, body = {}) {
  const res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ action, ...body }) });
  const json = await res.json().catch(() => null);
  if (!json || json.success === false) throw new Error((json && json.error) || 'บันทึกไม่สำเร็จ');
  return json;
}

// สาขาที่กำลังดู — แอดมินสำนักงานใหญ่เลือกสาขาอื่นได้ (เซิร์ฟเวอร์บังคับสาขาตัวเองให้พนักงานสาขาอยู่แล้ว)
export function useBranch(homeBranch, branches, canPick) {
  const active = (branches || []).filter(b => b.isActive !== false);
  const [picked, setBranch] = useState('');
  const branch = picked || homeBranch || (active[0] && active[0].id) || '';
  const name = (active.find(b => String(b.id) === String(branch)) || {}).name || branch;
  const picker = canPick && active.length > 1 ? (
    <select className="bo-select" value={branch} onChange={e => setBranch(e.target.value)} aria-label="สาขา">
      {active.map(b => <option key={b.id} value={b.id}>🏠 {b.name || b.id}</option>)}
    </select>
  ) : null;
  return { branch, branchName: name, picker };
}

export const STATUS = {
  OUT: { label: 'หมด', cls: 'out' },
  LOW: { label: 'ใกล้หมด', cls: 'low' },
  OK: { label: 'ปกติ', cls: 'ok' }
};


// หน่วยของรายการเตรียม (หลังบ้าน > รายการเตรียม และหน้าบันทึกการเตรียม)
export const PREP_UNITS = ['หม้อ', 'กระปุก', 'ขวด', 'แกลลอน', 'ลิตร', 'มล.', 'กก.', 'กรัม', 'ตัว', 'ชิ้น', 'ฟอง', 'จาน', 'ถ้วย', 'ถุง', 'แพ็ค', 'ถาด', 'กล่อง', 'ที่'];
