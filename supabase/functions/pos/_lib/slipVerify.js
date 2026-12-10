// ── ตรวจสลิปอัตโนมัติด้วย EasySlip (API v2) ──
//
// ลูกค้าสั่งผ่าน QR โต๊ะ → โอนตาม QR พร้อมเพย์ → แนบรูปสลิป (kioskVerifySlip)
// → เครื่อง API ส่งรูปไปตรวจที่ EasySlip พร้อมยอดที่เซิร์ฟเวอร์คิดเอง (ไม่เชื่อตัวเลขจากมือถือ)
// → ผ่านครบ 4 ข้อ ออกบิลทันทีด้วยขั้นเดียวกับพนักงานกด "ได้รับเงินแล้ว" (approveKioskPayment)
//     1) สลิปจริง (EasySlip อ่าน QR บนสลิปแล้วเช็กกับธนาคาร)
//     2) ยอดตรงกับยอดชำระพอดี
//     3) โอนเข้าบัญชีร้าน (บัญชีที่ลงทะเบียนไว้ใน EasySlip · ตั้งเลขท้ายบัญชีของแต่ละสาขาเพิ่มได้)
//     4) ไม่ซ้ำ (เลขอ้างอิงสลิปที่ผ่านแล้วใช้ได้ครั้งเดียวทุกสาขา) และไม่เก่าเกินที่ตั้งไว้
// → ไม่ผ่าน = การ์ดแดงที่หน้าขาย (พนักงานกดยืนยันเองได้เหมือนเดิม) · ลูกค้าแนบใหม่ได้
// → EasySlip ล่ม / โควตาหมด / คีย์ผิด = ตรวจไม่ได้ กลับไปให้พนักงานยืนยันยอดเองแบบเดิม
//
// คีย์ EasySlip: หลังบ้าน > สาขา > ตรวจสลิปอัตโนมัติ (เก็บใน Settings 'easyslip_config' ไม่เคยส่งกลับไปที่หน้าเว็บ เห็นแค่ 4 ตัวท้าย)
//               หรือ EASYSLIP_API_KEY ในไฟล์ .env ของเครื่อง API
// ทุกครั้งที่ส่งตรวจใช้โควตา EasySlip 1 ครั้ง → จำกัดแนบได้ MAX_TRIES ครั้งต่อบิล
import { query, typed, sql } from './db.js';
import { thaiTimeISO } from './time.js';
import { findById, approveKioskPayment, AUTO_BY } from './kioskPayment.js';
import { receiptAutoPrintActive } from './printQueue.js';
import { env } from './env.js';
import { Buffer } from 'node:buffer';

const CONFIG_KEY = 'easyslip_config';
const BASE = () => String(env('EASYSLIP_BASE_URL') || 'https://api.easyslip.com/v2').replace(/\/+$/, '');
const MAX_TRIES = 5;
const HOLD_KITCHEN_SEC = 30;   // สลิปผ่าน: ใบครัวรอใบเสร็จที่แคชเชียร์ได้นานสุดกี่วินาที
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;           // EasySlip รับรูปไม่เกิน 4 MB
const KEEP_IMAGE_DAYS = 60;
const TIMEOUT_MS = 20000;

const text = (v, max) => String(v ?? '').trim().slice(0, max);
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
const tail = (k) => (k ? String(k).slice(-4) : '');
const digits = (s) => String(s || '').replace(/\D/g, '');
const money = (n) => (Number(n) || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const hhmm = (d) => d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });

// ── ค่าตั้ง (cache 20 วินาที) ──
// { key, tail, savedAt, savedBy, maxAgeMin, branches: { HL01: { enabled: true, acct: '1234' } } }
let cache = { at: 0, cfg: null };
async function readConfig(fresh = false) {
  if (!fresh && cache.cfg && Date.now() - cache.at < 20000) return cache.cfg;
  let cfg = {};
  try {
    const r = await query(`SELECT [value] FROM dbo.Settings WHERE [key] = '${CONFIG_KEY}'`);
    cfg = (r.recordset.length && parse(r.recordset[0].value)) || {};
  } catch { cfg = {}; }
  if (!cfg.branches || typeof cfg.branches !== 'object') cfg.branches = {};
  cache = { at: Date.now(), cfg };
  return cfg;
}
async function writeConfig(cfg) {
  const value = JSON.stringify(cfg);
  const r = await query(`UPDATE dbo.Settings SET [value] = @value WHERE [key] = '${CONFIG_KEY}'`, { value });
  if (!r.rowsAffected[0]) await query(`INSERT INTO dbo.Settings ([key], [value]) VALUES ('${CONFIG_KEY}', @value)`, { value });
  cache = { at: Date.now(), cfg };
}
const envKey = () => String(env('EASYSLIP_API_KEY') || '').trim();
const keyOf = (cfg) => (cfg.key ? { key: cfg.key, source: 'db' } : envKey() ? { key: envKey(), source: 'env' } : { key: '', source: '' });
const branchCfg = (cfg, branchId) => {
  const id = String(branchId || '');
  const hit = Object.keys(cfg.branches).find(k => k.toLowerCase() === id.toLowerCase());
  return (hit && cfg.branches[hit]) || {};
};
const maxAgeOf = (cfg) => Math.min(24 * 60, Math.max(5, Number(cfg.maxAgeMin) || 30));

// หน้าลูกค้า: สาขานี้เปิดแนบสลิปไหม (มีคีย์ + เปิดสาขานี้ไว้)
export async function slipEnabledFor(branchId) {
  try {
    const cfg = await readConfig();
    return !!keyOf(cfg).key && branchCfg(cfg, branchId).enabled === true;
  } catch { return false; }
}

