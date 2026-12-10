@echo off
chcp 65001 >nul
setlocal
title Sanea POS - ยกเลิกการเปิด Print Server อัตโนมัติ
color 0E

echo =========================================
echo    ยกเลิกการเปิด PRINT SERVER อัตโนมัติ
echo =========================================
echo.

set "LNK=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Sanea Print Server.lnk"

if exist "%LNK%" (
  del "%LNK%"
  echo    ลบทางลัดใน Startup แล้ว
) else (
  echo    ไม่พบทางลัดใน Startup อยู่แล้ว
)

echo กำลังหยุด Print Server ที่ทำงานอยู่...
rem เฉพาะ Print Server ของโฟลเดอร์นี้ — node ของโปรแกรมอื่น (API Server, ระบบอื่น) ต้องทำงานต่อ
set "APP_DIR=%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$d = [regex]::Escape($env:APP_DIR); Get-CimInstance Win32_Process -Filter \"Name='wscript.exe' OR Name='node.exe'\" | Where-Object { $_.CommandLine -match ($d + '(print-server-daemon\.vbs|server\.js)') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"

echo.
echo    เสร็จสิ้น - ต่อไปนี้ต้องเปิด start-printer.bat เองทุกครั้ง
echo.
pause
