"""
desktop_app.py — 死線增援（Redline Chess）Windows 獨立桌面視窗啟動器
======================================================================
使用 Windows 內建 Edge WebView2（透過 pywebview）以獨立視窗開啟遊戲，
並於 127.0.0.1 固定埠啟動微型本地靜態伺服器，確保打包為 --onefile .exe 後：
  1. 盤面快照 localStorage 固定保存於 %LOCALAPPDATA%\RedlineChess\webview_data，重開不消失
  2. 音效（Web Audio API）與剪貼簿複製完全正常
  3. 關閉視窗後自動釋放伺服器並乾淨退出
"""

import inspect
import os
import sys
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import webview


APP_TITLE = "死線增援｜Redline Chess"
PREFERRED_PORTS = list(range(48127, 48141))


def get_resource_dir() -> str:
    """取得網頁資源目錄（相容 PyInstaller --onefile 與直接執行 Python）。"""
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return sys._MEIPASS
    return os.path.dirname(os.path.abspath(__file__))


def get_user_data_dir() -> str:
    """取得本機持久化資料夾，用來永久保存瀏覽器快照存檔槽。"""
    base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
    path = os.path.join(base, "RedlineChess", "webview_data")
    os.makedirs(path, exist_ok=True)
    return path


class QuietNoCacheHandler(SimpleHTTPRequestHandler):
    """靜音且停用快取的本地靜態檔處理器。"""

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store, must-revalidate")
        super().end_headers()

    def log_message(self, format: str, *args) -> None:
        # 靜音輸出，避免 --windowed 模式下無標準輸出造成例外
        return


def start_local_server(root_dir: str):
    """在 127.0.0.1 啟動固定埠本地伺服器，維持一致的 localStorage Origin。"""
    handler = partial(QuietNoCacheHandler, directory=root_dir)
    last_err = None
    for port in PREFERRED_PORTS:
        try:
            server = ThreadingHTTPServer(("127.0.0.1", port), handler)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            return server, port
        except OSError as exc:
            last_err = exc
    raise RuntimeError(f"無法綁定本機連接埠（48127-48140 皆被佔用）：{last_err}")


def main() -> None:
    root_dir = get_resource_dir()
    data_dir = get_user_data_dir()

    # 強制指定 Edge WebView2 使用者資料夾，確保重開 .exe 後存檔永久留存
    os.environ["WEBVIEW2_USER_DATA_FOLDER"] = data_dir

    server, port = start_local_server(root_dir)
    url = f"http://127.0.0.1:{port}/index.html"

    try:
        webview.create_window(
            title=APP_TITLE,
            url=url,
            width=1280,
            height=820,
            min_size=(380, 620),
            resizable=True,
            background_color="#0f1115",
        )

        # 依 pywebview 版本自動相容傳入持久化參數
        start_kwargs = {}
        sig_params = inspect.signature(webview.start).parameters
        if "private_mode" in sig_params:
            start_kwargs["private_mode"] = False
        if "storage_path" in sig_params:
            start_kwargs["storage_path"] = data_dir

        webview.start(**start_kwargs)
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
