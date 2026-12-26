"""網頁上的終端機：開一個真的終端（Windows 用 ConPTY，Linux／macOS 用 pty），把輸出轉給瀏覽器畫。

只有這台電腦的主人（登入後的本機介面）能開；組員的入口沒有這項功能。
"""
import codecs
import os
import secrets
import shlex
import shutil
import subprocess
import sys
import threading

from .adapters.base import clean_env, end_with_us
from .db import now
from .paths import WINDOWS
from .i18n import tr

KEEP = 400_000           # 保留最近這麼多字，重新整理頁面時可以還原畫面
MOST = 8


class TerminalError(RuntimeError):
    pass


class Terminal:
    def __init__(self, cwd, cols, rows, mission="", run=None, env=None, title=""):
        self.title = title
        self.id, self.cwd, self.mission, self.created = secrets.token_hex(8), str(cwd), mission, now()
        self.cond = threading.Condition()
        self.text, self.base, self.alive = "", 0, True       # base：text 第一個字在整段輸出裡的位置
        self.shell = _shell()
        go = _with(self.shell, run) if run else self.shell
        self.size = _size(cols, rows)
        self.pty = (_ConPty if WINDOWS else _Pty)(go, self.cwd, *self.size, env or {})
        threading.Thread(target=self._pump, name="terminal", daemon=True).start()

    def _pump(self):
        dec = codecs.getincrementaldecoder("utf-8")("replace")
        while True:
            try:
                raw = self.pty.read()
            except OSError:
                raw = b""
            with self.cond:
                self.text += dec.decode(raw, final=not raw)
                if len(self.text) > KEEP * 1.25:
                    cut = len(self.text) - KEEP
                    self.text, self.base = self.text[cut:], self.base + cut
                if not raw:
                    self.alive = False
                self.cond.notify_all()
            if not raw:
                self.pty.close()
                return

    def read(self, at, wait=15):
        """從第 at 個字開始的新輸出：(起點, 文字, 還開著嗎)。"""
        with self.cond:
            if at >= self.base + len(self.text) and self.alive:
                self.cond.wait(wait)
            at = max(self.base, min(at, self.base + len(self.text)))
            return at, self.text[at - self.base:], self.alive

    def write(self, text):
        if self.alive:
            try:
                self.pty.write(text.encode("utf-8", "replace"))
            except OSError:
                raise TerminalError(tr("終端機已經結束了"))

    def resize(self, cols, rows):
        if self.alive:
            self.size = _size(cols, rows)
            self.pty.resize(*self.size)

    def close(self):
        self.pty.kill()

    def info(self):
        return {"id": self.id, "cwd": self.cwd, "mission": self.mission, "alive": self.alive, "created": self.created, "title": self.title,
                "shell": os.path.splitext(os.path.basename(self.shell[0]))[0], "cols": self.size[0], "rows": self.size[1]}


class Terminals:
    def __init__(self):
        self.all, self.lock = {}, threading.Lock()

    def open(self, cwd, cols=80, rows=24, mission="", **kw):
        with self.lock:
            for t in [t for t in self.all.values() if not t.alive]:
                self.all.pop(t.id)
            if len(self.all) >= MOST:
                raise TerminalError(tr("最多同時開 %d 個終端機，請先關掉不用的") % MOST)
            if not os.path.isdir(cwd):
                raise TerminalError(tr("找不到資料夾：%s") % cwd)
            try:
                t = Terminal(cwd, cols, rows, mission, **kw)
            except (OSError, AttributeError) as e:
                raise TerminalError(tr("開不了終端機：%s") % e)
            self.all[t.id] = t
            return t

    def get(self, tid):
        t = self.all.get(tid)
        if not t:
            raise TerminalError(tr("這個終端機已經關掉了"))
        return t

    def close(self, tid=None):
        for t in [self.get(tid)] if tid else list(self.all.values()):
            self.all.pop(t.id, None)
            t.close()

    def listing(self):
        return [t.info() for t in list(self.all.values())]


def _size(cols, rows):
    return max(20, min(500, int(cols))), max(5, min(200, int(rows)))


def _shell():
    if WINDOWS:
        return [shutil.which("pwsh") or shutil.which("powershell") or os.environ.get("COMSPEC", "cmd.exe"), "-NoLogo"]
    sh = os.environ.get("SHELL") or ""
    return [sh if os.path.exists(sh) else shutil.which("bash") or "/bin/sh"]


