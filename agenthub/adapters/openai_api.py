"""任何「OpenAI 相容」的 API：OpenAI、Gemini、DeepSeek、Grok、OpenRouter、Ollama、LM Studio…

這類模型沒有自己的工具，所以由指揮台提供讀寫檔案的工具，並在本機執行工具迴圈。
"""
import fnmatch
import http.client
import json
import os
import threading
import time
import uuid
from dataclasses import replace
from pathlib import Path
from urllib.parse import urlsplit

from .. import tools
from ..link import web_context
from .base import Adapter, Result, classify, short
from ..i18n import later, local, tr

PRESETS = {
    "openai": ("OpenAI API", "OpenAI", "https://api.openai.com/v1", "OPENAI_API_KEY"),
    "gemini": ("Gemini API", "Google", "https://generativelanguage.googleapis.com/v1beta/openai", "GEMINI_API_KEY"),
    "deepseek": ("DeepSeek API", "DeepSeek", "https://api.deepseek.com/v1", "DEEPSEEK_API_KEY"),
    "xai": ("Grok API", "xAI", "https://api.x.ai/v1", "XAI_API_KEY"),
    "openrouter": ("OpenRouter", "OpenRouter", "https://openrouter.ai/api/v1", "OPENROUTER_API_KEY"),
    "ollama": (later("Ollama（本機）"), later("本機"), "http://127.0.0.1:11434/v1", ""),
    "lmstudio": (later("LM Studio（本機）"), later("本機"), "http://127.0.0.1:1234/v1", ""),
    "compatible": (later("其他相容 API"), later("自訂"), "", ""),
}
MAX_STEPS = 60
MAX_HISTORY_CHARS = 400_000
SUMMARY = later("""請把到目前為止的對話整理成一份摘要，之後會用它取代前面的內容，所以沒寫進去的就會忘記。用條列寫清楚：
1. 你的身分、目標，以及使用者和 leader 交代過的要求與限制
2. 已經完成的事、成果檔案的路徑
3. 做過的決定和原因，試過但行不通的方法
4. 還沒做完的事和下一步
只寫摘要，不要呼叫工具，不要加開場白。""")


def _tool(name, desc, props, required):
    return {"type": "function", "function": {"name": name, "description": desc, "parameters": {
        "type": "object", "properties": props, "required": required}}}


_S = {"type": "string"}
READ = [
    _tool("list_files", later("列出工作資料夾裡的檔案"), {"pattern": dict(_S, description=later("例如 *.py，可省略"))}, []),
    _tool("read_file", later("讀取文字檔，每次最多 60000 字元"), {"path": _S, "offset": {"type": "integer"}}, ["path"]),
]
WRITE = [
    _tool("write_file", later("建立或覆寫文字檔"), {"path": _S, "content": _S}, ["path", "content"]),
    _tool("replace_in_file", later("把檔案裡唯一出現的 old 換成 new"), {"path": _S, "old": _S, "new": _S}, ["path", "old", "new"]),
]


