"""轉接器共用部分：一回合的輸入輸出，以及子程序管理。"""
import os
import re
import shlex
import shutil
import signal
import subprocess
import threading
import time
from dataclasses import dataclass, field
from .. import vendors
from ..i18n import tr

WINDOWS = os.name == "nt"


@dataclass
class Turn:
    """指揮台交給轉接器的一回合工作。"""
    agent: dict
    prompt: str
    cwd: str
    model: str
    effort: str
    permission: str               # read / edit / auto / full
    session_id: str = ""
    home: str = ""                # 額外帳號的設定資料夾；空字串＝使用者平常的登入
    extra_dirs: list = field(default_factory=list)
    inside: bool = False          # 別人也能請他做事：只能讀 cwd 和 extra_dirs，電腦上其他檔案都不行
    mcp_url: str = ""
    mcp_token: str = ""
    scratch: str = ""             # 放設定檔、對話紀錄的私人資料夾
    call_tool: object = None      # API 類 agent 直接呼叫指揮台工具：call_tool(name, args) -> str
    cancel: threading.Event = field(default_factory=threading.Event)
    emit: object = lambda *a, **k: None   # emit(種類, **內容)


@dataclass
class Result:
    ok: bool
    text: str = ""
    error: str = ""
    kind: str = ""                # auth / limit / cancelled / timeout / error


class Adapter:
    id = ""
    label = ""
    company = ""
    efforts = ()
    mcp = True                    # False：不支援 MCP，改用文字協定
    verified = True               # False：依官方文件實作，還沒有實機測過
    usage_source = None           # 用量由紀錄檔掃描取得時，對應的來源名稱
    login_hint = ""
    home_env = ""                 # 支援多帳號：用這個環境變數指定設定資料夾
    other_logins = ()             # 優先於設定資料夾的登入變數，用額外帳號時要拿掉，才不會用錯帳號
    homes = ()                    # 目前所有額外帳號的設定資料夾

    def env(self, home="", **extra):
        env = clean_env(**extra)
        if home:
            for k in self.other_logins:
                env.pop(k, None)
            env[self.home_env] = home
        return env

    def login_status(self, exe, home=""):
        """回傳 (True/False/None, 說明)。"""
        return None, ""

    def login_args(self, exe):
        return [exe]

    def detect(self):
        """回傳 {installed, path, version, login: True/False/None, detail}。"""
        return {"installed": True, "login": None}

    def models(self, config=None):
        return []

    def catalog(self, exe, home=""):
        """直接問官方程式：這個帳號能用哪些模型、是什麼方案。不呼叫模型，不花額度。
        回傳 {"models": [{id, name, note, efforts, old}], "plan": 方案}；問不到回 None，改用 vendors.json 裡的清單。"""
        return None

    def quota(self, exe, home=""):
        """問現在的訂閱額度，不能花掉額度。回傳 {"windows": [{min, used, resets}], "who": 帳號, "plan": 方案, "extra": 加購額度}；問不到回 None。

        extra 是 {"on": 開了沒, "used": 這個月用了多少美元, "limit": 每月上限, "balance": 剩多少點數}，沒有的項目是 None；這個版本不會說就沒有 extra。"""
        return None

    def loose(self, agent):
        """限制不了這個 agent 只讀任務資料夾的原因；限制得了就回傳空字串。不能確定時一律當作限制不了。"""
        return tr("AgentHub 限制不了 %s 能讀電腦上的哪些檔案。") % self.label

    def away(self, aid):
        """這個 agent 現在不能開工的原因；可以就回傳空字串。"""
        return ""

    # 能不能壓縮對話：把前面的內容整理成摘要，之後每次回應重讀的量就少很多
    compacts = False
    focus = True                  # 壓縮時可以指定一定要保留的重點

    def run(self, turn):
        """做一回合。對話目前多長用 emit("context", n=token 數, max=上限) 回報；途中自動壓縮過就 emit("compacted", auto=True)。"""
        raise NotImplementedError

    def compact(self, turn):
        """壓縮 turn.session_id 這段對話；turn.prompt 是要保留的重點，可能是空的。成功時 emit("compacted", before, after)。"""
        return Result(False, error=tr("這種 agent 沒有壓縮功能"), kind="error")


