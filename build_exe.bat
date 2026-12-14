@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo ============================================================
echo   死線增援 (Redline Chess) - Windows 單一 .exe 自動打包工具
echo ============================================================
echo.

set "PY_CMD="
where python >nul 2>nul
if %errorlevel%==0 (
  set "PY_CMD=python"
) else (
  where py >nul 2>nul
  if %errorlevel%==0 (
    set "PY_CMD=py -3"
  )
)

if "%PY_CMD%"=="" (
  echo [錯誤] 找不到 Python 3！
  echo 請先至 https://www.python.org/downloads/ 下載安裝 Python 3，
  echo 安裝時記得勾選「Add python.exe to PATH」，完成後再重新雙擊本檔案。
  echo.
  pause
  exit /b 1
)

echo [1/3] 建立獨立打包虛擬環境 (.venv)...
if not exist ".venv\Scripts\python.exe" (
  %PY_CMD% -m venv .venv
  if errorlevel 1 (
    echo [錯誤] 建立虛擬環境失敗，請確認 Python 安裝完整。
    pause
    exit /b 1
  )
)

echo [2/3] 安裝 / 更新打包套件 (pywebview, pyinstaller)...
".venv\Scripts\python.exe" -m pip install --upgrade pip >nul
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 (
  echo [錯誤] 套件安裝失敗，請確認網路連線正常。
  pause
  exit /b 1
)

echo [3/3] 開始封裝單一執行檔 RedlineChess.exe（約需 30~60 秒）...
".venv\Scripts\pyinstaller.exe" ^
  --noconfirm ^
  --clean ^
  --onefile ^
  --windowed ^
  --name "RedlineChess" ^
  --icon "icons\app.ico" ^
  --collect-all webview ^
  --add-data "index.html;." ^
  --add-data "style.css;." ^
  --add-data "config.js;." ^
  --add-data "audio.js;." ^
  --add-data "rules.js;." ^
  --add-data "draft.js;." ^
  --add-data "ai.js;." ^
  --add-data "ui.js;." ^
  --add-data "manifest.json;." ^
  --add-data "icons;icons" ^
  desktop_app.py

if errorlevel 1 (
  echo.
  echo [錯誤] 打包過程發生錯誤，請將上方紅字截圖回報。
  pause
  exit /b 1
)

echo.
echo ============================================================
echo   打包完成！
echo   執行檔位置：dist\RedlineChess.exe
echo   你可以直接複製 RedlineChess.exe 到桌面並改名為「死線增援.exe」
echo ============================================================
echo.
pause
