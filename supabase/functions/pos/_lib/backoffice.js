// ── หลังบ้าน: พนักงาน / ตารางงาน / นับสต๊อก+ใบเบิก / รับสินค้า / WASTE / ปิดยอดสิ้นเดือน ──
//
// สต๊อกใช้ตารางเดิม: คงเหลือของสาขา = StockIn − StockOut ของสาขานั้น (ไม่มีคอลัมน์คงเหลือให้เพี้ยน)
//   รับสินค้าตามใบเบิก → แถว StockIn · WASTE วัตถุดิบ → แถว StockOut (orderNumber 'WASTE')
//   ปิดยอดสิ้นเดือน → แถว StockOut (orderNumber 'ADJ-YYYY-MM') ปรับให้เท่ายอดที่นับได้
// จำนวนในฐานข้อมูลเป็น "หน่วยใช้" เสมอ · หน้าเว็บกรอก/แสดงเป็น "หน่วยนับ" = หน่วยซื้อ (÷ unitsPerPurchase)
// แบบเดียวกับหน้ารับวัตถุดิบเดิม (recordStockIn)
import { query, withTransaction, insertRows, lockKey } from './db.js';
import { toThaiClock } from './time.js';
import { branchForWrite } from './branch.js';

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const fail = (error) => ({ success: false, error });
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const YM = /^\d{4}-\d{2}$/;
const HM = /^([01]\d|2[0-4]):[0-5]\d$/;

// "ตอนนี้" ตามนาฬิกาหน้าร้าน (ส่วน UTC ของ Date = เวลาไทย) และวันที่วันนี้แบบ YYYY-MM-DD
const nowLocal = () => toThaiClock(new Date());
const todayYmd = () => nowLocal().toISOString().slice(0, 10);
const ymdDate = (ymd) => new Date(`${ymd}T00:00:00Z`);
const addDays = (ymd, n) => { const d = ymdDate(ymd); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ymdOut = (v) => (v instanceof Date && !isNaN(v) ? v.toISOString().slice(0, 10) : (v ? String(v).slice(0, 10) : ''));
const tsOut = (v) => (v instanceof Date && !isNaN(v) ? v.toISOString().slice(0, 16).replace('T', ' ') : '');
const monthRange = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return { from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(y, m, 1)), prev: new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7) };
};

// สาขาของคำขอ — ไม่ระบุ = สาขาหลัก (เหมือนการขาย/รับของ) · '' = ร้านยังไม่ได้ตั้งสาขา (ไม่กรอง)
const branchOf = async (data) => str(await branchForWrite(data));
const branchWhere = (b, col = 'BranchId') => (b ? `${col} = @b` : '1 = 1');

// หน่วยนับของวัตถุดิบ (หน่วยซื้อ ถ้าตั้งไว้) และตัวคูณเป็นหน่วยใช้ — ตัวคูณแบบเดียวกับ recordStockIn
const unitInfo = (r) => {
  const factor = num(r.unitsPerPurchase) > 0 ? num(r.unitsPerPurchase) : 1;
  return { factor, countUnit: str(r.purchaseUnit) || str(r.unit), useUnit: str(r.unit) };
};

async function ingredientMap(ids) {
  if (!ids.length) return new Map();
  const params = {};
  const names = ids.map((id, i) => { params[`i${i}`] = String(id); return `@i${i}`; });
  const res = await query(`SELECT id, name, unit, costPerUnit, purchaseUnit, unitsPerPurchase FROM dbo.Ingredients WHERE id IN (${names.join(', ')})`, params);
  return new Map(res.recordset.map(r => [String(r.id), r]));
}

// ═════════════════════════════ พนักงาน ═════════════════════════════
const EMP_TYPES = ['รายเดือน', 'รายวัน', 'Part-time'];

const mapEmployee = (r) => ({
  id: r.Id, fullName: r.FullName || '', nickName: r.NickName || '', position: r.Position || '',
  empType: r.EmpType || '', wage: r.Wage === null ? '' : Number(r.Wage), phone: r.Phone || '',
  branchId: r.BranchId || '', startDate: ymdOut(r.StartDate), status: r.Status || 'active',
  resignDate: ymdOut(r.ResignDate), userId: r.UserId || '', userName: r.UserName || '', note: r.Note || ''
});

export async function getEmployees(params = {}) {
  const b = await branchOf(params);
  const status = ['active', 'resigned'].includes(params.status) ? params.status : '';
  const res = await query(
    `SELECT e.*, u.username AS UserName FROM dbo.Employees e
       LEFT JOIN dbo.Users u ON CAST(u.id AS NVARCHAR(60)) = e.UserId
      WHERE ${branchWhere(b, 'e.BranchId')} ${status ? 'AND e.Status = @status' : ''}
      ORDER BY CASE WHEN e.Status = 'active' THEN 0 ELSE 1 END, e.Id`, { b, status });
  // บัญชีล็อกอิน POS ไว้ให้เลือกผูก (ไม่ส่งรหัส PIN ออกไป)
  const acc = await query(`SELECT id, username, isAdmin, isCashier, branch FROM dbo.Users ORDER BY Seq`);
  const accounts = acc.recordset
    .filter(u => !b || !str(u.branch) || str(u.branch) === b || str(u.branch) === '*')
    .map(u => ({ id: String(u.id), username: u.username || '', role: u.isAdmin ? 'admin' : u.isCashier ? 'cashier' : 'staff' }));
  return { success: true, branchId: b, employees: res.recordset.map(mapEmployee), accounts };
}

