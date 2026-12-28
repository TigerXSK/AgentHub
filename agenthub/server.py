"""本機網頁伺服器：REST API、即時事件（SSE）、MCP 端點與靜態檔案。

安全設計：只綁 127.0.0.1；每個請求都要帶登入 cookie 或金鑰（共用主機上，同機的其他使用者也連得到
127.0.0.1）；檢查 Host 與 Origin，擋下惡意網頁的跨站請求。
"""
import base64
import contextlib
import gzip
import hashlib
import hmac
import json
import logging
import mimetypes
import os
import re
import secrets
import select
import shutil
import socket
import ssl
import subprocess
import sys
import threading
import time
import traceback
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlsplit

from . import REPO, __version__, autostart, branches, carry, cli, closing, crew, frames, i18n, link, mcp, pricing, shortcut, talks, upkeep, usage_file, vendors
from .db import now
from .docs import disk_read, disk_write
from . import files as filelib
from .files import FileError, sha256, trouble
from .hub import DEFAULT_RULES, DEFAULTS, Ask, HubError
from .paths import WINDOWS, default_workspace, desktop, reveal, safe_filename
from .people import Denied, Gone, NeedName, Waiting
from .teams import BROKEN
from .usage import ssh_aliases
from .i18n import local, tr

log = logging.getLogger("agenthub")
WEB = Path(__file__).parent / "web"
LOCAL = {"127.0.0.1", "localhost", "[::1]"}
MAX_JSON = 4 * 1024 * 1024
SMALL = 4096                 # 還沒登入的人能送來的最大內容
CSP = ("default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; "
       "base-uri 'none'; form-action 'self'; frame-ancestors 'none'; frame-src 'self' http://localhost:* http://127.0.0.1:* https:")
# 預覽 agent 做的網頁：放進隔離的環境，讀不到 AgentHub 的登入，也叫不動它的功能
PREVIEW_CSP = "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads; object-src 'none'; base-uri 'self'; frame-ancestors 'self'"
TYPES = {".html": "text/html", ".htm": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json",
         ".svg": "image/svg+xml", ".wasm": "application/wasm", ".txt": "text/plain", ".md": "text/plain"}
DEV_PORTS = (1313, 3000, 3001, 4000, 4173, 4200, 4321, 5000, 5173, 5500, 6006, 7860, 8000, 8001, 8080, 8081, 8501, 8888, 9000)


class Events:
    """SSE 廣播。同一種事件在送出前只留最新一筆，介面不會被洗版。"""

    def __init__(self):
        self.clients = []
        self.lock = threading.Lock()

    def publish(self, kind, **data):
        with self.lock:
            for c in self.clients:
                with c["cond"]:
                    c["pending"][(kind, data.get("id"), data.get("agent"))] = dict(data, t=kind)
                    c["cond"].notify()

    def open(self):
        c = {"pending": {}, "cond": threading.Condition()}
        with self.lock:
            self.clients.append(c)
        return c

    def drop(self, c):
        with self.lock:
            self.clients = [x for x in self.clients if x is not c]


def instance_id(key):
    """分辨「是不是我開的那一個」用的代號；不登入也看得到，所以只放雜湊，不放鑰匙本身。"""
    return "agenthub_" + hashlib.sha256(key.encode()).hexdigest()[:8]


def built():
    """程式檔案最後的修改時間：執行中被更新過的話，要重新啟動才會生效。"""
    return max(p.stat().st_mtime for p in WEB.parent.rglob("*.py"))


def disk(p, what):
    """讀寫這台電腦上的檔案，給一起編輯用。"""
    if not p.is_file():
        raise LookupError
    return disk_read(p, what.get("same") or "") if what["do"] == "read" else disk_write(p, base64.b64decode(what["raw"]), what["was"])


