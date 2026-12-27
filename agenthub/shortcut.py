"""AgentHub 的圖示：Windows 放在開始功能表和桌面，Mac 放在「應用程式」，Linux 放在應用程式選單。

使用者同意才放；不需要系統管理員密碼。點圖示和再點一次啟動檔一樣：已經在執行就只打開畫面，不會多開一個。
"""
import contextlib
import os
import plistlib
import shlex
import shutil
import subprocess
import sys
from pathlib import Path

from .autostart import MAC, SCRIPT, _python
from .i18n import later, tr
from .paths import WINDOWS, desktop

APPS = "/Applications"          # Mac 的 Finder 側邊欄看得到的那一個
ICONS = Path(__file__).resolve().parent / "icons"
WHERE = later("開始功能表和桌面") if WINDOWS else later("「應用程式」") if MAC else later("應用程式選單")


def places():
    """圖示放在哪裡。AGENTHUB_ICONS：測試時改放到別的資料夾。"""
    at = os.environ.get("AGENTHUB_ICONS")
    if WINDOWS:
        return [Path(at or _known(k)) / name for k, name in (("{A77F5D77-2E2B-44C3-A6A2-ABA601054A51}", "AgentHub.lnk"), ("{B4BFCC3A-DB2C-424C-B029-7FE99A87C641}", "AgentHub desktop.lnk" if at else "AgentHub.lnk"))]
    if MAC:              # 不是管理員、寫不進去的，才放使用者自己的「應用程式」
        return [Path(at or (APPS if os.access(APPS, os.W_OK) else _home_apps())) / "AgentHub.app"]
    return [Path(at or Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share") / "applications") / "agenthub.desktop"]


def _home_apps():
    return Path.home() / "Applications"


def _left():
    """1.23.1 以前放在自己的「應用程式」資料夾，Finder 側邊欄看不到。"""
    old = _home_apps() / "AgentHub.app"
    return [old] if MAC and not os.environ.get("AGENTHUB_ICONS") and old not in places() else []


def ours(p):
    """這個圖示是不是打開這一份 AgentHub 的。別份的不動。"""
    try:
        raw = (p / "Contents/MacOS/AgentHub" if MAC else p).read_bytes()
    except OSError:
        return False
    return str(SCRIPT).encode("utf-16-le" if WINDOWS else "utf-8") in raw


def on():
    try:
        return any(ours(p) for p in places() + _left())
    except OSError:
        return False


def turn(want):
    """放上去或拿掉。回傳現在有沒有。"""
    for p in places():
        if want:
            p.parent.mkdir(parents=True, exist_ok=True)
            _make(p)
        elif ours(p):
            shutil.rmtree(str(p)) if p.is_dir() else p.unlink()
    for p in _left():
        if ours(p):
            shutil.rmtree(str(p))
    return on()


def refresh():
    """Python 換了版本或位置，舊圖示會打不開：每次啟動時照現在的重寫一次。使用者自己刪掉的不會再放回去。"""
    with contextlib.suppress(OSError):
        if any(ours(p) for p in _left()):
            turn(True)                   # 搬到看得到的地方
        for p in places():
            if ours(p):
                _make(p)


def _make(p):
    if WINDOWS:
        return _link(p, _python(), '"%s" open' % SCRIPT, str(Path.home()), str(ICONS / "agenthub.ico"))
    if MAC:
        inside = p / "Contents"
        for d in ("MacOS", "Resources"):
            (inside / d).mkdir(parents=True, exist_ok=True)
        shutil.copyfile(str(ICONS / "agenthub.icns"), str(inside / "Resources/AgentHub.icns"))
        (inside / "Info.plist").write_bytes(plistlib.dumps({"CFBundleName": "AgentHub", "CFBundleDisplayName": "AgentHub", "CFBundleIdentifier": "com.agenthub.open", "CFBundleExecutable": "AgentHub",
                                                            "CFBundleIconFile": "AgentHub", "CFBundlePackageType": "APPL", "CFBundleVersion": "1", "CFBundleShortVersionString": "1"}))
        run, py = inside / "MacOS/AgentHub", shlex.quote(_python())
        run.write_text('#!/bin/sh\ncd "$HOME"\n[ -x %s ] && exec %s %s open\nexec sh %s\n' % (py, py, shlex.quote(str(SCRIPT)), shlex.quote(str(SCRIPT.with_name("start.sh")))), encoding="utf-8")
        run.chmod(0o755)
        return
    word = lambda s: '"%s"' % "".join("\\\\" + c if c in '"`$\\' else c for c in str(s)).replace("%", "%%")            # noqa: E731  .desktop 規定的寫法
    p.write_text("[Desktop Entry]\nType=Application\nName=AgentHub\nIcon=%s\nExec=%s %s open\nTerminal=false\nCategories=Development;\n" % (ICONS / "agenthub.png", word(_python()), word(SCRIPT)), encoding="utf-8")


# ---- Windows：直接用系統的介面，路徑裡有任何文字都可以 ----
def _guid(text):
    import ctypes
    raw = (ctypes.c_byte * 16)()
    ctypes.OleDLL("ole32").CLSIDFromString(ctypes.c_wchar_p(text), raw)
    return raw


def _known(folder):
    """系統資料夾的位置。桌面可能被移到 OneDrive，不能自己猜。"""
    import ctypes
    out = ctypes.c_void_p()
    ctypes.OleDLL("shell32").SHGetKnownFolderPath(_guid(folder), 0, None, ctypes.byref(out))
    try:
        return ctypes.wstring_at(out.value)
    finally:
        ctypes.windll.ole32.CoTaskMemFree(out)


def _link(path, exe, args, folder, icon):
    import ctypes
    from ctypes import POINTER, c_int, c_void_p, c_wchar_p

    def call(obj, n, *a, types=()):
        fn = ctypes.cast(ctypes.cast(obj, POINTER(c_void_p))[0], POINTER(c_void_p))[n]
        return ctypes.WINFUNCTYPE(ctypes.HRESULT, c_void_p, *types)(fn)(obj, *a)
    ole = ctypes.OleDLL("ole32")
    mine = True
    try:
        ole.CoInitialize(None)
    except OSError:              # 這條執行緒已經用別的方式準備好了
        mine = False
    link, file = c_void_p(), c_void_p()
    try:
        ole.CoCreateInstance(_guid("{00021401-0000-0000-C000-000000000046}"), None, 1, _guid("{000214F9-0000-0000-C000-000000000046}"), ctypes.byref(link))
        for n, v in ((20, exe), (11, args), (9, folder), (7, "AgentHub")):         # 程式、參數、工作資料夾、說明
            call(link, n, v, types=(c_wchar_p,))
        call(link, 17, icon, 0, types=(c_wchar_p, c_int))
        call(link, 0, _guid("{0000010B-0000-0000-C000-000000000046}"), ctypes.byref(file), types=(c_void_p, c_void_p))
        call(file, 6, str(path), 1, types=(c_wchar_p, c_int))
    finally:
        for x in (file, link):
            if x:
                fn = ctypes.cast(ctypes.cast(x, POINTER(c_void_p))[0], POINTER(c_void_p))[2]
                ctypes.WINFUNCTYPE(ctypes.c_ulong, c_void_p)(fn)(x)
        if mine:
            ctypes.windll.ole32.CoUninitialize()


# ---- 點了圖示 ----
def open_page():
    """和執行啟動檔一樣，只是沒有視窗可以印字，出錯時要跳出來說。"""
    from .__main__ import main
    sys.argv = ["agenthub"]
    try:
        main()
    except SystemExit as e:
        if e.code not in (None, 0):
            _tell(str(e.code).strip())
            return 1
    except Exception as e:
        _tell(tr("AgentHub 打不開：%s") % e)
        return 1
    return 0


def _tell(text):
    if not desktop():
        return
    if WINDOWS:
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, text, "AgentHub", 0x30 | 0x10000)
    elif MAC:
        subprocess.run(["/usr/bin/osascript", "-e", 'on run a\ndisplay alert "AgentHub" message (item 1 of a)\nend run', text])
    elif shutil.which("zenity"):
        subprocess.run(["zenity", "--error", "--no-markup", "--title=AgentHub", "--text=" + text])
