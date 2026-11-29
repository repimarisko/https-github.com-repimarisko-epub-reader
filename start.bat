@echo off
title LuminaRead — Web EPUB Reader
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1" -Port 8080 -OpenBrowser
pause