class App:
    def __init__(self, db, hub, usage, events, key, data):
        self.built = built()
        self.db, self.hub, self.usage, self.events, self.key = db, hub, usage, events, key
        self.uploads = Path(data) / "uploads"
        shutil.rmtree(self.uploads, ignore_errors=True)
        self.uploads.mkdir(parents=True)
        self.cookie = instance_id(key)
        self.on_shutdown = self.on_restart = lambda: None
        self.pages = closing.Pages(hub, lambda: self.on_shutdown())
        self.run = secrets.token_hex(4)          # 每次啟動都不同：網頁靠它知道新的那個已經接手
        self.version = __version__
        self.news = upkeep.News(db, lambda: bool(hub.setting("update_check")), lambda: hub.notify("settings"))
        self.previews = {}           # 網址裡的亂數代號 -> 資料夾
        hub.people.serve = lambda bind, port: serve_team(self, bind, port)

    # ---- API ----
    def rules(self):
        return self.db.get_setting("rules") or DEFAULT_RULES

    def speaks(self, code):
        """主人的網頁正在用哪個語言。沒有特別選的話，背景工作和給 agent 的提示也跟著用。"""
        code = i18n.match(code)
        if code and not self.db.get_setting("lang") and code != self.db.get_setting("lang_seen"):
            self.db.set_setting("lang_seen", code)
            i18n.saved(self.db)
            self.hub.name_demos()

    def fresh(self):
        return {"stale": built() != self.built, "restarts": True, "update": self.news.get()}

    def bootstrap(self, q):
        pl = self.hub.people
        s = {k: self.hub.setting(k) for k in DEFAULTS}
        s.update(rules=self.rules(), hosts=self.db.get_setting("hosts", []),
                 workspace=self.db.get_setting("workspace") or str(default_workspace()),
                 welcomed=self.db.get_setting("welcomed", False), prices=self.db.get_setting("prices", {}))
        same = crew.view(self.hub)
        agents = [dict(a, **({} if a["owner"] else {"gauge": self.hub.gauge(a)}), **same.get(a["id"], {})) for a in self.hub.agents(archived=True)]
        return {"version": __version__, "repo": REPO, "agents": agents, "place": self.hub.place(), "missions": self.hub.missions(),
                "providers": self.hub.lendable()[1], "settings": s, "limits": self.hub.limits(), "has_archived": bool(self.db.val("SELECT 1 FROM missions WHERE archived=1")), "quota": self.hub.quotas(),
                "accounts": self.hub.account_list(), "vendors": vendors.NOW["as_of"], "host_status": self.usage.remote_status, "windows": WINDOWS,
                "me": {"id": "", "name": pl.my_name(), "host": True}, "people": pl.listing(), "computers": pl.computers(), "waiting": pl.waiting(), "team_on": bool(pl.server), "public": dict(pl.public.view(), wanted=bool(pl.server and pl.conf()["public"])),
                "teams": self.hub.teams.listing(), **self.fresh(),
                "ask_icon": not self.db.get_setting("icon_asked", False) and desktop() and not shortcut.on()}

    def live(self, method, rest, body, q):
        """使用者自己開的對話：報到、等工作、交回、請人幫忙。由指令呼叫。"""
        h, act = self.hub, rest[0] if len(rest) == 1 else ""
        if (method, act) == ("GET", "invite"):
            at = q.get("at") and next((x for x in h.people.computers() if x["id"] == q["at"]), None)
            return {"text": cli.live_text(at and at["cmd"])}
        if (method, act) == ("GET", "computers"):
            return h.people.computers()
        if (method, act) == ("GET", "talks"):
            return h.people.talks(q["at"], q.get("source") or "") if q.get("at") else talks.listing(h, q.get("source") or "")
        if method != "POST":
            raise LookupError
        if act == "here":
            return h.here(str(body.get("name")), str(body.get("folder") or ""), str(body.get("kind") or ""), str(body.get("sid") or ""))
        if act == "ask":
            return h.ask(body.get("name"), str(body.get("to")), str(body.get("text")), str(body.get("sid") or ""))
        a, ad = h.live(body.get("name"), str(body.get("sid") or "")), h.adapters["live"]
        if act == "wait":
            if a["away"]:
                threading.Timer(0.5, self.events.publish, ("agents",)).start()        # 回來了，畫面上的狀態要跟著換
                threading.Timer(0.5, h.teams.push).start()
            return ad.wait(a["id"], min(30, float(body.get("seconds") or 25)))
        if act == "answer":
            if not ad.answer(a["id"], str(body.get("text") or "").strip() or tr("收到。")):
                raise HubError(tr("現在沒有等你交回的工作；可能已經被停止，不用做了。"))
            return {"ok": True}
        raise LookupError

    def people(self, method, rest, q, body):
        """組員頁：開放加入、邀請、自己提供的 agent、團隊用量。"""
        pl, key = self.hub.people, (method, rest[0] if rest else "", len(rest))
        if key == ("GET", "", 0):
            return pl.view()
        if key == ("PATCH", "", 0):
            pl.configure(body)
        elif key == ("POST", "invite", 1):
            return pl.invite(body.get("uses") or 1, body.get("days") or 7, body.get("readonly"), body.get("approve"), [str(x) for x in body.get("missions") or []], body.get("opener"), str(body.get("own") or "").strip(), bool(body.get("talk_ok")))
        elif key == ("POST", "accept", 2):
            pl.accept(rest[1])
        elif key == ("POST", "again", 2):
            return pl.again(rest[1])
        elif key == ("PATCH", "again", 2):
            return pl.solo(rest[1], body.get("solo"))
        elif key == ("GET", "devices", 2):
            return {"devices": pl.devices(rest[1])}
        elif key == ("DELETE", "devices", 3):
            return {"devices": pl.sign_out(rest[1], rest[2])}
        elif key == ("DELETE", "invite", 2):
            self.db.run("DELETE FROM invites WHERE id=?", rest[1])
            self.events.publish("people")
        elif key == ("PATCH", "share", 1):
            self.hub.share(str(body.get("agent")), body.get("on"), {k: body[k] for k in ("cap", "tokens", "lines") if k in body}, body.get("allow"))
        elif method == "PATCH" and len(rest) == 1:
            if "same" in body:
                pl.belongs(rest[0], str(body["same"] or ""))
            if "trust" in body:
                pl.let_call(rest[0], str(body["trust"] or ""))
            if "opener" in body:
                pl.set_opener(rest[0], body["opener"])
            if "readonly" in body:
                pl.set_readonly(rest[0], body["readonly"], str(body.get("mission") or ""))
        elif key == ("GET", "usage", 1):
            return pl.report(int(q.get("days", 7)))
        elif method == "DELETE" and len(rest) == 1:
            pl.remove(rest[0])
        else:
            raise LookupError
        return pl.view()

    def teams(self, method, rest, body):
        """加入別人的團隊，以及自己在那裡提供什麼。"""
        t = self.hub.teams
        if method == "GET" and not rest:
            agents, providers = self.hub.lendable()
            return {"teams": t.listing(), "agents": agents, "providers": providers, "place": self.hub.place()}
        if method == "POST" and not rest:
            return t.join(str(body.get("code") or ""), body.get("name"), body.get("address"))
        if method == "PATCH" and len(rest) == 1:
            return t.change(rest[0], body)
        if method == "DELETE" and len(rest) == 1:
            return t.leave(rest[0])
        raise LookupError

    def post_setting(self, d):
        for k, v in d.items():
            if k in DEFAULTS:
                v = float(v)
                if not 0 <= v <= 100000:
                    raise HubError(tr("數值超出範圍"))
                self.db.set_setting(k, int(v) if v == int(v) else v)
            elif k == "rules":
                self.db.set_setting(k, str(v).strip())
            elif k == "lang":
                if v and v not in dict(i18n.languages()):
                    raise HubError(tr("不認得的語言"))
                self.db.set_setting(k, v or "")
                i18n.saved(self.db)
                self.hub.name_demos()
            elif k in ("welcomed", "icon_asked"):
                self.db.set_setting(k, bool(v))
            elif k == "workspace":
                p = Path(str(v)).expanduser()
                if not p.is_absolute():
                    raise HubError(tr("請填完整路徑"))
                p.mkdir(parents=True, exist_ok=True)
                self.db.set_setting(k, str(p))
            elif k == "hosts":
                hosts = []
                for h in v:
                    alias = str(h.get("alias", "")).strip()
                    py = str(h.get("python") or "python3").strip()
                    # 這兩個值會變成 ssh 的參數，不允許以 - 開頭或含特殊字元
                    if not re.fullmatch(r"[\w.@][\w.@-]*", alias) or not re.fullmatch(r"[\w./~][\w./~-]*", py):
                        raise HubError(tr("主機名稱或 Python 路徑含有不允許的字元"))
                    same = [str(x)[:60] for x in h.get("same") or []][:50]      # 和這台共用同一份紀錄的電腦，只用來顯示
                    hosts.append({"alias": alias, "python": py, "same": same})
                self.db.set_setting(k, hosts)
            elif k == "prices":
                clean = {}
                for m, p in v.items():
                    if m.strip():
                        i, c, o = (float(p[0]), float(p[1]), float(p[-1]))
                        clean[m.strip()] = [i, c, i, i, o] if len(p) == 3 else [float(x) for x in p]
                self.db.set_setting(k, clean)
                pricing.overrides.clear()
                pricing.overrides.update({m: tuple(p) for m, p in clean.items()})
                self.usage.reprice()
            else:
                raise HubError(tr("不認得的設定：%s") % k)
        self.events.publish("settings")
        return {"ok": True}

    def account(self, method, rest, body):
        acc, out = self.hub.accounts, {"ok": True}
        if method == "POST" and not rest:
            out = acc.add(str(body.get("provider") or ""), body.get("name"))
        elif method == "POST" and rest[1:] == ["login"]:
            acc.open_login(rest[0])
        elif method == "POST" and rest[1:] == ["check"]:
            old = acc.state.get(rest[0]) or {}
            out = acc.check(rest[0])        # 登入時網頁會一直問，不必每次都通知所有頁面
            if out["login"] and (acc.ended(rest[0]) or (old.get("login"), old.get("detail")) != (True, out["detail"]) or (out["provider"], out["id"]) not in self.hub.quota):
                threading.Thread(target=lambda: (self.hub.read_models(out["provider"], out["id"]), self.hub.read_quota(out["provider"])), daemon=True).start()
            return out
        elif method == "PATCH" and len(rest) == 1:
            acc.rename(rest[0], body.get("name"))
        elif method == "DELETE" and len(rest) == 1:
            self.hub.remove_account(rest[0])
        else:
            raise LookupError
        self.events.publish("providers")
        return out

    def browse(self, q):
        """資料夾選擇器：只列資料夾名稱。"""
        p = Path(q.get("path") or Path.home()).expanduser()
        if not p.is_dir():
            raise HubError(tr("找不到資料夾：%s") % p)
        p = p.resolve()
        dirs = []
        try:
            for e in os.scandir(p):
                try:
                    if e.is_dir() and not e.name.startswith((".", "$")) and not getattr(e.stat(follow_symlinks=False), "st_file_attributes", 0) & 2:      # 2：隱藏
                        dirs.append(e.name)
                except OSError:
                    continue
        except PermissionError:
            raise HubError(tr("沒有權限讀取這個資料夾"))
        roots = [d + ":\\" for d in "ABCDEFGHIJKLMNOPQRSTUVWXYZ" if os.path.exists(d + ":\\")] if WINDOWS else ["/"]
        return {"path": str(p), "parent": str(p.parent) if p.parent != p else "", "dirs": sorted(dirs, key=str.lower),
                "roots": roots, "home": str(Path.home())}

    def take_uploads(self, items):
        out = []
        for u in items or []:
            if not re.fullmatch(r"[0-9a-f]{32}", str(u.get("id"))):
                raise HubError(tr("附件無效"))
            p = self.uploads / u["id"]
            if not p.exists():
                raise HubError(tr("附件已失效，請重新加入"))
            out.append((p, safe_filename(u["name"])))
        return out

    # ---- 右側面板：檔案、瀏覽器、終端機 ----
    def root(self, mid, who):
        """任務裡某個 agent 的工作資料夾；共用專案時大家都是同一個。"""
        m = self.hub.mission(mid)
        if m["project_dir"] and not m["split"]:
            return Path(m["project_dir"]).resolve()
        x = self.hub.member(mid, who or m["leader_id"])
        if not x:
            raise HubError(tr("找不到這個 agent"))
        if x["owner"]:
            raise HubError(tr("這個資料夾在 %s 的電腦上") % self.hub.people.name(x["owner"]))
        return Path(self.hub.workdir(m, x)).resolve()

    def spot(self, mid, at):
        """終端機開在哪裡：project 專案資料夾、task 任務資料夾，其他是某個 agent 的。回傳 (資料夾, 分頁名稱)。"""
        m = self.hub.mission(mid)
        if at == "task":
            return m["dir"], tr("任務資料夾")
        if m["project_dir"] and (at == "project" or not m["split"]):
            return m["project_dir"], Path(m["project_dir"]).name or m["project_dir"]
        d = self.root(mid, at)
        return d, self.hub.member(mid, at or m["leader_id"])["name"]

    def tree(self, mid, q, shared=False):
        x = self.hub.member(mid, q.get("who"))
        if x and x["owner"]:
            return self.hub.people.ask(x, {"do": "tree", "path": q.get("path") or ""})
        root = self.root(mid, q.get("who"))
        return dict(filelib.listing(root, q.get("path"), shared), root="" if shared else str(root))

    def doc(self, method, parts, q, body, person=None):
        """一起編輯檔案。person：組員；None 就是這台電腦的主人。"""
        docs, pl, pid = self.hub.docs, self.hub.people, person["id"] if person else ""
        name, c = person["name"] if person else pl.my_name(), "%s:%s" % (pid, str(body.get("c") or q.get("c") or "")[:40])
        opening = parts[0] == "missions"
        d = None if opening else docs.get(parts[1])
        mid, who = (parts[1], str(body.get("who"))) if opening else (d.mission, d.who)
        x = self.hub.member(mid, who)
        if not x:
            raise HubError(tr("找不到這個 agent"))
        if person:                      # 每次都檢查：中途可能改成唯讀，或主人收回權限
            pl.may_browse(person, mid)
        if x["permission"] == "read" and x["owner"] != pid:
            raise HubError(tr("「%s」的主人只開放看檔案，不能改。") % x["name"])
        if opening:
            path = str(body.get("path") or "").replace("\\", "/")
            if x["owner"]:
                store = lambda what: pl.ask(x, dict(what, path=path), need=(1, 16), wait=12)
            else:
                store = lambda what: disk(filelib.within(self.root(mid, who), path, bool(person)), what)
            d = docs.open(mid, who, path, store, 3 if x["owner"] else 1, c, name)
            return dict(d.since_rev(c, name, -1), doc=d.id)
        if method == "GET":
            return d.since_rev(c, name, int(q.get("rev") or 0))
        if body.get("leave"):
            d.leave(c)
        else:
            out = d.edit(c, name, body)
            if body.get("op") is not None and x["owner"] != pid and name not in d.wrote and self.hub.mission(mid)["team"]:
                d.wrote.add(name)
                self.hub._system(mid, tr("%s 編輯了 %s 資料夾裡的「%s」。") % (name, x["name"], d.path))
        docs.tell(d)
        return {"ok": True} if body.get("leave") else out

    def preview(self, mid, body):
        """替一個資料夾開一個臨時網址。代號是亂數，知道網址的頁面才開得了。"""
        root = str(self.root(mid, body.get("who")))
        tok = next((t for t, r in self.previews.items() if r == root), None)
        if not tok:
            tok = secrets.token_urlsafe(24)
            self.previews[tok] = root
        return {"url": "/preview/" + tok + "/"}

    def ports(self):
        """這台電腦上正在執行的網頁程式（只看常用的開發用連接埠）。"""
        def up(p):
            try:
                socket.create_connection(("127.0.0.1", p), 0.3).close()
                return p
            except OSError:
                return None
        own = urlsplit(self.hub.base_url).port
        with ThreadPoolExecutor(len(DEV_PORTS)) as ex:
            return [p for p in ex.map(up, [p for p in DEV_PORTS if p != own]) if p]

    def terminal(self, method, rest, body):
        t = self.hub.terminals
        if method == "GET" and not rest:
            return t.listing()
        if method == "POST" and not rest:
            mid = str(body.get("mission") or "")
            if mid and body.get("talk"):
                run, cwd, env, title = self.hub.talk(mid, str(body.get("who") or ""))
                return t.open(cwd, body.get("cols") or 80, body.get("rows") or 24, mid, run=run, env=env, title=title).info()
            cwd, title = self.spot(mid, str(body.get("who") or "")) if mid else (Path.home(), "")
            return t.open(str(cwd), body.get("cols") or 80, body.get("rows") or 24, mid, title=title).info()
        if method == "POST" and len(rest) == 1:
            if "input" in body:
                t.get(rest[0]).write(str(body["input"]))
            if "cols" in body:
                t.get(rest[0]).resize(body["cols"], body["rows"])
            return {"ok": True}
        if method == "DELETE" and len(rest) == 1:
            t.close(rest[0])
            return {"ok": True}
        raise LookupError

    def route(self, method, path, q, body):
        """回傳可轉成 JSON 的結果；找不到路由時丟 LookupError。"""
        h = self.hub
        parts = path.strip("/").split("/")[1:]
        key = (method, parts[0] if parts else "", len(parts))
        sub = parts[2] if len(parts) > 2 else ""
        if key == ("GET", "bootstrap", 1):
            return self.bootstrap(q)
        if key == ("GET", "missions", 1):
            return h.missions(q.get("archived") == "1")
        if key == ("POST", "missions", 1):
            ups, note = self.take_uploads(body.get("uploads")), None
            if isinstance(body.get("carry"), dict):
                more, note = carry.bring(h, str(body["carry"].get("mission")), body["carry"])
                ups += more
            m = h.create_mission(body)
            if body.get("text", "").strip() or ups:
                h.user_send(m["id"], body.get("text", ""), None, ups, note=note)
            return m
        if key == ("GET", "missions", 2):
            return h.mission_view(parts[1], max(1, min(5000, int(q.get("limit", 200)))), str(q.get("agent") or ""))
        if key == ("PATCH", "missions", 2):
            h.update_mission(parts[1], body)
            return {"ok": True}
        if key == ("DELETE", "missions", 2):
            return h.delete_mission(parts[1], q.get("files") == "1")
        if key == ("GET", "missions", 3) and sub == "carry":
            return carry.look(h, parts[1])
        if key == ("GET", "missions", 3) and sub == "folder":
            return h.mission_folder(parts[1])
        if key == ("GET", "missions", 3) and sub == "tree":
            return self.tree(parts[1], q)
        if key == ("POST", "missions", 3) and sub == "doc" or parts and parts[0] == "docs" and len(parts) == 2 and method in ("GET", "POST"):
            return self.doc(method, parts, q, body)
        if key == ("POST", "missions", 3) and sub == "preview":
            return self.preview(parts[1], body)
        if key == ("GET", "missions", 3) and sub == "branches":
            return h.branch_view(parts[1])
        if key == ("GET", "missions", 3) and sub == "patch":
            return h.branch_patch(parts[1], q.get("who"), q.get("path") or "")
        if parts and parts[0] == "live":
            return self.live(method, parts[1:], body, q)
        if key == ("GET", "git", 1):
            return branches.info(os.path.expanduser(q.get("path") or "."))
        if key == ("GET", "ports", 1):
            return self.ports()
        if key == ("GET", "embed", 1):
            return frames.look(q.get("url") or "", self.hub.base_url)
        if parts and parts[0] == "terminals":
            return self.terminal(method, parts[1:], body)
        if key == ("POST", "missions", 3):
            if sub == "messages":
                h.user_send(parts[1], body.get("text", ""), body.get("to"), self.take_uploads(body.get("uploads")))
            elif sub == "pause":
                h.pause(parts[1])
            elif sub == "resume":
                h.resume(parts[1])
            elif sub == "land":
                return h.land(parts[1], body.get("who"))
            elif sub == "reveal":
                m = h.mission(parts[1])
                reveal(m["project_dir"] if body.get("project") and m["project_dir"] else m["dir"])
            else:
                raise LookupError
            return {"ok": True}
        if parts and parts[0] == "people":
            return self.people(method, parts[1:], q, body)
        if parts and parts[0] == "teams":
            return self.teams(method, parts[1:], body)
        if key == ("PATCH", "members", 3):
            h.mission(parts[1])
            h.people.check_member("", parts[1], parts[2], body)
            h.update_member(parts[1], parts[2], body)
            return {"ok": True}
        if key == ("POST", "messages", 3) and sub == "resend":
            h.resend(int(parts[1]))
            return {"ok": True}
        if key == ("POST", "approvals", 2):
            if not str(body.get("answer", "")).strip():
                raise HubError(tr("請選擇或輸入回答"))
            h.decide(int(parts[1]), str(body["answer"]).strip(), str(body.get("comment") or ""))
            return {"ok": True}
        if key == ("GET", "turns", 2):
            t = self.db.one("SELECT * FROM turns WHERE id=?", int(parts[1]))
            if not t:
                raise HubError(tr("找不到這個回合"))
            return dict(t, activity=self.db.all("SELECT * FROM activity WHERE turn_id=? ORDER BY id LIMIT 1000", t["id"]))
        if key == ("POST", "agents", 1):
            if body.get("api_key"):
                h.set_secret(str(body["provider"]), str(body["api_key"]).strip())
                h.detect(str(body["provider"]))
            return h.save_agent(body)
        if key == ("PATCH", "agents", 2):
            cur = h.agent(parts[1])
            if not cur:
                raise HubError(tr("找不到這個 agent"))
            if body.get("api_key"):
                h.set_secret(cur["provider"], str(body["api_key"]).strip())
                h.detect(cur["provider"])
            out = crew.save(h, body, parts[1])
            h.teams.push()
            return out
        if key == ("DELETE", "agents", 2):
            h.archive_agent(parts[1])
            h.teams.push()
            return {"ok": True}
        if key == ("POST", "agents", 3) and sub == "same":          # 和另一台電腦上的是同一個，或分開
            crew.same(h, parts[1], str(body.get("to") or ""))
            return {"ok": True}
        if key == ("POST", "agents", 3) and sub == "test":
            if not h.agent(parts[1]):
                raise HubError(tr("找不到這個 agent"))
            return h.test_agent(parts[1])
        if parts and parts[0] == "accounts":
            return self.account(method, parts[1:], body)
        if key == ("POST", "providers", 2) and parts[1] == "detect":
            r = h.detect()
            threading.Thread(target=lambda: (h.read_models(), h.read_quota()), daemon=True).start()
            return r
        if key == ("POST", "providers", 2) and parts[1] == "models":
            ad = h.adapters.get(body.get("provider"))
            if not ad:
                raise HubError(tr("不認得的供應商"))
            if body.get("api_key"):
                h.set_secret(ad.id, str(body["api_key"]).strip())
            return ad.models(body.get("config") or {})
        if key == ("DELETE", "secrets", 2):
            h.set_secret(parts[1], "")
            h.detect(parts[1] if parts[1] in h.adapters else None)
            return {"ok": True}
        if key == ("GET", "usage", 1):
            return self.usage.report(int(q.get("days", 7)), q.get("source") or None, q.get("from", ""), q.get("to", ""))
        if key == ("GET", "usage", 2) and parts[1] == "quota":
            return {"quota": h.quotas(), "limits": [r for r in self.usage.limits() if not r["account"].startswith("r:")], "accounts": [{k: a[k] for k in ("id", "name", "provider")} for a in h.accounts.list()],
                    "settings": {k: h.setting(k) for k in ("limit_warn", "limit_stop")}}
        if key == ("POST", "usage", 2) and parts[1] == "quota":
            if body.get("now") and now() - h.quota_ts > 2:          # 剛買好加購額度，等的就是這一次
                h.read_quota(str(body.get("source") or "") or None, wait=True)
            elif now() - h.quota_ts > 15:
                h.read_quota()
            return {"ok": True}
        if key == ("POST", "usage", 2) and parts[1] == "scan":
            ask = threading.Thread(target=h.read_quota, daemon=True)
            ask.start()
            self.usage.scan_local()
            ask.join(15)
            for host in self.db.get_setting("hosts", []):
                threading.Thread(target=self.usage.scan_remote, args=(host,), daemon=True).start()
            return {"ok": True}
        if key == ("POST", "usage", 2) and parts[1] == "devices":
            new = self.usage.read_inbox()
            me, devices = usage_file.devices()
            return {"me": me, "devices": devices, "files": self.db.get_setting("usage_files", {}), "new": new}
        if key == ("POST", "usage", 2) and parts[1] in ("send", "import"):
            try:
                if parts[1] == "send":
                    return {"file": usage_file.send(str(body.get("device")), self.usage.pair())}
                p = self.take_uploads([body])[0][0]
                try:
                    return self.usage.import_file(p)
                finally:
                    p.unlink()
            except (ValueError, OSError) as e:
                raise HubError(str(e))
        if key == ("GET", "prices", 1):
            return {"builtin": vendors.NOW["prices"], "as_of": vendors.NOW["as_of"],
                    "unpriced": [r["model"] for r in self.db.all(
                        "SELECT DISTINCT model FROM usage WHERE cost IS NULL AND model<>''")]}
        if key == ("POST", "vendors", 2) and parts[1] == "update":       # 各家 AI 的價格、模型等資料。只有使用者按了才連網
            try:
                new = vendors.fetch(h.data)
            except vendors.DataError as e:
                raise HubError(str(e))
            if new:
                self.usage.reprice()
                h.notify("providers")
            return {"new": new, "as_of": vendors.NOW["as_of"]}
        if key == ("GET", "ssh", 1):
            return ssh_aliases()
        if key == ("POST", "ssh", 2) and parts[1] == "find":
            return self.usage.find_hosts(ssh_aliases())
        if key == ("POST", "settings", 1):
            return self.post_setting(body)
        if key == ("GET", "browse", 1):
            return self.browse(q)
        if key == ("POST", "page", 1):          # 分頁打開時報到，關掉時說一聲
            page = str(body.get("id"))[:40]
            if not body.get("gone") and page not in self.pages.open:
                self.news.opened()
            self.pages.gone(page) if body.get("gone") else self.pages.here(page, bool(body.get("looking")))
            return {"ok": True}
        if key == ("GET", "shutdown", 1):
            return {"costs": closing.costs(self.hub)}
        if key == ("POST", "shutdown", 1):
            threading.Timer(0.3, self.on_shutdown).start()
            return {"ok": True}
        if key == ("POST", "restart", 1):
            threading.Timer(0.3, self.on_restart).start()
            return {"run": self.run}
        if key == ("GET", "update", 1):      # 正在看別人的團隊時，也要知道自己這台有沒有新版
            return self.fresh()
        if key == ("POST", "update", 1):
            if body.get("hide"):             # 這一版先不要提醒；再有更新的版本還是會提示
                self.news.hide(body["hide"])
                return {"ok": True}
            try:
                c = upkeep.apply() if body.get("apply") else upkeep.check()
            except upkeep.UpdateError as e:
                raise HubError(str(e))
            self.news.saw(c)
            return c
        if key[1:] == ("icon", 1) and method in ("GET", "POST"):
            try:
                if method == "POST":
                    shortcut.turn(bool(body.get("on")))
                    self.db.set_setting("icon_asked", True)
                return {"on": shortcut.on(), "can": desktop(), "where": shortcut.WHERE}
            except OSError as e:
                raise HubError(tr("放不了圖示：%s") % e)
        if key[1:] == ("autostart", 1) and method in ("GET", "POST"):
            try:
                return {"on": autostart.turn(bool(body.get("on"))) if method == "POST" else autostart.enabled(), "when": autostart.WHEN}
            except (OSError, subprocess.SubprocessError) as e:
                raise HubError(str(e))
        raise LookupError


