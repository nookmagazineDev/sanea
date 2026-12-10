// ── เมนูคิดค่าบริการตามเวลา: จับเวลา / พัก / หยุดแล้วลงบิล ──
// เวลาทั้งหมดเก็บเป็น epoch ms ของเซิร์ฟเวอร์ (ไม่ขึ้นกับนาฬิกาเครื่องหน้าร้าน) · สูตรคิดเงินอยู่ใน src/utils/timePricing.js
// หยุดเวลา = ลงรายการในโต๊ะ (TableOrders) ราคาตามเวลาที่ใช้ → พิมพ์ใบแจ้งยอด/ชำระเงิน/รายงานใช้ระบบเดิมทั้งหมด
import { randomBytes } from 'node:crypto';
import { query, withTransaction, insertRows, lockKey } from './db.js';
import { thaiTimeISO } from './time.js';
import { branchForWrite, requestedBranch } from './branch.js';
import { logActivity, staffOf } from './activity.js';
import { normalizeTimePricing, chargeFor, chargeBreakdown, elapsedMs, timedOptionText, fmtMinutes } from './shared/timePricing.js';

const TABLE_COLS = ['TableNumber','SessionId','ItemName','ItemNameEn','ItemPrice','Quantity','Options','Timestamp','Status','RecordedBy','BranchId'];
const SESSION_COLS = 'id, BranchId, TableNumber, menuId, menuName, menuNameEn, pricingJson, [status], startedMs, pausedAtMs, pausedTotalMs, endedMs, deductMin, billedMin, amount, startedBy, stoppedBy, logJson';
const OPEN = `[status] IN ('running', 'paused')`;

const str = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const fail = (error) => ({ success: false, error });
const parse = (t) => { try { return t ? JSON.parse(t) : null; } catch { return null; } };

function mapSession(r) {
  if (!r) return null;
  const s = {
    id: r.id, branchId: r.BranchId || '', tableNumber: r.TableNumber || '', menuId: r.menuId || '',
    menuName: r.menuName || '', menuNameEn: r.menuNameEn || '', pricing: normalizeTimePricing(parse(r.pricingJson)),
    status: r.status, startedMs: num(r.startedMs), pausedAtMs: r.pausedAtMs == null ? null : num(r.pausedAtMs),
    pausedTotalMs: num(r.pausedTotalMs), endedMs: r.endedMs == null ? null : num(r.endedMs),
    deductMin: num(r.deductMin), billedMin: r.billedMin == null ? null : num(r.billedMin), amount: r.amount == null ? null : num(r.amount),
    startedBy: r.startedBy || '', stoppedBy: r.stoppedBy || ''
  };
  // ราคาตอนนี้ (รอบที่หยุดแล้ว = ราคาที่ลงบิล)
  const usedMin = Math.max(0, elapsedMs(s) / 60000 - s.deductMin);
  const c = chargeFor(usedMin, s.pricing);
  s.usedMin = usedMin;
  s.now = s.status === 'stopped' ? { billedMin: s.billedMin, amount: s.amount } : { billedMin: c.billedMin, amount: c.amount, nextAt: c.nextAt, nextAmount: c.nextAmount };
  return s;
}

// ตารางยังไม่มี (ยังไม่ได้รัน sql:init) → หน้าขายทำงานต่อได้ แค่ใช้เมนูตามเวลาไม่ได้ · เจอแล้วจำไว้
let ready = false;
const tableExists = async () => {
  if (ready) return true;
  try { ready = !!(await query(`SELECT OBJECT_ID('dbo.TimedSessions', 'U') AS id`)).recordset[0].id; } catch { ready = false; }
  return ready;
};
const NOT_READY = 'ยังไม่ได้อัปเดตฐานข้อมูล — รัน update-all.bat ที่เครื่อง API ก่อน';

async function loadSession(id, runner = query) {
  const r = await runner(`SELECT ${SESSION_COLS} FROM dbo.TimedSessions WHERE id = @id`, { id: str(id, 40) });
  return mapSession(r.recordset[0]);
}

// ประวัติการแก้ไขของรอบ (แก้เวลาเริ่ม / พัก / ลดเวลา) — เก็บไว้ในแถวเดียวกัน
const appendLog = (logJson, entry) => {
  const list = Array.isArray(parse(logJson)) ? parse(logJson) : [];
  list.push({ at: Date.now(), ...entry });
  return JSON.stringify(list.slice(-50));
};