export async function saveEmployee(data) {
  const b = await branchOf(data);
  const e = data.employee || {};
  const fullName = str(e.fullName);
  if (!fullName) return fail('กรุณากรอกชื่อ-นามสกุล');
  const empType = EMP_TYPES.includes(e.empType) ? e.empType : null;
  const status = e.status === 'resigned' ? 'resigned' : 'active';
  for (const [k, v] of [['วันเริ่มงาน', e.startDate], ['วันที่ลาออก', e.resignDate]]) {
    if (v && !YMD.test(String(v))) return fail(`${k} ไม่ถูกต้อง`);
  }
  const p = {
    b: b || null, fullName: fullName.slice(0, 150), nickName: str(e.nickName).slice(0, 60) || null,
    position: str(e.position).slice(0, 100) || null, empType,
    wage: e.wage === '' || e.wage === null || e.wage === undefined ? null : Math.max(0, num(e.wage)),
    phone: str(e.phone).slice(0, 40) || null, startDate: e.startDate || null, status,
    resignDate: status === 'resigned' ? (e.resignDate || todayYmd()) : null,
    userId: str(e.userId).slice(0, 60) || null, note: str(e.note).slice(0, 500) || null
  };
  return withTransaction(async (run) => {
    await lockKey(run, 'employees');
    let id = str(e.id);
    if (id) {
      const res = await run(
        `UPDATE dbo.Employees SET FullName=@fullName, NickName=@nickName, Position=@position, EmpType=@empType, Wage=@wage,
            Phone=@phone, StartDate=@startDate, Status=@status, ResignDate=@resignDate, UserId=@userId, Note=@note, UpdatedAt=SYSUTCDATETIME()
          WHERE Id = @id AND (@b IS NULL OR BranchId = @b)`, { ...p, id });
      if (!res.rowsAffected[0]) return fail('ไม่พบพนักงานคนนี้ในสาขานี้');
    } else {
      const last = await run(`SELECT MAX(CAST(substring(Id from 4 for 20) AS INT)) AS n FROM dbo.Employees WHERE Id ~ '^EMP[0-9]{1,9}$'`);
      id = 'EMP' + String((last.recordset[0].n || 0) + 1).padStart(4, '0');
      await run(
        `INSERT INTO dbo.Employees (Id, FullName, NickName, Position, EmpType, Wage, Phone, BranchId, StartDate, Status, ResignDate, UserId, Note)
         VALUES (@id, @fullName, @nickName, @position, @empType, @wage, @phone, @b, @startDate, @status, @resignDate, @userId, @note)`, { ...p, id });
    }
    return { success: true, id };
  }, { isolation: 'READ_COMMITTED' });
}

// ═════════════════════════════ ตารางงาน ═════════════════════════════
export const DEFAULT_SHIFTS = [
  { name: 'เช้า', start: '08:00', end: '17:00', breakMins: 60 },
  { name: 'บ่าย', start: '12:00', end: '21:00', breakMins: 60 },
  { name: 'ปิด', start: '13:00', end: '22:00', breakMins: 60 }
];
export const LEAVE_TYPES = ['ลาป่วย', 'ลากิจ', 'ลาพักร้อน', 'ขาดงาน'];

export async function readShifts() {
  try {
    const res = await query(`SELECT [value] FROM dbo.Settings WHERE [key] = 'shift_presets'`);
    const list = res.recordset.length ? JSON.parse(res.recordset[0].value || '[]') : null;
    return Array.isArray(list) && list.length ? list : DEFAULT_SHIFTS;
  } catch { return DEFAULT_SHIFTS; }
}

