"""Claude Code CLI。"""
import glob
import json
import os
import re
import threading
from datetime import datetime
from pathlib import Path

from .. import tools, vendors
from .base import Adapter, Result, capture, classify, kill_tree, popen, run_lines, short, version, which
from ..i18n import later, tr

HUB_TOOLS = "mcp__agenthub"
READ_TOOLS = ["Read", "Glob", "Grep", "WebSearch", "WebFetch"]
EDIT_TOOLS = READ_TOOLS + ["Edit", "Write", "NotebookEdit"]


class ClaudeCode(Adapter):
    id = "claude"
    label = "Claude Code"
    company = "Anthropic"
    usage_source = "claude"
    login_hint = later("在終端機執行 claude auth login，完成後按「重新偵測」。")
    home_env = "CLAUDE_CONFIG_DIR"
    other_logins = ("CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX")

    @property
    def efforts(self):
        return tuple(vendors.of(self.id)["efforts"])

    def find(self):
        exe = which("claude")
        if exe:
            return exe
        home = Path.home()
        for p in (home / ".local/bin/claude", home / ".local/bin/claude.exe", home / ".claude/local/claude"):
            if p.exists():
                return str(p)
        found = []
        for ext in (".vscode", ".vscode-server", ".vscode-insiders", ".cursor", ".cursor-server", ".windsurf"):
            found += glob.glob(str(home / ext / "extensions/anthropic.claude-code-*/resources/native-binary/claude*"))
        found = [f for f in found if os.path.basename(f) in ("claude", "claude.exe")]
        return max(found, key=os.path.getmtime) if found else ""

    def detect(self):
        exe = self.find()
        if not exe:
            return {"installed": False, "login": None, "detail": tr("找不到 claude 指令"),
                    "install": "https://code.claude.com/docs/en/setup"}
        code, ver = capture([exe, "--version"], env=self.env())
        login, who = self.login_status(exe)
        return {"installed": True, "path": exe, "version": ver.split(" ")[0], "login": login, "detail": who}

    def login_status(self, exe, home=""):
        code, out = capture([exe, "auth", "status", "--json"], env=self.env(home))
        try:
            d = json.loads(out[out.index("{"):])
        except ValueError:
            return None, ""
        return bool(d.get("loggedIn")), "・".join(x for x in (d.get("subscriptionType") or d.get("authMethod"), d.get("email")) if x and x != "none")

    def login_args(self, exe):
        return [exe, "auth", "login"]

    def loose(self, agent):
        exe, least = agent["config"].get("path") or self.find(), vendors.need(self.id, "inside")      # 這一版起才有 blockReadsOutsideWorkingDirectories
        if not exe or version(exe) >= least:
            return ""
        return tr("要先把 Claude Code 更新到 %s 以上，才能限制它只讀任務的資料夾。") % ".".join(map(str, least))

    ask_quota = True

    def quota(self, exe, home=""):
        """/usage 只問額度，不會呼叫模型，也不留下對話紀錄。"""
        if not self.ask_quota:
            return None
        code, out = capture([exe, "-p", "/usage", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--safe-mode", "--strict-mcp-config"],
                            timeout=40, env=self.env(home))
        d = more = None
        for line in out.splitlines():
            try:
                o = json.loads(line)
            except ValueError:
                continue
            if isinstance(o, dict):
                more, d = o.get("usage_report") or more, o if "result" in o else d
        if not d:
            return None
        if d.get("num_turns") or d.get("total_cost_usd"):
            self.ask_quota = False       # 這個版本把它當成一般提示送給模型了，會花額度，不再問
            return None
        win = usage_windows(str(d.get("result") or ""))
        return dict({"windows": win}, **extra_credit(more)) if win else None

    def models(self, config=None):
        return vendors.models(self.id)

    def catalog(self, exe, home=""):
        """只做連線開頭的打招呼：Claude Code 會回答這個帳號的方案和模型清單，還沒有任何提示送出去。"""
        p = popen([exe, "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--safe-mode", "--strict-mcp-config"],
                  str(Path.home()), self.env(home))
        late = threading.Timer(25, kill_tree, (p,))
        late.start()
        got = {}
        try:
            p.stdin.write(b'{"type":"control_request","request_id":"1","request":{"subtype":"initialize"}}\n')
            p.stdin.flush()
            for line in p.stdout:
                try:
                    o = json.loads(line)
                except ValueError:
                    continue
                if o.get("type") == "control_response":
                    got = (o.get("response") or {}).get("response") or {}
                    break
        except OSError:
            pass
        finally:
            late.cancel()
            kill_tree(p)
            for f in (p.stdin, p.stdout, p.stderr):
                try:
                    f.close()
                except OSError:
                    pass
        return model_list(got)

    def reopen(self, agent, sid, model):
        """在終端機接著聊的指令：開一份副本，原本那段對話不受影響。"""
        return [agent["config"].get("path") or self.find(), "--resume", sid, "--fork-session", "--model", model]

    def command(self, t, mcp_file):
        exe = t.agent["config"].get("path") or self.find()
        a = [exe, "-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
             "--model", t.model]
        if t.effort:
            a += ["--effort", t.effort]
        if t.inside or not t.agent["config"].get("user_mcp"):
            a.append("--strict-mcp-config")       # 不載入使用者其他的 MCP，省 token 也比較快；別人請他做事時，那些工具也不該給
        if t.inside:                              # 連檔案工具的預先允許也擋得住；設定檔放在任務資料夾裡也改不掉
            a += ["--settings", json.dumps({"permissions": {"blockReadsOutsideWorkingDirectories": True}})]
        if mcp_file:
            a += ["--mcp-config", mcp_file]
        subs = ["Agent"] if t.agent["config"].get("subagents") else []         # 自己再開 subagent：預設不行，用量才看得清楚
        if t.permission == "read":
            a += ["--permission-mode", "dontAsk", "--tools", ",".join(READ_TOOLS + subs),
                  "--allowedTools", ",".join(READ_TOOLS + subs + [HUB_TOOLS])]
        elif t.permission == "edit":
            a += ["--permission-mode", "acceptEdits", "--tools", ",".join(EDIT_TOOLS + subs),
                  "--allowedTools", ",".join(READ_TOOLS + subs + [HUB_TOOLS])]
        elif t.permission == "auto":
            a += ["--permission-mode", "auto", "--allowedTools", ",".join(READ_TOOLS + subs + [HUB_TOOLS])]
        else:
            a += ["--permission-mode", "bypassPermissions"]
        if not subs and t.permission in ("auto", "full"):
            a += ["--disallowedTools", "Agent,Task"]
        for d in t.extra_dirs:
            a += ["--add-dir", d]
        if t.session_id:
            a += ["--resume", t.session_id]
            if t.agent.get("fork"):
                a.append("--fork-session")
        return a

    def talk(self, t, prompt, on_line, *more):
        """用這個 agent 的設定跑一次；壓縮和看長度也要用同一套工具設定，才吃得到提示快取。"""
        mcp_file = ""
        if t.mcp_url:
            mcp_file = os.path.join(t.scratch, "claude-mcp.json")
            with open(mcp_file, "w", encoding="utf-8") as f:   # token 只放環境變數，不寫進檔案或命令列
                json.dump({"mcpServers": {"agenthub": {
                    "type": "http", "url": t.mcp_url,      # 不用 alwaysLoad：省一步，但會讓共用的提示快取失效，實測較貴
                    "headers": {"Authorization": "Bearer ${AGENTHUB_TOKEN}"}}}}, f)
        return run_lines(self.command(t, mcp_file) + list(more), prompt, t.cwd,
                         self.env(t.home, AGENTHUB_TOKEN=t.mcp_token, MCP_TOOL_TIMEOUT="120000"), on_line, t.cancel)

    compacts = True

    def measure(self, t):
        """/context 只看長度，不會呼叫模型。回傳 (目前 token, 上限, 這段對話到現在的累計用量)。"""
        got = {}

        def on_line(line):
            try:
                o = json.loads(line)
            except ValueError:
                return
            if o.get("type") == "result":
                got.update(o)
                return True
        self.talk(t, "/context", on_line, "--no-session-persistence")
        n, most = context_size(str(got.get("result") or ""))
        return n, most, got.get("modelUsage") or {}

    def compact(self, t):
        before, _, used = self.measure(t)
        st = {"done": None, "err": "", "used": {}, "id": ""}

        def on_line(line):
            try:
                o = json.loads(line)
            except ValueError:
                return
            kind, sub = o.get("type"), o.get("subtype")
            if kind == "system" and sub == "compact_boundary":
                st["done"], st["id"] = o.get("compact_metadata") or {}, o.get("uuid") or ""
            elif kind == "system" and sub == "init":
                t.emit("session", id=o.get("session_id"))
            elif kind == "rate_limit_event":
                win = limit_windows(o.get("rate_limit_info") or {})
                if win:
                    t.emit("limits", win=win)
            elif kind == "result":
                st["used"] = o.get("modelUsage") or {}
                if o.get("is_error") or not st["done"]:
                    st["err"] = str(o.get("result") or "; ".join(map(str, o.get("errors") or [])) or tr("沒有壓縮"))
                return True
        t.emit("read")
        code, err = self.talk(t, "/compact " + " ".join(t.prompt.split()), on_line)
        for model, u in st["used"].items():      # 壓縮這一次不會寫進紀錄檔，用累計用量的差算出來
            old = used.get(model) or {}
            d = {k: (u.get(k) or 0) - (old.get(k) or 0) for k in ("inputTokens", "outputTokens", "cacheReadInputTokens", "cacheCreationInputTokens", "cacheCreationEphemeral1hInputTokens", "thinkingTokens")}
            if min(d.values()) < 0:              # 這個版本每次都從零算起
                d = {k: u.get(k) or 0 for k in d}
            if any(d.values()):
                w1 = d["cacheCreationEphemeral1hInputTokens"]
                t.emit("usage", key="cc:compact:%s:%s" % (st["id"] or t.session_id, model), model=u.get("canonicalModel") or model, i=d["inputTokens"], cr=d["cacheReadInputTokens"],
                       w5=max(0, d["cacheCreationInputTokens"] - w1), w1=w1, o=d["outputTokens"], r=d["thinkingTokens"])
        if st["done"] is None or st["err"]:
            msg = st["err"] or err[-800:] or tr("Claude Code 結束碼 %s") % code
            return Result(False, error=msg, kind=classify(msg))
        after, most, _ = self.measure(t)
        t.emit("context", n=after or st["done"].get("post_tokens"), max=most)
        t.emit("compacted", before=before or st["done"].get("pre_tokens"), after=after or st["done"].get("post_tokens"))
        return Result(True)

    def run(self, t):
        st = {"text": "", "final": None, "err": "", "kind": "", "msg": {}, "ctx": 0, "main": ""}

        def usage(mid, model, u, main):
            if main:                 # 子代理有自己的對話，不算在這一段的長度裡
                st["main"] = model
                n = sum(u.get(k) or 0 for k in ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens"))
                if n != st["ctx"]:
                    st["ctx"] = n
                    t.emit("context", n=n)
            cc = u.get("cache_creation") or {}
            w1 = cc.get("ephemeral_1h_input_tokens") or 0
            t.emit("usage", key="cc:" + mid, model=model, i=u.get("input_tokens") or 0,
                   cr=u.get("cache_read_input_tokens") or 0,
                   w5=max(0, (u.get("cache_creation_input_tokens") or 0) - w1), w1=w1,
                   o=u.get("output_tokens") or 0,
                   r=(u.get("output_tokens_details") or {}).get("thinking_tokens") or 0)

        def on_line(line):
            try:
                o = json.loads(line)
            except ValueError:
                return
            kind = o.get("type")
            if kind == "system" and o.get("subtype") == "init":
                t.emit("session", id=o.get("session_id"))
            elif kind == "system" and o.get("subtype") == "compact_boundary":
                t.emit("compacted", auto=True)
            elif kind == "stream_event":
                ev = o.get("event") or {}
                et = ev.get("type")
                if et == "message_start":
                    m = ev["message"]
                    st["msg"] = {"id": m.get("id"), "model": m.get("model"), "u": m.get("usage") or {}}
                    t.emit("read")
                elif et == "message_delta" and st["msg"].get("id"):
                    u = dict(st["msg"]["u"])
                    u.update({k: v for k, v in (ev.get("usage") or {}).items() if v is not None})
                    usage(st["msg"]["id"], st["msg"]["model"], u, not o.get("parent_tool_use_id"))
                elif et == "content_block_start":
                    b = ev.get("content_block") or {}
                    if b.get("type") == "thinking":
                        t.emit("live", text=tr("思考中…"), reset=True)
                    elif b.get("type") == "text" and not o.get("parent_tool_use_id"):
                        t.emit("live", text="", reset=True)
                elif et == "content_block_delta" and not o.get("parent_tool_use_id"):
                    d = ev.get("delta") or {}
                    if d.get("type") == "text_delta":
                        t.emit("live", text=d.get("text", ""))
            elif kind == "assistant":
                m = o.get("message") or {}
                if o.get("error") or o.get("is_api_error_message"):
                    kind = "auth" if "auth" in str(o.get("error")) else classify(str(o.get("error")))
                    st["kind"] = "" if kind == "error" else kind            # 代號看不出來的，再從訊息判斷
                if m.get("id") and not str(m.get("model", "")).startswith("<"):
                    usage(m["id"], m.get("model"), m.get("usage") or {}, False)      # 這裡的輸出字數還沒算完，長度以上面串流的為準
                for b in m.get("content") or []:
                    if b.get("type") == "tool_use":
                        t.emit("activity", kind="tool", title=tool_title(b["name"], b.get("input") or {}),
                               detail=json.dumps(b.get("input"), ensure_ascii=False)[:2000])
                    elif b.get("type") == "text" and b.get("text", "").strip() and not o.get("parent_tool_use_id"):
                        t.emit("activity", kind="text", title=short(b["text"]), detail=b["text"][:4000])
            elif kind == "user" and not o.get("parent_tool_use_id"):
                for b in (o.get("message") or {}).get("content") or []:
                    if isinstance(b, dict) and b.get("type") == "tool_result" and b.get("is_error"):
                        why = b.get("content")
                        why = why if isinstance(why, str) else "".join(x.get("text", "") for x in why or [] if isinstance(x, dict))
                        t.emit("activity", kind="tool", title=tr("沒成功：") + short(why, 110), detail=why[:2000])
            elif kind == "rate_limit_event":
                win = limit_windows(o.get("rate_limit_info") or {})
                if win:
                    t.emit("limits", win=win)
            elif kind == "result":
                if o.get("is_error") or o.get("subtype") != "success":
                    st["err"] = o.get("result") or "; ".join(map(str, o.get("errors") or [])) or o.get("subtype") or tr("失敗")
                st["final"] = o.get("result") or ""
                most = ((o.get("modelUsage") or {}).get(st["main"]) or {}).get("contextWindow")
                if st["ctx"] and most:
                    t.emit("context", n=st["ctx"], max=most)
                return True

        code, err = self.talk(t, t.prompt, on_line)
        if st["final"] is not None and not st["err"]:
            return Result(True, st["final"])
        msg = st["err"] or err[-800:] or tr("Claude Code 結束碼 %s，沒有回傳結果") % code
        return Result(False, error=msg, kind=st["kind"] or classify(msg))


def context_size(text):
    """讀 /context 的文字，例如「**Tokens:** 28.2k / 1m (3%)」。看不懂就回 (None, None)。"""
    m = re.search(r"Tokens:\**\s*([\d.]+)\s*([km]?)\s*/\s*([\d.]+)\s*([km]?)", text, re.I)
    if not m:
        return None, None
    size = {"": 1, "k": 1000, "m": 1000000}
    return int(float(m[1]) * size[m[2].lower()]), int(float(m[3]) * size[m[4].lower()])


def model_list(got):
    """Claude Code 打招呼時的回答。別名（opus、default）換成真正的模型名稱，同一個只列一次。"""
    out = []
    for m in got.get("models") or []:
        i = str(m.get("resolvedModel") or m.get("value") or "")
        if i and vendors.NAME.fullmatch(i) and m.get("value") != "default" and all(x["id"] != i for x in out):
            out.append({"id": i, "name": str(m.get("displayName") or i)[:60], "note": "", "old": bool(m.get("overflow")),
                        "efforts": [str(e) for e in m.get("supportedEffortLevels") or []] if m.get("supportsEffort") else []})
    return {"models": out, "plan": str((got.get("account") or {}).get("subscriptionType") or "")} if out else None


def limit_windows(r):
    """訂閱額度。新版一次給全部視窗（unifiedWindows），舊版只給目前最緊的一個；utilization 是 0 到 1 的比例。"""
    each = r.get("unifiedWindows") or {r.get("rateLimitType"): r}
    out = []
    for k, w in each.items():
        m = re.fullmatch(r"(five_hour|seven_day)(?:_(\w+))?", str(k))       # 後面多一個名字的，是只管那個模型的上限，例如 seven_day_fable
        if m and isinstance(w, dict) and w.get("utilization") is not None and m[2] in (None, *vendors.of("claude")["limits"]):
            out.append({"name": ("300" if m[1] == "five_hour" else "10080") + (":" + m[2].title() if m[2] else ""), "used": w["utilization"] * 100, "resets": w.get("resetsAt")})
    return out


def extra_credit(report):
    """加購額度（usage credits）開了沒、這個月用了多少。金額的單位是分；不是美元的只說有沒有開。"""
    x = ((report or {}).get("rate_limits") or {}).get("extra_usage")
    if not isinstance(x, dict):
        return {}
    usd = lambda k: x[k] / 100 if x.get("currency") in (None, "USD") and isinstance(x.get(k), (int, float)) else None  # noqa: E731
    return {"extra": {"on": bool(x.get("is_enabled")), "used": usd("used_credits"), "limit": usd("monthly_limit"), "balance": None}}


def usage_windows(text, today=None):
    """讀 /usage 的文字：每 5 小時、每週，有些方案還有只管某個模型的每週上限。"""
    out = []
    for m in re.finditer(r"^Current (session|week)(?: \(([^)\n]+)\))?: ([\d.]+)% used(?:.*?resets ([^(\n]+))?", text, re.M):
        only = next((f for f in vendors.of("claude")["limits"] if f in (m[2] or "").lower()), "")
        if only or m[1] == "session" or m[2] in (None, "all models"):
            out.append({"name": ("300" if m[1] == "session" else "10080") + (":" + only.title() if only else ""), "used": float(m[3]), "resets": reset_time(m[4] or "", today)})
    return out


def reset_time(text, today=None):
    """「Dec 26, 5am」「5:30pm」這類本機時間；看不懂就回 None。"""
    m = re.search(r"(?:([A-Z][a-z]{2})[a-z]* (\d+)\D+?)?(\d+)(?::(\d+))?\s*([ap])m", text)
    if not m:
        return None
    t = today or datetime.now()
    try:
        month = datetime.strptime(m[1], "%b").month if m[1] else t.month
        d = datetime(t.year + (month < t.month), month, int(m[2] or t.day), int(m[3]) % 12 + (12 if m[5] == "p" else 0), int(m[4] or 0))
    except ValueError:
        return None
    return d.timestamp() + (86400 if not m[1] and d < t else 0)


def tool_title(name, i):
    if name.startswith("mcp__"):
        return short(tools.title(name.split("__")[-1], i), 120)
    target = i.get("file_path") or i.get("path") or i.get("command") or i.get("pattern") or i.get("url") \
        or i.get("query") or i.get("description") or ""
    names = {"Read": tr("讀取"), "Write": tr("寫入"), "Edit": tr("修改"), "Bash": tr("執行"), "PowerShell": tr("執行"), "Grep": tr("搜尋"),
             "Glob": tr("找檔案"), "WebSearch": tr("搜尋網路"), "WebFetch": tr("開網頁"), "Agent": tr("子 agent"), "Task": tr("子 agent")}
    return "%s %s" % (names.get(name, name), short(target, 120))