def device(ua):
    """瀏覽器自己報的名稱，整理成看得懂的「Chrome・Windows」。"""
    pick = lambda pairs: next((name for word, name in pairs if word in ua), "")
    return "・".join(x for x in (pick((("Edg", "Edge"), ("OPR", "Opera"), ("SamsungBrowser", "Samsung Internet"), ("Firefox", "Firefox"), ("FxiOS", "Firefox"), ("CriOS", "Chrome"), ("Chrome", "Chrome"), ("Safari", "Safari"))),
                                 pick((("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android"), ("Windows", "Windows"), ("Mac OS", "Mac"), ("CrOS", "Chromebook"), ("Linux", "Linux")))) if x)


class Handler(BaseHTTPRequestHandler):
    OWNER = True             # 這個入口只有電腦的主人用
    protocol_version = "HTTP/1.1"
    server_version = "AgentHub"
    sys_version = ""
    app = None            # 由 serve() 設定

    def log_message(self, fmt, *args):
        log.debug("%s %s", self.address_string(), fmt % args)

    # ---- 共用 ----
    def _head(self, status, ctype, length, extra=()):
        self._started = True
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        if length is not None:
            self.send_header("Content-Length", str(length))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        if "Content-Security-Policy" not in dict(extra):
            self.send_header("Content-Security-Policy", CSP)
        for k, v in extra:
            self.send_header(k, v)
        self.end_headers()

    def _json(self, obj, status=200, extra=()):
        raw = json.dumps(local(obj), ensure_ascii=False).encode("utf-8")
        self._head(status, "application/json; charset=utf-8", len(raw), [("Cache-Control", "no-store"), *extra])
        self.wfile.write(raw)

    def _error(self, status, msg, more=None):
        # 沒讀完的請求內容會弄亂同一條連線的下一個請求，所以出錯時直接關閉連線
        # 小的內容先讀掉再關，否則對方可能只看到「連線中斷」，看不到原因
        self.close_connection = True
        if 0 < self._unread <= 1 << 20:
            self.rfile.read(self._unread)
        self._json(dict(more or {}, error=msg), status, [("Connection", "close")])

    def _host_ok(self):
        host = self.headers.get("Host", "")
        name = host.rsplit(":", 1)[0] if re.search(r":\d+$", host) else host
        if name.lower() not in LOCAL:
            return False
        origin = self.headers.get("Origin")
        if self.headers.get("Sec-Fetch-Site") in ("cross-site", "same-site") and re.match(r"/(t/\w+/)?api/", self.path):
            return False             # 其他網頁（包含這台電腦上其他連接埠的）不能叫用 API
        return not origin or origin == "null" and self.command == "GET" or urlsplit(origin).netloc.lower() == host.lower()

    def _bearer(self):
        a = self.headers.get("Authorization", "")
        return a[7:].strip() if a.startswith("Bearer ") else ""

    def _authed(self):
        key = self.app.key
        for part in self.headers.get("Cookie", "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == self.app.cookie and hmac.compare_digest(v.encode(), key.encode()):
                return True
        return hmac.compare_digest(self._bearer().encode(), key.encode())

    def _body(self, most=MAX_JSON):
        n = int(self.headers.get("Content-Length") or 0)
        if n > most:
            raise HubError(tr("內容太大"))
        self._unread = 0
        return json.loads(self._all(n).decode("utf-8")) if n > 0 else {}

    def _all(self, n):
        """讀完整的內容。對方送到一半斷線時不能當成空的處理，否則會把沒做完的事記成做完。"""
        raw = self.rfile.read(n)
        if len(raw) < n:
            raise ConnectionResetError(tr("內容沒有送完"))
        return raw

    # ---- 進入點 ----
    def do_GET(self):
        self._handle()

    do_POST = do_PATCH = do_DELETE = do_PUT = do_GET

    def _handle(self):
        self._started, self._unread = False, max(0, int(self.headers.get("Content-Length") or 0))
        i18n.use(self.headers.get("X-Lang"))          # 錯誤和說明用這個人的語言回答
        try:
            self._dispatch()
            if self._unread and not self.close_connection:      # 沒用到的內容也要讀掉，不然會混進同一條連線的下一個請求
                if self._unread > SMALL:
                    self.close_connection = True
                else:
                    self._all(self._unread)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, ssl.SSLError):
            self.close_connection = True
        except Ask as e:
            self._error(409, str(e), {"ask": e.rows} if self.OWNER else {})
        except (HubError, FileError) as e:
            self._error(400, str(e))
        except Gone:
            self._error(410, tr("這一回合已經結束了"))
        except Denied as e:
            self._error(403, str(e))
        except Waiting as e:
            self._error(423, str(e))
        except LookupError:
            self._error(404, tr("找不到"))
        except (ValueError, TypeError) as e:
            self._error(400, tr("請求內容不正確：%s") % e)
        except RuntimeError as e:
            self._error(400, str(e))
        except Exception as e:
            why = isinstance(e, OSError) and trouble(e)
            log.error("%s %s\n%s", self.command, self.path, traceback.format_exc())
            self._error(400 if why else 500, why or tr("內部錯誤，細節在記錄檔 agenthub.log"))

    def _dispatch(self):
        u = urlsplit(self.path)
        path, q = unquote(u.path), {k: v[-1] for k, v in parse_qs(u.query).items()}
        if not self._host_ok():
            return self._error(403, tr("拒絕來自其他網站的請求"))
        if path == "/mcp":
            return self._mcp()
        if path == "/api/ping":
            return self._json({"app": "agenthub", "id": self.app.cookie, "run": self.app.run})
        if path == "/api/login" and self.command == "POST":
            if hmac.compare_digest(str(self._body().get("key", "")).encode(), self.app.key.encode()):
                return self._json({"ok": True}, extra=[("Set-Cookie", "%s=%s; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000"
                                                       % (self.app.cookie, self.app.key))])
            time.sleep(0.5)
            return self._error(401, tr("登入連結不正確"))
        team = re.fullmatch(r"/t/([0-9a-f]{12})(/.*)", path)       # 別人的團隊：同一套畫面，資料由那邊的指揮台提供
        if team and team.group(2) == "/":
            path = "/"
        elif team and team.group(2).startswith("/api/"):
            if not self._authed():
                return self._error(401, tr("尚未登入"))
            with self.app.pages.watch() if team.group(2) == "/api/events" else contextlib.nullcontext():
                return self._relay(team.group(1), u.path[15:] + ("?" + u.query if u.query else ""))
        m = re.fullmatch(r"/preview/([\w-]{32})/(.*)", path)
        if m and self.command == "GET":
            return self._preview(*m.groups())
        if not path.startswith("/api/"):
            return self._static(path)
        if not self._authed():
            return self._error(401, tr("尚未登入"))
        m = re.fullmatch(r"/api/terminals/(\w+)/stream", path)
        if m and self.command == "GET":
            return self._terminal(self.app.hub.terminals.get(m.group(1)), int(q.get("from") or 0))
        m = re.fullmatch(r"/api/missions/(\w+)/file", path)
        if m and self.command == "GET":
            return self._folder_file(m.group(1), q)
        if path == "/api/events":
            with self.app.pages.watch():
                return self._events()
        if path == "/api/upload" and self.command == "PUT":
            return self._upload(q)
        if path == "/api/usage/tool" and self.command == "GET":
            name, raw = usage_file.tool("windows" if q.get("os") == "windows" else "unix", usage_file.devices()[0], self.app.usage.pair())
            self._head(200, "application/octet-stream", len(raw), [("Content-Disposition", 'attachment; filename="%s"' % name)])
            self.wfile.write(raw)
            return
        m = re.fullmatch(r"/api/files/(\d+)", path)
        if m and self.command == "GET":
            f = self.app.db.one("SELECT * FROM files WHERE id=?", int(m.group(1)))
            if not f:
                raise LookupError
            return self._file(f["store"], f["name"], q)
        m = re.fullmatch(r"/api/turns/(\d+)/file", path)
        if m and self.command == "GET":
            return self._turn_file(int(m.group(1)), q)
        body = self._body() if self.command in ("POST", "PATCH", "DELETE") else {}
        if not isinstance(body, dict):
            raise ValueError(tr("需要 JSON 物件"))
        self.app.speaks(self.headers.get("X-Lang"))
        self._json(self.app.route(self.command, path, q, body))

    def _relay(self, tid, path):
        """把畫面的請求轉給別人的指揮台，並附上自己的通行證。通行證不會進到瀏覽器。"""
        t = self.app.hub.teams.get(tid)
        n = int(self.headers.get("Content-Length") or 0)
        upload = self.command == "PUT"
        if n > (500 * 1024 * 1024 if upload else MAX_JSON):
            raise HubError(tr("內容太大"))
        self._unread = 0
        body = None if upload or not n else self._all(n)
        # 自己的 agent 要不要超過停止線、用不用加購額度：先記在這台電腦上再告訴對方。金額不給對方，只說有沒有
        m, d, old = self.command == "PATCH" and re.fullmatch(r"/api/members/(\w+)/(\w+)", path), {}, None
        if m:
            d = json.loads(body.decode("utf-8")) if body else {}
            d = d if isinstance(d, dict) else {}
            if "extra" in d or d.get("action") == "resume":
                old = self.app.hub.teams.allow_limit(tid, *m.groups(), **({"extra": d["extra"]} if "extra" in d else {}))
            if "extra" in d:
                body = json.dumps(dict(d, extra=True if d["extra"] else None)).encode()
        try:
            c = t.connect(timeout=90)
        except BROKEN:
            return self._error(502, tr("連不到「%s」的團隊，正在重試。") % t.row["team"])
        try:
            head = {"Authorization": "Bearer " + t.row["token"], "Content-Type": "application/json", "X-Lang": i18n.lang()}
            if upload:
                head["Content-Length"] = str(n)
                c.request("PUT", path, body=Limited(self.rfile, n), headers=head)
            else:
                c.request(self.command, path, body=body, headers=head)
            r = c.getresponse()
            if d.get("extra") and r.status != 200:
                self.app.hub.teams.undo_extra(tid, m.group(1), old)
            if r.status == 401:          # 是團隊不認得我，不是這裡沒登入；換個代碼，畫面才不會跳到登入頁
                r.read()
                return self._error(403, tr("你已經不在這個團隊裡了。"))
            size, keep = r.getheader("Content-Length"), ("Content-Disposition", "X-Truncated", "Cache-Control")
            extra = [(k, r.getheader(k)) for k in keep if r.getheader(k)]
            if size is None:
                self.close_connection = True
                extra.append(("Connection", "close"))
            self._head(r.status, r.getheader("Content-Type") or "application/octet-stream", size, extra)
            while True:
                chunk = r.read1(1 << 16)
                if not chunk:
                    break
                self.wfile.write(chunk)
                self.wfile.flush()
        except (link.LinkError, *BROKEN):
            self.close_connection = True
            if not getattr(self, "_started", False):
                raise HubError(tr("和「%s」的團隊連線中斷，請再試一次。") % t.row["team"])
        finally:
            c.close()

    def _static(self, path):
        name = {"/": "index.html"}.get(path, path.lstrip("/"))
        if name == "icon.png" and self.command == "GET":        # 手機加到主畫面時用的圖示，不吃 svg
            raw = (WEB.parent / "icons" / "agenthub.png").read_bytes()
            self._head(200, "image/png", len(raw), [("Cache-Control", "max-age=86400")])
            self.wfile.write(raw)
            return None
        words = re.fullmatch(r"lang/([A-Za-z0-9-]+)\.json", name)
        if self.command != "GET" or not (words and words.group(1) in dict(i18n.languages()) if words else re.fullmatch(r"[a-z0-9]+\.(js|css|svg|html)", name) and (WEB / name).is_file()):
            raise LookupError
        raw = json.dumps(i18n.table(words.group(1)), ensure_ascii=False).encode("utf-8") if words else (WEB / name).read_bytes()
        if name == "index.html":            # 語言要在畫面出現之前就決定好
            raw = raw.replace(b"<html", ("<html data-lang=\"%s\" data-langs='%s'" % (self._language(), json.dumps(i18n.languages(), ensure_ascii=False).replace("'", "&#39;"))).encode("utf-8"), 1)
        ctype = {"js": "text/javascript", "css": "text/css", "svg": "image/svg+xml", "html": "text/html", "json": "application/json"}[name.rsplit(".", 1)[1]]
        tag = '"%s"' % hashlib.sha256(raw).hexdigest()[:20]
        if self.headers.get("If-None-Match") == tag:        # 沒有變就不用再傳一次，用手機或從遠端開比較快
            return self._head(304, ctype, None, [("ETag", tag), ("Cache-Control", "no-cache")])
        extra = [("ETag", tag), ("Cache-Control", "no-cache"), ("Vary", "Accept-Encoding")]
        if "gzip" in self.headers.get("Accept-Encoding", ""):
            raw = gzip.compress(raw, 5, mtime=0)
            extra.append(("Content-Encoding", "gzip"))
        self._head(200, ctype + "; charset=utf-8", len(raw), extra)
        self.wfile.write(raw)

    def _language(self):
        """主人在設定頁選的語言；空字串是自動。"""
        return self.app.db.get_setting("lang") or ""

    def _left(self):
        """瀏覽器那頭已經關掉了。加密連線看不出來，要等寫入失敗才知道。"""
        if isinstance(self.connection, ssl.SSLSocket):
            return False
        try:
            return bool(select.select([self.connection], [], [], 0)[0]) and not self.connection.recv(1, socket.MSG_PEEK)
        except ValueError:
            return False
        except OSError:
            return True

    def _events(self, allow=None):
        self.close_connection = True
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        c, said = self.app.events.open(), time.time()      # 先登記再回應，連上之後的事件才不會漏
        try:
            self.wfile.write(b"retry: 2000\n\n")
            while not self.app.hub.closing and (not allow or allow(None)):
                with c["cond"]:
                    if not c["pending"]:
                        c["cond"].wait(1)
                    batch, c["pending"] = list(c["pending"].values()), {}
                if self._left():
                    return
                if not batch and time.time() - said < 15:
                    continue
                said = time.time()
                if allow:
                    batch = [e for e in batch if allow(e)]
                out = "".join("data: %s\n\n" % json.dumps(e, ensure_ascii=False) for e in batch) or ": ping\n\n"
                self.wfile.write(out.encode("utf-8"))
                self.wfile.flush()
                time.sleep(0.15)
        finally:
            self.app.events.drop(c)

    def _terminal(self, term, at):
        """終端機的輸出。與即時事件分開送，兩邊才不會互相拖慢。"""
        self.close_connection = True
        self._head(200, "text/event-stream; charset=utf-8", None, [("Cache-Control", "no-store"), ("Connection", "close")])
        while not self.app.hub.closing:
            at, text, alive = term.read(at)
            self.wfile.write(("data: %s\n\n" % json.dumps({"next": at + len(text), "text": text, "alive": alive}, ensure_ascii=False) if text or not alive else ": ping\n\n").encode("utf-8", "replace"))
            self.wfile.flush()
            at += len(text)
            if not alive:
                return

    def _preview(self, tok, rel):
        root = self.app.previews.get(tok)
        if not root:
            raise LookupError
        p = filelib.within(Path(root), rel)
        if p.is_dir():
            p = p / "index.html"
        if not p.is_file():
            raise LookupError
        ctype = TYPES.get(p.suffix.lower()) or mimetypes.guess_type(p.name)[0] or "application/octet-stream"
        self._head(200, ctype + ("; charset=utf-8" if ctype.startswith("text/") else ""), p.stat().st_size,
                   [("Content-Security-Policy", PREVIEW_CSP), ("Access-Control-Allow-Origin", "*"), ("Cache-Control", "no-store")])
        with open(p, "rb") as f:
            shutil.copyfileobj(f, self.wfile)

    def _upload(self, q):
        uid, n = self._receive()
        self._json({"id": uid, "name": safe_filename(q.get("name") or "file"), "size": n})

    def _receive(self):
        """把請求內容存成一個暫存檔，回傳 (代號, 大小)。"""
        n = int(self.headers.get("Content-Length") or 0)
        if not 0 <= n <= 500 * 1024 * 1024:
            raise HubError(tr("檔案超過 500 MB"))
        self._unread = 0
        uid = secrets.token_hex(16)
        dest = self.app.uploads / uid
        with open(dest, "wb") as f:
            left = n
            while left:
                chunk = self.rfile.read(min(left, 1 << 20))
                if not chunk:
                    break
                f.write(chunk)
                left -= len(chunk)
        if left:
            dest.unlink()
            raise HubError(tr("上傳中斷"))
        return uid, n

    def _folder_file(self, mid, q, shared=False):
        """任務資料夾裡的檔案；在組員電腦上的，先向他的電腦拿。"""
        x = self.app.hub.member(mid, q.get("who"))
        if not (x and x["owner"]):
            p = filelib.within(self.app.root(mid, q.get("who")), q.get("path"), shared)
            return self._file(str(p), p.name, q)
        tmp = self.app.uploads / secrets.token_hex(16)
        try:
            self.app.hub.people.ask(x, {"do": "file", "path": q.get("path") or ""}, keep=tmp)
            self._file(str(tmp), os.path.basename(q.get("path") or ""), q)
        finally:
            tmp.unlink(missing_ok=True)

    def _turn_file(self, tid, q):
        t = self.app.db.one("SELECT * FROM turns WHERE id=?", tid)
        rel = q.get("path", "")
        if not t or rel not in json.loads(t["changed"] or "[]"):
            raise LookupError
        m = self.app.hub.mission(t["mission_id"])
        if self.app.hub.agent(t["agent_id"])["owner"]:
            return self._file(str(self.app.hub.people.fetch(tid, rel)), os.path.basename(rel), q)
        root = self.app.hub.workdir(m, self.app.hub.member(t["mission_id"], t["agent_id"]))
        return self._file(os.path.join(root, rel), os.path.basename(rel), q)

    def _file(self, path, name, q, extra=(), at=0):
        if not os.path.isfile(path):
            raise HubError(tr("檔案已經不在了"))
        ctype = mimetypes.guess_type(name)[0] or "application/octet-stream"
        size = os.path.getsize(path)
        if q.get("preview"):
            if ctype in ("image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf"):
                self._head(200, ctype, size, [("Content-Security-Policy", "default-src 'none'; frame-ancestors 'self'")])
            else:
                with open(path, "rb") as f:
                    raw = f.read(200_000)
                if b"\0" in raw:
                    raise HubError(tr("這不是文字檔，請下載後開啟"))
                self._head(200, "text/plain; charset=utf-8", len(raw), [("X-Truncated", str(int(size > 200_000)))])
                self.wfile.write(raw)
                return
        else:
            self._head(200, "application/octet-stream", size - at,
                       [("Content-Disposition", "attachment; filename*=UTF-8''" + quote(name)), *extra])
        with open(path, "rb") as f:
            f.seek(at)
            shutil.copyfileobj(f, self.wfile)

    def _mcp(self):
        ctx = self.app.hub.tokens.get(self._bearer())
        if ctx is None:
            return self._error(401, tr("無效的工作憑證"))
        if self.command != "POST":
            return self._error(405, tr("只支援 POST"))
        n = int(self.headers.get("Content-Length") or 0)
        if n > 32 * 1024 * 1024:
            return self._error(413, tr("內容太大"))
        self._unread = 0             # 已經讀了；不清掉的話，結束時會再等一次同樣長的內容，同一條連線的下一個請求就卡住
        req = json.loads(self._all(n).decode("utf-8"))
        out = [r for r in (mcp.handle(self.app.hub, ctx, x) for x in (req if isinstance(req, list) else [req])) if r]
        if not out:
            self._head(202, "application/json", 0)
        else:
            self._json(out if isinstance(req, list) else out[0])


