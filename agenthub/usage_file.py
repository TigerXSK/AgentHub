"""沒有 SSH 的電腦：產生用量小工具、用 Tailscale 傳送，以及讀進小工具寫出的用量檔。

用量檔是 gzip 壓縮的一行一筆 JSON。Windows 版放的是去掉對話內容的紀錄行，在這裡用同一支解析程式處理；
Mac 與 Linux 版直接放解析好的用量。檔案來自外面，所以每個欄位都檢查過才寫入。
"""
import gzip
import json
import os
import re
import shutil
import socket
import subprocess
import tempfile
import zlib
from pathlib import Path

from . import usage_scan
from .i18n import tr
from .paths import WINDOWS

HERE = Path(__file__).resolve().parent
PATTERN = "AgentHub-usage-*.gz"
MAX_FILE, MAX_TEXT = 200 << 20, 2 << 30

_CMD = """@echo off
chcp 65001 >nul
title AgentHub
set "AGENTHUB_SELF=%~f0"
powershell -NoProfile -Command "$t=[IO.File]::ReadAllText($env:AGENTHUB_SELF); & ([scriptblock]::Create($t.Substring($t.IndexOf('#'+'PS#')+4)))"
if not defined AGENTHUB_OUT pause
exit /b
#PS#
"""

_PY_TAIL = r'''

def main():
    import gzip
    import shutil
    import socket
    import subprocess
    import sys
    import tempfile
    target, pair = "@TARGET@", "@PAIR@"
    host = socket.gethostname().split(".")[0]
    name = "AgentHub-usage-%s.json.gz" % host
    path = os.path.join(os.environ.get("AGENTHUB_OUT") or tempfile.mkdtemp(prefix="agenthub-"), name)
    n = 0
    with gzip.open(path, "wb") as f:
        def put(o):
            f.write(json.dumps(o).encode("ascii") + b"\n")
        put({"agenthub_usage": 1, "host": host, "os": sys.platform, "pair": pair, "device": "@DEVICE@", "made": int(time.time())})
        for ev in scan({}):
            if "k" in ev or ev.get("meta"):
                n += "k" in ev
                put({"agenthub_ev": ev})
        put({"agenthub_end": n})
    print(@found@.format(len(list_files()), n))
    ts = shutil.which("tailscale") or "/Applications/Tailscale.app/Contents/MacOS/Tailscale"
    if os.environ.get("AGENTHUB_OUT"):
        return
    if target and os.path.exists(ts):
        print(@sending@.format(target))
        with open(path, "rb") as f:      # App Store 版的 Tailscale 不能自己開檔案，所以從標準輸入給它
            ok = subprocess.call([ts, "file", "cp", "--name=" + name, "-", target + ":"], stdin=f, env=dict(os.environ, TAILSCALE_BE_CLI="1")) == 0
        if ok:
            shutil.rmtree(os.path.dirname(path), ignore_errors=True)
            print(@sent@)
            return
    for d in (os.path.join(os.path.expanduser("~"), "Desktop"), os.path.expanduser("~")):
        try:
            path = shutil.move(path, os.path.join(d, name))
            break
        except (IOError, OSError):
            continue
    print(@bring@.format(path))


main()
'''


