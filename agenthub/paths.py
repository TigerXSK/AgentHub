"""資料夾位置，以及跨平台的小工具。"""
import errno
import os
import re
import socket
import subprocess
import sys
import threading
from pathlib import Path
from .i18n import tr

WINDOWS = os.name == "nt"


def is_network_path(path):
    """家目錄在 NFS / 網路磁碟上時，SQLite 不能用 WAL，也不該讓多台主機共用同一個資料庫。"""
    path = os.path.realpath(path)
    if WINDOWS:
        if path.startswith("\\\\"):
            return True
        import ctypes
        return ctypes.windll.kernel32.GetDriveTypeW(os.path.splitdrive(path)[0] + "\\") == 4
    best, kind = "", ""
    try:
        with open("/proc/mounts", encoding="utf-8", errors="replace") as f:
            for line in f:
                _, mount, fstype = line.split(" ")[:3]
                mount = mount.replace("\\040", " ")
                if (path + "/").startswith(mount.rstrip("/") + "/") and len(mount) >= len(best):
                    best, kind = mount, fstype
    except OSError:
        return False
    return kind.startswith(("nfs", "cifs", "smb", "fuse.sshfs", "afs", "lustre", "gpfs", "beegfs"))


def data_dir():
    """設定、資料庫、記錄檔。可用環境變數 AGENTHUB_HOME 指定。"""
    if os.environ.get("AGENTHUB_HOME"):
        d = Path(os.environ["AGENTHUB_HOME"]).expanduser()
    else:
        d = Path.home() / ".agenthub"
        if is_network_path(Path.home()):
            d = d / "hosts" / socket.gethostname()
    d.mkdir(parents=True, exist_ok=True)
    if not WINDOWS:
        os.chmod(d, 0o700)
    return d


def default_workspace():
    return Path(os.environ.get("AGENTHUB_WORKSPACE") or Path.home() / "AgentHub")


def slug(text, limit=40):
    """可安全當資料夾名稱的字串（保留中文）。"""
    s = re.sub(r"[^\w\-]+", "-", text, flags=re.UNICODE).strip("-_")[:limit].strip("-_")
    if not s or re.fullmatch(r"(?i)con|prn|aux|nul|com\d|lpt\d", s):
        s = "item-" + s
    return s


def safe_filename(name, cut=True):
    name = os.path.basename(name.replace("\\", "/"))
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name).rstrip(". ")
    stem, ext = os.path.splitext(name)
    if len(ext) > 16:
        stem, ext = name, ""
    while cut and (len(stem + ext) > 100 or len((stem + ext).encode("utf-8", "replace")) > 180):      # Linux 以位元組計算檔名長度；副檔名要留著
        stem = stem[:-1]
    name = (stem.rstrip(". ") + ext).rstrip(". ")
    if not name or re.fullmatch(r"(?i)(con|prn|aux|nul|com\d|lpt\d)(\..*)?", name):
        name = "_" + name
    return name


def write_private(path, text):
    """寫入只有本人能讀的檔案。"""
    path = Path(path)
    tmp = path.with_name(path.name + ".tmp")
    fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, path)


def only_one(path):
    """同一份資料只能有一個 AgentHub 在用。拿到了就回傳開著的檔案，程式結束（或當掉）時系統會自動放掉；別人拿著就回傳 None。"""
    f = open(str(path), "a+b")
    try:
        if WINDOWS:
            import msvcrt
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError as e:
        if e.errno in (errno.EACCES, errno.EAGAIN, errno.EWOULDBLOCK):
            f.close()
            return None             # 其他錯誤是這種磁碟不支援上鎖（例如某些網路磁碟），照樣執行
    return f


def desktop():
    """在這台電腦打開瀏覽器，使用者看得到嗎：用 SSH 連進來，或沒有圖形桌面的主機就看不到。"""
    if any(os.environ.get(k) for k in ("SSH_CONNECTION", "SSH_TTY", "AGENTHUB_NO_DESKTOP")):
        return False
    return WINDOWS or sys.platform == "darwin" or bool(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))


def launch(*cmd):
    p = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    threading.Thread(target=p.wait, daemon=True).start()       # 收掉結束的程序，不留下殭屍


def reveal(path):
    """用系統的檔案總管打開資料夾。"""
    path = str(path)
    if WINDOWS:
        os.startfile(path)
    elif sys.platform == "darwin":
        launch("open", path)
    elif os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"):
        launch("xdg-open", path)
    else:
        raise RuntimeError(tr("這台主機沒有圖形桌面，無法開啟資料夾：") + path)
