"""OpenAI Codex CLI。"""
import glob
import json
import os
import re
import subprocess
import tempfile
import threading
import time
from pathlib import Path

from .. import tools, usage_scan, vendors
from .base import WINDOWS, Adapter, Result, capture, classify, clean_env, kill_tree, popen, run_lines, short, stamp, which
from ..i18n import later, tr


class Codex(Adapter):
    id = "codex"
    label = "Codex"
    company = "OpenAI"
    usage_source = "codex"
    login_hint = later("在終端機執行 codex login，完成後按「重新偵測」。")
    home_env = "CODEX_HOME"
    other_logins = ("OPENAI_API_KEY", "CODEX_API_KEY", "CODEX_ACCESS_TOKEN")

    def __init__(self):
        self.tried, self.trying = {}, threading.Lock()       # (程式, 更新時間) -> (擋不擋得住讀外面, 什麼時候試的)

    @property
    def efforts(self):
        return tuple(vendors.of(self.id)["efforts"])

    def home(self, home=""):
        return Path(home or os.environ.get("CODEX_HOME") or Path.home() / ".codex")

    def find(self):
        exe = which("codex")
        if exe:
            return exe
        home = Path.home()
        for p in (home / ".local/bin/codex", home / ".local/bin/codex.exe"):
            if p.exists():
                return str(p)
        if WINDOWS:
            # 桌面版把 CLI 路徑寫在設定檔；更新後版本號會變，所以也問系統一次
            try:
                m = re.search(r"CODEX_CLI_PATH\s*=\s*['\"](.+?)['\"]\s*$",
                              (self.home() / "config.toml").read_text(encoding="utf-8"), re.M)
                if m and os.path.exists(m.group(1)):
                    return m.group(1)
            except OSError:
                pass
            code, out = capture(["powershell", "-NoProfile", "-Command",
                                 "(Get-AppxPackage OpenAI.Codex).InstallLocation"])
            p = os.path.join(out.splitlines()[-1].strip(), "app", "resources", "codex.exe") if code == 0 and out else ""
            if p and os.path.exists(p):
                return p
        found = []
        for ext in (".vscode", ".vscode-server", ".cursor", ".cursor-server"):
            found += glob.glob(str(home / ext / "extensions/openai.chatgpt-*/bin/*/codex*"))
        found = [f for f in found if os.path.basename(f) in ("codex", "codex.exe")]
        return max(found, key=os.path.getmtime) if found else ""

    def detect(self):
        exe = self.find()
        if not exe:
            return {"installed": False, "login": None, "detail": tr("找不到 codex 指令"),
                    "install": "https://learn.chatgpt.com/docs/cli"}
        code, ver = capture([exe, "--version"])
        login, who = self.login_status(exe)
        return {"installed": True, "path": exe, "version": ver.split(" ")[-1], "sandbox": self.windows_sandbox() if WINDOWS else "",
                "login": login, "detail": who}

    def login_status(self, exe, home=""):
        code, out = capture([exe, "login", "status"], env=self.env(home))
        line = next((x for x in out.splitlines() if "ogged in" in x), "")
        return code == 0 if line or code > 0 else None, line.replace("Logged in using ", "") if code == 0 else ""

    def login_args(self, exe):
        return [exe, "login"]

    def ask(self, exe, home, *asks):
        """問 app-server 幾件事，不會呼叫模型。asks 是 (方法, 參數)；回傳對應的答案，問不到的是空的。"""
        p = popen([exe, "app-server"], str(Path.home()), self.env(home))
        late = threading.Timer(25, kill_tree, (p,))
        late.start()
        got = {}
        try:
            for o in ({"id": 1, "method": "initialize", "params": {"clientInfo": {"name": "agenthub", "title": "AgentHub", "version": "1"}}},
                      {"method": "initialized"}, *({"id": i, "method": m, **({"params": a} if a is not None else {})} for i, (m, a) in enumerate(asks, 2))):
                p.stdin.write((json.dumps(o) + "\n").encode())
            p.stdin.flush()
            for line in p.stdout:
                try:
                    o = json.loads(line)
                except ValueError:
                    continue
                if o.get("id") in range(2, len(asks) + 2) and "method" not in o:
                    got[o["id"]] = o.get("result") or {}
                    if len(got) == len(asks):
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
        return [got.get(i) or {} for i in range(2, len(asks) + 2)]

    def quota(self, exe, home=""):
        who, lim = self.ask(exe, home, ("account/read", {"refreshToken": False}), ("account/rateLimits/read", None))
        who, lim = who.get("account") or {}, lim.get("rateLimits") or {}
        win = [{"min": w.get("windowDurationMins"), "used": w["usedPercent"], "resets": w.get("resetsAt")}
               for w in (lim.get("primary"), lim.get("secondary")) if w and w.get("usedPercent") is not None]
        out = {"windows": win, "who": who.get("email") or "", "plan": lim.get("planType") or who.get("planType")}
        c = lim.get("credits")
        if isinstance(c, dict):
            try:
                left = float(c.get("balance") or 0)
            except (TypeError, ValueError):
                left = None
            out["extra"] = {"on": bool(c.get("hasCredits") or c.get("unlimited")), "used": None, "limit": None, "balance": left}
        return out if win or who else None

    def models(self, config=None):
        return vendors.models(self.id)

    def catalog(self, exe, home=""):
        who, got = self.ask(exe, home, ("account/read", {"refreshToken": False}), ("model/list", {}))
        out = [{"id": str(m["id"]), "name": str(m.get("displayName") or m["id"])[:60], "note": "", "old": False,
                "efforts": [e for e in (r.get("reasoningEffort") for r in m.get("supportedReasoningEfforts") or []) if e in self.efforts]}
               for m in got.get("data") or [] if not m.get("hidden") and vendors.NAME.fullmatch(str(m.get("id") or ""))]
        return {"models": out, "plan": str((who.get("account") or {}).get("planType") or "")} if out else None

    @staticmethod
    def walls(write, dirs=()):
        """只碰得到任務資料夾的權限設定。整台電腦先擋下，再打開執行程式要用的系統檔案和這幾個資料夾；不能連網。"""
        mode = "write" if write else "read"
        rows = {":root": "deny", ":minimal": "read", ":workspace_roots": {".": mode}}
        rows.update({str(d): mode for d in dirs})
        show = lambda v: "{%s}" % ",".join("%s=%s" % (json.dumps(k, ensure_ascii=False), show(x)) for k, x in v.items()) if isinstance(v, dict) else json.dumps(v)  # noqa: E731
        a = ["-c", "default_permissions=agenthub", "-c", "permissions.agenthub.filesystem=" + show(rows)]
        return a + ["-c", "windows.sandbox=mxc"] if WINDOWS else a      # Windows 的另外兩種沙箱：一種擋不住讀取，一種要系統管理員設定

    def loose(self, agent):
        """每台電腦的情況不同，所以真的試一次：放一個資料夾外的檔案，看讀不讀得到。不呼叫模型，同一版只試一次。"""
        exe = agent["config"].get("path") or self.find()
        if not exe:
            return ""
        with self.trying:
            key = exe, stamp(exe)
            ok, at = self.tried.get(key, (False, 0))
            if not ok and time.time() - at > 600:           # 擋得住就記著；擋不住也可能只是剛好太忙，過一陣子再試
                ok = self.holds(exe)
                self.tried[key] = ok, time.time()
        if ok:
            return ""
        return tr("這台電腦上的 Codex 還限制不了讀檔範圍。請更新 Codex 和 Windows 11。") if WINDOWS else tr("這台電腦上的 Codex 還限制不了讀檔範圍。請更新 Codex；Linux 上還需要 bubblewrap。")

    def holds(self, exe):
        with tempfile.TemporaryDirectory(prefix="agenthub-") as d:
            d = os.path.realpath(d)
            for n in ("home", "in", "out"):
                os.mkdir(os.path.join(d, n))
            for n in ("in", "out"):
                Path(d, n, "a.txt").write_text("seen-" + n, encoding="utf-8")
            env = clean_env(CODEX_HOME=os.path.join(d, "home"))          # 空的設定資料夾，使用者自己的設定不影響結果

            def see(p):
                args = ["cmd.exe", "/d", "/c", "type " + p.replace("/", "\\")] if WINDOWS else ["cat", p]
                return capture([exe, "sandbox", *self.walls(False), "-P", "agenthub", "-C", os.path.join(d, "in"), "--", *args], timeout=30, env=env)[1]
            return "seen-in" in see("a.txt") and "seen-out" not in see("../out/a.txt")

    def reopen(self, agent, sid, model):
        """在終端機接著聊的指令：開一份副本，原本那段對話不受影響。"""
        exe = agent["config"].get("path") or self.find()
        alone = "--no-daemon" in capture([exe, "fork", "--help"], timeout=15)[1]        # 桌面版附的 Codex 沒有背景服務，要單獨執行
        return [exe, "fork", *(["--no-daemon"] if alone else []), "-m", model, sid]

    def command(self, t):
        exe = t.agent["config"].get("path") or self.find()
        a = [exe, "exec", "--json", "--skip-git-repo-check", "-C", t.cwd, "-m", t.model]
        if t.effort:
            a += ["-c", "model_reasoning_effort=" + t.effort]
        a += ["--enable" if t.agent["config"].get("subagents") else "--disable", "multi_agent"]       # 自己再開 subagent：預設不行
        walls = t.inside and t.permission in ("read", "edit")
        if t.inside or not t.agent["config"].get("user_mcp"):
            a.append("--ignore-user-config")   # 不載入桌面版的外掛與 MCP；登入不受影響
        if WINDOWS and not walls:       # 預設沿用使用者自己的沙箱設定；只有他在 agent 設定裡明確選了才換。
            # 獨立帳號隔離（elevated）綁在原本的設定資料夾，在額外帳號裡重新設定會弄壞它，所以那邊固定用一般沙箱
            plain = t.home or t.agent["config"].get("user_sandbox")
            a += ["-c", "windows.sandbox=" + ("unelevated" if plain else self.windows_sandbox())]
        if t.permission == "full":
            a.append("--dangerously-bypass-approvals-and-sandbox")
        elif walls:                            # 不能同時用 -s，那樣會改用舊的設定，讀取就擋不住了
            a += self.walls(t.permission != "read", t.extra_dirs) + ["-c", "approval_policy=never"]
        else:
            a += ["-s", "read-only" if t.permission == "read" else "workspace-write"]
            if t.permission == "auto":
                a += ["-c", "approval_policy=on-request", "--approvals-reviewer", "auto-review"]
            else:
                a += ["-c", "approval_policy=never"]
            if t.permission != "read":
                for d in t.extra_dirs:
                    a += ["--add-dir", d]
        if t.mcp_url:
            m = "mcp_servers.agenthub."
            a += ["-c", m + "url=" + t.mcp_url, "-c", m + "bearer_token_env_var=AGENTHUB_TOKEN",
                  "-c", m + "default_tools_approval_mode=approve", "-c", m + "tool_timeout_sec=120"]
        if t.session_id:
            a += ["fork" if t.agent.get("fork") else "resume", t.session_id]
        return a + ["-"]

    def windows_sandbox(self):
        try:
            m = re.search(r"^\[windows\]\s*(?:\n(?!\[).*)*?\nsandbox\s*=\s*\"(\w+)\"",
                          (self.home() / "config.toml").read_text(encoding="utf-8"), re.M)
            return m.group(1) if m else "unelevated"
        except OSError:
            return "unelevated"

    compacts, focus = True, False

    def compact(self, t):
        """exec 沒有壓縮指令，改問 app-server：先接回那段對話，再請它壓縮。"""
        exe, started = t.agent["config"].get("path") or self.find(), time.time()
        p = popen([exe, "app-server"], t.cwd, self.env(t.home))
        over = threading.Event()

        def guard():                 # 使用者按停止，或太久沒結果
            while not over.wait(0.3):
                if t.cancel.is_set() or time.time() - started > 900:
                    kill_tree(p)
                    return
        threading.Thread(target=guard, daemon=True).start()
        sizes, most, done, err = [], None, False, ""

        def send(o):
            p.stdin.write((json.dumps(o) + "\n").encode())
            p.stdin.flush()
        try:
            send({"id": 1, "method": "initialize", "params": {"clientInfo": {"name": "agenthub", "title": "AgentHub", "version": "1"}}})
            send({"method": "initialized"})
            send({"id": 2, "method": "thread/resume", "params": {"threadId": t.session_id, "model": t.model, "cwd": t.cwd, "excludeTurns": True}})
            for line in p.stdout:
                try:
                    o = json.loads(line)
                except ValueError:
                    continue
                k, q = o.get("method"), o.get("params") or {}
                if "id" in o and k is None and o.get("error"):
                    err = str(o["error"].get("message") or o["error"])
                    break
                if o.get("id") == 2 and k is None:
                    send({"id": 3, "method": "thread/compact/start", "params": {"threadId": t.session_id}})
                    t.emit("read")
                elif k == "thread/tokenUsage/updated":
                    u = q.get("tokenUsage") or {}
                    sizes.append((u.get("last") or {}).get("totalTokens"))
                    most = u.get("modelContextWindow") or most
                elif k == "error" and not q.get("willRetry"):
                    err = str((q.get("error") or {}).get("message") or tr("失敗"))
                elif k == "turn/completed":
                    turn = q.get("turn") or {}
                    done = turn.get("status") == "completed"
                    err = "" if done else str((turn.get("error") or {}).get("message") or err or tr("沒有完成"))
                    break
        except OSError as e:
            err = err or str(e)
        finally:
            over.set()
            try:                     # 讓它自己收尾，把結果寫完
                p.stdin.close()
                p.wait(5 if done else 0.1)
            except (OSError, subprocess.TimeoutExpired):
                pass
            kill_tree(p)
            for f in (p.stdout, p.stderr):
                try:
                    f.close()
                except OSError:
                    pass
        t.emit("scan", files=self.rollouts(t.session_id, started, t.home))
        if not done:
            msg = err or (tr("已停止") if t.cancel.is_set() else tr("Codex 沒有回應"))
            return Result(False, error=msg, kind="cancelled" if t.cancel.is_set() else classify(msg))
        sizes = [x for x in sizes if x]
        after = sizes[-1] if len(sizes) > 1 else None
        if after:
            t.emit("context", n=after, max=most)
        t.emit("compacted", before=sizes[0] if sizes else None, after=after)
        return Result(True)

    def context(self, sid, started, home=""):
        """從紀錄檔尾端讀對話目前的長度：(token, 上限, 這一回合有沒有自動壓縮過)。"""
        files = sorted((self.home(home) / "sessions").glob("**/rollout-*%s*.jsonl" % sid), key=os.path.getmtime)
        n = most = None
        packed = False
        if files:
            with open(files[-1], "rb") as f:
                f.seek(max(0, os.path.getsize(files[-1]) - (4 << 20)))
                for line in f:
                    if b'"token_count"' in line[:400]:
                        try:
                            info = json.loads(line)["payload"].get("info") or {}
                        except (ValueError, KeyError, AttributeError):
                            continue
                        n = (info.get("last_token_usage") or {}).get("total_tokens") or n
                        most = info.get("model_context_window") or most
                    elif b'"type":"compacted"' in line[:400]:
                        m = re.search(rb'"timestamp":"([^"]+)"', line[:400])
                        packed = packed or bool(m and usage_scan._ts(m[1].decode()) >= started)
        return n, most, packed

    def rollouts(self, sid, started, home=""):
        """這個對話（與它的子 agent）可能寫到的 rollout 檔。"""
        root = self.home(home) / "sessions"
        out = {str(p) for p in root.glob("**/rollout-*%s*.jsonl" % sid)}
        for ago in (0, 86400):
            day = root / time.strftime("%Y/%m/%d", time.localtime(time.time() - ago))
            try:
                out |= {e.path for e in os.scandir(day) if e.name.endswith(".jsonl") and e.stat().st_mtime >= started - 5}
            except OSError:
                pass
        return [(os.path.realpath(p), "codex") for p in out]

    def run(self, t):
        st = {"last": "", "err": "", "done": False, "sid": t.session_id, "usage": None}
        started = time.time()
        stop = threading.Event()

        def poll():
            """回合進行中就去讀 rollout，才能即時掌握用量並在超額時停下來。"""
            while not stop.wait(3):
                if st["sid"]:
                    t.emit("scan", files=self.rollouts(st["sid"], started, t.home))

        threading.Thread(target=poll, daemon=True).start()

        def on_line(line):
            try:
                o = json.loads(line)
            except ValueError:
                return
            k = o.get("type")
            if k == "thread.started":
                st["sid"] = o.get("thread_id")
                t.emit("session", id=st["sid"])
            elif k in ("item.started", "item.updated", "item.completed"):
                t.emit("read")
                it = o.get("item") or {}
                kind = it.get("type")
                if kind == "agent_message" and k == "item.completed":
                    st["last"] = it.get("text", "")
                    t.emit("live", text=st["last"], reset=True)
                    t.emit("activity", kind="text", title=short(st["last"]), detail=st["last"][:4000])
                elif kind == "reasoning":
                    t.emit("live", text=short(it.get("text") or tr("思考中…"), 300), reset=True)
                elif kind == "error":
                    if "econnecting" not in str(it.get("message")):
                        t.emit("activity", kind="error", title=short(it.get("message")), detail=str(it.get("message")))
                elif kind == "mcp_tool_call" and k == "item.completed":
                    if it.get("status") == "failed" or it.get("error"):
                        res = "".join(x.get("text", "") for x in (it.get("result") or {}).get("content") or [] if isinstance(x, dict))
                        why = res or str((it.get("error") or {}).get("message") or "")
                        t.emit("activity", kind="tool", title=tr("沒成功：") + short(why, 110), detail=why[:2000])
                elif kind not in ("tool_call", None) and k == ("item.completed" if kind in ("file_change", "web_search") else "item.started"):
                    t.emit("activity", kind="tool", title=item_title(it), detail=item_detail(it))
            elif k == "turn.completed":
                st["done"], st["usage"] = True, o.get("usage")
                return True
            elif k == "turn.failed":
                st["err"] = (o.get("error") or {}).get("message") or tr("失敗")
                return True
            elif k == "error" and "econnecting" not in str(o.get("message")):
                st["err"] = str(o.get("message"))

        try:
            code, err = run_lines(self.command(t), t.prompt, t.cwd, self.env(t.home, AGENTHUB_TOKEN=t.mcp_token),
                                  on_line, t.cancel)
        finally:
            stop.set()
        if st["sid"]:
            t.emit("scan", files=self.rollouts(st["sid"], started, t.home), final=True, fallback=st["usage"])
            n, most, packed = self.context(st["sid"], started, t.home)
            if n:
                t.emit("context", n=n, max=most)
            if packed:
                t.emit("compacted", auto=True)
        if st["done"]:
            return Result(True, st["last"])
        msg = st["err"] or err[-800:] or tr("Codex 結束碼 %s，沒有回傳結果") % code
        return Result(False, error=msg, kind=classify(msg))