// ── เรียก EasySlip ──
// สำเร็จ: { ok: true, data } · ไม่สำเร็จ: { ok: false, status, code, message, network }
async function easySlip(method, path, key, body) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(BASE() + path, {
      method,
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal
    });
    const json = await res.json().catch(() => null);
    if (res.ok && json && json.success === true) return { ok: true, data: json.data || {} };
    const err = (json && json.error) || {};
    return { ok: false, status: res.status, code: String(err.code || ''), message: String(err.message || (json && json.message) || `HTTP ${res.status}`) };
  } catch (e) {
    return { ok: false, network: true, status: 0, code: e && e.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK', message: String((e && e.message) || e) };
  } finally {
    clearTimeout(timer);
  }
}

// ข้อผิดพลาดที่เป็นเพราะ "รูป/สลิป" (ลูกค้าแนบใหม่ได้) — อย่างอื่นถือว่าระบบตรวจใช้ไม่ได้ ให้พนักงานตรวจเอง
const SLIP_ERRORS = {
  SLIP_NOT_FOUND: 'ไม่พบรายการโอนจากสลิปนี้ (หรือไม่ใช่สลิปโอนเงิน)',
  INVALID_IMAGE: 'อ่านสลิปไม่ได้ กรุณาแนบรูปสลิปที่เห็น QR ชัด ๆ',
  INVALID_IMAGE_FORMAT: 'ไฟล์รูปไม่ถูกต้อง กรุณาแนบรูปสลิป (JPG/PNG)',
  INVALID_IMAGE_TYPE: 'ไฟล์รูปไม่ถูกต้อง กรุณาแนบรูปสลิป (JPG/PNG)',
  IMAGE_SIZE_TOO_LARGE: 'รูปใหญ่เกินไป กรุณาแนบรูปสลิปใหม่',
  SLIP_PENDING: 'ธนาคารยังไม่ยืนยันรายการนี้ รอสักครู่แล้วแนบใหม่'
};
const SYSTEM_ERRORS = {
  QUOTA_EXCEEDED: 'โควตา EasySlip หมด',
  INVALID_API_KEY: 'คีย์ EasySlip ไม่ถูกต้อง',
  MISSING_API_KEY: 'ยังไม่ได้ใส่คีย์ EasySlip',
  SERVICE_EXPIRED: 'แพ็กเกจ EasySlip หมดอายุ',
  BRANCH_INACTIVE: 'สาขาใน EasySlip ถูกปิดอยู่',
  IP_NOT_ALLOWED: 'IP ของเครื่อง API ไม่ได้รับอนุญาตใน EasySlip',
  RATE_LIMIT_EXCEEDED: 'ส่งตรวจถี่เกินไป',
  TIMEOUT: 'EasySlip ไม่ตอบ (เกิน 20 วินาที)',
  NETWORK: 'เครื่อง API ต่อ EasySlip ไม่ได้'
};
// รหัสที่ไม่รู้จัก (เช่น VALIDATION_ERROR) → ใส่ข้อความจาก EasySlip ด้วย พนักงาน/ผู้ดูแลเห็นที่การ์ดเลยว่าช่องไหนไม่ผ่าน
const systemReason = (r) => SYSTEM_ERRORS[r.code]
  || `EasySlip ตอบกลับผิดพลาด (${r.code || r.status || '-'}${r.message && r.message !== r.code ? ': ' + String(r.message).slice(0, 160) : ''})`;

// ผู้รับตามที่ธนาคารส่งมา (เก็บใน SlipChecks.Receiver ไว้ดูว่าเงินเข้าไหน — เช่น K SHOP จ่ายเป็นบิลให้บริษัท
// เลขร้านค้าไปอยู่ในช่องอ้างอิง ไม่ใช่เลขบัญชีผู้รับ) · ✔ = บัญชีที่ EasySlip จับคู่ได้
function receiverInfo(raw, matched) {
  const r = raw.receiver || {};
  const a = r.account || {};
  const num = (x) => (x && x.account ? `${x.type ? x.type + ' ' : ''}${x.account}` : '');
  const names = [a.name && a.name.th, a.name && a.name.en].map(v => String(v || '').trim()).filter(Boolean);
  return [
    matched ? `✔ ${matched.nameTh || matched.nameEn || ''} ${matched.bankNumber || ''}`.trim() : '',
    [...new Set(names)].join(' / '),
    num(a.bank), num(a.proxy),
    r.merchantId ? `ร้าน ${r.merchantId}` : '',
    ...['ref1', 'ref2', 'ref3'].map(k => (raw[k] ? `${k} ${raw[k]}` : ''))
  ].filter(Boolean).join(' · ');
}

// ── ตรวจผลจาก EasySlip ทีละข้อ ──
function judge(data, { total, acct, maxAgeMin, now = new Date() }) {
  const raw = data.rawSlip || {};
  const amount = Number(data.amountInSlip ?? (raw.amount && raw.amount.amount));
  const recv = raw.receiver || {};
  const recvAcct = recv.account || {};
  const matched = data.matchedAccount || null;
  const slipDate = raw.date ? new Date(raw.date) : null;
  const checks = { real: true, amount: true, account: true, fresh: true };
  const reasons = [];

  if (!Number.isFinite(amount) || Math.abs(amount - total) > 0.009 || data.isAmountMatched === false) {
    checks.amount = false;
    reasons.push(`ยอดโอน ฿${money(amount)} ไม่ตรงกับยอดชำระ ฿${money(total)}`);
  }
  if (!matched) {
    checks.account = false;
    reasons.push('สลิปนี้ไม่ได้โอนเข้าบัญชีของร้าน');
  } else if (acct) {
    // เลขท้ายบัญชี/พร้อมเพย์ของสาขานี้ (ตั้งในหลังบ้าน) — กันสลิปที่โอนเข้าบัญชีของอีกสาขา
    const cand = [matched.bankNumber, recvAcct.bank && recvAcct.bank.account, recvAcct.proxy && recvAcct.proxy.account].map(digits).filter(Boolean);
    if (!cand.some(d => d.endsWith(acct))) {
      checks.account = false;
      reasons.push('สลิปนี้โอนเข้าบัญชีอื่น ไม่ใช่บัญชีของสาขานี้');
    }
  }
  if (!slipDate || Number.isNaN(slipDate.getTime())) {
    checks.fresh = false;
    reasons.push('อ่านเวลาโอนจากสลิปไม่ได้');
  } else {
    const ageMin = (now.getTime() - slipDate.getTime()) / 60000;
    if (ageMin > maxAgeMin) { checks.fresh = false; reasons.push(`สลิปเก่าเกิน ${maxAgeMin} นาที (โอนเมื่อ ${hhmm(slipDate)})`); }
    else if (ageMin < -10) { checks.fresh = false; reasons.push('เวลาในสลิปไม่ถูกต้อง'); }
  }
  return {
    checks, reasons, amount: Number.isFinite(amount) ? amount : null,
    transRef: text(raw.transRef, 80) || null,
    slipDate: slipDate && !Number.isNaN(slipDate.getTime()) ? slipDate.toISOString() : null,
    senderName: text((raw.sender && raw.sender.account && raw.sender.account.name && (raw.sender.account.name.th || raw.sender.account.name.en)) || '', 200),
    senderBank: text((raw.sender && raw.sender.bank && (raw.sender.bank.short || raw.sender.bank.name)) || '', 60),
    receiver: text(receiverInfo(raw, matched), 200),
    isDuplicate: data.isDuplicate === true
  };
}

