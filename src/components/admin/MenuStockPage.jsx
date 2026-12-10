// หลังบ้าน › สต็อก › ตั้ง / ปรับสต็อกเมนู
// เมนูเป็นวัตถุดิบในตัว (ขาย 1 ตัดสต็อก 1) — หน้านี้กรอกยอดหลายเมนูพร้อมกัน: นับใหม่ / รับเข้า / ตัดเสีย
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHead, Notice, NumInput } from './backoffice/shared';
import { apiGet, useBranch } from './backoffice/util';
import { StockBadge, StockCell, ModePicker } from './MenuStockBits';
import { fetchMenuStock, fmtQty, notifyMenuStockChanged, postJson } from '../../utils/menuStock';
import { menuStockSlugs } from '../../utils/stockMode';
import './menuStock.css';

const MODE_LABEL = { set: 'นับใหม่', add: 'รับเข้า', waste: 'ตัดออก / เสีย' };

export default function MenuStockPage({ branchId, branches, canPickBranch, userName = '' }) {
  const { branch, branchName, picker } = useBranch(branchId, branches, canPickBranch);
  const [stock, setStock] = useState({});
  const [menu, setMenu] = useState([]);
  const [categories, setCategories] = useState([]);
  const [mode, setMode] = useState('set');
  const [qty, setQty] = useState({});           // { [menuId]: '12' }
  const [search, setSearch] = useState('');
  const [cat, setCat] = useState('');
  const [onlyAlert, setOnlyAlert] = useState(false);
  const [staff, setStaff] = useState(userName);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const loadStock = useCallback(async () => {
    try { setStock(await fetchMenuStock(branch)); setLoaded(true); } catch (e) { setMsg('❌ ' + e.message); }
  }, [branch]);
  useEffect(() => { const t = setTimeout(loadStock, 0); return () => clearTimeout(t); }, [loadStock]);
  useEffect(() => {
    apiGet('getStatic', { branch })
      .then(r => { setMenu(Array.isArray(r.menu) ? r.menu : []); setCategories(Array.isArray(r.categories) ? r.categories : []); })
      .catch(() => { setMenu([]); setCategories([]); });
  }, [branch]);

  // แถว = เมนูที่นับสต็อก (มีวัตถุดิบของตัวเอง) · ชื่อ/หมวดจากเมนู ถ้าโหลดเมนูไม่ได้ใช้ชื่อจากสต็อก
  const rows = useMemo(() => {
    const byId = new Map(menu.map(m => [String(m.id), m]));
    // เฉพาะเมนูในหมวดเครื่องดื่ม (หมวดที่ตั้ง "นับที่ตัวเมนู") — เมนูอาหารตัดสต็อกตามสูตร (BOM)
    const drinkCats = menuStockSlugs(categories);
    return Object.entries(stock).filter(([id]) => !byId.has(id) || drinkCats.has(String(byId.get(id).category || ''))).map(([id, info]) => {
      const m = byId.get(id) || {};
      return { id, info, name: m.name || info.name || id, category: m.category || '', active: m.isActive !== false, sort: Number(m.sortOrder) || 0 };
    }).sort((a, b) => (a.active === b.active ? 0 : a.active ? -1 : 1) || a.category.localeCompare(b.category) || a.sort - b.sort || a.name.localeCompare(b.name, 'th'));
  }, [stock, menu, categories]);

  const catName = (slug) => (categories.find(c => c.slug === slug) || {}).name || slug || 'อื่นๆ';
  const usedCats = [...new Set(rows.map(r => r.category))];
  const s = search.trim().toLowerCase();
  const shown = rows.filter(r => (!cat || r.category === cat)
    && (!s || r.name.toLowerCase().includes(s))
    && (!onlyAlert || ['LOW', 'OUT', 'UNSET'].includes(r.info.status)));

  const nOf = (id) => { const t = String(qty[id] ?? '').trim(); return t === '' ? null : Number(t); };
  const afterOf = (r) => {
    const n = nOf(r.id);
    if (n === null || !Number.isFinite(n)) return null;
    const cur = r.info.status === 'UNSET' ? 0 : Number(r.info.current) || 0;
    return mode === 'set' ? n : mode === 'add' ? cur + n : cur - n;
  };
  const pending = rows.filter(r => { const n = nOf(r.id); return n !== null && Number.isFinite(n) && n >= 0 && (mode === 'set' || n > 0); });

  const save = async () => {
    if (!pending.length) { setMsg('❌ ยังไม่ได้กรอกจำนวน'); return; }
    if (!staff.trim()) { setMsg('❌ กรุณาระบุผู้บันทึก'); return; }
    const neg = pending.filter(r => afterOf(r) < 0);
    if (neg.length && !window.confirm(`มี ${neg.length} รายการที่ยอดจะติดลบ (เช่น ${neg[0].name}) — บันทึกต่อไหม?`)) return;
    setSaving(true);
    try {
      const r = await postJson('adjustMenuStock', { branchId: branch, mode, staff: staff.trim(), note: note.trim(), items: pending.map(x => ({ menuId: x.id, qty: nOf(x.id) })) });
      setMsg(`✅ ${MODE_LABEL[mode]} ${r.saved ?? pending.length} รายการแล้ว`);
      setQty({}); setNote('');
      notifyMenuStockChanged();
      await loadStock();
    } catch (e) { setMsg('❌ ' + e.message); }
    setSaving(false);
  };

  const counts = {
    low: rows.filter(r => r.active && r.info.status === 'LOW').length,
    out: rows.filter(r => r.active && r.info.status === 'OUT').length,
    unset: rows.filter(r => r.active && r.info.status === 'UNSET').length
  };

  return (
    <div className="bo-page">
      <PageHead icon="📦" title="ตั้ง / ปรับสต็อกเครื่องดื่ม" sub={`สาขา: ${branchName || '-'} · เมนูในหมวดเครื่องดื่ม ขาย 1 ตัดสต็อก 1 ตอนปิดบิล · เมนูที่ยังไม่ตั้งยอดขายได้ ไม่ตัด · เมนูอาหารตัดตามสูตร (BOM)`}>{picker}</PageHead>
      <Notice msg={msg} onClose={() => setMsg('')} />

      <div className="bo-card">
        <ModePicker mode={mode} setMode={(m) => { setMode(m); setQty({}); }} />
        <div className="bo-row" style={{ gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
          <input className="bo-input" style={{ flex: '1 1 200px' }} value={search} onChange={e => setSearch(e.target.value)} placeholder="🔍 ค้นหาเมนู" />
          <select className="bo-select" value={cat} onChange={e => setCat(e.target.value)}>
            <option value="">ทุกหมวด</option>
            {usedCats.map(c => <option key={c} value={c}>{catName(c)}</option>)}
          </select>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.85rem', cursor: 'pointer' }}>
            <input type="checkbox" checked={onlyAlert} onChange={e => setOnlyAlert(e.target.checked)} />
            เฉพาะที่ต้องดู (ใกล้หมด {counts.low} · หมด {counts.out} · ยังไม่ตั้ง {counts.unset})
          </label>
        </div>

        {!loaded ? <p className="ms-muted">กำลังโหลด…</p> : rows.length === 0 ? (
          <div className="ms-info">ยังไม่มีเมนูที่นับสต็อก — ไปที่ <b>จัดการเมนู › นำเข้าจากชีท</b> หรือเปิด "นับสต็อกเมนูนี้" ในหน้าแก้ไขเมนู</div>
        ) : (
          <div className="bo-table-wrap"><table className="bo-table">
            <thead><tr>
              <th>เมนู</th><th>หมวด</th><th>คงเหลือ</th><th className="c">ขั้นต่ำ</th>
              <th className="c">{mode === 'set' ? 'ยอดที่นับได้' : mode === 'add' ? 'รับเข้า +' : 'ตัดออก −'}</th>
              <th>หลังบันทึก</th>
            </tr></thead>
            <tbody>
              {shown.map(r => {
                const after = afterOf(r);
                return (
                  <tr key={r.id} style={!r.active ? { opacity: 0.55 } : undefined}>
                    <td>
                      <b>{r.name}</b>{!r.active && <span className="ms-muted"> (ปิดขาย)</span>}
                      <div style={{ marginTop: 2 }}><StockBadge status={r.info.status} /></div>
                    </td>
                    <td className="ms-muted">{catName(r.category)}</td>
                    <td><StockCell info={r.info} /></td>
                    <td className="c">{fmtQty(r.info.min)}</td>
                    <td className="c">
                      <NumInput value={qty[r.id] ?? ''} onChange={v => setQty(q => ({ ...q, [r.id]: v }))} placeholder={mode === 'set' && r.info.status !== 'UNSET' ? fmtQty(r.info.current) : ''} style={{ width: 80 }} />
                      <span className="ms-muted"> {r.info.unit}</span>
                    </td>
                    <td>
                      {after === null ? <span className="ms-muted">—</span> : (
                        <b style={{ color: after <= 0 ? '#b91c1c' : after <= r.info.min ? '#8e0b20' : '#15803d' }}>{fmtQty(after)} {r.info.unit}</b>
                      )}
                    </td>
                  </tr>
                );
              })}
              {shown.length === 0 && <tr><td colSpan="6" className="c ms-muted" style={{ padding: 20 }}>ไม่พบเมนู</td></tr>}
            </tbody>
          </table></div>
        )}

        <div className="ms-foot" style={{ justifyContent: 'space-between' }}>
          <div className="bo-row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <input className="bo-input" value={staff} onChange={e => setStaff(e.target.value)} placeholder="ผู้บันทึก *" />
            <input className="bo-input" value={note} onChange={e => setNote(e.target.value)} placeholder="หมายเหตุ (ไม่บังคับ)" />
          </div>
          <div className="bo-row" style={{ gap: 8 }}>
            {pending.length > 0 && <button type="button" className="bo-btn ghost" onClick={() => setQty({})} disabled={saving}>ล้าง</button>}
            <button type="button" className="bo-btn green" onClick={save} disabled={saving || !pending.length}>
              {saving ? 'กำลังบันทึก…' : `บันทึก${MODE_LABEL[mode]} ${pending.length} รายการ`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
