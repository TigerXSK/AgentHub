"""一起工作的人（開團隊的這一邊）。

每位組員在自己的電腦上執行 AgentHub，用邀請碼連進來，並決定要提供哪些 agent、一天最多給團隊用多少。
輪到他的 agent 工作時，這裡把提示交給他的電腦執行，再收回進度、用量、檔案與結果；
帳號、登入與檔案都留在他自己的電腦上，這裡拿不到。
"""
import getpass
import hashlib
import json
import logging
import re
import secrets
import socket
import sqlite3
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import urlsplit

from . import REPO, carry, crew, files as filelib, link, quota, talks, tools
from .adapters.base import Result, short
from .db import new_id, now
from .public import Public
from .i18n import every, tr

log = logging.getLogger("agenthub")
POLL = 20                # 組員每次問「有沒有工作」最多等幾秒
OFFLINE = 40             # 這麼久沒有消息就算離線
ALIVE = 100              # 瀏覽器的畫面這麼久沒有回報就算關了；放在背景的分頁一分鐘才能動一次
GIVE_UP = 600            # 做到一半斷線，等這麼久還沒回來就當作沒做完
TELL_AFTER = 45          # 離線超過這麼久才通知 leader，短暫斷線不打擾
HOST = "host"            # 歸在主持人名下的裝置
IDLE = 30 * 86400        # 瀏覽器這麼久沒用過，登入就失效
EVENTS = {"session", "read", "live", "activity", "usage", "limits", "context", "compacted"}      # 組員能回報的進度種類
CWD, HOME = "{{agenthub:cwd}}", "{{agenthub:dir}}"                       # 提示裡的資料夾，由組員的電腦換成實際位置


def clean(v, n):
    """別台電腦傳來的短文字：去掉控制字元，限制長度。"""
    return re.sub(r"[\x00-\x1f\x7f\u2028\u2029]+", " ", str(v or "")).strip()[:n]


def day_start():
    return datetime.now().replace(hour=0, minute=0, second=0, microsecond=0).timestamp()


def hashed(secret):
    """通行證與通行碼都是足夠長的亂數，存雜湊就好；資料庫外流也換不回原本的碼。"""
    return hashlib.sha256(secret.encode()).hexdigest()


PERMISSIONS = ("read", "edit", "auto", "full")


def allowed(permission, allow):
    """團隊用這個 agent 時能做到哪裡：主人勾選的允許範圍，和 agent 自己的權限，取比較嚴的。舊資料沒有允許範圍，就照自己的權限。"""
    return min(permission, allow, key=PERMISSIONS.index) if allow in PERMISSIONS else permission


def new_range(permission, old, allow):
    """要存下來的允許範圍。沒有指定時沿用原本的；第一次提供最多只到「可以改檔案」。"""
    if allow is None:
        old = old or {}
        return old["allow"] if old.get("allow") else None if old.get("on") else allowed(permission, "edit")
    if allow not in PERMISSIONS[:3]:
        raise link.LinkError(tr("不認得的允許範圍"))
    return allow


class Gone(Exception):
    """這一回合在這裡已經結束了，組員的電腦應該停手。"""


class Waiting(link.LinkError):
    """要等主持人同意。"""


class Denied(RuntimeError):
    pass


class NeedName(Exception):
    """邀請碼有效，但還不知道是誰。"""


class Job:
    """交給組員電腦執行的一回合。"""

    def __init__(self, c, payload):
        self.c, self.turn, self.payload, self.pid = c, c.turn_id, payload, c.agent["owner"]
        self.boot = ""           # 接手這份工作的那次啟動；重開過就代表工作不見了
        self.done = threading.Event()
        self.result, self.touched = None, []
        self.seq = 0
        self.calls = {}          # 呼叫編號 -> 結果；網路重試時不會重複執行
        self.lock = threading.Lock()


class State:
    """一位組員目前的連線。只存在記憶體裡。"""

    def __init__(self):
        self.seen, self.boot, self.offered = 0.0, "", False
        self.again = False           # 請它再報到一次；這段時間它還是連著的
        self.url = ""            # 他的電腦知道的公開網址；和現在的不同，就請他重新拿一次
        self.poll = None         # 目前有效的那次詢問；有新的詢問進來，舊的就不再領工作
        self.fetch = {}          # 要向他拿的檔案