async function insertCheck(row) {
  const r = await query(
    `INSERT INTO dbo.SlipChecks (PaymentId, BranchId, TableNo, Expected, Amount, TransRef, SlipDate, SenderName, SenderBank, Receiver, Result, Reason, ImageType, ImageBytes, CreatedTh)
     OUTPUT INSERTED.Id
     VALUES (@PaymentId, @BranchId, @TableNo, @Expected, @Amount, @TransRef, @SlipDate, @SenderName, @SenderBank, @Receiver, @Result, @Reason, @ImageType, @ImageBytes, @CreatedTh)`,
    { Amount: null, TransRef: null, SlipDate: null, SenderName: null, SenderBank: null, Receiver: null, Reason: null,
      ...row, ImageBytes: typed(sql.VarBinary(sql.MAX), row.ImageBytes || null), CreatedTh: thaiTimeISO() });
  return r.recordset[0] && r.recordset[0].Id;
}
const setSlip = (id, slip) => query(`UPDATE dbo.KioskPayments SET slipJson = @j WHERE id = @id`, { id, j: JSON.stringify({ ...slip, reason: text(slip.reason, 300), at: thaiTimeISO() }) });

// ลบรูปสลิปเก่า (เก็บไว้ KEEP_IMAGE_DAYS วัน) — วันละครั้งพอ
let lastPrune = 0;
function pruneImages() {
  if (Date.now() - lastPrune < 6 * 3600 * 1000) return;
  lastPrune = Date.now();
  query(`UPDATE dbo.SlipChecks SET ImageBytes = NULL WHERE ImageBytes IS NOT NULL AND CreatedAt < DATEADD(day, -${KEEP_IMAGE_DAYS}, SYSUTCDATETIME())`).catch(() => {});
}

// แนบสลิปซ้ำกันพร้อม ๆ กัน (กดสองที) → ตรวจทีละครั้งต่อบิล
const inFlight = new Set();
// กันคนนอกยิงรัวจนโควตาหมด: ต่อเครื่อง (IP) 20 ครั้ง/ชม. · ต่อสาขา 60 ครั้ง/10 นาที
const hits = new Map();
function overLimit(k, max, windowMs) {
  const now = Date.now();
  const list = (hits.get(k) || []).filter(t => now - t < windowMs);
  if (list.length >= max) { hits.set(k, list); return true; }
  list.push(now); hits.set(k, list);
  if (hits.size > 5000) for (const [kk, v] of hits) if (!v.length || now - v[v.length - 1] > 3600 * 1000) hits.delete(kk);
  return false;
}

// ส่งรูปให้ EasySlip ตรวจ — ไม่รับรูปแบบคำขอ (VALIDATION_ERROR) → ลองอีกครั้งแบบเรียบที่สุด (base64 ล้วน ไม่มีหมายเหตุ)
async function verifyBank(key, { dataUrl, b64, total, remark }) {
  let r = await easySlip('POST', '/verify/bank', key, { base64: dataUrl, matchAmount: total, matchAccount: true, checkDuplicate: true, remark: text(remark, 255) });
  if (!r.ok && r.code === 'VALIDATION_ERROR') {
    console.error('[easyslip] VALIDATION_ERROR (try 1)', r.status, r.message);
    r = await easySlip('POST', '/verify/bank', key, { base64: b64, matchAmount: total, matchAccount: true, checkDuplicate: true });
  }
  return r;
}

// บันทึกผลตรวจ: ครั้งแรก = แถวใหม่ใน SlipChecks · ตรวจซ้ำอัตโนมัติ (รอธนาคาร) = อัปเดตแถวเดิม ไม่นับเป็นการแนบใหม่
async function recordCheck(checkId, base, fields) {
  if (!checkId) return insertCheck({ ...base, ...fields });
  await query(`UPDATE dbo.SlipChecks SET Amount = @Amount, TransRef = @TransRef, SlipDate = @SlipDate, SenderName = @SenderName, SenderBank = @SenderBank,
                 Receiver = @Receiver, Result = @Result, Reason = @Reason WHERE Id = @id`,
  { Amount: null, TransRef: null, SlipDate: null, SenderName: null, SenderBank: null, Receiver: null, Reason: null, ...fields, id: checkId });
  return checkId;
}

