"""關掉畫面以後，問使用者要讓 AgentHub 繼續在背景執行，還是完整關閉。

瀏覽器不讓網頁在關閉時自己問：只能顯示它固定的那句話，連重新整理都會跳。所以改由這裡在桌面上開一個小視窗。
沒有桌面的主機、問不出來、使用者直接關掉小視窗，都當成繼續執行。
"""
import contextlib
import json
import logging
import os
import shutil
import subprocess
import sys
import threading
import time
from .i18n import listed, tr
from .paths import WINDOWS, desktop

WAIT = 2            # 最後一頁關掉幾秒後才問：重新整理、換語言、換到別的團隊通常會在這之前回來；晚回來的話，小視窗會自己收掉


def linked(hub):
    """現在有沒有和別人連在一起。"""
    return bool(hub.people.server and hub.people.people() or any(not t["out"] for t in hub.teams.listing()))


def reopen():
    """怎麼再打開。"""
    return tr("要再打開，{0}。").format(tr("點兩下 start.bat") if WINDOWS else tr("點兩下 start.command") if sys.platform == "darwin" else tr("執行 start.sh"))


def costs(hub):
    """完整關閉會怎樣。小視窗和網頁上的「關閉 AgentHub」用同一份。"""
    out = [tr("這台電腦上的 agent 都會斷線，你的任務會暫停。")]
    if hub.people.server and hub.people.people():
        out.append(tr("組員在你這裡的任務也會暫停，他們的 agent 會一起斷線。"))
    teams = [t["team"] for t in hub.teams.listing() if not t["out"] and t["shares"]]
    if teams:
        out.append(tr("你提供給「%s」的 agent 會離線，對方暫時不能請它們工作。") % listed(teams))
    return out + [tr("下次打開會自動連回來，暫停的任務按「繼續」就能接著做。")]


class Pages:
    """這台電腦上開著的畫面。每個分頁打開時報到、關掉時說一聲；最後一個關掉後才問。

    整個瀏覽器結束時，那一聲常常來不及送出，所以連線全斷也算；但瀏覽器會讓放在背景的分頁睡著、斷線，
    那不是使用者關的，所以斷線前正在看的（或剛有分頁說要關）才算。
    """

    def __init__(self, hub, stop):
        self.hub, self.stop, self.lock = hub, stop, threading.RLock()
        self.open, self.live, self.left, self.timer, self.box = {}, 0, 0, None, None       # open：分頁 -> 是不是正在看

    @contextlib.contextmanager
    def watch(self):
        """一條即時連線。有人連上來就是有畫面開著。"""
        with self.lock:
            self.live += 1
            self.cancel()
        try:
            yield
        finally:
            with self.lock:
                self.live -= 1
                if not self.live and (any(self.open.values()) or time.monotonic() - self.left < 30):
                    self.soon()

    def here(self, page, looking=True):
        with self.lock:
            if not self.live:           # 一條連線都沒有：之前記的分頁是當掉或睡著的，不算了
                self.open.clear()
            self.open[page] = looking
            self.cancel()

    def gone(self, page):
        with self.lock:
            if page not in self.open:
                return
            del self.open[page]
            self.left = time.monotonic()
            if not self.open:
                self.soon()

    def soon(self):
        if not self.timer and not self.box:
            self.timer = threading.Timer(WAIT, self.ask)
            self.timer.daemon = True
            self.timer.start()

    def cancel(self):
        """畫面又打開了，或程式要關了：不用問，已經跳出來的也收掉。"""
        with self.lock:
            if self.timer:
                self.timer.cancel()
            box, self.timer, self.box = self.box, None, None
            if box and box.poll() is None:
                box.terminate()

    def ask(self):
        with self.lock:
            self.timer = None
            if self.live and self.open or self.box or self.hub.closing or not self.hub.setting("ask_on_close") or not desktop():
                return
            self.open.clear()
            self.left = 0
            try:
                box, labels = popup(costs(self.hub), linked(self.hub))
            except OSError:
                return logging.getLogger("agenthub").exception("closing")
            self.box = box
        if not box:
            return
        out = box.communicate()[0].decode("utf-8", "replace")
        with self.lock:
            if self.box is not box:     # 還沒回答，畫面就又打開了
                return
            self.box = None
        got = [labels.get(x.strip(), x.strip()) for x in out.splitlines()]          # 看不懂的一律當成繼續執行
        stop, never = STOP in got, NEVER in got
        if never:
            self.hub.db.set_setting("ask_on_close", 0)
        if stop:
            self.stop()


# ---- 小視窗：各系統用自己內建的 ----
KEEP, STOP, NEVER = "keep", "stop", "never"


def words(lines, team):
    return {"title": "AgentHub", "ask": tr("要讓 AgentHub 繼續在背景執行嗎？"), "why": tr("畫面都關掉了，AgentHub 還在執行。"),
            KEEP: tr("繼續在背景執行"), "keep_note": tr("agent 不會斷線，會照常工作，也會繼續連著團隊。") if team else tr("agent 不會斷線，會照常工作。"), STOP: tr("完整關閉 AgentHub"), "stop_note": "\n".join(lines),
            NEVER: tr("以後不要再問"), "never_note": tr("以後不要再問，一律繼續在背景執行"), "foot": reopen(), "yes": tr("按「是」："), "no": tr("按「否」：")}