def bare_command(c):
    """去掉 Codex 自動加上的 shell 外殼，只留真正的指令。"""
    m = re.match(r"""^"?[^"]*?(?:powershell|pwsh|bash|zsh|sh)(?:\.exe)?"?\s+-(?:Command|lc|c)\s+(['"]?)(.*)\1$""", str(c or ""), re.S | re.I)
    return m.group(2) if m else str(c or "")


def item_detail(it):
    k = it.get("type")
    if k == "command_execution":
        return bare_command(it.get("command"))[:2000]
    if k == "file_change":
        return "\n".join("%s %s" % (c.get("kind", ""), c.get("path", "")) for c in it.get("changes") or [])[:2000]
    if k == "mcp_tool_call":
        return json.dumps(it.get("arguments"), ensure_ascii=False, indent=1)[:2000]
    return json.dumps(it, ensure_ascii=False)[:2000]


def item_title(it):
    k = it.get("type")
    if k == "command_execution":
        return tr("執行 ") + short(bare_command(it.get("command")), 120)
    if k == "file_change":
        return tr("修改 ") + short(", ".join(os.path.basename(c.get("path", "")) for c in it.get("changes") or []), 120)
    if k == "mcp_tool_call":
        return short(tools.title(it.get("tool"), it.get("arguments")), 120)
    if k == "web_search":
        return tr("搜尋網路 ") + short(it.get("query") or "", 100)
    if k == "todo_list":
        return tr("更新待辦清單")
    if k == "collab_tool_call":
        return tr("子 agent ") + str(it.get("tool") or "")
    return str(k)