def _env(extra):
    """自己用的終端機要有顏色；clean_env 關掉顏色是為了讀 agent 的輸出。"""
    env = clean_env(**dict(extra))
    if "NO_COLOR" not in os.environ:
        env.pop("NO_COLOR", None)
    return env


def _with(shell, run):
    """打開終端機就先執行 run；程式結束後留在 shell 裡，可以接著打別的指令。"""
    if not WINDOWS:
        return [shell[0], "-c", "%s; exec %s" % (shlex.join(run), shlex.quote(shell[0]))]
    if os.path.basename(shell[0]).lower().startswith("cmd"):
        return '%s /d /k "%s"' % (subprocess.list2cmdline(shell[:1]), subprocess.list2cmdline(run))        # cmd 只認最外層這一對引號
    return shell + ["-NoExit", "-Command", "& " + " ".join("'%s'" % x.replace("'", "''") for x in run)]


class _Pty:
    """Linux／macOS。"""
    # 讓新的 shell 取得這個終端的控制權，Ctrl+C 才有作用；另開一個小程式來做，不在多執行緒的程式裡直接 fork
    TAKE = "import fcntl,os,sys,termios;fcntl.ioctl(0,termios.TIOCSCTTY,0);os.execvp(sys.argv[1],sys.argv[1:])"

    def __init__(self, shell, cwd, cols, rows, extra=()):
        import pty
        self.fd, child = pty.openpty()
        self.lock = threading.Lock()
        try:
            self.resize(cols, rows)
            env = dict(_env(extra), TERM="xterm-256color", COLORTERM="truecolor")
            self.p = subprocess.Popen([sys.executable, "-I", "-c", self.TAKE] + shell, cwd=cwd, env=env, stdin=child, stdout=child, stderr=child,
                                      start_new_session=True, close_fds=True)
        except Exception:
            os.close(self.fd)
            raise
        finally:
            os.close(child)

    def read(self):
        return os.read(self.fd, 65536)

    def write(self, raw):
        while raw:
            raw = raw[os.write(self.fd, raw):]

    def resize(self, cols, rows):
        import fcntl
        import struct
        import termios
        fcntl.ioctl(self.fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))

    def kill(self):
        import signal
        for sig in (signal.SIGHUP, signal.SIGKILL):
            try:
                os.killpg(self.p.pid, sig)
                self.p.wait(1)
                return
            except subprocess.TimeoutExpired:
                continue
            except OSError:
                return

    def close(self):
        with self.lock:
            if self.fd >= 0:
                os.close(self.fd)
                self.fd = -1
        try:
            self.p.wait(1)
        except subprocess.TimeoutExpired:
            self.kill()


