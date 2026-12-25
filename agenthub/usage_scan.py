"""讀取 Claude Code 與 Codex 留在本機的用量紀錄。

只取計數欄位（token 數、模型、時間、對話編號、名稱），不輸出任何對話內容。
這個檔案刻意寫成單檔、相容 Python 3.6，因為它也會原封不動送到遠端主機執行。
"""
import calendar
import glob
import json
import os
import time


def _ts(s):
    """ISO 8601（UTC）轉 epoch 秒。"""
    try:
        return calendar.timegm(time.strptime(s[:19], "%Y-%m-%dT%H:%M:%S"))
    except (TypeError, ValueError):
        return 0


def _n(d, *keys):
    for k in keys:
        v = d.get(k)
        if isinstance(v, (int, float)):
            return int(v)
    return 0


def claude_roots():
    home = os.path.expanduser("~")
    roots = [os.environ.get("CLAUDE_CONFIG_DIR"), os.path.join(home, ".claude"),
             os.path.join(home, ".config", "claude")]
    return _uniq(os.path.join(r, "projects") for r in roots if r)


def codex_roots():
    home = os.environ.get("CODEX_HOME") or os.path.join(os.path.expanduser("~"), ".codex")
    return _uniq([os.path.join(home, "sessions"), os.path.join(home, "archived_sessions")])


def _uniq(paths):
    out = []
    for p in paths:
        p = os.path.realpath(p)
        if p not in out and os.path.isdir(p):
            out.append(p)
    return out


def _lines(path, offset):
    """從 offset 起逐行讀，只交出已寫完整的行。"""
    with open(path, "rb") as f:
        f.seek(offset)
        for line in f:
            if not line.endswith(b"\n"):
                return
            offset += len(line)
            yield line, offset


def _claude_file(path, offset, ctx):
    stem = os.path.splitext(os.path.basename(path))[0]
    for line, end in _lines(path, offset):
        ctx["_off"] = end
        if b'-title"' in line[:4000] or b'"customTitle"' in line[:4000]:
            try:
                o = json.loads(line.decode("utf-8", "replace"))
            except ValueError:
                continue
            title = o.get("customTitle") or o.get("aiTitle")
            # 使用者自訂的名稱優先於自動產生的
            if title and (o.get("customTitle") or not ctx.get("custom")):
                ctx["custom"] = bool(o.get("customTitle")) or ctx.get("custom", False)
                yield {"meta": 1, "s": "claude", "sid": o.get("sessionId") or stem, "title": str(title)[:120],
                       "custom": 1 if o.get("customTitle") else 0}
            continue
        if b'"type":"assistant"' not in line and b'"type": "assistant"' not in line:
            continue
        try:
            o = json.loads(line.decode("utf-8", "replace"))
        except ValueError:
            continue
        m = o.get("message") or {}
        u = m.get("usage") or {}
        model = m.get("model") or ""
        if o.get("type") != "assistant" or not u or not m.get("id") or model.startswith("<"):
            continue
        cc = u.get("cache_creation") or {}
        w1 = _n(cc, "ephemeral_1h_input_tokens")
        w5 = max(0, _n(u, "cache_creation_input_tokens") - w1)
        det = u.get("output_tokens_details") or {}
        yield {"k": "cc:" + m["id"], "s": "claude", "sid": o.get("sessionId") or stem,
               "th": o.get("agentId") or "", "sub": 1 if o.get("isSidechain") or o.get("agentId") else 0,
               "cwd": o.get("cwd") or "", "m": model, "t": _ts(o.get("timestamp")),
               "i": _n(u, "input_tokens"), "cr": _n(u, "cache_read_input_tokens"), "w5": w5, "w1": w1,
               "o": _n(u, "output_tokens"), "r": _n(det, "thinking_tokens"),
               "fast": 1 if u.get("speed") == "fast" else 0}


def _codex_usage(u):
    cached, cw = _n(u, "cached_input_tokens"), _n(u, "cache_write_input_tokens")
    return {"i": max(0, _n(u, "input_tokens") - cached - cw), "cr": cached, "w5": cw, "w1": 0,
            "o": _n(u, "output_tokens"), "r": _n(u, "reasoning_output_tokens")}