# ---- 子程序 ----
_jobs = {}


def _windows_job(limits):
    """Windows Job Object：指揮台不管怎麼結束，子程序都會跟著結束，不會在背景繼續消耗額度。"""
    if limits in _jobs:
        return _jobs[limits]
    import ctypes
    from ctypes import wintypes as w

    class Basic(ctypes.Structure):
        _fields_ = [("a", ctypes.c_int64), ("b", ctypes.c_int64), ("LimitFlags", w.DWORD), ("c", ctypes.c_size_t),
                    ("d", ctypes.c_size_t), ("e", w.DWORD), ("f", ctypes.c_size_t), ("g", w.DWORD), ("h", w.DWORD)]

    class Ext(ctypes.Structure):
        _fields_ = [("Basic", Basic), ("io", ctypes.c_uint64 * 6), ("m", ctypes.c_size_t * 4)]

    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.CreateJobObjectW.restype = w.HANDLE
    k.CreateJobObjectW.argtypes = [ctypes.c_void_p, w.LPCWSTR]
    k.SetInformationJobObject.argtypes = [w.HANDLE, ctypes.c_int, ctypes.c_void_p, w.DWORD]
    k.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
    job = k.CreateJobObjectW(None, None)
    info = Ext()
    info.Basic.LimitFlags = limits
    if not job or not k.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info)):
        _jobs[limits] = (None, None)
    else:
        _jobs[limits] = (k, job)
    return _jobs[limits]


def end_with_us(handle, family=True):
    """指揮台結束時，這個程序也結束。family=False 時不包括它再打開的程式。"""
    k, job = _windows_job(0x2000 if family else 0x3000)       # KILL_ON_JOB_CLOSE、SILENT_BREAKAWAY_OK
    if job:
        k.AssignProcessToJobObject(job, handle)


def popen(args, cwd, env):
    kw = {}
    if WINDOWS:
        kw["creationflags"] = 0x08000000 | 0x00000200   # 不開視窗、獨立程序群組
    else:
        kw["start_new_session"] = True
    p = subprocess.Popen(argv(args), cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                         stderr=subprocess.PIPE, **kw)
    if WINDOWS:
        end_with_us(int(p._handle))
    return p


