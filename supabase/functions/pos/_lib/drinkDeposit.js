// ── ฝากเครื่องดื่ม ──
// ลูกค้าฝากเหล้าที่ดื่มไม่หมด → พนักงานบันทึก (ชื่อ ชนิดเหล้า ปริมาณ วันที่ฝาก) → พิมพ์ป้ายแปะขวด
// วันหมดอายุ = วันที่ฝาก + อายุการฝากที่ตั้งในหลังบ้าน (เก็บลงแถวตอนรับฝาก เปลี่ยนอายุภายหลังไม่กระทบของเดิม)
// เลขที่ฝาก D-0001, D-0002, … เดินต่อกันในแต่ละสาขา (ไม่เริ่มใหม่ทุกวันเหมือนบิล — ขวดอยู่ข้ามเดือน)
//
//   getDrinkDeposits      รายการที่ฝากอยู่ (หรือประวัติ / ค้นหา) + ค่าตั้ง + สรุปใกล้หมด/หมดอายุ
//   getDepositSettings    ค่าตั้ง (หน้าหลังบ้าน)
//   createDrinkDeposit    รับฝาก
//   takeDrinkDeposit      ลูกค้าเบิกคืน — ขวดที่เลยวันหมดอายุต้องมีสิทธิ์ "เบิกขวดที่หมดอายุแล้ว"
//   removeDrinkDeposit    ลบออก (ร้านเคลียร์ขวดหมดอายุ / บันทึกผิด) ต้องใส่เหตุผล
//   reprintDrinkDeposit   นับจำนวนครั้งที่พิมพ์ป้าย (หน้าเว็บเป็นคนพิมพ์)
//   saveDepositSettings   บันทึกค่าตั้ง (แอดมินสำนักงานใหญ่)
import { query, withTransaction, lockKey } from './db.js';
import { branchForWrite } from './branch.js';
import { thaiTimeISO } from './time.js';
import { logActivity, staffOf } from './activity.js';
import { userHasPerm } from './roles.js';
import { DEPOSIT_SETTINGS_KEY, normalizeDepositSettings, isYmd, addDaysYmd, daysBetween, depositState } from './shared/drinkDepositRules.js';

const today = () => thaiTimeISO().slice(0, 10);
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanPhone = (v) => text(v, 20).replace(/[^0-9+\- ]/g, '');
const low = (r) => Object.fromEntries(Object.entries(r || {}).map(([k, v]) => [k.toLowerCase(), v]));
const iso = (d) => (d instanceof Date ? d.toISOString() : d ? String(d) : null);

// ── ค่าตั้ง ──
let settingsCache = { value: null, at: 0 };
export async function readDepositSettings() {
  if (settingsCache.value && Date.now() - settingsCache.at < 10 * 1000) return settingsCache.value;
  let raw = null;
  try {
    const res = await query(`SELECT [value] FROM dbo.Settings WHERE [key] = @k`, { k: DEPOSIT_SETTINGS_KEY });
    if (res.recordset.length) raw = JSON.parse(res.recordset[0].value || 'null');
  } catch { raw = null; }
  const value = normalizeDepositSettings(raw);
  settingsCache = { value, at: Date.now() };
  return value;
}

export async function getDepositSettings() {
  return { success: true, settings: await readDepositSettings(), today: today() };
}

export async function saveDepositSettings(data) {
  const settings = normalizeDepositSettings(data && data.settings);
  const value = JSON.stringify(settings);
  const res = await query(`UPDATE dbo.Settings SET [value] = @v WHERE [key] = @k`, { v: value, k: DEPOSIT_SETTINGS_KEY });
  if (!res.rowsAffected[0]) await query(`INSERT INTO dbo.Settings ([key], [value]) VALUES (@k, @v)`, { v: value, k: DEPOSIT_SETTINGS_KEY });
  settingsCache = { value: null, at: 0 };
  return { success: true, settings };
}

