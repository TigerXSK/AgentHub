"""訂閱額度的共用規則：哪些上限算數、到了誰設的線、怎麼寫給人看。

上限用 win 表示：分鐘數（300、10080…），只管某個模型的在後面加名字，例如「10080:Fable」。
"""
import hashlib

from .i18n import tr

LENT = 80            # 主人沒有另外設定時，訂閱額度用到這個百分比就先不幫別人做事


def win_name(win):
    n, _, only = str(win).partition(":")
    if not n.isdigit():
        return str(win)
    n = int(n)
    s = tr("每 5 小時") if n == 300 else tr("每週") if n == 10080 else tr("每月") if 40000 <= n <= 45000 else tr("每 %d 天") % round(n / 1440) if n >= 1440 else tr("每 %d 小時") % max(1, round(n / 60))
    return s + tr("（%s）") % only if only else s


def applies(win, model):
    """只管某個模型的上限，用別的模型時不算。"""
    only = str(win).partition(":")[2].lower()
    return not only or only in str(model or "").lower()


def lines(share):
    """主人給別人用時，各個上限用到多少就停。「*」是沒有特別寫的那些。"""
    own = (share or {}).get("lines")
    return own if own is not None else {"*": LENT}


def first(by):
    """第一次提供 agent 時的預設：訂閱看百分比，按量付費看金額，讀不到就看 token 數。"""
    return {"money": {"cap": 5}, "tokens": {"tokens": 3e6}}.get(by, {})


def over(rows, stop, own=None, late=False):
    """到了線的上限。own：主人給別人用時另外設的線。late：已經在做的，過線還可以收尾一小段。"""
    out = []
    for r in rows:
        mine = (own or {}).get(r["win"], (own or {}).get("*"))
        lent = mine is not None and mine < stop
        line = mine if lent else stop
        end = min(line + 5, (line + 100) / 2) if lent else (line + 100) / 2
        if r["used"] >= (end if late else line):
            out.append(dict(r, line=line, lent=lent))
    return out


def full(rows):
    """方案裡已經用滿的上限。再用下去就是加購額度的錢；沒有加購的話會被拒絕。"""
    return [r for r in rows if r["used"] >= 100]


def held(rows, stop, own=None, late=False, ok=False, extra=None, on=None):
    """擋住這個 agent 的上限；空的就是可以繼續。

    ok：主人按過「仍要繼續」，可以把方案剩下的用完，但不會因此開始花加購的錢。
    extra：主人同意在這個任務用加購額度時是 (最多多少, 已用多少)，花到就停。on：帳號有沒有開加購，不知道是 None。
    """
    top = full(rows)
    if extra and extra[1] < extra[0]:
        return []
    if ok and (not top or on is False):
        return []
    return over(rows, stop, own, late) or [dict(r, line=stop, lent=False) for r in top]


def until(rows):
    """這幾個上限全部重置的時間；不知道回 None。"""
    return max([r["resets"] for r in rows if r["resets"]], default=None)


def code(salt, source, who):
    """帳號的代碼：同一個團隊裡，相同的帳號會得到相同的代碼，但換不回信箱。"""
    who = str(who or "").strip().lower()
    return hashlib.sha256(("%s|%s|%s" % (salt, source, who)).encode()).hexdigest()[:16] if salt and "@" in who else ""


def rule(d, old=None):
    """檢查並整理「給別人用到多少就停」：cap 每天金額、lines 各個訂閱上限的百分比、tokens 每天的 token 數。沒有提到的沿用原本的。"""
    old = old or {}

    def num(k, most):
        v = d[k] if k in d else old.get(k)
        if v in (None, ""):
            return None
        v = float(v)
        if not 0 <= v < most:
            raise ValueError(k)
        return v
    out = {"cap": num("cap", 1e6), "tokens": num("tokens", 1e13)}
    own = d["lines"] if "lines" in d else old.get("lines")
    if own is not None:
        out["lines"] = {str(k)[:20]: min(100.0, max(1.0, float(v))) for k, v in list(own.items())[:12]}
    return out
