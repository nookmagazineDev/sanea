// ชิ้นส่วนหน้าจอที่หน้าหลังบ้าน "พนักงาน" และ "สต๊อก" ใช้ร่วมกัน
import React from 'react';
import './backoffice.css';

export function PageHead({ icon, title, sub, children }) {
  return (
    <div className="bo-card bo-head">
      <div className="bo-head-ic" aria-hidden="true">{icon}</div>
      <div className="bo-head-text"><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
      <div className="bo-head-actions">{children}</div>
    </div>
  );
}

export function Notice({ msg, onClose }) {
  if (!msg) return null;
  const bad = msg.startsWith('❌');
  return (
    <div className={`bo-notice ${bad ? 'bad' : 'good'}`} role="status">
      <span>{msg}</span>{onClose && <button type="button" onClick={onClose} aria-label="ปิด">✕</button>}
    </div>
  );
}

// ช่องกรอกตัวเลขที่ยอมทศนิยม (มือถือขึ้นแป้นตัวเลข)
export function NumInput({ value, onChange, placeholder = '', className = '', ...rest }) {
  return (
    <input type="text" inputMode="decimal" className={`bo-num ${className}`} value={value} placeholder={placeholder}
      onChange={e => { const v = e.target.value.replace(/[^\d.]/g, ''); if (/^\d*\.?\d*$/.test(v)) onChange(v); }} {...rest} />
  );
}