// ── สลิปที่ธนาคารยังไม่ยืนยัน (SLIP_PENDING เช่น กรุงไทยใช้ 5-7 นาที) → เครื่อง API ตรวจซ้ำเองเบื้องหลัง ──
// นาทีที่ 1, 2, 4, 6, 8, 10 หลังแนบ (รวม 6 ครั้ง) · ลูกค้าไม่ต้องแนบใหม่ · ผ่านเมื่อไหร่ออกบิล/ส่งครัวเองทันที
// ทำทีละบิล ไม่บล็อกงานอื่น · ระหว่างรอพนักงานกด "ได้รับเงินแล้ว" ได้ตลอด (ระบบหยุดตรวจเอง)
// เครื่อง API รีสตาร์ท → หน้าขายถามรายการรอตรวจ (getPendingKioskPayments) จะปลุกคิวตรวจซ้ำขึ้นมาใหม่จากข้อมูลในฐานข้อมูล
const RECHECK_AT_SEC = [60, 120, 240, 360, 480, 600];
const BANK_WAIT_REASON = 'รอธนาคารยืนยันรายการ — ระบบตรวจซ้ำให้อัตโนมัติ';
const recheckTimers = new Map();   // paymentId → timeout
function scheduleRecheck(id, atMs) {
  if (recheckTimers.has(id)) clearTimeout(recheckTimers.get(id));
  const t = setTimeout(() => { recheckTimers.delete(id); recheckSlip(id).catch(err => console.error('[easyslip] recheck', err && err.message)); },
    Math.max(1000, atMs - Date.now()));
  if (t.unref) t.unref();
  recheckTimers.set(id, t);
}
let lastResume = 0;
// ปลุกคิวตรวจซ้ำที่ค้างในฐานข้อมูล (เช่นหลังรีสตาร์ท) — เรียกจากรอบดึงรายการของหน้าขาย ไม่เกินนาทีละครั้ง
export async function resumeSlipRechecks() {
  if (Date.now() - lastResume < 60000) return;
  lastResume = Date.now();
  try {
    const rows = (await query(`SELECT TOP (50) id, slipJson FROM dbo.KioskPayments WHERE [status] = 'pending' AND slipJson LIKE '%"result":"waiting"%'`)).recordset;
    for (const r of rows) {
      if (recheckTimers.has(r.id) || inFlight.has(r.id)) continue;
      const sl = parse(r.slipJson) || {};
      scheduleRecheck(r.id, Number(sl.recheck && sl.recheck.next) || Date.now());
    }
  } catch { /* ยังไม่มีตาราง */ }
}
async function recheckSlip(id) {
  if (inFlight.has(id)) { scheduleRecheck(id, Date.now() + 15000); return; }
  const row = await findById(id);
  if (!row || row.status !== 'pending') return;            // พนักงานยืนยัน/ปฏิเสธไปแล้ว
  const sl = parse(row.slipJson) || {};
  if (sl.result !== 'waiting' || !sl.checkId || !sl.recheck) return;
  const cfg = await readConfig();
  const { key } = keyOf(cfg);
  if (!key || branchCfg(cfg, row.branchId).enabled !== true) return;
  const img = (await query(`SELECT ImageType, ImageBytes FROM dbo.SlipChecks WHERE Id = @id`, { id: sl.checkId })).recordset[0];
  if (!img || !img.ImageBytes) return;
  const total = Number(row.total) || 0;
  const b64 = Buffer.from(img.ImageBytes).toString('base64');
  inFlight.add(id);
  try {
    const r = await verifyBank(key, { dataUrl: `data:${img.ImageType || 'image/jpeg'};base64,${b64}`, b64, total, remark: `${row.branchId || ''} โต๊ะ ${row.tableNo || '-'} (ตรวจซ้ำ)` });
    const base = { PaymentId: id, BranchId: row.branchId || null, TableNo: row.tableNo || null, Expected: total };
    await settle({ id, row, r, base, cfg, total, checkId: sl.checkId, recheck: { ...sl.recheck, n: (Number(sl.recheck.n) || 0) + 1 } });
  } finally {
    inFlight.delete(id);
  }
}

