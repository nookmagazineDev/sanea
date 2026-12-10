// หลังบ้าน > สต๊อก > รับสินค้า
// เครื่องที่เชื่อมระบบเบิกของ = ใบเบิกของร้านจากระบบเบิกของ (OrderStock.jsx) · ไม่ได้เชื่อม = ใบเบิกใน POS (ด้านล่าง)
// เปิดใบเบิกที่ส่งไป → กรอกจำนวนที่มาถึงจริง (ตั้งต้น = ที่ขอ) → ของเข้าสต๊อกสาขาทันที · ยอดไม่ครบใส่หมายเหตุ
import React, { useCallback, useEffect, useState } from 'react';
import { PageHead, Notice, NumInput } from './shared';
import { OrderHistory } from './OrderStock';
import { apiGet, apiPost, useBranch, fmt, thDate, baht } from './util';

const STATUS = {
  pending: { label: 'รอรับ', cls: 'low' }, partial: { label: 'รับไม่ครบ', cls: 'out' },
  received: { label: 'รับครบแล้ว', cls: 'ok' }, cancelled: { label: 'ยกเลิก', cls: 'gray' }
};

function PosReceiveGoods({ branchId, branches, canPickBranch, userName = '' }) {
  const { branch, branchName, picker } = useBranch(branchId, branches, canPickBranch);
  const [tab, setTab] = useState('open');
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState(null);   // ใบเบิกที่กำลังรับ
  const [lines, setLines] = useState({});
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try { setList((await apiGet('getRequisitions', { branch, status: tab === 'open' ? 'open' : 'all' })).requisitions); }
    catch (e) { setMsg('❌ ' + e.message); }
    setLoading(false);
  }, [branch, tab]);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const start = (r) => {
    setOpen(r);
    setLines(Object.fromEntries(r.items.map(i => {
      const left = Math.max(0, i.request - (i.received || 0));
      return [i.ingId, { qty: String(left), price: '', note: '' }];
    })));
  };
  const setLine = (id, k, v) => setLines(l => ({ ...l, [id]: { ...l[id], [k]: v } }));

  const receive = async (close) => {
    setSaving(true);
    try {
      const r = await apiPost('receiveRequisition', {
        branchId: branch, reqId: open.id, staff: userName || 'admin', close,
        items: open.items.map(i => ({ ingId: i.ingId, qty: lines[i.ingId]?.qty || 0, price: lines[i.ingId]?.price, note: lines[i.ingId]?.note }))
      });
      setMsg(`✅ รับของใบเบิก #${open.id} เข้าสต๊อกแล้ว ${r.received} รายการ · ${STATUS[r.status].label}`);
      setOpen(null); await load();
    } catch (e) { setMsg('❌ ' + e.message); }
    setSaving(false);
  };
  const cancel = async (r) => {
    if (!window.confirm(`ยกเลิกใบเบิก #${r.id}?`)) return;
    try { await apiPost('cancelRequisition', { branchId: branch, reqId: r.id }); setMsg(`✅ ยกเลิกใบเบิก #${r.id} แล้ว`); await load(); }
    catch (e) { setMsg('❌ ' + e.message); }
  };

  const total = open ? open.items.reduce((s, i) => s + Number(lines[i.ingId]?.qty || 0) * Number(lines[i.ingId]?.price || i.price || 0), 0) : 0;

  return (
    <div className="bo-page">
      <PageHead icon="📦" title="รับสินค้า" sub={`สาขา: ${branchName || '-'} · รับตามใบเบิกจากหน้านับสต๊อก`}>
        {picker}
        <span className="bo-tabs">
          <button type="button" className={tab === 'open' ? 'on' : ''} onClick={() => setTab('open')}>รอรับ</button>
          <button type="button" className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>ทั้งหมด</button>
        </span>
        <button type="button" className="bo-btn ghost" onClick={load} disabled={loading}>🔄 อัปเดต</button>
      </PageHead>
      <Notice msg={msg} onClose={() => setMsg('')} />

      <div className="bo-card" style={{ padding: 6 }}>
        {loading ? <div className="bo-empty">กำลังโหลด…</div> : !list.length ? (
          <div className="bo-empty">{tab === 'open' ? 'ไม่มีใบเบิกที่รอรับ' : 'ยังไม่มีใบเบิก'}</div>
        ) : (
          <div className="bo-table-wrap"><table className="bo-table">
            <thead><tr><th>ใบเบิก</th><th>วันที่ขอ</th><th>ผู้ขอ</th><th>ใช้ถึง</th><th>รายการ</th><th className="c">สถานะ</th><th>รับโดย</th><th></th></tr></thead>
            <tbody>{list.map(r => (
              <tr key={r.id} className={r.status === 'cancelled' ? 'dim' : ''}>
                <td><b>#{r.id}</b></td>
                <td>{r.createdAt}</td><td>{r.createdBy || '-'}</td><td>{r.useUntil ? thDate(r.useUntil) : '-'}</td>
                <td>{r.items.map(i => `${i.name} ${fmt(i.request)} ${i.unit}`).join(' · ')}</td>
                <td className="c"><span className={`bo-pill ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span></td>
                <td>{r.receivedBy ? <>{r.receivedBy}<span className="bo-mut">{r.receivedAt}</span></> : '-'}</td>
                <td className="r" style={{ whiteSpace: 'nowrap' }}>
                  {['pending', 'partial'].includes(r.status) && <button type="button" className="bo-btn green sm" onClick={() => start(r)}>📥 รับของ</button>}
                  {r.status === 'pending' && <> <button type="button" className="bo-btn ghost sm" onClick={() => cancel(r)}>ยกเลิก</button></>}
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>

      {open && (
        <div className="bo-modal-back" onClick={() => !saving && setOpen(null)}>
          <div className="bo-modal" style={{ width: 'min(820px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-label={`รับของใบเบิก ${open.id}`}>
            <h3>📥 รับของตามใบเบิก #{open.id}</h3>
            <div className="bo-note" style={{ marginTop: -6, marginBottom: 10 }}>ขอเมื่อ {open.createdAt} โดย {open.createdBy || '-'} · กรอกจำนวนที่มาถึงจริง · ราคาว่าง = ใช้ราคาล่าสุด</div>
            <div className="bo-table-wrap"><table className="bo-table">
              <thead><tr><th>สินค้า</th><th className="r">ขอ</th><th className="r">รับแล้ว</th><th className="c">รับครั้งนี้</th><th className="c">ราคา/หน่วย</th><th>หมายเหตุ</th></tr></thead>
              <tbody>{open.items.map(i => (
                <tr key={i.ingId}>
                  <td><b>{i.name}</b><span className="bo-mut">{i.unit}</span></td>
                  <td className="r">{fmt(i.request)}</td><td className="r">{i.received === null ? '-' : fmt(i.received)}</td>
                  <td className="c"><NumInput value={lines[i.ingId]?.qty ?? ''} onChange={v => setLine(i.ingId, 'qty', v)} className="filled" aria-label={`รับ ${i.name}`} /></td>
                  <td className="c"><NumInput value={lines[i.ingId]?.price ?? ''} placeholder={fmt(i.price)} onChange={v => setLine(i.ingId, 'price', v)} aria-label={`ราคา ${i.name}`} /></td>
                  <td><input className="bo-input" style={{ width: '100%', minWidth: 120 }} value={lines[i.ingId]?.note ?? ''} placeholder="เช่น ขาด 1 / ของเสีย" onChange={e => setLine(i.ingId, 'note', e.target.value)} /></td>
                </tr>
              ))}</tbody>
            </table></div>
            <div className="bo-row" style={{ marginTop: 10, justifyContent: 'flex-end' }}>มูลค่ารับเข้าโดยประมาณ <b>{baht(total)}</b></div>
            <div className="bo-modal-actions">
              <button type="button" className="bo-btn ghost" onClick={() => setOpen(null)} disabled={saving}>ปิด</button>
              <button type="button" className="bo-btn orange" onClick={() => receive(true)} disabled={saving} title="ของที่ขาดจะไม่ส่งมาแล้ว">✔ รับแล้วปิดใบเบิก</button>
              <button type="button" className="bo-btn green" onClick={() => receive(false)} disabled={saving}>📥 บันทึกรับของ</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ReceiveGoods(props) {
  const { branch, branchName, picker } = useBranch(props.branchId, props.branches, props.canPickBranch);
  const [link, setLink] = useState(null);
  useEffect(() => {
    let alive = true;
    apiGet('getOrderSheet', { branch })
      .then(r => { if (alive) setLink(r); })
      .catch(() => { if (alive) setLink({ linked: false }); });
    return () => { alive = false; };
  }, [branch]);
  if (!link) return <div className="bo-page"><div className="bo-empty">กำลังโหลด…</div></div>;
  if (!link.linked) return <PosReceiveGoods {...props} />;
  return <OrderHistory key={branch} branch={branch} branchName={branchName} picker={picker} shopCode={link.shopCode || ''} />;
}
