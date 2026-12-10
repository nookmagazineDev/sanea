param([string]$Dir)
# อัปเดต Print Server จากไฟล์ zip บนเว็บ POS ของร้าน (เรียกจาก update-printer.bat)
# exit 0 = อัปเดตแล้ว (ต่อด้วยรีสตาร์ต) · 1 = ผิดพลาด · 2 = เป็นเวอร์ชันล่าสุดอยู่แล้ว
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Get-Ver([string]$file) {
  if (-not (Test-Path $file)) { return '' }
  $m = Select-String -Path $file -Pattern "SERVER_VERSION\s*=\s*'([^']+)'" | Select-Object -First 1
  if ($m) { return $m.Matches[0].Groups[1].Value } else { return '' }
}
function Normalize([string]$u) {
  $u = "$u".Trim().Trim('"').TrimEnd('/')
  if (-not $u) { return '' }
  if ($u -notmatch '^https?://') { $u = 'https://' + $u }
  if ($u -match '^(https?://[^/]+)') { return $Matches[1] }
  return ''
}
function Try-Manifest([string]$site) {
  try { return Invoke-RestMethod -UseBasicParsing -TimeoutSec 20 -Uri "$site/downloads/print-server.json" -Headers @{ 'Cache-Control' = 'no-cache' } }
  catch { return $null }
}

$urlFile = Join-Path $Dir 'update-url.txt'
# ที่อยู่เว็บ POS ที่ใช้ดาวน์โหลด — เก็บไว้ใน update-url.txt หลังพนักงานยืนยันครั้งแรกเท่านั้น
# (ไม่เชื่อที่อยู่จากที่อื่นโดยอัตโนมัติ — ไฟล์ที่ดาวน์โหลดมาจะถูกรันเป็นโปรแกรม)
$site = ''; $manifest = $null
if (Test-Path $urlFile) {
  $s = Normalize (Get-Content $urlFile -Raw)
  if ($s) {
    Write-Host "ตรวจเวอร์ชันล่าสุดจาก $s ..."
    $manifest = Try-Manifest $s
    if ($manifest -and $manifest.version) { $site = $s } else { Write-Host "ติดต่อ $s ไม่ได้" }
  }
}
# ครั้งแรก: แนะนำที่อยู่จากค่าที่ตั้งไว้ใน Print Server ให้พนักงานกดยืนยัน
$suggest = ''
foreach ($cf in 'print-queue-config.json', 'print-auto-config.json') {
  $p = Join-Path $Dir $cf
  if (-not $suggest -and (Test-Path $p)) {
    try { $j = Get-Content $p -Raw | ConvertFrom-Json; foreach ($k in 'apiUrl', 'gasUrl') { if (-not $suggest -and $j.$k) { $suggest = Normalize $j.$k } } } catch {}
  }
}
while (-not $site) {
  Write-Host ''
  if ($suggest) { Write-Host "ที่อยู่เว็บ POS ที่ตั้งไว้ใน Print Server: $suggest" }
  $prompt = if ($suggest) { 'กด Enter เพื่อใช้ที่อยู่นี้ หรือพิมพ์ที่อยู่เว็บ POS ของร้าน (พิมพ์ x = ยกเลิก)' } else { 'พิมพ์ที่อยู่เว็บ POS ของร้าน เช่น pos.sanea.example แล้วกด Enter (เว้นว่าง = ยกเลิก)' }
  $typed = "$(Read-Host $prompt)".Trim()
  if ($typed -eq 'x' -or (-not $typed -and -not $suggest)) { Write-Host 'ยกเลิกการอัปเดต'; exit 1 }
  $s = if ($typed) { Normalize $typed } else { $suggest }
  Write-Host "ตรวจเวอร์ชันล่าสุดจาก $s ..."
  $manifest = Try-Manifest $s
  if ($manifest -and $manifest.version) { $site = $s } else { Write-Host "ไม่พบไฟล์อัปเดตที่ $s/downloads/ — ตรวจที่อยู่อีกครั้ง"; $suggest = '' }
}
Set-Content -Path $urlFile -Value $site -Encoding ASCII

$current = Get-Ver (Join-Path $Dir 'server.js')
Write-Host ''
Write-Host ("เครื่องนี้: v{0}   ล่าสุดบนเว็บ: v{1}" -f ($(if ($current) { $current } else { '?' })), $manifest.version)
if ($current -and $current -eq $manifest.version) {
  Write-Host 'เป็นเวอร์ชันล่าสุดอยู่แล้ว ไม่ต้องอัปเดต'
  exit 2
}

$tmp = Join-Path $env:TEMP ('sanea-print-server-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
  $zip = Join-Path $tmp 'print-server.zip'
  Write-Host "ดาวน์โหลด $site/downloads/$($manifest.file) ..."
  Invoke-WebRequest -UseBasicParsing -TimeoutSec 120 -Uri "$site/downloads/$($manifest.file)" -OutFile $zip
  Write-Host 'แตกไฟล์...'
  Expand-Archive -Path $zip -DestinationPath (Join-Path $tmp 'x') -Force
  $src = Join-Path $tmp 'x\Sanea-Print-Server'
  if (-not (Test-Path (Join-Path $src 'server.js'))) { throw 'ไฟล์ zip ไม่ถูกต้อง (ไม่พบ server.js)' }
  # ทับเฉพาะไฟล์โปรแกรม — ค่าที่ตั้งไว้ (print-*-config.json) และ logs ไม่อยู่ใน zip จึงไม่หาย
  Copy-Item -Path (Join-Path $src '*') -Destination $Dir -Recurse -Force
  Write-Host ("อัปเดตไฟล์เป็น v{0} แล้ว — ต่อไปรีสตาร์ต Print Server" -f $manifest.version)
  exit 0
} catch {
  Write-Host ('[ผิดพลาด] ' + $_.Exception.Message)
  exit 1
} finally {
  Remove-Item -Path $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
