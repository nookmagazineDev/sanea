import React, { useMemo, useState } from 'react';
import { Plus, Save, Pencil, Trash2, X, ShieldCheck } from 'lucide-react';
import { API_URL } from '../../utils/api';
import { PERM_GROUPS, ADMIN_ONLY_PERMS, normalizeRoles, roleIdOf, isBuiltinRole, ADMIN_ROLE } from '../../utils/permissions';

// ── หลังบ้าน › ตั้งค่า › ตำแหน่งและสิทธิ์ ──
// ตารางเดียว: แถว = เมนู · คอลัมน์ = ตำแหน่ง · ติ๊ก = คนตำแหน่งนั้นเห็น/ใช้เมนูนั้นได้ (เซิร์ฟเวอร์เช็กซ้ำทุกคำสั่ง)
// แอดมินเห็นทุกเมนูเสมอ (กันล็อกตัวเองออก) · ตำแหน่งตั้งต้น 4 ตำแหน่งลบไม่ได้แต่แก้ชื่อ/สิทธิ์ได้
const COLORS = { admin: '#c8102e', manager: '#141414', cashier: '#059669', staff: '#5a5a5a' };
const EXTRA = ['#a50d25', '#c8102e', '#0891b2', '#65a30d', '#9333ea', '#dc2626'];
const colorOf = (id, idx) => COLORS[id] || EXTRA[idx % EXTRA.length];

