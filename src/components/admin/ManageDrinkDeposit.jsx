import React, { useEffect, useMemo, useState } from 'react';
import { Wine, Save, X, Plus } from 'lucide-react';
import {
  depositGet, depositPost, normalizeDepositSettings, depositCategorySlugs, thaiShortDate, thaiTodayYmd, addDaysYmd,
  DEPOSIT_DAY_PRESETS, DEPOSIT_PRINTER_TYPES
} from '../../utils/drinkDeposit';

// ── หลังบ้าน › หน้าร้าน › ตั้งค่าฝากเครื่องดื่ม ──
// อายุการฝาก · เตือนใกล้หมดอายุ · หมวดที่ให้เลือกเป็นชนิดเหล้า · ตัวเลือกปริมาณ · การพิมพ์ป้าย
const card = { background: '#fff', border: '1px solid #e5e5e5', borderRadius: 16, padding: '1.1rem 1.2rem', display: 'flex', flexDirection: 'column', gap: 12 };
const h3 = { margin: 0, fontSize: '1.05rem', fontWeight: 800 };
const input = { minHeight: 44, border: '1.5px solid #d4d4d4', borderRadius: 10, padding: '0 0.7rem', fontSize: '1rem', fontFamily: 'inherit', color: '#141414', background: '#fff', boxSizing: 'border-box' };
const choice = (on) => ({
  minHeight: 44, minWidth: 64, borderRadius: 10, border: `1.5px solid ${on ? '#c8102e' : '#d4d4d4'}`, background: on ? '#c8102e' : '#fff',
  color: on ? '#fff' : '#141414', fontWeight: on ? 800 : 600, fontSize: '0.95rem', fontFamily: 'inherit', cursor: 'pointer', padding: '0 0.8rem'
});
const pill = (on) => ({
  minHeight: 44, borderRadius: 999, border: `1.5px solid ${on ? '#141414' : '#d4d4d4'}`, background: on ? '#141414' : '#fff',
  color: on ? '#fff' : '#454545', fontWeight: on ? 800 : 600, fontSize: '0.9rem', fontFamily: 'inherit', cursor: 'pointer', padding: '0 0.95rem'
});

function Toggle({ on, onChange, label, hint }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '0.45rem 0', borderTop: '1px solid #f0f0f0' }}>
      <div><div style={{ fontWeight: 600 }}>{label}</div>{hint && <div style={{ fontSize: '0.82rem', color: '#5a5a5a' }}>{hint}</div>}</div>
      <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
        style={{ flex: 'none', width: 56, height: 32, borderRadius: 999, border: 0, background: on ? '#c8102e' : '#cfcfcf', padding: 3, display: 'flex', justifyContent: on ? 'flex-end' : 'flex-start', cursor: 'pointer' }}>
        <span style={{ width: 26, height: 26, borderRadius: 999, background: '#fff' }} />
      </button>
    </div>
  );
}