class _ConPty:
    """Windows 10 1809 以後內建的虛擬終端。"""

    def __init__(self, shell, cwd, cols, rows, extra=()):
        import ctypes
        import msvcrt
        from ctypes import wintypes as w
        self.c, k = ctypes, ctypes.WinDLL("kernel32", use_last_error=True)
        self.k, H = k, w.HANDLE

        class StartupInfo(ctypes.Structure):
            _fields_ = [("cb", w.DWORD), ("a", w.LPWSTR), ("b", w.LPWSTR), ("c", w.LPWSTR), ("x", w.DWORD), ("y", w.DWORD), ("xs", w.DWORD), ("ys", w.DWORD),
                        ("xc", w.DWORD), ("yc", w.DWORD), ("fill", w.DWORD), ("flags", w.DWORD), ("show", w.WORD), ("cb2", w.WORD), ("r2", ctypes.c_void_p),
                        ("i", H), ("o", H), ("e", H), ("attrs", ctypes.c_void_p)]

        class ProcessInfo(ctypes.Structure):
            _fields_ = [("process", H), ("thread", H), ("pid", w.DWORD), ("tid", w.DWORD)]

        k.CreatePipe.argtypes = [ctypes.POINTER(H), ctypes.POINTER(H), ctypes.c_void_p, w.DWORD]
        k.CreatePseudoConsole.argtypes = [w.DWORD, H, H, w.DWORD, ctypes.POINTER(H)]
        k.CreatePseudoConsole.restype = ctypes.c_long
        k.ResizePseudoConsole.argtypes = [H, w.DWORD]
        k.ClosePseudoConsole.argtypes = [H]
        k.ClosePseudoConsole.restype = None
        k.CloseHandle.argtypes = [H]
        k.InitializeProcThreadAttributeList.argtypes = [ctypes.c_void_p, w.DWORD, w.DWORD, ctypes.POINTER(ctypes.c_size_t)]
        k.UpdateProcThreadAttribute.argtypes = [ctypes.c_void_p, w.DWORD, ctypes.c_size_t, H, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_void_p]
        k.CreateProcessW.argtypes = [w.LPCWSTR, w.LPWSTR, ctypes.c_void_p, ctypes.c_void_p, w.BOOL, w.DWORD, ctypes.c_void_p, w.LPCWSTR, ctypes.c_void_p, ctypes.c_void_p]
        k.WaitForSingleObject.argtypes = [H, w.DWORD]
        k.TerminateProcess.argtypes = [H, w.UINT]

        def ok(r):
            if not r:
                raise ctypes.WinError(ctypes.get_last_error())
        in_r, in_w, out_r, out_w, self.pc = H(), H(), H(), H(), H()
        self.lock = threading.Lock()
        ok(k.CreatePipe(ctypes.byref(in_r), ctypes.byref(in_w), None, 0))
        ok(k.CreatePipe(ctypes.byref(out_r), ctypes.byref(out_w), None, 0))
        hr = k.CreatePseudoConsole(rows << 16 | cols, in_r, out_w, 0, ctypes.byref(self.pc))
        k.CloseHandle(in_r)
        k.CloseHandle(out_w)
        self.r, self.w = msvcrt.open_osfhandle(out_r.value, os.O_RDONLY), msvcrt.open_osfhandle(in_w.value, 0)
        if hr:
            os.close(self.r)
            os.close(self.w)
            raise OSError(tr("這個版本的 Windows 不支援（需要 Windows 10 1809 以後）"))
        size = ctypes.c_size_t()
        k.InitializeProcThreadAttributeList(None, 1, 0, ctypes.byref(size))
        attrs = ctypes.create_string_buffer(size.value)
        ok(k.InitializeProcThreadAttributeList(attrs, 1, 0, ctypes.byref(size)))
        ok(k.UpdateProcThreadAttribute(attrs, 0, 0x00020016, self.pc, ctypes.sizeof(H), None, None))
        si, pi = StartupInfo(), ProcessInfo()
        # 明確指定「沒有標準輸入輸出」，否則 AgentHub 自己被重新導向時，shell 會寫到那裡去而不是這個終端
        si.cb, si.flags, si.attrs = ctypes.sizeof(si), 0x100, ctypes.addressof(attrs)
        env = "".join("%s=%s\0" % kv for kv in sorted(_env(extra).items(), key=lambda x: x[0].upper())) + "\0"
        k.SetConsoleCtrlHandler(None, False)        # AgentHub 若在背景啟動，子程式會一起忽略 Ctrl+C；在這裡恢復
        done = k.CreateProcessW(None, ctypes.create_unicode_buffer(shell if isinstance(shell, str) else subprocess.list2cmdline(shell)), None, None, False, 0x00080400,
                                ctypes.create_unicode_buffer(env, len(env)), cwd, ctypes.byref(si), ctypes.byref(pi))
        err = ctypes.get_last_error()
        k.DeleteProcThreadAttributeList(attrs)
        if not done:
            self.kill()
            raise ctypes.WinError(err)
        k.CloseHandle(pi.thread)
        self.process = H(pi.process)
        end_with_us(self.process, family=False)
        threading.Thread(target=self._wait, name="terminal-wait", daemon=True).start()

    def _wait(self):
        """shell 自己結束時（例如輸入 exit），也要關掉虛擬終端，讀取那端才會知道結束了。"""
        left = 3
        while self.k.WaitForSingleObject(self.process, 500) == 258:       # 258＝還在執行
            if not self.pc:              # 剛開就關時，shell 可能收不到關閉通知，等一下還在就直接結束它
                left -= 1
                if not left:
                    self.k.TerminateProcess(self.process, 1)
        self.kill()
        self.k.CloseHandle(self.process)

    def read(self):
        return os.read(self.r, 65536)

    def write(self, raw):
        while raw:
            raw = raw[os.write(self.w, raw):]

    def resize(self, cols, rows):
        with self.lock:
            if self.pc:
                self.k.ResizePseudoConsole(self.pc, rows << 16 | cols)

    def kill(self):
        with self.lock:
            pc, self.pc = self.pc, None
        if pc:
            self.k.ClosePseudoConsole(pc)        # 會一併結束裡面的程式

    def close(self):
        self.kill()
        with self.lock:
            for fd in (self.r, self.w):
                if fd >= 0:
                    os.close(fd)
            self.r = self.w = -1