// GET getTimedSessions?branch= — รอบที่กำลังจับเวลา/พักอยู่ของสาขา (หน้าขาย)
export async function getTimedSessions(params = {}) {
  if (!(await tableExists())) return { success: true, now: Date.now(), sessions: [], notReady: true };
  const b = requestedBranch(params);
  const res = await query(`SELECT ${SESSION_COLS} FROM dbo.TimedSessions WHERE ${OPEN}${b ? ' AND BranchId = @b' : ''} ORDER BY startedMs`, { b });
  return { success: true, now: Date.now(), sessions: res.recordset.map(mapSession) };
}

// POST startTimedSession { branchId, tableNumber, menuId, staff }
export async function startTimedSession(data, user) {
  if (!(await tableExists())) return fail(NOT_READY);
  const table = str(data.tableNumber, 50);
  if (!table) return fail('เลือกโต๊ะก่อนเริ่มจับเวลา');
  const b = await branchForWrite(data);
  const m = (await query(`SELECT CAST(id AS NVARCHAR(60)) AS id, name, nameEn, timePricing, isActive FROM dbo.Menu WHERE CAST(id AS NVARCHAR(60)) = @id`,
    { id: str(data.menuId, 60) })).recordset[0];
  if (!m) return fail('ไม่พบเมนูนี้ — รีเฟรชหน้าขาย');
  const pricing = normalizeTimePricing(parse(m.timePricing));
  if (!pricing) return fail(`"${m.name}" ยังไม่ได้ตั้งราคาตามเวลา (หลังบ้าน › จัดการเมนู)`);
  const staff = await staffOf(user, data.staff);
  const id = randomBytes(12).toString('hex');
  const startedMs = Date.now();
  await insertRows('TimedSessions',
    ['id', 'BranchId', 'TableNumber', 'menuId', 'menuName', 'menuNameEn', 'pricingJson', 'status', 'startedMs', 'pausedTotalMs', 'startedBy'],
    [[id, b, table, m.id, m.name || '', m.nameEn || '', JSON.stringify(pricing), 'running', startedMs, 0, str(staff.name, 120) || null]]);
  await logActivity({ kind: 'timer_start', branchId: b, tableNo: table, sessionId: 'TM-' + id, staff, detail: `เริ่มจับเวลา ${m.name}` });
  return { success: true, session: await loadSession(id), now: Date.now() };
}

// ทำกับรอบเดียวแบบล็อก (กันสองเครื่องกดพร้อมกัน)
async function withSession(id, fn) {
  if (!(await tableExists())) return fail(NOT_READY);
  return withTransaction(async (run) => {
    await lockKey(run, `timed:${str(id, 40)}`);
    const s = await loadSession(id, run);
    if (!s) return fail('ไม่พบรอบจับเวลานี้ — รีเฟรชหน้าขาย');
    const raw = (await run(`SELECT logJson FROM dbo.TimedSessions WHERE id = @id`, { id: s.id })).recordset[0];
    return fn(s, run, raw ? raw.logJson : null);
  }, { isolation: 'READ_COMMITTED' });
}

// POST pauseTimedSession { id } · resumeTimedSession { id }
export const pauseTimedSession = (data, user) => withSession(data.id, async (s, run, logJson) => {
  if (s.status === 'paused') return { success: true, session: s, now: Date.now() };
  if (s.status !== 'running') return fail('รอบนี้หยุดเวลาไปแล้ว');
  const now = Date.now();
  const staff = await staffOf(user, data.staff);
  await run(`UPDATE dbo.TimedSessions SET [status] = 'paused', pausedAtMs = @now, logJson = @log WHERE id = @id`,
    { id: s.id, now, log: appendLog(logJson, { kind: 'pause', staff: staff.name }) });
  return { success: true, session: await loadSession(s.id, run), now };
});

export const resumeTimedSession = (data, user) => withSession(data.id, async (s, run, logJson) => {
  if (s.status === 'running') return { success: true, session: s, now: Date.now() };
  if (s.status !== 'paused') return fail('รอบนี้หยุดเวลาไปแล้ว');
  const now = Date.now();
  const add = Math.max(0, now - (s.pausedAtMs || now));
  const staff = await staffOf(user, data.staff);
  await run(`UPDATE dbo.TimedSessions SET [status] = 'running', pausedAtMs = NULL, pausedTotalMs = pausedTotalMs + @add, logJson = @log WHERE id = @id`,
    { id: s.id, add, log: appendLog(logJson, { kind: 'resume', pausedMin: Math.round(add / 60000), staff: staff.name }) });
  return { success: true, session: await loadSession(s.id, run), now };
});