def tool(kind, target, pair, device=""):
    """回傳 (檔名, 內容)。target 是這台電腦在 Tailscale 上的名字、device 是要拿去執行的那台，沒有就留空。"""
    say = {"reading": tr("正在讀取這台電腦的 Claude Code 與 Codex 用量，請稍候…"), "found": tr("找到 {0} 個紀錄檔、{1} 筆用量。"),
           "bad": tr("（{0} 個檔案讀不到）"), "wsl": tr("這台有 WSL（Windows 裡的 Linux）。在 WSL 裡用的不包含在內。"),
           "none": tr("這台沒有 Claude Code 或 Codex 的紀錄，不用做任何事。"), "sending": tr("正在用 Tailscale 傳到 {0}…"),
           "sent": tr("完成。AgentHub 會在幾分鐘內自動加進統計。"), "bring": tr("完成。請把 {0} 拿到執行 AgentHub 的電腦，在「用量 → 加入其他電腦」選這個檔案。")}

    def fill(s):
        for k, v in say.items():
            v = str(v)
            if kind == "windows":           # 放在雙引號字串裡：先跳脫，再換成 PowerShell 的變數
                v = re.sub(r"[`\"$\u201c-\u201e]", lambda m: "`" + m.group(), v)
                for i, x in enumerate({"found": ("$($n.files)", "$($n.rows)"), "bad": ("$($n.bad)",), "sending": ("$target",), "bring": ("$name",)}.get(k, ())):
                    v = v.replace("{%d}" % i, x)
            s = s.replace("@%s@" % k, v if kind == "windows" else json.dumps(v))
        return s.replace("@TARGET@", target).replace("@PAIR@", pair).replace("@DEVICE@", device)
    if kind == "windows":
        text = _CMD + fill((HERE / "usage_tool.ps1").read_text(encoding="utf-8"))
        return "AgentHub-usage.cmd", text.replace("\r\n", "\n").replace("\n", "\r\n").encode("utf-8")
    text = (HERE / "usage_scan.py").read_text(encoding="utf-8") + fill(_PY_TAIL)
    return "agenthub-usage.py", text.encode("utf-8")


# ---- 讀進用量檔 ----
_NUM = ("i", "cr", "w5", "w1", "o", "r")


def _text(v, limit):
    return v[:limit] if isinstance(v, str) else ""


def clean(e):
    """只留認得的欄位；格式不對就回傳 None。訂閱額度不收，因為別台電腦可能登入別的帳號。"""
    if not isinstance(e, dict) or e.get("s") not in ("claude", "codex"):
        return None
    sid = _text(e.get("sid"), 200)
    if e.get("meta"):
        title = _text(e.get("title"), 120)
        return {"meta": 1, "s": e["s"], "sid": sid, "title": title, "custom": 1 if e.get("custom") else 0} if sid and title else None
    key = _text(e.get("k"), 300)
    if not key.startswith("cc:" if e["s"] == "claude" else "cx:"):
        return None
    out = {"k": key, "s": e["s"], "sid": sid, "th": _text(e.get("th"), 200), "sub": 1 if e.get("sub") else 0,
           "cwd": _text(e.get("cwd"), 1000), "m": _text(e.get("m"), 200), "fast": 1 if e.get("fast") else 0}
    for k, top in [(k, 1e10) for k in _NUM] + [("t", 1e11)]:
        v = e.get(k, 0)
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not 0 <= v <= top:
            return None
        out[k] = int(v)
    return out


def load(path):
    """讀一個用量檔，回傳 (開頭資訊, 用量)。壞掉或沒傳完的檔案會丟 ValueError。"""
    if os.path.getsize(path) > MAX_FILE:
        raise ValueError(tr("檔案太大"))
    tmp, events, parts, now, head, done, size = tempfile.mkdtemp(prefix="agenthub-usage-"), [], [], None, None, False, 0
    try:
        with gzip.open(path, "rb") as f:
            for line in f:
                size += len(line)
                if size > MAX_TEXT:
                    raise ValueError(tr("檔案太大"))
                if head is None:
                    head = json.loads(line.decode("utf-8"))
                    if not isinstance(head, dict) or head.get("agenthub_usage") != 1 or not re.fullmatch(r"[\w.\-]{1,80}", str(head.get("host"))):
                        raise ValueError(tr("這不是 AgentHub 的用量檔"))
                elif line.startswith(b'{"agenthub_ev":'):
                    events.append(json.loads(line.decode("utf-8"))["agenthub_ev"])
                elif line.startswith(b'{"agenthub_file":'):
                    o = json.loads(line.decode("utf-8"))
                    if now:
                        now.close()
                    # 檔名取自外面，只當成對話代號；實際存放的位置自己編號
                    stem = re.sub(r"[^\w\-]", "_", str(o.get("agenthub_file")))[:120] or "x"
                    box = os.path.join(tmp, str(len(parts)))
                    os.mkdir(box)
                    now = open(os.path.join(box, ("session_index" if o.get("s") == "titles" else stem) + ".jsonl"), "wb")
                    parts.append((now.name, o.get("s")))
                elif line.startswith(b'{"agenthub_end":'):
                    done = True
                elif now:
                    now.write(line)
        if now:
            now.close()
        if not done:
            raise ValueError(tr("檔案不完整，可能還沒傳完"))
        for p, kind in parts:
            events += usage_scan._codex_titles(os.path.dirname(p)) if kind == "titles" else usage_scan.scan({}, [(p, kind)])
    except (OSError, EOFError, zlib.error, UnicodeDecodeError, KeyError, RecursionError) as e:
        raise ValueError(tr("讀不懂這個檔案，可能不完整或不是用量檔（%s）") % type(e).__name__)
    finally:
        if now and not now.closed:
            now.close()
        shutil.rmtree(tmp, ignore_errors=True)
    return head, [e for e in map(clean, events) if e]