class OpenAICompatible(Adapter):
    efforts = ("low", "medium", "high")

    def __init__(self, preset, secrets):
        self.id = "api-" + preset
        self.label, self.company, self.base_url, self.key_env = PRESETS[preset]
        self.secrets = secrets
        self.windows, self.last = {}, {}         # 模型 -> 上限；對話 -> 上次的長度
        self.local = self.company == "本機"
        self.login_hint = later("在「我的 agent」頁編輯這個 agent，填入 API key。")

    def loose(self, agent):
        return ""                                # 檔案工具是 AgentHub 自己做的，本來就只碰得到任務資料夾（local_tool）

    def key(self, config):
        return self.secrets.get(self.id) or os.environ.get(config.get("key_env") or self.key_env or "", "")

    def detect(self):
        if self.id == "api-compatible":
            return {"installed": True, "login": None, "detail": tr("自行填入網址")}
        if self.local:
            up = bool(self.models({}, timeout=1))
            return {"installed": up, "login": None, "detail": self.base_url if up else tr("本機服務沒有啟動")}
        return {"installed": True, "login": bool(self.key({})), "detail": tr("已設定 API key") if self.key({}) else tr("尚未設定 API key")}

    def models(self, config=None, timeout=8):
        config = config or {}
        if not self.local and not self.key(config) and not config.get("base_url"):
            return []
        try:
            status, data = self.request("GET", "/models", None, config, timeout=timeout)
            for m in data.get("data", []):       # 有些服務會附上對話長度的上限，記下來才知道用了幾成
                most = next((m[k] for k in ("context_length", "context_window", "max_model_len", "max_context_length") if isinstance(m.get(k), int)), 0)
                if most > 0:
                    self.windows[m["id"].replace("models/", "")] = most
            return [{"id": m["id"].replace("models/", ""), "name": m["id"].replace("models/", "")}
                    for m in data.get("data", [])][:300]
        except (OSError, ValueError, KeyError, http.client.HTTPException):
            return []

    def request(self, method, path, body, config, timeout=900, cancel=None):
        u = urlsplit((config.get("base_url") or self.base_url).rstrip("/") + path)
        if u.scheme == "https":
            con = http.client.HTTPSConnection(u.hostname, u.port, timeout=timeout, context=web_context())
        else:
            con = http.client.HTTPConnection(u.hostname, u.port, timeout=timeout)
        headers = {"Content-Type": "application/json"}
        if self.key(config):
            headers["Authorization"] = "Bearer " + self.key(config)
        finished = threading.Event()
        if cancel is not None:
            def watch():
                while not finished.wait(0.3):
                    if cancel.is_set():
                        if con.sock:
                            try:
                                con.sock.shutdown(2)
                            except OSError:
                                pass
                        return
            threading.Thread(target=watch, daemon=True).start()
        try:
            con.request(method, u.path + ("?" + u.query if u.query else ""),
                        json.dumps(body).encode("utf-8") if body is not None else None, headers)
            r = con.getresponse()
            raw = r.read().decode("utf-8", "replace")
            try:
                data = json.loads(raw)
            except ValueError:
                data = {"error": {"message": short(raw, 400)}}
            return r.status, data
        finally:
            finished.set()
            con.close()

    compacts = True

    def store(self, t, sid):
        """API 不會幫忙記住對話，每次都要整段重送，所以存在這裡。"""
        path = Path(t.scratch) / ("chat-%s.json" % sid)
        try:
            return path, json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return path, []

    def specs(self, t):
        return local(READ + (WRITE if t.permission != "read" else [])) + [
            {"type": "function", "function": {"name": x["name"], "description": x["description"],
                                              "parameters": x["inputSchema"]}} for x in t.agent.get("hub_tools", [])]

    def count(self, t, sid, data, key):
        """回報一次回應的用量，和對話目前的長度。"""
        u = data.get("usage") or {}
        cached = (u.get("prompt_tokens_details") or {}).get("cached_tokens") or u.get("prompt_cache_hit_tokens") or 0
        t.emit("usage", key="api:%s:%s" % (sid, data.get("id") or uuid.uuid4().hex) + ":" + key,
               model=t.model, i=max(0, (u.get("prompt_tokens") or 0) - cached), cr=cached, w5=0, w1=0,
               o=u.get("completion_tokens") or 0,
               r=(u.get("completion_tokens_details") or {}).get("reasoning_tokens") or 0, free=self.local)
        return u.get("prompt_tokens") or 0, u.get("completion_tokens") or 0

    def compact(self, t):
        """請同一個模型把整段對話寫成摘要，之後只帶著摘要繼續。原本的對話另外留一份。"""
        path, history = self.store(t, t.session_id)
        if len(history) < 2:
            return Result(False, error=tr("還沒有對話內容可以壓縮"), kind="error")
        ask = SUMMARY + (tr("\n特別要保留：") + t.prompt.strip() if t.prompt.strip() else "")
        old = trim(history)
        plain = "\n\n".join(tr("【%s】%s") % (m["role"], (m.get("content") or "") + "".join(
            tr("\n（呼叫工具 %s）") % (c.get("function") or {}).get("name") for c in m.get("tool_calls") or [])) for m in old)
        t.emit("read")
        try:
            # 先沿用原本的格式，才吃得到快取；不支援的服務再改成純文字
            status, data = self.call({"model": t.model, "messages": old + [{"role": "user", "content": ask}], "tools": self.specs(t), "tool_choice": "none"},
                                     t.agent["config"], t.cancel)
            if status == 400 or status < 400 and not said(data):
                status, data = self.call({"model": t.model, "messages": [{"role": "user", "content": tr("以下是一段對話紀錄：\n\n%s\n\n%s") % (plain, ask)}]}, t.agent["config"], t.cancel)
        except (OSError, http.client.HTTPException) as e:
            return Result(False, error=tr("連線失敗：%s") % e, kind="cancelled" if t.cancel.is_set() else "error")
        if status < 400 and data.get("usage"):
            before, after = self.count(t, t.session_id, data, "compact")
        if status >= 400 or not said(data):
            return failure(status, data)
        path.with_suffix(".old.json").write_text(json.dumps(history, ensure_ascii=False), encoding="utf-8")
        path.write_text(json.dumps([{"role": "user", "content": tr("（先前的對話已經整理成下面的摘要，請接著做。）\n\n") + said(data)},
                                    {"role": "assistant", "content": tr("好，我知道目前的狀況了，會接著做。")}], ensure_ascii=False), encoding="utf-8")
        before, after = (before, after) if data.get("usage") else (None, None)
        self.last[t.session_id] = after or 0
        t.emit("context", n=after, max=self.windows.get(t.model))
        t.emit("compacted", before=before, after=after)
        return Result(True)

    def run(self, t):
        cfg = t.agent["config"]
        sid = t.session_id or uuid.uuid4().hex
        t.emit("session", id=sid)
        store, history = self.store(t, sid)
        most = self.windows.get(t.model)
        if len(history) > 2 and (size(history) > MAX_HISTORY_CHARS * 0.8 or most and self.last.get(sid, 0) > most * 0.8):
            # Claude Code 和 Codex 快滿時會自己壓縮，用 API 的由這裡來做；失敗也沒關係，下面會改成省略舊的工具輸出
            if self.compact(replace(t, prompt="", session_id=sid)).ok:
                history = self.store(t, sid)[1]
            elif t.cancel.is_set():
                return Result(False, error=tr("已停止"), kind="cancelled")
        history.append({"role": "user", "content": t.prompt})
        specs = self.specs(t)
        local = {x["function"]["name"] for x in READ + WRITE}
        for step in range(MAX_STEPS):
            if t.cancel.is_set():
                return Result(False, error=tr("已停止"), kind="cancelled")
            body = {"model": t.model, "messages": trim(history), "tools": specs}
            if t.effort:
                body["reasoning_effort"] = t.effort
            try:
                status, data = self.call(body, cfg, t.cancel)
            except (OSError, http.client.HTTPException) as e:
                if t.cancel.is_set():
                    return Result(False, error=tr("已停止"), kind="cancelled")
                return Result(False, error=tr("連線失敗：%s") % e, kind="busy")
            if status >= 400 or not data.get("choices"):
                return failure(status, data)
            t.emit("read")
            self.last[sid] = n = sum(self.count(t, sid, data, str(step)))
            if n:
                t.emit("context", n=n, max=most)
            m = data["choices"][0].get("message") or {}
            calls = m.get("tool_calls") or []
            history.append({k: v for k, v in m.items() if v is not None and k != "refusal"})
            if m.get("content"):
                t.emit("live", text=m["content"], reset=True)
            for c in calls:
                f = c.get("function") or {}
                try:
                    args = json.loads(f.get("arguments") or "{}")
                    if not isinstance(args, dict):
                        raise ValueError(tr("參數必須是物件"))
                    t.emit("activity", kind="tool", title=short(tools.title(f.get("name"), args), 120),
                        detail=json.dumps(args, ensure_ascii=False)[:2000])
                    out = self.local_tool(f["name"], args, t) if f.get("name") in local else t.call_tool(f.get("name"), args)
                except (ValueError, OSError, KeyError, TypeError) as e:
                    out = tr("錯誤：%s") % e
                history.append({"role": "tool", "tool_call_id": c.get("id"), "content": out})
            store.write_text(json.dumps(history, ensure_ascii=False), encoding="utf-8")
            if not calls:
                return Result(True, m.get("content") or "")
        return Result(False, error=tr("工具呼叫超過 %d 次，已停止") % MAX_STEPS, kind="error")

    def call(self, body, cfg, cancel):
        """暫時性錯誤重試兩次；有些相容服務不認得 reasoning_effort，就拿掉再試。"""
        for attempt in range(3):
            status, data = self.request("POST", "/chat/completions", body, cfg, cancel=cancel)
            if status == 400 and "reasoning_effort" in body and "reasoning" in json.dumps(data):
                body.pop("reasoning_effort")
                continue
            if status in (429, 500, 502, 503, 529) and attempt < 2 and not cancel.wait(3 * (attempt + 1)):
                continue
            break
        return status, data

    def local_tool(self, name, a, t):
        if name in ("write_file", "replace_in_file") and t.permission == "read":
            return tr("錯誤：你只有唯讀權限")
        root = Path(t.cwd).resolve()
        allowed = [root] + [Path(d).resolve() for d in t.extra_dirs]

        def locate(p):
            q = Path(p)
            q = (q if q.is_absolute() else root / q).resolve()
            if not any(r == q or r in q.parents for r in allowed):
                raise ValueError(tr("只能存取工作資料夾：%s") % p)
            return q

        if name == "list_files":
            out = []
            for base in allowed:
                for d, dirs, names in os.walk(base):
                    dirs[:] = [x for x in dirs if not x.startswith(".") and x != "node_modules"]
                    for n in names:
                        rel = os.path.relpath(os.path.join(d, n), base)
                        if fnmatch.fnmatch(n, a.get("pattern") or "*"):
                            out.append(rel if base == root else os.path.join(str(base), rel))
                    if len(out) > 500:
                        break
            return "\n".join(sorted(set(out))[:500]) or tr("（沒有檔案）")
        p = locate(a["path"])
        if name == "read_file":
            text = p.read_text(encoding="utf-8", errors="replace")
            off = int(a.get("offset") or 0)
            part = text[off:off + 60000]
            more = tr("\n…（全長 %d 字元，用 offset=%d 讀下一段）") % (len(text), off + 60000) if off + 60000 < len(text) else ""
            return part + more
        if name == "write_file":
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(a["content"], encoding="utf-8")
            return tr("已寫入 %s（%d 字元）") % (a["path"], len(a["content"]))
        text = p.read_text(encoding="utf-8")
        if text.count(a["old"]) != 1:
            return tr("錯誤：old 在檔案裡出現 %d 次，必須剛好一次") % text.count(a["old"])
        p.write_text(text.replace(a["old"], a["new"]), encoding="utf-8")
        return tr("已修改 ") + a["path"]


def said(data):
    """回應裡的文字。"""
    c = data.get("choices") if isinstance(data, dict) else None
    return ((c[0].get("message") or {}).get("content") or "").strip() if c else ""


def failure(status, data):
    err = data.get("error") if isinstance(data, dict) else data
    msg = (err.get("message") if isinstance(err, dict) else str(err or "")) or ("HTTP %s" % status if status >= 400 else tr("模型沒有回傳內容"))
    return Result(False, error=short(msg, 600), kind={401: "auth", 403: "auth", 429: "limit", 402: "limit"}.get(status) or ("busy" if status >= 500 else "long" if classify(msg) == "long" else "error"))


def size(history):
    return sum(len(str(m.get("content") or "")) for m in history)


def trim(history):
    """歷史太長時，從最舊的工具輸出開始省略，保留對話結構。"""
    total = size(history)
    if total <= MAX_HISTORY_CHARS:
        return history
    out = [dict(m) for m in history]
    for m in out[:-8]:
        if m["role"] == "tool" and len(m["content"]) > 200:
            total -= len(m["content"]) - 20
            m["content"] = tr("（較早的工具輸出已省略）")
            if total <= MAX_HISTORY_CHARS:
                break
    return out
