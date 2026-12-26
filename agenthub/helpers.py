"""幫手：leader 覺得人手不夠時提議加一個 agent，使用者同意後才加入，而且只屬於那一個任務。"""
import json

from . import vendors
from .db import now
from .i18n import tr

MOST = 3            # 一個任務最多幾個幫手，等待同意的也算
_NOT = ("live", "custom", "demo")


def allowed(hub, mission, agent):
    """leader 在這台電腦上才能提議：幫手用的是這裡登入的帳號。"""
    return mission["leader_id"] == agent["id"] and not agent["owner"] and agent["provider"] != "live"


def waiting(hub, mid):
    return [a for a in hub.db.all("SELECT * FROM approvals WHERE mission_id=? AND status='pending'", mid) if (json.loads(a["data"] or "{}") or {}).get("helper")]


def mine(hub, mid, archived=False):
    return [a for a in hub.agents(archived) if a["config"].get("only") == mid]


def choices(hub):
    """這台電腦上登入好、可以馬上用的 AI：[(供應商, 帳號, 顯示名稱, [模型代號])]。"""
    out = []
    for pid, ad in hub.adapters.items():
        d = hub.detected.get(pid) or {}
        if pid in _NOT or not d.get("installed"):
            continue
        accs = [""] if d.get("login") is not False else []
        if ad.home_env:
            accs += [x["id"] for x in hub.accounts.list() if x["provider"] == pid and x.get("login")]
        for acc in accs:
            ids = [m["id"] for m in hub.models(pid, acc)[0]]
            if ids:
                out.append((pid, acc, "%s%s" % (ad.label, tr("（%s）") % hub.accounts.name(acc) if acc else ""), ids))
    return out


def pick(hub, mission, agent, ai, model):
    """決定用哪家、哪個帳號、哪個模型。指定的用不了就說清楚有哪些可以選。"""
    have = choices(hub)
    if agent["provider"] == "demo" and not have:
        have = [("demo", "", hub.adapters["demo"].label, [agent["model"]])]
    if not have:
        return None, tr("這台電腦上沒有其他登入好的 AI 可以加。")
    if ai:
        key = ai.strip().lower()
        fit = [c for c in have if key in (c[0], c[2].lower()) or c[0].startswith(key)]
    else:
        used = {m["provider"] for m in hub.members(mission["id"])}
        fit = sorted(have, key=lambda c: (c[0] in used, c[0] != agent["provider"]))
    if model:
        fit = [c for c in fit if model in c[3]]
    if not fit:
        return None, tr("可以加的 AI 和模型：\n") + "\n".join("- %s (ai=%s): %s" % (c[2], c[0], ", ".join(c[3][:12])) for c in have)
    pid, acc, label, ids = fit[0]
    first = vendors.of(pid).get("first", "")
    return {"provider": pid, "account": acc, "label": label, "model": model or (first if first in ids else ids[0])}, ""


def free_name(hub, label):
    names = {a["name"].lower() for a in hub.agents()}
    base = {"claude": "Claude", "codex": "Codex", "demo": tr("幫手")}.get(label[0], label[1])[:24]
    return next(n for n in [base] + ["%s %d" % (base, i) for i in range(2, 99)] if n.lower() not in names)


def join(hub, approval):
    """使用者同意了：建立這個幫手並加進任務。權限和 leader 一樣，不會更高。"""
    x, mid = json.loads(approval["data"])["helper"], approval["mission_id"]
    lead = hub.member(mid, approval["agent_id"])
    m = hub.mission(mid)
    if not lead or m["archived"]:
        return ""
    a = hub.save_agent({"provider": x["provider"], "name": free_name(hub, (x["provider"], x["label"])), "model": x["model"], "role": x["title"],
                        "permission": lead["permission"], "config": {"account": x["account"]}})
    hub.db.update("agents", {"id": a["id"]}, config=json.dumps(dict(a["config"], only=mid), ensure_ascii=False))
    hub.update_mission(mid, {"add_members": [a["id"]]})
    return a["name"]


def follow(hub, mid, archived):
    """幫手跟著任務走：任務封存或刪除時離開，取消封存時回來。"""
    for a in mine(hub, mid, True):
        hub.db.update("agents", {"id": a["id"]}, archived=int(archived))
    hub.notify("agents")


def ask(hub, c, a):
    mid = c.mission["id"]
    title, why, model = str(a["title"])[:200], str(a["why"])[:1000], str(a.get("model") or "").strip()
    if len(mine(hub, mid)) + len(waiting(hub, mid)) >= MOST:
        return tr("這個任務最多 %d 個幫手，已經到上限。請把工作分給現在的隊友。") % MOST, False
    x, bad = pick(hub, c.mission, c.agent, str(a.get("ai") or ""), model)
    if not x:
        return bad, False
    names = {m["id"]: m["name"] for m in hub.models(x["provider"], x["account"])[0]}
    detail = tr("%s，模型 %s。只參加這個任務，權限和 %s 一樣。\n\n原因：%s") % (x["label"], names.get(x["model"], x["model"]), c.agent["name"], why)
    i = hub.db.insert("approvals", mission_id=mid, agent_id=c.agent["id"], ts=now(), kind="approval", title=tr("想加一個幫手：%s") % title, detail=detail, status="pending",
                      options=json.dumps([tr("讓他加入"), tr("不用")], ensure_ascii=False), data=json.dumps({"helper": dict(x, title=title)}, ensure_ascii=False))
    return tr("已經問使用者要不要加這個幫手（紀錄 #%d）。請結束這一回合，決定會自動送來。") % i, True
