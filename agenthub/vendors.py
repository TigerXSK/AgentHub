"""各家 AI 會變動的資料：價格、模型、方案名稱、額度種類、額度用完時的說法、需要的版本、什麼時候建議壓縮。

內建的一份是 vendors.json，寫明日期和出處；要更新只換那個檔，不用改程式。設定頁按「更新資料」時，
從公開的 repository 只抓這一個檔，放在 AgentHub 的資料夾裡，日期比內建的新才用。

抓來的只當資料用，整份檢查過才收。會變成指令參數或影響安全的另外限制：模型名稱和思考強度不能以 - 開頭，
需要的版本只能比內建的高；API 網址不放在這裡，因為 key 會送過去，只能跟著程式更新。
"""
import json
import math
import os
import re
import urllib.request
from pathlib import Path

from . import REPO
from .i18n import later, tr
from .link import web_context

FILE = Path(__file__).with_name("vendors.json")
URL = "https://raw.githubusercontent.com/%s/main/agenthub/vendors.json" % REPO.split("github.com/")[-1]
NAME = re.compile(r"[A-Za-z0-9][\w.:/@+\[\]-]{0,99}")
NOTES = {"strong": later("最強，最貴"), "lead": later("適合當 leader"), "even": later("均衡"), "fast": later("最快、最便宜")}


class DataError(ValueError):
    pass


def _need(ok, what):
    if not ok:
        raise DataError(tr("資料格式不對：%s") % what)


def _num(v, top=100000):
    _need(isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and 0 <= v <= top, v)
    return v


def _names(v):
    """模型的名稱，或開頭相同的一整批（最後是 *）。"""
    _need(isinstance(v, list) and v and all(isinstance(x, str) and NAME.fullmatch(x[:-1] if x.endswith("*") else x) for x in v), v)
    return v


def _text(v, n=60):
    _need(isinstance(v, str) and 0 < len(v) <= n and v.isprintable(), v)
    return v


def _vendor(v):
    out = {"models": [{"id": _names([m["id"]])[0], "name": _text(m["name"]), "note": _text(m.get("note") or "even")} for m in v.get("models") or []],
           "efforts": [e for e in v.get("efforts") or [] if re.fullmatch(r"[a-z]{1,12}", e)],
           "plans": {_text(k): _text(x) for k, x in (v.get("plans") or {}).items()},
           "limits": [x for x in v.get("limits") or [] if re.fullmatch(r"[a-z]{1,20}", x)],
           "needs": {_text(k): [int(_num(n)) for n in x][:4] for k, x in (v.get("needs") or {}).items()}}
    if v.get("first"):
        out["first"] = _names([v["first"]])[0]
    return out


def clean(d):
    """檢查整份資料，回傳只留下看得懂的部分。"""
    try:
        _need(d["format"] == 1 and re.fullmatch(r"20\d\d-[01]\d-[0-3]\d", d["as_of"]), d.get("as_of"))
        prices = {_names([m])[0]: tuple(_num(x) for x in p) for m, p in d["prices"].items()}
        _need(prices and all(len(p) == 5 for p in prices.values()), "prices")
        return {"as_of": d["as_of"], "sources": [_text(x, 200) for x in d.get("sources") or [] if x.startswith("https://")], "prices": prices,
                "long": [{"models": _names(r["models"]), "over": _num(r["over"], 1e9), "in": _num(r["in"]), "out": _num(r["out"])} for r in d.get("long") or []],
                "fast": [{"models": _names(r["models"]), "times": _num(r["times"])} for r in d.get("fast") or []],
                "vendors": {_text(k): _vendor(v) for k, v in d["vendors"].items()},
                "limit_words": [_text(x).lower() for x in d.get("limit_words") or [] if len(x) > 7],         # 太短的會認錯
                "compact": {"tokens": max(20000, _num(d["compact"]["tokens"], 1e9)), "part": min(0.95, max(0.3, _num(d["compact"]["part"])))}}
    except (KeyError, TypeError, AttributeError, IndexError) as e:
        raise DataError(tr("資料格式不對：%s") % e)


BUILTIN = clean(json.loads(FILE.read_text(encoding="utf-8")))
NOW = dict(BUILTIN)


def _use(d):
    for k, v in d["vendors"].items():          # 需要的版本關係到安全，只能往上加
        for what, least in BUILTIN["vendors"].get(k, {}).get("needs", {}).items():
            v["needs"][what] = max(v["needs"].get(what, least), least)
    NOW.clear()
    NOW.update(d)


def load(data):
    """AgentHub 啟動時用：抓過的那份比內建的新就用它。壞掉或比較舊就用內建的。"""
    _use(BUILTIN)
    try:
        d = clean(json.loads((Path(data) / "vendors.json").read_text(encoding="utf-8")))
        if d["as_of"] > BUILTIN["as_of"]:
            _use(d)
    except (OSError, ValueError):
        pass


def fetch(data):
    """從 GitHub 抓最新的一份。只在使用者按了才連網。回傳有沒有換成新的。"""
    try:
        with urllib.request.urlopen(urllib.request.Request(URL, headers={"User-Agent": "AgentHub"}), timeout=30, context=web_context()) as r:
            raw = r.read(1_000_000)
    except OSError as e:
        raise DataError(tr("連不上 GitHub：%s") % e)
    try:
        d = clean(json.loads(raw.decode("utf-8")))
    except DataError:
        raise
    except ValueError as e:
        raise DataError(tr("資料格式不對：%s") % e)
    if d["as_of"] <= NOW["as_of"]:
        return False
    f = Path(data) / "vendors.json"
    f.with_suffix(".new").write_bytes(raw)
    os.replace(str(f.with_suffix(".new")), str(f))
    _use(d)
    return True


def fits(names, model):
    """名稱合不合：完全一樣，或開頭相同（最後是 * 的）。"""
    return any(model.startswith(x[:-1]) if x.endswith("*") else model == x for x in names)


def of(vendor):
    return NOW["vendors"].get(vendor) or {"models": [], "efforts": [], "plans": {}, "limits": [], "needs": {}}


def models(vendor):
    """內建的模型清單；問不到官方程式時才用。"""
    return [{"id": m["id"], "name": m["name"], "note": tr(NOTES[m["note"]]) if m["note"] in NOTES else ""} for m in of(vendor)["models"]]


def note(vendor, model):
    return next((m["note"] for m in models(vendor) if m["id"] == model), "")


def plan(vendor, raw):
    """方案寫給人看的名稱。各家回答的寫法不同，例如 prolite、Claude Pro。"""
    raw = re.sub(r"^claude\s+", "", str(raw or "").strip(), flags=re.I)[:40]
    return of(vendor)["plans"].get(raw.lower()) or (raw.replace("_", " ").title() if raw.islower() else raw)


def need(vendor, what):
    return tuple(of(vendor)["needs"].get(what) or BUILTIN["vendors"][vendor]["needs"][what])