// ── แถว → ข้อมูลที่หน้าเว็บใช้ ──
const COLS = `rowid, branchid, seq, depositno, custname, phone, menuid, liquorname, amount, bottles,
  to_char(depositdate, 'YYYY-MM-DD') AS depositdate, to_char(expirydate, 'YYYY-MM-DD') AS expirydate, days, status, note,
  staffname, createdat, takenat, takenby, removedat, removedby, removereason, printcount`;

const mapDeposit = (row, todayYmd, warnDays) => {
  const r = low(row);
  const dep = {
    id: Number(r.rowid),
    branchId: r.branchid || '',
    no: r.depositno,
    name: r.custname || '',
    phone: r.phone || '',
    menuId: r.menuid || '',
    liquor: r.liquorname || '',
    amount: r.amount || '',
    bottles: Number(r.bottles) || 1,
    depositDate: String(r.depositdate || ''),
    expiryDate: String(r.expirydate || ''),
    days: Number(r.days) || 0,
    status: r.status || 'active',
    note: r.note || '',
    staff: r.staffname || '',
    createdAt: iso(r.createdat),
    takenAt: iso(r.takenat),
    takenBy: r.takenby || '',
    removedAt: iso(r.removedat),
    removedBy: r.removedby || '',
    removeReason: r.removereason || '',
    printCount: Number(r.printcount) || 0
  };
  const st = depositState(dep, todayYmd, warnDays);
  return { ...dep, state: st.state, daysLeft: st.left };
};

const oneRow = async (id) => (await query(`SELECT ${COLS} FROM dbo.drinkdeposits WHERE rowid = @id`, { id })).recordset[0];

// ── รายการ ──
// view: active (ค่าเริ่มต้น) · history (เบิกแล้ว/ลบแล้ว ล่าสุด 200) · q = ค้นชื่อ/เบอร์/เลขที่ทุกสถานะ
export async function getDrinkDeposits(params = {}) {
  const branchId = await branchForWrite(params);
  const settings = await readDepositSettings();
  const day = today();
  const q = text(params.q, 60);
  let rows;
  if (q) {
    rows = (await query(
      `SELECT ${COLS} FROM dbo.drinkdeposits WHERE branchid = @b
         AND (custname ILIKE @q OR COALESCE(phone, '') ILIKE @q OR depositno ILIKE @q OR liquorname ILIKE @q)
       ORDER BY (CASE WHEN status = 'active' THEN 0 ELSE 1 END), rowid DESC LIMIT 100`,
      { b: branchId || '', q: `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%` })).recordset;
  } else if (params.view === 'history') {
    rows = (await query(
      `SELECT ${COLS} FROM dbo.drinkdeposits WHERE branchid = @b AND status <> 'active'
       ORDER BY COALESCE(takenat, removedat, createdat) DESC LIMIT 200`, { b: branchId || '' })).recordset;
  } else {
    rows = (await query(
      `SELECT ${COLS} FROM dbo.drinkdeposits WHERE branchid = @b AND status = 'active' ORDER BY expirydate ASC, rowid ASC LIMIT 1000`,
      { b: branchId || '' })).recordset;
  }
  const deposits = rows.map(r => mapDeposit(r, day, settings.warnDays));
  // สรุปของที่ฝากอยู่ทั้งหมด (ปุ่มในหน้าขายขึ้นจำนวนใกล้หมด/หมดอายุ)
  const sum = (await query(
    `SELECT COUNT(*) AS n,
            COUNT(CASE WHEN expirydate < CAST(@d AS DATE) THEN 1 END) AS expired,
            COUNT(CASE WHEN expirydate >= CAST(@d AS DATE) AND expirydate <= CAST(@w AS DATE) THEN 1 END) AS near
       FROM dbo.drinkdeposits WHERE branchid = @b AND status = 'active'`,
    { b: branchId || '', d: day, w: addDaysYmd(day, settings.warnDays) })).recordset[0] || {};
  const s = low(sum);
  return {
    success: true,
    today: day,
    branchId: branchId || '',
    settings,
    deposits,
    counts: { active: Number(s.n) || 0, near: Number(s.near) || 0, expired: Number(s.expired) || 0 }
  };
}