export async function getSchedule(params = {}) {
  const b = await branchOf(params);
  const from = YMD.test(String(params.from || '')) ? String(params.from) : todayYmd();
  const to = addDays(from, 6);
  const emps = await query(
    `SELECT Id, FullName, NickName, Position, EmpType, Wage, Status, ResignDate, StartDate FROM dbo.Employees
      WHERE ${branchWhere(b)} AND (Status = 'active' OR ResignDate >= @from) AND (StartDate IS NULL OR StartDate <= @to)
      ORDER BY Id`, { b, from: ymdDate(from), to: ymdDate(to) });
  const ids = emps.recordset.map(r => r.Id);
  let entries = [];
  if (ids.length) {
    const p = { from: ymdDate(from), to: ymdDate(to) };
    const names = ids.map((id, i) => { p[`e${i}`] = id; return `@e${i}`; });
    const res = await query(`SELECT * FROM dbo.WorkSchedule WHERE EmpId IN (${names.join(', ')}) AND WorkDate BETWEEN @from AND @to`, p);
    entries = res.recordset.map(r => ({
      empId: r.EmpId, date: ymdOut(r.WorkDate), kind: r.Kind, start: r.StartTime || '', end: r.EndTime || '',
      breakMins: r.BreakMins ?? 0, leaveType: r.LeaveType || '', otHours: r.OtHours === null ? 0 : Number(r.OtHours),
      otApproved: !!r.OtApproved, note: r.Note || ''
    }));
  }
  return {
    success: true, branchId: b, from, to, shifts: await readShifts(), leaveTypes: LEAVE_TYPES,
    employees: emps.recordset.map(mapEmployee), entries
  };
}

// บันทึกทั้งสัปดาห์ของพนักงานในสาขา: ช่องที่ไม่ได้ส่งมา = ว่าง (ลบของเดิม)
export async function saveSchedule(data) {
  const b = await branchOf(data);
  const from = String(data.from || '');
  if (!YMD.test(from)) return fail('สัปดาห์ไม่ถูกต้อง');
  const to = addDays(from, 6);
  const by = str(data.staff).slice(0, 120) || null;
  const emps = await query(`SELECT Id FROM dbo.Employees WHERE ${branchWhere(b)}`, { b });
  const mine = new Set(emps.recordset.map(r => r.Id));
  const rows = [];
  for (const e of Array.isArray(data.entries) ? data.entries : []) {
    const empId = str(e.empId);
    const date = str(e.date);
    if (!mine.has(empId) || !YMD.test(date) || date < from || date > to) continue;
    const kind = ['work', 'off', 'leave'].includes(e.kind) ? e.kind : '';
    if (!kind) continue;
    let start = null; let end = null; let breakMins = null; let leaveType = null; let otHours = null; let otApproved = null;
    if (kind === 'work') {
      if (!HM.test(str(e.start)) || !HM.test(str(e.end))) return fail(`เวลาเข้า-ออกงานไม่ถูกต้อง (${empId} วันที่ ${date})`);
      start = str(e.start); end = str(e.end);
      breakMins = Math.max(0, Math.min(240, Math.round(num(e.breakMins))));
      otHours = Math.max(0, Math.min(12, round(num(e.otHours), 2))) || null;
      otApproved = otHours ? (e.otApproved ? 1 : 0) : null;
    }
    if (kind === 'leave') leaveType = LEAVE_TYPES.includes(e.leaveType) ? e.leaveType : LEAVE_TYPES[0];
    rows.push([empId, ymdDate(date), b || null, kind, start, end, breakMins, leaveType, otHours, otApproved, str(e.note).slice(0, 200) || null, by]);
  }
  await withTransaction(async (run) => {
    const p = { from: ymdDate(from), to: ymdDate(to) };
    const ids = [...mine];
    if (ids.length) {
      const names = ids.map((id, i) => { p[`e${i}`] = id; return `@e${i}`; });
      await run(`DELETE FROM dbo.WorkSchedule WHERE EmpId IN (${names.join(', ')}) AND WorkDate BETWEEN @from AND @to`, p);
    }
    await insertRows('WorkSchedule', ['EmpId', 'WorkDate', 'BranchId', 'Kind', 'StartTime', 'EndTime', 'BreakMins', 'LeaveType', 'OtHours', 'OtApproved', 'Note', 'UpdatedBy'], rows, run);
  }, { isolation: 'READ_COMMITTED' });
  return { success: true, saved: rows.length };
}

export async function saveShiftPresets(data) {
  const list = (Array.isArray(data.shifts) ? data.shifts : [])
    .map(s => ({ name: str(s.name).slice(0, 20), start: str(s.start), end: str(s.end), breakMins: Math.max(0, Math.min(240, Math.round(num(s.breakMins)))) }))
    .filter(s => s.name && HM.test(s.start) && HM.test(s.end))
    .slice(0, 8);
  if (!list.length) return fail('ต้องมีกะอย่างน้อย 1 กะ (ชื่อ + เวลาเข้า-ออก)');
  const value = JSON.stringify(list);
  const res = await query(`UPDATE dbo.Settings SET [value] = @value WHERE [key] = 'shift_presets'`, { value });
  if (!res.rowsAffected[0]) await query(`INSERT INTO dbo.Settings ([key], [value]) VALUES ('shift_presets', @value)`, { value });
  return { success: true, shifts: list };
}

// ═════════════════════════════ นับสต๊อก + ขอเบิก ═════════════════════════════
const AVG_DAYS = 14;