def kill_tree(p):
    if p.poll() is not None:
        return
    if WINDOWS:
        subprocess.run(["taskkill", "/PID", str(p.pid), "/T", "/F"], stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, creationflags=0x08000000)
    else:
        try:
            os.killpg(p.pid, signal.SIGTERM)
            for _ in range(20):
                if p.poll() is not None:
                    return
                time.sleep(0.1)
            os.killpg(p.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass


def run_lines(args, stdin_text, cwd, env, on_line, cancel):
    """執行指令，把 stdout 逐行交給 on_line。回傳 (結束碼, stderr 尾段)。

    on_line 回傳 True 表示已經拿到最終結果；程序若 10 秒內沒自行結束就收掉它。
    """
    p = popen(args, cwd, env)
    err = []
    done = threading.Event()

    def feed():
        try:
            p.stdin.write(stdin_text.encode("utf-8"))
            p.stdin.close()
        except OSError:
            pass

    def drain():
        for line in p.stderr:
            err.append(words(line))
            del err[:-60]

    def watch():
        while p.poll() is None:
            if cancel.wait(0.3):
                kill_tree(p)
                return
            if done.is_set():
                try:
                    p.wait(10)
                except subprocess.TimeoutExpired:
                    kill_tree(p)
                return

    threads = [threading.Thread(target=t, daemon=True) for t in (feed, drain, watch)]
    for t in threads:
        t.start()
    try:
        for raw in p.stdout:
            line = words(raw).rstrip("\r\n")
            if line and on_line(line):
                done.set()
    except BaseException:
        kill_tree(p)
        raise
    p.wait()
    threads[1].join(2)
    p.stdout.close()
    p.stderr.close()
    return p.returncode, "".join(err).strip()


def words(raw):
    """程式印出來的字：通常是 UTF-8；Windows 自己的錯誤訊息則是系統的編碼。"""
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("oem" if WINDOWS else "utf-8", "replace")


def argv(args):
    """Windows 執行 .cmd 時，路徑裡的逗號、& 等符號會被當成分隔，所以路徑一律加引號。"""
    if WINDOWS and str(args[0]).lower().endswith((".cmd", ".bat")):
        return '"%s" %s' % (args[0], subprocess.list2cmdline(args[1:]))
    return args


def capture(args, timeout=20, env=None):
    """跑一個很快的查詢指令，回傳 (結束碼, 輸出)。"""
    try:
        r = subprocess.run(argv(args), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                           timeout=timeout, env=env, creationflags=0x08000000 if WINDOWS else 0)
        return r.returncode, words(r.stdout).strip()
    except (OSError, subprocess.TimeoutExpired) as e:
        return -1, str(e)


_versions = {}


def version(exe):
    """這個程式的版本，例如 (2, 1, 257)；問不到回傳空的。更新過就重問。"""
    key = exe, stamp(exe)
    if key not in _versions:
        m = re.search(r"\d+(?:\.\d+)+", capture([exe, "--version"], env=clean_env())[1])
        if not m:
            return ()
        _versions[key] = tuple(int(x) for x in m[0].split("."))
    return _versions[key]


def stamp(exe):
    try:
        return os.stat(exe).st_mtime_ns
    except OSError:              # Windows 商店裝的程式不一定問得到，它的路徑本來就含版本
        return 0


def clean_env(**extra):
    """給子程序的環境變數。

    指揮台若是從某個 Claude Code 對話裡啟動，會繼承那個對話的內部變數，子程序會誤認自己的身分；
    這時要把它們清掉，讓 CLI 用使用者自己的登入。
    """
    env = dict(os.environ)
    if env.get("CLAUDECODE"):
        keep = {"CLAUDE_CONFIG_DIR", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX"}
        for k in list(env):
            if k.startswith("CLAUDE") and k not in keep:
                del env[k]
        env.pop("ANTHROPIC_BASE_URL", None)
    env.update(PYTHONIOENCODING="utf-8", NO_COLOR="1")
    env.update({k: v for k, v in extra.items() if v})
    return env


def which(*names):
    for n in names:
        p = shutil.which(n)
        if p:
            return p
    return ""


def split_command(text):
    """把使用者輸入的指令列拆成參數；Windows 路徑的反斜線要保留。"""
    if WINDOWS:
        return [p.strip('"') for p in shlex.split(text, posix=False)]
    return shlex.split(text)


def short(v, n=160):
    s = " ".join(str(v).split())
    return s if len(s) <= n else s[:n - 1] + "…"


AUTH_WORDS = ("authenticate", "authentication", "login", "log in", "sign in", "unauthorized", "401", "api key",
              "logged out", "logged in", "登入")
LIMIT_WORDS = ("rate limit", "usage limit", "quota", "limit reached", "too many requests", "429", "credit")          # 各家自己的說法在 vendors.json 的 limit_words


BUSY = re.compile(r"overloaded|unable to connect|could not connect|failed to connect|connection (error|refused|reset|closed)|enotfound|econnrefused|econnreset|etimedout|"
                  r"eai again|getaddrinfo|fetch failed|network error|error sending request|service unavailable|internal server error|server error|bad gateway|"
                  r"gateway timeout|stream disconnected|\b(500|502|503|504|529)\b")
LONG = re.compile(r"(prompt|input|conversation|context) (is|was) too (long|large)|context length|maximum context|exceeds? the context|context window")


def classify(msg):
    """失敗的原因：limit 額度、auth 登入、long 對話太長、busy 暫時連不上（等一下會自己好）、error 其他。"""
    low = (msg or "").lower().replace("_", " ")
    if any(w in low for w in LIMIT_WORDS) or any(w in low for w in vendors.NOW["limit_words"]):
        return "limit"
    if any(w in low for w in AUTH_WORDS):
        return "auth"
    return "long" if LONG.search(low) else "busy" if BUSY.search(low) else "error"
