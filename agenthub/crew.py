"""一個帳號的 agent，在這個人的每台電腦上都是同一個。

每台電腦各有自己的一筆 agent（登入、資料夾和對話都在那台），這裡把它們認成同一個：
相同的帳號加上相同的名字，或使用者自己說是同一個。名字、模型、專長在哪台改都一樣，做到哪裡由每台電腦自己決定。
"""
import logging
import re
import threading

from . import link, quota
from .i18n import tr

log = logging.getLogger("agenthub")
SHARED = ("name", "model", "effort", "role")        # 每台電腦都一樣的設定
_turn, _sent = threading.Lock(), {}                 # 一次只傳一份設定；剛傳給哪一筆什麼，那台回報時才不會當成是那邊改的


def own_talk(a):
    """接著使用者原本的對話，或就是他開著的對話。只借給他自己的其他電腦。"""
    return a["provider"] == "live" or bool(a["config"].get("talk"))


def lent(a):
    """使用者自己的另一台電腦也叫得到的：示範的和只幫某個任務的不算。"""
    return not a["owner"] and not a["archived"] and a["provider"] != "demo" and not a["config"].get("only")


def free_name(hub, name, but=""):
    have, out, i = {x["name"].lower() for x in hub.agents() if x["id"] != but}, name[:30], 2
    while out.lower() in have:
        out, i = "%s %d" % (name[:26], i), i + 1
    return out


def raw(a):
    """他在自己那台電腦上的名字，前面沒有「誰的」。"""
    return a["remote"].get("name") or a["name"] if a["owner"] else a["name"]


def source(a):
    """他用的是哪一家的帳號；使用者自己開的對話，看是在哪個程式裡開的。"""
    return a["config"].get("kind") or "live" if a["provider"] == "live" else a["provider"]


def _face(a):
    """比對設定用：換行和重複名字後面的號碼不算不同。"""
    return tuple(" ".join((re.sub(r" \d+$", "", raw(a)) if k == "name" else a[k] or "").split()) for k in SHARED)


def here(hub):
    """這台電腦登入的帳號：(程式, 代碼) → 帳號。"""
    salt, out = hub.people.cert()[2], {}
    for q in hub.quotas():
        c = quota.code(salt, q["source"], q["who"]) if q["login"] is not False else ""
        if c:
            out.setdefault((q["source"], c), q["account"])
    return out


def groups(hub):
    """[{main: 代表的那一筆, key: (程式, 帳號代碼), account: 這裡怎麼稱呼那個帳號, rows: {電腦: agent}, spots: [{at, id, off}]}]。電腦是空字串時就是這台。"""
    pcs = {c["id"]: c for c in hub.people.computers()}
    if not pcs:
        return []
    rows = [a for a in hub.agents() if not a["config"].get("only") and (not a["owner"] or a["owner"] in pcs and a["remote"].get("on"))]
    mine, links, out = here(hub), hub.db.get_setting("twins", {}), []
    codes = {(p, acc): c for (p, c), acc in mine.items()}
    for a in sorted(rows, key=lambda a: (bool(links.get(a["id"])), bool(a["owner"]))):          # 自己說是同一個的排後面，那時對方已經在了
        to, alone = links.get(a["id"]), own_talk(a) or a["provider"] == "demo"
        code = a["remote"].get("same", "") if a["owner"] else codes.get((source(a), a["config"].get("account", "")), "")
        auto = bool(code) and not alone and to != ""
        g = next((g for g in out if g["main"]["provider"] == a["provider"] and a["owner"] not in g["rows"] and
                  (any(x["id"] == to for x in g["rows"].values()) if to else auto and g["auto"] and g["key"] == (a["provider"], code) and raw(g["main"]).lower() == raw(a).lower())), None)
        if g:
            g["rows"][a["owner"]] = a
        else:
            key = (source(a), code) if code else None
            out.append({"key": key, "account": mine.get(key, a["config"].get("account", "")), "main": a, "rows": {a["owner"]: a}, "auto": auto})
    for g in out:
        g["spots"] = [{"at": at, "id": g["rows"][at]["id"] if at in g["rows"] else "", "off": bool(at) and pcs[at]["why"] == "off"} for at in ["", *pcs]
                      if at in g["rows"] or g["auto"] and (g["key"] in mine if not at else list(g["key"]) in pcs[at]["accounts"])]
    return out


def of(hub, aid):
    return next((g for g in groups(hub) if any(a["id"] == aid for a in g["rows"].values())), None)


def view(hub):
    """給畫面用。每個 agent 附上代表他的是哪一筆；代表的那一筆再附上可以在哪些電腦工作，和是哪個帳號。"""
    out = {}
    for g in groups(hub):
        for a in g["rows"].values():
            out[a["id"]] = {"main": g["main"]["id"]}
        out[g["main"]["id"]].update(spots=g["spots"], account=g["account"])
    return out