def _codex_file(path, offset, ctx):
    """Codex 的 rollout 檔。

    新版每次回應有一筆 token_usage_record（帶全域唯一的 response_id），優先採用；
    舊版只有累計的 token_count，改用相鄰兩筆的差值。
    子 agent 各有自己的檔案，用 session_id 歸到主對話。
    """
    for line, end in _lines(path, offset):
        ctx["_off"] = end
        head = line[:400]
        if not (b"token_count" in head or b"token_usage_record" in head
                or b"session_meta" in head or b"turn_context" in head):
            continue
        try:
            o = json.loads(line.decode("utf-8", "replace"))
        except ValueError:
            continue
        p = o.get("payload") or {}
        kind = o.get("type")
        if kind == "session_meta":
            # 分支出來的檔案會把上一層的 session_meta 也抄進來，只認第一筆
            if ctx.get("th"):
                continue
            src = p.get("source")
            ctx["th"] = p.get("id") or p.get("session_id") or ""
            ctx["sid"] = p.get("session_id") or ctx["th"]
            ctx["cwd"] = p.get("cwd") or ""
            ctx["sub"] = 1 if isinstance(src, dict) and "subagent" in src else 0
            if ctx["sub"] and ctx["sid"] == ctx["th"]:
                ctx["sid"] = p.get("parent_thread_id") or ctx["th"]
            if not ctx["sub"]:
                yield {"meta": 1, "s": "codex", "sid": ctx["sid"], "cwd": ctx["cwd"]}
        elif kind == "turn_context":
            ctx["m"] = p.get("model") or ctx.get("m", "")
        elif kind == "token_usage_record":
            ctx["rec"] = 1
            ev = {"k": "cx:" + str(p.get("response_id") or "%s:%s" % (p.get("thread_id"), o.get("ordinal"))),
                  "s": "codex", "sid": p.get("session_id") or ctx.get("sid", ""),
                  "th": p.get("thread_id") or ctx.get("th", ""), "sub": ctx.get("sub", 0),
                  "cwd": ctx.get("cwd", ""), "m": p.get("model") or ctx.get("m", ""), "t": _ts(o.get("timestamp")),
                  "fast": 0}
            ev.update(_codex_usage(p.get("usage") or {}))
            yield ev
        elif p.get("type") == "token_count":
            rl = p.get("rate_limits") or {}
            wins = [{"min": w.get("window_minutes"), "used": w.get("used_percent"), "resets": w.get("resets_at")}
                    for w in (rl.get("primary"), rl.get("secondary")) if w]
            if wins:
                yield {"lim": 1, "s": "codex", "t": _ts(o.get("timestamp")), "win": wins, "plan": rl.get("plan_type")}
            info = p.get("info") or {}
            tot = info.get("total_token_usage")
            if not tot or ctx.get("rec"):
                continue
            prev = ctx.get("tot") or {}
            grown = _n(tot, "total_tokens") - _n(prev, "total_tokens")
            ctx["tot"] = tot
            if grown <= 0:
                continue
            last = info.get("last_token_usage") or tot
            use = last if prev or ctx.get("sub") else tot
            ev = {"k": "cx:%s:%d" % (ctx.get("th", path), _n(tot, "total_tokens")), "s": "codex",
                  "sid": ctx.get("sid", ""), "th": ctx.get("th", ""), "sub": ctx.get("sub", 0),
                  "cwd": ctx.get("cwd", ""), "m": ctx.get("m", ""), "t": _ts(o.get("timestamp")), "fast": 0}
            ev.update(_codex_usage(use))
            yield ev


def _codex_titles(home=None):
    home = home or os.environ.get("CODEX_HOME") or os.path.join(os.path.expanduser("~"), ".codex")
    try:
        with open(os.path.join(home, "session_index.jsonl"), "rb") as f:
            for line in f:
                try:
                    o = json.loads(line.decode("utf-8", "replace"))
                except ValueError:
                    continue
                if o.get("id") and o.get("thread_name"):
                    yield {"meta": 1, "s": "codex", "sid": o["id"], "title": str(o["thread_name"])[:120], "custom": 1}
    except (IOError, OSError):
        return


def list_files(home=None):
    """home 為 (種類, 設定資料夾) 時，只列那個資料夾的紀錄。"""
    if home:
        subs = ["projects"] if home[0] == "claude" else ["sessions", "archived_sessions"]
        roots = [(r, home[0]) for r in _uniq(os.path.join(home[1], s) for s in subs)]
    else:
        roots = [(r, "claude") for r in claude_roots()] + [(r, "codex") for r in codex_roots()]
    return [(p, kind) for r, kind in roots for p in glob.glob(os.path.join(r, "**", "*.jsonl"), recursive=True)]


def scan(state, files=None, home=None):
    """state 為 {路徑: [已讀位置, 解析狀態]}，就地更新；逐筆交出事件。"""
    for path, kind in (list_files(home) if files is None else files):
        try:
            size = os.path.getsize(path)
        except OSError:
            continue
        off, ctx = state.get(path) or (0, {})
        if size == off:
            continue
        if size < off:
            off, ctx = 0, {}
        ctx = dict(ctx)
        ctx["_off"] = off
        try:
            for ev in (_claude_file if kind == "claude" else _codex_file)(path, off, ctx):
                yield ev
        except (IOError, OSError):
            continue
        state[path] = [ctx.pop("_off"), ctx]
    if files is None and (not home or home[0] == "codex"):
        for ev in _codex_titles(home and home[1]):
            yield ev


def remote_main(state_json):
    """在遠端主機上執行：把結果壓縮後印成一行。"""
    state = json.loads(state_json)
    events = list(scan(state))
    _send(events=events, state=state)


def remote_probe():
    """在遠端主機上執行：只回報有哪些紀錄檔，不讀內容。"""
    _send(files=[os.path.basename(p) for p, _ in list_files()])


def _send(**data):
    import base64
    import socket
    import zlib
    data["host"] = socket.gethostname()
    print("AGENTHUB1:" + base64.b64encode(zlib.compress(json.dumps(data).encode("utf-8"), 6)).decode("ascii"))
