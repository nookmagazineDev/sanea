// หลังบ้าน > สต๊อก > WASTE
// บันทึกวัตถุดิบที่ทิ้ง (สาเหตุ) → ตัดสต๊อกสาขาทันที และขึ้นในรายงานของเสีย · ดูรายการ/มูลค่ารายเดือน
import React, { useCallback, useEffect, useState } from 'react';
import { PageHead, Notice, NumInput } from './shared';
import { apiGet, apiPost, useBranch, fmt, baht, thaiToday, thMonth } from './util';

const blank = () => ({ ingId: '', qty: '', reason: 'หมดอายุ' });

export default function StockWaste({ branchId, branches, canPickBranch, userName = '' }) {
  const { branch, branchName, picker } = useBranch(branchId, branches, canPickBranch);
  const [month, setMonth] = useState(thaiToday().slice(0, 7));
  const [data, setData] = useState(null);
  const [ings, setIngs] = useState([]);
  const [rows, setRows] = useState([blank()]);
  const [staff, setStaff] = useState(userName);
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try { setData(await apiGet('getStockWaste', { branch, month })); } catch (e) { setMsg('❌ ' + e.message); }
  }, [branch, month]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);
  useEffect(() => {
    apiGet('getStockCountSheet', { branch }).then(r => setIngs(r.items)).catch(() => setIngs([]));
  }, [branch]);

  const reasons = data ? data.reasons : ['หมดอายุ'];
  const setRow = (i, k, v) => setRows(rs => rs.map((r, n) => (n === i ? { ...r, [k]: v } : r)));
  const ingOf = (id) => ings.find(x => x.id === id);
  const value = rows.reduce((s, r) => s + Number(r.qty || 0) * (ingOf(r.ingId)?.costPerCountUnit || 0), 0);

  const save = async () => {
    const items = rows.filter(r => r.ingId && Number(r.qty) > 0);
    if (!items.length) { setMsg('❌ กรุณาเลือกวัตถุดิบและจำนวนที่ทิ้ง'); return; }
    if (!staff.trim()) { setMsg('❌ กรุณาระบุผู้บันทึก'); return; }
    setSaving(true);
    try {
      const r = await apiPost('saveIngredientWaste', { branchId: branch, staff: staff.trim(), items });
      setMsg(`✅ บันทึกของเสีย ${r.saved} รายการ · ตัดสต๊อกแล้ว`);
      setRows([blank()]); await load();
    } catch (e) { setMsg('❌ ' + e.message); }
    setSaving(false);
  };

  return (
    <div className="bo-page">
      <PageHead icon="🗑️" title="WASTE (ของเสีย)" sub={`สาขา: ${branchName || '-'} · บันทึกแล้วตัดสต๊อกทันที`}>{picker}</PageHead>
      <Notice msg={msg} onClose={() => setMsg('')} />

      <div className="bo-card">
        <div className="bo-row" style={{ marginBottom: 10 }}>
          <span className="bo-label">ผู้บันทึก *</span>
          <input className="bo-input" value={staff} onChange={e => setStaff(e.target.value)} placeholder="ชื่อพนักงาน" />
        </div>
        <div className="bo-table-wrap"><table className="bo-table">
          <thead><tr><th>วัตถุดิบ</th><th className="c">จำนวน</th><th>หน่วย</th><th>สาเหตุ</th><th className="r">มูลค่า</th><th></th></tr></thead>
          <tbody>{rows.map((r, i) => {
            const ing = ingOf(r.ingId);
            return (
              <tr key={i}>
                <td><select className="bo-select" value={r.ingId} onChange={e => setRow(i, 'ingId', e.target.value)} style={{ minWidth: 200 }}>
                  <option value="">— เลือกวัตถุดิบ —</option>
                  {ings.map(x => <option key={x.id} value={x.id}>{x.name} (คงเหลือ {fmt(x.system)} {x.unit})</option>)}
                </select></td>
                <td className="c"><NumInput value={r.qty} onChange={v => setRow(i, 'qty', v)} className={r.qty ? 'filled' : ''} aria-label="จำนวนที่ทิ้ง" /></td>
                <td>{ing ? ing.unit : '-'}</td>
                <td><select className="bo-select" value={r.reason} onChange={e => setRow(i, 'reason', e.target.value)}>{reasons.map(x => <option key={x}>{x}</option>)}</select></td>
                <td className="r">{ing && r.qty ? baht(Number(r.qty) * ing.costPerCountUnit) : '-'}</td>
                <td className="r">{rows.length > 1 && <button type="button" className="bo-btn ghost sm" onClick={() => setRows(rs => rs.filter((_, n) => n !== i))} aria-label="ลบแถว">✕</button>}</td>
              </tr>
            );
          })}</tbody>
        </table></div>
        <div className="bo-row" style={{ marginTop: 10 }}>
          <button type="button" className="bo-btn ghost" onClick={() => setRows(rs => [...rs, blank()])}>＋ เพิ่มรายการ</button>
          <span style={{ flex: 1 }} />
          <span>มูลค่ารวม <b style={{ color: '#dc2626' }}>{baht(value)}</b></span>
          <button type="button" className="bo-btn red" onClick={save} disabled={saving}>🗑️ บันทึกของเสีย</button>
        </div>
        <div className="bo-note">ของเสียที่เป็นเมนู (จานที่ทำแล้ว) ยังบันทึกที่หน้าร้าน &gt; บันทึกการทิ้ง ได้เหมือนเดิม</div>
      </div>

      <div className="bo-card" style={{ padding: 6 }}>
        <div className="bo-row" style={{ padding: '6px 8px' }}>
          <b>รายการเดือน {thMonth(month)}</b>
          <input type="month" className="bo-input" value={month} max={thaiToday().slice(0, 7)} onChange={e => e.target.value && setMonth(e.target.value)} />
          <span style={{ flex: 1 }} />
          {data && <span>{data.rows.length} รายการ · รวม <b style={{ color: '#dc2626' }}>{baht(data.total)}</b></span>}
        </div>
        {!data ? <div className="bo-empty">กำลังโหลด…</div> : !data.rows.length ? <div className="bo-empty">ยังไม่มีของเสียในเดือนนี้</div> : (
          <div className="bo-table-wrap"><table className="bo-table">
            <thead><tr><th>วันเวลา</th><th>วัตถุดิบ</th><th className="r">จำนวน</th><th>สาเหตุ</th><th>ผู้บันทึก</th><th className="r">มูลค่า</th></tr></thead>
            <tbody>{data.rows.map((r, i) => (
              <tr key={i}><td>{r.at}</td><td>{r.name}</td><td className="r">{fmt(r.qty)} {r.unit}</td><td>{r.reason}</td><td>{r.staff}</td><td className="r">{baht(r.cost)}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
    </div>
  );
}
