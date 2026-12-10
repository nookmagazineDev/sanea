// หลังบ้าน > สต๊อก > นับสต๊อกและขอเบิก
// เครื่องที่ตั้งค่าเชื่อมระบบเบิกของ (ORDER_API_URL) = รายการสินค้า/ใบเบิกของระบบเบิกของ (OrderStock.jsx)
// ไม่ได้เชื่อม = วัตถุดิบในสูตร BOM ของ POS (ด้านล่าง)
// กรอกคงเหลือที่นับได้ → กด "คำนวณยอดเบิก" ระบบเสนอจำนวนจากยอดใช้จริง (ยอดขาย × สูตร BOM เฉลี่ย 14 วัน) → แก้ได้ → บันทึก
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHead, Notice, NumInput } from './shared';
import { OrderStockCount } from './OrderStock';
import { apiGet, apiPost, useBranch, STATUS, fmt, thaiToday, addDays, thDate } from './util';

const daysBetween = (from, to) => Math.max(0, Math.round((new Date(to + 'T00:00:00Z') - new Date(from + 'T00:00:00Z')) / 86400e3));

function PosStockCount({ branchId, branches, canPickBranch, userName = '' }) {
  const navigate = useNavigate();
  const { branch, branchName, picker } = useBranch(branchId, branches, canPickBranch);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [staff, setStaff] = useState(userName);
  const [staffList, setStaffList] = useState([]);
  const [counts, setCounts] = useState({});
  const [reqs, setReqs] = useState({});
  const [useUntil, setUseUntil] = useState(addDays(thaiToday(), 2));
  const [search, setSearch] = useState('');
  const [cat, setCat] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await apiGet('getStockCountSheet', { branch }));
      setCounts({}); setReqs({});
    } catch (e) { setMsg('❌ ' + e.message); }
    setLoading(false);
  }, [branch]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);
  // รายชื่อพนักงานไว้เลือกคนนับ — จากทะเบียนพนักงานในเครื่อง (ไม่มีก็พิมพ์ชื่อเองได้เสมอ)
  useEffect(() => {
    apiGet('getEmployees', { branch, status: 'active' })
      .then(r => setStaffList(r.employees.map(e => e.nickName ? `${e.nickName} (${e.fullName})` : e.fullName)))
      .catch(() => setStaffList([]));
  }, [branch]);

  const items = useMemo(() => data ? data.items : [], [data]);
  const cats = useMemo(() => [...new Set(items.map(i => i.category).filter(Boolean))], [items]);
  const shown = items.filter(i => (!cat || i.category === cat) && (!search || (i.name + i.id).toLowerCase().includes(search.toLowerCase())));
  const days = daysBetween(thaiToday(), useUntil);

  // ขอเบิก = ใช้เฉลี่ย/วัน × จำนวนวัน − คงเหลือ (นับ หรือในระบบ) · ปัดขึ้นเป็นจำนวนเต็มหน่วยนับ
  const calc = () => {
    const next = {};
    for (const i of items) {
      const have = counts[i.id] !== undefined && counts[i.id] !== '' ? Number(counts[i.id]) : Math.max(0, i.system);
      const need = Math.ceil(Math.max(0, i.avgDaily * days + i.min - have) - 1e-9);
      if (need > 0) next[i.id] = String(need);
    }
    setReqs(next);
    setMsg(Object.keys(next).length ? `คำนวณแล้ว ${Object.keys(next).length} รายการ · แก้จำนวนได้ก่อนบันทึก` : 'ของพอใช้ถึงวันที่เลือกแล้ว ไม่ต้องเบิก');
  };

  const filledCount = Object.values(counts).filter(v => v !== '').length;
  const reqCount = Object.values(reqs).filter(v => Number(v) > 0).length;

  const save = async () => {
    if (!staff.trim()) { setMsg('❌ กรุณาเลือกพนักงานที่นับสต๊อก'); return; }
    if (!filledCount && !reqCount) { setMsg('❌ ยังไม่ได้กรอกยอดนับหรือจำนวนขอเบิก'); return; }
    setSaving(true);
    try {
      const ids = new Set([...Object.keys(counts), ...Object.keys(reqs)]);
      const r = await apiPost('saveStockCountSheet', {
        branchId: branch, staff: staff.trim(), useUntil,
        items: [...ids].map(id => ({ ingId: id, count: counts[id] ?? '', request: reqs[id] ?? '' }))
      });
      setMsg(`✅ บันทึกยอดนับ ${r.counted} รายการ` + (r.reqId ? ` · ออกใบเบิก #${r.reqId} (${r.requested} รายการ)` : ''));
      await load();
    } catch (e) { setMsg('❌ ' + e.message); }
    setSaving(false);
  };

  return (
    <div className="bo-page">
      <PageHead icon="📋" title="นับสต๊อกและขอเบิกสินค้า" sub={`สาขา: ${branchName || '-'}${data ? ' · ยอดในระบบ = รับเข้า − ขาย/ทิ้ง' : ''}`}>
        {picker}
        <button type="button" className="bo-btn orange" onClick={() => navigate('/admin/receive')}>📄 ใบเบิกค้าง ({data ? data.openRequisitions : 0})</button>
        <button type="button" className="bo-btn ghost" onClick={load} disabled={loading}>🔄 อัปเดต</button>
        <button type="button" className="bo-btn" onClick={save} disabled={saving || loading}>💾 บันทึกยอดนับ{reqCount ? ' + ส่งใบเบิก' : ''}</button>
      </PageHead>
      <Notice msg={msg} onClose={() => setMsg('')} />

      <div className="bo-card bo-row">
        <span className="bo-label">👤 พนักงานนับสต๊อก *</span>
        <input className="bo-input" list="bo-staff" value={staff} onChange={e => setStaff(e.target.value)} placeholder="เลือก/พิมพ์ชื่อ" style={{ minWidth: 200 }} />
        <datalist id="bo-staff">{staffList.map(s => <option key={s} value={s} />)}</datalist>
        <span style={{ flex: 1 }} />
        <input className="bo-input" value={search} onChange={e => setSearch(e.target.value)} placeholder="🔍 ค้นหารหัส / ชื่อ" />
        <select className="bo-select" value={cat} onChange={e => setCat(e.target.value)}>
          <option value="">ทุกหมวด</option>{cats.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      <div className="bo-card bo-calc">
        <div className="bo-row">
          <span>🧮 คำนวณยอดเบิก ใช้ของถึงวันที่</span>
          <input type="date" className="bo-input" value={useUntil} min={thaiToday()} onChange={e => setUseUntil(e.target.value)} />
          <span className="bo-label">({days} วัน)</span>
          <button type="button" className="bo-btn orange" onClick={calc} disabled={!items.length}>คำนวณยอดเบิก</button>
        </div>
        <div className="bo-note">
          ขอเบิก = ใช้เฉลี่ย/วัน × จำนวนวัน + ขั้นต่ำ − คงเหลือ (ยอดที่นับ ถ้าไม่ได้นับใช้ยอดในระบบ) · ใช้เฉลี่ยคิดจาก<b> ยอดขายจริง × สูตร BOM + ของเสีย</b> {data ? data.avgDays : 14} วันล่าสุด ·
          แก้จำนวนได้ก่อนบันทึก · ⚠ ถ้านับตอนเช้า ให้เลือก "ใช้ของถึงวันที่" เพิ่มอีก 1 วัน
        </div>
      </div>

      <div className="bo-card" style={{ padding: 6 }}>
        {loading ? <div className="bo-empty">กำลังโหลด…</div> : !items.length ? (
          <div className="bo-empty">ยังไม่มีวัตถุดิบ — เพิ่มที่ "สูตรอาหาร (BOM)" ก่อน</div>
        ) : (
          <div className="bo-table-wrap">
            <table className="bo-table">
              <thead><tr>
                <th>รหัส</th><th>ชื่อสินค้า</th><th>หน่วย</th><th className="r">คงเหลือในระบบ</th><th className="r">นับครั้งก่อน</th>
                <th className="r">ใช้เฉลี่ย/วัน</th><th className="c">สถานะ</th><th className="c">กรอกคงเหลือ</th><th className="c">ขอเบิก</th>
              </tr></thead>
              <tbody>
                {shown.map(i => (
                  <tr key={i.id}>
                    <td>{i.id}</td>
                    <td><b>{i.name}</b>{i.category && <span className="bo-mut">{i.category}</span>}</td>
                    <td>{i.unit}</td>
                    <td className="r">{fmt(i.system)}</td>
                    <td className="r">{i.lastCount ? <>{fmt(i.lastCount.qty)}<span className="bo-mut">{i.lastCount.at.slice(5, 10).split('-').reverse().join('/')} · {i.lastCount.staff}</span></> : '-'}</td>
                    <td className="r">{fmt(i.avgDaily)}</td>
                    <td className="c"><span className={`bo-pill ${STATUS[i.status].cls}`}>{STATUS[i.status].label}</span></td>
                    <td className="c"><NumInput value={counts[i.id] ?? ''} placeholder="จำนวน" className={counts[i.id] ? 'filled' : ''}
                      onChange={v => setCounts(c => ({ ...c, [i.id]: v }))} aria-label={`คงเหลือ ${i.name}`} /></td>
                    <td className="c"><NumInput value={reqs[i.id] ?? ''} placeholder="-" className={`req ${Number(reqs[i.id]) > 0 ? 'filled' : ''}`}
                      onChange={v => setReqs(r => ({ ...r, [i.id]: v }))} aria-label={`ขอเบิก ${i.name}`} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="bo-note">กรอกแล้ว {filledCount} รายการ · ขอเบิก {reqCount} รายการ{useUntil ? ` · ใช้ถึง ${thDate(useUntil)}` : ''}</div>
    </div>
  );
}

export default function StockCount(props) {
  const { branch, branchName, picker } = useBranch(props.branchId, props.branches, props.canPickBranch);
  const [sheet, setSheet] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    setErr('');
    try { setSheet(await apiGet('getOrderSheet', { branch })); }
    catch (e) { setErr(e.message); }
  }, [branch]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);
  if (err) return <div className="bo-page"><div className="bo-notice bad">❌ {err} <button type="button" className="bo-btn ghost sm" onClick={load}>ลองใหม่</button></div></div>;
  if (!sheet) return <div className="bo-page"><div className="bo-empty">กำลังโหลด…</div></div>;
  if (!sheet.linked) return <PosStockCount {...props} />;
  return <OrderStockCount key={branch} sheet={{ ...sheet, items: sheet.items || [] }} branch={branch} branchName={branchName} picker={picker} userName={props.userName || ''} onReload={load} canEditPar={!!props.canEditPar} />;
}
