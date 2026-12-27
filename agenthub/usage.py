"""用量服務：定時掃描本機與遠端主機的紀錄，寫入資料庫並提供統計。"""
import base64
import json
import os
import secrets
import subprocess
import threading
import time
import zlib
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path

from . import pricing, quota, usage_file, usage_scan
from .paths import WINDOWS
from .i18n import tr

SOURCE_NAMES = {"claude": "Claude Code", "codex": "Codex"}

_UPSERT = """INSERT INTO usage VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(key) DO UPDATE SET out=max(out,excluded.out), rsn=max(rsn,excluded.rsn), cost=max(cost,excluded.cost),
 mission_id=coalesce(usage.mission_id,excluded.mission_id), agent_id=coalesce(usage.agent_id,excluded.agent_id)
 WHERE excluded.out>out OR (usage.agent_id IS NULL AND excluded.agent_id IS NOT NULL)"""


class Usage:
    def __init__(self, db, notify=lambda *a: None):
        self.db = db
        self.notify = notify
        self.homes = lambda: []          # 額外帳號：[(帳號代號, 種類, 設定資料夾)]
        self.lock = threading.Lock()
        self.state = db.get_setting("scan_state", {})
        self.remote_status = {}
        self.last_scan = 0
        pricing.overrides.update({k: tuple(v) for k, v in db.get_setting("prices", {}).items()})

    # ---- 寫入 ----
    def ingest(self, events, host="", account=""):
        """寫入一批事件，回傳新增或更新的筆數。account 空字串代表平常的登入。"""
        n = 0
        owners = {}
        with self.db.tx():
            for e in events:
                if "k" in e:
                    who = (e["s"], e["sid"])
                    if who not in owners:
                        owners[who] = self.db.one(
                            "SELECT mission_id, agent_id FROM sessions WHERE source=? AND sid=?", *who) or {}
                    o = owners[who]
                    c = pricing.cost(e["m"], e["i"], e["cr"], e["w5"], e["w1"], e["o"], e.get("fast"))
                    n += self.db.run(
                        _UPSERT, e["k"], e["s"], e["sid"], e["th"], e["sub"], host, e["cwd"], e["m"], e["t"],
                        e["i"], e["cr"], e["w5"], e["w1"], e["o"], e["r"], e.get("fast", 0), c,
                        e.get("mission") or o.get("mission_id"), e.get("agent") or o.get("agent_id"), account).rowcount
                elif e.get("meta"):
                    self.db.run(
                        """INSERT INTO sessions(source,sid,title,custom) VALUES(?,?,?,?)
                           ON CONFLICT(source,sid) DO UPDATE SET title=excluded.title, custom=excluded.custom
                           WHERE excluded.title IS NOT NULL AND excluded.custom>=sessions.custom""",
                        e["s"], e["sid"], e.get("title"), e.get("custom", 0))
                elif e.get("lim"):
                    self.set_limits(e["s"], e["win"], e["t"], e.get("plan"), account)
        return n

    def set_limits(self, source, windows, ts, plan=None, account=""):
        """訂閱額度。同一個帳號在不同主機上看到的是同一個額度，所以只保留時間最新的。"""
        for w in windows:
            if w.get("used") is None:
                continue
            self.db.run(
                """INSERT INTO limits VALUES(?,?,?,?,?,?,?) ON CONFLICT(source,account,win) DO UPDATE SET
                   used=excluded.used, resets=excluded.resets, ts=excluded.ts, plan=coalesce(excluded.plan,plan)
                   WHERE excluded.ts>=limits.ts""",
                source, account, str(w.get("name") or w.get("min") or "?"), float(w["used"]), w.get("resets"), ts, plan)

    def bind_session(self, source, sid, mission_id, agent_id, past=True):
        """把 CLI 的對話編號綁到指揮台 agent，之後掃到的用量就會歸到他名下。past：這段對話之前的用量也算他的。"""
        if not past:                 # 接著使用者自己的對話：先把之前的讀進來，才不會算到任務裡
            self.scan_local()
        self.db.run("""INSERT INTO sessions(source,sid,mission_id,agent_id) VALUES(?,?,?,?)
            ON CONFLICT(source,sid) DO UPDATE SET mission_id=excluded.mission_id, agent_id=excluded.agent_id""",
                    source, sid, mission_id, agent_id)
        if past:
            self.db.run("UPDATE usage SET mission_id=?, agent_id=? WHERE source=? AND sid=? AND agent_id IS NULL",
                        mission_id, agent_id, source, sid)

    def unbind_session(self, source, sid):
        self.scan_local()
        self.db.run("UPDATE sessions SET mission_id=NULL, agent_id=NULL WHERE source=? AND sid=?", source, sid)

    # ---- 掃描 ----
    def scan_local(self):
        with self.lock:
            n = 0
            for account, home in [("", None)] + [(a, (kind, d)) for a, kind, d in self.homes()]:
                batch = []
                for ev in usage_scan.scan(self.state, home=home):
                    batch.append(ev)
                    if len(batch) >= 5000:
                        n += self.ingest(batch, account=account)
                        batch = []
                n += self.ingest(batch, account=account)
            self.db.set_setting("scan_state", self.state)
            self.last_scan = time.time()
        if n:
            self.notify("usage")
        return n

    def scan_files(self, files, account=""):
        """只掃指定檔案（執行中的 Codex 對話用，才能即時看到用量）。"""
        with self.lock:
            n = self.ingest(list(usage_scan.scan(self.state, files)), account=account)
        return n

    def remote(self, host, tail, timeout):
        """透過 ssh 在遠端執行同一支掃描器；程式碼走 stdin，不拼 shell 字串。"""
        code = Path(usage_scan.__file__).read_text(encoding="utf-8") + "\n" + tail + "\n"
        p = subprocess.run(
            [ssh_path(), "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", host["alias"], host.get("python") or "python3", "-"],
            input=code.encode("utf-8"), stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout,
            creationflags=0x08000000 if WINDOWS else 0)
        out = p.stdout.decode("utf-8", "replace")
        if "AGENTHUB1:" not in out:
            err = p.stderr.decode("utf-8", "replace").strip().splitlines()
            raise RuntimeError(err[-1] if err else tr("遠端沒有回傳資料（結束碼 %s）") % p.returncode)
        return json.loads(zlib.decompress(base64.b64decode(out.split("AGENTHUB1:")[1].split()[0])))

    def find_hosts(self, aliases):
        """逐一看 SSH 設定裡的電腦有沒有用量紀錄。共用家目錄的伺服器會看到同一批檔案，併成一組，加一台就夠。"""
        def look(alias):
            try:
                return alias, self.remote({"alias": alias}, "remote_probe()", 40), None
            except subprocess.TimeoutExpired:
                return alias, None, tr("連線逾時")
            except (OSError, RuntimeError, ValueError) as e:
                return alias, None, str(e)[:200]
        groups, fail, none = [], [], []
        joined = {h["alias"] for h in self.db.get_setting("hosts", [])}
        mine = {os.path.basename(p) for p, _ in usage_scan.list_files()}
        with ThreadPoolExecutor(8) as pool:
            found = list(pool.map(look, aliases))
        for alias, data, err in sorted(found, key=lambda x: x[0] not in joined):      # 已加入的當代表
            if err:
                fail.append({"alias": alias, "error": err})
                continue
            files = set(data["files"])
            if not files or files <= mine:
                none.append(alias)
                continue
            for g in groups:
                if g["set"] & files:
                    g["same"].append(alias)
                    break
            else:
                groups.append({"alias": alias, "host": data["host"], "files": len(files), "set": files, "same": [],
                               "joined": alias in joined})
        for g in groups:
            del g["set"]
        return {"found": groups, "none": none, "fail": fail}

    def scan_remote(self, host):
        """讀一台遠端主機新增的用量。"""
        key = "scan_state@" + host["alias"]
        state = self.db.get_setting(key, {})
        self.remote_status[host["alias"]] = {"state": "running", "ts": time.time()}
        self.notify("hosts")
        try:
            data = self.remote(host, "remote_main(%r)" % json.dumps(state), 600)
            with self.lock:
                n = self.ingest(data["events"], data["host"])
            self.db.set_setting(key, data["state"])
            self.remote_status[host["alias"]] = {"state": "ok", "ts": time.time(), "new": n, "host": data["host"]}
        except subprocess.TimeoutExpired:
            self.remote_status[host["alias"]] = {"state": "error", "ts": time.time(), "error": tr("連線逾時")}
        except (OSError, RuntimeError, ValueError) as e:
            self.remote_status[host["alias"]] = {"state": "error", "ts": time.time(), "error": str(e)[:300]}
        self.notify("hosts")
        self.notify("usage")

    # ---- 沒有 SSH 的電腦：用小工具寫出的用量檔 ----
    def pair(self):
        """寫進小工具的記號。下載資料夾裡只有帶著這個記號的用量檔才會自動收進來。"""
        p = self.db.get_setting("usage_pair", "")
        if not p:
            p = secrets.token_hex(12)
            self.db.set_setting("usage_pair", p)
        return p

    def import_file(self, path, pair=None):
        head, events = usage_file.load(path)
        if pair is not None and head.get("pair") != pair:
            raise ValueError(tr("不是從這裡下載的小工具寫的"))
        if usage_file.is_me(head["host"]):
            raise ValueError(tr("這是目前這台電腦的紀錄，本來就算進去了"))
        with self.lock:
            n = self.ingest(events, head["host"])
        files = self.db.get_setting("usage_files", {})
        device = head.get("device") if isinstance(head.get("device"), str) else ""
        files[head["host"]] = {"ts": time.time(), "made": min(time.time(), float(head.get("made") or 0)), "device": device[:80]}
        self.db.set_setting("usage_files", files)
        self.notify("usage")
        return {"host": head["host"], "new": n, "rows": len({e["k"] for e in events if "k" in e})}

    def read_inbox(self):
        """收進 Tailscale 傳到下載資料夾的用量檔。檔案留著不刪；同一份不會重複讀。"""
        seen, out = self.db.get_setting("usage_seen", {}), []
        try:
            found = [(p, p.stat().st_mtime) for p in usage_file.downloads().glob(usage_file.PATTERN)]
        except OSError:
            return out
        for p, ts in sorted(found, key=lambda x: x[1]):
            if seen.get(p.name) == ts:
                continue
            try:
                out.append(self.import_file(p, self.pair()))
            except (ValueError, OSError):
                if time.time() - ts < 600:      # 可能還在傳
                    continue
            seen[p.name] = ts
        now_ = {p.name for p, _ in found}
        self.db.set_setting("usage_seen", {k: v for k, v in seen.items() if k in now_})
        return out

    def reprice(self):
        with self.db.tx():
            for r in self.db.all("SELECT DISTINCT model FROM usage"):
                rows = self.db.all("SELECT key,inp,cr,w5,w1,out,fast FROM usage WHERE model=?", r["model"])
                for u in rows:
                    self.db.run("UPDATE usage SET cost=? WHERE key=?", pricing.cost(
                        r["model"], u["inp"], u["cr"], u["w5"], u["w1"], u["out"], u["fast"]), u["key"])
        self.notify("usage")

    # ---- 統計 ----
    def report(self, days=7, source=None, start="", end=""):
        """days：1=今天、7、30、0=全部；start、end 是自選的日期（2026-12-01），頭尾兩天都算。所有區塊用同一個範圍，數字才對得起來。"""
        today = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
        since, until = (today - timedelta(days=days - 1)).timestamp() if days else 0, 0
        if start or end:
            try:
                a, b = sorted(datetime.strptime(x or start or end, "%Y-%m-%d") for x in (start, end))
                since, until, days = a.timestamp(), (b + timedelta(days=1)).timestamp(), (b - a).days + 1
            except (ValueError, OverflowError, OSError):
                raise ValueError(tr("日期不對，請重新選一次。"))
        # 示範 agent 的數字是假的，不混進總量；組員的用量是他們自己帳號的，另外列在「組員」頁
        where, args = "u.ts>=? AND u.source<>'demo' AND u.host NOT LIKE 'person:%'", [since]
        if until:
            where += " AND u.ts<?"
            args.append(until)
        if source:
            where += " AND u.source=?"
            args.append(source)
        cols = """count(*) calls, sum(u.inp) inp, sum(u.cr) cr, sum(u.w5+u.w1) cw, sum(u.out) out, sum(u.rsn) rsn,
                  coalesce(sum(u.cost),0) cost, sum(u.cost IS NULL) unpriced, max(u.ts) last"""

        def group(expr, extra="", join="", order="cost DESC, out DESC", limit=100):
            return self.db.all("SELECT %s %s, %s FROM usage u %s WHERE %s GROUP BY %s ORDER BY %s LIMIT %d" % (
                expr + " AS id,", extra or "1 AS one", cols, join, where, expr, order, limit), *args)

        total = self.db.one("SELECT %s, count(DISTINCT u.source||u.sid) sessions FROM usage u WHERE %s" % (cols, where),
                            *args)
        fmt = "%Y-%m-%d %H" if days == 1 else "%Y-%m-%d"
        series = self.db.all(
            "SELECT strftime('%s',u.ts,'unixepoch','localtime') d, u.source s, %s FROM usage u WHERE %s GROUP BY 1,2 ORDER BY 1"
            % (fmt, cols, where), *args)
        return {
            "days": days, "since": since, "total": total, "series": series,
            "sources": group("u.source", "sum(u.sub) subcalls, coalesce(sum(CASE WHEN u.sub THEN u.cost END),0) subcost"),
            "accounts": group("u.source||':'||u.account", "max(u.source) source, max(u.account) account"),
            "models": group("u.model", "max(u.source) source"),
            "sessions": group("u.source||':'||u.sid",
                              """max(u.source) source, max(s.title) title, max(u.cwd) cwd, max(u.host) host,
                                 group_concat(DISTINCT u.model) models, max(u.agent_id) agent_id, max(u.account) account,
                                 max(u.mission_id) mission_id, min(u.ts) first""",
                              "LEFT JOIN sessions s ON s.source=u.source AND s.sid=u.sid", limit=2000),       # 排序在網頁上做，要送完整的清單
            "members": group("u.agent_id", "max(a.name) name, max(a.color) color, max(a.provider) provider",
                             "JOIN agents a ON a.id=u.agent_id"),
            "hosts": group("u.host"),
            # 不受時間範圍影響：總共讀了哪幾台電腦、各從哪一天開始有紀錄
            "files": self.db.get_setting("usage_files", {}),
            "scope": self.db.all("SELECT host, min(ts) first, max(ts) last FROM usage WHERE source<>'demo' AND host NOT LIKE 'person:%' "
                                 "GROUP BY host ORDER BY host"),
            "limits": self.limits(),
            "last_scan": self.last_scan,
        }

    def limits(self):
        out = self.db.all("SELECT * FROM limits ORDER BY source, account, CAST(win AS INTEGER)")
        t = time.time()
        for r in out:
            # 重置時間已過，舊的百分比就不再成立
            r["expired"] = bool(r["resets"] and r["resets"] + 20 < t)      # 晚一點點，免得和供應商的時鐘差幾秒
        return out

    def rows(self, source, account="", model=None):
        """這個帳號現在有效的訂閱上限。model：只留下管得到這個模型的。"""
        return [r for r in self.limits() if r["source"] == source and r["account"] == account and not r["expired"]
                and (model is None or quota.applies(r["win"], model))]

    def limit_used(self, source, account="", model=""):
        """這個帳號目前最吃緊的訂閱額度（百分比）；未知回 None。"""
        return max([r["used"] for r in self.rows(source, account, model)], default=None)

    def limit_until(self, source, account="", line=101, model="", lines=None):
        """額度什麼時候恢復：到線的那幾個時段裡最晚重置的；都還沒到線，就看用得最兇的那個。不知道回 None。"""
        rows = [r for r in self.rows(source, account, model) if r["resets"]]
        return quota.until(quota.over(rows, line, lines) or sorted(rows, key=lambda r: r["used"])[-1:])


def clock(ts):
    """「05:00」，不是今天就加上日期。"""
    d = time.localtime(ts)
    return time.strftime("%H:%M" if d[:3] == time.localtime()[:3] else "%m/%d %H:%M", d)


def ssh_path():
    if WINDOWS:
        p = Path(os.environ.get("WINDIR", r"C:\Windows")) / "System32" / "OpenSSH" / "ssh.exe"
        if p.exists():   # Git 附的 ssh 讀不到家目錄含中文的設定檔，優先用 Windows 內建的
            return str(p)
    return "ssh"


def ssh_aliases():
    """~/.ssh/config 裡的主機別名，給設定頁當建議選項。只讀 Host 行。"""
    out = []
    try:
        for line in (Path.home() / ".ssh" / "config").read_text(encoding="utf-8", errors="replace").splitlines():
            parts = line.split()
            if len(parts) > 1 and parts[0].lower() == "host":
                out += [h for h in parts[1:] if not set(h) & set("*?!") and h not in out]
    except OSError:
        pass
    return out
