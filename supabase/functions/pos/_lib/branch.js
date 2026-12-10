// ── สาขาของรายการขาย ──
// หน้าบ้านส่ง branchId (POST) หรือ ?branch= (GET) มากับคำขอ
// ไม่ส่งมา (เครื่องที่ยังเปิดหน้าเว็บรุ่นเก่า / ลิงก์ QR โต๊ะแบบเดิม) → ใช้สาขาหลัก
// = สาขาแรกที่เปิดใช้งานในหน้าตั้งค่าสาขา
import { query } from './db.js';

const TTL_MS = 60 * 1000;
let cached = { id: null, at: 0 };

export async function defaultBranchId() {
  if (cached.id !== null && Date.now() - cached.at < TTL_MS) return cached.id;
  let id = '';
  try {
    const res = await query(`SELECT TOP (1) id FROM dbo.Branches WHERE ISNULL(isActive, 1) = 1 ORDER BY Seq ASC`);
    id = res.recordset.length ? String(res.recordset[0].id) : '';
  } catch {
    id = ''; // ยังไม่มีตารางสาขา — เก็บเป็นค่าว่างไปก่อน
  }
  cached = { id, at: Date.now() };
  return id;
}

// รหัสสาขาทั้งหมดที่มีในหน้าตั้งค่าสาขา (cache เดียวกับสาขาหลัก)
let knownCache = { ids: null, at: 0 };
export async function isKnownBranch(id) {
  const key = String(id || '').trim().toLowerCase();
  if (!key) return false;
  if (!knownCache.ids || Date.now() - knownCache.at >= TTL_MS) {
    try {
      const res = await query(`SELECT id FROM dbo.Branches`);
      knownCache = { ids: new Set(res.recordset.map(r => String(r.id).trim().toLowerCase())), at: Date.now() };
    } catch {
      knownCache = { ids: new Set(), at: Date.now() };
    }
  }
  return knownCache.ids.has(key);
}

// เรียกหลังแก้รายการสาขา ให้สาขาหลักตัวใหม่มีผลทันที
export const clearBranchCache = () => { cached = { id: null, at: 0 }; knownCache = { ids: null, at: 0 }; };

// สาขาที่คำขอระบุมาเอง ('' = ไม่ได้ระบุ)
export const requestedBranch = (data) => String((data && (data.branchId ?? data.branch)) || '').trim();

// สาขาที่จะเขียนลงแถวใหม่ — ไม่ระบุมาก็ลงสาขาหลัก แถวจะได้ไม่หลุดจากทุกสาขา
export async function branchForWrite(data) {
  return requestedBranch(data) || (await defaultBranchId()) || null;
}

// เงื่อนไขกรองสาขาต่อท้าย WHERE — ไม่ระบุสาขา = ไม่กรอง (พฤติกรรมเดิม)
export const branchFilter = (branchId, column = 'BranchId') => (branchId ? ` AND ${column} = @branchId` : '');

// ── รหัสสาขาเดิมที่ยังอยู่ในลิงก์/QR เก่า (เช่น QR โต๊ะที่พิมพ์ไว้ตอนยังเป็น ?b=admin) → สาขาจริง ──
// เก็บใน Settings 'branch_aliases' = { "admin": "UHC" } (คีย์ตัวพิมพ์เล็ก) · ตั้งที่หลังบ้าน > สาขา
let aliasCache = { map: null, at: 0 };
export async function getBranchAliases() {
  if (aliasCache.map && Date.now() - aliasCache.at < TTL_MS) return aliasCache.map;
  let map = {};
  try {
    const res = await query(`SELECT [value] FROM dbo.Settings WHERE [key] = 'branch_aliases'`);
    const raw = res.recordset.length ? JSON.parse(res.recordset[0].value || '{}') : {};
    for (const [k, v] of Object.entries(raw || {})) if (String(k).trim() && String(v || '').trim()) map[String(k).trim().toLowerCase()] = String(v).trim();
  } catch { map = {}; }
  aliasCache = { map, at: Date.now() };
  return map;
}
export const clearAliasCache = () => { aliasCache = { map: null, at: 0 }; };

// แปลงรหัสสาขาตามที่ตั้งไว้ (ไม่มีในรายการ = คืนค่าเดิม)
export async function resolveBranchAlias(id) {
  const v = String(id ?? '').trim();
  if (!v) return v;
  const map = await getBranchAliases();
  return map[v.toLowerCase()] || v;
}

export async function saveBranchAliases(data) {
  const raw = data && typeof data.aliases === 'object' && data.aliases ? data.aliases : {};
  const known = new Map((await query(`SELECT id FROM dbo.Branches`)).recordset.map(r => [String(r.id).trim().toLowerCase(), String(r.id).trim()]));
  const map = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k).trim().toLowerCase().slice(0, 60);
    const target = known.get(String(v || '').trim().toLowerCase());
    if (!key) continue;
    if (!target) return { success: false, error: `ไม่พบสาขา "${v}" ในรายการสาขา` };
    if (known.has(key)) return { success: false, error: `"${k}" เป็นรหัสสาขาจริงอยู่แล้ว ตั้งเป็นรหัสเดิมไม่ได้` };
    map[key] = target;
  }
  const value = JSON.stringify(map);
  const r = await query(`UPDATE dbo.Settings SET [value] = @value WHERE [key] = 'branch_aliases'`, { value });
  if (!r.rowsAffected[0]) await query(`INSERT INTO dbo.Settings ([key], [value]) VALUES ('branch_aliases', @value)`, { value });
  clearAliasCache();
  return { success: true, aliases: map };
}
