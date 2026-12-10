// หลังบ้าน > สต๊อก > ปิดยอดสิ้นเดือน
// นับของทั้งร้านวันสุดท้ายของเดือน → ระบบปรับยอดในระบบให้เท่าที่นับ และเก็บเป็นยอดยกมาของเดือนถัดไป
// ต้นทุนใช้จริง (Food cost) = ยอดยกมา + รับเข้า − คงเหลือที่นับ
import React, { useCallback, useEffect, useState } from 'react';
import { PageHead, Notice, NumInput } from './shared';
import { apiGet, apiPost, useBranch, fmt, baht, thaiToday, thMonth } from './util';

export default function MonthClose({ branchId, branches, canPickBranch, userName = '' }) {
  const { branch, branchName, picker } = useBranch(branchId, branches, canPickBranch);
  const [month, setMonth] = useState(thaiToday().slice(0, 7));
  const [data, setData] = useState(null);
  const [counts, setCounts] = useState({});
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setData(null);
    try {
      const r = await apiGet('getMonthClose', { branch, month });
      setData(r);
      setCounts(Object.fromEntries(r.items.filter(i => i.counted !== null).map(i => [i.id, String(i.counted)])));
    } catch (e) { setMsg('❌ ' + e.message); }
  }, [branch, month]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const save = async () => {
    const blank = data.items.filter(i => counts[i.id] === undefined || counts[i.id] === '').length;
    const text = `${data.closed ? 'ปิดยอดซ้ำ (แก้ยอดนับ)' : 'ปิดยอด'} เดือน ${thMonth(month)} สาขา ${branchName}?` +
      (blank ? `\n\nยังไม่ได้กรอก ${blank} รายการ — จะใช้ยอดในระบบเป็นยอดคงเหลือ` : '') +
      '\n\nยอดในระบบจะถูกปรับให้เท่ากับยอดที่นับ';
    if (!window.confirm(text)) return;
    setSaving(true);
    try {
      const r = await apiPost('saveMonthClose', { branchId: branch, month, staff: userName || 'admin', items: Object.entries(counts).map(([ingId, count]) => ({ ingId, count })) });
      setMsg(`✅ ปิดยอด ${thMonth(month)} แล้ว ${r.closed} รายการ · ปรับยอด ${r.adjusted} รายการ`);
      await load();
    } catch (e) { setMsg('❌ ' + e.message); }
    setSaving(false);
  };

  const s = data && data.summary;
  const cur = month === thaiToday().slice(0, 7);
  return (
    <div className="bo-page">
      <PageHead icon="🗓️" title="ปิดยอดสิ้นเดือน" sub={`สาขา: ${branchName || '-'} · นับของทั้งร้านแล้วล็อกเป็นยอดยกไปเดือนถัดไป`}>
        {picker}
        <input type="month" className="bo-input" value={month} max={thaiToday().slice(0, 7)} onChange={e => e.target.value && setMonth(e.target.value)} aria-label="เดือน" />
        <button type="button" className="bo-btn" onClick={save} disabled={!data || saving}>🔒 {data && data.closed ? 'ปิดยอดซ้ำ' : 'ปิดยอดเดือนนี้'}</button>
      </PageHead>
      <Notice msg={msg} onClose={() => setMsg('')} />
      {data && data.closed && <div className="bo-notice good">🔒 ปิดยอดแล้วเมื่อ {data.closedAt} โดย {data.closedBy} — แก้ยอดนับแล้วกดปิดยอดซ้ำได้</div>}
      {cur && data && <div className="bo-notice bad" style={{ background: '#fdf2f4', color: '#7a0a1c', borderColor: '#f5b5bf' }}>⚠ ปิดยอดหลังร้านปิดวันสุดท้ายของเดือน · ถ้าปิดก่อน การขาย/รับของหลังจากนี้ยังนับอยู่ในเดือนนี้ ให้นับและปิดยอดซ้ำอีกครั้งตอนสิ้นเดือน</div>}

      {s && (
        <div className="bo-stats">
          <div className="bo-stat"><span>ยอดยกมา {data.hasOpening ? '' : '(ยังไม่เคยปิดยอด)'}</span><b>{baht(s.openingValue)}</b></div>
          <div className="bo-stat"><span>รับเข้าทั้งเดือน</span><b>{baht(s.receivedValue)}</b></div>
          <div className="bo-stat"><span>ของเสีย (WASTE)</span><b style={{ color: '#dc2626' }}>{baht(s.wasteValue)}</b></div>
          <div className="bo-stat"><span>คงเหลือ{data.closed ? 'ที่นับ' : ' (ยอดในระบบ)'}</span><b>{baht(s.closingValue)}</b></div>
          <div className="bo-stat"><span>ต้นทุนใช้จริง (Food cost)</span><b style={{ color: '#dc2626' }}>{baht(s.foodCost)}{s.foodCostPct !== null ? ` · ${s.foodCostPct}%` : ''}</b></div>
          <div className="bo-stat"><span>ยอดขายเดือนนี้ (รวม VAT)</span><b>{baht(s.sales)}</b></div>
        </div>
      )}

      <div className="bo-card" style={{ padding: 6 }}>
        {!data ? <div className="bo-empty">กำลังโหลด…</div> : !data.items.length ? <div className="bo-empty">ยังไม่มีวัตถุดิบ</div> : (
          <div className="bo-table-wrap"><table className="bo-table">
            <thead><tr>
              <th>วัตถุดิบ</th><th>หน่วย</th><th className="r">ยกมา</th><th className="r">รับเข้า</th><th className="r">ขาย (ตาม BOM)</th><th className="r">ทิ้ง</th>
              <th className="r">คงเหลือในระบบ</th><th className="c">นับได้จริง</th><th className="r">ส่วนต่าง</th><th className="r">มูลค่าคงเหลือ</th>
            </tr></thead>
            <tbody>{data.items.map(i => {
              const c = counts[i.id];
              const diff = c !== undefined && c !== '' ? Number(c) - i.system : null;
              return (
                <tr key={i.id}>
                  <td><b>{i.name}</b>{i.category && <span className="bo-mut">{i.category}</span>}</td>
                  <td>{i.unit}</td>
                  <td className="r">{i.opening === null ? '-' : fmt(i.opening)}</td>
                  <td className="r">{fmt(i.received)}</td><td className="r">{fmt(i.usedSales)}</td><td className="r">{fmt(i.waste)}</td>
                  <td className="r">{fmt(i.system)}</td>
                  <td className="c"><NumInput value={c ?? ''} placeholder={fmt(i.system)} className={c ? 'filled' : ''} onChange={v => setCounts(x => ({ ...x, [i.id]: v }))} aria-label={`นับ ${i.name}`} /></td>
                  <td className="r" style={{ color: diff === null ? undefined : diff < 0 ? '#dc2626' : '#15803d', fontWeight: 800 }}>{diff === null ? '-' : (diff > 0 ? '+' : '') + fmt(diff)}</td>
                  <td className="r">{baht((c !== undefined && c !== '' ? Number(c) : Math.max(0, i.system)) * i.costPerCountUnit)}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </div>
      <div className="bo-note">ช่องนับที่เว้นว่าง = ใช้ยอดในระบบ · ส่วนต่างติดลบ = ของหายเกินสูตร (ใช้เกิน BOM / ทิ้งโดยไม่บันทึก) · ปิดยอดซ้ำได้ ระบบคำนวณใหม่ทั้งเดือน</div>
    </div>
  );
}