export async function getStockCountSheet(params = {}) {
  const b = await branchOf(params);
  const t = nowLocal();
  const since = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() - AVG_DAYS));
  const res = await query(`
    SELECT i.id, i.name, i.category, i.unit, i.purchaseUnit, i.unitsPerPurchase, i.minStock, i.costPerUnit,
           ISNULL(si.q, 0) AS qIn, ISNULL(so.q, 0) AS qOut, ISNULL(u.q, 0) AS used, lc.CountQty, lc.TsLocal, lc.Staff
      FROM dbo.Ingredients i
      LEFT JOIN (SELECT ingId, SUM(ISNULL(usageQty, 0)) AS q FROM dbo.StockIn WHERE ${branchWhere(b)} GROUP BY ingId) si ON si.ingId = i.id
      LEFT JOIN (SELECT ingId, SUM(ISNULL(deductQty, 0)) AS q FROM dbo.StockOut WHERE ${branchWhere(b)} GROUP BY ingId) so ON so.ingId = i.id
      LEFT JOIN (SELECT ingId, SUM(ISNULL(deductQty, 0)) AS q FROM dbo.StockOut
                  WHERE ${branchWhere(b)} AND ts >= @since AND ISNULL(orderNumber, '') NOT LIKE 'ADJ-%' GROUP BY ingId) u ON u.ingId = i.id
      LEFT JOIN LATERAL (SELECT c.CountQty, c.TsLocal, c.Staff FROM dbo.StockCounts c
                    WHERE ${branchWhere(b, 'c.BranchId')} AND c.IngId = i.id ORDER BY c.TsLocal DESC, c.RowId DESC LIMIT 1) lc ON true
     ORDER BY i.Seq`, { b, since });
  const items = res.recordset.map(r => {
    const { factor, countUnit } = unitInfo(r);
    const system = (num(r.qIn) - num(r.qOut)) / factor;
    const min = num(r.minStock) / factor;
    return {
      id: String(r.id), name: r.name || '', category: r.category || '', unit: countUnit, useUnit: str(r.unit), factor,
      system: round(system, 2), min: round(min, 2), avgDaily: round(num(r.used) / AVG_DAYS / factor, 2),
      costPerCountUnit: round(num(r.costPerUnit) * factor, 4),
      lastCount: r.TsLocal ? { qty: round(num(r.CountQty) / factor, 2), at: tsOut(r.TsLocal), staff: r.Staff || '' } : null,
      status: system <= 0 ? 'OUT' : system <= min ? 'LOW' : 'OK'
    };
  });
  const open = await query(`SELECT COUNT(*) AS n FROM dbo.StockRequisitions WHERE ${branchWhere(b)} AND Status IN ('pending', 'partial')`, { b });
  return { success: true, branchId: b, avgDays: AVG_DAYS, today: todayYmd(), items, openRequisitions: open.recordset[0].n };
}

// บันทึกยอดนับ (ช่องที่กรอก) + ออกใบเบิก (ถ้ามีรายการขอเบิก) ในทรานแซกชันเดียว
export async function saveStockCountSheet(data) {
  const b = await branchOf(data);
  const staff = str(data.staff).slice(0, 120);
  if (!staff) return fail('กรุณาเลือกพนักงานที่นับสต๊อก');
  const list = (Array.isArray(data.items) ? data.items : []).filter(i => i && i.ingId);
  const counts = list.filter(i => i.count !== '' && i.count !== null && i.count !== undefined && num(i.count) >= 0);
  const requests = list.filter(i => num(i.request) > 0);
  if (!counts.length && !requests.length) return fail('ยังไม่ได้กรอกยอดนับหรือจำนวนขอเบิก');
  const useUntil = YMD.test(String(data.useUntil || '')) ? ymdDate(String(data.useUntil)) : null;
  const ings = await ingredientMap([...new Set(list.map(i => String(i.ingId)))]);
  const sys = await getStockCountSheet({ branchId: b });
  const sysMap = new Map(sys.items.map(i => [i.id, i]));
  const now = nowLocal();

  return withTransaction(async (run) => {
    let reqId = null;
    if (requests.length) {
      const r = await run(
        `INSERT INTO dbo.StockRequisitions (BranchId, CreatedAt, CreatedBy, UseUntil, Status, Note)
         OUTPUT INSERTED.Id VALUES (@b, @now, @staff, @useUntil, 'pending', @note)`,
        { b: b || null, now, staff, useUntil, note: str(data.note).slice(0, 500) || null });
      reqId = r.recordset[0].Id;
      const rows = [];
      for (const i of requests) {
        const ing = ings.get(String(i.ingId)); if (!ing) continue;
        rows.push([reqId, String(ing.id), ing.name || '', round(num(i.request) * unitInfo(ing).factor, 4)]);
      }
      await insertRows('StockRequisitionItems', ['ReqId', 'IngId', 'IngName', 'RequestQty'], rows, run);
    }
    const countRows = [];
    for (const i of counts) {
      const ing = ings.get(String(i.ingId)); if (!ing) continue;
      const f = unitInfo(ing).factor;
      const s = sysMap.get(String(ing.id));
      countRows.push([b || null, now, String(ing.id), ing.name || '', s ? round(s.system * f, 4) : null, round(num(i.count) * f, 4), staff, reqId]);
    }
    await insertRows('StockCounts', ['BranchId', 'TsLocal', 'IngId', 'IngName', 'SystemQty', 'CountQty', 'Staff', 'ReqId'], countRows, run);
    return { success: true, reqId, counted: countRows.length, requested: requests.length };
  }, { isolation: 'READ_COMMITTED' });
}

