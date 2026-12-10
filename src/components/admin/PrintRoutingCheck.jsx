import React, { useEffect, useMemo, useState } from 'react';
import { printersForMenuItem } from '../../utils/printerRouting';
import { API_URL } from '../../utils/api';

// ── ตรวจว่าใบครัวของแต่ละหมวด/เมนูออกเครื่องไหนจริง ──
// ใช้ตัวจับคู่เดียวกับตอนสั่งพิมพ์ + รายการเครื่องพิมพ์ที่กำลังแก้อยู่ในหน้านี้ (ยังไม่กดบันทึกก็เห็นผล)
// ชี้จุดที่ทำให้ไม่ออกตามหมวดที่ตั้ง: เมนูตั้งเครื่องพิมพ์ไว้เอง (จัดการเมนู / เมนูรายสาขา) และเมนูที่แสดงในหมวดนี้แต่หมวดหลักเป็นหมวดอื่น
const names = (list) => (list.length ? list.map(p => p.name || p.ip).join(' + ') : 'ไม่มีเครื่องพิมพ์');
const sameTargets = (a, b) => a.map(p => String(p.id)).sort().join('|') === b.map(p => String(p.id)).sort().join('|');

export default function PrintRoutingCheck({ printers, branchId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const qs = branchId ? `&branch=${encodeURIComponent(branchId)}` : '';
    fetch(`${API_URL}?action=getStatic${qs}`).then(r => r.json()).then(d => {
      if (!alive) return;
      if (!d || !Array.isArray(d.menu)) throw new Error('อ่านเมนูไม่ได้');
      setError('');
      setData({ menu: d.menu.filter(m => m && m.isActive !== false), categories: Array.isArray(d.categories) ? d.categories.filter(c => c && c.slug) : [] });
    }).catch(e => alive && setError(e.message || 'อ่านเมนูไม่ได้'));
    return () => { alive = false; };
  }, [open, branchId]);

  const ticketPrinters = useMemo(() => (printers || []).filter(p => p && p.ip && p.type !== 'queue'), [printers]);

  const rows = useMemo(() => {
    if (!data) return [];
    const catName = (slug) => { const c = data.categories.find(x => String(x.slug) === String(slug)); return c ? (c.name || c.slug) : (slug || 'ไม่มีหมวด'); };
    return data.categories.map(c => {
      const slug = String(c.slug);
      const target = printersForMenuItem({ category: slug }, ticketPrinters);
      // เมนูของหมวดนี้ที่ตั้งเครื่องพิมพ์ไว้เอง แล้วไปคนละเครื่องกับหมวด
      const own = data.menu.filter(m => String(m.category || '') === slug)
        .map(m => ({ m, to: printersForMenuItem(m, ticketPrinters) }))
        .filter(x => !sameTargets(x.to, target));
      // เมนูที่โชว์ในหมวดนี้ (หมวดเสริม) แต่หมวดหลักเป็นหมวดอื่น → ใบออกตามหมวดหลัก
      const extra = data.menu.filter(m => String(m.category || '') !== slug && Array.isArray(m.categories) && m.categories.map(String).includes(slug))
        .map(m => ({ m, to: printersForMenuItem(m, ticketPrinters), main: catName(m.category) }))
        .filter(x => !sameTargets(x.to, target));
      return { c, target, own, extra };
    });
  }, [data, ticketPrinters]);

  const issues = rows.reduce((n, r) => n + r.own.length + r.extra.length, 0);

  return (
    <div style={{ marginTop: '1.25rem', border: '1px solid #e4e4e4', borderRadius: 12, background: '#ffffff' }} data-testid="print-routing-check">
      <button type="button" onClick={() => setOpen(o => !o)}
        style={{ width: '100%', textAlign: 'left', padding: '0.85rem 1rem', background: 'transparent', border: 'none', cursor: 'pointer', fontFamily: 'inherit', fontSize: '0.95rem', fontWeight: 700, color: '#141414' }}>
        {open ? '▾' : '▸'} ตรวจดูว่าแต่ละหมวด/เมนู ใบครัวออกเครื่องไหน
      </button>
      {open && (
        <div style={{ padding: '0 1rem 1rem' }}>
          <div style={{ fontSize: '0.8rem', color: '#5a5a5a', marginBottom: '0.6rem', lineHeight: 1.5 }}>
            คิดจากรายการเครื่องพิมพ์ในหน้านี้ (แก้แล้วยังไม่บันทึกก็เห็นผล) — เมนูที่ตั้งเครื่องพิมพ์ไว้เอง จะออกเครื่องนั้นก่อนหมวดเสมอ
          </div>
          {error && <div style={{ color: '#dc2626', fontSize: '0.85rem' }}>{error}</div>}
          {!data && !error && <div style={{ color: '#5a5a5a', fontSize: '0.85rem' }}>กำลังโหลดเมนู…</div>}
          {data && ticketPrinters.length === 0 && <div style={{ color: '#dc2626', fontSize: '0.85rem' }}>ยังไม่มีเครื่องพิมพ์ที่ใส่ IP</div>}
          {data && ticketPrinters.length > 0 && (
            <>
              {issues > 0 && (
                <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', borderRadius: 8, padding: '0.55rem 0.75rem', fontSize: '0.84rem', marginBottom: '0.6rem' }}>
                  มี {issues} เมนูที่ไม่ได้ออกเครื่องตามหมวด — ดูรายการสีแดงด้านล่าง
                </div>
              )}
              <div style={{ display: 'grid', gap: '0.4rem' }}>
                {rows.map(({ c, target, own, extra }) => (
                  <div key={c.slug} style={{ border: '1px solid #f1f1f1', borderRadius: 8, padding: '0.5rem 0.7rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap', fontSize: '0.88rem' }}>
                      <span style={{ fontWeight: 600, color: '#333333' }}>{c.icon ? `${c.icon} ` : ''}{c.name || c.slug}</span>
                      <span style={{ color: '#a50d25', fontWeight: 700 }}>→ {names(target)}</span>
                    </div>
                    {own.map(({ m, to }) => (
                      <div key={`o-${m.id}`} data-testid="route-own" style={{ fontSize: '0.8rem', color: '#b91c1c', marginTop: '0.25rem' }}>
                        • {m.name} → {names(to)} <span style={{ color: '#5a5a5a' }}>(เมนูนี้ตั้งเครื่องพิมพ์ไว้เอง — ให้ออกตามหมวด: จัดการเมนู › เครื่องพิมพ์ เลือก "— ไม่ระบุ —" และเมนูรายสาขาเลือก "ตามเมนูกลาง")</span>
                      </div>
                    ))}
                    {extra.map(({ m, to, main }) => (
                      <div key={`x-${m.id}`} data-testid="route-extra" style={{ fontSize: '0.8rem', color: '#b91c1c', marginTop: '0.25rem' }}>
                        • {m.name} → {names(to)} <span style={{ color: '#5a5a5a' }}>(แสดงในหมวดนี้ แต่หมวดหลักคือ "{main}" — ใบออกตามหมวดหลัก)</span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
