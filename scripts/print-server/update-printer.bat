@echo off
chcp 65001 >nul
setlocal
rem ==============================================================
rem  อัปเดต Print Server (แบบติดตั้งจากไฟล์ zip) — ดับเบิลคลิกไฟล์นี้อย่างเดียว
rem  ดาวน์โหลด zip ล่าสุดจากเว็บ POS ของร้าน แตกไฟล์ทับโฟลเดอร์นี้ (ค่าที่ตั้งไว้ไม่หาย) แล้วรีสตาร์ต
rem ==============================================================

rem ไฟล์นี้จะถูกเขียนทับระหว่างอัปเดต — ย้ายไปรันจากโฟลเดอร์ชั่วคราวก่อน
if /i not "%~1"=="--run" (
  if not exist "%~dp0update-printer.ps1" (
    echo [ผิดพลาด] ไม่พบ update-printer.ps1 ในโฟลเดอร์นี้ — ดาวน์โหลด zip ใหม่จากหน้าเว็บ ^(หลังบ้าน ^> ปริ้นเตอร์^) แล้วแตกไฟล์ทับ
    pause
    exit /b 1
  )
  copy /y "%~f0" "%TEMP%\sanea-update-printer.bat" >nul
  copy /y "%~dp0update-printer.ps1" "%TEMP%\sanea-update-printer.ps1" >nul
  "%TEMP%\sanea-update-printer.bat" --run "%~dp0."
)

set "DIR=%~f2"
title Sanea POS - อัปเดต Print Server
color 0A
echo =========================================
echo    อัปเดต PRINT SERVER เป็นเวอร์ชันล่าสุด
echo    โฟลเดอร์: %DIR%
echo =========================================
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%TEMP%\sanea-update-printer.ps1" -Dir "%DIR%"
if errorlevel 2 (
  echo.
  pause
  exit /b 0
)
if errorlevel 1 (
  echo.
  echo [ผิดพลาด] อัปเดตไม่สำเร็จ — Print Server ตัวเดิมยังทำงานอยู่ ไม่มีอะไรถูกเปลี่ยน
  echo.
  pause
  exit /b 1
)

echo.
call "%DIR%\restart-print-server.bat"
exit /b 0
