"""agent 能用的指揮台工具：定義、說明文字與文字協定。執行邏輯在 hub.py。"""
import json
import re

from .i18n import later, local, tr

_S = {"type": "string"}
_FILES = {"type": "array", "items": _S, "description": later("要附上的檔案路徑（自己工作資料夾內）")}


def _t(name, desc, props=None, required=(), leader=False, split=False, helper=False):
    return {"name": name, "description": desc, "leader": leader, "split": split, "helper": helper,
            "inputSchema": {"type": "object", "properties": props or {}, "required": list(required)}}


TOOLS = [
    _t("team_status", later("查看團隊 agent、狀態、任務進度、各人用量與剩餘額度")),
    _t("send_message", later("傳訊息給隊友。只在需要對方知道或行動時才傳。對方處理完，若 expect_reply 為 true，他的回答會自動送回給你"),
       {"to": dict(_S, description=later("隊友名稱，或 all")), "text": _S, "files": _FILES,
        "expect_reply": {"type": "boolean", "description": later("需要對方回答時設 true，然後結束這一回合等候")}}, ["to", "text"]),
    _t("send_files", later("把檔案傳到隊友的收件匣（附雜湊與版本，不會觸發對方開始工作），或交付給使用者"),
       {"to": dict(_S, description=later("隊友名稱、all，或「使用者」")), "paths": dict(_FILES), "note": _S}, ["to", "paths"]),
    _t("read_messages", later("工作途中查看有沒有新訊息；沒有特別需要就不用呼叫，新訊息會在下一回合自動送到")),
    _t("update_task", later("更新任務狀態。負責人可用 doing、blocked；leader 驗收用 done、rework（退回並附說明）、cancelled"),
       {"task": {"type": "integer", "description": later("任務編號")},
        "status": {"type": "string", "enum": ["doing", "blocked", "done", "rework", "cancelled"]}, "note": _S},
       ["task", "status"]),
    _t("ask_user", later("需要使用者本人決定或授權時使用。送出後請結束這一回合，決定會自動送回給你"),
       {"title": dict(_S, description=later("一句話說明要決定什麼")), "detail": _S,
        "options": {"type": "array", "items": _S, "description": later("2 到 4 個選項，可省略")},
        "kind": {"type": "string", "enum": ["question", "approval"], "description": later("approval 表示要使用者授權")}},
       ["title"]),
    _t("assign_task", later("把一項工作指派給隊友。可連續指派多項讓他們同時進行；指派完就結束這一回合，結果收齊後會自動送回給你"),
       {"to": dict(_S, description=later("隊友名稱")), "title": _S,
        "detail": dict(_S, description=later("完整說明：背景、要做什麼、交付什麼檔案、怎樣算完成")),
        "files": _FILES, "due_minutes": {"type": "number"},
        "effort": dict(_S, description=later("思考強度，簡單工作用 low 可省額度"))}, ["to", "title", "detail"], leader=True),
    _t("set_budget", later("調整隊友在這個任務的配額（美元約當值），不能超過使用者設的上限或任務剩餘預算"),
       {"to": _S, "usd": {"type": "number"}}, ["to", "usd"], leader=True),
    _t("adjust_member", later("調整隊友的模型、思考強度，或暫停／恢復他"),
       {"to": _S, "model": _S, "effort": _S, "paused": {"type": "boolean"}}, ["to"], leader=True),
    _t("request_helper", later("人手或專長不夠時，提議加一個幫手。使用者同意後他才會加入這個任務；送出後請結束這一回合，決定會自動送回給你"),
       {"title": dict(_S, description=later("一句話說明要他做什麼")), "why": dict(_S, description=later("為什麼現在的隊友不夠")),
        "ai": dict(_S, description=later("用哪家的 AI，例如 claude、codex。省略時挑隊友裡還沒有的")), "model": dict(_S, description=later("模型，省略時用那個帳號的預設"))},
       ["title", "why"], leader=True, helper=True),
    _t("merge_work", later("把隊友分支上已經完成的成果合併到你的分支，或把專案最新的內容合併進來。有衝突會列出檔案，由你改好"),
       {"from": dict(_S, description=later("隊友名稱、all，或「專案」"))}, ["from"], split=True),
]


_TITLES = {"team_status": later("查看團隊狀態"), "send_message": later("傳訊息給 {to}"), "send_files": later("傳檔案給 {to}"), "read_messages": later("看新訊息"),
           "update_task": later("更新任務 #{task}"), "ask_user": later("請你決定：{title}"), "assign_task": later("指派 {to}：{title}"),
           "request_helper": later("提議加一個幫手：{title}"), "set_budget": later("調整 {to} 的額度"), "adjust_member": later("調整 {to} 的設定"), "merge_work": later("合併「{from}」的成果"),
           "list_files": later("列出檔案 {pattern}"), "read_file": later("讀取 {path}"), "write_file": later("寫入 {path}"), "replace_in_file": later("修改 {path}")}


def title(name, args):
    """把指揮台工具的呼叫寫成一句話，給過程紀錄用。"""
    a = args if isinstance(args, dict) else {}
    s = _TITLES.get(name)
    if not s:
        return "%s %s" % (name, a.get("path") or a.get("to") or a.get("title") or "")
    return re.sub(r"\{(\w+)\}", lambda m: str(a.get(m.group(1)) or "")[:100], str(s))


def run_protocol(text, call):
    """文字協定：執行回答裡寫的工具呼叫，回傳 (去掉呼叫後的文字, 要告訴 agent 的事)。"""
    text, calls, errors = extract(text)
    for name, args in calls:
        out, bad = call(name, args)
        if bad:
            errors.append(tr("%s 失敗：%s") % (name, out))
        elif name == "team_status":
            errors.append(out)
    return text, errors


def visible(is_leader, split=False, helper=False):
    return local([{k: v for k, v in t.items() if k not in ("leader", "split", "helper")} for t in TOOLS
                  if (is_leader or not t["leader"]) and (split or not t["split"]) and (helper or not t["helper"])])


_BLOCK = re.compile(r"```agenthub\s*\n(.*?)```", re.S)


def protocol(is_leader, split=False, helper=False):
    """給不支援 MCP 的 CLI 看的說明。"""
    lines = [tr("要使用指揮台工具時，在回答裡寫出這種區塊（可寫多個，每個區塊一個 JSON）："), "```agenthub",
             tr('{"tool": "send_message", "args": {"to": "隊友名稱", "text": "內容"}}'), "```", tr("可用的工具：")]
    for t in visible(is_leader, split, helper):
        if t["name"] == "read_messages":
            continue
        req = t["inputSchema"]["required"]
        props = ", ".join(k + ("" if k in req else "?") for k in t["inputSchema"]["properties"])
        lines.append("- %s(%s): %s" % (t["name"], props, t["description"]))
    return "\n".join(lines)


def extract(text):
    """取出文字協定的呼叫，回傳 (去掉區塊的文字, [(工具, 參數)], [錯誤])。"""
    calls, errors = [], []
    for m in _BLOCK.finditer(text):
        try:
            o = json.loads(m.group(1))
            calls.append((o["tool"], o.get("args") or {}))
        except (ValueError, KeyError, TypeError) as e:
            errors.append(tr("agenthub 區塊格式錯誤：%s") % e)
    return _BLOCK.sub("", text).strip(), calls, errors
