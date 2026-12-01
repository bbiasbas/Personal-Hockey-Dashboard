@echo off
cd /d "%~dp0"
node launcher/run.ts
if errorlevel 1 pause
