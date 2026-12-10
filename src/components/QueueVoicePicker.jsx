import React, { useEffect, useState } from 'react';
import { Volume2 } from 'lucide-react';
import { onVoicesChanged, savedVoiceName, saveVoiceName, voiceGender, currentVoice, announceQueue, unlockAudio, cloudVoiceInfo } from '../utils/queue';

// ── เลือกเสียงเรียกคิวของเครื่องนี้ + ทดสอบเสียง ──
// dark = ใช้บนจอเรียกคิว (พื้นเข้ม)
const GENDER = { female: 'ผู้หญิง', male: 'ผู้ชาย' };

export default function QueueVoicePicker({ dark = false }) {
  const [voices, setVoices] = useState([]);
  const [name, setName] = useState(savedVoiceName);
  // เครื่อง API ตั้งเสียง Google ไว้ → ทุกเครื่องใช้เสียงผู้หญิงเดียวกัน ไม่ต้องเลือก
  const [cloud, setCloud] = useState(null);
  useEffect(() => onVoicesChanged(setVoices), []);
  useEffect(() => { let on = true; cloudVoiceInfo().then(i => { if (on) setCloud(i); }); return () => { on = false; }; }, []);

  const pick = (v) => { setName(v); saveVoiceName(v); };
  const test = () => { unlockAudio(); announceQueue('A001', '5', { repeat: 1, test: true }); };
  const active = currentVoice();
  const onlyMale = voices.length > 0 && voices.every(v => voiceGender(v) === 'male');
  const fg = dark ? '#fff' : '#141414';
  const sub = dark ? 'rgba(255,255,255,0.75)' : '#7a0a1c';

  const testBtn = (
    <button type="button" onClick={test}
      style={{ border: 'none', background: dark ? '#ffffff26' : '#ede9fe', color: dark ? '#fff' : '#6d28d9', borderRadius: 10, padding: '0.45rem 0.7rem', fontWeight: 800, fontFamily: 'inherit', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <Volume2 size={15} /> ทดสอบเสียง
    </button>
  );
  if (cloud && cloud.enabled) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ color: fg, fontWeight: 800, fontSize: '0.85rem' }}>ผู้หญิง · Google (เหมือนกันทุกเครื่อง)</span>
        {testBtn}
        {cloud.lastError && <span style={{ color: sub, fontSize: '0.78rem', fontWeight: 700, flexBasis: '100%' }}>Google ใช้ไม่ได้ล่าสุด: {cloud.lastError} — ระหว่างนี้ใช้เสียงของเครื่องแทน</span>}
      </div>
    );
  }
  if (!window.speechSynthesis) return null;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
      {voices.length > 0 ? (
        <select value={active ? active.name : name} onChange={e => pick(e.target.value)} aria-label="เสียงเรียกคิว"
          style={{ border: `1px solid ${dark ? '#ffffff55' : '#d0d0d0'}`, background: dark ? '#ffffff1a' : '#fff', color: fg, borderRadius: 10, padding: '0.4rem 0.5rem', fontFamily: 'inherit', fontWeight: 700, maxWidth: 260 }}>
          {voices.map(v => (
            <option key={v.name} value={v.name} style={{ color: '#141414' }}>
              {GENDER[voiceGender(v)] ? `${GENDER[voiceGender(v)]} · ` : ''}{v.name.replace(/^Microsoft\s+/, '').replace(/\s*-\s*Thai.*$/i, '').replace(/\s*Online\s*\(Natural\)/i, ' (ธรรมชาติ)')}
            </option>
          ))}
        </select>
      ) : (
        <span style={{ color: sub, fontSize: '0.8rem', fontWeight: 700 }}>เครื่องนี้ไม่มีเสียงอ่านภาษาไทย (มีแค่ติ๊งต่อง)</span>
      )}
      {testBtn}
      {onlyMale && (
        <span style={{ color: sub, fontSize: '0.78rem', fontWeight: 700, flexBasis: '100%' }}>
          เครื่องนี้มีแต่เสียงผู้ชาย — เปิดหน้านี้ด้วย Microsoft Edge จะมีเสียงผู้หญิง "Premwadee" ให้เลือก (ต้องต่ออินเทอร์เน็ต)
        </span>
      )}
    </div>
  );
}
