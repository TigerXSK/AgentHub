"""加入別人的團隊（組員自己電腦上的這一邊）。

連線一律由這裡主動連出去，所以組員的電腦不用開放任何連接埠。收到工作後，用自己的登入在自己的資料夾
裡執行 agent，再把進度、用量與結果送回去。可以做什麼（權限）、一天最多用多少，都在這台電腦上把關，
對方改不了。
"""
import base64
import http.client
import json
import logging
import os
import re
import secrets
import socket
import ssl
import sys
import threading
import time
import traceback
import uuid
from pathlib import Path
from urllib.parse import quote

from . import __version__, carry, files as filelib, link, quota, talks, tools
from .adapters.base import Result, Turn
from .db import now
from .docs import DocError, disk_read, disk_write
from .crew import free_name, lent, own_talk, source
from .paths import WINDOWS, default_workspace, safe_filename, slug, write_private
from .people import GIVE_UP, PERMISSIONS, POLL, allowed, clean, day_start, fill_paths, new_range
from .i18n import lang, tr

log = logging.getLogger("agenthub")
BROKEN = (OSError, http.client.HTTPException, ValueError)


class Out(link.LinkError):
    """通行證失效：已經不在這個團隊裡。"""


class Over(link.LinkError):
    """這一回合在對方那邊已經結束。"""


class Wait(link.LinkError):
    """已經申請加入，等主持人同意。"""


class Refused(link.LinkError):
    """對方明確拒絕這個請求，重試也沒用。"""


class Client:
    """對指揮台的一條長連線；一次只給一個執行緒用。"""

    def __init__(self, team):
        self.team, self.con, self.lock = team, None, threading.Lock()

    def close(self):
        c, self.con = self.con, None
        if c:
            c.close()

    def call(self, method, path, body=None, file=None, timeout=30, raw=False):
        with self.lock:
            for fresh in (False, True):
                old = self.con is not None
                try:
                    return self._once(method, path, body, file, timeout, raw)
                except (http.client.HTTPException, OSError) as e:
                    self.close()
                    # 閒置太久的連線會被對方關掉，換一條新的再試一次；所有請求都能安全重送
                    if fresh or not old or isinstance(e, socket.timeout):
                        raise

    def _once(self, method, path, body, file, timeout, raw):
        if not self.con or not self.con.sock:      # 對方可能在上一個回應後關了連線
            self.con = self.team.connect(timeout)
        self.con.sock.settimeout(timeout)
        head = {"Authorization": "Bearer " + self.team.row["token"], "X-Lang": lang()}
        if file:
            head["Content-Length"] = str(os.path.getsize(file))
            with open(file, "rb") as f:
                self.con.request(method, path, body=f, headers=head)
        else:
            self.con.request(method, path, body=None if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8"),
                             headers=dict(head, **{"Content-Type": "application/json"}))
        r = self.con.getresponse()
        if r.status == 200 and raw:
            return r                      # 呼叫的人要自己讀完
        data = r.read()
        d = json.loads(data.decode("utf-8")) if data else {}
        if r.status == 200:
            return d
        msg = str(d.get("error") or tr("對方回應錯誤（%d）") % r.status)
        raise {401: Out, 410: Over, 423: Wait}.get(r.status, Refused)(msg)


