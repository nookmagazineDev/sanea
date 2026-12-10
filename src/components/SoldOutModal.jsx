import React, { useMemo, useState } from 'react';
import { X, Search, RotateCcw } from 'lucide-react';
import { API_URL } from '../utils/api';

// ── หน้าขาย › เพิ่มเติม › สินค้าหมด ──
// พนักงานหน้าร้านแตะเมนูที่ของหมดได้เอง ไม่ต้องเข้าหลังบ้าน · บันทึกทันทีที่แตะ (เฉพาะสาขานี้)
// เป็นค่าเดียวกับปุ่ม "สินค้าหมด" ในหลังบ้าน › เมนูรายสาขา · ข้ามวันยังหมดอยู่จนกว่าจะกด "กลับมาขาย"
export default function SoldOutModal({ liveMenu = [], categories = [], itemInCategory, branchName = '', lang = 'th', onChanged, onClose }) {
  const t = (th, en) => (lang === 'th' ? th : en);
  const [query, setQuery] = useState('');
  const [cat, setCat] = useState('');
  const [busy, setBusy] = useState({}); // { [menuId]: true } ระหว่างบันทึก
  const [error, setError] = useState('');

  const nameOf = (m) => (lang === 'th' ? m.name : (m.nameEn || m.name));
  const soldOutItems = liveMenu.filter(m => m.isSoldOut === true);
  const cats = useMemo(
    () => categories.filter(c => liveMenu.some(m => itemInCategory(m, c.slug))),
    [categories, liveMenu, itemInCategory]
  );
  const activeCat = cat || (cats[0] && cats[0].slug) || '';
  const q = query.trim().toLowerCase();
  const items = q
    ? liveMenu.filter(m => `${m.name || ''} ${m.nameEn || ''}`.toLowerCase().includes(q))
    : liveMenu.filter(m => itemInCategory(m, activeCat));

  const toggle = async (m, soldOut) => {
    const id = String(m.id);
    if (busy[id]) return;
    setBusy(b => ({ ...b, [id]: true }));
    setError('');
    try {
      const res = await fetch(API_URL, {
        method: 'POST', headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ action: 'setMenuSoldOut', menuId: id, soldOut })
      });
      const json = await res.json().catch(() => null);
      if (!json || json.success !== true) {
        throw new Error(json && /Unknown action/i.test(json.error || '')
          ? 'API ที่เครื่อง SQL ยังเป็นรุ่นเก่า — รัน update-all.bat ก่อน'
          : (json && json.error) || 'บันทึกไม่สำเร็จ');
      }
      onChanged && onChanged(id, soldOut);
    } catch (e) {
      setError(`${nameOf(m)}: ${e.message || e}`);
    }
    setBusy(b => { const n = { ...b }; delete n[id]; return n; });
  };

  const pill = { padding: '0.3rem 0.65rem', borderRadius: 999, fontWeight: 800, fontSize: '0.76rem', whiteSpace: 'nowrap' };

  return (
    <div className="pos2-soldout-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: 'fixed', inset: 0, background: 'rgba(20,20,20,0.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
      <div data-testid="soldout-modal" style={{ background: '#fff', borderRadius: 18, width: 'min(880px, 100%)', maxHeight: 'min(760px, 94vh)', display: 'flex', flexDirection: 'column', boxShadow: '0 24px 60px rgba(0,0,0,0.25)', overflow: 'hidden' }}>
        <div style={{ padding: '1rem 1.2rem 0.7rem', borderBottom: '1px solid #e4e4e4', display: 'flex', alignItems: 'flex-start', gap: '0.8rem' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: '1.2rem', fontWeight: 900, color: '#141414' }}>
              📦 {t('สินค้าหมด', 'Sold out')}
              {branchName && <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#5a5a5a' }}> · {branchName}</span>}
            </div>
            <div style={{ fontSize: '0.8rem', color: '#5a5a5a', marginTop: 2 }}>
              {t('แตะเมนูที่ของหมด → หน้าขายและหน้าลูกค้าสแกน QR สั่งไม่ได้ทันที · ของมาแล้วแตะอีกครั้งเพื่อกลับมาขาย',
                'Tap an item to mark it sold out — staff and QR customers cannot order it. Tap again when it is back.')}
            </div>
          </div>
          <button onClick={onClose} aria-label={t('ปิด', 'Close')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#7a7a7a', padding: 4 }}><X size={22} /></button>
        </div>

        <div style={{ padding: '0.75rem 1.2rem', background: soldOutItems.length ? '#fdf2f4' : '#f8f8f8', borderBottom: `1px solid ${soldOutItems.length ? '#f5b5bf' : '#e4e4e4'}` }}>
          <div style={{ fontWeight: 800, color: soldOutItems.length ? '#7a0a1c' : '#5a5a5a', fontSize: '0.85rem', marginBottom: soldOutItems.length ? '0.45rem' : 0 }}>
            {soldOutItems.length ? t(`หมดอยู่ตอนนี้ (${soldOutItems.length})`, `Sold out now (${soldOutItems.length})`) : t('ตอนนี้ไม่มีเมนูที่หมด', 'Nothing is sold out')}
          </div>
          {soldOutItems.length > 0 && (
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              {soldOutItems.map(m => (
                <span key={m.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem', background: '#fff', border: '1.5px solid #fca5a5', borderRadius: 999, padding: '0.25rem 0.3rem 0.25rem 0.8rem', fontWeight: 800, fontSize: '0.82rem', color: '#991b1b' }}>
                  {nameOf(m)}
                  <button data-testid={`soldout-restore-${m.id}`} disabled={!!busy[String(m.id)]} onClick={() => toggle(m, false)}
                    style={{ ...pill, background: '#16a34a', color: '#fff', border: 'none', cursor: 'pointer', fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 4, opacity: busy[String(m.id)] ? 0.6 : 1 }}>
                    <RotateCcw size={12} /> {t('กลับมาขาย', 'Back on sale')}
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <div style={{ padding: '0.7rem 1.2rem 0.3rem', display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <label style={{ flex: '0 1 260px', display: 'flex', alignItems: 'center', gap: 6, border: '1px solid #d0d0d0', borderRadius: 10, padding: '0.4rem 0.7rem' }}>
            <Search size={15} color="#7a7a7a" />
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder={t('ค้นหาเมนู', 'Search menu')}
              style={{ border: 'none', outline: 'none', fontFamily: 'inherit', fontSize: '0.88rem', width: '100%' }} />
          </label>
          {!q && (
            <div style={{ display: 'flex', gap: '0.35rem', overflowX: 'auto', flex: '1 1 300px', paddingBottom: 2 }}>
              {cats.map(c => (
                <button key={c.slug} onClick={() => setCat(c.slug)}
                  style={{ padding: '0.35rem 0.75rem', borderRadius: 999, fontSize: '0.78rem', fontWeight: 700, border: 'none', cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap', ...(c.slug === activeCat ? { background: '#141414', color: '#fff' } : { background: '#f1f1f1', color: '#454545' }) }}>
                  {lang === 'th' ? c.name : (c.nameEn || c.name)}
                </button>
              ))}
            </div>
          )}
        </div>

        {error && (
          <div style={{ margin: '0.4rem 1.2rem 0', background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', borderRadius: 10, padding: '0.5rem 0.8rem', fontSize: '0.84rem', fontWeight: 700 }}>
            ⚠️ {error}
          </div>
        )}

        <div style={{ padding: '0.6rem 1.2rem 1rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: '0.6rem', overflowY: 'auto', flex: 1, alignContent: 'start' }}>
          {items.map(m => {
            const out = m.isSoldOut === true;
            const saving = !!busy[String(m.id)];
            return (
              <button key={m.id} data-testid={`soldout-item-${m.id}`} aria-pressed={out} disabled={saving} onClick={() => toggle(m, !out)}
                style={{ textAlign: 'left', fontFamily: 'inherit', cursor: saving ? 'wait' : 'pointer', border: `1.5px solid ${out ? '#fca5a5' : '#e4e4e4'}`, background: out ? '#fef2f2' : '#fff', borderRadius: 12, padding: '0.6rem 0.7rem', display: 'flex', flexDirection: 'column', gap: '0.45rem', opacity: saving ? 0.6 : 1 }}>
                <span style={{ fontWeight: 800, fontSize: '0.86rem', color: out ? '#991b1b' : '#141414', lineHeight: 1.3, minHeight: '2.2em' }}>{nameOf(m)}</span>
                <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                  <span style={{ fontWeight: 800, color: out ? '#9ca3af' : '#a50d25', fontSize: '0.85rem' }}>฿{Number(m.price || 0).toLocaleString()}</span>
                  {saving
                    ? <span style={{ ...pill, background: '#f1f1f1', color: '#5a5a5a' }}>{t('กำลังบันทึก…', 'Saving…')}</span>
                    : out
                      ? <span style={{ ...pill, background: '#dc2626', color: '#fff' }}>{t('หมด', 'Sold out')}</span>
                      : <span style={{ ...pill, background: '#dcfce7', color: '#166534' }}>{t('ขายอยู่', 'On sale')}</span>}
                </span>
              </button>
            );
          })}
          {items.length === 0 && <div style={{ gridColumn: '1 / -1', color: '#7a7a7a', textAlign: 'center', padding: '1.5rem' }}>{t('ไม่พบเมนู', 'No items')}</div>}
        </div>

        <div style={{ padding: '0.7rem 1.2rem', borderTop: '1px solid #e4e4e4', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.8rem', fontSize: '0.78rem', color: '#5a5a5a' }}>
          <span>{t('บันทึกให้ทันทีที่แตะ · ใช้ได้เฉพาะสาขานี้ · ข้ามวันยังหมดอยู่จนกว่าจะกดกลับมาขาย', 'Saved on tap · this branch only · stays sold out until put back on sale')}</span>
          <button onClick={onClose} style={{ background: '#141414', color: '#fff', fontWeight: 800, padding: '0.5rem 1.4rem', borderRadius: 10, fontSize: '0.88rem', border: 'none', cursor: 'pointer', fontFamily: 'inherit' }}>{t('เสร็จ', 'Done')}</button>
        </div>
      </div>
    </div>
  );
}