def popup(lines, team):
    """開小視窗，回傳 (那個程序, 它印的字各是哪個答案)。這台電腦沒有能用的就回傳 (None, {})。"""
    w = words(lines, team)
    text = "%s\n\n%s\n%s\n\n%s\n%s\n\n%s" % (w["why"], tr("「%s」：") % w[KEEP], w["keep_note"], tr("「%s」：") % w[STOP], w["stop_note"], w["foot"])
    kw = dict(stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    if WINDOWS:
        env = dict(os.environ, AGENTHUB_ASK=json.dumps(w), PYTHONIOENCODING="utf-8")
        return subprocess.Popen([sys.executable, "-m", "agenthub.closing"], cwd=os.path.dirname(os.path.dirname(os.path.abspath(__file__))), env=env, creationflags=0x08000000, **kw), {}
    if sys.platform == "darwin":
        script = ('on run a\nactivate\nset r to button returned of (display dialog (item 1 of a) & return & return & (item 2 of a) with title "AgentHub" '
                  'buttons {item 3 of a, item 4 of a, item 5 of a} default button 3 with icon caution)\n'
                  'if r is item 3 of a then return "stop"\nif r is item 4 of a then return "never"\nreturn "keep"\nend run')
        return subprocess.Popen(["/usr/bin/osascript", "-e", script, w["ask"], text, w[STOP], w[NEVER], w[KEEP]], **kw), {}
    if shutil.which("zenity"):          # 只有「繼續」是確定鍵：按 Esc 或直接關掉都不會變成關閉程式
        return subprocess.Popen(["zenity", "--info", "--no-markup", "--title=AgentHub", "--width=460", "--text=%s\n\n%s" % (w["ask"], text), "--ok-label=" + w[KEEP],
                                 "--extra-button=" + w[STOP], "--extra-button=" + w[NEVER]], **kw), {w[STOP]: STOP, w[NEVER]: NEVER}
    return None, {}


def windows(w):
    """Windows 內建的工作對話框：兩個大按鈕各自寫清楚後果。回傳 (要關閉嗎, 以後不要問嗎)。"""
    import ctypes
    from ctypes import POINTER, Structure, Union, byref, c_int, c_ssize_t, c_size_t, c_uint, c_void_p, c_wchar_p

    class Button(Structure):
        _pack_ = 1
        _fields_ = [("id", c_int), ("text", c_wchar_p)]

    class Icon(Union):
        _pack_ = 1
        _fields_ = [("handle", c_void_p), ("name", c_void_p)]

    CALL = ctypes.WINFUNCTYPE(ctypes.c_long, c_void_p, c_uint, c_size_t, c_ssize_t, c_ssize_t)

    class Config(Structure):
        _pack_ = 1
        _fields_ = [("size", c_uint), ("parent", c_void_p), ("instance", c_void_p), ("flags", c_uint), ("common", c_uint), ("title", c_wchar_p), ("icon", Icon),
                    ("main", c_wchar_p), ("content", c_wchar_p), ("count", c_uint), ("buttons", POINTER(Button)), ("default", c_int), ("radios", c_uint), ("radio", c_void_p),
                    ("radio_default", c_int), ("verify", c_wchar_p), ("more", c_wchar_p), ("more_open", c_wchar_p), ("more_closed", c_wchar_p), ("foot_icon", Icon),
                    ("foot", c_wchar_p), ("call", CALL), ("data", c_ssize_t), ("width", c_uint)]
    user = ctypes.WinDLL("user32")
    user.SetWindowPos.argtypes = [c_void_p, c_void_p, c_int, c_int, c_int, c_int, c_uint]
    user.SetForegroundWindow.argtypes = [c_void_p]

    def event(hwnd, what, *_):
        if what == 0:                   # 開好了：放到最上面，不要被其他視窗蓋住
            user.SetWindowPos(hwnd, c_void_p(-1), 0, 0, 0, 0, 0x43)
            user.SetForegroundWindow(hwnd)
        return 0
    with contextlib.suppress(AttributeError):          # 高解析度螢幕上才不會糊
        user.SetProcessDpiAwarenessContext(c_void_p(-4))
    call = CALL(event)
    both = (Button * 2)(Button(101, w[KEEP] + "\n" + w["keep_note"]), Button(102, w[STOP] + "\n" + w["stop_note"]))
    c = Config(size=ctypes.sizeof(Config), flags=0x8 | 0x10 | 0x1000, title=w["title"], icon=Icon(name=0xFFFF), main=w["ask"], content=w["why"], count=2, buttons=both,
               default=101, verify=w["never_note"], foot=w["foot"], call=call)
    picked, never = c_int(), c_int()
    try:
        if ctypes.WinDLL("comctl32").TaskDialogIndirect(byref(c), byref(picked), None, byref(never)) == 0:
            return picked.value == 102, bool(never.value)
    except (AttributeError, OSError):
        pass
    user.MessageBoxW.argtypes = [c_void_p, c_wchar_p, c_wchar_p, c_uint]          # 很舊的系統：是＝繼續、否＝關閉
    text = "%s\n\n%s\n%s\n\n%s\n%s" % (w["ask"], w["yes"] + w[KEEP], w["keep_note"], w["no"] + w[STOP], w["stop_note"])
    return user.MessageBoxW(None, text, w["title"], 0x4 | 0x30 | 0x10000 | 0x40000) == 7, False


if __name__ == "__main__":
    stop, never = windows(json.loads(os.environ["AGENTHUB_ASK"]))
    print("\n".join([STOP if stop else KEEP] + [NEVER] * never), flush=True)