// POST adjustTimedStart { id, startedMs } — ลืมกดเริ่ม / กดช้า → แก้เวลาเริ่ม (ไม่เกินเวลาปัจจุบัน ย้อนได้ไม่เกิน 12 ชม.)
export const adjustTimedStart = (data, user) => withSession(data.id, async (s, run, logJson) => {
  if (s.status === 'stopped' || s.status === 'cancelled') return fail('รอบนี้หยุดเวลาไปแล้ว');
  const now = Date.now();
  const to = Math.round(num(data.startedMs));
  if (!to || to > now || now - to > 12 * 3600e3) return fail('เวลาเริ่มไม่ถูกต้อง (ต้องไม่เกินตอนนี้ และย้อนได้ไม่เกิน 12 ชั่วโมง)');
  const staff = await staffOf(user, data.staff);
  await run(`UPDATE dbo.TimedSessions SET startedMs = @to, logJson = @log WHERE id = @id`,
    { id: s.id, to, log: appendLog(logJson, { kind: 'start', from: s.startedMs, to, staff: staff.name }) });
  await logActivity({ kind: 'timer_edit', branchId: s.branchId, tableNo: s.tableNumber, sessionId: 'TM-' + s.id, staff,
    detail: `${s.menuName}: แก้เวลาเริ่ม ${new Date(s.startedMs).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' })} → ${new Date(to).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' })}` });
  return { success: true, session: await loadSession(s.id, run), now };
});

// หยุดเวลาแล้วลงรายการในโต๊ะ — ใช้ทั้งปุ่ม "หยุดเวลา" และตอนกดชำระเงิน (หยุดทุกรอบของโต๊ะ)
async function stopOne(s, run, logJson, { deductMin = 0, staff }) {
  const now = s.status === 'paused' && s.pausedAtMs ? s.pausedAtMs : Date.now();
  const pausedTotalMs = s.pausedTotalMs;
  const rawMin = Math.max(0, (now - s.startedMs - pausedTotalMs) / 60000);
  const deduct = Math.min(Math.max(0, Math.floor(num(deductMin))), Math.floor(rawMin));
  const c = chargeFor(rawMin - deduct, s.pricing);
  const option = timedOptionText({ startedMs: s.startedMs, endedMs: now, usedMin: rawMin, billedMin: c.billedMin, deductMin: deduct, pausedTotalMs });
  await run(`UPDATE dbo.TimedSessions SET [status] = 'stopped', endedMs = @end, pausedAtMs = NULL, deductMin = @d, billedMin = @bm, amount = @a, stoppedBy = @by, logJson = @log
              WHERE id = @id AND ${OPEN}`,
    { id: s.id, end: now, d: deduct, bm: c.billedMin, a: c.amount, by: str(staff && staff.name, 120) || null,
      log: deduct > 0 ? appendLog(logJson, { kind: 'deduct', min: deduct, staff: staff && staff.name }) : logJson });
  await insertRows('TableOrders', TABLE_COLS,
    [[s.tableNumber, 'TM-' + s.id, s.menuName, s.menuNameEn || '', c.amount, 1, option, thaiTimeISO(), 'pending', str(staff && staff.name, 120) || 'จับเวลา', s.branchId || null]], run);
  await logActivity({ kind: 'order', branchId: s.branchId, tableNo: s.tableNumber, sessionId: 'TM-' + s.id, staff,
    detail: `หยุดเวลา: ${option}`, items: [{ name: s.menuName, qty: 1, price: c.amount }], amount: c.amount });
  return { ...s, status: 'stopped', endedMs: now, deductMin: deduct, billedMin: c.billedMin, amount: c.amount, option };
}

// POST stopTimedSession { id, deductMin, staff }
export const stopTimedSession = (data, user) => withSession(data.id, async (s, run, logJson) => {
  if (s.status === 'stopped') return { success: true, session: s, already: true };
  if (s.status === 'cancelled') return fail('รอบนี้ถูกยกเลิกไปแล้ว');
  const staff = await staffOf(user, data.staff);
  const done = await stopOne(s, run, logJson, { deductMin: data.deductMin, staff });
  return { success: true, session: done, breakdown: chargeBreakdown(done.billedMin, s.pricing) };
});

