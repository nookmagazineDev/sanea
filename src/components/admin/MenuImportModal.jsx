// หลังบ้าน › จัดการเมนู › นำเข้าจากชีท — แทนที่เมนูเดิมด้วยรายการในไฟล์ (.xlsx / .csv)
// เมนูเดิมถูก "ปิดใช้งาน" ไม่ได้ลบ · ทุกเมนูที่นำเข้าเป็นวัตถุดิบในตัว (ขาย 1 ตัดสต็อก 1)
import React, { useMemo, useRef, useState } from 'react';
import { X, Upload } from 'lucide-react';
import { readSheetFile, rowsToItems, downloadCsv } from '../../utils/sheetImport';
import { guessCategory, priceHintFromName, MENU_UNITS, DEFAULT_MIN_STOCK, notifyMenuStockChanged, postJson } from '../../utils/menuStock';
import './menuStock.css';

const Steps = ({ step }) => (
  <div className="ms-steps">
    {['เลือกไฟล์', 'ตรวจรายการ', 'ยืนยันแทนที่'].map((label, i) => (
      <div key={label} className={`ms-step ${step === i + 1 ? 'on' : step > i + 1 ? 'done' : ''}`}><b>{step > i + 1 ? '✓' : i + 1}</b>{label}</div>
    ))}
  </div>
);

