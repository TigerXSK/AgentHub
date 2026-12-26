"""登入電腦（Linux 是開機）後自動在背景啟動。預設關閉，只有使用者打開才會設定；全部只動使用者自己的設定，不需要系統管理員。"""
import plistlib
import shlex
import shutil
import subprocess
import sys
from pathlib import Path

from .paths import WINDOWS
from .i18n import later, tr

SCRIPT = Path(__file__).resolve().parent.parent / "background.pyw"
RUN, NAME = r"Software\Microsoft\Windows\CurrentVersion\Run", "AgentHub"
MARK = "# AgentHub autostart"
MAC = sys.platform == "darwin"
WHEN = later("登入這台電腦後") if WINDOWS or MAC else later("這台電腦開機後")


def _plist():
    return Path.home() / "Library/LaunchAgents/com.agenthub.start.plist"


def _python():
    """Windows 用 pythonw，才不會閃出黑色視窗。"""
    p = Path(sys.executable)
    w = p.with_name("pythonw.exe")
    return str(w if WINDOWS and w.exists() else p)


def _crontab():
    """其他人的排程一行都不能少：讀不到原本的內容就停手。"""
    exe = shutil.which("crontab")
    if not exe:
        raise OSError(tr("這台電腦沒有 crontab，不能設定自動啟動"))
    r = subprocess.run([exe, "-l"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=10)
    if r.returncode and b"no crontab" not in r.stderr.lower():
        raise OSError(tr("讀不到這個帳號的 crontab：") + r.stderr.decode("utf-8", "replace").strip()[:200])
    return exe, r.stdout.decode("utf-8", "surrogateescape") if not r.returncode else ""


def enabled():
    if WINDOWS:
        import winreg
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN) as k:
                return str(SCRIPT) in winreg.QueryValueEx(k, NAME)[0]
        except OSError:
            return False
    if MAC:
        return _plist().exists()
    try:
        return MARK in _crontab()[1]
    except (OSError, subprocess.SubprocessError):
        return False


def turn(on):
    if WINDOWS:
        import winreg
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, RUN) as k:
            if on:
                winreg.SetValueEx(k, NAME, 0, winreg.REG_SZ, '"%s" "%s"' % (_python(), SCRIPT))
            else:
                try:
                    winreg.DeleteValue(k, NAME)
                except FileNotFoundError:
                    pass
    elif MAC:
        p = _plist()
        if on:
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(plistlib.dumps({"Label": "com.agenthub.start", "ProgramArguments": [_python(), str(SCRIPT)], "RunAtLoad": True, "AbandonProcessGroup": True}))
        elif p.exists():
            p.unlink()
    else:
        exe, old = _crontab()
        lines = [x for x in old.splitlines() if MARK not in x]
        if on:
            lines.append("@reboot %s %s %s" % (shlex.quote(_python()).replace("%", r"\%"), shlex.quote(str(SCRIPT)).replace("%", r"\%"), MARK))
        r = subprocess.run([exe, "-"], input="".join(x + "\n" for x in lines).encode("utf-8", "surrogateescape"), stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=10)
        if r.returncode:
            raise OSError(tr("不能修改 crontab：") + r.stderr.decode("utf-8", "replace").strip()[:200])
    return enabled()
