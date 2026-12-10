// ── ตั้งราคาเมนูคิดค่าบริการตามเวลา (ทีละ 15 นาที) — ใช้ในหน้าต่างแก้ไขเมนู ──
import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { BLOCK_MIN, DEFAULT_TIME_PRICING, chargeFor, chargeBreakdown, fmtBaht, fmtMinutes, normalizeTimePricing } from '../../utils/timePricing';

const box = { border: '1px solid var(--border-color, rgba(255,255,255,0.12))', borderRadius: 10, padding: '0.75rem', background: 'rgba(255,255,255,0.03)' };
const row = { display: 'flex', alignItems: 'center', gap: '0.5rem' };
const small = { fontSize: '0.78rem', color: 'var(--text-muted)' };

export default function TimePricingEditor({ value, onChange, lang = 'th' }) {
  const th = lang === 'th';
  const cfg = value || DEFAULT_TIME_PRICING;
  const steps = Array.isArray(cfg.steps) ? cfg.steps : [];
  const [flat, setFlat] = useState('');
  const [testMin, setTestMin] = useState(67);

  const set = (patch) => onChange({ ...cfg, ...patch });
  const setStep = (i, price) => set({ steps: steps.map((s, k) => (k === i ? { ...s, price } : s)) });
  const addStep = () => {
    const last = steps.length ? Number(steps[steps.length - 1].min) || 0 : 0;
    set({ steps: [...steps, { min: last + BLOCK_MIN, price: '' }] });
  };
  const removeStep = (i) => set({ steps: steps.filter((_, k) => k !== i).map((s, k) => ({ ...s, min: (k + 1) * BLOCK_MIN })) });
  const applyFlat = () => {
    const v = Number(flat);
    if (!Number.isFinite(v) || v <= 0) return;
    set({ steps: [{ min: BLOCK_MIN, price: v }], extra: v });
  };

  const norm = normalizeTimePricing(cfg);
  const test = norm ? chargeFor(Number(testMin) || 0, norm) : null;
  const parts = test ? chargeBreakdown(test.billedMin, norm) : [];
  const graceOpts = [0, 3, 5, 7, 10];
  const minOpts = [0, 15, 30, 45, 60, 90, 120];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
      <div style={{ ...box, ...row, flexWrap: 'wrap' }}>
        <span style={{ fontSize: '0.85rem' }}>⚡ {th ? 'ราคาเท่ากันทุก 15 นาที' : 'Same price every 15 min'}</span>
        <input type="number" min="0" step="any" placeholder="฿" value={flat} onChange={e => setFlat(e.target.value)} style={{ width: 110 }} />
        <button type="button" className="admin-btn secondary" onClick={applyFlat} style={{ padding: '0.4rem 0.8rem', fontSize: '0.82rem' }}>
          {th ? 'ใส่ให้' : 'Apply'}
        </button>
        <span style={small}>{th ? 'หรือตั้งเป็นช่วงด้านล่าง (ช่วงยาวถูกลงได้)' : 'or set tiers below'}</span>
      </div>

      <div style={box}>
        <div style={{ ...small, marginBottom: '0.5rem' }}>{th ? 'ราคารวมของแต่ละช่วงเวลา (นับจากเริ่ม)' : 'Total price for each duration'}</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
          {steps.map((s, i) => (
            <div key={i} style={row}>
              <span style={{ width: 120, fontSize: '0.88rem' }}>{th ? 'ใช้ไม่เกิน' : 'Up to'} {fmtMinutes(s.min)}</span>
              <span>฿</span>
              <input type="number" min="0" step="any" value={s.price} onChange={e => setStep(i, e.target.value)} style={{ width: 120 }} />
              {i === steps.length - 1 && steps.length > 1 && (
                <button type="button" className="admin-btn secondary" onClick={() => removeStep(i)} title={th ? 'ลบช่วง' : 'Remove'} style={{ padding: '0.35rem 0.5rem' }}>
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          ))}
        </div>
        <button type="button" className="admin-btn secondary" onClick={addStep} style={{ marginTop: '0.5rem', padding: '0.35rem 0.75rem', fontSize: '0.82rem' }}>
          <Plus size={14} /> {th ? 'เพิ่มช่วง +15 นาที' : 'Add +15 min tier'}
        </button>
        <div style={{ ...row, marginTop: '0.75rem', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '0.88rem' }}>{th ? 'เกินจากนั้น คิดเพิ่ม ฿' : 'After that, add ฿'}</span>
          <input type="number" min="0" step="any" value={cfg.extra} onChange={e => set({ extra: e.target.value })} style={{ width: 110 }} />
          <span style={{ fontSize: '0.88rem' }}>{th ? 'ต่อทุก 15 นาที' : 'per 15 min'}</span>
        </div>
      </div>

      <div style={{ ...row, flexWrap: 'wrap', gap: '1rem' }}>
        <label style={{ ...row, margin: 0 }}>
          {th ? 'ผ่อนผัน' : 'Grace'}
          <select value={cfg.grace || 0} onChange={e => set({ grace: Number(e.target.value) })} style={{ width: 'auto' }}>
            {graceOpts.map(g => <option key={g} value={g}>{g ? `${g} ${th ? 'นาที' : 'min'}` : (th ? 'ไม่มี' : 'None')}</option>)}
          </select>
        </label>
        <label style={{ ...row, margin: 0 }}>
          {th ? 'คิดขั้นต่ำ' : 'Minimum'}
          <select value={cfg.minMinutes || 0} onChange={e => set({ minMinutes: Number(e.target.value) })} style={{ width: 'auto' }}>
            {minOpts.map(m => <option key={m} value={m}>{m ? fmtMinutes(m) : (th ? 'ไม่มี (15 นาที)' : 'None (15 min)')}</option>)}
          </select>
        </label>
      </div>
      <div style={small}>
        {th ? 'ผ่อนผัน = เกินช่วงไม่ถึงกี่นาทียังไม่คิดช่วงถัดไป · ไม่จำกัดจำนวนโต๊ะ/เบย์ที่เปิดพร้อมกัน' : 'Grace = minutes over a tier not yet charged'}
      </div>

      <div style={{ ...box, borderStyle: 'dashed' }}>
        <div style={{ ...row, flexWrap: 'wrap' }}>
          <span style={{ fontSize: '0.88rem' }}>🧮 {th ? 'ลองคิด: ใช้' : 'Try: used'}</span>
          <input type="number" min="0" value={testMin} onChange={e => setTestMin(e.target.value)} style={{ width: 90 }} />
          <span style={{ fontSize: '0.88rem' }}>{th ? 'นาที' : 'min'}</span>
          {test && (
            <strong style={{ marginLeft: 'auto', fontSize: '1.05rem', color: 'var(--accent)' }}>฿{fmtBaht(test.amount)}</strong>
          )}
        </div>
        {test ? (
          <div style={{ ...small, marginTop: '0.35rem' }}>
            {th ? 'คิด' : 'Billed'} {fmtMinutes(test.billedMin)}
            {parts.length > 0 && ` = ${parts.map(p => `${p.label} ฿${fmtBaht(p.amount)}`).join(' + ')}`}
            {` · ${th ? 'เกิน' : 'over'} ${fmtMinutes(test.nextAt)} → ฿${fmtBaht(test.nextAmount)}`}
          </div>
        ) : (
          <div style={{ ...small, marginTop: '0.35rem', color: 'var(--danger, #f87171)' }}>{th ? 'ใส่ราคาอย่างน้อย 1 ช่วง' : 'Enter at least one price'}</div>
        )}
      </div>
    </div>
  );
}