export default function ManageRoles({ rolesCfg, users = [], onSaved }) {
  const initial = useMemo(() => normalizeRoles(rolesCfg || null), [rolesCfg]);
  const [roles, setRoles] = useState(() => initial.roles.map(r => ({ ...r, perms: [...r.perms] })));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [adding, setAdding] = useState(null); // { name, from }

  const countOf = (rid) => users.filter(u => roleIdOf(u, initial) === rid).length;

  const toggle = (rid, key) => {
    if (rid === ADMIN_ROLE || ADMIN_ONLY_PERMS.has(key)) return;
    setRoles(prev => prev.map(r => (r.id !== rid ? r : { ...r, perms: r.perms.includes(key) ? r.perms.filter(k => k !== key) : [...r.perms, key] })));
    setDirty(true);
  };
  const rename = (rid) => {
    const r = roles.find(x => x.id === rid);
    const name = window.prompt('ชื่อตำแหน่ง', r ? r.name : '');
    if (!name || !name.trim()) return;
    setRoles(prev => prev.map(x => (x.id === rid ? { ...x, name: name.trim().slice(0, 40) } : x)));
    setDirty(true);
  };
  const remove = (rid) => {
    const n = countOf(rid);
    const r = roles.find(x => x.id === rid);
    if (!window.confirm(`ลบตำแหน่ง "${r ? r.name : rid}"?${n ? `\nพนักงาน ${n} คนในตำแหน่งนี้จะกลับไปใช้สิทธิ์ตามเดิม (แคชเชียร์/พนักงาน)` : ''}`)) return;
    setRoles(prev => prev.filter(x => x.id !== rid));
    setDirty(true);
  };
  const addRole = () => {
    const name = String(adding.name || '').trim().slice(0, 40);
    if (!name) return;
    if (roles.some(r => r.name === name)) { alert('มีตำแหน่งชื่อนี้แล้ว'); return; }
    const src = roles.find(r => r.id === adding.from);
    const id = `r${Date.now().toString(36)}`;
    setRoles(prev => [...prev, { id, name, perms: src ? src.perms.filter(k => !ADMIN_ONLY_PERMS.has(k)) : [], builtin: false }]);
    setAdding(null);
    setDirty(true);
  };

  const save = async () => {
    setSaving(true); setMsg('');
    try {
      const payload = roles.map(({ id, name, perms }) => ({ id, name, perms }));
      const res = await fetch(API_URL, {
        method: 'POST', headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ action: 'saveRoles', roles: payload })
      });
      const json = await res.json().catch(() => null);
      if (!json || json.success !== true) {
        throw new Error(json && /Unknown action/i.test(json.error || '')
          ? 'API ที่เครื่อง SQL ยังเป็นรุ่นเก่า — รัน update-all.bat ก่อน'
          : (json && json.error) || 'เซิร์ฟเวอร์ไม่ตอบ success');
      }
      setDirty(false);
      setMsg('✅ บันทึกแล้ว — เครื่องอื่นเห็นผลภายใน 1 นาที (หรือกด F5)');
      if (onSaved) onSaved({ roles: json.roles || payload, assign: initial.assign });
    } catch (e) {
      setMsg(`❌ บันทึกไม่สำเร็จ: ${e.message || e}`);
    }
    setSaving(false);
  };

  const box = (on, locked, color) => (
    <span style={{
      display: 'inline-flex', width: 24, height: 24, borderRadius: 7, alignItems: 'center', justifyContent: 'center', fontWeight: 900, fontSize: 15,
      ...(on ? { background: locked ? '#c4b5fd' : color, color: '#fff' } : { border: '2px solid #d0d0d0', background: locked ? '#f1f1f1' : '#fff' })
    }}>{on ? '✓' : ''}</span>
  );

  return (
    <div style={{ maxWidth: 1080, color: 'var(--text-main)' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '1.6rem', fontWeight: 900, display: 'flex', alignItems: 'center', gap: '0.5rem' }}><ShieldCheck size={26} /> ตำแหน่งและสิทธิ์</h1>
          <div style={{ color: 'var(--text-muted)', fontSize: '0.9rem', marginTop: 4 }}>
            ติ๊กว่าแต่ละตำแหน่งเห็นเมนูอะไรบ้าง · เมนูที่ไม่ได้ติ๊กจะไม่ขึ้นในหน้าขายและหลังบ้านของคนตำแหน่งนั้น และใช้คำสั่งนั้นไม่ได้
          </div>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button data-testid="roles-add" onClick={() => setAdding({ name: '', from: 'staff' })}
            style={{ padding: '0.6rem 1rem', borderRadius: 10, border: '1.5px dashed #a50d25', color: '#8e0b20', fontWeight: 800, background: '#fdf2f4', cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 4 }}>
            <Plus size={16} /> เพิ่มตำแหน่ง
          </button>
          <button data-testid="roles-save" onClick={save} disabled={!dirty || saving}
            style={{ padding: '0.6rem 1.2rem', borderRadius: 10, border: 'none', background: dirty ? '#16a34a' : '#d0d0d0', color: '#fff', fontWeight: 800, cursor: dirty && !saving ? 'pointer' : 'not-allowed', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Save size={16} /> {saving ? 'กำลังบันทึก…' : 'บันทึก'}
          </button>
        </div>
      </div>
      {msg && <div style={{ marginTop: '0.8rem', fontWeight: 700, color: msg.startsWith('❌') ? '#b91c1c' : '#15803d' }}>{msg}</div>}

      <div style={{ background: '#fff', border: '1px solid #e4e4e4', borderRadius: 14, overflowX: 'auto', marginTop: '1rem' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 640 }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left', padding: '0.7rem 0.9rem', fontSize: '0.85rem', color: '#5a5a5a', position: 'sticky', left: 0, background: '#fff' }}>เมนู</th>
              {roles.map((r, i) => {
                const c = colorOf(r.id, i);
                const builtin = isBuiltinRole(r.id);
                return (
                  <th key={r.id} style={{ padding: '0.7rem 0.4rem', textAlign: 'center', minWidth: 110, background: builtin ? '#fff' : '#fdf2f4' }}>
                    <div style={{ display: 'inline-block', padding: '0.25rem 0.7rem', borderRadius: 999, background: `${c}1a`, color: c, fontWeight: 800, fontSize: '0.84rem', whiteSpace: 'nowrap' }}>{r.name}</div>
                    <div style={{ fontSize: '0.7rem', color: '#7a7a7a', fontWeight: 600, marginTop: 3, display: 'flex', gap: 6, justifyContent: 'center', alignItems: 'center' }}>
                      <span>{countOf(r.id)} คน</span>
                      {r.id === ADMIN_ROLE ? <span>· 🔒 ทุกเมนู</span> : (
                        <>
                          <button title="แก้ชื่อ" onClick={() => rename(r.id)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#5a5a5a', padding: 0, display: 'flex' }}><Pencil size={13} /></button>
                          {!builtin && <button data-testid={`roles-delete-${r.id}`} title="ลบตำแหน่ง" onClick={() => remove(r.id)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#dc2626', padding: 0, display: 'flex' }}><Trash2 size={13} /></button>}
                        </>
                      )}
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {PERM_GROUPS.map(g => (
              <React.Fragment key={g.th}>
                <tr><td colSpan={roles.length + 1} style={{ padding: '0.7rem 0.9rem 0.35rem', fontWeight: 800, color: '#454545', fontSize: '0.8rem', background: '#f8f8f8', borderTop: '1px solid #e4e4e4' }}>{g.th}</td></tr>
                {g.items.map(item => (
                  <tr key={item.key} style={{ borderTop: '1px solid #f1f1f1' }}>
                    <td style={{ padding: '0.45rem 0.9rem', fontSize: '0.88rem', fontWeight: 600, position: 'sticky', left: 0, background: '#fff' }}>
                      {item.th}
                      {item.adminOnly && <span title="บันทึกได้เฉพาะแอดมินสำนักงานใหญ่" style={{ marginLeft: 6, fontSize: '0.7rem', color: '#c8102e', fontWeight: 700 }}>🔒 แอดมิน</span>}
                    </td>
                    {roles.map((r, i) => {
                      const locked = r.id === ADMIN_ROLE || ADMIN_ONLY_PERMS.has(item.key);
                      const on = r.id === ADMIN_ROLE || r.perms.includes(item.key);
                      return (
                        <td key={r.id} style={{ textAlign: 'center', padding: '0.35rem', background: isBuiltinRole(r.id) ? undefined : '#fdf2f4' }}>
                          <button data-testid={`perm-${r.id}-${item.key}`} aria-pressed={on} disabled={locked} onClick={() => toggle(r.id, item.key)}
                            style={{ background: 'none', border: 'none', padding: 2, cursor: locked ? 'not-allowed' : 'pointer' }}>
                            {box(on, locked, colorOf(r.id, i))}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ marginTop: '0.8rem', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
        กำหนดตำแหน่งให้พนักงานแต่ละคนที่ หลังบ้าน › ผู้ใช้ระบบ POS · แอดมินเห็นทุกเมนูเสมอ · เมนูที่มี 🔒 แอดมิน บันทึกได้เฉพาะแอดมินสำนักงานใหญ่
        · "ชำระเงินได้/ไม่ได้" ยังตั้งรายคนที่หน้าผู้ใช้ระบบ POS เหมือนเดิม
      </div>

      {adding && (
        <div onMouseDown={e => { if (e.target === e.currentTarget) setAdding(null); }}
          style={{ position: 'fixed', inset: 0, background: 'rgba(20,20,20,0.45)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
          <div style={{ background: '#fff', borderRadius: 16, width: 'min(440px, 100%)', padding: '1.3rem 1.4rem', boxShadow: '0 24px 60px rgba(0,0,0,0.25)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <div style={{ fontSize: '1.2rem', fontWeight: 900 }}>＋ เพิ่มตำแหน่ง</div>
              <button onClick={() => setAdding(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#7a7a7a' }}><X size={20} /></button>
            </div>
            <div style={{ fontSize: '0.85rem', fontWeight: 700, color: '#454545', marginBottom: 4 }}>ชื่อตำแหน่ง</div>
            <input data-testid="roles-new-name" autoFocus value={adding.name} onChange={e => setAdding(a => ({ ...a, name: e.target.value }))} placeholder="เช่น หัวหน้ากะ"
              onKeyDown={e => { if (e.key === 'Enter') addRole(); }}
              style={{ width: '100%', boxSizing: 'border-box', border: '1.5px solid #c8102e', borderRadius: 10, padding: '0.6rem 0.8rem', fontWeight: 700, fontFamily: 'inherit', fontSize: '0.95rem', marginBottom: '0.9rem', outline: 'none' }} />
            <div style={{ fontSize: '0.85rem', fontWeight: 700, color: '#454545', marginBottom: 4 }}>เริ่มจากสิทธิ์ของ</div>
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', marginBottom: '0.6rem' }}>
              {[{ id: '', name: 'ว่าง (ไม่ติ๊กอะไร)' }, ...roles.filter(r => r.id !== ADMIN_ROLE)].map(r => (
                <button key={r.id || 'empty'} onClick={() => setAdding(a => ({ ...a, from: r.id }))}
                  style={{ padding: '0.4rem 0.75rem', borderRadius: 999, fontSize: '0.82rem', fontWeight: 700, border: 'none', cursor: 'pointer', fontFamily: 'inherit', ...(adding.from === r.id ? { background: '#059669', color: '#fff' } : { background: '#f1f1f1', color: '#454545' }) }}>
                  {r.name}
                </button>
              ))}
            </div>
            <div style={{ fontSize: '0.78rem', color: '#5a5a5a', marginBottom: '1.1rem' }}>เพิ่มแล้วไปติ๊ก/เอาติ๊กออกในตารางได้อีก แล้วกด "บันทึก"</div>
            <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
              <button onClick={() => setAdding(null)} style={{ padding: '0.55rem 1.1rem', borderRadius: 10, background: '#f1f1f1', border: 'none', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>ยกเลิก</button>
              <button data-testid="roles-new-confirm" onClick={addRole} disabled={!String(adding.name || '').trim()}
                style={{ padding: '0.55rem 1.2rem', borderRadius: 10, background: String(adding.name || '').trim() ? '#a50d25' : '#d0d0d0', color: '#fff', border: 'none', fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit' }}>เพิ่มตำแหน่ง</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
