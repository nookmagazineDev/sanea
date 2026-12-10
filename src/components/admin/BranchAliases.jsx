// หลังบ้าน > สาขา > รหัสสาขาเดิม (QR เก่า)
// QR โต๊ะที่พิมพ์ไปแล้วด้วยรหัสเก่า (เช่น ?b=admin) → ให้ทุกอย่าง (เมนู โต๊ะ ออเดอร์ QR จ่ายเงิน) ลงสาขาจริง ไม่ต้องพิมพ์ QR ใหม่
import React, { useState } from 'react';
import { Plus, Save, Trash2, QrCode } from 'lucide-react';
import { API_URL } from '../../utils/api';

const cleanKey = (v) => String(v || '').trim().replace(/\s+/g, '').toLowerCase();
const readAliases = () => {
  try { return Object.entries(JSON.parse(localStorage.getItem('pos_settings') || '{}').branchAliases || {}).map(([from, to]) => ({ from, to })); } catch { return []; }
};

export default function BranchAliases({ branches }) {
  const [rows, setRows] = useState(readAliases);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const ids = branches.map(b => String(b.id));
  const firstId = ids[0] || '';

  const set = (i, field, value) => { setRows(r => r.map((x, j) => (j === i ? { ...x, [field]: value } : x))); setDirty(true); };
  const add = () => { setRows(r => [...r, { from: r.some(x => cleanKey(x.from) === 'admin') ? '' : 'admin', to: firstId }]); setDirty(true); };
  const remove = (i) => { setRows(r => r.filter((_, j) => j !== i)); setDirty(true); };

  const save = async () => {
    const aliases = {};
    for (const r of rows) {
      const k = cleanKey(r.from);
      if (!k) continue;
      if (ids.some(id => id.toLowerCase() === k)) { setMsg(`❌ "${r.from}" เป็นรหัสสาขาจริงอยู่แล้ว`); return; }
      if (!r.to) { setMsg(`❌ เลือกสาขาปลายทางของ "${r.from}"`); return; }
      aliases[k] = r.to;
    }
    setSaving(true); setMsg('');
    try {
      const res = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ action: 'saveBranchAliases', aliases }) });
      const json = await res.json().catch(() => null);
      if (!json || json.success !== true) throw new Error((json && json.error) || 'เซิร์ฟเวอร์ไม่ตอบ success');
      try {
        const s = JSON.parse(localStorage.getItem('pos_settings') || '{}');
        if (Object.keys(json.aliases || {}).length) s.branchAliases = json.aliases; else delete s.branchAliases;
        localStorage.setItem('pos_settings', JSON.stringify(s));
        window.dispatchEvent(new Event('pos_settings_changed'));
      } catch {}
      setRows(Object.entries(json.aliases || {}).map(([from, to]) => ({ from, to })));
      setDirty(false); setMsg('✅ บันทึกแล้ว — สแกน QR เก่าได้ทันที');
      setTimeout(() => setMsg(''), 4000);
    } catch (e) {
      const reason = String(e.message || e);
      setMsg(/Unknown action/i.test(reason) ? '❌ API ยังเป็นรุ่นเก่า — รัน update-all.bat ที่เครื่อง SQL ก่อน' : `❌ บันทึกไม่สำเร็จ: ${reason}`);
    }
    setSaving(false);
  };

  const box = { background: '#fff', border: '1px solid rgba(0,0,0,0.1)', borderRadius: 14, padding: '1rem 1.1rem', marginTop: '1.5rem' };
  const field = { padding: '0.55rem 0.7rem', border: '1px solid rgba(0,0,0,0.15)', borderRadius: 9, fontFamily: 'inherit', fontSize: '0.92rem', background: '#fff', color: 'var(--text-main)' };
  const btn = { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0.5rem 0.9rem', borderRadius: 9, border: '1px solid rgba(0,0,0,0.15)', background: '#fff', cursor: 'pointer', fontFamily: 'inherit', fontWeight: 700 };

  return (
    <div style={box} data-testid="branch-aliases">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <QrCode size={20} color="var(--accent-hover)" />
        <b style={{ fontSize: '1.05rem' }}>รหัสสาขาเดิม (QR เก่า)</b>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
          {msg && <span style={{ fontWeight: 700, fontSize: '0.88rem' }}>{msg}</span>}
          <button type="button" style={btn} onClick={add}><Plus size={16} /> เพิ่ม</button>
          <button type="button" style={{ ...btn, background: dirty ? 'var(--accent)' : '#f1f1f1', border: 'none' }} onClick={save} disabled={saving || !dirty}><Save size={16} /> {saving ? 'กำลังบันทึก…' : 'บันทึก'}</button>
        </span>
      </div>
      <p style={{ margin: '0.35rem 0 0.8rem', color: 'var(--text-muted)', fontSize: '0.84rem' }}>
        QR โต๊ะที่พิมพ์ไปแล้วด้วยรหัสเก่า (ในลิงก์มี <code>?b=admin</code>) — ตั้งให้ลงสาขาจริง แล้วเมนู ผังโต๊ะ ออเดอร์ และ QR รับเงินจะเป็นของสาขานั้นทั้งหมด ไม่ต้องพิมพ์ QR ใหม่
      </p>
      {!rows.length ? <div style={{ color: 'var(--text-muted)', fontSize: '0.88rem', padding: '0.4rem 0' }}>ยังไม่ได้ตั้ง — กด "เพิ่ม"</div> : rows.map((r, i) => (
        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>รหัสใน QR</span>
          <input style={{ ...field, width: 140 }} value={r.from} placeholder="admin" aria-label="รหัสใน QR" onChange={e => set(i, 'from', e.target.value)} />
          <span style={{ fontWeight: 800 }}>→</span>
          <select style={{ ...field, minWidth: 170 }} value={r.to} aria-label="ลงสาขา" onChange={e => set(i, 'to', e.target.value)}>
            <option value="">— เลือกสาขา —</option>
            {branches.map(b => <option key={b.id} value={b.id}>{b.name && b.name !== b.id ? `${b.name} (${b.id})` : b.id}</option>)}
          </select>
          <button type="button" style={{ ...btn, color: '#dc2626' }} onClick={() => remove(i)} aria-label="ลบ"><Trash2 size={16} /></button>
        </div>
      ))}
    </div>
  );
}
