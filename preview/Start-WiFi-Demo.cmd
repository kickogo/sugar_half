@echo off
node "%~dp0shared-server.js" --lan --open
if errorlevel 1 pause
