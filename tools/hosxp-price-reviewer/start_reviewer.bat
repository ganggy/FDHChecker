@echo off
chcp 65001 >nul
cd /d "%~dp0..\.."
echo Starting HOSxP Price Reviewer (Shared Database Server)...
node --import tsx tools/hosxp-price-reviewer/server.ts
pause