def _link(hub, pairs):
    """記住 agent → 他和哪一個是同一個；空字串是使用者說不一樣。"""
    rows = hub.db.get_setting("twins", {})
    new = {**{k: v for k, v in rows.items() if hub.agent(k)}, **pairs}
    if new != rows:
        hub.db.set_setting("twins", new)


def remember(hub):
    """靠名字認出來的先記下來，之後改名也還是同一個。"""
    links = hub.db.get_setting("twins", {})
    _link(hub, {a["id"]: g["main"]["id"] for g in groups(hub) for a in g["rows"].values() if a is not g["main"] and a["id"] not in links})


def stand(hub, aid, at):
    """讓這個 agent 在某一台電腦上工作，回傳那台的那一筆。那台還沒有的話，照同樣的設定準備一個。"""
    g = of(hub, aid)
    spot = g and next((s for s in g["spots"] if s["at"] == at), None)
    if not spot:
        raise hub.Error(tr("這個 agent 不能在那台電腦上工作。請重新整理後再選一次。"))
    main = g["main"]
    if spot["id"]:
        if g["rows"][at] is not main:
            try:
                tune(hub, main, g["rows"][at])
            except (link.LinkError, hub.Error) as e:        # 那台沒開：照它原本的設定，等它回來再做
                log.info("tune: %s", e)
        return spot["id"]
    kw = dict({k: main[k] for k in SHARED}, name=raw(main), provider=main["provider"], permission=main["permission"])
    if at:
        new = hub.people.settle(at, dict(kw, do="agent", same=g["key"][1]))
    else:
        new = hub.save_agent(dict(kw, name=free_name(hub, kw["name"]), config={"account": here(hub)[g["key"]]}))["id"]
    _link(hub, {new: main["id"]})
    hub.notify("agents")
    return new


def tune(hub, main, row):
    """名字、模型、專長只設定一次：另一台電腦上的那一筆和代表的不一樣，就改成一樣。"""
    if _face(row) != _face(main):
        _sent.setdefault(row["id"], []).append(_face(main))
        del _sent[row["id"]][:-5]
        hub.people.settle(row["owner"], dict({k: main[k] for k in SHARED}, name=raw(main), do="agent", agent=row["remote"]["rid"]))


def spread(hub, aid):
    """剛改過設定：其他電腦上的也跟著改。沒開的那幾台，下次叫他時再改。"""
    def go():
        with _turn:
            g = of(hub, aid)
            for a in g["rows"].values() if g else []:
                if a is not g["main"]:
                    try:
                        tune(hub, g["main"], a)
                    except (link.LinkError, hub.Error) as e:
                        log.info("spread: %s", e)
    threading.Thread(target=go, name="crew-spread", daemon=True).start()


def save(hub, d, aid):
    """改一個 agent 的設定，他在其他電腦上的也一起改。"""
    remember(hub)
    a = hub.save_agent(d, aid)
    spread(hub, aid)
    return a


def heard(hub, before):
    """另一台電腦傳來它的 agent。before：那幾筆原本的樣子；是在那台改的，這裡就跟著改。"""
    for old in before:
        g = of(hub, old["id"])
        row = g and next(a for a in g["rows"].values() if a["id"] == old["id"])
        if not row or row is g["main"] or _face(row) in (_face(old), _face(g["main"]), *_sent.get(row["id"], [])):
            continue
        new, was, now = {}, _face(old), _face(row)
        for i, k in enumerate(SHARED):
            if was[i] != now[i]:
                new[k] = free_name(hub, raw(row), g["main"]["id"]) if k == "name" else row[k]
        if not g["main"]["owner"]:
            try:
                hub.save_agent(new, g["main"]["id"])
                spread(hub, g["main"]["id"])
            except hub.Error as e:
                log.info("heard: %s", e)
    remember(hub)


def same(hub, aid, to):
    """使用者自己說：這個和 to 是同一個；to 是空字串就是分開成兩個。"""
    g, other = of(hub, aid), of(hub, to) if to else None
    if not g or own_talk(g["main"]) or to and (not other or other is g or own_talk(other["main"])):
        raise hub.Error(tr("找不到這個 agent"))
    if to and (other["main"]["provider"] != g["main"]["provider"] or set(other["rows"]) & set(g["rows"])):
        raise hub.Error(tr("只有同一家 AI、在不同電腦上的 agent，才能合成一個。"))
    if to:
        if g["main"]["owner"] < other["main"]["owner"]:         # 這台電腦上的當代表
            g, other = other, g
        _link(hub, {a["id"]: other["main"]["id"] for a in g["rows"].values()})
        spread(hub, other["main"]["id"])
    else:
        _link(hub, {a["id"]: "" for a in g["rows"].values()})
    hub.notify("agents")
