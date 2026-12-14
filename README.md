# 死線增援｜Redline Chess

純前端離線西洋棋變體（貪婪骰・公開經濟・山丘與地雷・盤中補償空降・雙勝利條件・Lv.1～Lv.3 AI・桌機三欄＆手機單手直向響應式）。

---

## 一、Windows 打包成單一 `.exe` 獨立軟體

1. 確認電腦已安裝 Python 3（安裝時需勾選 **Add python.exe to PATH**）。
2. 將本壓縮檔解壓縮到任意資料夾（建議路徑不要有特殊符號）。
3. 直接**雙擊 `build_exe.bat`**，腳本會自動建立隔離的 `.venv`、安裝 `pywebview` 與 `pyinstaller` 並開始打包（約 30～60 秒）。
4. 完成後，到 `dist\` 資料夾即可取得單一獨立執行檔 `RedlineChess.exe`（可自由移動到桌面或改名為 `死線增援.exe`，雙擊即可離線遊玩，盤面快照存檔永久保存於 `%LOCALAPPDATA%\RedlineChess`）。

---

## 二、手機用 Chrome / Safari 安裝成全螢幕離線 App（GitHub Pages + PWA）

1. 登入 GitHub，點擊右上角 `+` → **New repository**，名稱輸入 `redline-chess`，選擇 **Public** 後建立。
2. 點擊頁面上的 **uploading an existing file**，將本資料夾內的網頁檔與 `icons` 資料夾全數上傳（或用 Git 推上 `main` 分支）並按下 **Commit changes**。
3. 進入倉庫上方的 **Settings** → 左側 **Pages** → **Branch** 選 `main`、資料夾選 `/ (root)`，按 **Save**。
4. 等待約 1～2 分鐘，上方會顯示遊戲網址：`https://你的帳號.github.io/redline-chess/`。
5. 用手機開啟該網址：
   - **Android（Chrome）**：點右上角 `⋮` → **安裝應用程式**（或「加到主畫面」）。
   - **iPhone（Safari）**：點下方分享圖示 `□↑` → **加入主畫面**。
6. 之後從手機桌面點西洋棋圖示即可**無網址列全螢幕、斷網也能離線遊玩**。

---

## 三、檔案結構一覽

| 檔案 / 資料夾 | 用途 |
| :--- | :--- |
| `index.html`、`style.css` | 遊戲主頁面與桌機／手機單手直向響應式樣式 |
| `config.js`、`audio.js`、`rules.js`、`draft.js`、`ai.js`、`ui.js` | 遊戲核心邏輯、物理木盤音效、3D 立體骰盤與 AI 引擎 |
| `manifest.json`、`sw.js` | PWA 應用程式資訊與離線快取 Service Worker |
| `icons/` | 西洋棋國王圖示（`app.ico`、`icon-192.png`、`icon-512.png`、`apple-touch-icon.png`） |
| `desktop_app.py`、`requirements.txt`、`build_exe.bat` | Windows 單一 `.exe` 獨立視窗封裝與一鍵打包腳本 |