// ── รับฝาก ──
export async function createDrinkDeposit(data, user) {
  const branchId = (await branchForWrite(data)) || '';
  const settings = await readDepositSettings();
  const day = today();
  const name = text(data.name, 80);
  const phone = cleanPhone(data.phone);
  const liquor = text(data.liquor, 200);
  const amount = text(data.amount, 40);
  const bottles = Math.min(50, Math.max(1, parseInt(data.bottles, 10) || 1));
  const depositDate = data.depositDate ? String(data.depositDate) : day;
  if (!name) return { success: false, error: 'กรุณาใส่ชื่อลูกค้า' };
  if (settings.requirePhone && phone.replace(/\D/g, '').length < 9) return { success: false, error: 'กรุณาใส่เบอร์โทรลูกค้า' };
  if (!liquor) return { success: false, error: 'กรุณาเลือกชนิดเหล้า' };
  if (!amount) return { success: false, error: 'กรุณาเลือกปริมาณ' };
  if (!isYmd(depositDate)) return { success: false, error: 'วันที่ฝากไม่ถูกต้อง' };
  if (depositDate > day) return { success: false, error: 'วันที่ฝากเป็นวันในอนาคตไม่ได้' };
  if (daysBetween(depositDate, day) > 365) return { success: false, error: 'วันที่ฝากย้อนหลังได้ไม่เกิน 1 ปี' };
  const expiryDate = addDaysYmd(depositDate, settings.days);
  const staff = await staffOf(user, data.staff);
  const row = await withTransaction(async (run) => {
    // ออกเลขทีละคำขอต่อสาขา — สองเครื่องกดพร้อมกันไม่ได้เลขซ้ำ
    await lockKey(run, `deposit:${branchId}`);
    const next = Number(low((await run(`SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM dbo.drinkdeposits WHERE branchid = @b`, { b: branchId })).recordset[0]).n) || 1;
    const no = `D-${String(next).padStart(4, '0')}`;
    const ins = await run(
      `INSERT INTO dbo.drinkdeposits (branchid, seq, depositno, custname, phone, menuid, liquorname, amount, bottles,
         depositdate, expirydate, days, note, staffname, printcount)
       VALUES (@b, @n, @no, @nm, @ph, @mid, @lq, @am, @bt, CAST(@dd AS DATE), CAST(@ed AS DATE), @days, @note, @st, @pc)
       RETURNING rowid`,
      { b: branchId, n: next, no, nm: name, ph: phone || null, mid: text(data.menuId, 60) || null, lq: liquor, am: amount, bt: bottles,
        dd: depositDate, ed: expiryDate, days: settings.days, note: text(data.note, 300) || null,
        st: text(staff && staff.name, 120) || null, pc: data.print ? 1 : 0 });
    return low(ins.recordset[0]);
  }, { isolation: 'READ_COMMITTED' });
  const dep = mapDeposit(await oneRow(Number(row.rowid)), day, settings.warnDays);
  await logActivity({ kind: 'deposit_in', branchId, staff,
    detail: `${dep.no} · ${dep.name} · ${dep.liquor} ${dep.amount} × ${dep.bottles} · หมดอายุ ${dep.expiryDate}` });
  return { success: true, deposit: dep, settings };
}

const loadForChange = async (data) => {
  const id = parseInt(data.id, 10);
  if (!Number.isFinite(id)) return { error: 'ไม่พบรายการฝากนี้' };
  const row = await oneRow(id);
  if (!row) return { error: 'ไม่พบรายการฝากนี้' };
  const r = low(row);
  const branchId = (await branchForWrite(data)) || '';
  if ((r.branchid || '') !== branchId) return { error: 'รายการนี้เป็นของสาขาอื่น' };
  return { id, row };
};

