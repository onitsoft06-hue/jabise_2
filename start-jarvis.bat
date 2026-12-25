@echo off
chcp 65001 >nul
title Jarvis Control Center Launcher
cd /d "%~dp0"

echo ========================================================
echo   [Jarvis Control Center] 자비스 시작 준비 중...
echo ========================================================
echo.

:: 1) Convex 데이터베이스 서버(포트 3210) 실행 여부 확인 후 미실행 시 새 창에서 시작
netstat -ano | findstr ":3210 " | findstr "LISTENING" >nul
if %errorlevel% equ 0 (
    echo [1/3] Convex 데이터베이스 서버가 이미 실행 중입니다. (포트 3210)
) else (
    echo [1/3] Convex 데이터베이스 서버를 시작합니다...
    start "Jarvis - Convex DB (끄지 마세요)" cmd /k "chcp 65001 >nul && cd /d "%~dp0" && npx convex dev"
    timeout /t 3 /nobreak >nul
)

:: 2) Next.js 웹 & AI 서버(포트 3000) 실행 여부 확인 후 미실행 시 새 창에서 시작
netstat -ano | findstr ":3000 " | findstr "LISTENING" >nul
if %errorlevel% equ 0 (
    echo [2/3] Jarvis 웹 서버가 이미 실행 중입니다. (포트 3000)
) else (
    echo [2/3] Jarvis 웹 & AI 서버를 시작합니다...
    if exist ".next\dev\lock" del /f /q ".next\dev\lock" >nul 2>&1
    start "Jarvis - Web Server (끄지 마세요)" cmd /k "chcp 65001 >nul && cd /d "%~dp0" && npm run dev"
    echo       서버가 준비될 때까지 5초만 기다려 주세요...
    timeout /t 5 /nobreak >nul
)

:: 3) Google Chrome(또는 기본 브라우저)으로 http://localhost:3000 열기
echo [3/3] 크롬 브라우저로 Jarvis 화면(http://localhost:3000)을 엽니다!
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
    start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" "http://localhost:3000"
) else if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" (
    start "" "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" "http://localhost:3000"
) else if exist "%LocalAppData%\Google\Chrome\Application\chrome.exe" (
    start "" "%LocalAppData%\Google\Chrome\Application\chrome.exe" "http://localhost:3000"
) else (
    start "" "http://localhost:3000"
)

echo.
echo 완료되었습니다! 이 안내 창은 자동으로 닫힙니다.
timeout /t 2 /nobreak >nul
exit