class People:
    def __init__(self, hub):
        self.hub, self.db = hub, hub.db
        self.cond = threading.Condition()
        self.states, self.jobs = {}, {}
        self.looking = {}        # 組員 -> 目前開著幾個畫面
        self.away = {}           # (任務, agent) -> [開始等的時間, 通知過了沒]
        self.told = set()        # 目前顯示為上線的人，用來偵測上線與離線
        self.server, self.error, self.serve, self.closer = None, "", None, None
        self.far = {}            # 組員 -> 上次是不是從公開網址連進來的
        self.beats = {}          # (組員, 他開著的畫面) -> 上次回報的時間
        self.front, self.shut = "", set()        # 現在的公開網址，和這次執行中收回過的
        self.public = Public(self._moved)

    # ---- 設定與開關 ----
    def conf(self):
        c = {"on": False, "name": "", "port": link.PORT, "bind": "0.0.0.0", "extra": "", "public": False}
        c.update(self.db.get_setting("people", {}))
        return c

    def my_name(self):
        try:
            return self.conf()["name"] or clean(getpass.getuser(), 20) or tr("主持人")
        except Exception:        # 沒有使用者名稱的環境（例如某些容器）
            return tr("主持人")

    def configure(self, d):
        c = self.conf()
        if "name" in d:
            c["name"] = self._free_name(d["name"], "")
        if "extra" in d:
            c["extra"] = link.show_address(link.parse_address(d["extra"], c["port"])) if str(d["extra"]).strip() else ""
        if "port" in d and int(d["port"]) != c["port"]:
            if not 1024 <= int(d["port"]) < 65536:
                raise link.LinkError(tr("連接埠請填 1024 到 65535"))
            c["port"] = int(d["port"])
            c["restart"] = True
        if "on" in d:
            c["on"] = bool(d["on"])
        if "public" in d:
            c["public"] = bool(d["public"])
        again = c.pop("restart", False)
        self.db.set_setting("people", c)
        if not c["on"]:
            self.error = ""
        if again or bool(self.server) != c["on"]:       # 本來就開著的不重開，組員才不會斷線
            self.stop()
            if c["on"]:
                self.closed(5)
                self.start()
                if self.error:
                    raise link.LinkError(self.error)
        elif "public" in d:
            if c["public"] and self.server:
                self.public.start(self.server.server_port)
            else:
                self.public.stop()
        self.hub.notify("people")

    def start(self):
        """開始接受組員連線。serve 由 server.py 提供。"""
        c = self.conf()
        if not c["on"] or self.server or not self.serve:
            return
        try:
            self.server = self.serve(c["bind"], c["port"])
            self.error = ""
            if c["public"]:
                self.public.start(self.server.server_port)
        except OSError as e:
            log.warning("team port %s: %s", c["port"], e)
            self.error = tr("連接埠 %d 被別的程式用掉了，請換一個。") % c["port"]

    def stop(self):
        s, self.server = self.server, None
        self.public.stop()
        if s:
            self.closer = threading.Thread(target=lambda: (s.shutdown(), s.server_close()), daemon=True)
            self.closer.start()
        with self.cond:
            self.states.clear()
            self.cond.notify_all()

    def closed(self, timeout):
        """等入口的埠真的放掉。"""
        if self.closer:
            self.closer.join(timeout)

    def cert(self):
        return link.ensure_cert(self.hub.data)

    def addrs(self):
        c = self.conf()
        port = self.server.server_port if self.server else c["port"]
        local = ["127.0.0.1"] if c["bind"] == "127.0.0.1" else link.addresses()
        return [link.parse_address(a) for a in (self.public.url, c["extra"]) if a] + [(a, port) for a in local]

    # ---- 人 ----
    def people(self):
        return self.db.all("SELECT * FROM people WHERE removed=0 ORDER BY joined")

    def person(self, pid):
        return self.db.one("SELECT * FROM people WHERE id=?", pid)

    def root(self, p):
        """這一筆是誰的：自己的其他電腦或手機歸在同一個人名下，回傳那個人的代號（主持人是空字串）。"""
        if p["same"] == HOST:
            return ""
        up = self.person(p["same"]) if p["same"] else None
        return up["id"] if up and not up["removed"] else p["id"]

    def belongs(self, pid, to):
        """決定這台裝置歸在誰名下。to：HOST 是主持人，空的是他自己一個人。
        歸在主持人名下的不算別人；那台上的對話，要在那台上同意過才叫得到。"""
        p, up = self.person(pid), self.person(to) if to and to != HOST else None
        if not p or p["removed"] or to and to != HOST and (not up or up["removed"] or up["id"] == pid):
            raise link.LinkError(tr("找不到這個人"))
        if up:
            to = self.root(up) or HOST               # 只有一層：歸在別人名下的裝置，就用那個人
        if to == pid:
            to = ""
        if to != HOST:
            self.let_call(pid, "")
        self.db.update("people", {"id": pid}, same=to)
        if to:
            self.db.run("UPDATE people SET same=? WHERE same=?", to, pid)
        self._call_in()              # 是不是使用者自己的電腦變了
        self.hub.notify("people")

    def _call_in(self):
        """請組員的電腦重新報到一次，它們才知道這邊的設定變了。"""
        with self.cond:
            for s in self.states.values():
                s.again = True
            self.cond.notify_all()

    def name(self, pid):
        if not pid:
            return self.my_name()
        p = self.person(pid)
        return p["name"] if p else tr("已離開的人")

    def _free_name(self, name, pid):
        name = clean(re.sub(r"[「」『』<>{}\[\]#*`]", "", str(name or "")), 20)     # 名字會寫進給 agent 看的文字裡
        if not name or name.lower() in ("user", "all", "log", "system", *map(str.lower, every("使用者") + every("指揮台"))):
            raise link.LinkError(tr("請填你的名字，讓大家知道你是誰"))
        others = [p["name"] for p in self.people() if p["id"] != pid] + ([self.my_name()] if pid else [])
        if name.lower() in [x.lower() for x in others]:
            raise link.LinkError(tr("團隊裡已經有人叫「%s」，請換一個名字。%s") % (name, tr("如果那就是你，請開團隊的人給你一個登入連結，就能用原本的身分進來。") if pid else ""))
        return name

    def _moved(self):
        """公開網址有變化：馬上告訴在線上的組員，不等他們自己來問。"""
        at = urlsplit(self.public.url).netloc.lower()
        self.shut |= {self.front} - {""}
        self.shut -= {at}
        self.front = at
        with self.cond:
            self.cond.notify_all()
        self.hub.notify("people")

    def cut_off(self, host):
        """這條連線是不是從已經收回的公開網址來的。Tailscale 收回網址後，不會切斷已經接通的連線，要自己切。"""
        return host.lower() in self.shut

    def came(self, pid, host):
        """記下他是從公開網址，還是從同一個網路連進來的。host 是他連線時用的網址。"""
        far = bool(self.public.url) and host.rsplit(":", 1)[0].lower() == link.parse_address(self.public.url)[0][8:].lower()
        if self.far.get(pid) != far:
            self.far[pid] = far
            self.hub.notify("people")

    def coming(self, mid):
        """已經邀請、還沒進來的人，進來就看得到這個任務。"""
        return any(mid in (r["missions"] or "").split() for r in self.db.all("SELECT missions FROM invites WHERE left>0 AND expires>? AND same<>? UNION ALL SELECT missions FROM people WHERE removed=0 AND waiting=1 AND same<>?", now(), HOST, HOST))

    def invite(self, uses=1, days=7, readonly=False, approve=None, missions=(), opener=False, own="", talk_ok=False):
        """approve：用這份邀請進來的人，要主人同意才進得來。沒說的話，給好幾個人用的、或在網路上任何地方都能用的才要。
        missions：進來之後可以參加哪些任務；其他任務他看不到。readonly：在那些任務裡只能看。opener：可以自己開新任務。
        own：給主持人自己的另一台電腦或手機，寫的是那台的名字；進來後歸在他名下，不用再填名字。"""
        own, uses = (self._free_name(own, "new"), 1) if own else ("", uses)
        for mid in [] if own else missions:
            self.hub._no_live([x["agent_id"] for x in self.hub.members(self.hub.mission(mid)["id"])])
        if not self.server:
            raise link.LinkError(tr("請先開放組員加入"))
        if not 1 <= int(uses) <= 50:
            raise link.LinkError(tr("一份邀請可以給 1 到 50 個人用"))
        for mid in [] if own else missions:
            self.hub._open([x["agent_id"] for x in self.hub.members(mid)], talk_ok, mid)
        return self._ticket(int(uses), max(1, min(30, int(days))), own=own, readonly=readonly, approve=int(uses) > 1 or self.anywhere() if approve is None else approve, missions=missions, opener=opener and not readonly)

    def anywhere(self):
        """現在的邀請是不是在網路上任何地方都能用。"""
        a = self.addrs()
        return bool(a) and a[0][0].startswith("https://")

    def again(self, pid, days=7):
        """給已經在團隊裡的人：換裝置登入，或把自己電腦上的 agent 帶進來。用一次就失效，進來還是同一個人。"""
        p = self.person(pid)
        if not p or p["removed"]:
            raise link.LinkError(tr("找不到這個人"))
        if not self.server:
            raise link.LinkError(tr("請先開放組員加入"))
        self.db.run("DELETE FROM invites WHERE person=?", pid)         # 給了新的，之前還沒用的就停用
        return dict(self._ticket(1, days, p), name=p["name"])

    def solo(self, pid, on):
        """還沒用的那個登入連結：用掉的時候，他其他的瀏覽器要不要一起登出。"""
        self.db.run("UPDATE invites SET solo=? WHERE person=? AND left>0", int(bool(on)), pid)
        return {"ok": True}

    def opened(self, person, secret):
        """已經登入的裝置點了連結。是給自己的就算用掉，免得別人撿去用；其他的只回報是什麼，由使用者決定。"""
        h, me = hashed(link.plain(secret)), person["id"]
        with self.cond:
            row = self.db.one("SELECT * FROM invites WHERE secret=? AND left>0 AND expires>?", h, now())
            whose = row["person"] if row else self.db.val("SELECT id FROM people WHERE pass=? AND removed=0", h)
            if row and whose == me:
                self.db.update("invites", {"id": row["id"]}, left=row["left"] - 1)
                if row["solo"]:
                    self.db.run("DELETE FROM web_sessions WHERE person=? AND substr(hash,1,16)<>?", me, person.get("session") or "")
        if whose:
            other = whose != me and self.person(whose)
            return {"is": "other", "name": other["name"]} if other and not other["removed"] else {"is": "same"}
        return {"is": "invite" if row else "used"}

    def _ticket(self, uses, days, person=None, readonly=False, approve=False, missions=(), opener=False, own=""):
        secret, end = link.new_passcode(), now() + days * 86400
        self.db.insert("invites", id=new_id(), secret=hashed(link.plain(secret)), created=now(), expires=end, uses=uses, left=uses, person=person["id"] if person else "", readonly=int(bool(readonly)), approve=int(bool(approve)), missions=" ".join(missions), opener=int(bool(opener)),
                       name=own, same=HOST if own else "")
        self.hub.notify("people")
        addrs = self.addrs()
        urls = [link.show_address(a) if a[0].startswith("https://") else "https://%s:%d" % a for a in addrs][:4]
        # 通行碼放在 # 後面：瀏覽器不會把這一段送出去，所以不會留在任何連線紀錄裡，通訊軟體預覽連結時也看不到內容
        return {"code": link.encode_invite(self.my_name(), addrs, self.cert()[2], secret, person["name"] if person else own), "name": person["name"] if person else own, "expires": end, "uses": uses, "approve": bool(approve), "passcode": secret, "readonly": bool(readonly),
                "urls": urls, "link": urls[0] + "/#join=" + secret if urls else "", "anywhere": self.anywhere()}

    def join(self, d):
        """用邀請碼（或自己的通行碼）換一把這台電腦專用的通行證。這裡只存它的雜湊。"""
        token = secrets.token_urlsafe(32)
        p, code = self.enter(d.get("secret"), d.get("name"))
        self.db.update("people", {"id": p["id"]}, token=hashed(token))
        return {"id": p["id"], "token": token, "team": self.my_name(), "name": p["name"], "passcode": code}

    def enter(self, secret, name):
        """通行碼 → (人, 新發的個人通行碼)。第一次用邀請碼進來的人會拿到自己的通行碼，換裝置時用它登入。"""
        h = hashed(link.plain(secret))
        with self.cond:
            p = self.db.one("SELECT * FROM people WHERE pass=? AND removed=0", h)
            if p:
                return p, ""
            row = self.db.one("SELECT * FROM invites WHERE secret=? AND left>0 AND expires>?", h, now())
            if not row:
                raise link.LinkError(tr("這份邀請已經用過或過期了，也可能是通行碼打錯。請開團隊的人再給你一份。"))
            if row["person"]:               # 給團隊裡某個人的：進來還是他，不會多一個人
                p = self.person(row["person"])
                self.db.update("invites", {"id": row["id"]}, left=row["left"] - 1)
                if row["solo"]:
                    self.db.run("DELETE FROM web_sessions WHERE person=?", p["id"])
                return p, ""
            if row["name"]:                 # 主持人自己的裝置：名字在邀請時就取好了；這段時間剛好被別人用掉，就加個數字
                name, n, used = row["name"], 2, {self.name(x).lower() for x in [""] + [x["id"] for x in self.people()]}
                while name.lower() in used:
                    name, n = "%s %d" % (row["name"][:17], n), n + 1
            if not str(name or "").strip():
                raise NeedName()
            code, pid = link.new_passcode(), new_id()
            self.db.insert("people", id=pid, name=self._free_name(name, "new"), token="", joined=now(), seen=now(), info="{}", readonly=row["readonly"], opener=row["opener"] or 0, same=row["same"] or "", waiting=row["approve"], missions=row["missions"] or "", **{"pass": hashed(link.plain(code))})
            self.db.update("invites", {"id": row["id"]}, left=row["left"] - 1)
        if not row["approve"]:
            self._admit(pid)
        self.hub.notify("people")
        return self.person(pid), code

    def _admit(self, pid):
        """邀請時選好的任務，人真的進來了才讓他看到。"""
        for mid in (self.person(pid)["missions"] or "").split():
            if self.db.val("SELECT 1 FROM missions WHERE id=?", mid):
                try:
                    self.hub.let_in(mid, [pid])
                except self.hub.Error as e:         # 之後加了只限自己用的對話；不影響他進來
                    log.info("invite %s: %s", mid, e)
                    self.hub._system(mid, tr("%s 加入團隊了，但還看不到這個任務。%s") % (self.name(pid), e), "warn")
        self.db.update("people", {"id": pid}, missions="")

    def accept(self, pid):
        p = self.person(pid)
        if not p or p["removed"]:
            raise link.LinkError(tr("找不到這個人"))
        self.db.update("people", {"id": pid}, waiting=0)
        self._admit(pid)
        self.hub.notify("people")

    def waiting(self):
        """用邀請進來、還在等主持人同意的人。"""
        return [dict({k: p[k] for k in ("id", "name", "joined", "readonly", "opener", "missions")}, mine=p["same"] == HOST) for p in self.people() if p["waiting"]]

    def hold(self, who):
        """還沒同意的人什麼都看不到，也不能做事；只能取消申請。"""
        if who["waiting"]:
            raise Waiting(tr("已經通知「%s」了，對方同意後就會自動進去。") % self.my_name())

    def set_readonly(self, pid, on, mid=""):
        """決定一個人在某個任務裡可以下指令，還是只能看；沒說哪個任務，就是他參加的每一個和以後加入的。馬上生效；他提供的 agent 不受影響。"""
        p = self.person(pid)
        if not p or p["removed"]:
            raise link.LinkError(tr("找不到這個人"))
        if mid and not self.visible(mid, pid):
            raise link.LinkError(tr("他沒有參加這個任務"))
        on, theirs = int(bool(on)), [mid] if mid else [m["id"] for m in self.db.all("SELECT id FROM missions WHERE team=1") if self.visible(m["id"], pid)]
        if not mid:
            if on:
                self.let_call(pid, "")
            self.db.update("people", {"id": pid}, readonly=on, **({"opener": 0} if on else {}))
        for m in theirs:
            self.db.run("INSERT OR IGNORE INTO mission_people(mission_id, person) VALUES(?,?)", m, pid)
            self.db.run("UPDATE mission_people SET readonly=? WHERE mission_id=? AND person=?", on, m, pid)
            self.hub._changed(m)
        self.hub.notify("missions")
        self.hub.notify("people")

    def set_opener(self, pid, on):
        """決定一個人可不可以自己開新任務。他開的任務用的是大家提供的 agent 和額度，所以預設不行。"""
        p = self.person(pid)
        if not p or p["removed"]:
            raise link.LinkError(tr("找不到這個人"))
        self.db.update("people", {"id": pid}, opener=int(bool(on)))
        self.hub.notify("people")

    def looks(self, mid, pid):
        """他在這個任務裡是不是唯讀。自己的裝置不能再叫 agent 了，它之前開的任務也一樣。"""
        return bool(self.db.val("SELECT readonly FROM mission_people WHERE mission_id=? AND person=?", mid, pid)) or \
            bool(self.db.val("SELECT 1 FROM missions WHERE id=? AND creator=? AND most<>''", mid, pid)) and not self.trust(self.person(pid))

    def trust(self, p):
        """使用者自己的這台裝置，能不能叫他所有的 agent、最多做到哪裡；空字串是不能。"""
        return p["trust"] or "" if p and p["same"] == HOST and not p["removed"] and not p["waiting"] else ""

    def close(self, pid, mid):
        """使用者自己的裝置，而且同意過能叫他的 agent，或在這個任務裡只能看。還沒同意又能下指令的，照別人的規矩。"""
        p = self.person(pid)
        return bool(p) and p["same"] == HOST and bool(self.trust(p) or self.looks(mid, pid))

    def me(self, owner, pid, mem):
        """這台電腦上的 agent，和要決定的這台裝置，是不是都是使用者自己的。
        手機或另一台電腦要先同意過，而且這個 agent 在任務裡能做的，沒有超過同意的範圍。"""
        if owner and (self.person(owner) or {}).get("same") != HOST:
            return False
        most = pid and self.trust(self.person(pid))
        can = "auto" if not mem or mem["provider"] in ("live", "custom") and mem["permission"] != "full" else mem["permission"]
        return not pid or bool(most) and allowed(can, most) == can

    def let_call(self, pid, most):
        """使用者決定自己的手機或另一台電腦能不能叫他的 agent。關掉時，那台開的任務馬上停下來。"""
        p = self.person(pid)
        if most and (not p or p["removed"] or p["waiting"] or p["same"] != HOST):
            raise link.LinkError(tr("找不到這台裝置"))
        if most not in ("", *PERMISSIONS[:3]):
            raise link.LinkError(tr("不認得的允許範圍"))
        if not p or most == (p["trust"] or ""):
            return
        self.db.update("people", {"id": pid}, trust=most)
        rows = self.db.all("SELECT id, status FROM missions WHERE creator=? AND most<>'' AND archived=0", pid)
        if most:
            self.db.run("UPDATE missions SET most=? WHERE creator=? AND most<>''", most, pid)
        for m in rows:
            if not most and m["status"] == "active" and (any(k[0] == m["id"] for k in self.hub.running) or self.db.val("SELECT 1 FROM messages WHERE mission_id=? AND status='queued'", m["id"])):
                self.hub.pause(m["id"])
                self.hub._system(m["id"], tr("「%s」不能再叫你的 agent，所以先停下來。要接著做，在這台電腦上按「繼續」。") % p["name"], "warn")
        self._call_in()
        self.hub.notify("people")
        self.hub.notify("missions")
        self.hub.notify("agents")

    def acts(self, p):
        """有沒有任何一件事是他能下指令的：可以開新任務，或在某個任務裡不是唯讀。還沒有參加任務的人，看邀請他的時候決定的。"""
        mine = [m["id"] for m in self.db.all("SELECT id FROM missions WHERE team=1 AND archived=0") if self.visible(m["id"], p["id"])]
        return bool(p["opener"] or self.trust(p) or (any(not self.looks(m, p["id"]) for m in mine) if mine else not p["readonly"]))

    # ---- 用瀏覽器進來的人 ----
    def web_login(self, d, device=""):
        """回傳 (給瀏覽器的 cookie 值, 個人通行碼, 人)。"""
        p, code = self.enter(d.get("passcode"), d.get("name"))
        token = secrets.token_urlsafe(32)
        self.db.run("DELETE FROM web_sessions WHERE coalesce(seen,created)<?", now() - IDLE)
        self.db.insert("web_sessions", hash=hashed(token), person=p["id"], created=now(), seen=now(), device=clean(device, 60))
        return token, code, p

    def web_auth(self, token):
        """太久沒用的登入自動失效。"""
        w = self.db.one("SELECT * FROM web_sessions WHERE hash=?", hashed(token)) if token else None
        if not w or now() - (w["seen"] or w["created"]) > IDLE:
            return None
        if now() - (w["seen"] or 0) > 300:
            self.db.update("web_sessions", {"hash": w["hash"]}, seen=now())
        p = self.db.one("SELECT * FROM people WHERE id=? AND removed=0", w["person"])
        return p and dict(p, session=w["hash"][:16])

    def devices(self, pid, here=""):
        """這個人在哪些裝置上登入，最近用過的在前面。"""
        p = self.person(pid)
        if not p or p["removed"]:
            raise link.LinkError(tr("找不到這個人"))
        out = [{"id": w["hash"][:16], "device": w["device"], "created": w["created"], "seen": w["seen"] or w["created"], "now": w["hash"][:16] == here}
               for w in self.db.all("SELECT * FROM web_sessions WHERE person=?", pid) if now() - (w["seen"] or w["created"]) <= IDLE]
        if p["token"]:
            s = self.states.get(pid)
            out.append({"id": "hub", "os": json.loads(p["info"] or "{}").get("os", ""), "created": p["joined"], "seen": max(p["seen"], s.seen if s else 0)})
        return sorted(out, key=lambda x: -x["seen"])

    def sign_out(self, pid, which, here=""):
        """登出一台裝置。hub 是他電腦上的 AgentHub：會離線，他提供的 agent 停止工作；要再進來得用新的登入連結。"""
        self.devices(pid)
        if which == "hub":
            self.db.update("people", {"id": pid}, token="")
            self.bye(pid)
        elif re.fullmatch("[0-9a-f]{16}", which):
            self.db.run("DELETE FROM web_sessions WHERE person=? AND substr(hash,1,16)=?", pid, which)
        self.hub.notify("people")
        return self.devices(pid, here)

    def web_logout(self, token):
        self.db.run("DELETE FROM web_sessions WHERE hash=?", hashed(token))

    def auth(self, token):
        return self.db.one("SELECT * FROM people WHERE token=? AND removed=0", hashed(token)) if token else None

    def awake(self, page, beat=None):
        """這個畫面還開著嗎。手機把網頁睡著、斷網，連線看起來都還在，只能靠畫面自己回報。舊版的畫面不會回報，就看連線。"""
        with self.cond:
            if beat == "new":
                self.beats = {k: t for k, t in self.beats.items() if time.time() - t < ALIVE}
            if page[1] and (beat == "new" or beat and page in self.beats):
                self.beats[page] = time.time()
            return not page[1] or time.time() - self.beats.get(page, 0) < ALIVE

    def remove(self, pid):
        """移除組員：通行證立刻失效，正在做的工作停下來；過去的紀錄都留著。歸在他名下的裝置也一起。"""
        p = self.person(pid)
        if not p or p["removed"]:
            raise link.LinkError(tr("找不到這個人"))
        for d in self.db.all("SELECT id FROM people WHERE same=? AND removed=0", pid):
            self.remove(d["id"])
        self.let_call(pid, "")
        self.db.update("people", {"id": pid}, removed=1)
        self.db.run("DELETE FROM web_sessions WHERE person=?", pid)
        self.db.run("DELETE FROM invites WHERE person=?", pid)
        self.db.run("DELETE FROM mission_people WHERE person=?", pid)
        self.db.run("UPDATE agents SET archived=1 WHERE owner=?", pid)
        for (mid, aid), c in list(self.hub.running.items()):
            if c.agent["owner"] == pid:
                self.hub.stop(mid, aid)
        with self.cond:
            self.states.pop(pid, None)
            self.cond.notify_all()
        for r in self.db.all("""SELECT DISTINCT m.mission_id id FROM members m JOIN agents a ON a.id=m.agent_id
                JOIN missions s ON s.id=m.mission_id WHERE a.owner=? AND s.archived=0""", pid):
            self.hub._system(r["id"], tr("%s 離開團隊了，他的 agent 不會再接工作。") % p["name"], "warn")
        self.hub.notify("agents")
        self.hub.notify("people")

    # ---- 連線狀態 ----
    def online(self, pid):
        s = self.states.get(pid)
        return bool(s and s.offered and now() - s.seen < OFFLINE)

    def look(self, pid, n):
        """組員打開（+1）或關掉（-1）了一個畫面。"""
        with self.cond:
            left = self.looking[pid] = max(0, self.looking.get(pid, 0) + n)
        if n < 0:
            try:
                self.db.update("people", {"id": pid}, seen=now())
            except sqlite3.ProgrammingError:      # 整個程式正在關閉，資料庫已經先關了
                if not self.hub.closing:
                    raise
                return
        if left == (n > 0):
            self.hub.notify("people")

    def _touch(self, pid):
        s = self.states.get(pid)
        if s is None:
            s = self.states[pid] = State()
        s.seen = now()
        return s

    def bye(self, pid):
        with self.cond:
            s = self.states.get(pid)
            if s:
                s.seen, s.poll = 0, None
                self.cond.notify_all()
        self.check()

    def check(self):
        """有人上線或離線時更新畫面。"""
        up = {p["id"] for p in self.people() if self.online(p["id"])}
        if up != self.told:
            for pid in self.told - up:
                self.db.update("people", {"id": pid}, seen=now())
            self.told = up
            self.hub.notify("people")
            self.hub.wake.set()

    def outdated(self, pid, need=(1, 3)):
        """組員的 AgentHub 太舊，還沒有這項功能（預設是壓縮對話）；可以就回傳空字串。"""
        r = self.db.one("SELECT info FROM people WHERE id=?", pid) if pid else None
        ver = [int(x) for x in re.findall(r"\d+", (json.loads(r["info"] or "{}").get("version") if r else "") or "0")][:2]
        return tr("%s 的 AgentHub 版本太舊，請他更新之後再試。") % self.name(pid) if r and ver < list(need) else ""

    def unavailable(self, mem):
        """組員的 agent 現在不能開工的原因；可以就回傳空字串。"""
        if not mem["owner"]:
            return self.hub.adapters[mem["provider"]].away(mem["agent_id"]) or talks.busy(self.hub, self.hub.agent(mem["agent_id"]))
        who, r = self.name(mem["owner"]), mem["remote"]
        if mem["archived"]:
            return tr("%s 已經離開團隊。") % who
        if not self.online(mem["owner"]):
            return tr("%s 的電腦離線了。") % who
        if not r.get("on"):
            return tr("%s 目前沒有提供這個 agent。") % who
        return r.get("why") or ""

    def wait(self, mission, mem, why):
        """等組員回來；等得有點久了才告訴大家一次。"""
        w = self.away.setdefault((mission["id"], mem["agent_id"]), [now(), False])
        if not w[1] and (now() - w[0] > TELL_AFTER or mem["archived"]):
            w[1] = True
            self.hub._system(mission["id"], tr("「%s」還不能開工：%s%s") % (
                mem["name"], why, tr("請換人接手。") if mem["archived"] else tr("他回來後會自動接著做，也可以改派別人。")), "warn")
            if mem["agent_id"] != mission["leader_id"]:
                self.hub._tell_leader(mission, mem, why)

    def back(self, mission, mem):
        w = self.away.pop((mission["id"], mem["agent_id"]), None)
        if w and w[1]:
            self.hub._system(mission["id"], tr("「%s」可以工作了，接著做。") % mem["name"])

    # ---- 組員提供的 agent ----
    def offer(self, person, d):
        """更新一位組員提供的 agent。每一項都來自別台電腦，所以逐一檢查並限制長度。"""
        pid, skipped, changed = person["id"], [], False
        with self.cond:
            s = self._touch(pid)
        stop = d.get("limit_stop")
        base = {"limit_stop": min(100.0, max(1.0, float(stop))) if stop else None, "parallel": max(1, min(32, int(d.get("parallel") or 4))),
                "os": d.get("os") if d.get("os") in ("windows", "mac", "linux") else "other"}
        ours = d.get("ours") if person["same"] == HOST and isinstance(d.get("ours"), dict) else {}
        info = json.dumps(dict(base, version=clean(d.get("version"), 20), **({"talks": ours["talks"] if ours.get("talks") in PERMISSIONS[:3] else "", "whole": bool(ours.get("whole")), "cmd": clean(ours.get("cmd"), 400),
                              "accounts": [[clean(x.get(k), 40) for k in ("provider", "same")] for x in (ours.get("accounts") or [])[:20]]} if ours else {})))
        if info != person["info"]:
            self.db.update("people", {"id": pid}, info=info)
            changed = True
        have = {json.loads(a["remote"])["rid"]: a for a in self.db.all("SELECT * FROM agents WHERE owner=?", pid)}
        got, before = set(), []
        for x in (d.get("agents") or [])[:60 if ours else 30]:
            rid, provider = clean(x.get("id"), 40), str(x.get("provider"))
            if provider not in self.hub.adapters or not rid:
                skipped.append(clean(x.get("name"), 30))
                continue
            got.add(rid)
            cur = have.get(rid)
            models = [{"id": clean(m.get("id"), 80), "name": clean(m.get("name"), 80)} for m in (x.get("models") or [])[:60]]
            remote = dict(base, rid=rid, on=True, name=clean(x.get("name"), 30), own=bool(x.get("own") or x.get("talk") or provider == "live"), **({"most": x["most"]} if x.get("most") in PERMISSIONS[:3] else {}), why=clean(x.get("why"), 200), models=models,
                          efforts=[clean(e, 12) for e in (x.get("efforts") or [])[:12]], account_name=clean(x.get("account_name"), 20),
                          used=max(0.0, float(x.get("used") or 0)), used_tokens=max(0, int(x.get("used_tokens") or 0)),
                          meter=x.get("meter") if x.get("meter") in ("percent", "money", "tokens") else "", told=x.get("meter") in ("percent", "money", "tokens"), same=clean(x.get("same"), 16),
                          **dict({"lines": {}}, **quota.rule({"cap": x.get("cap"), "tokens": x.get("tokens"), "lines": {clean(k, 20): v for k, v in (x.get("lines") or {}).items()}})))
            kw = dict(name=self._agent_name(person["name"], clean(x.get("name"), 30), cur and cur["id"]), model=clean(x.get("model"), 80),
                      effort=clean(x.get("effort"), 12), role=clean(x.get("role"), 2000 if ours else 500),
                      permission=x.get("permission") if x.get("permission") in ("read", "edit", "auto", "full") else "edit",
                      config=json.dumps(dict({k: clean(x[k], 400) for k in ("folder", "kind") if provider == "live" and x.get(k)}, account="r:%s:%s" % (pid, clean(x.get("account"), 40)),
                                             **({"talk": {k: clean(x["talk"].get(k), n) for k, n in (("sid", 64), ("title", 120), ("folder", 400))}} if isinstance(x.get("talk"), dict) else {})), ensure_ascii=False), remote=json.dumps(remote, ensure_ascii=False))
            if not cur:
                used = [r["color"] for r in self.db.all("SELECT color FROM agents WHERE archived=0")]
                self.db.insert("agents", id=new_id(), provider=provider, owner=pid, created=now(), ord=1000 + len(used),
                               color=min(range(8), key=lambda c: (used.count(c), c)), **kw)
                changed = True
            elif any(cur[k] != v for k, v in kw.items()):
                before += [self.hub.agent(cur["id"])] if ours else []
                self.db.update("agents", {"id": cur["id"]}, **kw)
                changed = True
        for rid, a in have.items():
            r = json.loads(a["remote"])
            if rid not in got and r["on"]:
                self.db.update("agents", {"id": a["id"]}, remote=json.dumps(dict(r, on=False), ensure_ascii=False))
                changed = True
        for w in (d.get("limits") or [])[:60]:
            self._limits(pid, w)
        s.offered, s.again, s.url = True, False, self.public.url
        self.check()
        if changed:
            if ours:
                crew.heard(self.hub, before)
            self.hub.notify("agents")
            for mid in {r["mission_id"] for r in self.db.all("SELECT mission_id FROM members m JOIN agents a ON a.id=m.agent_id WHERE a.owner=?", pid)}:
                self.hub._changed(mid)
        self.hub.wake.set()
        return {"team": self.my_name(), "addrs": self.addrs(), "skipped": skipped, "readonly": not self.acts(person), "own": person["same"] == HOST, "trust": self.trust(person),
                "ids": {json.loads(a["remote"])["rid"]: a["id"] for a in self.db.all("SELECT id, remote FROM agents WHERE owner=? AND archived=0", pid)}}

    def _agent_name(self, person, name, aid):
        name = name or "agent"
        base = name if person in name else (tr("%s的 %s") if name[0].isascii() else tr("%s的%s")) % (person, name)
        out, i = base, 2
        while self.db.one("SELECT 1 FROM agents WHERE lower(name)=lower(?) AND archived=0 AND id<>?", out, aid or ""):
            out, i = "%s %d" % (base, i), i + 1
        return out

    def _limits(self, pid, w, account=None):
        """組員回報的訂閱額度，記在他自己的帳號名下。"""
        acc = "r:%s:%s" % (pid, clean(w.get("account"), 40)) if account is None else account
        self.hub.usage.set_limits(clean(w.get("source"), 30), [{"name": clean(w.get("win"), 12), "used": min(1000.0, max(0.0, float(w["used"]))),
                                                              "resets": float(w["resets"]) if w.get("resets") else None}],
                                  min(now(), float(w.get("ts") or now())), account=acc)

    # ---- 把一回合交給組員 ----
    def run(self, c, prompt, mates, leader, give=None):
        """阻塞到做完為止；回傳 (結果, 改過的檔案)。"""
        m, most = c.member, c.mission["most"]
        if most and self.outdated(m["owner"], (1, 34)) and m["permission"] != self.hub.agent(m["agent_id"])["permission"]:       # 舊版不知道這個任務有上限
            return Result(False, error=tr("%s 的 AgentHub 版本太舊，請他更新之後再試。") % self.name(m["owner"]), kind="error"), []
        job = Job(c, {
            "turn": c.turn_id, "agent": m["remote"]["rid"], "mission": {"id": c.mission["id"], "title": c.mission["title"]},
            "leader": c.is_leader, "teammates": [x["name"] for x in mates if x["agent_id"] != m["agent_id"]],
            "leader_name": "" if c.is_leader else leader, "prompt": prompt, "model": m["use_model"], "effort": m["use_effort"],
            "session": m["session_id"] or "", "most": most, "others": bool(self.hub.others(self.hub.participants(c.mission["id"]))), "job": c.job, "give": give and {"age": now() - give["since"], "sent": give["sent"][-500:]}})
        with self.cond:
            self.jobs[job.turn] = job
            self.cond.notify_all()
        cut, warned, stop = 0, False, 0
        try:
            while not job.done.wait(0.3):
                if self.hub.closing:
                    return Result(False, error=tr("指揮台已關閉"), kind="cancelled"), []
                if c.cancel.is_set():
                    if not stop:
                        stop = now()
                        with self.cond:
                            self.cond.notify_all()
                    if now() - stop > 25 or not self.online(job.pid):
                        return Result(False, error=tr("已停止"), kind="cancelled"), []
                    continue
                if self.online(job.pid):
                    cut, warned = 0, False
                    continue
                cut = cut or now()
                if now() - cut > 20 and not warned:
                    warned = True
                    self.hub._system(c.mission["id"], tr("和 %s 的電腦斷線了。他那邊會繼續做，連上後自動接回。") % self.name(job.pid), "warn")
                if now() - cut > GIVE_UP:
                    return Result(False, error=tr("%s 的電腦離線太久。") % self.name(job.pid), kind="lost"), []
            return job.result, job.touched
        finally:
            with self.cond:
                self.jobs.pop(job.turn, None)
                self.cond.notify_all()

    def poll(self, person, d):
        """組員的電腦來問有沒有事要做；沒有的話最多等 POLL 秒。"""
        pid, boot = person["id"], str(d.get("boot"))
        running, ending = {int(t) for t in d.get("running") or []}, {int(t) for t in d.get("ending") or []}
        with self.cond:
            s = self._touch(pid)
            s.boot, s.poll = boot, d
            self.cond.notify_all()
            for j in list(self.jobs.values()):
                if j.pid != pid or j.done.is_set():
                    continue
                if j.turn in running:
                    j.boot = boot
                elif j.boot:             # 他接手過，現在卻不知道這件事：程式重開過
                    j.result = Result(False, error=tr("%s 的 AgentHub 重新啟動過，這一回合沒有做完。") % person["name"], kind="lost")
                    j.done.set()
            end = time.time() + POLL
            while True:
                if s.poll is not d:
                    return {"jobs": [], "stop": [], "fetch": [], "offer": False}
                mine = {j.turn: j for j in self.jobs.values() if j.pid == pid and not j.done.is_set()}
                jobs = [j.payload for t, j in mine.items() if t not in running and not j.c.cancel.is_set()]
                stop = [t for t in running - ending if t not in mine or mine[t].c.cancel.is_set()]
                fetch = [dict(f["ask"], id=i) for i, f in s.fetch.items() if not f["sent"]]
                if jobs or stop or fetch or s.again or not s.offered or s.url != self.public.url or self.hub.closing or self.states.get(pid) is not s or time.time() >= end:
                    break
                s.seen = now()
                self.cond.wait(min(5, max(0.05, end - time.time())))
            for f in fetch:
                s.fetch[f["id"]]["sent"] = True
            s.seen = now()
        self.check()
        return {"jobs": jobs, "stop": stop, "fetch": fetch, "offer": s.again or not s.offered or s.url != self.public.url}

    def job(self, person, turn):
        j = self.jobs.get(int(turn))
        if not j or j.pid != person["id"] or j.done.is_set():
            raise Gone()
        s = self.states.get(person["id"])
        if s:
            s.seen = now()
        return j

    def events(self, person, turn, d):
        """一批進度。seq 讓重送的批次不會重複計算。"""
        try:
            j = self.job(person, turn)
        except Gone:             # 這裡當掉重開過：這一回合不算了，但他真的用掉的量還是要記
            self.hub.late_usage(int(turn), person["id"], [kw for kind, kw in (d.get("events") or [])[:500] if kind == "usage" and kw.get("key")], self._used)
            raise
        c = j.c
        with j.lock:
            if int(d["seq"]) <= j.seq:
                return {"ok": True}
            j.seq = int(d["seq"])
            for kind, kw in (d.get("events") or [])[:500]:
                if kind not in EVENTS:
                    continue
                if kind == "usage":
                    kw = self._used(c.agent, kw)
                elif kind == "limits":
                    self._limits(person["id"], kw, c.account)
                    self.hub.notify("usage")
                    continue
                elif kind == "session":
                    kw = {"id": clean(kw.get("id"), 120)}
                elif kind == "live":
                    kw = {"text": str(kw.get("text") or "")[-4000:], "reset": bool(kw.get("reset"))}
                elif kind in ("context", "compacted"):
                    kw = {k: max(0, int(kw.get(k) or 0)) or None for k in ("n", "max", "before", "after")}
                elif kind == "activity":
                    kw = {"kind": clean(kw.get("kind"), 10), "title": clean(kw.get("title"), 300), "detail": str(kw.get("detail") or "")[:4000]}
                else:
                    kw = {}
                self.hub._emit(c, kind, kw)
        return {"ok": True}

    @staticmethod
    def _used(agent, kw):
        """組員回報的一筆用量。單價一律用這裡的牌價算，所有人才能放在一起比；代號加上人，才不會蓋到別人的紀錄。"""
        ev = {k: max(0, int(kw.get(k) or 0)) for k in ("i", "cr", "w5", "w1", "o", "r")}
        ev.update(model=clean(kw.get("model"), 80), key="p:%s:%s" % (agent["owner"], clean(kw.get("key"), 120)) if kw.get("key") else None)
        if agent["provider"] in ("demo", "live"):
            ev["cost"] = max(0.0, float(kw.get("cost") or 0))
        elif agent["provider"] in ("api-ollama", "api-lmstudio"):
            ev["free"] = True
        return ev

    def tool(self, person, turn, d):
        """組員的 agent 使用指揮台工具。同一個編號只執行一次，斷線重試也不會重複指派或傳訊。"""
        j, key = self.job(person, turn), str(d["call"])
        with j.lock:
            if key not in j.calls:
                text, bad = self.hub.call_tool(j.c, str(d.get("name")), d.get("args") if isinstance(d.get("args"), dict) else {})
                j.calls[key] = {"text": text, "bad": bad}
            return j.calls[key]

    def finish(self, person, turn, d):
        j = self.job(person, turn)
        kind = d.get("kind") if d.get("kind") in ("auth", "limit", "cancelled", "timeout", "share", "busy", "long", "lost") else "error"
        ok = bool(d.get("ok"))
        j.touched = [str(p)[:400] for p in (d.get("changed") or [])[:50]]
        j.result = Result(ok, text=str(d.get("text") or "")[:400000], error="" if ok else str(d.get("error") or tr("沒有說明原因"))[:4000], kind="" if ok else kind)
        if ok and d.get("give") or d.get("left"):
            up = [x for x in (d.get("give") or [])[:50] if isinstance(x, dict) and re.fullmatch(r"[0-9a-f]{32}", str(x.get("upload"))) and not filelib.is_secret(str(x.get("name")))]
            j.c.give = [(self.hub.data / "uploads" / x["upload"], str(x["name"])) for x in up if (self.hub.data / "uploads" / x["upload"]).is_file()], [str(x)[:400] for x in (d.get("left") or [])[:50]]
        if d.get("notes"):
            self.hub.post(j.c.mission["id"], "system", j.c.agent["id"], str(d["notes"])[:8000], kind="notice")
        j.done.set()
        return {"ok": True}

    # ---- 檔案 ----
    def inbox(self, person, turn, name=None):
        """組員的 agent 收到的檔案。先放在這裡的收件匣，他的電腦在開工前拿走還沒有的。"""
        box = Path(self.job(person, turn).c.member["dir"]) / "inbox"
        if name is None:
            return [{"name": p.name, "size": p.stat().st_size} for p in sorted(box.iterdir()) if p.is_file()] if box.is_dir() else []
        p = box / Path(name).name
        if Path(name).name != name or not p.is_file():
            raise LookupError
        return p

    def fetch(self, turn, rel):
        """向組員的電腦拿某一回合改過的檔案；拿過就留一份。"""
        t = self.db.one("SELECT t.*, a.owner, m.dir FROM turns t JOIN agents a ON a.id=t.agent_id JOIN missions m ON m.id=t.mission_id WHERE t.id=?", turn)
        keep = Path(t["dir"]) / ".files" / ("turn-%d" % turn) / hashlib.sha256(rel.encode()).hexdigest()[:20]
        if keep.is_file():
            return keep
        self._ask(t["owner"], {"turn": turn, "path": rel}, keep, 60)
        return keep

    def _ask(self, pid, ask, keep=None, wait=30):
        """請組員的 AgentHub 做一件小事，等它回答。keep：對方會傳一個檔案過來，存到這裡。"""
        s = self.states.get(pid)
        if not s or not self.online(pid):
            raise link.LinkError(tr("這個檔案在 %s 的電腦上，他現在離線。") % self.name(pid))
        fid, f = secrets.token_hex(12), {"ask": ask, "sent": False, "done": threading.Event(), "error": "", "keep": keep, "data": None}
        with self.cond:
            s.fetch[fid] = f
            self.cond.notify_all()
        end = time.time() + wait
        while not f["done"].wait(0.5) and time.time() < end and self.online(pid):
            pass
        ok = f["done"].is_set()
        s.fetch.pop(fid, None)
        if not ok or f["error"]:
            raise link.LinkError(f["error"] or tr("%s 的電腦沒有回應，請再試一次。") % self.name(pid))
        return f["data"]

    def ask(self, mem, what, keep=None, need=(1, 15), wait=30):
        """看組員電腦上，他的 agent 在這個任務裡的資料夾。"""
        why = self.outdated(mem["owner"], need)
        if why:
            raise link.LinkError(why)
        return self._ask(mem["owner"], dict(what, mission=mem["mission_id"], agent=mem["remote"]["rid"]), keep, wait)

    def may_browse(self, person, mid):
        """能下指令的人才能翻整個資料夾：他本來就能請 agent 把裡面的檔案讀出來。"""
        self._mission(mid, person["id"])
        if self.looks(mid, person["id"]):
            raise Denied(self.readonly_note())

    def fetched(self, person, fid, path=None, error="", data=None):
        s = self.states.get(person["id"])
        f = s and s.fetch.get(fid)
        if not f:
            raise Gone()
        if path and f["keep"]:
            f["keep"].parent.mkdir(parents=True, exist_ok=True)
            Path(path).replace(f["keep"])
        elif isinstance(data, dict):
            f["data"] = data
        else:
            f["error"] = clean(error, 200) or tr("拿不到這個檔案。")
        f["done"].set()
        return {"ok": True}

    # ---- 使用者自己其他電腦上的對話 ----
    def computers(self):
        """歸在主持人名下、裝了 AgentHub 的其他電腦。why：現在為什麼不能叫那裡的對話；空的就是可以。"""
        out = []
        for p in self.people():
            i = json.loads(p["info"] or "{}")
            if p["same"] == HOST and not p["waiting"] and i:
                out.append({"id": p["id"], "name": p["name"], "os": i.get("os", ""), "cmd": i.get("cmd", ""), "talks": i.get("talks", ""),
                            "accounts": i.get("accounts") or [],
                            "why": "off" if not self.online(p["id"]) else "old" if self.outdated(p["id"], (1, 33)) else "" if i.get("talks") and i.get("whole") else "ask"})
        return out

    def _computer(self, pid):
        x = next((x for x in self.computers() if x["id"] == pid), None)
        if not x:
            raise link.LinkError(tr("找不到這台電腦"))
        if x["why"]:
            raise link.LinkError({"off": tr("%s 的電腦離線了。"), "old": tr("%s 的 AgentHub 版本太舊，請他更新之後再試。"), "ask": tr("還沒有同意從這裡叫「%s」上的 agent。")}[x["why"]] % x["name"])
        return x

    def talks(self, pid, source=""):
        """那台電腦上可以接著做的對話。內容來自別台電腦，逐項檢查。"""
        most = self._computer(pid)["talks"]
        have = {(a["config"].get("talk") or {}).get("sid"): a["name"] for a in self.hub.agents() if a["owner"] == pid and a["remote"].get("on")}
        out = []
        for r in (self._ask(pid, {"do": "talks", "source": source}).get("rows") or [])[:400]:
            if r.get("source") in talks.KINDS and talks.SID.fullmatch(str(r.get("sid"))):
                out.append({"at": pid, "most": most, "source": r["source"], "sid": r["sid"], "account": "", "last": float(r.get("last") or 0), "size": int(r.get("size") or 0), "open": bool(r.get("open")),
                            "agent": have.get(r["sid"], ""), **{k: clean(r.get(k), 400) for k in ("title", "folder", "model")}})
        return out

    def offered(self, person):
        """這位組員開任務時可以用哪些 agent。使用者自己其他電腦上的 agent，只有他自己用。
        他自己的裝置，同意過就和在這台電腦上一樣；管不到權限的那幾種，要他同意到能執行指令才行。"""
        most = self.trust(person)
        if most:
            return {a["id"] for a in self.hub.agents() if not a["config"].get("only") and (most == "auto" or a["provider"] not in ("live", "custom"))
                    and (not a["owner"] or a["remote"].get("on"))}
        return {a["id"] for a in self.hub.agents() if (not a["remote"].get("own") or a["owner"] == person["id"] if a["owner"] else (a.get("share") or {}).get("on"))}

    def borrowed(self, a):
        """這個 agent 是不是在使用者自己的另一台電腦上，從這裡也能改；是就回傳那台的代號。"""
        return a["owner"] if a and a["owner"] and (self.person(a["owner"]) or {}).get("same") == HOST else ""

    def borrow(self, pid, d, cur=None):
        """叫另一台電腦上的一段對話來工作，或改那台上 agent 的設定。agent 在那台電腦上，也只在那裡執行。"""
        most = self._computer(pid)["talks"]
        want = {k: str(d[k] or "")[:2000] for k in ("name", "model", "effort", "role") if k in d}
        want["permission"] = allowed(d.get("permission") if d.get("permission") in PERMISSIONS else cur["permission"] if cur else "edit", most)
        if cur:
            want["agent"] = cur["remote"]["rid"]
            if want.get("name") == cur["name"]:         # 這裡看到的名字多了那台電腦的名字，沒有改就不要傳回去
                want.pop("name")
        else:
            want.update(provider=str(d.get("provider")), sid=str(d["config"]["talk"].get("sid")))
        return self.hub.agent(self.settle(pid, dict(want, do="agent" if cur and not cur["config"].get("talk") and cur["provider"] != "live" else "talk")))

    def settle(self, pid, want):
        """請使用者的另一台電腦準備或修改一個 agent，回傳他在這裡的代號。"""
        self._computer(pid)
        rid = self._ask(pid, want).get("rid")
        a = next((a for a in self.db.all("SELECT * FROM agents WHERE owner=?", pid) if json.loads(a["remote"])["rid"] == rid), None)
        if not a:
            raise link.LinkError(tr("%s 的電腦沒有回應，請再試一次。") % self.name(pid))
        self.db.update("agents", {"id": a["id"]}, archived=0)
        self.hub.notify("agents")
        return a["id"]

    def give_back(self, a):
        """不再用那台電腦上的這個 agent：請它移除。連不上就算了，這裡已經不會再用它。"""
        try:
            self._computer(a["owner"])
            self._ask(a["owner"], {"do": "drop", "agent": a["remote"]["rid"]})
        except link.LinkError as e:
            log.info("give back: %s", e)

    # ---- 用量 ----
    def used_today(self, aid):
        """這個 agent 今天在團隊任務裡用掉的約當費用。"""
        return self.db.val("""SELECT coalesce(sum(u.cost),0) FROM usage u JOIN missions m ON m.id=u.mission_id
            WHERE u.agent_id=? AND u.ts>=? AND m.team=1""", aid, day_start())

    def tokens_today(self, aid):
        """這個 agent 今天在團隊任務裡用掉的 token 數。"""
        return self.db.val("""SELECT coalesce(sum(u.inp+u.cr+u.w5+u.w1+u.out),0) FROM usage u JOIN missions m ON m.id=u.mission_id
            WHERE u.agent_id=? AND u.ts>=? AND m.team=1""", aid, day_start())

    def day_tokens(self, a):
        """(主人設定的每日 token 上限或 None, 今天用掉的)。只有讀不到訂閱額度的才用這個。"""
        aid, r = a.get("agent_id") or a["id"], a["remote"] if a["owner"] else a.get("share")
        most = (r or {}).get("tokens")
        return most, max(self.tokens_today(aid), (r or {}).get("used_tokens") or 0) if most is not None else 0

    def codes(self):
        """(來源, 帳號) → 帳號代碼。代碼相同就是同一個帳號，兩台電腦登入同一個帳號時不會看成兩份額度。"""
        out = {}
        for a in self.db.all("SELECT provider, config, remote FROM agents WHERE owner<>''"):
            r = json.loads(a["remote"] or "{}")
            if r.get("same"):
                out[(self.hub.adapters[a["provider"]].usage_source or "", json.loads(a["config"])["account"])] = r["same"]
        if out:
            salt = self.cert()[2]
            for q in self.hub.quotas():
                c = quota.code(salt, q["source"], q["who"])
                if c:
                    out[(q["source"], q["account"])] = c
        return out

    def day_cap(self, a):
        """(主人設定的每日上限或 None, 今天用掉的)。a 可以是 agent，也可以是任務裡的一筆。"""
        aid = a.get("agent_id") or a["id"]
        if a["owner"]:
            r = a["remote"]
            return r.get("cap"), max(self.used_today(aid), r.get("used") or 0) if r.get("cap") is not None else self.used_today(aid)
        return (a.get("share") or {}).get("cap"), self.used_today(aid)

    def report(self, days, pid=""):
        """團隊用量：只算大家一起做的任務；組員只看得到自己參加的那些。"""
        today = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
        since = (today - timedelta(days=days - 1)).timestamp() if days else 0
        sql = """SELECT %s id, %s count(*) calls, sum(u.inp) inp, sum(u.cr) cr, sum(u.w5+u.w1) cw, sum(u.out) out, sum(u.rsn) rsn,
            coalesce(sum(u.cost),0) cost, sum(u.cost IS NULL) unpriced, max(u.ts) last
            FROM usage u JOIN missions m ON m.id=u.mission_id AND m.team=1 JOIN agents a ON a.id=u.agent_id
            WHERE u.ts>=? AND (?='' OR m.creator=? OR m.id IN (SELECT mission_id FROM mission_people WHERE person=?)) GROUP BY 1 ORDER BY cost DESC, out DESC LIMIT 200"""
        whose, by = {p["id"]: self.root(p) for p in self.people()}, {}
        for r in self.db.all(sql % ("a.owner", ""), since, pid, pid, pid):       # 同一個人的幾台電腦合在一起算
            r["id"] = whose.get(r["id"], r["id"])
            t = by.get(r["id"])
            if t:
                t.update({k: t[k] + r[k] for k in ("calls", "inp", "cr", "cw", "out", "rsn", "cost", "unpriced")}, last=max(t["last"], r["last"]))
            else:
                by[r["id"]] = dict(r, name=self.name(r["id"]))
        rows = sorted(by.values(), key=lambda r: (-r["cost"], -r["out"]))
        agents = self.db.all(sql % ("a.id", "max(a.name) name, max(a.color) color, max(a.provider) provider, max(a.owner) owner,"), since, pid, pid, pid)
        for a in agents:
            a["owner"] = whose.get(a["owner"], a["owner"])
        return {"days": days, "people": rows, "agents": agents,
                "missions": self.db.all(sql % ("m.id", "max(m.title) title,"), since, pid, pid, pid)}

    # ---- 給介面的資料 ----
    def listing(self):
        """所有人（主持人的代號是空字串），任何 agent 都看得到。"""
        out = [{"id": "", "name": self.my_name(), "host": True, "online": True, "seen": now()}]
        for p in self.people():
            if p["waiting"]:
                continue
            i = json.loads(p["info"] or "{}")
            s = self.states.get(p["id"])
            top = self.root(p)
            out.append({**({"of": top} if top != p["id"] else {}), "id": p["id"], "name": p["name"], "host": False, "online": self.online(p["id"]), "looking": bool(self.looking.get(p["id"])), "joined": p["joined"],
                        "seen": max(p["seen"], s.seen if s else 0), "os": i.get("os", ""), "version": i.get("version", ""), "agents": bool(i), "readonly": not self.acts(p), "opener": bool(p["opener"])})
        return out

    def limits(self):
        """團隊裡用得到的訂閱額度：組員回報的，加上主持人提供的那幾個帳號。"""
        mine = {(self.hub.adapters[a["provider"]].usage_source or "", a["config"].get("account", "")) for a in self.hub.agents()
                if not a["owner"] and (a.get("share") or {}).get("on")}
        gone = {"r:" + p["id"] for p in self.db.all("SELECT id FROM people WHERE removed=1")}
        return [r for r in self.hub.limits() if (r["account"].startswith("r:") and r["account"][:14] not in gone) or (r["source"], r["account"]) in mine]

    def view(self):
        """主持人的管理畫面。"""
        c = self.conf()
        url = self.public.url
        people = [dict(p, **({} if p["host"] else {"devices": self.devices(p["id"]), "trust": self.trust(self.person(p["id"])), "far": bool(url and self.far.get(p["id"])), "told": not url or bool(p["id"] in self.states and self.states[p["id"]].url == url)})) for p in self.listing()]
        return {"on": bool(self.server), "wanted": c["on"], "error": self.error, "name": self.my_name(), "port": c["port"], "extra": c["extra"], "public": dict(self.public.view(), wanted=c["public"]), "waiting": self.waiting(),
                "addrs": [link.show_address(a) for a in self.addrs()] if self.server else [], "people": people, "limits": self.limits(),
                "invites": self.db.all("SELECT id, created, expires, uses, left, readonly, opener, approve, missions FROM invites WHERE person='' AND left>0 AND expires>? ORDER BY created", now())}

    # ---- 組員能看、能做的事 ----
    def visible(self, mid, pid):
        """這位組員看不看得到這個任務：自己開的，或被加進來的。"""
        return bool(self.db.val("""SELECT 1 FROM missions m WHERE id=? AND team=1 AND (creator=? OR
            EXISTS(SELECT 1 FROM mission_people WHERE mission_id=m.id AND person=?))""", mid, pid, pid))

    def _mission(self, mid, pid):
        if not self.visible(mid, pid):
            raise link.LinkError(tr("找不到這個任務"))
        return self.hub.mission(mid)

    def _manage(self, person, mid):
        """改預算、換 leader、封存等，只有開這個任務的人和主持人可以。"""
        m = self._mission(mid, person["id"])
        if m["creator"] != person["id"]:
            raise Denied(tr("只有開這個任務的 %s 或開團隊的 %s 可以改這個設定") % (self.name(m["creator"]), self.my_name()))
        return m

    def check_member(self, pid, mid, aid, d):
        """agent 設定的權限；主持人（pid 為空字串）與組員用同一套規則。"""
        mem, m = self.hub.member(mid, aid), self.hub.mission(mid)
        if not mem:
            raise link.LinkError(tr("找不到這個 agent"))
        own, boss = mem["owner"] == pid, pid in ("", m["creator"])
        if d.get("action") == "resume" and mem["reason"] == "limit" and mem["state"] == "blocked" and not own:
            raise Denied(tr("這是 %s 的訂閱額度，只有他本人可以決定要不要繼續用") % self.name(mem["owner"]))
        if any(k in d for k in ("cap_usd", "model", "effort", "reset_session", "compact")) and not (own or boss):
            raise Denied(tr("只有 %s、開任務的人或開團隊的人可以改") % self.name(mem["owner"]))
        if d.get("compact") and not own and self.hub.agent(aid)["config"].get("talk"):
            raise Denied(tr("這是 %s 原本的對話，只有他本人可以壓縮") % self.name(mem["owner"]))

    def readonly_note(self):
        return tr("你在這個任務裡是唯讀，可以看進度，不能下指令。需要的話，請 %s 幫你打開。") % self.my_name()

    def _where(self, key, parts):
        """這個要求是關於哪個任務；看不出來就是空字串。"""
        if len(parts) < 2 or parts[0] in ("missions", "members"):
            return parts[1] if len(parts) > 1 else ""
        if parts[0] in ("messages", "approvals"):
            return self.db.val("SELECT mission_id FROM %s WHERE id=?" % parts[0], int(parts[1])) or ""
        return self.hub.docs.get(parts[1]).mission if parts[0] == "docs" else ""

    def _may(self, person, key, parts):
        """改東西之前先看身分：開新任務要另外允許；其他的看他在那個任務裡能不能下指令。"""
        if key == ("POST", "missions", 1):
            if not person["opener"] and not self.trust(person):
                raise Denied(tr("你可以在參加的任務裡下指令，但還不能開新任務。需要的話，請 %s 在「組員」頁幫你打開。") % self.my_name())
            return
        mid = self._where(key, parts)
        if self.looks(mid, person["id"]) if mid else not self.acts(person):
            raise Denied(self.readonly_note())

    def _own_only(self, pid, key, parts):
        """唯讀的人仍然能做的事：管自己提供的 agent，和換自己的登入裝置。列在這裡以外的，一律不行。"""
        if key[1:] == ("people", 2) and key[0] in ("POST", "PATCH"):
            return parts[1] == "again"
        if key == ("DELETE", "people", 3):
            return parts[1] == "devices"
        if key == ("PATCH", "members", 3):
            return self.db.val("SELECT owner FROM agents WHERE id=?", parts[2]) == pid
        if key == ("POST", "approvals", 2):         # 會動到他電腦的事，只有他能同意；agent 的一般提問等於下指令，不算
            return self.db.val("SELECT a.owner FROM approvals p JOIN agents a ON a.id=p.agent_id WHERE p.id=? AND p.kind='approval'", int(parts[1])) == pid
        return False

    def guest(self, app, person, method, parts, q, body):
        """組員透過自己的 AgentHub 看到的畫面。只開放列在這裡的功能，其他一律拒絕。"""
        h, pid = self.hub, person["id"]
        key, sub = (method, parts[0] if parts else "", len(parts)), parts[2] if len(parts) > 2 else ""
        most = self.trust(person)
        if method != "GET" and not self._own_only(pid, key, parts):
            self._may(person, key, parts)
        if key == ("GET", "bootstrap", 1):
            return self._bootstrap(app, person)
        if key == ("GET", "missions", 1):
            return [dict(m, dir="", project_dir="", readonly=self.looks(m["id"], pid)) for m in h.missions(q.get("archived") == "1") if self.visible(m["id"], pid)]
        if key == ("GET", "missions", 2):
            self._mission(parts[1], pid)
            v = self._strip(h.mission_view(parts[1], max(1, min(5000, int(q.get("limit", 200)))), str(q.get("agent") or "")))
            v["mission"]["readonly"] = self.looks(parts[1], pid)
            return v
        if key == ("GET", "missions", 3) and sub == "carry":
            self._mission(parts[1], pid)
            return carry.look(h, parts[1], True)
        if key == ("GET", "missions", 3) and sub == "tree":
            self.may_browse(person, parts[1])
            return app.tree(parts[1], q, True)
        if key == ("POST", "missions", 3) and sub == "doc" or key[1:] == ("docs", 2) and method in ("GET", "POST"):
            return app.doc(method, parts, q, body, person)
        if key == ("POST", "missions", 1):
            if not set(body.get("members") or []) <= self.offered(person):
                raise Denied(tr("有 agent 目前沒有提供給團隊使用"))
            keep = ("title", "members", "leader_id", "leader_model", "models", "budget_usd", "stop_pct", "rules", "max_auto_turns", "peer_chat", "batch_reports", "caps", "people", "readers", *(("at", "talk_ok") if most else ()))
            ups, prev, note = app.take_uploads(body.get("uploads")), body.get("carry"), None
            if isinstance(prev, dict):
                self._mission(str(prev.get("mission")), pid)
                more, note = carry.bring(h, str(prev["mission"]), prev, True)
                ups += more
            m = h.create_mission({k: body[k] for k in keep if k in body}, person=pid, most=most)
            if str(body.get("text", "")).strip() or ups:
                h.user_send(m["id"], str(body.get("text", "")), None, ups, person=pid, note=note)
            return {"id": m["id"]}
        if key == ("PATCH", "missions", 2):
            self._manage(person, parts[1])
            if not set(body.get("add_members") or []) <= self.offered(person):
                raise Denied(tr("有 agent 目前沒有提供給團隊使用"))
            body.pop("team", None)
            if not most:
                body.pop("talk_ok", None)       # 那段對話是主持人的，只有他能同意
                body.pop("at", None)            # 在主持人的哪台電腦上工作，也是他決定
            elif body.get("add_members") and not h.mission(parts[1])["most"]:
                h.db.update("missions", {"id": parts[1]}, most=most)       # 還沒同意時開的任務，現在才加進主持人的 agent
            h.update_mission(parts[1], body)
            return {"ok": True}
        if key == ("POST", "usage", 2) and parts[1] == "quota" and most:
            return app.route(method, "/api/usage/quota", q, body)
        if key == ("PATCH", "agents", 2):       # 自己的裝置：名字、模型、專長在哪台改都一樣；能做到哪裡，要在他工作的那台改
            a = h.agent(parts[1])
            if not most or not a or a["id"] not in self.offered(person) or a["owner"] and not self.borrowed(a):
                raise Denied(tr("這台裝置還不能改這個 agent"))
            crew.save(h, {k: str(body[k] or "") for k in crew.SHARED if k in body}, a["id"])
            return {"ok": True}
        if key == ("POST", "missions", 3) and sub in ("messages", "pause", "resume"):
            self._mission(parts[1], pid)
            if sub == "messages":
                h.user_send(parts[1], str(body.get("text", "")), body.get("to"), app.take_uploads(body.get("uploads")), person=pid)
            else:
                getattr(h, sub)(parts[1])
                h._system(parts[1], (tr("%s 暫停了這個任務。") if sub == "pause" else tr("%s 讓這個任務繼續進行。")) % person["name"])
            return {"ok": True}
        if key == ("PATCH", "members", 3):
            self._mission(parts[1], pid)
            self.check_member(pid, parts[1], parts[2], body)
            if "extra" in body and h.member(parts[1], parts[2])["owner"] == pid:        # 他自己的 agent 用不用加購：最多花多少由他的電腦管，這裡只記有沒有
                if body["extra"] is not True and body["extra"] is not None:
                    raise Denied(tr("加購額度要在你自己電腦的 AgentHub 裡決定"))
                h.db.update("members", {"mission_id": parts[1], "agent_id": parts[2]}, extra=int(bool(body["extra"])))
            h.update_member(parts[1], parts[2], {k: v for k, v in body.items() if k in ("cap_usd", "model", "effort", "reset_session", "compact", "focus", "action")})
            return {"ok": True}
        if key == ("POST", "messages", 3) and sub == "resend":
            self._mission(self.db.val("SELECT mission_id FROM messages WHERE id=?", int(parts[1])), pid)
            h.resend(int(parts[1]))
            return {"ok": True}
        if key == ("POST", "approvals", 2):
            self._mission(self.db.val("SELECT mission_id FROM approvals WHERE id=?", int(parts[1])), pid)
            h.decide(int(parts[1]), str(body.get("answer", "")).strip(), str(body.get("comment") or ""), person=pid)
            return {"ok": True}
        if key == ("GET", "turns", 2):
            self._mission(self.db.val("SELECT mission_id FROM turns WHERE id=?", int(parts[1])), pid)
            return app.route(method, "/api/" + "/".join(parts), q, body)
        if key == ("GET", "people", 1):
            return {"people": self.listing(), "limits": self.limits()}
        if key == ("POST", "people", 2) and parts[1] == "again":
            return self.again(pid)
        if key == ("PATCH", "people", 2) and parts[1] == "again":
            return self.solo(pid, body.get("solo"))
        if key == ("GET", "people", 2) and parts[1] == "usage":
            return self.report(int(q.get("days", 7)), pid)
        if key[1:] == ("people", 2) and parts[1] == "devices" and method == "GET":
            return {"devices": self.devices(pid, person.get("session"))}
        if key == ("DELETE", "people", 3) and parts[1] == "devices":
            return {"devices": self.sign_out(pid, parts[2], person.get("session"))}
        raise LookupError

    def _strip(self, v):
        """主持人電腦上的路徑與內部編號不給別人看。"""
        v["mission"].update(shared_dir=bool(v["mission"]["project_dir"] and not v["mission"]["split"]), dir="", project_dir="")
        v["mission"].update(extra_cap=None, extra_used=0)
        for g in v["quota"]:
            g["account"] = g["account"] if g["owner"] else ""
        for m in v["members"]:
            m["account"] = m["account"] if m["owner"] else ""
            for k in ("dir", "session_id", "brief", "extra_usd"):
                m.pop(k, None)
        for m in v["messages"]:
            for f in m["files"]:
                f["path"] = ""
        for f in v["files"]:
            f.pop("store", None)
        return v

    @staticmethod
    def _own(person, most):
        """使用者自己的裝置才知道：能不能叫他的 agent，和開團隊的那台電腦叫什麼。"""
        return {"own": True, "trust": most, "pc": socket.gethostname().split(".")[0]} if person["same"] == HOST else {}

    def _bootstrap(self, app, person):
        h = self.hub
        seen = {r["agent_id"] for r in self.db.all("SELECT agent_id, mission_id FROM members b JOIN missions m ON m.id=b.mission_id WHERE m.team=1") if self.visible(r["mission_id"], person["id"])}
        agents, ok, most = [], self.offered(person), self.trust(person)
        same = crew.view(h) if most else {}
        for a in h.agents(archived=True):
            shared = a["id"] in ok
            if shared or a["id"] in seen:
                mine = most and shared and (not a["owner"] or self.borrowed(a))         # 他自己的裝置，看到的和在這台電腦上一樣
                if not mine:
                    (a["remote"] or {}).pop("same", None)
                if not a["owner"]:
                    a["gauge"] = {"by": h.meter(a), "wins": []}
                talk = mine and a["config"].get("talk")
                a["config"] = dict({"account": a["config"].get("account", "") if a["owner"] or mine else ""}, **({"talk": {"title": talk.get("title", "")}} if talk else {}), **({"kind": a["config"].get("kind", "")} if mine else {}))
                if mine:
                    agents.append(dict(a, archived=0, permission=allowed(a["permission"], most), **same.get(a["id"], {})))
                    continue
                agents.append(dict(a, archived=int(not shared), permission=a["share"]["permission"] if a["share"] else a["permission"]))
        keep = ("id", "label", "company", "efforts", "mcp", "verified", "models", "all", "api", *(("plan", "multi", "asked") if most else ()))
        more = {"quota": h.quotas(), "accounts": [{k: a.get(k) for k in ("id", "provider", "name", "plan", "models", "asked", "login")} for a in h.account_list()],
                "computers": [{k: c[k] for k in ("id", "name", "why")} for c in self.computers()]} if most else {"accounts": []}
        return {"agents": agents, "missions": self.guest(app, person, "GET", ["missions"], {}, {}), "limits": h.limits() if most else self.limits(), **more,
                "providers": [dict({k: p.get(k) for k in keep}, installed=True, login=True) for p in h.providers()],
                "settings": {"limit_warn": h.setting("limit_warn"), "limit_stop": h.setting("limit_stop"), "rules": app.rules(), "welcomed": True},
                "host_status": {}, "version": app.version, "repo": REPO, "windows": False, "me": {"id": person["id"], "name": person["name"], "host": False, "readonly": not self.acts(person), "opener": bool(person["opener"] or most), **self._own(person, most)},
                "people": self.listing(), "team_name": self.my_name()}


def fill_paths(text, cwd, home):
    """把提示裡的資料夾代號換成這台電腦上的實際位置。用 / 分隔，Windows 的程式也都認得。"""
    return text.replace(CWD, Path(cwd).as_posix()).replace(HOME, Path(home).as_posix())
