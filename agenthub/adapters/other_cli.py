"""其他廠商的 CLI。這些不接指揮台的 MCP，改用文字協定（見 hub.py 的 TEXT_PROTOCOL）。"""
import json

from .base import Adapter, Result, capture, classify, clean_env, run_lines, short, split_command, which
from ..i18n import later, tr


class Antigravity(Adapter):
    """Google Antigravity CLI（agy）。依 https://antigravity.google/docs/cli/headless.md 實作。"""
    id = "antigravity"
    label = "Antigravity CLI"
    company = "Google"
    efforts = ("low", "medium", "high", "xhigh", "max")
    mcp = False
    verified = False
    login_hint = later("在終端機執行 agy 並完成登入，再按「重新偵測」。")

    def detect(self):
        exe = which("agy")
        if not exe:
            return {"installed": False, "login": None, "detail": tr("找不到 agy 指令"),
                    "install": "https://antigravity.google/docs/cli"}
        return {"installed": True, "path": exe, "version": capture([exe, "--version"])[1][:40], "login": None}

    def run(self, t):
        a = [t.agent["config"].get("path") or which("agy"), "--output-format", "stream-json",
             "--input-format", "stream-json"]
        if t.model:
            a += ["--model", t.model]
        if t.effort:
            a += ["--effort", t.effort]
        if t.permission == "full":
            a.append("--dangerously-skip-permissions")
        else:
            a.append("--sandbox")      # 還沒有實測過擋不擋得住讀取，所以不能提供給別人（見 Adapter.loose）
        if t.session_id:
            a += ["--conversation", t.session_id]
        st = {"res": None}

        def on_line(line):
            try:
                o = json.loads(line)
            except ValueError:
                return
            ev = o.get("event")
            body = o.get(ev) if isinstance(o.get(ev), dict) else o
            if body.get("conversation_id"):
                t.emit("session", id=body["conversation_id"])
            if ev == "step_update":
                t.emit("read")
                if body.get("text_delta"):
                    t.emit("live", text=body["text_delta"])
                if body.get("step_type") == "tool" and body.get("state") == "ACTIVE" and body.get("tool_name"):
                    t.emit("activity", kind="tool", title=body["tool_name"],
                           detail=json.dumps(body.get("tool_info"), ensure_ascii=False)[:2000])
            elif ev == "result":
                st["res"] = body
                return True

        msg = json.dumps({"event": "user", "message": {"content": t.prompt}}, ensure_ascii=False) + "\n"
        code, err = run_lines(a, msg, t.cwd, clean_env(), on_line, t.cancel)
        r = st["res"] or {}
        u = r.get("usage") or {}
        if u:
            cached = u.get("cache_read_tokens") or 0
            t.emit("usage", key=None, model=t.model or "antigravity", i=max(0, (u.get("input_tokens") or 0) - cached),
                   cr=cached, w5=0, w1=0, o=(u.get("output_tokens") or 0) + (u.get("thinking_tokens") or 0),
                   r=u.get("thinking_tokens") or 0)
        if r.get("status") == "SUCCESS":
            return Result(True, r.get("response") or "")
        e = str(r.get("error") or err[-800:] or tr("結束碼 %s") % code)
        return Result(False, error=e, kind=classify(e))


class CustomCLI(Adapter):
    """任何能從 stdin 讀提示、把答案印到 stdout 的指令。"""
    id = "custom"
    label = later("自訂指令")
    company = later("自訂")
    mcp = False
    login_hint = later("請在終端機確認這個指令可以單獨執行。")

    def detect(self):
        return {"installed": True, "login": None, "detail": tr("從 stdin 讀提示、把答案印到 stdout 的任何指令")}

    def run(self, t):
        cmd = t.agent["config"].get("command") or ""
        if not cmd.strip():
            return Result(False, error=tr("尚未設定指令"), kind="error")
        args = [p.replace("{model}", t.model or "").replace("{effort}", t.effort or "") for p in split_command(cmd)]
        args[0] = which(args[0]) or args[0]
        out = []

        def on_line(line):
            if not out:
                t.emit("read")
            out.append(line)
            t.emit("live", text=line + "\n")

        # 這類指令沒有對話記憶，把先前往來附在前面
        code, err = run_lines(args, t.prompt, t.cwd, clean_env(), on_line, t.cancel)
        text = "\n".join(out).strip()
        if code == 0:
            return Result(True, text)
        msg = err[-800:] or short(text, 400) or tr("結束碼 %s") % code
        return Result(False, error=msg, kind=classify(msg))
