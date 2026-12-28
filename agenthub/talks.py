"""讓 agent 接著使用者自己開過的一段對話工作（Claude Code、Codex）。

接的是原本那一份紀錄，不是副本：agent 記得裡面的所有內容，做的事也寫回同一段對話，
所以使用者在自己的終端機或桌面版打開它，看得到後來發生的事。
"""
import ctypes
import json
import os
import re
import time
from pathlib import Path

from .i18n import tr

KINDS = ("claude", "codex")
FRESH = 120         # 秒：Codex 不會說對話是不是開著，這麼久內還有別人寫過就當作正在用
SID = re.compile(r"[0-9a-fA-F-]{16,64}")
_at = {}            # Codex 對話代號 -> 紀錄檔，不用每次都整個資料夾找一遍


def wide(path):
    """這個資料夾是不是整個家目錄，或比它更大。"""
    if not path:
        return False
    try:
        home, p = Path.home().resolve(), Path(path).expanduser().resolve()
    except OSError:
        return True
    return p == home or p in home.parents or p.parent == p


def folder(hub, source, account):
    home = hub.accounts.home(account)
    return Path(home or os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude") if source == "claude" else hub.adapters["codex"].home(home)


def files(hub, source, account=""):
    """還留在電腦裡、接得回去的對話：代號 → 紀錄檔。"""
    root = folder(hub, source, account)
    if source == "claude":
        return {p.stem: p for p in root.glob("projects/*/*.jsonl")}
    return {m.group(1): p for p in root.glob("sessions/**/rollout-*.jsonl") if (m := re.search(r"([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$", p.name))}


def _born(pid):
    """這個程式什麼時候開始執行的（秒）；沒在執行是 0，不知道是 None。"""
    if os.name == "nt":
        k = ctypes.WinDLL("kernel32", use_last_error=True)
        k.OpenProcess.restype = ctypes.c_void_p
        hp = k.OpenProcess(0x1000, False, int(pid))
        if not hp:
            return None if ctypes.get_last_error() == 5 else 0
        try:
            code, t = ctypes.c_ulong(), [ctypes.c_ulonglong() for _ in range(4)]
            if k.GetExitCodeProcess(ctypes.c_void_p(hp), ctypes.byref(code)) and code.value != 259:
                return 0
            return t[0].value / 1e7 - 11644473600 if k.GetProcessTimes(ctypes.c_void_p(hp), *map(ctypes.byref, t)) else None
        finally:
            k.CloseHandle(ctypes.c_void_p(hp))
    try:
        os.kill(int(pid), 0)
    except ProcessLookupError:
        return 0
    except OSError:
        pass
    try:
        ticks = int(Path("/proc/%d/stat" % int(pid)).read_text().rsplit(")", 1)[1].split()[19])
        boot = int(re.search(r"^btime (\d+)", Path("/proc/stat").read_text(), re.M).group(1))
        return boot + ticks / os.sysconf("SC_CLK_TCK")
    except (OSError, ValueError, AttributeError, IndexError):
        return None


def _state(text):
    """Claude Code 記著哪段對話開著的檔案。實際遇過少了最後一個括號的：看得懂的照用，不能當成沒開著。"""
    try:
        return json.loads(text)
    except ValueError:
        d = {k: int(v) for k, v in re.findall(r'"(pid|startedAt)"\s*:\s*(\d+)(?=\s*[,}])', text)}
        d["sessionId"] = re.search(r'"sessionId"\s*:\s*"(%s)"' % SID.pattern, text).group(1)
        return d


def opened(hub, source, account=""):
    """正在別的地方開著的 Claude Code 對話。代號被別的程式接手（電腦重開過）的舊紀錄不算。"""
    out = set()
    if source != "claude":
        return out
    for p in folder(hub, source, account).glob("sessions/*.json"):
        try:
            d = _state(p.read_text(encoding="utf-8", errors="replace"))
            born, started = _born(d["pid"]), d.get("startedAt", 0)
            if born is None or born and (not started or born < started / 1000 + 5):
                out.add(d["sessionId"])
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            continue
    return out


def title(hub, source, sid):
    """使用者看到的對話標題：自己取的優先，沒有就用自動產生的。"""
    p = SID.fullmatch(sid or "") and source == "claude" and files(hub, source).get(sid)
    mine = auto = ""
    try:
        for line in p.open("rb") if p else ():
            if b'-title"' in line[:4000] or b'"customTitle"' in line[:4000]:
                o = json.loads(line.decode("utf-8", "replace"))
                mine, auto = o.get("customTitle") or mine, o.get("aiTitle") or auto
    except (OSError, ValueError, AttributeError):
        pass
    return str(mine or auto or (hub.db.one("SELECT title FROM sessions WHERE source=? AND sid=?", source, sid) or {"title": ""})["title"] or "").strip()


def busy(hub, agent):
    """這個 agent 接的對話現在不能動的原因；可以就回傳空字串。兩邊同時寫同一段，內容會缺漏。"""
    t = agent["config"].get("talk") if not agent["owner"] else None
    if not t or hub.using(agent["id"]):         # 正在寫的就是他自己
        return ""
    src, acc = agent["provider"], agent["config"].get("account", "")
    if src == "claude":
        used = t["sid"] in opened(hub, src, acc)
    else:
        used, p = False, _at.get(t["sid"])
        if not p or not p.exists():
            p = _at[t["sid"]] = files(hub, src, acc).get(t["sid"])
        try:
            at = p.stat().st_mtime if p else 0
        except OSError:
            at = 0
        if at:
            used = at > hub.left.get(agent["id"], 0) + 5 and time.time() - at < FRESH
    return tr("他接的那段對話正在別的地方開著。先在那邊關掉，才不會兩邊同時寫，內容缺漏。") if used else ""


def listing(hub, source=""):
    """可以接著做的對話，最近用過的在前面。AgentHub 自己開的不列。"""
    taken = {a["config"]["talk"]["sid"]: a["name"] for a in hub.agents() if a["config"].get("talk")}
    out, have, live = [], {}, {}
    for r in hub.db.all("""SELECT u.source, u.sid, u.account, max(u.ts) last, min(u.ts) first, max(s.title) title FROM usage u
            LEFT JOIN sessions s ON s.source=u.source AND s.sid=u.sid WHERE u.host='' AND u.source IN ('claude','codex') AND (?='' OR u.source=?)
            GROUP BY 1,2,3 HAVING max(u.mission_id IS NULL) OR u.sid IN (%s) ORDER BY 4 DESC LIMIT 400""" % (",".join("?" * len(taken)) or "''"), source, source, *taken):
        key = r["source"], r["account"]
        if key not in have:
            have[key], live[key] = files(hub, *key), opened(hub, *key)
        if r["sid"] not in have[key]:
            continue
        one = hub.db.one("SELECT cwd, model, inp+cr+w5+w1+out size FROM usage WHERE source=? AND sid=? AND sub=0 ORDER BY ts DESC LIMIT 1", r["source"], r["sid"])
        if not one:
            continue
        cwd = hub.db.val("SELECT cwd FROM usage WHERE source=? AND sid=? AND sub=0 AND cwd<>'' ORDER BY ts LIMIT 1", r["source"], r["sid"]) or one["cwd"] or ""
        out.append({"source": r["source"], "sid": r["sid"], "account": r["account"], "title": r["title"] or "", "last": r["last"], "folder": cwd,
                    "model": one["model"], "size": one["size"], "open": r["sid"] in live[key], "agent": taken.get(r["sid"], "")})
    return out


def pick(hub, source, sid):
    """新增 agent 時，把選好的對話換成要存的設定：(設定, 帳號)。"""
    r = next((x for x in listing(hub, source) if x["sid"] == sid), None) if SID.fullmatch(str(sid)) else None
    if not r:
        raise ValueError(tr("找不到這段對話。它的紀錄可能已經被清掉了。"))
    if r["agent"]:
        raise ValueError(tr("這段對話已經加入了，是「%s」") % r["agent"])
    return {"sid": r["sid"], "title": r["title"][:120], "folder": r["folder"]}, r["account"]