class Team:
    """已加入的一個團隊：保持連線、領工作、執行。"""

    def __init__(self, owner, row):
        self.owner, self.hub, self.row, self.id = owner, owner.hub, row, row["id"]
        self.boot = secrets.token_hex(8)
        self.online, self.error, self.out, self.waiting = False, "", False, False
        self.addr, self.works, self.stop = None, {}, threading.Event()
        self.sent, self.sent_at, self.ids = "", 0, {}
        self.offering = threading.Lock()           # 依序送出，舊的內容才不會蓋掉新的
        self.limit_ok = {}               # 本人按過「仍要繼續」的 (任務, 自己的 agent) -> 到什麼時候
        self.client = Client(self)

    def start(self):
        threading.Thread(target=self._loop, name="team-" + self.id, daemon=True).start()

    # ---- 連線 ----
    def connect(self, timeout=30):
        if not self.addr:
            r = self.row
            self.addr = link.reach([link.parse_address(r["manual"])] if r.get("manual") else [tuple(a) for a in r["addrs"]], r["fp"])
        c = link.Connection(self.addr[0], self.addr[1], self.row["fp"], timeout=timeout)
        try:
            c.connect()
        except OSError:
            self.addr = None             # 對方可能換了位址，下次重新找
            raise
        return c

    def _loop(self):
        delay, heard = 1, time.time()
        while not self.stop.is_set():
            try:
                self.offer()
                self.waiting = False
                self._state(True)
                r = self.client.call("POST", "/link/poll", {"boot": self.boot, "running": list(self.works),
                                                            "ending": [t for t, w in self.works.items() if w.cancel.is_set()]}, timeout=POLL + 15)
                delay, heard = 1, time.time()
                if self.stop.is_set():
                    return
                if r.get("offer"):
                    self.sent = ""
                for j in r.get("jobs") or []:
                    if j["turn"] not in self.works:
                        w = self.works[j["turn"]] = Work(self, j)
                        threading.Thread(target=w.run, name="team-turn-%d" % j["turn"], daemon=True).start()
                for t in r.get("stop") or []:
                    if t in self.works:
                        self.works[t].halt()
                for f in r.get("fetch") or []:
                    threading.Thread(target=self._fetch, args=(f,), daemon=True).start()
            except Out as e:
                self.out = True
                self._state(False, tr("對方沒有同意你加入。") if self.waiting else tr("你已經不在這個團隊裡了。"))
                for w in list(self.works.values()):
                    w.halt()
                return
            except Wait as e:
                self.waiting = True
                self._state(False, str(e))
                self.sent = ""
                if self.stop.wait(3):
                    return
            except (link.LinkError, *BROKEN) as e:
                self._state(False, str(e) if isinstance(e, link.LinkError) else tr("連線中斷，正在重試。"))
                self.sent = ""            # 下次先真的連上再說「已連線」
                if self.stop.wait(delay):
                    return
                delay = min(4 if time.time() - heard < 300 else 30, delay * 2)      # 剛斷線時勤一點，很快就接回來
            except Exception:
                log.error("team %s: %s", self.id, traceback.format_exc())
                self.stop.wait(10)

    def _state(self, online, error=""):
        if (online, error) != (self.online, self.error):
            self.online, self.error = online, error
            self.hub.notify("teams")

    # ---- 提供的 agent ----
    def used_today(self, aid):
        return self.hub.db.val("SELECT coalesce(sum(cost),0) FROM usage WHERE mission_id=? AND agent_id=? AND ts>=?",
                               "t:" + self.id, aid, day_start())

    def spent(self, aid):
        return self.hub.db.val("SELECT coalesce(sum(cost),0) FROM usage WHERE mission_id=? AND agent_id=?", "t:" + self.id, aid)

    def tokens_today(self, aid):
        return self.hub.db.val("SELECT coalesce(sum(inp+cr+w5+w1+out),0) FROM usage WHERE mission_id=? AND agent_id=? AND ts>=?",
                               "t:" + self.id, aid, day_start())

    def ours(self):
        """開這個團隊的是使用者自己的另一台電腦，而且他在這台上同意過從那邊叫這裡的對話：最多做到哪裡。沒有就是空字串。"""
        return self.row.get("talks", "") if self.row.get("own") else ""

    def whole(self):
        """他也同意從那邊叫這裡的每一個 agent：最多做到哪裡。1.32 只同意過對話的，要再問一次。"""
        return self.ours() if self.row.get("whole") else ""

    def terms(self, a):
        """這個 agent 用什麼條件提供給這個團隊；沒有提供就是 None。自己的另一台電腦不用一個一個開。"""
        s = self.row["shares"].get(a["id"])
        return s if s is not None else open_share(self.whole()) if self.whole() and lent(a) else None

    def loose(self, a, permission, others=False):
        """這個 agent 為什麼不能替這個團隊做事；可以就回傳空字串。others：那個任務裡還有別人。"""
        ours = self.ours()
        if own_talk(a):
            return "" if ours else tr("這台電腦還沒有同意讓「%s」的電腦叫這裡的對話。") % self.row["team"]
        return "" if self.whole() and not others else self.hub.loose(a, permission)          # 只有自己的任務，和在這台電腦上用一樣

    def _why(self, a):
        """現在不能工作的原因。"""
        acc, d = a["config"].get("account"), self.hub.detected.get(a["provider"]) or {}
        login = self.hub.accounts.state.get(acc, {}).get("login") if acc else d.get("login")
        name = self.row["me"]
        if own_talk(a) and a["away"] and not any(w.on and w.agent["id"] == a["id"] for w in list(self.works.values())):
            return a["away"]
        why = self.loose(a, allowed(a["permission"], (self.terms(a) or {"allow": "read"}).get("allow")))
        if why:
            return tr("%s 的這個 agent 不能提供給別人：%s") % (name, why)
        if d.get("installed") is False:
            return tr("%s 的電腦上沒有安裝 %s。") % (name, self.hub.adapters[a["provider"]].label)
        return tr("%s 需要重新登入 %s。") % (name, self.hub.adapters[a["provider"]].label) if login is False else ""

    def describe(self):
        h, out, accs = self.hub, [], set()
        for a in h.agents():
            s = self.terms(a)
            if a["owner"] or s is None or own_talk(a) and not self.ours():
                continue
            ad, acc = h.adapters[a["provider"]], a["config"].get("account", "")
            accs.add((ad.usage_source, acc))
            out.append({"id": a["id"], "name": a["name"], "provider": a["provider"], "model": a["model"], "effort": a["effort"], "role": a["role"],
                        "permission": allowed(a["permission"], s.get("allow")), "account": acc, "account_name": h.accounts.name(acc), **{k: s.get(k) for k in ("cap", "tokens")}, "lines": quota.lines(s),
                        "meter": h.meter(a), "used_tokens": self.tokens_today(a["id"]),
                        "same": next((quota.code(self.row["fp"], q["source"], q["who"]) for q in h.quotas() if (q["source"], q["account"]) == (ad.usage_source or source(a), acc)), ""),
                        "used": round(self.used_today(a["id"]), 6), "why": self._why(a), "efforts": list(ad.efforts),
                        **({"own": True} if own_talk(a) or a["id"] not in self.row["shares"] else {}), **({"most": self.ours()} if self.whole() else {}),
                        **({"most": self.ours(), **{k: a["config"][k] for k in ("talk", "folder", "kind") if a["config"].get(k)}} if own_talk(a) else {}),
                        "models": [{"id": m["id"], "name": m.get("name") or m["id"]} for m in h.models(a["provider"], acc)[0]]})
        limits = [{k: r[k] for k in ("source", "account", "win", "used", "resets", "ts")} for r in h.usage.limits() if (r["source"], r["account"]) in accs]
        from .cli import me
        return {**({"ours": {"talks": self.ours(), "whole": bool(self.whole()), "cmd": me(), "accounts": self.accounts() if self.whole() else []}} if self.row.get("own") else {}), "os": "windows" if WINDOWS else "mac" if sys.platform == "darwin" else "linux" if sys.platform.startswith("linux") else "other", "version": __version__, "parallel": h.setting("max_parallel"),
                "limit_stop": h.setting("limit_stop"), "agents": out, "limits": limits}

    def accounts(self):
        """這台電腦上登入了哪些認得出來的帳號：讓使用者的另一台電腦知道，哪些 agent 在這裡也能工作。只給代碼，不給信箱。"""
        out = []
        for q in self.hub.quotas():
            c = quota.code(self.row["fp"], q["source"], q["who"]) if q["login"] is not False else ""
            if c:
                out.append({"provider": q["source"], "account": q["account"], "same": c})
        return out

    def offer(self, client=None, force=False):
        with self.offering:
            self._offer(client, force)

    def _offer(self, client, force):
        d = self.describe()
        sig = json.dumps(d, sort_keys=True)
        if sig == self.sent and not force and time.time() - self.sent_at < 120:
            return
        r = (client or self.client).call("POST", "/link/offer", d)
        self.sent, self.sent_at = sig, time.time()
        self.ids = r.get("ids") or {}
        addrs, web = [list(a) for a in r.get("addrs") or []][:40], lambda a: str(a[0]).startswith("https://")
        if addrs and not any(map(web, addrs)):          # 公開網址暫時收回：記著，下次打開時人在外面也連得回來
            addrs += [a for a in self.row["addrs"] if web(a)][:1]
        fresh = {"team": clean(r.get("team"), 20) or self.row["team"], "addrs": addrs or self.row["addrs"], "readonly": bool(r.get("readonly")), "own": bool(r.get("own")), "trust": str(r.get("trust") or "")}
        moved = bool(self.row.get("own")) != fresh["own"]
        if any(self.row.get(k) != v for k, v in fresh.items()):
            self.row.update(fresh)
            self.owner.save()
            self.hub.notify("teams")
        if moved:                    # 剛變成（或不再是）使用者自己的電腦：能提供的不一樣了，馬上再說一次
            self._offer(client, True)

    def push(self):
        """設定剛改過，馬上告訴對方，不等下一輪。"""
        def go():
            c = Client(self)
            try:
                self.offer(c, True)
            except (link.LinkError, *BROKEN):
                self.sent = ""
            finally:
                c.close()
        if not self.out:
            threading.Thread(target=go, name="team-push", daemon=True).start()

    # ---- 使用者從他另一台電腦上，叫這裡的對話 ----
    def _talk(self, f, c):
        h, most, mine = self.hub, self.ours(), self.row["shares"]
        if not most:
            raise filelib.FileError(self.loose({"provider": "live"}, ""))
        if f["do"] == "talks":
            return {"rows": talks.listing(h, str(f.get("source") or ""))}
        if f["do"] == "agent":
            return self._agent(f, c)
        a = h.agent(str(f["agent"])) if f.get("agent") else next((x for x in h.agents() if not x["owner"] and (x["config"].get("talk") or {}).get("sid") == f.get("sid")), None)
        if f.get("agent") and not (a and not a["owner"] and not a["archived"] and self.terms(a) is not None and (self.whole() or own_talk(a))):
            raise filelib.FileError(tr("找不到這個 agent"))
        if f["do"] == "drop":
            h.archive_agent(a["id"])
            mine.pop(a["id"], None)
        else:
            kw = {k: f[k] for k in ("name", "model", "effort", "role") if k in f}
            if not a:
                kw["name"] = free_name(h, kw["name"])
                a = h.save_agent(dict(kw, provider=f["provider"], permission=allowed(f["permission"], most), config={"talk": {"sid": f["sid"]}}))
            elif f.get("agent"):
                h.save_agent(dict(kw, **({} if a["provider"] == "live" else {"permission": allowed(f["permission"], most)})), a["id"])
            mine[a["id"]] = open_share(most)
        self.owner.save()
        self.offer(c, True)
        self.hub.notify("teams")
        return {"rid": a["id"]}

    def _agent(self, f, c):
        """同一個帳號的 agent 也要能在這台工作：照那邊的設定準備一個，已經有的就更新。只用這台原本登入的帳號，做到哪裡在這台改。"""
        h, most = self.hub, self.whole()
        if not most:
            raise filelib.FileError(tr("這台電腦還沒有同意讓「%s」的電腦叫這裡的 agent。") % self.row["team"])
        a = h.agent(str(f["agent"])) if f.get("agent") else None
        if f.get("agent") and not (a and not a["owner"] and not a["archived"] and self.terms(a) is not None):
            raise filelib.FileError(tr("找不到這個 agent"))
        kw = {k: str(f[k]) for k in ("name", "model", "effort", "role") if k in f}
        if a:
            if kw.get("name", a["name"]).lower() != a["name"].lower():
                kw["name"] = free_name(h, kw["name"], a["id"])
        else:
            at = next((x for x in self.accounts() if x["provider"] == f.get("provider") and x["same"] == f.get("same")), None)
            if not at:
                raise filelib.FileError(tr("這台電腦沒有登入這個帳號。"))
            a = next((x for x in h.agents() if not x["owner"] and lent(x) and not own_talk(x) and (x["provider"], x["config"].get("account", "")) == (at["provider"], at["account"]) and x["name"].lower() == kw["name"].lower()), None)
            if not a:           # 這台本來就有的，權限照使用者在這台設定的
                kw.update(permission=allowed(f.get("permission"), most), provider=at["provider"], name=free_name(h, kw["name"]), config={"account": at["account"]})
        a = h.save_agent(kw, a and a["id"])
        self.offer(c, True)
        return {"rid": a["id"]}

    # ---- 對方想看某一回合改過的檔案 ----
    def _desk(self, f):
        """對方要看我的 agent 在他們任務裡的資料夾。只限為這個任務建立的那一個，而且這個 agent 還有提供給他們。"""
        root = self.row["dirs"].get("%s:%s" % (f.get("mission"), f.get("agent")))
        a = self.hub.agent(str(f.get("agent")))
        s = a and self.terms(a)
        if not root or s is None or not os.path.isdir(root):
            raise filelib.FileError(tr("他還沒有在這個任務裡做過事，所以沒有資料夾。"))
        if f["do"] == "tree":
            return filelib.listing(root, f.get("path"), True)
        p = filelib.within(root, f.get("path"), True)
        if f["do"] not in ("file", "read", "save") or not p.is_file():
            raise LookupError
        if f["do"] == "read":
            return disk_read(p, f.get("same") or "")
        if f["do"] == "save":
            if allowed(a["permission"], s.get("allow")) == "read":
                raise filelib.FileError(tr("「%s」的主人只開放看檔案，不能改。") % a["name"])
            return disk_write(p, base64.b64decode(f["raw"]), f["was"])
        if p.stat().st_size > filelib.MAX_BYTES:
            raise filelib.FileError(tr("檔案超過 500 MB：%s") % p.name)
        return p

    def _fetch(self, f):
        c = Client(self)
        try:
            if f.get("do"):
                try:
                    got = self._talk(f, c) if f["do"] in ("talks", "talk", "agent", "drop") else self._desk(f)
                except self.hub.Error as e:
                    raise filelib.FileError(str(e))
                except LookupError:
                    raise filelib.FileError(tr("找不到這個檔案"))
                except DocError as e:
                    raise filelib.FileError(str(e))
                except (OSError, ValueError, TypeError) as e:
                    raise filelib.FileError(isinstance(e, OSError) and filelib.trouble(e) or tr("找不到這個檔案"))
                if isinstance(got, dict):
                    c.call("POST", "/link/fetch", {"id": f["id"], "data": got})
                else:
                    c.call("PUT", "/link/fetch?id=" + f["id"], file=got, timeout=120)
                return
            row = self.hub.db.one("SELECT * FROM shared_turns WHERE team=? AND turn=?", self.id, int(f["turn"]))
            if not row or f["path"] not in json.loads(row["changed"]):
                raise filelib.FileError(tr("找不到這個檔案"))
            p = self.hub.files.resolve(f["path"], [row["cwd"]])
            c.call("PUT", "/link/fetch?id=" + f["id"], file=p, timeout=120)
        except filelib.FileError as e:
            try:
                c.call("POST", "/link/fetch", {"id": f["id"], "error": str(e)})
            except (link.LinkError, *BROKEN):
                pass
        except (link.LinkError, *BROKEN) as e:
            log.info("fetch: %s", e)
        finally:
            c.close()

    def folder(self, mission, agent):
        """這位 agent 在這個任務的資料夾。任務改名也不會換地方。"""
        key = mission["id"] + ":" + agent["id"]
        d = self.row["dirs"].get(key)
        if not d:
            base = Path(self.hub.db.get_setting("workspace") or default_workspace()).expanduser()
            d = str(base / (tr("%s的團隊") % slug(self.row["team"], 20)) / ("%s-%s" % (slug(mission["title"], 30), slug(mission["id"][:4]))) / slug(agent["name"]))
            if d in self.row["dirs"].values():
                d += "-" + agent["id"][:4]
            self.row["dirs"][key] = d
            self.owner.save()
        (Path(d) / "inbox").mkdir(parents=True, exist_ok=True)
        return d


