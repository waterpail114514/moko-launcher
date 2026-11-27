@echo off
chcp 65001 >nul
cd /d "%~dp0"
if exist "release\neoforge-catalog\win-unpacked\Moko Launcher.exe" (
  start "" "release\neoforge-catalog\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\settings-motion\win-unpacked\Moko Launcher.exe" (
  start "" "release\settings-motion\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\settings-gpu\win-unpacked\Moko Launcher.exe" (
  start "" "release\settings-gpu\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\startup-performance\win-unpacked\Moko Launcher.exe" (
  start "" "release\startup-performance\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\new-instance\win-unpacked\Moko Launcher.exe" (
  start "" "release\new-instance\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\resource-version-filter\win-unpacked\Moko Launcher.exe" (
  start "" "release\resource-version-filter\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\markdown\win-unpacked\Moko Launcher.exe" (
  start "" "release\markdown\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\community-compatibility\win-unpacked\Moko Launcher.exe" (
  start "" "release\community-compatibility\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\community-list\win-unpacked\Moko Launcher.exe" (
  start "" "release\community-list\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\community-details\win-unpacked\Moko Launcher.exe" (
  start "" "release\community-details\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\modmind-community\win-unpacked\Moko Launcher.exe" (
  start "" "release\modmind-community\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\modmind-works\win-unpacked\Moko Launcher.exe" (
  start "" "release\modmind-works\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\selects\win-unpacked\Moko Launcher.exe" (
  start "" "release\selects\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\resource-details\win-unpacked\Moko Launcher.exe" (
  start "" "release\resource-details\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\creation-cache\win-unpacked\Moko Launcher.exe" (
  start "" "release\creation-cache\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\motion\win-unpacked\Moko Launcher.exe" (
  start "" "release\motion\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\settings-navigation\win-unpacked\Moko Launcher.exe" (
  start "" "release\settings-navigation\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\automatic-memory\win-unpacked\Moko Launcher.exe" (
  start "" "release\automatic-memory\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\dialog-polish\win-unpacked\Moko Launcher.exe" (
  start "" "release\dialog-polish\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\friend-relay\win-unpacked\Moko Launcher.exe" (
  start "" "release\friend-relay\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\friend-connect\win-unpacked\Moko Launcher.exe" (
  start "" "release\friend-connect\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\multiplayer-online-final\win-unpacked\Moko Launcher.exe" (
  start "" "release\multiplayer-online-final\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\multiplayer-online\win-unpacked\Moko Launcher.exe" (
  start "" "release\multiplayer-online\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\multiplayer-compact\win-unpacked\Moko Launcher.exe" (
  start "" "release\multiplayer-compact\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\multiplayer-cards\win-unpacked\Moko Launcher.exe" (
  start "" "release\multiplayer-cards\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\multiplayer\win-unpacked\Moko Launcher.exe" (
  start "" "release\multiplayer\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\0.1.0\win-unpacked\Moko Launcher.exe" (
  start "" "release\0.1.0\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
if exist "release\win-unpacked\Moko Launcher.exe" (
  start "" "release\win-unpacked\Moko Launcher.exe"
  exit /b 0
)
echo 请先在本目录执行 npm ci 和 npm run dist:win，生成桌面程序。
pause
