// คัดลอกไฟล์ที่หน้าเว็บกับ API ใช้ร่วมกัน ไปไว้ในโฟลเดอร์ฟังก์ชัน Supabase
// (ตอน deploy ฟังก์ชันจะรวมเฉพาะไฟล์ใน supabase/functions/pos — import ข้ามไปที่ src/ ไม่ได้)
// รันหลังแก้ src/utils/permissions.js, timePricing.js, drinkDepositRules.js หรือ tableZones.js:  node scripts/sync-api-shared.mjs
import { copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'supabase/functions/pos/_lib/shared');
mkdirSync(outDir, { recursive: true });
for (const name of ['permissions.js', 'timePricing.js', 'drinkDepositRules.js', 'tableZones.js']) {
  copyFileSync(join(root, 'src/utils', name), join(outDir, name));
  console.log('คัดลอก src/utils/' + name + ' → supabase/functions/pos/_lib/shared/' + name);
}