SAME = object()          # 沒有提到，照原本的


def open_share(most):
    """借給自己的另一台電腦：不另外設用量上限，和在這台電腦上用一樣。"""
    return {"cap": None, "tokens": None, "lines": {}, "allow": most}


class Work:
    """替團隊做的一回合。也當作 MCP 的工作身分：agent 呼叫工具時會轉給對方的指揮台執行。"""

    def __init__(self, team, job):
        self.team, self.hub, self.job, self.turn = team, team.hub, job, int(job["turn"])
        self.is_leader = bool(job.get("leader"))
        self.cancel, self.dead, self.over, self.on = threading.Event(), False, False, False
        self.token = secrets.token_urlsafe(24)
        self.started = now()
        self.handed, self.waiting, self.given = [], False, ([], [])          # 這一回合傳過的檔案、有沒有在等回答、自動附上的檔案
        self.queue, self.seq, self.lock, self.more, self.ended = [], 0, threading.Lock(), threading.Event(), False
        self.client, self.toolc = Client(team), Client(team)
        self.sent = {}               # 用量紀錄 -> 已回報的輸出 token 數
        self.lims = {}
        self.cwd = self.dir = ""
        self.agent, self.model, self.mark = None, "", None

    def halt(self, dead=False):
        self.dead = self.dead or dead
        self.cancel.set()

    # ---- 與指揮台溝通：斷線就一直重試，直到對方說這一回合已經結束 ----
    def ask(self, client, method, path, body=None, file=None, patience=GIVE_UP + 300, raw=False):
        end, delay = time.time() + patience, 0.5
        while True:
            try:
                return client.call(method, "/link/turn/%d/%s" % (self.turn, path), body, file, timeout=120, raw=raw)
            except Over:
                self.halt(dead=True)
                raise
            except link.LinkError as e:
                if isinstance(e, (Out, Refused)) or time.time() > end:
                    raise
            except BROKEN:
                if time.time() > end:
                    raise link.LinkError(tr("和團隊的連線中斷太久"))
            if self.team.stop.wait(delay):
                raise link.LinkError(tr("AgentHub 正在關閉"))
            delay = min(10, delay * 2)

    def push(self, kind, kw):
        with self.lock:
            last = self.queue[-1] if self.queue else None
            if kind == "live" and last and last[0] == "live":      # 打字中的片段合併成一則，省流量
                if kw.get("reset"):
                    last[1].update(kw)
                else:
                    last[1]["text"] = (last[1].get("text", "") + kw.get("text", ""))[-4000:]
                return
            self.queue.append([kind, dict(kw)])
        self.more.set()

    def _sender(self):
        try:
            while True:
                self.more.wait(1)
                with self.lock:
                    batch, self.queue = self.queue[:400], self.queue[400:]
                    if not self.queue:
                        self.more.clear()
                if batch:
                    self.seq += 1
                    self.ask(self.client, "POST", "events", {"seq": self.seq, "events": batch})
                    time.sleep(0.2)
                elif self.ended:
                    return
        except link.LinkError as e:
            log.info("team turn %s: %s", self.turn, e)
            self.halt(dead=True)

    # ---- 檔案 ----
    def sync(self):
        """把還沒有的收件匣檔案拿回來。"""
        box = Path(self.dir) / "inbox"
        for f in self.ask(self.toolc, "GET", "inbox"):
            name = str(f["name"])
            if name != safe_filename(name, cut=False) or (box / name).exists():
                continue
            tmp = box / (".part-" + uuid.uuid4().hex)
            try:
                self._pull(name, tmp)
                os.replace(tmp, box / name)
            finally:
                if tmp.exists():
                    tmp.unlink()

    def _pull(self, name, tmp):
        """下載一個檔案。傳到一半斷線就從斷掉的地方接著傳；太久沒有進展才放棄。"""
        at, last, delay, wrong = 0, time.time(), 0.5, 0
        tmp.touch()
        while True:
            r = self.ask(self.toolc, "GET", "inbox?name=%s&at=%d" % (quote(name), at), raw=True)
            whole, left = r.getheader("X-Sha256"), int(r.getheader("Content-Length") or 0)
            try:
                with open(tmp, "r+b") as out:
                    out.truncate(int(r.getheader("X-At") or 0))        # 舊版的對方不會接著傳，那就從頭來
                    out.seek(0, 2)
                    while left:
                        chunk = r.read(min(left, 1 << 18))
                        if not chunk:
                            break
                        out.write(chunk)
                        left -= len(chunk)
                    if not left:
                        r.read()                   # 讀到底，這條連線才能接著用
            except (http.client.HTTPException, ConnectionError, socket.timeout, ssl.SSLError):
                pass
            size = tmp.stat().st_size
            if not left:
                if filelib.sha256(tmp) == whole:
                    return
                size, wrong = 0, wrong + 1           # 內容不對：從頭再拿一次，還是不對就說清楚
            if size > at:
                last, delay = time.time(), 0.5
            if wrong > 1 or time.time() - last > GIVE_UP:
                raise link.LinkError(tr("檔案「%s」傳輸不完整") % name)
            at = size
            self.toolc.close()
            if self.cancel.is_set() or self.team.stop.wait(delay):
                raise link.LinkError(tr("檔案「%s」傳輸不完整") % name)
            delay = min(10, delay * 2)

    def _upload(self, args):
        """工具參數裡的檔案先傳到對方的指揮台，再換成代號。"""
        args = dict(args)
        for k in ("files", "paths"):
            if args.get(k):
                paths = [args[k]] if isinstance(args[k], str) else args[k]
                out = []
                for p in paths:
                    src = self.hub.files.resolve(str(p), [self.cwd, self.dir])
                    if src.stat().st_size > filelib.MAX_BYTES:
                        raise filelib.FileError(tr("檔案超過 500 MB：%s") % src.name)
                    r = self.ask(self.toolc, "PUT", "upload?name=" + quote(src.name), file=src)
                    out.append({"upload": r["id"], "name": r["name"]})
                    self.handed.append([r["name"], filelib.sha256(src), src.stat().st_size])
                args[k] = out
        return args

    def call_tool(self, name, args):
        """回傳 (文字, 是否錯誤)。"""
        try:
            r = self.ask(self.toolc, "POST", "tool", {"call": uuid.uuid4().hex, "name": name, "args": self._upload(args)})
            if name == "read_messages":
                self.sync()
            self.waiting = self.waiting or name in ("ask_user", "request_helper") or name == "send_message" and bool(args.get("expect_reply"))
            return fill_paths(str(r["text"]), self.cwd, self.dir), bool(r["bad"])
        except filelib.FileError as e:
            return str(e), True
        except (link.LinkError, OSError, http.client.HTTPException) as e:
            return tr("工具執行失敗：%s") % e, True

    # ---- 用量：先記在自己的帳本，再回報 ----
    def _emit(self, kind, kw):
        db, usage, a = self.hub.db, self.hub.usage, self.agent
        ad = self.hub.adapters[a["provider"]]
        src, acc, where = ad.usage_source or a["provider"], a["config"].get("account", ""), "t:" + self.team.id
        if kind == "session" and kw.get("id"):
            self.sid = kw["id"]
            usage.bind_session(src, self.sid, where, a["id"], past=not a["config"].get("talk"))
            self.push("session", {"id": self.sid})
        elif kind == "usage":
            key = kw.get("key") or "team:%s:%d:%s" % (self.team.id, self.turn, secrets.token_hex(4))
            usage.ingest([{"k": key, "s": src, "sid": self.sid, "th": "", "sub": 0, "cwd": self.cwd, "m": kw["model"], "t": now(), "i": kw["i"], "cr": kw["cr"],
                           "w5": kw["w5"], "w1": kw["w1"], "o": kw["o"], "r": kw["r"], "mission": where, "agent": a["id"]}], account=acc)
            if "cost" in kw or kw.get("free"):
                db.run("UPDATE usage SET cost=? WHERE key=?", kw.get("cost") or 0, key)
            self.push("usage", dict({k: kw[k] for k in ("model", "i", "cr", "w5", "w1", "o", "r")}, key=key, **({"cost": kw["cost"]} if "cost" in kw else {})))
            self._check_cap()
        elif kind == "scan":
            usage.scan_files(kw["files"], acc)
            rows = db.all("SELECT * FROM usage WHERE source=? AND sid=? AND ts>=?", src, self.sid, self.started - 5)
            if not rows and kw.get("final") and kw.get("fallback"):
                u, cached = kw["fallback"], kw["fallback"].get("cached_input_tokens") or 0
                return self._emit("usage", {"model": self.model, "cr": cached, "w5": 0, "w1": 0, "i": max(0, (u.get("input_tokens") or 0) - cached),
                                            "o": u.get("output_tokens") or 0, "r": u.get("reasoning_output_tokens") or 0})
            for r in rows:
                if self.sent.get(r["key"]) != r["out"]:
                    self.sent[r["key"]] = r["out"]
                    self.push("usage", {"key": r["key"], "model": r["model"], "i": r["inp"], "cr": r["cr"], "w5": r["w5"], "w1": r["w1"], "o": r["out"], "r": r["rsn"]})
            self._limits(src, acc)
            self._check_cap()
        elif kind == "limits":
            usage.set_limits(src, kw["win"], now(), account=acc)
            self.hub.notify("usage")
            self._limits(src, acc)
        else:
            self.push(kind, kw)

    def _limits(self, src, acc):
        for r in self.hub.usage.limits():
            if (r["source"], r["account"]) == (src, acc) and not r["expired"] and self.lims.get(r["win"]) != r["used"]:
                self.lims[r["win"]] = r["used"]
                self.push("limits", {k: r[k] for k in ("source", "win", "used", "resets", "ts")})

    def _extra(self):
        """在這個任務用自己的加購額度：(最多多少, 已用多少)；沒有同意過是 None。"""
        x = self.team.row.get("extra", {}).get(self.job["mission"]["id"]) or {}
        return (x["usd"], x["used"]) if self.agent["id"] in x.get("agents", ()) else None

    def _meter(self):
        """方案的額度用滿之後才增加的花費，記成加購額度（和 hub._meter_extra 一樣）。"""
        a = self.agent
        s = self.team.spent(a["id"])
        more, self.mark = s - (s if self.mark is None else self.mark), s
        x = self.team.row.get("extra", {}).get(self.job["mission"]["id"])
        if more > 0 and x and quota.full(self._rows()) and not self.hub._no_extra(a["provider"], a["config"].get("account", ""), True):
            x["used"] += more
            self.hub.teams.save()
            self.guard_limit()

    def _check_cap(self):
        self._meter()
        s, aid = self.team.terms(self.agent) or {}, self.agent["id"]
        cap, most = s.get("cap"), s.get("tokens")
        if (cap is not None and self.team.used_today(aid) >= cap or most is not None and self.team.tokens_today(aid) >= most) and not self.cancel.is_set():
            self.over = "share"
            self.cancel.set()

    def _limit_ok(self):
        ok, key = self.team.limit_ok, (self.job["mission"]["id"], self.agent["id"])
        return key in ok and (ok[key] is None or now() < ok[key])

    def _rows(self):
        src, a = self.hub.adapters[self.agent["provider"]].usage_source, self.agent
        return self.hub.usage.rows(src, a["config"].get("account", ""), self.model or str(self.job.get("model") or a["model"])) if src else []

    def _over(self, late=False):
        """我的訂閱額度裡，擋住他的那幾個上限（見 quota.held）。"""
        a = self.agent
        return quota.held(self._rows(), self.hub.setting("limit_stop"), quota.lines(self.team.terms(a)), late, self._limit_ok(), self._extra(),
                          self.hub.extra_on(a["provider"], a["config"].get("account", "")))

    def _out(self):
        """方案或加購額度真的用完時的說法；只是到停止線就回空字串。不寫金額，那是他自己的事。"""
        if self._extra():
            return tr("%s 給這個任務的加購額度花到上限了。")
        return tr("%s 的訂閱額度用完了。") if quota.full(self._rows()) else ""

    def guard_limit(self):
        """和自己任務裡的規則一樣：過了停止線可以收尾，再多就先停下來。"""
        if not self.cancel.is_set() and self._over(True):
            self.over = "limit"
            self.cancel.set()

    # ---- 執行 ----
    def run(self):
        sender = threading.Thread(target=self._sender, daemon=True)
        sender.start()
        notes, touched = "", []
        try:
            r, notes, touched = self._do()
        except (link.LinkError, filelib.FileError) as e:
            r = Result(False, error=str(e), kind="error")
        except Exception as e:
            log.error("team turn %s: %s", self.turn, traceback.format_exc())
            r = Result(False, error=isinstance(e, OSError) and filelib.trouble(e) or tr("AgentHub 內部錯誤：%s") % e, kind="error")
        if self.over:
            r = Result(False, error=(tr("%s 今天給團隊的額度用完了。") if self.over == "share" else self._out() or tr("%s 的訂閱額度快用完了，先停下來保留給他自己用。")) % self.team.row["me"], kind=self.over)
        elif self.cancel.is_set() and not r.ok:
            r.kind = "cancelled"
        if self.on:                  # 之後使用者自己在那段對話裡聊的，不算在這個任務
            self.hub.left[self.agent["id"]] = now()
            self.hub.usage.unbind_session(self.agent["provider"], self.sid)
            self.on = False
        self.hub.tokens.pop(self.token, None)
        self.ended = True
        self.more.set()
        sender.join()
        try:
            left = self.dead and [e for e in self.queue if e[0] == "usage"]
            if left:             # 對方說這一回合已經結束，之後才算出來的用量還是要讓他記到
                self.client.call("POST", "/link/turn/%d/events" % self.turn, {"seq": self.seq + 1, "events": left})
            if not self.dead:
                self.ask(self.client, "POST", "done", {"ok": r.ok, "text": r.text, "error": r.error, "kind": r.kind, "changed": touched, "notes": notes, "give": self.given[0], "left": self.given[1]})
        except (link.LinkError, *BROKEN) as e:
            log.info("team turn %s: %s", self.turn, e)
        finally:
            self.client.close()
            self.toolc.close()
            self.team.works.pop(self.turn, None)

    def _give(self, want, touched):
        """做好但還沒傳的檔案，自動傳給指派工作的人。"""
        past = self.hub.db.all("SELECT changed FROM shared_turns WHERE team=? AND cwd=? AND ts>=?", self.team.id, self.cwd, now() - float(want.get("age") or 0))
        give, left = carry.collect(self.cwd, touched, [n for x in past for n in json.loads(x["changed"] or "[]")], {"sent": list(want.get("sent") or []) + self.handed})
        out = []
        for p in give:
            try:
                r = self.ask(self.toolc, "PUT", "upload?name=" + quote(p.name), file=p)
                out.append({"upload": r["id"], "name": r["name"]})
            except (link.LinkError, OSError, http.client.HTTPException) as e:
                log.info("give %s: %s", p.name, e)
                left.append(p.name)
        self.given = out, left[:50]

    def _turn(self, a):
        """接著使用者的對話時，同一段一次只做一件事，前一件做完才輪到這一回合。回傳現在不能動的原因。"""
        while not self.cancel.is_set():
            with self.hub.lock:
                if not self.hub.using(a["id"], self):
                    why = talks.busy(self.hub, a)
                    self.on = not why
                    return why
            self.cancel.wait(0.5)
        return tr("已停止")

    def _do(self):
        h, team, j = self.hub, self.team, self.job
        a = self.agent = h.agent(str(j["agent"]))
        self.sid, me = str(j.get("session") or ""), team.row["me"]
        if not a or a["owner"] or a["archived"] or team.terms(a) is None:
            return Result(False, error=tr("%s 目前沒有提供這個 agent。") % me, kind="error"), "", []
        ad = h.adapters[a["provider"]]
        self._check_cap()
        if self.over:
            return Result(False), "", []
        over = self._over()
        if over:
            text = self._out()
            return Result(False, error=text % me if text else tr("%s 的 %s 訂閱額度（%s）已用 %.0f%%，超過他設定的保護線。") % (me, ad.label, quota.win_name(over[0]["win"]), over[0]["used"]), kind="limit"), "", []
        permission = allowed(allowed(a["permission"], (team.terms(a) or {"allow": "read"}).get("allow")), j.get("most"))
        why = team.loose(a, permission, bool(j.get("others")))         # 對方照理不會派來；派來了也不做，不能默默放行
        if why:
            return Result(False, error=tr("%s 的這個 agent 不能提供給別人：%s") % (me, why), kind="error"), "", []
        self.dir = team.folder(j["mission"], a)
        talk = a["config"].get("talk")
        home = (talk or a["config"]).get("folder") if own_talk(a) else ""
        if home and (not os.path.isdir(home) or j.get("others") and talks.wide(home)):          # 整個家目錄不能讓別人跟著碰得到
            home = ""
        self.cwd = team.row["folders"].get(j["mission"]["id"]) or home or self.dir
        if not os.path.isdir(self.cwd):
            return Result(False, error=tr("%s 設定的專案資料夾不見了，請他重新選擇。") % me, kind="error"), "", []
        if talk:
            self.sid = talk["sid"]               # 一定是他原本的那一段
            why = self._turn(a)
            if why:
                team.offer(self.toolc, True)         # 先讓對方知道現在不行，才不會馬上又派來
                return Result(False, error=why, kind="lost"), "", []
        job = str(j.get("job") or "")
        if job and (job != "compact" or not ad.compacts or not self.sid):
            return Result(False, error=tr("%s 的 AgentHub 不會做這件事。") % me, kind="error"), "", []
        if not job:
            self.sync()
        known = [m["id"] for m in h.models(a["provider"], a["config"].get("account", ""))[0]]
        self.model = str(j.get("model") or "")
        if self.model != a["model"] and self.model not in known:
            self.model = a["model"]
        effort = str(j.get("effort") or "")
        before = None if job else filelib.snapshot(self.cwd)
        scratch = h.data / "sessions" / ("t-" + team.id) / slug(j["mission"]["id"]) / a["id"]
        scratch.mkdir(parents=True, exist_ok=True)
        h.tokens[self.token] = self
        r = (ad.compact if job else ad.run)(Turn(
            agent=dict(a, is_leader=self.is_leader, hub_tools=tools.visible(self.is_leader), teammates=[str(x) for x in j.get("teammates") or []],
                       leader_name=str(j.get("leader_name") or "")),
            prompt=fill_paths(str(j["prompt"]), self.cwd, self.dir), cwd=self.cwd, model=self.model, effort=effort if effort in ad.efforts else a["effort"],
            permission=permission, inside=bool(own_talk(a) or not h.loose(a, permission)), session_id=self.sid, home=h.accounts.home(a["config"].get("account", "")),
            extra_dirs=[self.dir] if self.cwd != self.dir else [], mcp_url=h.base_url + "/mcp" if ad.mcp else "", mcp_token=self.token,
            scratch=str(scratch), call_tool=lambda n, x: self.call_tool(n, x)[0], cancel=self.cancel, emit=lambda kind, /, **kw: self._emit(kind, kw)))
        if job:
            return r, "", []
        notes = ""
        if r.ok and not ad.mcp and not ad.id.startswith("api-"):
            r.text, errors = tools.run_protocol(r.text, self.call_tool)
            notes = "\n".join(errors)
        touched = filelib.changed(before, filelib.snapshot(self.cwd))
        if isinstance(j.get("give"), dict) and r.ok and not self.waiting:
            self._give(j["give"], touched)
        h.db.run("INSERT OR REPLACE INTO shared_turns VALUES(?,?,?,?,?)", team.id, self.turn, self.cwd, json.dumps(touched, ensure_ascii=False), now())
        return r, notes, touched