export default function MenuImportModal({ menuItems = [], categories = [], onClose, onImported }) {
  const [step, setStep] = useState(1);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [backup, setBackup] = useState(true);
  const [result, setResult] = useState(null);
  const fileRef = useRef(null);

  const catNames = useMemo(() => [...new Set([
    ...categories.map(c => c.name).filter(Boolean),
    'เครื่องดื่ม', 'ขนม', 'อาหาร', 'เบียร์ / สุรา', 'ของใช้กอล์ฟ'
  ])], [categories]);
  const activeOld = menuItems.filter(m => m.isActive !== false).length;

  const pick = async (file) => {
    if (!file) return;
    setErr(''); setBusy(true);
    try {
      const items = rowsToItems(await readSheetFile(file));
      if (!items.length) throw new Error('ไม่พบรายการสินค้าในไฟล์ — คอลัมน์ A ต้องเป็นชื่อสินค้า คอลัมน์ B เป็นราคา');
      const seen = new Set();
      setRows(items.map(it => {
        const g = guessCategory(it.name);
        const key = it.name.trim().toLowerCase();
        const dup = seen.has(key); seen.add(key);
        return {
          include: !dup, dup, name: it.name, price: it.price, hint: it.price == null ? priceHintFromName(it.name) : null,
          category: it.category || g.category, unit: it.unit || g.unit,
          minStock: it.minStock != null && Number.isFinite(it.minStock) ? it.minStock : DEFAULT_MIN_STOCK,
          existing: menuItems.some(m => String(m.name || '').trim().toLowerCase() === key)
        };
      }));
      setFileName(file.name);
      setStep(2);
    } catch (e) { setErr(e.message || String(e)); }
    setBusy(false);
  };

  const setRow = (i, patch) => setRows(prev => prev.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const chosen = rows.filter(r => r.include);
  const priced = chosen.filter(r => r.price != null).length;
  const hints = rows.filter(r => r.include && r.price == null && r.hint != null).length;
  const acceptHints = () => setRows(prev => prev.map(r => (r.price == null && r.hint != null ? { ...r, price: r.hint, hint: null } : r)));

  const runImport = async () => {
    setBusy(true); setErr('');
    try {
      if (backup && menuItems.length) {
        const catName = (slug) => (categories.find(c => c.slug === slug) || {}).name || slug || '';
        downloadCsv(`เมนูเดิม-สำรอง-${new Date().toISOString().slice(0, 10)}.csv`, [
          ['รหัส', 'ชื่อ', 'ชื่ออังกฤษ', 'หมวด', 'ราคา', 'ราคาแยกประเภท', 'เปิดขาย'],
          ...menuItems.map(m => [m.id, m.name, m.nameEn, catName(m.category), m.price, JSON.stringify(m.prices || []), m.isActive !== false ? 'เปิด' : 'ซ่อน'])
        ]);
      }
      const r = await postJson('importMenuSheet', {
        items: chosen.map(r => ({ name: r.name.trim(), price: r.price, category: r.category.trim(), unit: r.unit, minStock: r.minStock }))
      });
      setResult(r);
      setStep(4);
      notifyMenuStockChanged();
      onImported && onImported(r);
    } catch (e) { setErr(e.message || String(e)); }
    setBusy(false);
  };

  return (
    <div className="admin-modal-overlay">
      <div className="admin-modal" style={{ maxWidth: 940, width: '96vw' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.9rem' }}>
          <div>
            <h2 style={{ margin: 0 }}>⇪ นำเข้าเมนูจากชีท</h2>
            {fileName && <span className="ms-muted">{fileName}</span>}
          </div>
          <button type="button" style={{ background: 'none', border: 'none', cursor: 'pointer' }} onClick={onClose} disabled={busy}><X size={22} /></button>
        </div>
        {step <= 3 && <Steps step={step} />}

        {step === 1 && (
          <div>
            <div className="ms-info" style={{ marginBottom: '0.9rem' }}>
              รองรับไฟล์ <b>.xlsx</b> หรือ <b>.csv</b> · คอลัมน์ A = ชื่อสินค้า · คอลัมน์ B = ราคา (ว่างหรือ “-” = ยังไม่มีราคา)
              · ถ้ามีหัวคอลัมน์ “หมวด” “หน่วย” “ขั้นต่ำ” ระบบอ่านให้ด้วย
            </div>
            <input ref={fileRef} type="file" accept=".xlsx,.csv,.txt" style={{ display: 'none' }} onChange={e => { pick(e.target.files[0]); e.target.value = ''; }} />
            <button type="button" className="admin-btn" onClick={() => fileRef.current && fileRef.current.click()} disabled={busy}>
              <Upload size={18} /> {busy ? 'กำลังอ่านไฟล์…' : 'เลือกไฟล์ชีท'}
            </button>
          </div>
        )}

        {step === 2 && (
          <div>
            <div className="ms-sum">
              <div><b>{chosen.length}</b> รายการที่จะนำเข้า</div>
              <div><b>{priced}</b> มีราคา → เปิดขายทันที</div>
              <div className="grey"><b>{chosen.length - priced}</b> ไม่มีราคา → นำเข้าแต่ปิดขายไว้ จนกว่าจะใส่ราคา</div>
            </div>
            {hints > 0 && (
              <div className="ms-info" style={{ marginBottom: '0.7rem', display: 'flex', gap: '0.6rem', alignItems: 'center', flexWrap: 'wrap' }}>
                <span>มี {hints} รายการที่ไม่มีราคาแต่มีตัวเลขในชื่อ (เช่น ถุงมือ 250) — กรอบม่วงคือราคาที่ระบบเดา</span>
                <button type="button" className="ms-btn-sm" onClick={acceptHints}>ใช้ราคาที่เดาทั้งหมด</button>
              </div>
            )}
            <div className="ms-scroll">
              <table>
                <thead><tr><th></th><th>ชื่อสินค้า</th><th>หมวด (แก้ได้)</th><th style={{ textAlign: 'right' }}>ราคา ฿</th><th>หน่วย</th><th style={{ textAlign: 'right' }}>แจ้งเตือน ≤</th></tr></thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} style={{ opacity: r.include ? 1 : 0.45 }}>
                      <td><input type="checkbox" checked={r.include} onChange={e => setRow(i, { include: e.target.checked })} title={r.dup ? 'ชื่อซ้ำกับแถวก่อนหน้า' : ''} /></td>
                      <td>
                        {r.name}
                        {r.existing && <span className="ms-badge unset" style={{ marginLeft: 6 }} title="ชื่อตรงกับเมนูเดิม — ใช้รหัสเดิม อัปเดตราคา/หมวด">เมนูเดิม</span>}
                        {r.dup && <span className="ms-badge out" style={{ marginLeft: 6 }}>ชื่อซ้ำ</span>}
                      </td>
                      <td>
                        <input type="text" list="ms-cat-list" value={r.category} onChange={e => setRow(i, { category: e.target.value })} />
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <input
                          className={`ms-inline ${r.price == null ? (r.hint != null ? 'hint' : 'empty') : ''}`}
                          inputMode="decimal" style={{ width: 80 }}
                          value={r.price == null ? '' : r.price}
                          placeholder={r.hint != null ? `${r.hint} ?` : 'ไม่มี'}
                          onChange={e => { const v = e.target.value.trim(); setRow(i, { price: v === '' ? null : (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : r.price) }); }}
                        />
                      </td>
                      <td>
                        <select value={r.unit} onChange={e => setRow(i, { unit: e.target.value })}>
                          {[...new Set([r.unit, ...MENU_UNITS])].map(u => <option key={u} value={u}>{u}</option>)}
                        </select>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <input className="ms-inline" inputMode="decimal" style={{ width: 60 }} value={r.minStock}
                          onChange={e => { const v = e.target.value; setRow(i, { minStock: v === '' ? '' : Number.isFinite(Number(v)) ? Number(v) : r.minStock }); }} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <datalist id="ms-cat-list">{catNames.map(n => <option key={n} value={n} />)}</datalist>
            </div>
            <p className="ms-muted" style={{ margin: '0.5rem 0 0' }}>
              สต็อกเริ่มต้นเป็น “ยังไม่ตั้ง” ทุกรายการ (ยังขายได้ ไม่ตัดสต็อก) — ไปตั้งยอดที่ หลังบ้าน › ตั้ง / ปรับสต็อกเมนู · หมวดที่ยังไม่มีระบบสร้างให้
            </p>
            {err && <div className="ms-warn" style={{ marginTop: '0.7rem' }}>❌ {err}</div>}
            <div className="ms-foot">
              <button type="button" className="admin-btn secondary" onClick={() => { setStep(1); setRows([]); setFileName(''); }}>เลือกไฟล์ใหม่</button>
              <button type="button" className="admin-btn" onClick={() => setStep(3)} disabled={!chosen.length}>ถัดไป: ยืนยันแทนที่ →</button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div>
            <div className="ms-warn" style={{ marginBottom: '0.8rem' }}>
              <b>สิ่งที่จะเกิดขึ้นเมื่อกดนำเข้า</b>
              <ul style={{ margin: '0.4rem 0 0', paddingLeft: '1.2rem' }}>
                <li>เมนูเดิมที่เปิดขายอยู่ <b>{activeOld}</b> รายการ จะถูก <b>ปิดใช้งาน</b> (ไม่ได้ลบ — รายงานยอดขายย้อนหลังยังเห็นชื่อ เปิดคืนได้ที่หน้าจัดการเมนู)</li>
                <li>เมนูจากไฟล์ <b>{chosen.length}</b> รายการเข้ามาแทน ({priced} รายการเปิดขายทันที · {chosen.length - priced} รายการปิดไว้รอใส่ราคา)</li>
                <li>ชื่อที่ตรงกับเมนูเดิม ใช้รหัสเดิมและอัปเดตราคา/หมวดให้</li>
                <li>หน้าขายทุกเครื่องเห็นเมนูใหม่หลังรีเฟรช (หรือภายใน 1 นาที)</li>
              </ul>
            </div>
            <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', cursor: 'pointer' }}>
              <input type="checkbox" checked={backup} onChange={e => setBackup(e.target.checked)} />
              ดาวน์โหลดไฟล์สำรองเมนูเดิม (.csv เปิดใน Excel ได้) ก่อนนำเข้า
            </label>
            {err && <div className="ms-warn" style={{ marginTop: '0.7rem' }}>❌ {err}</div>}
            <div className="ms-foot">
              <button type="button" className="admin-btn secondary" onClick={() => setStep(2)} disabled={busy}>← ย้อนกลับ</button>
              <button type="button" className="admin-btn" onClick={runImport} disabled={busy}>{busy ? 'กำลังนำเข้า…' : `นำเข้า ${chosen.length} รายการ และปิดใช้งานเมนูเดิม`}</button>
            </div>
          </div>
        )}

        {step === 4 && result && (
          <div>
            <div className="ms-sum">
              <div><b>{result.imported}</b> นำเข้าแล้ว (ใหม่ {result.created} · อัปเดต {result.updated})</div>
              <div className="grey"><b>{result.deactivated}</b> เมนูเดิมถูกปิดใช้งาน</div>
              <div className="grey"><b>{result.unpriced}</b> ยังไม่มีราคา (ปิดขายไว้)</div>
            </div>
            {result.categoriesCreated > 0 && <p className="ms-muted">สร้างหมวดใหม่ {result.categoriesCreated} หมวด</p>}
            <div className="ms-info">ขั้นต่อไป: ใส่ราคาเมนูที่ยังไม่มีราคา แล้วไปตั้งสต็อกที่ <b>หลังบ้าน › ตั้ง / ปรับสต็อกเมนู</b></div>
            <div className="ms-foot"><button type="button" className="admin-btn" onClick={onClose}>เสร็จ</button></div>
          </div>
        )}
      </div>
    </div>
  );
}