// ผลจาก EasySlip → ตัดสิน/ออกบิล (ใช้ทั้งตอนลูกค้าแนบ และตอนระบบตรวจซ้ำเอง)
async function settle({ id, row, r, base, cfg, total, checkId, recheck }) {
  // ── ธนาคารยังไม่ยืนยันรายการ → ตรวจซ้ำเองตามรอบ ──
  // ระหว่างตรวจซ้ำ EasySlip/เน็ตสะดุดชั่วคราว (ไม่ใช่ปัญหาของสลิป) → นับเป็นรอบหนึ่งแล้วตรวจต่อ ไม่หยุดกลางทาง
  const transient = !!recheck && !r.ok && r.code !== 'SLIP_PENDING' && !SLIP_ERRORS[r.code];
  if (transient) console.error('[easyslip] recheck', r.status, r.code, r.message);
  if (!r.ok && (r.code === 'SLIP_PENDING' || transient)) {
    const started = Number(recheck && recheck.startedAt) || Date.now();
    const n = Number(recheck && recheck.n) || 0;
    // เกินช่วงรอ (เช่นเครื่อง API ปิดไปนาน) → ไม่ไล่ตรวจถี่ ๆ ให้พนักงานตรวจเลย
    const inWindow = Date.now() - started < (RECHECK_AT_SEC[RECHECK_AT_SEC.length - 1] + 120) * 1000;
    if (n < RECHECK_AT_SEC.length && inWindow) {
      const next = Math.max(started + RECHECK_AT_SEC[n] * 1000, Date.now() + 20000);
      const reason = n ? `${BANK_WAIT_REASON} (ตรวจแล้ว ${n}/${RECHECK_AT_SEC.length} ครั้ง)` : BANK_WAIT_REASON;
      const cid = await recordCheck(checkId, base, { Result: 'waiting', Reason: text(reason, 300) });
      await setSlip(id, { result: 'waiting', reason, checkId: cid, checks: null, recheck: { startedAt: started, n, max: RECHECK_AT_SEC.length, next } });
      scheduleRecheck(id, next);
      return { success: true, status: 'pending', slip: { result: 'waiting', reason, checks: null } };
    }
    // ครบ 10 นาทีแล้วธนาคารยังไม่ยืนยัน → ให้พนักงานตรวจเอง
    const reason = 'ธนาคารยังไม่ยืนยันรายการหลังรอ 10 นาที — พนักงานตรวจยอดในแอปธนาคาร';
    const cid = await recordCheck(checkId, base, { Result: 'error', Reason: reason });
    await setSlip(id, { result: 'error', reason, checkId: cid, checks: null });
    return { success: true, status: 'pending', slip: { result: 'error', reason: 'ธนาคารยังไม่ยืนยันรายการ พนักงานจะตรวจยอดให้', checks: null } };
  }

  // ── ตรวจไม่ได้ ──
  if (!r.ok) {
    const slipProblem = SLIP_ERRORS[r.code];
    const result = slipProblem ? 'failed' : 'error';
    const reason = slipProblem || systemReason(r);
    const cid = await recordCheck(checkId, base, { Result: result, Reason: text(reason, 300) });
    if (!slipProblem) console.error('[easyslip]', r.status, r.code, r.message);
    const slip = { result, reason, checkId: cid, checks: slipProblem ? { real: false } : null };
    await setSlip(id, slip);
    return { success: true, status: 'pending', slip: { result, reason: slipProblem ? reason : 'ตรวจสลิปอัตโนมัติไม่ได้ตอนนี้ พนักงานจะตรวจยอดให้', checks: slip.checks } };
  }

  // ── ได้ผลจาก EasySlip → ตรวจ 4 ข้อ ──
  // ตรวจซ้ำ: อายุสลิปนับถึงตอนลูกค้าแนบ (ธนาคารยืนยันช้าไม่ใช่ความผิดลูกค้า)
  const judgedAt = recheck && recheck.startedAt ? new Date(Number(recheck.startedAt)) : new Date();
  const j = judge(r.data, { total, acct: digits(branchCfg(cfg, row.branchId).acct), maxAgeMin: maxAgeOf(cfg), now: judgedAt });
  const info = { Amount: j.amount, TransRef: j.transRef, SlipDate: j.slipDate, SenderName: j.senderName || null, SenderBank: j.senderBank || null, Receiver: j.receiver || null };
  // สลิปซ้ำ: เคยผ่านไปแล้ว (บิลไหนก็ได้ทุกสาขา) หรือ EasySlip บอกว่าเคยตรวจแล้ว — ยกเว้นเป็นสลิปเดิมของบิลนี้เอง (แนบซ้ำ/ตรวจซ้ำ)
  if (j.transRef) {
    const used = (await query(`SELECT PaymentId FROM dbo.SlipRefs WHERE TransRef = @t`, { t: j.transRef })).recordset[0];
    // สลิปของบิลนี้เอง: เคยตรวจด้วยเลขอ้างอิงนี้ หรือเคยแนบแล้วธนาคารยังไม่ยืนยัน (ตอนนั้นยังไม่มีเลขอ้างอิง — EasySlip อาจนับว่าเคยตรวจแล้ว)
    const ours = !!recheck || (await query(
      `SELECT TOP (1) 1 AS x FROM dbo.SlipChecks WHERE PaymentId = @id AND (TransRef = @t OR [Result] = 'waiting' OR Reason LIKE N'%ธนาคารยังไม่ยืนยัน%' OR Reason LIKE N'รอธนาคาร%')`,
      { t: j.transRef, id })).recordset.length > 0;
    if ((used && used.PaymentId !== id) || (j.isDuplicate && !ours)) {
      j.checks.fresh = false;
      j.reasons.unshift('สลิปนี้ถูกใช้ชำระไปแล้ว');
    }
  } else {
    j.checks.real = false;
    j.reasons.unshift('อ่านเลขอ้างอิงจากสลิปไม่ได้');
  }

  if (j.reasons.length) {
    const reason = j.reasons.join(' · ');
    const cid = await recordCheck(checkId, base, { ...info, Result: 'failed', Reason: text(reason, 300) });
    const slip = { result: 'failed', reason, checkId: cid, amount: j.amount, checks: j.checks };
    await setSlip(id, slip);
    return { success: true, status: 'pending', slip: { result: 'failed', reason, checks: j.checks } };
  }

  // ── ผ่าน → จองเลขอ้างอิงสลิปก่อน (SlipRefs · primary key) แล้วออกบิล ──
  const cid = await recordCheck(checkId, base, { ...info, Result: 'passed', Reason: null });
  try {
    const ins = await query(`INSERT INTO dbo.SlipRefs (TransRef, PaymentId, CheckId) VALUES (@t, @id, @c)
                   ON CONFLICT (transref) DO NOTHING RETURNING TransRef`, { t: j.transRef, id, c: cid });
    if (!ins.recordset.length) {
      // มีเลขอ้างอิงนี้แล้ว — ของบิลเดียวกัน (กดซ้ำ) ผ่านได้ · ของบิลอื่น = สลิปซ้ำ
      const owner = (await query(`SELECT PaymentId FROM dbo.SlipRefs WHERE TransRef = @t`, { t: j.transRef })).recordset[0];
      if (!owner || String(owner.PaymentId) !== String(id)) throw new Error('duplicate key SlipRefs');
    }
  } catch (err) {
    // อีกบิลใช้สลิปเดียวกันผ่านไปพร้อม ๆ กัน (ชน primary key)
    if (!/PRIMARY KEY|duplicate key/i.test(String(err.message || err))) throw err;
    const reason = 'สลิปนี้ถูกใช้ชำระไปแล้ว';
    await query(`UPDATE dbo.SlipChecks SET Result = 'failed', Reason = @r WHERE Id = @c`, { c: cid, r: reason });
    await setSlip(id, { result: 'failed', reason, checkId: cid, checks: { ...j.checks, fresh: false } });
    return { success: true, status: 'pending', slip: { result: 'failed', reason, checks: { ...j.checks, fresh: false } } };
  }
  // พักใบครัวไว้ก่อนออกบิล — เครื่อง POS พิมพ์ใบเสร็จที่แคชเชียร์ก่อนแล้วปล่อย (releaseSlipKitchen) · ไม่มีเครื่องไหนเปิด = ปล่อยเองเมื่อครบเวลา
  // QR กลับบ้าน = ไม่มีใบเสร็จตอนนี้ (พิมพ์ตอนพนักงานกดชำระเรียบร้อย) → ใบครัวออกทันที ไม่ต้องพัก
  const takeawayQr = /"takeawayQr":true/.test(String((row && row.payloadJson) || ''));
  if (!takeawayQr) await query(`UPDATE dbo.KioskPayments SET holdUntil = DATEADD(second, ${HOLD_KITCHEN_SEC}, SYSUTCDATETIME()) WHERE id = @id`, { id }).catch(() => {});
  const done = await approveKioskPayment(id, AUTO_BY, 'เงินโอน (ตรวจสลิปอัตโนมัติ)', { skipTable: true });
  if (!done.success) {
    // ออกบิลไม่สำเร็จ → ปล่อยเลขอ้างอิงคืน (แนบสลิปเดิมใหม่ได้) และให้พนักงานกดยืนยันเอง
    const reason = `สลิปถูกต้อง แต่ออกบิลไม่สำเร็จ: ${done.error || '-'}`;
    await query(`UPDATE dbo.SlipChecks SET Result = 'error', Reason = @r WHERE Id = @c`, { c: cid, r: text(reason, 300) });
    await query(`DELETE FROM dbo.SlipRefs WHERE TransRef = @t AND PaymentId = @id`, { t: j.transRef, id });
    await setSlip(id, { result: 'error', reason, checkId: cid, amount: j.amount, checks: j.checks });
    return { success: true, status: 'pending', slip: { result: 'error', reason: 'สลิปถูกต้อง พนักงานกำลังยืนยันรายการให้', checks: j.checks } };
  }
  const orderNumber = (done.payment && done.payment.orderNumber) || '';
  await query(`UPDATE dbo.SlipChecks SET OrderNumber = @o WHERE Id = @c`, { c: cid, o: orderNumber });
  // บิลถูกพนักงานยืนยันไปก่อนแล้ว (already) ก็ถือว่าผ่าน — สลิปผูกกับบิลนี้แล้ว
  await setSlip(id, { result: 'passed', reason: '', checkId: cid, amount: j.amount, checks: j.checks });
  return { success: true, status: 'approved', orderNumber, slip: { result: 'passed', reason: '', checks: j.checks } };
}

