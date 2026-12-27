"""從任何地方加入：給組員的入口一個固定的 https 網址。

用的是開團隊那台電腦上的 Tailscale（Funnel）。它把公開網址收到的連線轉給 127.0.0.1 上的組員入口，所以路由器
不用設定，加入的人也不用裝 Tailscale、不用帳號。進不進得來仍然只看邀請與通行碼。只有使用者打開開關時才會執行。
"""
import http.client
import json
import re
import subprocess
import threading

from . import link
from .paths import WINDOWS
from .usage_file import tailscale, tailscale_exe
from .i18n import later, tr

RETRY = 45
WATCH = 60                      # 每隔這麼久確認一次網址還在
PORTS = (443, 8443, 10000)      # Funnel 只開放這三個
NEED = later("這台電腦要先裝好並登入 Tailscale（免費，只有開團隊的人要裝）。")


class Public:
    def __init__(self, changed=lambda: None):
        self.changed, self.lock = changed, threading.RLock()
        self.state, self.url, self.approve, self.error = "off", "", "", ""      # off / starting / approve / on / error / lost（在 Tailscale 那邊被關掉）
        self.proc, self.at, self.ready, self.to = None, 0, False, ""        # to：網址轉到哪裡
        self.turn, self.wake = threading.Lock(), threading.Event()

    def view(self):
        return {"state": self.state, "url": self.url, "approve": self.approve, "error": self.error, "ready": self.ready, "installed": bool(tailscale_exe())}

    def _set(self, state, url="", approve="", error=""):
        self.state, self.url, self.approve, self.error, self.ready = state, url, approve, error, False
        self.changed()

    def start(self, port):
        """在背景向 Tailscale 要一個公開網址，指到組員入口。第一次要使用者到 Tailscale 的網頁按同意。"""
        self.stop()
        with self.lock:
            self._set("starting")
            job = self.at = self.at + 1
            wake = self.wake = threading.Event()
        threading.Thread(target=self._run, args=(port, job, wake), name="public", daemon=True).start()

    def _run(self, port, job, wake):
        me = "https+insecure://127.0.0.1:%d" % port
        with self.turn:                     # 前一次的收尾做完才開始，免得互相蓋掉
            while job == self.at:
                try:
                    self._open(me, job)
                    break
                except (OSError, ValueError, subprocess.TimeoutExpired) as e:
                    self._put(job, "error", error=str(e) if type(e) is ValueError else tr("Tailscale 沒有回應，請確認它開著。"))
                wake.wait(RETRY)            # 開機時 Tailscale 可能比較晚好，或使用者正在安裝：過一會兒自己再試
        tries = 0
        while job == self.at:
            if not self.ready and tries < 40 and self.ping(self.url):       # 第一次要申請憑證，先連一次，組員就不用等
                with self.lock:
                    if job == self.at:
                        self.ready = True
                        self.changed()
            tries += 1
            wake.wait(15 if not self.ready and tries < 40 else WATCH)
            if job == self.at and self._gone(me):       # 別的程式或使用者自己關的：不擅自再打開，照實說就好
                return self._put(job, "lost")

    def _gone(self, me):
        try:
            self._name()                    # Tailscale 只是暫時沒連線的話，不算
            return not any(to == me and on for hosts in self._config().values() for _, to, on in hosts)
        except (OSError, ValueError, subprocess.TimeoutExpired):
            return False

    @staticmethod
    def ping(url):
        a = link.parse_address(url)
        c = link.Connection(a[0], a[1], "", timeout=30)
        try:
            c.request("GET", "/api/ping")
            return json.loads(c.getresponse().read(1000).decode("utf-8")).get("app") == "agenthub"
        except (OSError, http.client.HTTPException, ValueError):
            return False
        finally:
            c.close()

    def _put(self, job, state, **kw):
        with self.lock:
            if job == self.at and (state, kw.get("error", "")) != (self.state, self.error):
                self._set(state, **kw)

    def _open(self, me, job):
        name = self._name()
        port = self._pick(me)
        with self.lock:
            if job != self.at:
                return
            p = self.proc = subprocess.Popen([*tailscale_exe(), "funnel", "--bg", "--yes", "--https=%d" % port, me], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                             stderr=subprocess.STDOUT, creationflags=0x08000000 if WINDOWS else 0)
        said = []
        for raw in p.stdout:
            line = raw.decode("utf-8", "replace").strip()
            said += [line] if line else []
            m = re.search(r"https://login\.tailscale\.com/[^\s\"'<>]+", line)
            if m:
                self._put(job, "approve", approve=m.group(0))
        p.wait()
        p.stdout.close()
        mine = [host for host, to, on in self._config().get(port, []) if on and to == me]
        with self.lock:
            if job == self.at and mine:
                self.to = me
                return self._set("on", url="https://" + name + ("" if port == 443 else ":%d" % port))
        if job != self.at:
            if mine:                        # 剛開好就被關掉
                self._off(port, me)
            return
        raise ValueError(tr("Tailscale 沒有開成功") + (tr("：") + said[-1][:200] if said else tr("。")))

    def _off(self, port, to):
        try:
            if any(h[1] == to for h in self._config().get(port, [])):       # 這個埠現在還是自己設的才關
                tailscale("funnel", "--https=%d" % port, "off")
        except (OSError, ValueError, subprocess.TimeoutExpired):
            pass

    def stop(self):
        """收回公開網址。只動自己設的那一個，使用者另外用 Tailscale 開的東西不碰。"""
        with self.lock:
            self.at += 1
            self.wake.set()
            p, self.proc = self.proc, None
            if p and p.poll() is None:
                p.kill()
            was, m = self.state, re.fullmatch(r"https://[^:/]+(?::(\d+))?", self.url)
            if m:
                self._off(int(m.group(1) or 443), self.to)
            if was != "off":
                self._set("off")

    # ---- 問 Tailscale ----
    @staticmethod
    def _name():
        if not tailscale_exe():
            raise ValueError(NEED)
        d = json.loads(tailscale("status", "--json").stdout.decode("utf-8") or "{}")
        name = ((d.get("Self") or {}).get("DNSName") or "").rstrip(".").lower()
        if d.get("BackendState") != "Running" or not re.fullmatch(r"[a-z0-9.-]+", name):
            raise ValueError(tr("Tailscale 還沒有連線，請先打開它並登入。"))
        return name

    @staticmethod
    def _config():
        """{埠: [(網址主機, 轉到哪裡, 是不是公開)]}"""
        d, out = json.loads(tailscale("funnel", "status", "--json").stdout.decode("utf-8") or "{}") or {}, {}
        for c in [d, *(d.get("Foreground") or {}).values()]:
            for port in c.get("TCP") or {}:
                out.setdefault(int(port), [])
            for at, web in (c.get("Web") or {}).items():
                host, _, port = at.rpartition(":")
                out.setdefault(int(port), []).extend((host, h.get("Proxy", ""), bool((c.get("AllowFunnel") or {}).get(at))) for h in (web.get("Handlers") or {}).values())
        return out

    def _pick(self, me):
        """上次用的埠，或第一個沒有別的用途的埠。"""
        used = self._config()
        for p in PORTS:
            if any(h[1] == me for h in used.get(p, [])):
                return p
        for p in PORTS:
            if p not in used:
                return p
        raise ValueError(tr("Tailscale 能公開的三個連接埠（443、8443、10000）都被你的其他服務用掉了。"))