// ── ลูกค้าเบิกคืน ──
export async function takeDrinkDeposit(data, user) {
  const got = await loadForChange(data);
  if (got.error) return { success: false, error: got.error };
  const settings = await readDepositSettings();
  const day = today();
  const cur = mapDeposit(got.row, day, settings.warnDays);
  if (cur.status !== 'active') return { success: false, error: `${cur.no} ${cur.status === 'taken' ? 'เบิกไปแล้ว' : 'ถูกลบไปแล้ว'}` };
  if (cur.state === 'expired' && !(await userHasPerm(user, 'pos.depositExpired'))) {
    return { success: false, auth: 'forbidden', error: `${cur.no} หมดอายุแล้ว ${-cur.daysLeft} วัน — ให้ผู้จัดการเป็นคนเบิก` };
  }
  const staff = await staffOf(user, data.staff);
  const upd = await query(
    `UPDATE dbo.drinkdeposits SET status = 'taken', takenat = SYSUTCDATETIME(), takenby = @by WHERE rowid = @id AND status = 'active'`,
    { id: got.id, by: text(staff && staff.name, 120) || null });
  if (!upd.rowsAffected[0]) return { success: false, error: `${cur.no} มีคนเบิกไปก่อนแล้ว` };
  const dep = mapDeposit(await oneRow(got.id), day, settings.warnDays);
  await logActivity({ kind: 'deposit_out', branchId: dep.branchId, staff,
    detail: `${dep.no} · ${dep.name} · ${dep.liquor} ${dep.amount} × ${dep.bottles}${cur.state === 'expired' ? ` · หมดอายุแล้ว ${-cur.daysLeft} วัน` : ''}` });
  return { success: true, deposit: dep };
}

// ── ลบออก (เคลียร์ขวดหมดอายุ / บันทึกผิด) ──
export async function removeDrinkDeposit(data, user) {
  const reason = text(data.reason, 300);
  if (!reason) return { success: false, error: 'กรุณาใส่เหตุผลที่ลบ' };
  const got = await loadForChange(data);
  if (got.error) return { success: false, error: got.error };
  const settings = await readDepositSettings();
  const day = today();
  const cur = mapDeposit(got.row, day, settings.warnDays);
  if (cur.status !== 'active') return { success: false, error: `${cur.no} ${cur.status === 'taken' ? 'เบิกไปแล้ว' : 'ถูกลบไปแล้ว'}` };
  const staff = await staffOf(user, data.staff);
  const upd = await query(
    `UPDATE dbo.drinkdeposits SET status = 'removed', removedat = SYSUTCDATETIME(), removedby = @by, removereason = @why WHERE rowid = @id AND status = 'active'`,
    { id: got.id, by: text(staff && staff.name, 120) || null, why: reason });
  if (!upd.rowsAffected[0]) return { success: false, error: `${cur.no} มีคนเปลี่ยนสถานะไปก่อนแล้ว` };
  const dep = mapDeposit(await oneRow(got.id), day, settings.warnDays);
  await logActivity({ kind: 'deposit_remove', branchId: dep.branchId, staff, reason,
    detail: `${dep.no} · ${dep.name} · ${dep.liquor} ${dep.amount} × ${dep.bottles}` });
  return { success: true, deposit: dep };
}

// ── พิมพ์ป้ายซ้ำ (หน้าเว็บพิมพ์เอง ที่นี่แค่นับ + ส่งข้อมูลล่าสุดกลับไป) ──
export async function reprintDrinkDeposit(data) {
  const got = await loadForChange(data);
  if (got.error) return { success: false, error: got.error };
  await query(`UPDATE dbo.drinkdeposits SET printcount = printcount + 1 WHERE rowid = @id`, { id: got.id });
  const settings = await readDepositSettings();
  return { success: true, deposit: mapDeposit(await oneRow(got.id), today(), settings.warnDays), settings };
}