export default function ManageDrinkDeposit({ categories = [] }) {
  const [s, setS] = useState(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [newAmount, setNewAmount] = useState('');
  const today = thaiTodayYmd();

  useEffect(() => {
    let stop = false;
    depositGet('getDepositSettings').then(r => { if (!stop) setS(normalizeDepositSettings(r.settings)); }).catch(e => { if (!stop) setErr(e.message); });
    return () => { stop = true; };
  }, []);

  const set = (patch) => { setS(cur => ({ ...cur, ...patch })); setMsg(''); };
  const cats = useMemo(() => (categories || []).filter(c => c && c.slug), [categories]);
  const chosen = useMemo(() => new Set(s ? depositCategorySlugs(s, cats) : []), [s, cats]);
  const toggleCat = (slug) => {
    const next = new Set(chosen);
    if (next.has(slug)) next.delete(slug); else next.add(slug);
    set({ categories: [...next] });
  };
  const addAmount = () => {
    const a = newAmount.replace(/\s+/g, ' ').trim().slice(0, 30);
    if (!a || s.amounts.includes(a) || s.amounts.length >= 10) return;
    set({ amounts: [...s.amounts, a] }); setNewAmount('');
  };

  const save = async () => {
    setSaving(true); setErr(''); setMsg('');
    try {
      const r = await depositPost('saveDepositSettings', { settings: s });
      setS(normalizeDepositSettings(r.settings));
      setMsg(`บันทึกแล้ว · อายุการฝาก ${r.settings.days} วัน`);
    } catch (e) { setErr(e.message); }
    setSaving(false);
  };

  if (!s) return <div className="admin-page" style={{ padding: '1.5rem' }}>{err ? <b style={{ color: '#b91c1c' }}>⚠️ {err}</b> : 'กำลังโหลด…'}</div>;

  return (
    <div className="admin-page" style={{ display: 'flex', flexDirection: 'column', gap: 16, color: '#141414' }}>
      <div>
        <h2 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}><Wine size={22} color="var(--accent-hover)" /> ตั้งค่าฝากเครื่องดื่ม</h2>
        <p style={{ margin: '4px 0 0', color: '#454545' }}>ใช้กับปุ่ม “ฝากเครื่องดื่ม” ในหน้าขายทุกเครื่องทุกสาขา — แก้แล้วกด “บันทึกการตั้งค่า” ด้านล่าง</p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))', gap: 16 }}>
        <section style={card}>
          <h3 style={h3}>อายุการฝาก</h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            {DEPOSIT_DAY_PRESETS.map(n => <button key={n} type="button" style={choice(s.days === n)} onClick={() => set({ days: n })}>{n} วัน</button>)}
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#454545', fontSize: '0.9rem' }}>หรือพิมพ์เอง
              <input type="number" min="1" max="365" value={s.days} onChange={e => set({ days: Math.max(1, Math.min(365, parseInt(e.target.value, 10) || 1)) })} style={{ ...input, width: 84 }} /> วัน
            </label>
          </div>
          <div style={{ borderRadius: 12, background: '#fde8eb', color: '#a50d25', padding: '0.7rem 0.9rem' }}>
            ฝากวันนี้ <b>{thaiShortDate(today)}</b> → หมดอายุ <b>{thaiShortDate(addDaysYmd(today, s.days))}</b>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, fontWeight: 600 }}>ขึ้นป้าย “ใกล้หมดอายุ” ก่อน
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <input type="number" min="0" max="60" value={s.warnDays} onChange={e => set({ warnDays: Math.max(0, Math.min(60, parseInt(e.target.value, 10) || 0)) })} style={{ ...input, width: 72 }} /> วัน
            </span>
          </label>
          <div style={{ fontSize: '0.85rem', color: '#5a5a5a' }}>เปลี่ยนอายุแล้วมีผลกับขวดที่ฝากใหม่เท่านั้น ขวดที่ฝากไว้แล้วใช้วันหมดอายุเดิม</div>
        </section>

        <section style={card}>
          <h3 style={h3}>เครื่องดื่มที่รับฝาก</h3>
          <div style={{ fontSize: '0.9rem', color: '#454545' }}>เลือกหมวดเมนู รายการเหล้าในหน้าฝากดึงจากหมวดที่เลือก{s.categories === null ? ' (ตอนนี้เลือกให้อัตโนมัติจากชื่อหมวด)' : ''}</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {cats.map(c => {
              const on = chosen.has(String(c.slug));
              return <button key={c.slug} type="button" aria-pressed={on} style={pill(on)} onClick={() => toggleCat(String(c.slug))}>{on ? '✓ ' : ''}{c.name}</button>;
            })}
            {cats.length === 0 && <span style={{ color: '#5a5a5a' }}>ยังไม่มีหมวดเมนู</span>}
          </div>
          <Toggle on={s.allowOther} onChange={v => set({ allowOther: v })} label="พิมพ์ชื่อเหล้าเองได้" hint="ปุ่ม “อื่น ๆ” สำหรับขวดที่ไม่มีในเมนู" />
          <div style={{ fontWeight: 700, marginTop: 2 }}>ตัวเลือกปริมาณ</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            {s.amounts.map(a => (
              <span key={a} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, minHeight: 40, borderRadius: 10, padding: '0 0.4rem 0 0.75rem', background: '#f4f4f4', fontWeight: 600 }}>
                {a}
                <button type="button" aria-label={`ลบตัวเลือก ${a}`} disabled={s.amounts.length <= 1} onClick={() => set({ amounts: s.amounts.filter(x => x !== a) })}
                  style={{ border: 0, background: 'transparent', cursor: 'pointer', width: 32, height: 32, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#5a5a5a' }}><X size={15} /></button>
              </span>
            ))}
            <span style={{ display: 'inline-flex', gap: 4 }}>
              <input value={newAmount} onChange={e => setNewAmount(e.target.value.slice(0, 30))} onKeyDown={e => { if (e.key === 'Enter') addAmount(); }} placeholder="เช่น เหลือ 2 แก้ว" aria-label="เพิ่มตัวเลือกปริมาณ" style={{ ...input, width: 170 }} />
              <button type="button" onClick={addAmount} aria-label="เพิ่มตัวเลือกปริมาณ" style={{ ...choice(false), minWidth: 44, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}><Plus size={18} /></button>
            </span>
          </div>
        </section>

        <section style={card}>
          <h3 style={h3}>การพิมพ์ป้าย</h3>
          <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, fontWeight: 600, flexWrap: 'wrap' }}>พิมพ์ออกเครื่อง
            <select value={s.printer} onChange={e => set({ printer: e.target.value })} style={{ ...input, maxWidth: '100%' }}>
              {DEPOSIT_PRINTER_TYPES.map(p => <option key={p.id} value={p.id}>{p.th}</option>)}
            </select>
          </label>
          <Toggle on={s.autoPrint} onChange={v => set({ autoPrint: v })} label="พิมพ์ป้ายทันทีที่กดบันทึก" hint="ปิดไว้ถ้าอยากกดพิมพ์เองทีละใบ" />
          <Toggle on={s.printStub} onChange={v => set({ printStub: v })} label="พิมพ์ใบรับฝากให้ลูกค้าด้วย" hint="ต่อท้ายป้าย ตัดแยกให้ลูกค้าเก็บไว้ใช้ตอนเบิก" />
          <Toggle on={s.requirePhone} onChange={v => set({ requirePhone: v })} label="บังคับใส่เบอร์โทร" hint="ช่วยค้นหาตอนลูกค้าทำใบหาย" />
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontWeight: 700, color: '#454545', fontSize: '0.9rem' }}>ข้อความท้ายป้าย
            <input value={s.footer} onChange={e => set({ footer: e.target.value.slice(0, 120) })} style={input} />
          </label>
          <div style={{ fontSize: '0.85rem', color: '#5a5a5a' }}>ป้ายพิมพ์ผ่าน Print Server ในร้าน รุ่น 1.23.0 ขึ้นไป (ดาวน์โหลดได้ที่ หลังบ้าน › เครื่องพิมพ์)</div>
        </section>

        <section style={card}>
          <h3 style={h3}>สิทธิ์พนักงาน</h3>
          {[['รับฝาก / เบิก / พิมพ์ซ้ำ', 'ฝาก / เบิกเครื่องดื่ม', 'แคชเชียร์ ผู้จัดการ แอดมิน'], ['เบิกขวดที่หมดอายุแล้ว / ลบรายการ', 'เบิกขวดที่หมดอายุแล้ว / ลบรายการฝาก', 'ผู้จัดการ แอดมิน']].map(([what, perm, who]) => (
            <div key={what} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '0.45rem 0', borderTop: '1px solid #f0f0f0', flexWrap: 'wrap' }}>
              <div><div style={{ fontWeight: 600 }}>{what}</div><div style={{ fontSize: '0.8rem', color: '#5a5a5a' }}>สิทธิ์ “{perm}”</div></div>
              <div style={{ color: '#454545', textAlign: 'right' }}>ค่าเริ่มต้น: {who}</div>
            </div>
          ))}
          <div style={{ fontSize: '0.85rem', color: '#5a5a5a' }}>ปรับได้ที่ หลังบ้าน › ตำแหน่งและสิทธิ์ · ทุกการรับฝาก เบิก และลบ บันทึกชื่อพนักงานและเวลาไว้ใน บันทึกการทำงาน</div>
        </section>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <button type="button" onClick={save} disabled={saving}
          style={{ minHeight: 50, borderRadius: 12, border: 0, background: '#c8102e', color: '#fff', padding: '0 1.6rem', fontSize: '1rem', fontWeight: 800, fontFamily: 'inherit', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 8, opacity: saving ? 0.6 : 1 }}>
          <Save size={18} /> {saving ? 'กำลังบันทึก…' : 'บันทึกการตั้งค่า'}
        </button>
        {msg && <b>{msg}</b>}
        {err && <b style={{ color: '#b91c1c' }}>⚠️ {err}</b>}
      </div>
    </div>
  );
}