// ═════════════════════════════ ใบเบิก / รับสินค้า ═════════════════════════════
export async function getRequisitions(params = {}) {
  const b = await branchOf(params);
  const open = params.status !== 'all';
  const head = await query(
    `SELECT TOP (60) * FROM dbo.StockRequisitions WHERE ${branchWhere(b)} ${open ? "AND Status IN ('pending', 'partial')" : ''} ORDER BY Id DESC`, { b });
  const ids = head.recordset.map(r => r.Id);
  const itemsBy = new Map();
  if (ids.length) {
    const res = await query(
      `SELECT ri.*, i.unit, i.purchaseUnit, i.unitsPerPurchase, i.costPerUnit FROM dbo.StockRequisitionItems ri
         LEFT JOIN dbo.Ingredients i ON i.id = ri.IngId WHERE ri.ReqId IN (${ids.join(', ')}) ORDER BY ri.RowId`);
    for (const r of res.recordset) {
      const { factor, countUnit } = unitInfo(r);
      if (!itemsBy.has(r.ReqId)) itemsBy.set(r.ReqId, []);
      itemsBy.get(r.ReqId).push({
        ingId: r.IngId, name: r.IngName || '', unit: countUnit,
        request: round(num(r.RequestQty) / factor, 2),
        received: r.ReceivedQty === null ? null : round(num(r.ReceivedQty) / factor, 2),
        price: round(num(r.costPerUnit) * factor, 2), note: r.Note || ''
      });
    }
  }
  return {
    success: true, branchId: b,
    requisitions: head.recordset.map(r => ({
      id: r.Id, createdAt: tsOut(r.CreatedAt), createdBy: r.CreatedBy || '', useUntil: ymdOut(r.UseUntil),
      status: r.Status, note: r.Note || '', receivedAt: tsOut(r.ReceivedAt), receivedBy: r.ReceivedBy || '',
      items: itemsBy.get(r.Id) || []
    }))
  };
}

// รับของตามใบเบิก: จำนวนที่มาถึงจริง (หน่วยนับ) + ราคาต่อหน่วยนับ (ไม่กรอก = ราคาล่าสุด) → เข้าสต๊อกสาขาทันที
export async function receiveRequisition(data) {
  const b = await branchOf(data);
  const reqId = Math.round(num(data.reqId));
  const staff = str(data.staff).slice(0, 120) || 'admin';
  return withTransaction(async (run) => {
    await lockKey(run, 'requisition:' + reqId);
    const head = await run(`SELECT * FROM dbo.StockRequisitions WHERE Id = @id AND (@b IS NULL OR BranchId = @b)`, { id: reqId, b: b || null });
    const req = head.recordset[0];
    if (!req) return fail('ไม่พบใบเบิกนี้ในสาขานี้');
    if (!['pending', 'partial'].includes(req.Status)) return fail('ใบเบิกนี้ปิดไปแล้ว');
    const lines = (await run(`SELECT * FROM dbo.StockRequisitionItems WHERE ReqId = @id`, { id: reqId })).recordset;
    const ings = await ingredientMap(lines.map(l => l.IngId));
    const given = new Map((Array.isArray(data.items) ? data.items : []).map(i => [String(i.ingId), i]));
    const now = nowLocal();
    const stockRows = [];
    for (const l of lines) {
      const g = given.get(String(l.IngId));
      const ing = ings.get(String(l.IngId));
      if (!g || !ing) continue;
      const qty = Math.max(0, num(g.qty));
      const { factor } = unitInfo(ing);
      const usage = round(qty * factor, 4);
      const note = str(g.note).slice(0, 200) || null;
      await run(`UPDATE dbo.StockRequisitionItems SET ReceivedQty = ISNULL(ReceivedQty, 0) + @q, Note = COALESCE(@note, Note) WHERE RowId = @row`, { q: usage, note, row: l.RowId });
      if (usage <= 0) continue;
      const price = g.price !== '' && g.price !== null && g.price !== undefined ? Math.max(0, num(g.price)) : num(ing.costPerUnit) * factor;
      const usageCost = price / factor;
      stockRows.push([now, String(ing.id), ing.name || '', usage, ing.unit || '', usageCost, round(qty * price, 2), staff,
        `รับตามใบเบิก #${reqId}` + (note ? ` · ${note}` : ''), qty, ing.purchaseUnit || '', price, b || null]);
      await run('UPDATE dbo.Ingredients SET costPerUnit = @c WHERE id = @id', { c: round(usageCost, 4), id: String(ing.id) });
    }
    await insertRows('StockIn', ['ts', 'ingId', 'ingName', 'usageQty', 'usageUnit', 'costPerUsageUnit', 'total', 'staff', 'note', 'purchaseQty', 'purchaseUnit', 'pricePerPurchase', 'BranchId'], stockRows, run);
    const left = await run(`SELECT COUNT(*) AS n FROM dbo.StockRequisitionItems WHERE ReqId = @id AND ISNULL(ReceivedQty, 0) < RequestQty`, { id: reqId });
    const status = left.recordset[0].n === 0 || data.close ? 'received' : 'partial';
    await run(`UPDATE dbo.StockRequisitions SET Status = @s, ReceivedAt = @now, ReceivedBy = @staff WHERE Id = @id`, { s: status, now, staff, id: reqId });
    return { success: true, status, received: stockRows.length };
  }, { isolation: 'READ_COMMITTED' });
}

