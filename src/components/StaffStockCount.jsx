// เมนูเพิ่มเติม > นับสต๊อก (หน้าพนักงาน) — ใช้หน้าเดียวกับ หลังบ้าน > นับสต๊อกและขอเบิก
// เชื่อมระบบเบิกของแล้ว = รายการสินค้าของระบบเบิกของ (ยอดนับ/ใบเบิกเห็นตรงกันทั้งสองหน้า)
import React from 'react';
import { ChevronLeft, ClipboardList } from 'lucide-react';
import StockCount from './admin/backoffice/StockCount';
import './WasteRecord.css';

export default function StaffStockCount({ onBack, branchId, branches, isAdmin, userName }) {
  return (
    <div className="wr-page">
      <header className="wr-top">
        <button type="button" className="wr-back" onClick={onBack}><ChevronLeft size={20} /> กลับ</button>
        <h1 className="wr-title"><ClipboardList size={24} /> นับสต๊อกและขอเบิก</h1>
      </header>
      <main className="wr-body ss-body">
        <StockCount branchId={branchId} branches={branches} canPickBranch={isAdmin} canEditPar={isAdmin} userName={userName} />
      </main>
    </div>
  );
}