// ── หน้าลูกค้า: แนบสลิป ──
// data: { sessionId, image: 'data:image/jpeg;base64,...' }
// ตอบ: { success, status: approved|pending, orderNumber?, slip: { result, reason, checks } }
export async function kioskVerifySlip(data) {
  const id = text(data.sessionId, 60);
  if (!id) return { success: false, error: 'ไม่มีรหัสรายการ' };
  const m = /^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/.exec(String(data.image || ''));
  if (!m) return { success: false, error: 'กรุณาแนบรูปสลิป (JPG/PNG)' };
  const bytes = Buffer.from(m[2], 'base64');
  if (!bytes.length) return { success: false, error: 'ไฟล์รูปว่าง' };
  if (bytes.length > MAX_IMAGE_BYTES) return { success: false, error: 'รูปใหญ่เกิน 4MB กรุณาแนบรูปสลิปใหม่' };

  const row = await findById(id);
  if (!row) return { success: false, error: 'ไม่พบรายการชำระเงิน กรุณากลับไปหน้าชำระเงินใหม่' };
  if (row.status === 'approved') return { success: true, status: 'approved', orderNumber: row.orderNumber || '' };
  if (row.status === 'approving') return { success: true, status: 'pending' };
  if (row.status === 'abandoned') return { success: false, error: 'รายการนี้ถูกยกเลิกแล้ว กรุณากลับไปหน้าชำระเงินใหม่' };
  const total = Number(row.total) || 0;
  if (!(total > 0)) return { success: false, error: 'บิลนี้ไม่ต้องโอนเงิน' };

  const cfg = await readConfig();
  const { key } = keyOf(cfg);
  if (!key || branchCfg(cfg, row.branchId).enabled !== true) return { success: false, disabled: true, error: 'สาขานี้ยังไม่ได้เปิดตรวจสลิปอัตโนมัติ — รอพนักงานยืนยันยอด' };

  if (inFlight.has(id)) return { success: false, busy: true, error: 'กำลังตรวจสลิปอยู่ รอสักครู่' };
  if ((data._ip && overLimit('ip:' + data._ip, 20, 3600 * 1000)) || overLimit('br:' + (row.branchId || ''), 60, 10 * 60 * 1000)) {
    return { success: false, tooMany: true, error: 'แนบสลิปถี่เกินไป กรุณารอพนักงานยืนยันยอด' };
  }
  inFlight.add(id);
  try {
    const tries = (await query(`SELECT COUNT(*) AS n FROM dbo.SlipChecks WHERE PaymentId = @id`, { id })).recordset[0].n;
    if (tries >= MAX_TRIES) return { success: false, tooMany: true, error: `แนบสลิปครบ ${MAX_TRIES} ครั้งแล้ว กรุณาเรียกพนักงาน` };
    pruneImages();

    // แนบสลิป = แจ้งว่าโอนแล้ว → การ์ดที่หน้าขายขึ้น "แจ้งโอนแล้ว" ระหว่างตรวจ (ถูกปฏิเสธไปก่อนหน้า = แจ้งใหม่)
    await query(`UPDATE dbo.KioskPayments SET [status] = 'pending', respondedAt = NULL, respondedBy = NULL
                  WHERE id = @id AND [status] IN ('awaiting', 'rejected')`, { id });

    const base = { PaymentId: id, BranchId: row.branchId || null, TableNo: row.tableNo || null, Expected: total, ImageType: m[1].replace('jpg', 'jpeg'), ImageBytes: bytes };
    const r = await verifyBank(key, { dataUrl: String(data.image), b64: m[2].replace(/\s+/g, ''), total, remark: `${row.branchId || ''} โต๊ะ ${row.tableNo || '-'}` });
    return await settle({ id, row, r, base, cfg, total, checkId: null, recheck: null });
  } finally {
    inFlight.delete(id);
  }
}