// POST stopTableTimers { branchId, tableNumber, staff } — ก่อนชำระเงิน: หยุดทุกรอบของโต๊ะแล้วลงบิล
export async function stopTableTimers(data, user) {
  if (!(await tableExists())) return { success: true, stopped: [] };
  const table = str(data.tableNumber, 50);
  const b = requestedBranch(data);
  if (!table) return fail('ไม่พบเลขโต๊ะ');
  const ids = (await query(`SELECT id FROM dbo.TimedSessions WHERE ${OPEN} AND TableNumber = @t${b ? ' AND BranchId = @b' : ''}`, { t: table, b })).recordset.map(r => r.id);
  const staff = await staffOf(user, data.staff);
  const stopped = [];
  for (const id of ids) {
    const r = await withSession(id, async (s, run, logJson) => (s.status === 'running' || s.status === 'paused'
      ? { success: true, session: await stopOne(s, run, logJson, { staff }) } : { success: true }));
    if (r && r.session) stopped.push(r.session);
  }
  return { success: true, stopped };
}

// POST cancelTimedSession { id, reason } — กดผิดเมนู/ผิดโต๊ะ: ยกเลิกรอบ ไม่ลงบิล (ต้องมีเหตุผล)
export const cancelTimedSession = (data, user) => withSession(data.id, async (s, run, logJson) => {
  const reason = str(data.reason, 300);
  if (reason.length < 2) return fail('กรุณาใส่เหตุผลที่ยกเลิก');
  if (s.status === 'stopped') return fail('รอบนี้ลงบิลไปแล้ว — ยกเลิกรายการในโต๊ะแทน');
  if (s.status === 'cancelled') return { success: true };
  const staff = await staffOf(user, data.staff);
  await run(`UPDATE dbo.TimedSessions SET [status] = 'cancelled', endedMs = @now, stoppedBy = @by, logJson = @log WHERE id = @id`,
    { id: s.id, now: Date.now(), by: str(staff.name, 120) || null, log: appendLog(logJson, { kind: 'cancel', reason, staff: staff.name }) });
  await logActivity({ kind: 'cancel_item', branchId: s.branchId, tableNo: s.tableNumber, sessionId: 'TM-' + s.id, staff, reason,
    items: [{ name: s.menuName, qty: 1, price: 0 }], detail: `ยกเลิกการจับเวลา (ใช้ไป ${fmtMinutes(s.usedMin)})` });
  return { success: true };
});

// ย้ายโต๊ะ → รอบที่จับเวลาอยู่ย้ายตาม (เรียกจาก write.moveTable)
export async function moveTableTimers(fromTable, toTable, branchId) {
  if (!fromTable || !toTable || !(await tableExists())) return 0;
  const res = await query(`UPDATE dbo.TimedSessions SET TableNumber = @to WHERE ${OPEN} AND TableNumber = @from${branchId ? ' AND BranchId = @b' : ''}`,
    { to: str(toTable, 50), from: str(fromTable, 50), b: branchId || '' });
  return res.rowsAffected[0] || 0;
}

// POST timedStatus { token } — ลูกค้าสแกน QR บนบิลเปิดเวลา (ไม่ต้องล็อกอิน · ไม่มีชื่อพนักงานในผลลัพธ์)
export async function timedStatus(data) {
  if (!(await tableExists())) return fail('ไม่พบข้อมูล');
  const token = str(data.token, 40);
  if (!/^[0-9a-f]{24}$/.test(token)) return fail('QR นี้ไม่ถูกต้อง');
  const s = await loadSession(token);
  if (!s) return fail('ไม่พบรอบนี้ — สอบถามพนักงาน');
  return {
    success: true, now: Date.now(),
    session: {
      branchId: s.branchId, tableNumber: s.tableNumber, menuName: s.menuName, menuNameEn: s.menuNameEn, status: s.status,
      startedMs: s.startedMs, pausedAtMs: s.pausedAtMs, pausedTotalMs: s.pausedTotalMs, endedMs: s.endedMs, deductMin: s.deductMin,
      pricing: s.pricing, billedMin: s.status === 'stopped' ? s.billedMin : null, amount: s.status === 'stopped' ? s.amount : null
    }
  };
}
