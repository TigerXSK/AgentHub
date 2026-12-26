"""接續與交接：新任務帶入之前任務的結論和檔案；隊友做好的檔案自動附在回報裡。"""
import json
import os
from pathlib import Path

from . import files as filelib
from .db import now
from .i18n import tr

LONG = 12000           # 結論最多帶這麼多字


def look(hub, mid, guest=False):
    """這個任務有哪些東西可以帶到新任務：最後的結論、檔案、專案資料夾。"""
    m = hub.mission(mid)
    said = hub.db.all("""SELECT id, ts, body text FROM messages WHERE mission_id=? AND recipient='user' AND kind IN ('text','reply') AND sender NOT IN ('user','system') AND body<>''
        ORDER BY sender<>?, id DESC LIMIT 8""", mid, m["leader_id"])
    best = max(said[:3], key=lambda x: len(x["text"])) if said else None         # 最後一句常常只是「收到」，最近三則裡最長的比較可能是結論
    rows = {}
    for f in hub.db.all("SELECT * FROM files WHERE mission_id=? ORDER BY id", mid):
        if os.path.isfile(f["store"]):
            given = "user" in json.loads(f["recipients"] or "[]") or f["name"] in rows and rows[f["name"]]["given"]
            rows[f["name"]] = {"id": str(f["id"]), "name": f["name"], "size": f["size"], "given": bool(given), "from": f["sender"]}
    if not m["project_dir"] and not guest:           # leader 自己做好、放在他資料夾裡的
        for f in _made(hub, m):
            rows.setdefault(f["name"], f)
    files = sorted(rows.values(), key=lambda f: (not f["given"], f["from"] == "user"))
    return {"id": mid, "title": m["title"], "said": said, "best": best["id"] if best else 0, "files": files[:60],
            "project_dir": "" if guest or not os.path.isdir(m["project_dir"] or "") else m["project_dir"]}


def _made(hub, m):
    lead = hub.member(m["id"], m["leader_id"])
    if not lead or lead["owner"]:
        return []
    names = [n for t in hub.db.all("SELECT changed FROM turns WHERE mission_id=? AND agent_id=? AND status='done' ORDER BY id DESC LIMIT 60", m["id"], m["leader_id"]) for n in json.loads(t["changed"] or "[]")]
    give, _ = filelib.handover(lead["dir"], names)
    return [{"id": "w:" + p.relative_to(Path(lead["dir"]).resolve()).as_posix(), "name": p.name, "size": p.stat().st_size, "given": True, "from": m["leader_id"]} for p in give]


def bring(hub, mid, want, guest=False):
    """把選好的東西變成 (附件, 訊息附註)。want：{mission, text: 哪一則回覆, files: [代號]}。"""
    have = look(hub, mid, guest)
    ids = {str(x) for x in want.get("files") or []}
    lead = hub.member(mid, hub.mission(mid)["leader_id"])
    out = []
    for f in have["files"]:
        if f["id"] in ids:
            src = hub.files.resolve(f["id"][2:], [lead["dir"]]) if f["id"].startswith("w:") else hub.db.val("SELECT store FROM files WHERE id=?", int(f["id"]))
            out.append((str(src), f["name"]))
    text = next((x["text"] for x in have["said"] if want.get("text") and x["id"] == int(want["text"])), "")[:LONG]
    return out, {"id": mid, "title": have["title"], "text": text, "files": len(out)}


def block(note):
    """寫給 leader 看的一段：這個任務從哪裡接下來的。"""
    out = tr("\n\n（這個任務接續之前的任務「%s」。你不記得那段對話，需要的內容都在這裡和附件裡。）") % note["title"]
    return out + (tr("\n之前的結論：\n%s") % note["text"] if note.get("text") else "")


# ---- 隊友交件 ----
def due(hub, c):
    """這一回合結束時要交件的話，回傳從什麼時候開始做的、已經交過哪些檔案；不用交就回傳 None。"""
    if c.is_leader or c.job or c.split:
        return None              # 用分支的，成果在分支上
    mid, aid = c.key
    start = hub.db.val("SELECT min(created) FROM tasks WHERE mission_id=? AND assignee=? AND status NOT IN ('done','cancelled')", mid, aid)
    asked = any(m["expect_reply"] and m["sender"] not in ("user", "system") for m in c.msgs)
    if start is None and not asked:
        return None
    sent = [[f["name"], f["sha256"], f["size"]] for f in hub.db.all("SELECT name, sha256, size FROM files WHERE mission_id=? AND (sender=? OR recipients LIKE ?)", mid, aid, "%" + aid + "%")]
    return {"since": start or now(), "sent": sent}


def collect(cwd, touched, earlier, want):
    """earlier：同一件工作前幾回合改過的檔案。"""
    return filelib.handover(cwd, list(touched) + list(earlier), want["sent"])


def deliver(hub, c, who):
    """把要交的檔案放進收件人的收件匣，回傳 (附件, 沒附上的)。看得到同一個資料夾的人不用再傳。"""
    give, left = getattr(c, "give", None) or ([], [])
    mems = [m for m in hub.members(c.mission["id"]) if m["agent_id"] in who and not (c.mission["project_dir"] and not c.agent["owner"] and not m["owner"])]
    if not mems or not (give or left):
        return {}, []
    got = [hub.files.add(c.mission, p, c.agent["id"], mems, name=n) for p, n in give]
    return {m["agent_id"]: [{"id": f["id"], "name": f["name"], "version": f["version"], "size": f["size"], "sha256": f["sha256"], "path": f["deliveries"].get(m["agent_id"], "")} for f in got] for m in mems}, left