// ── หน้าขาย: รูปสลิปของการ์ด (ต้องล็อกอิน) · พนักงานสาขาเห็นเฉพาะสาขาตัวเอง ──
export async function getSlipImage(params, user) {
  const checkId = Number(params.id);
  if (!Number.isInteger(checkId) || checkId <= 0) return { success: false, error: 'ไม่พบรูปสลิป' };
  const r = (await query(`SELECT BranchId, ImageType, ImageBytes FROM dbo.SlipChecks WHERE Id = @id`, { id: checkId })).recordset[0];
  if (!r || !r.ImageBytes) return { success: false, error: 'ไม่พบรูปสลิป (เก่าเกิน ' + KEEP_IMAGE_DAYS + ' วันจะถูกลบ)' };
  if (params.branch && r.BranchId && String(params.branch).toLowerCase() !== String(r.BranchId).toLowerCase()) return { success: false, error: 'ไม่พบรูปสลิป' };
  return { success: true, dataUrl: `data:${r.ImageType || 'image/jpeg'};base64,${Buffer.from(r.ImageBytes).toString('base64')}` };
}

// ── หลังบ้าน: รายการสลิปที่ตรวจของวันที่เลือก ──
export async function getSlipChecks(params) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(params.date || '')) ? String(params.date) : thaiTimeISO().slice(0, 10);
  const branch = text(params.branch, 60);
  try {
    const r = await query(
      `SELECT TOP (500) Id, PaymentId, BranchId, TableNo, Expected, Amount, TransRef, SlipDate, SenderName, SenderBank, Receiver, Result, Reason, OrderNumber, CreatedTh,
              CASE WHEN ImageBytes IS NULL THEN 0 ELSE 1 END AS HasImage
         FROM dbo.SlipChecks WHERE LEFT(CreatedTh, 10) = @day ${branch ? 'AND BranchId = @branch' : ''} ORDER BY Id DESC`, { day, branch });
    return { success: true, date: day, checks: r.recordset };
  } catch (err) {
    return { success: false, error: 'ยังไม่มีตารางตรวจสลิป — รัน update-api.bat (' + err.message + ')' };
  }
}