class Limited:
    """只讀指定長度的輸入，給轉送上傳用。"""

    def __init__(self, f, n):
        self.f, self.left = f, n

    def read(self, size=-1):
        data = self.f.read(min(self.left, size if size and size > 0 else 1 << 16))
        self.left -= len(data)
        return data


class GuestHandler(Handler):
    """給組員用的入口（加密連線）。只有加入、領工作，以及 people.guest 允許的功能。"""
    OWNER = False
    timeout = 75

    def _language(self):
        return ""                # 每位組員自己選，存在他的瀏覽器裡

    def setup(self):
        self.request.settimeout(15)
        self.request = self.server.tls.wrap_socket(self.request, server_side=True)
        super().setup()

    def _dispatch(self):
        u = urlsplit(self.path)
        path, q, pl = unquote(u.path), {k: v[-1] for k, v in parse_qs(u.query).items()}, self.app.hub.people
        host = self.headers.get("Host", "")
        if pl.cut_off(host):
            self.close_connection = True
            return
        if path == "/link/join" and self.command == "POST":
            try:
                return self._json(pl.join(self._body(SMALL)))
            except NeedName:
                raise link.LinkError(tr("請填你的名字"))
            except link.LinkError:
                time.sleep(0.5)
                raise
        if path.startswith("/link/"):
            who = pl.auth(self._bearer())
            if who and path != "/link/leave":
                pl.hold(who)
                pl.came(who["id"], host)
            return self._link(who, path[6:], q) if who else self._error(401, tr("通行證無效"))
        if path == "/api/ping":
            return self._json({"app": "agenthub", "guest": True})
        if not path.startswith("/api/"):
            return self._static(path)
        # 組員的 AgentHub 帶通行證；直接用瀏覽器進來的人帶 cookie，這時要檢查請求真的來自這個網頁
        origin, token = self.headers.get("Origin"), self._cookie()
        ours = not origin or urlsplit(origin).netloc.lower() == self.headers.get("Host", "").lower()
        if path == "/api/login" and self.command == "POST" and ours:
            try:
                token, code, p = pl.web_login(self._body(SMALL), device(self.headers.get("User-Agent", "")))
            except NeedName:
                return self._json({"need_name": True, "team": pl.my_name()})      # 走到這裡代表邀請是真的
            except link.LinkError:
                time.sleep(0.5)
                raise
            return self._json({"ok": True, "passcode": code, "name": p["name"]}, extra=[self._keep(token, 31536000)])
        if path == "/api/logout" and self.command == "POST" and ours:
            pl.web_logout(token)
            return self._json({"ok": True}, extra=[self._keep("", 0)])
        who = pl.auth(self._bearer()) or (pl.web_auth(token) if ours else None)
        if not who:
            return self._error(401, tr("請先登入"))
        pl.hold(who)
        pid = who["id"]
        pl.came(pid, host)
        if path == "/api/ticket" and self.command == "POST":
            return self._json(pl.opened(who, str(self._body(SMALL).get("passcode") or "")))
        page = (pid, q.get("page", "")[:20])
        if path == "/api/alive" and self.command == "POST":
            return self._json({"ok": pl.awake(page, True)})
        if path == "/api/events" and self.command == "GET":
            pl.awake(page, "new")

            def allow(e):
                if e is None:
                    return pl.server and not pl.cut_off(host) and pl.awake(page) and (pl.auth(self._bearer()) or pl.web_auth(token))         # 離開團隊、被登出，畫面就停在這裡
                return e["t"] in ("missions", "people", "agents", "usage") or e["t"] in ("mission", "live", "doc") and pl.visible(e.get("id"), pid)
            pl.look(pid, 1)
            try:
                return self._events(allow)
            finally:
                pl.look(pid, -1)
        if path == "/api/upload" and self.command == "PUT":
            if not pl.acts(who):
                raise Denied(pl.readonly_note())
            return self._upload(q)
        m = re.fullmatch(r"/api/(files|turns)/(\d+)(/file)?", path)
        if m and self.command == "GET" and (m.group(1) == "files") != bool(m.group(3)):
            row = self.app.db.one("SELECT * FROM %s WHERE id=?" % m.group(1), int(m.group(2)))
            if not row or not pl.visible(row["mission_id"], pid):
                raise LookupError
            return self._turn_file(row["id"], q) if m.group(3) else self._file(row["store"], row["name"], q)
        m = re.fullmatch(r"/api/missions/(\w+)/file", path)
        if m and self.command == "GET":
            pl.may_browse(who, m.group(1))
            return self._folder_file(m.group(1), q, True)
        body = self._body() if self.command in ("POST", "PATCH", "DELETE") else {}
        if not path.startswith("/api/") or not isinstance(body, dict):
            raise LookupError
        self._json(pl.guest(self.app, who, self.command, path.strip("/").split("/")[1:], q, body))

    def _cookie(self):
        for part in self.headers.get("Cookie", "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == "agenthub_team":
                return v
        return ""

    def _keep(self, token, age):
        return "Set-Cookie", "agenthub_team=%s; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=%d" % (token, age)

    def _link(self, who, path, q):
        """組員的 AgentHub 用的介面：回報自己提供什麼、領工作、送回進度。"""
        pl, cmd = self.app.hub.people, self.command
        if cmd == "PUT" and path == "fetch":
            uid, _ = self._receive()
            return self._json(pl.fetched(who, q.get("id"), path=self.app.uploads / uid))
        if cmd == "POST" and path in ("poll", "offer", "bye", "leave", "fetch"):
            d = self._body()
            out = pl.poll(who, d) if path == "poll" else pl.offer(who, d) if path == "offer" else pl.bye(who["id"]) if path == "bye" else \
                pl.remove(who["id"]) if path == "leave" else pl.fetched(who, d.get("id"), error=d.get("error"), data=d.get("data"))
            if pl.cut_off(self.headers.get("Host", "")):      # 等的時候網址收回了：不回答，他就會改試別的位址
                self.close_connection = True
                return
            return self._json(out or {"ok": True})
        m = re.fullmatch(r"turn/(\d+)/(events|tool|done|inbox|upload)", path)
        if not m:
            raise LookupError
        turn, what = int(m.group(1)), m.group(2)
        if cmd == "POST" and what in ("events", "tool", "done"):
            d = self._body()
            return self._json({"events": pl.events, "tool": pl.tool, "done": pl.finish}[what](who, turn, d))
        if cmd == "GET" and what == "inbox":
            got = pl.inbox(who, turn, q.get("name"))
            if isinstance(got, list):
                return self._json(got)
            at = min(max(0, int(q.get("at") or 0)), got.stat().st_size)          # 上次斷在這裡，從這裡接著傳
            return self._file(str(got), got.name, {}, [("X-Sha256", sha256(got)), ("X-At", str(at))], at)
        if cmd == "PUT" and what == "upload":
            pl.job(who, turn)
            return self._upload(q)
        raise LookupError


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = not WINDOWS    # Windows 上這個選項會讓兩個程式同時綁同一個埠
    request_queue_size = 64

    def handle_error(self, request, client_address):
        """對方直接切斷連線（關掉網頁、agent 結束）很平常，不當成錯誤。"""
        if not isinstance(sys.exc_info()[1], ConnectionError):
            log.error("connection: %s", traceback.format_exc())


class TeamServer(Server):
    """給組員連的加密入口。每條連線在自己的執行緒裡握手，慢的人不會卡住別人。"""
    tls = None
    room = threading.BoundedSemaphore(400)       # 入口可能開在公開網路上：同時的連線有上限，不會拖垮整台電腦

    def process_request(self, request, client_address):
        if not self.room.acquire(blocking=False):
            return self.shutdown_request(request)
        super().process_request(request, client_address)

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.room.release()

    def handle_error(self, request, client_address):
        log.debug("team connection %s: %s", client_address, traceback.format_exc(limit=1))


def serve_team(app, bind, port):
    s = TeamServer((bind, port), type("G", (GuestHandler,), {"app": app}))
    cert, key, _ = app.hub.people.cert()
    s.tls = link.server_context(cert, key)
    threading.Thread(target=s.serve_forever, name="team-server", daemon=True).start()
    return s


def serve(app, port):
    """從 port 開始找第一個能用的埠。"""
    handler = type("H", (Handler,), {"app": app})
    for p in [p for p in range(port, port + 20) if p == port or p != link.PORT] + [0]:      # 組員入口的埠要留著
        try:
            return Server(("127.0.0.1", p), handler)
        except OSError:
            continue
    raise RuntimeError(tr("找不到可用的連接埠"))