export async function cancelRequisition(data) {
  const b = await branchOf(data);
  const res = await query(`UPDATE dbo.StockRequisitions SET Status = 'cancelled' WHERE Id = @id AND (@b IS NULL OR BranchId = @b) AND Status = 'pending'`,
    { id: Math.round(num(data.reqId)), b: b || null });
  return res.rowsAffected[0] ? { success: true } : fail('ยกเลิกได้เฉพาะใบเบิกที่ยังไม่ได้รับของ');
}

// ═════════════════════════════ WASTE วัตถุดิบ ═════════════════════════════
export const WASTE_REASONS = ['หมดอายุ', 'เสีย/บูด', 'ทำตก/หก', 'เตรียมเกิน', 'ลูกค้าคืน', 'อื่น ๆ'];

export async function saveIngredientWaste(data) {
  const b = await branchOf(data);
  const staff = str(data.staff).slice(0, 50);
  if (!staff) return fail('กรุณาระบุผู้บันทึก');
  const list = (Array.isArray(data.items) ? data.items : []).filter(i => i && i.ingId && num(i.qty) > 0);
  if (!list.length) return fail('กรุณาเลือกวัตถุดิบและจำนวนที่ทิ้ง');
  const ings = await ingredientMap([...new Set(list.map(i => String(i.ingId)))]);
  const now = nowLocal();
  const out = []; const log = [];
  for (const i of list) {
    const ing = ings.get(String(i.ingId)); if (!ing) continue;
    const { factor, countUnit } = unitInfo(ing);
    const usage = round(num(i.qty) * factor, 4);
    const reason = (str(i.reason) || 'อื่น ๆ').slice(0, 150);
    // tableNo = ผู้บันทึก · menuName = สาเหตุ (StockOut ไม่มีคอลัมน์ของสองอย่างนี้)
    out.push([now, 'WASTE', staff, null, reason, null, String(ing.id), ing.name || '', usage, ing.unit || '', round(usage * num(ing.costPerUnit), 4), b || null]);
    log.push([now.toISOString().replace('Z', '+07:00'), b || '', ing.name || '', 'วัตถุดิบ', round(num(i.qty), 3), countUnit, reason, staff, now, 'waste', 'ingredient']);
  }
  await withTransaction(async (run) => {
    await insertRows('StockOut', ['ts', 'orderNumber', 'tableNo', 'menuId', 'menuName', 'menuQty', 'ingId', 'ingName', 'deductQty', 'unit', 'cost', 'BranchId'], out, run);
    // ให้รายงานของเสียเดิมเห็นด้วย
    await insertRows('Waste', ['timestamp', 'branch', 'itemName', 'category', 'qty', 'unit', 'note', 'staff', 'TsLocal', 'kind', 'itemType'], log, run);
  }, { isolation: 'READ_COMMITTED' });
  return { success: true, saved: out.length };
}

export async function getStockWaste(params = {}) {
  const b = await branchOf(params);
  const month = YM.test(String(params.month || '')) ? String(params.month) : todayYmd().slice(0, 7);
  const { from, to } = monthRange(month);
  const res = await query(
    `SELECT o.ts, o.tableNo, o.menuName, o.ingId, o.ingName, o.deductQty, o.cost, i.unit, i.purchaseUnit, i.unitsPerPurchase
       FROM dbo.StockOut o LEFT JOIN dbo.Ingredients i ON i.id = o.ingId
      WHERE o.orderNumber = 'WASTE' AND ${branchWhere(b, 'o.BranchId')} AND o.ts >= @from AND o.ts < @to ORDER BY o.ts DESC, o.RowId DESC`,
    { b, from, to });
  const rows = res.recordset.map(r => {
    const { factor, countUnit } = unitInfo(r);
    return { at: tsOut(r.ts), staff: r.tableNo || '', reason: r.menuName || '', ingId: r.ingId, name: r.ingName || '', qty: round(num(r.deductQty) / factor, 2), unit: countUnit, cost: round(num(r.cost), 2) };
  });
  return { success: true, branchId: b, month, reasons: WASTE_REASONS, rows, total: round(rows.reduce((s, r) => s + r.cost, 0), 2) };
}