// ── หน้าพนักงาน > เพิ่มเติม > สถานะสลิปโอนเงิน: สลิปของวันนี้ 1 แถวต่อ 1 การชำระ (สลิปล่าสุด) + เลขที่บิล ──
//   kind: passed | waiting (ธนาคารยังไม่ยืนยัน ระบบตรวจซ้ำอยู่) | failed | error
//   pay:  สถานะการชำระ approved (ออกบิลแล้ว) | pending (รอพนักงาน) | rejected | abandoned
export async function getSlipStatus(params) {
  const day = thaiTimeISO().slice(0, 10);
  const branch = text(params.branch, 60);
  let rows;
  try {
    rows = (await query(
      `SELECT TOP (300) c.Id, c.PaymentId, c.TableNo, c.Expected, c.Amount, c.SenderName, c.SenderBank, c.Result, c.Reason, c.OrderNumber, c.CreatedTh,
              CASE WHEN c.ImageBytes IS NULL THEN 0 ELSE 1 END AS HasImage, n.Tries,
              p.[status] AS PayStatus, p.orderNumber AS PayOrder, p.respondedBy, p.respondedAt, p.dining, p.slipJson, p.total
         FROM dbo.SlipChecks c
         JOIN (SELECT PaymentId, MAX(Id) AS LastId, COUNT(*) AS Tries FROM dbo.SlipChecks
                WHERE CreatedAt >= @from AND LEFT(CreatedTh, 10) = @day ${branch ? 'AND BranchId = @branch' : ''} GROUP BY PaymentId) n ON n.LastId = c.Id
         LEFT JOIN dbo.KioskPayments p ON p.id = c.PaymentId
        ORDER BY c.Id DESC`, { day, branch, from: new Date(new Date(day + 'T00:00:00+07:00').getTime() - 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ') })).recordset;
  } catch (err) {
    return { success: false, error: 'ยังไม่มีตารางตรวจสลิป — รัน update-api.bat (' + err.message + ')' };
  }
  // วิธีชำระของบิลที่ออกแล้ว (เงินสด / โอน) จากบิลจริง
  const nos = [...new Set(rows.map(r => r.PayOrder || r.OrderNumber).filter(Boolean))].slice(0, 300);
  const methods = {};
  if (nos.length) {
    try {
      const ps = {}; nos.forEach((no, i) => { ps['o' + i] = no; });
      const r = await query(`SELECT orderNumber, paymentMethod FROM dbo.PaymentSummary WHERE orderNumber IN (${nos.map((_, i) => '@o' + i).join(',')})`, ps);
      for (const m of r.recordset) methods[m.orderNumber] = m.paymentMethod || '';
    } catch { /* ไม่มีวิธีชำระก็แสดงต่อได้ */ }
  }
  const slips = rows.map(r => {
    const sl = parse(r.slipJson) || {};
    const pay = r.PayStatus || '';
    let kind = ['passed', 'failed', 'error', 'waiting'].includes(r.Result) ? r.Result : 'error';
    let recheck = null;
    let reason = r.Reason || '';
    if (kind === 'waiting') {
      if (pay === 'pending' && sl.result === 'waiting' && sl.recheck) recheck = { n: Number(sl.recheck.n) || 0, max: Number(sl.recheck.max) || RECHECK_AT_SEC.length, next: Number(sl.recheck.next) || 0 };
      else { kind = 'error'; reason = 'ธนาคารยังไม่ยืนยันรายการ (หยุดตรวจซ้ำแล้ว)'; }   // พนักงานยืนยัน/ปฏิเสธไปก่อน
    }
    const orderNumber = (pay === 'approved' && r.PayOrder) || r.OrderNumber || '';
    return {
      id: r.Id, paymentId: r.PaymentId, tableNo: r.TableNo || '', dining: r.dining || '',
      at: r.CreatedTh || '', expected: Number(r.Expected) || Number(r.total) || 0, amount: r.Amount == null ? null : Number(r.Amount),
      senderName: r.SenderName || '', senderBank: r.SenderBank || '', reason,
      kind, recheck, tries: Number(r.Tries) || 1, hasImage: !!r.HasImage,
      pay, orderNumber, paymentMethod: orderNumber ? (methods[orderNumber] || '') : '',
      by: pay === 'approved' && r.respondedBy && r.respondedBy !== AUTO_BY ? r.respondedBy : '',
    };
  });
  return { success: true, date: day, slips };
}

// ── หลังบ้าน (แอดมินสำนักงานใหญ่): ค่าตั้ง ──
export async function getEasySlipConfig() {
  const cfg = await readConfig(true);
  const k = keyOf(cfg);
  const branches = (await query(`SELECT id, name FROM dbo.Branches ORDER BY id`)).recordset.map(b => {
    const c = branchCfg(cfg, b.id);
    return { id: String(b.id).trim(), name: b.name || String(b.id), enabled: c.enabled === true, acct: c.acct || '' };
  });
  return { success: true, hasKey: !!k.key, source: k.source, tail: tail(k.key), savedAt: cfg.savedAt || null, savedBy: cfg.savedBy || '',
    maxAgeMin: maxAgeOf(cfg), branches, maxTries: MAX_TRIES, keepDays: KEEP_IMAGE_DAYS };
}

// data: { key?, removeKey?, maxAgeMin?, branches?: [{ id, enabled, acct }] } · คีย์ใหม่ต้องเรียก EasySlip ผ่านก่อนจึงบันทึก
export async function saveEasySlipConfig(data, user) {
  const cfg = { ...(await readConfig(true)) };
  const newKey = String(data.key || '').trim().replace(/\s+/g, '');
  let info = null;
  if (newKey) {
    if (newKey.length < 16 || newKey.length > 300) return { success: false, error: 'คีย์ไม่ถูกรูปแบบ — คัดลอกจากหน้า EasySlip ให้ครบ' };
    const r = await easySlip('GET', '/info', newKey);
    if (!r.ok) return { success: false, error: `ใช้คีย์นี้ไม่ได้: ${systemReason(r)}` };
    info = r.data;
    cfg.key = newKey; cfg.tail = tail(newKey); cfg.savedAt = new Date().toISOString();
    cfg.savedBy = text(user && (user.username || user.uid), 120);
  } else if (data.removeKey === true) {
    delete cfg.key; delete cfg.tail;
  }
  if (data.maxAgeMin != null) cfg.maxAgeMin = Math.min(24 * 60, Math.max(5, Math.round(Number(data.maxAgeMin) || 30)));
  if (Array.isArray(data.branches)) {
    const next = {};
    for (const b of data.branches) {
      const id = text(b && b.id, 60);
      if (!id) continue;
      const acct = digits(b.acct).slice(-6);
      next[id] = { enabled: b.enabled === true, ...(acct ? { acct } : {}) };
    }
    cfg.branches = next;
  }
  await writeConfig(cfg);
  return { success: true, ...(info ? { info: quotaOf(info) } : {}), config: await getEasySlipConfig() };
}

const quotaOf = (d) => {
  const app = (d && d.application) || {};
  const q = app.quota || {};
  return { app: app.name || '', branch: (d && d.branch && d.branch.name) || '', used: Number(q.used) || 0, max: q.max == null ? null : Number(q.max),
    remaining: q.remaining == null ? null : Number(q.remaining), expiresAt: (app.autoRenew && app.autoRenew.expiresAt) || null, credit: d && d.account ? Number(d.account.credit) || 0 : null };
};

// ทดสอบคีย์ที่บันทึกไว้ + ดูโควตาที่เหลือ (ไม่เสียโควตา)
export async function testEasySlip() {
  const cfg = await readConfig(true);
  const { key } = keyOf(cfg);
  if (!key) return { success: false, error: 'ยังไม่ได้ใส่คีย์ EasySlip' };
  const r = await easySlip('GET', '/info', key);
  if (!r.ok) return { success: false, error: systemReason(r) };
  return { success: true, info: quotaOf(r.data) };
}

// หน้าขาย: พิมพ์ใบเสร็จเสร็จแล้ว (หรือพิมพ์ไม่ได้) → ปล่อยใบครัวให้ Print Server พิมพ์ได้เลย ไม่ต้องรอครบเวลา
export async function releaseSlipKitchen(data) {
  const id = text(data.id, 60);
  if (!id) return { success: false, error: 'ไม่ได้ระบุรายการ' };
  await query(`UPDATE dbo.KioskPayments SET holdUntil = NULL WHERE id = @id`, { id });
  return { success: true };
}

// หน้าขาย: เครื่องแรกที่เห็นบิลที่สลิปผ่านอัตโนมัติ จองสิทธิ์พิมพ์ใบเสร็จ + ใบครัว (เครื่องอื่นได้ false)
export async function claimSlipKitchen(data) {
  const id = text(data.id, 60);
  const by = text(data.by || data._ip || 'pos', 120) || 'pos';
  if (!id) return { success: false, error: 'ไม่ได้ระบุรายการ' };
  // Print Server ของสาขาพิมพ์ใบเสร็จ + ใบครัวเองอยู่ (รุ่น 1.19+) → หน้าขายไม่ต้องพิมพ์
  const row = await findById(id);
  if (row && receiptAutoPrintActive(row.branchId)) return { success: true, claimed: false, printServer: true };
  const r = await query(`UPDATE dbo.KioskPayments SET kitchenBy = @by WHERE id = @id AND [status] = 'approved' AND respondedBy = @auto AND kitchenBy IS NULL`,
    { id, by, auto: AUTO_BY });
  return { success: true, claimed: !!r.rowsAffected[0] };
}