def is_me(host):
    return host.lower() == socket.gethostname().split(".")[0].lower()


def downloads():
    """下載資料夾。Tailscale 在 Windows 與 Mac 收到的檔案都放這裡。"""
    if WINDOWS:
        import winreg
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders") as k:
                return Path(os.path.expandvars(winreg.QueryValueEx(k, "{374DE290-123F-4565-9164-39C4925E467B}")[0]))
        except OSError:
            pass
    return Path.home() / "Downloads"


# ---- Tailscale ----
def tailscale_exe():
    if os.environ.get("AGENTHUB_NO_TAILSCALE"):       # 測試用：絕對不能碰到這台電腦真的 Tailscale
        return []
    exe = shutil.which("tailscale")
    for p in (os.path.expandvars(r"%ProgramFiles%\Tailscale\tailscale.exe"), "/Applications/Tailscale.app/Contents/MacOS/Tailscale"):
        exe = exe or (p if os.path.isfile(p) else None)
    return [exe] if exe else []


def tailscale(*args, **kw):
    exe = tailscale_exe()
    if not exe:
        raise FileNotFoundError(tr("沒有安裝 Tailscale"))
    return subprocess.run([*exe, *args], env=dict(os.environ, TAILSCALE_BE_CLI="1"), stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=0x08000000 if WINDOWS else 0,
                          **dict({"timeout": 8}, **kw))


def devices():
    """同一個 Tailscale 帳號底下、自己的其他電腦。回傳 (這台的名字, 清單)；沒有 Tailscale 就是 ("", [])。"""
    try:
        d = json.loads(tailscale("status", "--json").stdout.decode("utf-8"))
    except (OSError, ValueError, subprocess.TimeoutExpired):
        return "", []
    if d.get("BackendState") != "Running":
        return "", []
    short = lambda p: (p.get("DNSName") or "").split(".")[0]  # noqa: E731
    me = d.get("Self") or {}
    out = [{"name": short(p), "os": p.get("OS"), "online": bool(p.get("Online"))} for p in (d.get("Peer") or {}).values()
           if p.get("UserID") == me.get("UserID") and p.get("OS") in ("windows", "macOS", "linux") and short(p)]
    return short(me), sorted(out, key=lambda x: (not x["online"], x["name"]))


def send(name, pair):
    """把小工具傳到自己的另一台電腦的下載資料夾。"""
    me, all_ = devices()
    x = next((d for d in all_ if d["name"] == name), None)
    if not x or not x["online"]:
        raise ValueError(tr("%s 現在不在線上") % name)
    fname, raw = tool("windows" if x["os"] == "windows" else "unix", me, pair, name)
    try:
        r = tailscale("file", "cp", "--name=" + fname, "-", name + ":", input=raw, timeout=40)
    except subprocess.TimeoutExpired:
        raise ValueError(tr("%s 沒有回應") % name)
    if b"is a symlink" in r.stderr:
        raise ValueError(tr("%s 上的 Tailscale 拒收檔案（App Store 版的已知限制）。請改用下面的「不在上面的電腦」，把小工具下載後拿過去。") % name)
    if r.returncode:
        raise ValueError(tr("Tailscale 沒有送成功：") + (r.stderr.decode("utf-8", "replace").strip().splitlines() or [tr("不明原因")])[-1][:200])
    return fname