class Teams:
    def __init__(self, hub):
        self.hub, self.file = hub, hub.data / "teams.json"
        try:
            rows = json.loads(self.file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            rows = []
        self.lock = threading.RLock()
        self.teams = {r["id"]: Team(self, r) for r in rows}

    def start(self):
        for t in self.teams.values():
            t.start()

    def close(self):
        """關閉程式：停下替團隊做的工作，並告訴對方我離線了。"""
        works = [w for t in self.teams.values() for w in t.works.values()]
        for w in works:
            w.halt()
        end = time.time() + 5
        while any(t.works for t in self.teams.values()) and time.time() < end:
            time.sleep(0.1)
        for t in self.teams.values():
            t.stop.set()

        def bye(t):
            c = Client(t)
            try:
                c.call("POST", "/link/bye", {}, timeout=3)
            except (link.LinkError, *BROKEN):
                pass
            finally:
                c.close()
        ts = [threading.Thread(target=bye, args=(t,), daemon=True) for t in self.teams.values() if t.online]
        for x in ts:
            x.start()
        end = time.time() + 3
        for x in ts:
            x.join(max(0, end - time.time()))

    def save(self):
        """通行證放在只有本人讀得到的檔案，不進資料庫。"""
        with self.lock:
            write_private(self.file, json.dumps([t.row for t in self.teams.values()], ensure_ascii=False))

    def get(self, tid):
        t = self.teams.get(tid)
        if not t:
            raise link.LinkError(tr("找不到這個團隊"))
        return t

    def join(self, code, name, address=""):
        d, name = link.decode_invite(code), clean(name, 20)
        if not name:
            raise link.LinkError(tr("請填你的名字"))
        if any(t.row["fp"] == d["fingerprint"] and not t.out for t in self.teams.values()):
            raise link.LinkError(tr("你已經在這個團隊裡了"))
        if self.hub.people.server and self.hub.people.cert()[2] == d["fingerprint"]:
            raise link.LinkError(tr("這是你自己開的團隊，請把邀請傳給別人"))
        manual = str(address or "").strip()
        addr = link.reach([link.parse_address(manual)] if manual else d["addrs"], d["fingerprint"])
        c = link.Connection(addr[0], addr[1], d["fingerprint"])
        try:
            c.request("POST", "/link/join", body=json.dumps({"secret": d["secret"], "name": name}).encode(), headers={"Content-Type": "application/json"})
            r = c.getresponse()
            got = json.loads(r.read().decode("utf-8"))
        except BROKEN:
            raise link.LinkError(tr("連上了，但對方沒有正常回應，請再試一次"))
        finally:
            c.close()
        if r.status != 200:
            raise link.LinkError(str(got.get("error") or tr("對方拒絕了")))
        row = {"id": re.sub(r"[^0-9a-f]", "", str(got["id"]))[:12], "team": clean(got["team"], 20) or d["name"], "me": clean(got["name"], 20), "token": str(got["token"]),
               "pass": str(got.get("passcode") or ""),
               "fp": d["fingerprint"], "addrs": [list(a) for a in d["addrs"]], "manual": manual, "shares": {}, "folders": {}, "dirs": {}}
        with self.lock:
            for tid in [t.id for t in self.teams.values() if t.out and t.row["fp"] == row["fp"]]:
                self.teams.pop(tid)
            t = self.teams[row["id"]] = Team(self, row)
            self.save()
        t.start()
        self.hub.notify("teams")
        return self.describe(t)

    def leave(self, tid):
        t = self.get(tid)
        for w in list(t.works.values()):
            w.halt()
        told = t.out
        if not told:
            c = Client(t)
            try:
                c.call("POST", "/link/leave", {}, timeout=8)
                told = True
            except (link.LinkError, *BROKEN):
                pass
            finally:
                c.close()
        t.stop.set()
        with self.lock:
            self.teams.pop(tid, None)
            self.save()
        self.hub.notify("teams")
        return {"ok": True, "told": told}

    def lend(self, aid):
        """使用者開著的對話來報到了：他自己的另一台電腦也叫得到。"""
        for t in list(self.teams.values()):
            if t.ours() and aid not in t.row["shares"]:
                t.row["shares"][aid] = open_share(t.ours())
                self.save()
            t.push()

    def _talks(self, t, most):
        """本人在這台電腦上決定：他另一台電腦能不能叫這裡的對話、最多做到哪裡。"""
        if most and most not in PERMISSIONS[:3]:
            raise link.LinkError(tr("不認得的允許範圍"))
        if most and not t.row.get("own"):
            raise link.LinkError(tr("請先到「%s」的 AgentHub 打開「組員」頁，把這台電腦排到你的名下。") % t.row["team"])
        t.row["talks"], t.row["whole"] = most, bool(most)
        for a in self.hub.agents():
            if a["owner"] or not own_talk(a) and (most or a["id"] in t.row["shares"]):
                continue
            if most and (a["id"] in t.row["shares"] or a["provider"] == "live"):
                t.row["shares"][a["id"]] = open_share(most)
            for w in list(t.works.values()) if not most else []:
                if w.agent and w.agent["id"] == a["id"]:
                    w.halt()

    def change(self, tid, d):
        t = self.get(tid)
        if "talks" in d:
            self._talks(t, str(d["talks"] or ""))
        if "share" in d:
            s = d["share"]
            a = self.hub.agent(str(s["agent"]))
            if not a or a["owner"]:
                raise link.LinkError(tr("找不到這個 agent"))
            if s.get("on"):
                if a["id"] not in t.row["shares"] and not any(k in s for k in ("cap", "tokens", "lines")):
                    s = dict(s, **quota.first(self.hub.meter(a)))
                try:
                    limit = quota.rule(s, t.row["shares"].get(a["id"]))
                except (TypeError, ValueError, AttributeError):
                    raise link.LinkError(tr("用量上限不正確"))
                allow = new_range(a["permission"], dict(t.row["shares"][a["id"]], on=True) if a["id"] in t.row["shares"] else None, s.get("allow"))
                why = self.hub.loose(a, allowed(a["permission"], allow))
                if why:
                    raise link.LinkError(tr("這個 agent 現在不能提供給別人：%s") % why)
                t.row["shares"][a["id"]] = dict(limit, allow=allow)
            else:
                t.row["shares"].pop(a["id"], None)
                for w in list(t.works.values()):
                    if w.agent and w.agent["id"] == a["id"]:
                        w.halt()
        if "folder" in d:
            mid, path = str(d["folder"]["mission"])[:40], str(d["folder"].get("path") or "").strip()
            if path and not os.path.isdir(os.path.expanduser(path)):
                raise link.LinkError(tr("找不到資料夾：%s") % path)
            if path:
                t.row["folders"][mid] = str(Path(path).expanduser().resolve())
            else:
                t.row["folders"].pop(mid, None)
        if "address" in d:
            v = str(d["address"] or "").strip()
            t.row["manual"] = "%s:%d" % link.parse_address(v) if v else ""
            t.addr = None
            t.client.close()
        self.save()
        t.push()
        self.hub.notify("teams")
        return self.describe(t)

    def push(self):
        for t in list(self.teams.values()):
            t.push()

    def describe(self, t):
        r = t.row
        return {"id": t.id, "team": r["team"], "me": r["me"], "own": bool(r.get("own")), "trust": bool(r.get("own") and r.get("trust")), "talks": t.whole(), "lent": [a["name"] for a in self.hub.agents() if t.whole() and t.terms(a) and (own_talk(a) or a["id"] not in r["shares"])], "readonly": bool(r.get("readonly")), "online": t.online, "error": t.error, "out": t.out, "waiting": t.waiting, "folders": r["folders"], "manual": r["manual"], "passcode": r.get("pass", ""),
                "shares": {a: dict(s, lines=quota.lines(s), by=self.hub.meter(self.hub.agent(a)) if self.hub.agent(a) else "money", used=t.used_today(a), used_tokens=t.tokens_today(a), permission=allowed((self.hub.agent(a) or {}).get("permission") or "read", s.get("allow"))) for a, s in r["shares"].items()}, "working": len(t.works),
                "ids": {v: k for k, v in t.ids.items()}, "extra": {k: {"usd": x["usd"], "used": x["used"]} for k, x in r.get("extra", {}).items()}}

    def listing(self):
        return [self.describe(t) for t in list(self.teams.values())]

    def guard_limits(self):
        for t in list(self.teams.values()):
            for w in list(t.works.values()):
                if w.agent:
                    w.guard_limit()

    def allow_limit(self, tid, mission, hub_agent, extra=SAME):
        """本人在畫面上按了「仍要繼續」。extra：同意在這個任務用自己的加購額度，最多花多少；None 是不再用。"""
        t = self.get(tid)
        rid = next((k for k, v in t.ids.items() if v == hub_agent), None)
        if rid:
            a, u = self.hub.agent(rid), self.hub.usage
            t.limit_ok[(mission, rid)] = u.limit_until(self.hub.adapters[a["provider"]].usage_source, a["config"].get("account", ""), self.hub.setting("limit_stop"), a["model"], quota.lines(t.terms(a)))
            rows, acc = t.row.setdefault("extra", {}), a["config"].get("account", "")
            old = rows.get(mission)
            if extra is None:
                rows.pop(mission, None)
            elif extra is not SAME:
                from .hub import HubError, _money, _usd
                usd, used = _money(extra) or 0.0, (old or {}).get("used", 0.0)
                if usd <= used:
                    raise HubError(tr("這個任務已經用了 %s 的加購額度，上限要比它高") % _usd(used))
                same = [x["id"] for x in self.hub.agents() if not x["owner"] and t.terms(x) is not None and x["provider"] == a["provider"] and x["config"].get("account", "") == acc]
                rows[mission] = {"usd": usd, "used": used, "agents": same or [rid]}
            self.save()
            return old

    def undo_extra(self, tid, mission, old):
        """對方沒有收下，就回到原本的樣子。"""
        rows = self.get(tid).row.setdefault("extra", {})
        rows.update({mission: old}) if old else rows.pop(mission, None)
        self.save()
