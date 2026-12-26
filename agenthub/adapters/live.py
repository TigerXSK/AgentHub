"""使用者自己開的對話：終端機或編輯器裡的 Claude Code、Codex 等。

AgentHub 不啟動它，也管不到它的權限。工作放在桌上，那個對話用 wait 指令來拿，用 answer 指令交回來。
"""
import threading
import time

from .base import Adapter, Result
from ..i18n import later, tr

GRACE = 40          # 秒：交回工作後，過多久還沒回來等下一件，就當作不在
PICKUP = 90         # 秒：工作放上桌後多久沒人拿，就放回佇列


class Desk:
    def __init__(self):
        self.text, self.no, self.taken, self.result = None, 0, False, None
        self.busy, self.waiting, self.seen = False, 0, 0


class Live(Adapter):
    id = "live"
    label = later("自己開的對話")
    company = later("你在終端機或編輯器裡開的")
    mcp = False

    def __init__(self):
        self.desks, self.cv = {}, threading.Condition()

    def detect(self):
        return {"installed": True, "login": None, "detail": ""}

    def models(self, config=None):
        return [{"id": "live", "name": tr("那個對話自己的模型")}]

    def loose(self, agent):
        return tr("自己開的對話不能提供給團隊：它的權限由那個對話決定，AgentHub 限制不了。")

    def desk(self, aid):
        with self.cv:
            return self.desks.setdefault(aid, Desk())

    def near(self, aid):
        """現在有沒有在等工作，或正在做。"""
        d = self.desks.get(aid)
        return bool(d and (d.waiting or d.text and d.taken or time.time() - d.seen < GRACE))

    def away(self, aid):
        return "" if self.near(aid) else tr("那個對話沒有在等工作。請到那個對話說「繼續等 AgentHub 的工作」。")

    # ---- 那個對話這一邊 ----
    def wait(self, aid, seconds):
        """等一件工作；同一件還沒交回時再來拿，會拿到同一件。"""
        d, end = self.desk(aid), time.time() + seconds
        with self.cv:
            d.waiting += 1
            try:
                while not d.text and time.time() < end:
                    self.cv.wait(0.5)
                d.taken = d.taken or bool(d.text)
                self.cv.notify_all()
                return {"no": d.no, "text": d.text} if d.text else {}
            finally:
                d.waiting -= 1
                d.seen = time.time()

    def answer(self, aid, text):
        d = self.desk(aid)
        with self.cv:
            d.seen = time.time()
            if not d.text or not d.taken:
                return False
            d.text, d.result = None, text
            self.cv.notify_all()
            return True

    # ---- 指揮台這一邊 ----
    def run(self, t):
        d = self.desk(t.agent["id"])
        with self.cv:                       # 同一個對話一次只做一件事；別的任務排隊
            while d.busy:
                if t.cancel.is_set():
                    return Result(False, error=tr("已停止"), kind="cancelled")
                self.cv.wait(0.5)
            d.busy, d.text, d.taken, d.result, d.no = True, t.prompt, False, None, d.no + 1
            self.cv.notify_all()
        t.emit("session", id="live")
        put, read = time.time(), False
        try:
            while True:
                with self.cv:
                    if d.result is None:
                        self.cv.wait(0.5)
                    if d.result is not None:
                        return Result(True, d.result)
                    taken = d.taken
                if t.cancel.is_set():
                    return Result(False, error=tr("已停止"), kind="cancelled")
                if taken and not read:
                    read = True
                    t.emit("read")
                if not taken and time.time() - put > PICKUP:
                    return Result(False, error=tr("那個對話沒有來拿工作"), kind="lost")
        finally:
            with self.cv:
                d.busy, d.text = False, None
                self.cv.notify_all()