// ═════════════════════════════ ปิดยอดสิ้นเดือน ═════════════════════════════
async function monthSales(b, month) {
  try {
    const res = await query(
      `SELECT ISNULL(SUM(p.grandTotal), 0) AS total FROM dbo.PaymentSummary p
        WHERE ${branchWhere(b, 'p.BranchId')} AND LEFT(p.[timestamp], 7) = @month
          AND NOT EXISTS (SELECT 1 FROM dbo.BillVoids v WHERE v.OrderNumber = p.orderNumber)`, { b, month });
    return num(res.recordset[0].total);
  } catch { return 0; }
}

export async function getMonthClose(params = {}) {
  const b = await branchOf(params);
  const month = YM.test(String(params.month || '')) ? String(params.month) : todayYmd().slice(0, 7);
  const { from, to, prev } = monthRange(month);
  const adj = 'ADJ-' + month;
  const res = await query(`
    SELECT i.id, i.name, i.category, i.unit, i.purchaseUnit, i.unitsPerPurchase, i.costPerUnit,
           ISNULL(tin.q, 0) AS allIn, ISNULL(tout.q, 0) AS allOut,
           ISNULL(min_.q, 0) AS mIn, ISNULL(min_.v, 0) AS mInValue,
           ISNULL(mout.sale, 0) AS mSale, ISNULL(mout.waste, 0) AS mWaste, ISNULL(mout.wasteCost, 0) AS mWasteCost,
           pc.CountQty AS openQty, pc.UnitCost AS openCost, cc.CountQty AS closeQty, cc.SystemQty AS closeSystem, cc.UnitCost AS closeCost, cc.ClosedAt, cc.ClosedBy
      FROM dbo.Ingredients i
      LEFT JOIN (SELECT ingId, SUM(ISNULL(usageQty, 0)) AS q FROM dbo.StockIn WHERE ${branchWhere(b)} AND ts < @to GROUP BY ingId) tin ON tin.ingId = i.id
      LEFT JOIN (SELECT ingId, SUM(ISNULL(deductQty, 0)) AS q FROM dbo.StockOut WHERE ${branchWhere(b)} AND ts < @to AND ISNULL(orderNumber, '') <> @adj GROUP BY ingId) tout ON tout.ingId = i.id
      LEFT JOIN (SELECT ingId, SUM(ISNULL(usageQty, 0)) AS q, SUM(ISNULL(total, 0)) AS v FROM dbo.StockIn WHERE ${branchWhere(b)} AND ts >= @from AND ts < @to GROUP BY ingId) min_ ON min_.ingId = i.id
      LEFT JOIN (SELECT ingId,
                        SUM(CASE WHEN ISNULL(orderNumber, '') NOT IN ('WASTE') AND ISNULL(orderNumber, '') NOT LIKE 'ADJ-%' THEN ISNULL(deductQty, 0) ELSE 0 END) AS sale,
                        SUM(CASE WHEN orderNumber = 'WASTE' THEN ISNULL(deductQty, 0) ELSE 0 END) AS waste,
                        SUM(CASE WHEN orderNumber = 'WASTE' THEN ISNULL(cost, 0) ELSE 0 END) AS wasteCost
                   FROM dbo.StockOut WHERE ${branchWhere(b)} AND ts >= @from AND ts < @to GROUP BY ingId) mout ON mout.ingId = i.id
      LEFT JOIN dbo.StockMonthClose pc ON pc.IngId = i.id AND pc.Month = @prev AND ${branchWhere(b, 'pc.BranchId')}
      LEFT JOIN dbo.StockMonthClose cc ON cc.IngId = i.id AND cc.Month = @month AND ${branchWhere(b, 'cc.BranchId')}
     ORDER BY i.Seq`, { b, from, to, prev, month, adj });

  let closedAt = ''; let closedBy = '';
  const items = res.recordset.map(r => {
    const { factor, countUnit } = unitInfo(r);
    const cost = num(r.costPerUnit);
    if (r.ClosedAt && !closedAt) { closedAt = tsOut(r.ClosedAt); closedBy = r.ClosedBy || ''; }
    const system = num(r.allIn) - num(r.allOut);
    return {
      id: String(r.id), name: r.name || '', category: r.category || '', unit: countUnit,
      costPerCountUnit: round(cost * factor, 4),
      opening: r.openQty === null ? null : round(num(r.openQty) / factor, 2),
      openingValue: r.openQty === null ? 0 : round(num(r.openQty) * num(r.openCost ?? cost), 2),
      received: round(num(r.mIn) / factor, 2), receivedValue: round(num(r.mInValue), 2),
      usedSales: round(num(r.mSale) / factor, 2), waste: round(num(r.mWaste) / factor, 2), wasteValue: round(num(r.mWasteCost), 2),
      system: round(system / factor, 2),
      counted: r.closeQty === null ? null : round(num(r.closeQty) / factor, 2),
      closingValue: round((r.closeQty === null ? Math.max(0, system) : num(r.closeQty)) * num(r.closeQty === null ? cost : (r.closeCost ?? cost)), 2)
    };
  });
  const sum = (k) => round(items.reduce((s, i) => s + num(i[k]), 0), 2);
  const openingValue = sum('openingValue'); const receivedValue = sum('receivedValue'); const closingValue = sum('closingValue');
  const foodCost = round(openingValue + receivedValue - closingValue, 2);
  const sales = round(await monthSales(b, month), 2);
  return {
    success: true, branchId: b, month, closed: !!closedAt, closedAt, closedBy, hasOpening: items.some(i => i.opening !== null),
    items, summary: { openingValue, receivedValue, wasteValue: sum('wasteValue'), closingValue, foodCost, sales, foodCostPct: sales > 0 ? round(foodCost / sales * 100, 1) : null }
  };
}

