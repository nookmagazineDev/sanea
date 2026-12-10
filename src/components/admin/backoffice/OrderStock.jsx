// หลังบ้าน > สต๊อก — แบบเชื่อมระบบเบิกของ (เว็บระบบเบิกของภายนอก — ปิดอยู่ใน GolfPlanet)
//   OrderStockCount: รายการสินค้าจากระบบเบิกของ · กรอกคงเหลือเอง · ขอเบิกปัดขึ้นตามหน่วยเบิก · ส่งใบเบิกเข้าระบบเบิกของ
//   OrderHistory:    ใบเบิกของร้านย้อนหลัง 60 วันจากระบบเบิกของ (สถานะรับของมาจากระบบของคลัง)
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHead, Notice, NumInput } from './shared';
import { apiGet, apiPost, fmt, thaiToday, addDays, thDate } from './util';

const VEG = /ผัก/;   // ผัก/ห้องผักแยกเป็นใบของตัวเอง (กติกาเดียวกับเว็บเบิกของ)
const roundUp = (q, step) => (step > 0 ? Math.ceil(Math.round(q / step * 1e6) / 1e6) * step : q);
const ddmm = (ts) => (ts ? ts.slice(5, 10).split('-').reverse().join('/') : '');

export function OrderStockCount({ sheet, branchName, picker, userName, onReload, canEditPar = false, branch = '' }) {
  const [staff, setStaff] = useState(userName);
  const [deldate, setDeldate] = useState(addDays(thaiToday(), 1));
  const [counts, setCounts] = useState({});
  const [reqs, setReqs] = useState({});
  const [search, setSearch] = useState('');
  const [cat, setCat] = useState('');
  const [msg, setMsg] = useState('');
  const [results, setResults] = useState(null);
  const [saving, setSaving] = useState(false);
  const [info, setInfo] = useState({});          // code -> ข้อความใต้ช่องขอเบิกจากการคำนวณ
  const [parEdit, setParEdit] = useState(false); // โหมดแก้ค่าเติมเต็ม (ผู้จัดการ/แอดมิน)
  const [parDraft, setParDraft] = useState({});

  const items = sheet.items;
  const parCount = items.filter(i => i.par > 0).length;
  const cats = useMemo(() => {
    const m = new Map();
    for (const i of items) if (i.category) m.set(i.category, (m.get(i.category) || 0) + 1);
    return [...m];
  }, [items]);
  const filled = (id) => counts[id] !== undefined && counts[id] !== '';
  const shown = items.filter(i => (cat === '__filled' ? filled(i.code) || Number(reqs[i.code]) > 0
    : cat === '__par' ? i.par > 0 : cat === '__need' ? Number(reqs[i.code]) > 0 : !cat || i.category === cat)
    && (!search || (i.code + i.name).toLowerCase().includes(search.toLowerCase())));
  const reqLines = items.filter(i => Number(reqs[i.code]) > 0).map(i => ({ ...i, qty: roundUp(Number(reqs[i.code]), i.requestUnit) }));
  const vegCount = reqLines.filter(i => VEG.test(i.category)).length;
  const filledCount = Object.keys(counts).filter(filled).length;

  // ── คำนวณยอดเบิกแบบเติมเต็มสต๊อก: ยอดเบิก = ค่าเติมเต็ม − คงเหลือ (กรอกวันนี้ ไม่กรอก = ยอดนับครั้งก่อน) ปัดขึ้นตามหน่วยเบิก ──
  const calc = () => {
    const nextReq = { ...reqs }; const nextInfo = {};
    let filledN = 0; let enough = 0; let never = 0; let usedLast = 0;
    for (const i of items) {
      if (!(i.par > 0)) continue;
      const have = filled(i.code) ? Number(counts[i.code]) : i.lastCount ? i.lastCount.qty : null;
      if (have === null) { nextInfo[i.code] = { text: 'ยังไม่เคยนับ', warn: true }; never++; continue; }
      const fromLast = !filled(i.code);
      if (fromLast) usedLast++;
      const need = Math.round((i.par - have) * 1000) / 1000;
      if (need <= 0) { delete nextReq[i.code]; nextInfo[i.code] = { text: 'พอแล้ว' + (fromLast ? ' · ใช้ยอดนับครั้งก่อน' : '') }; enough++; continue; }
      const q = roundUp(need, i.requestUnit);
      nextReq[i.code] = String(q);
      nextInfo[i.code] = { text: `ขาด ${fmt(need)}${q !== need ? ` → ปัด ${fmt(q)}` : ''}${fromLast ? ' · ใช้ยอดนับครั้งก่อน' : ''}` };
      filledN++;
    }
    setReqs(nextReq); setInfo(nextInfo);
    if (!parCount) { setMsg('❌ ยังไม่ได้ตั้งค่าเติมเต็มเลย — กด "ตั้งค่าเติมเต็ม" ก่อน'); return; }
    setMsg(`คำนวณยอดเบิก ${filledN} รายการ · พอแล้ว ${enough}` + (never ? ` · ข้าม ${never} รายการที่ยังไม่เคยนับ` : '') + (usedLast ? ` · ใช้ยอดนับครั้งก่อน ${usedLast} รายการ` : '') + ' — แก้ได้ก่อนส่ง');
    if (filledN) setCat('__need');
  };
  const clearReqs = () => { setReqs({}); setInfo({}); setMsg(''); };

  const startParEdit = () => { setParDraft(Object.fromEntries(items.filter(i => i.par > 0).map(i => [i.code, String(i.par)]))); setParEdit(true); };
  const saveParEdit = async () => {
    const changed = items.filter(i => String(i.par > 0 ? i.par : '') !== String(parDraft[i.code] ?? ''))
      .map(i => ({ code: i.code, par: parDraft[i.code] ?? '' }));
    if (!changed.length) { setParEdit(false); return; }
    setSaving(true);
    try {
      const r = await apiPost('saveOrderPar', { branchId: branch, staff: staff || userName, pars: changed });
      setMsg(`✅ บันทึกค่าเติมเต็ม ${r.saved} รายการ` + (r.removed ? ` · ลบ ${r.removed} รายการ` : ''));
      setParEdit(false); onReload();
    } catch (e) { setMsg('❌ ' + e.message); }
    setSaving(false);
  };

  // บันทึกยอดนับอย่างเดียว (ไม่ส่งใบเบิก)
  const saveCounts = async () => {
    if (!staff.trim()) { setMsg('❌ กรุณาใส่ชื่อพนักงานที่นับสต๊อก'); return; }
    if (!filledCount) { setMsg('❌ ยังไม่ได้กรอกยอดคงเหลือ'); return; }
    setSaving(true); setResults(null);
    try {
      const r = await apiPost('saveOrderCount', {
        staff: staff.trim(), deldate,
        items: Object.keys(counts).filter(filled).map(code => ({ code, count: counts[code], request: '' }))
      });
      setMsg(`✅ บันทึกยอดนับ ${r.counted} รายการ`);
      setCounts({});
      onReload();
    } catch (e) { setMsg('❌ ' + e.message); }
    setSaving(false);
  };

  // ── ส่งใบเบิก (แบบปุ่ม "สั่งของ" ของ branch): พรีวิวรายการ แยกใบตามหมวด → ยืนยัน → ได้เลขที่ใบเบิก ──
  const [orderOpen, setOrderOpen] = useState(false);
  const [orderRes, setOrderRes] = useState(null);   // { ok, results, message }
  const orderGroups = useMemo(() => {
    const gen = reqLines.filter(i => !VEG.test(i.category)); const veg = reqLines.filter(i => VEG.test(i.category));
    return [['ใบเบิกทั่วไป', gen], ['ใบเบิก ผัก', veg]].filter(([, l]) => l.length);
  }, [reqLines]);
  // หลังส่งสำเร็จ ยอดขอเบิกถูกล้าง — หน้าต่างยังแสดงรายการที่เพิ่งส่ง
  const shownGroups = orderRes && orderRes.groups ? orderRes.groups : orderGroups;
  const shownTotal = orderRes && orderRes.groups ? orderRes.total : reqLines.length;
  const openOrder = () => {
    setOrderRes(null);
    if (!reqLines.length) { setMsg('❌ ยังไม่มีรายการขอเบิก — กรอกช่อง "ขอเบิก" หรือกด "คำนวณยอดเบิก" ก่อน'); return; }
    setOrderOpen(true);
  };
  const sendOrder = async () => {
    if (!staff.trim()) { setOrderRes({ ok: false, message: 'กรุณาใส่ชื่อพนักงานที่นับสต๊อก' }); return; }
    if (!deldate) { setOrderRes({ ok: false, message: 'กรุณาเลือกวันที่รับสินค้า' }); return; }
    setSaving(true); setOrderRes(null);
    try {
      // ยอดนับที่กรอกไว้ บันทึกไปพร้อมกัน (จะได้ไม่หาย)
      const ids = new Set([...Object.keys(counts).filter(filled), ...reqLines.map(i => i.code)]);
      const r = await apiPost('saveOrderCount', {
        staff: staff.trim(), deldate,
        items: [...ids].map(code => ({ code, count: counts[code] ?? '', request: reqs[code] ?? '' }))
      });
      const ok = !!(r.sent && r.status === 'success');
      setOrderRes({ ok, results: r.results || [], message: r.message || '', counted: r.counted, groups: orderGroups, total: reqLines.length });
      setResults(r.results || null);
      setMsg(`${ok ? '✅' : '⚠️'} ${r.message || 'ส่งใบเบิกแล้ว'}${r.counted ? ` · บันทึกยอดนับ ${r.counted} รายการ` : ''}`);
      setCounts({});
      if (ok) { setReqs({}); setInfo({}); }
      onReload();
    } catch (e) { setOrderRes({ ok: false, message: e.message }); }
    setSaving(false);
  };

  return (
    <div className="bo-page">
      <div className="bo-notice good" style={{ display: 'block' }}>🔗 เชื่อมระบบเบิกของแล้ว · สาขานี้ = <b>&nbsp;{sheet.shopCode}&nbsp;</b> ในระบบเบิกของ · สินค้า {items.length} รายการ{sheet.itemsBranch ? ` (ตามชีท item ของ ${sheet.itemsBranch})` : ''}</div>
      <PageHead icon="📋" title="นับสต๊อกและขอเบิกสินค้า" sub={`สาขา: ${branchName || '-'} → ส่งใบเบิกในนาม ${sheet.shopCode} ไปคลังกลาง`}>
        {picker}
        {canEditPar && !parEdit && <button type="button" className="bo-btn ghost" onClick={startParEdit}>✏️ ตั้งค่าเติมเต็ม</button>}
        {parEdit && <>
          <button type="button" className="bo-btn ghost" onClick={() => setParEdit(false)} disabled={saving}>ยกเลิก</button>
          <button type="button" className="bo-btn green" onClick={saveParEdit} disabled={saving}>💾 บันทึกค่าเติมเต็ม</button>
        </>}
        <button type="button" className="bo-btn ghost" onClick={onReload}>🔄 อัปเดต</button>
        <button type="button" className="bo-btn" onClick={saveCounts} disabled={saving || parEdit}>💾 บันทึกยอดนับ{filledCount ? ` (${filledCount})` : ''}</button>
      </PageHead>
      <Notice msg={msg} onClose={() => { setMsg(''); setResults(null); }} />
      {results && results.length > 0 && (
        <div className="bo-card bo-row">{results.map((r, i) => (
          <span key={i} className={`bo-pill ${r.ok ? 'ok' : 'out'}`}>{r.label}: {r.ok ? `เลขที่ ${r.no} · ${r.count} รายการ` : `ไม่สำเร็จ — ${r.message}`}</span>
        ))}</div>
      )}

      <div className="bo-card">
        <div className="bo-row">
          <span className="bo-label">👤 พนักงานนับสต๊อก *</span>
          <input className="bo-input" value={staff} onChange={e => setStaff(e.target.value)} placeholder="ชื่อพนักงาน" />
          <span className="bo-label">📅 วันที่รับสินค้า *</span>
          <input type="date" className="bo-input" value={deldate} min={thaiToday()} max={addDays(thaiToday(), 30)} onChange={e => setDeldate(e.target.value)} />
          <button type="button" className="bo-btn sky" onClick={openOrder} disabled={saving || parEdit}>📤 ส่งใบเบิก{reqLines.length ? ` (${reqLines.length})` : ''}</button>
          <span style={{ flex: 1 }} />
          <input className="bo-input" value={search} onChange={e => setSearch(e.target.value)} placeholder="🔍 ค้นหารหัส / ชื่อสินค้า" />
        </div>
        <div className="bo-tabs" style={{ marginTop: 10 }}>
          <button type="button" className={!cat ? 'on' : ''} onClick={() => setCat('')}>ทั้งหมด {items.length}</button>
          <button type="button" className={cat === '__par' ? 'on' : ''} onClick={() => setCat('__par')}>มีค่าเติมเต็ม {parCount}</button>
          <button type="button" className={cat === '__need' ? 'on' : ''} onClick={() => setCat('__need')}>ต้องเบิก {reqLines.length}</button>
          <button type="button" className={cat === '__filled' ? 'on' : ''} onClick={() => setCat('__filled')}>กรอกแล้ว {new Set([...Object.keys(counts).filter(filled), ...reqLines.map(i => i.code)]).size}</button>
          {cats.map(([c, n]) => <button key={c} type="button" className={cat === c ? 'on' : ''} onClick={() => setCat(c)}>{c} {n}</button>)}
        </div>
      </div>

      <div className="bo-card bo-calc">
        <div className="bo-row">
          <span>🧮 คำนวณยอดเบิกอัตโนมัติ (แบบเติมเต็มสต๊อก)</span>
          <button type="button" className="bo-btn orange" onClick={calc} disabled={parEdit}>คำนวณยอดเบิก</button>
          <button type="button" className="bo-btn ghost" onClick={clearReqs}>ล้างยอดเบิก</button>
          <span className="bo-label" style={{ marginLeft: 'auto' }}>ตั้งค่าเติมเต็มแล้ว {parCount} รายการ</span>
        </div>
        <div className="bo-note">ยอดเบิก = <b style={{ color: '#a21caf' }}>ค่าเติมเต็ม</b> − คงเหลือ (ที่กรอกวันนี้ ถ้าไม่ได้กรอกใช้ยอดนับครั้งก่อน) ปัดขึ้นตาม "เบิกทีละ" · คงเหลือถึงค่าเติมเต็มแล้ว = ไม่เบิก · ไม่เคยนับเลย = ข้าม · แก้ยอดเบิกเองได้ก่อนส่ง</div>
      </div>

      <div className="bo-card" style={{ padding: 6 }}>
        {!items.length ? <div className="bo-empty">ระบบเบิกของยังไม่มีสินค้าที่ร้านนี้เบิกได้ — ติดต่อผู้ดูแลระบบเบิกของ</div> : (
          <div className="bo-table-wrap"><table className="bo-table">
            <thead><tr><th>รหัส</th><th>ชื่อสินค้า</th><th>หมวด</th><th>หน่วย</th><th className="c">เบิกทีละ</th><th className="c">ค่าเติมเต็ม</th><th className="r">นับครั้งก่อน</th><th className="c">กรอกคงเหลือ</th><th className="c">ขอเบิก</th></tr></thead>
            <tbody>{shown.map(i => {
              const q = Number(reqs[i.code]);
              const rounded = q > 0 ? roundUp(q, i.requestUnit) : 0;
              return (
                <tr key={i.code} style={q > 0 ? { background: '#fdf2f4' } : undefined}>
                  <td>{i.code}</td><td><b>{i.name}</b></td><td>{i.category || '-'}</td><td>{i.unit}</td>
                  <td className="c">{i.requestUnit > 1 ? fmt(i.requestUnit) : '1'}</td>
                  <td className="c">{parEdit
                    ? <NumInput value={parDraft[i.code] ?? ''} placeholder="-" className="par" onChange={v => setParDraft(d => ({ ...d, [i.code]: v }))} aria-label={`ค่าเติมเต็ม ${i.name}`} />
                    : canEditPar
                      // แตะช่องค่าเติมเต็มเพื่อเริ่มตั้งค่าได้เลย (ไม่ต้องหาปุ่มด้านบน)
                      ? <button type="button" className="bo-par-cell" title="แตะเพื่อตั้งค่าเติมเต็ม" onClick={startParEdit}>{i.par > 0 ? <span className="bo-par">{fmt(i.par)}</span> : <span className="bo-mut">ตั้งค่า</span>}</button>
                      : i.par > 0 ? <span className="bo-par">{fmt(i.par)}</span> : <span className="bo-mut">-</span>}</td>
                  <td className="r">{i.lastCount ? <>{fmt(i.lastCount.qty)}<span className="bo-mut">{ddmm(i.lastCount.at)} · {i.lastCount.staff}</span></> : '-'}</td>
                  <td className="c"><NumInput value={counts[i.code] ?? ''} placeholder="จำนวน" className={filled(i.code) ? 'filled' : ''}
                    onChange={v => setCounts(c => ({ ...c, [i.code]: v }))} aria-label={`คงเหลือ ${i.name}`} /></td>
                  <td className="c"><NumInput value={reqs[i.code] ?? ''} placeholder="-" className={`req ${q > 0 ? 'filled' : ''}`}
                    onChange={v => setReqs(r => ({ ...r, [i.code]: v }))} aria-label={`ขอเบิก ${i.name}`} />
                    {rounded !== q && q > 0 && <span className="bo-mut">ส่ง {fmt(rounded)}</span>}
                    {info[i.code] && <span className="bo-mut" style={info[i.code].warn ? { color: '#8e0b20', fontWeight: 800 } : undefined}>{info[i.code].text}</span>}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </div>
      <div className="bo-card bo-row">
        <b>สรุปก่อนส่ง:</b> กรอกคงเหลือ {filledCount} รายการ · ขอเบิก {reqLines.length} รายการ
        {reqLines.length > 0 && <>
          {reqLines.length - vegCount > 0 && <span className="bo-pill low">ใบเบิกทั่วไป {reqLines.length - vegCount} รายการ</span>}
          {vegCount > 0 && <span className="bo-pill ok">ใบเบิก ผัก {vegCount} รายการ</span>}
        </>}
        <span style={{ flex: 1 }} />
        <button type="button" className="bo-btn" onClick={saveCounts} disabled={saving || parEdit}>💾 บันทึกยอดนับ</button>
        <button type="button" className="bo-btn sky" onClick={openOrder} disabled={saving || parEdit}>📤 ส่งใบเบิก{reqLines.length ? ` (${reqLines.length})` : ''}</button>
      </div>
      <div className="bo-note">ผัก/ห้องผักแยกเป็นใบของตัวเองตามกติกาเดิมของระบบเบิกของ · ยอดนับเก็บใน POS ไว้ดู "นับครั้งก่อน" · "ส่งใบเบิก" บันทึกยอดนับที่กรอกไปพร้อมกัน · ส่งไม่ผ่าน จำนวนขอเบิกยังค้างอยู่ กดส่งซ้ำได้</div>
      {orderOpen && (
        <div className="bo-modal-back" onClick={() => !saving && setOrderOpen(false)}>
          <div className="bo-modal bo-order-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label="ส่งใบเบิก">
            <div className="bo-order-head">
              <div><b>📤 สั่งของ (ส่งใบเบิก)</b>
                <small>ในนาม {sheet.shopCode} · {shownTotal} รายการ{shownGroups.length > 1 ? ` · แยกเป็น ${shownGroups.length} ใบ` : ''}</small></div>
              <button type="button" onClick={() => !saving && setOrderOpen(false)} aria-label="ปิด">✕</button>
            </div>
            <div className="bo-order-body">
              {shownGroups.map(([label, list]) => {
                const res = orderRes && orderRes.results ? orderRes.results.find(x => x.label === label) : null;
                return (
                  <div key={label} className="bo-order-group">
                    <div className="bo-order-glabel"><span>{label} · {list.length} รายการ</span>
                      {res && (res.ok ? <span className="ok">✓ ส่งแล้ว เลขที่ {res.no}</span> : <span className="bad">✕ ส่งไม่สำเร็จ</span>)}</div>
                    <table className="bo-table">
                      <thead><tr><th>รหัส</th><th>ชื่อสินค้า</th><th className="c">หน่วย</th><th className="r">ขอเบิก</th></tr></thead>
                      <tbody>{list.map(i => <tr key={i.code}><td>{i.code}</td><td>{i.name}</td><td className="c">{i.unit}</td><td className="r"><b>{fmt(i.qty)}</b></td></tr>)}</tbody>
                    </table>
                    {res && !res.ok && res.message && <div className="bo-order-err">{res.message}</div>}
                  </div>
                );
              })}
              <label className="bo-label">📅 วันรับสินค้า *</label>
              <input type="date" className="bo-input" style={{ width: '100%' }} value={deldate} min={thaiToday()} max={addDays(thaiToday(), 30)} onChange={e => setDeldate(e.target.value)} aria-label="วันรับสินค้า" />
              <div className="bo-note">ระบบเบิกของรันเลขที่ใบเบิกให้อัตโนมัติ{shownGroups.length > 1 ? ' · ทุกใบใช้วันที่รับเดียวกัน' : ''}{filledCount ? ` · ยอดคงเหลือที่กรอกไว้ ${filledCount} รายการ บันทึกไปพร้อมกัน` : ''}</div>
              {orderRes && orderRes.ok && (
                <div className="bo-order-done">
                  <small>ส่งใบเบิกสำเร็จ · เลขที่ใบเบิก</small>
                  <b>{orderRes.results.filter(r => r.ok).map(r => r.no).join(' , ')}</b>
                  <small>รับวันที่ {thDate(deldate)}</small>
                </div>
              )}
              {orderRes && !orderRes.ok && <div className="bo-notice bad">❌ {orderRes.message || 'ส่งใบเบิกไม่สำเร็จ'}</div>}
            </div>
            <div className="bo-modal-actions">
              <button type="button" className="bo-btn ghost" onClick={() => setOrderOpen(false)} disabled={saving}>ปิด</button>
              {!(orderRes && orderRes.ok) && (
                <button type="button" className="bo-btn sky" onClick={sendOrder} disabled={saving || !deldate || !reqLines.length}>
                  {saving ? 'กำลังส่ง…' : orderGroups.length > 1 ? `ยืนยันส่งใบเบิก (${orderGroups.length} ใบ)` : `ยืนยันส่งใบเบิก (${reqLines.length})`}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function OrderHistory({ branchName, picker, shopCode, branch }) {
  const [data, setData] = useState(null);
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState(null);

  const load = useCallback(async () => {
    try { setData(await apiGet('getOrderHistory', { branch })); } catch (e) { setMsg('❌ ' + e.message); }
  }, [branch]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);
  const view = async (no) => {
    setOpen({ no, items: null });
    try { setOpen({ no, items: (await apiGet('getOrderHistory', { branch, no })).items }); }
    catch (e) { setOpen(null); setMsg('❌ ' + e.message); }
  };
  const list = data ? data.orders : [];
  const waiting = list.filter(o => !o.received).length;

  return (
    <div className="bo-page">
      <PageHead icon="📦" title="รับสินค้า / ใบเบิก" sub={`สาขา: ${branchName || '-'} · ใบเบิกของ ${shopCode} จากระบบเบิกของ ย้อนหลัง 60 วัน`}>
        {picker}
        <button type="button" className="bo-btn ghost" onClick={load}>🔄 อัปเดต</button>
      </PageHead>
      <Notice msg={msg} onClose={() => setMsg('')} />
      {data && <div className="bo-stats">
        <div className="bo-stat"><span>รอรับของ</span><b style={{ color: '#8e0b20' }}>{waiting} ใบ</b></div>
        <div className="bo-stat"><span>ใบเบิกทั้งหมด</span><b>{list.length} ใบ</b></div>
      </div>}
      <div className="bo-card" style={{ padding: 6 }}>
        {!data ? <div className="bo-empty">กำลังโหลด…</div> : !list.length ? <div className="bo-empty">ยังไม่มีใบเบิกใน 60 วันที่ผ่านมา</div> : (
          <div className="bo-table-wrap"><table className="bo-table">
            <thead><tr><th>เลขที่</th><th>วันที่สั่ง</th><th>วันที่รับ</th><th className="r">รายการ</th><th className="r">จำนวนรวม</th><th className="c">สถานะ</th><th></th></tr></thead>
            <tbody>{list.map(o => (
              <tr key={o.no}>
                <td><b>#{o.no}</b></td><td>{thDate(o.orderDate)}</td><td>{thDate(o.deldate)}</td>
                <td className="r">{fmt(o.itemCount)}</td><td className="r">{fmt(o.totalQty)}</td>
                <td className="c"><span className={`bo-pill ${o.received ? 'ok' : 'low'}`}>{o.status || (o.received ? 'รับของแล้ว' : 'รอรับของ')}</span></td>
                <td className="r"><button type="button" className="bo-btn ghost sm" onClick={() => view(o.no)}>ดูรายการ</button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      <div className="bo-note">สถานะรับของมาจากระบบของคลัง (แก้ที่นี่ไม่ได้) · ใบที่ส่งจากเว็บเบิกของในนาม {shopCode} ก็ขึ้นที่นี่ด้วย</div>

      {open && (
        <div className="bo-modal-back" onClick={() => setOpen(null)}>
          <div className="bo-modal" style={{ width: 'min(720px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-label={`ใบเบิก ${open.no}`}>
            <h3>📄 ใบเบิก #{open.no}</h3>
            {!open.items ? <div className="bo-empty">กำลังโหลด…</div> : (
              <div className="bo-table-wrap"><table className="bo-table">
                <thead><tr><th>#</th><th>รหัส</th><th>สินค้า</th><th className="r">สั่ง</th><th className="r">รับแล้ว</th><th>หน่วย</th></tr></thead>
                <tbody>{open.items.map(it => (
                  <tr key={it.seq}><td>{it.seq}</td><td>{it.itemCode}</td><td>{it.itemName}</td><td className="r">{fmt(it.qty)}</td>
                    <td className="r">{it.received === null || it.received === undefined ? '-' : fmt(it.received)}</td><td>{it.unit}</td></tr>
                ))}</tbody>
              </table></div>
            )}
            <div className="bo-modal-actions"><button type="button" className="bo-btn ghost" onClick={() => setOpen(null)}>ปิด</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