// ปิดยอด: ยอดนับ = ยอดยกไปเดือนหน้า · ช่องว่าง = ใช้ยอดในระบบ · ส่วนต่างลง StockOut 'ADJ-YYYY-MM' ณ สิ้นเดือน
// ปิดซ้ำได้ (แก้ยอดนับ) — ลบแถวปรับ/แถวปิดของเดือนนั้นแล้วคำนวณใหม่
export async function saveMonthClose(data) {
  const b = await branchOf(data);
  const month = String(data.month || '');
  if (!YM.test(month)) return fail('เดือนไม่ถูกต้อง');
  if (month > todayYmd().slice(0, 7)) return fail('ยังปิดยอดเดือนในอนาคตไม่ได้');
  const staff = str(data.staff).slice(0, 120) || 'admin';
  const given = new Map((Array.isArray(data.items) ? data.items : [])
    .filter(i => i && i.ingId && i.count !== '' && i.count !== null && i.count !== undefined && num(i.count) >= 0)
    .map(i => [String(i.ingId), num(i.count)]));
  const { to } = monthRange(month);
  const adj = 'ADJ-' + month;
  const endTs = new Date(to.getTime() - 1000);   // 23:59:59 วันสุดท้ายของเดือน (เวลาไทย)
  const now = nowLocal();

  return withTransaction(async (run) => {
    await lockKey(run, 'monthclose:' + (b || '-'));
    await run(`DELETE FROM dbo.StockOut WHERE orderNumber = @adj AND ${branchWhere(b)}`, { adj, b });
    await run(`DELETE FROM dbo.StockMonthClose WHERE Month = @month AND ${branchWhere(b)}`, { month, b });
    const res = await run(`
      SELECT i.id, i.name, i.unit, i.purchaseUnit, i.unitsPerPurchase, i.costPerUnit,
             ISNULL((SELECT SUM(ISNULL(usageQty, 0)) FROM dbo.StockIn s WHERE s.ingId = i.id AND ${branchWhere(b, 's.BranchId')} AND s.ts < @to), 0)
           - ISNULL((SELECT SUM(ISNULL(deductQty, 0)) FROM dbo.StockOut o WHERE o.ingId = i.id AND ${branchWhere(b, 'o.BranchId')} AND o.ts < @to), 0) AS sys
        FROM dbo.Ingredients i ORDER BY i.Seq`, { b, to });
    const closeRows = []; const adjRows = [];
    for (const r of res.recordset) {
      const { factor } = unitInfo(r);
      const system = num(r.sys);
      const counted = given.has(String(r.id)) ? round(given.get(String(r.id)) * factor, 4) : Math.max(0, round(system, 4));
      const cost = num(r.costPerUnit);
      closeRows.push([b || null, month, String(r.id), r.name || '', round(system, 4), counted, cost, staff, now]);
      const diff = round(system - counted, 4);
      if (Math.abs(diff) > 0.0001) adjRows.push([endTs, adj, staff, null, `ปรับยอดปิดเดือน ${month}`, null, String(r.id), r.name || '', diff, r.unit || '', round(diff * cost, 4), b || null]);
    }
    await insertRows('StockMonthClose', ['BranchId', 'Month', 'IngId', 'IngName', 'SystemQty', 'CountQty', 'UnitCost', 'ClosedBy', 'ClosedAt'], closeRows, run);
    await insertRows('StockOut', ['ts', 'orderNumber', 'tableNo', 'menuId', 'menuName', 'menuQty', 'ingId', 'ingName', 'deductQty', 'unit', 'cost', 'BranchId'], adjRows, run);
    return { success: true, closed: closeRows.length, adjusted: adjRows.length };
  }, { isolation: 'READ_COMMITTED' });
}
