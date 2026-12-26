"""不用瀏覽器的指令：讓 agent，或在伺服器上的人，用終端機加入團隊、改設定、看狀態。

程式在背景執行，這裡的每個指令只是對它說一句話。還沒決定的事（要提供誰、最多用多少）一定先問使用者，不自己猜。
"""
import argparse
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path

from . import autostart, link
from .paths import WINDOWS, data_dir, desktop
from .i18n import every, later, listed, tr

ASK = 2         # 結束代碼：還需要使用者回答
COMMANDS = ("join", "status", "share", "login-link", "leave", "up", "stop", "autostart")
MODEL = {"claude": "claude-opus-5-6"}
PERMISSION = {"read": later("只看檔案"), "edit": later("看檔案、改檔案（只限各任務自己的資料夾）"), "auto": later("看檔案、改檔案、執行指令（由 Claude Code 或 Codex 自己的自動審核把關）")}
LEVELS = list(PERMISSION) + ["full"]


def can_text(level):
    """給人看的勾選清單。full 只會出現在舊設定裡。"""
    n = LEVELS.index(level) if level in LEVELS else 0
    return tr("完全放行") if n == 3 else " ".join(("✓" if i <= n else "✗") + t for i, t in enumerate((tr("看檔案"), tr("改檔案"), tr("執行指令"))))


class Fail(Exception):
    pass


def launch(data, port=0):
    """在背景啟動：沒有視窗，關掉終端機、瀏覽器或 agent 的對話都會繼續執行。"""
    env = {k: v for k, v in os.environ.items() if not k.startswith("CODEX_SANDBOX") and k != "SSH_CONNECTION"}
    exe = Path(sys.executable)
    if exe.name.lower() == "pythonw.exe" and exe.with_name("python.exe").exists():      # 自動啟動用的是 pythonw，它開的工具會閃出視窗
        exe = exe.with_name("python.exe")
    cmd = [str(exe), "-m", "agenthub", "serve", "--no-browser"] + (["--port", str(port)] if port else [])
    with open(str(data / "startup.log"), "wb") as err:         # 還沒開始記錄就失敗時，原因會在這裡
        kw = dict(cwd=str(Path(__file__).resolve().parent.parent), env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=err)
        if not WINDOWS:
            return subprocess.Popen(cmd, start_new_session=True, **kw)
        quiet = 0x08000000 | 0x200
        try:
            return subprocess.Popen(cmd, creationflags=quiet | 0x01000000, **kw)
        except OSError:         # 有些環境不准脫離
            return subprocess.Popen(cmd, creationflags=quiet, **kw)


class Hub:
    """在背景執行的那個 AgentHub。"""

    def __init__(self):
        from .__main__ import load_key, running_url
        self.data = data_dir()
        self.key = load_key(self.data)
        self.find = lambda: running_url(self.data, self.key)
        self.url = self.find()

    def up(self, port=0):
        if self.url:
            return False
        p = launch(self.data, port)
        for _ in range(120):
            time.sleep(0.25)
            self.url = self.find()
            if self.url:
                return True
            if p.poll() is not None:            # 有人同時開了另一個，這個就會讓開
                self.url = self.find()
                if self.url:
                    return True
                break
        try:
            why = (self.data / "startup.log").read_text(encoding="utf-8", errors="replace").strip().splitlines()[-1]
        except (OSError, IndexError):
            why = tr("細節在 %s") % (self.data / "agenthub.log")
        raise Fail(tr("AgentHub 沒有啟動成功：") + why)

    def call(self, method, path, body=None, timeout=60):
        r = urllib.request.Request(self.url + path, method=method, data=None if body is None else json.dumps(body).encode("utf-8"),
                                   headers={"Authorization": "Bearer " + self.key, "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(r, timeout=timeout) as f:
                return json.loads(f.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            try:
                why = json.loads(e.read().decode("utf-8"))["error"]
            except (ValueError, KeyError):
                why = "HTTP %d" % e.code
            raise Fail(why)
        except OSError as e:
            raise Fail(tr("連不上 AgentHub：%s") % e)

    def boot(self):
        return self.call("GET", "/api/bootstrap")

    def found(self):
        """這台電腦上裝了哪些 agent。剛啟動時要等它找完。"""
        for _ in range(80):
            ps = [p for p in self.boot()["providers"] if p["id"] in ("claude", "codex", "antigravity")]
            if all(p["installed"] is not None for p in ps):
                break
            time.sleep(0.5)
        return [p for p in ps if p["installed"]]

    def team(self, name=""):
        ts = [t for t in self.boot()["teams"] if not t["out"]]
        got = [t for t in ts if not name or t["team"] == name or t["id"] == name]
        if len(got) != 1:
            raise Fail(tr("你還沒有加入任何團隊。") if not ts else tr("找不到這個團隊。") if not got else tr("你在好幾個團隊裡，請加上 --team：") + listed(t["team"] for t in ts))
        return got[0]


def money(text):
    if str(text).lower() in ("none", "no", *every("不限")):
        return None
    try:
        v = float(str(text).lstrip("$"))
        if 0 <= v < 1e6:
            return v
    except ValueError:
        pass
    raise Fail(tr("每天上限請填美元金額，例如 5；不設上限填 none"))


def cap_text(cap):
    return tr("每天最多 $%g") % cap if cap is not None else tr("沒有每天上限")


def web_link(hub, t):
    """給本人用的登入連結；團隊那邊的版本太舊就沒有。"""
    try:
        r = hub.call("POST", "/t/%s/api/people/again" % t["id"], {})
    except Fail as e:
        return tr("（現在拿不到網頁連結：%s）") % e
    return tr("%s\n  在手機或任何電腦的瀏覽器打開就是「%s」，用一次就失效。%s") % (
        r["link"], t["me"], "" if r["anywhere"] else tr("\n  注意：這個網址只有和開團隊的人在同一個網路才打得開。"))


def in_browser(hub, d):
    """打開已經填好邀請的頁面，名字和要提供的 agent 由使用者自己在上面選。"""
    if not desktop():
        raise Fail(tr("這台電腦沒有圖形桌面，或你是用 SSH 連進來的，打不開瀏覽器。請改成在對話裡問使用者。"))
    hub.up()
    code = link.encode_invite(d["name"], d["addrs"], d["fingerprint"], d["secret"], d["who"])
    if not webbrowser.open("%s/#key=%s&invite=%s" % (hub.url, hub.key, code)):
        raise Fail(tr("這台電腦打不開瀏覽器。請改成在對話裡問使用者。"))
    print(tr("已經在這台電腦的瀏覽器打開「%s」的邀請。名字、要提供哪些 agent、允許範圍和每天上限，使用者會自己在頁面上選，不用再問。\n"
             "他說好了之後，用 status 確認。他沒看到頁面的話，再執行一次這個指令。") % d["name"])


def join(hub, a):
    d = link.decode_invite(sys.stdin.read() if a.code == "-" else a.code)
    if a.browser:
        return in_browser(hub, d)
    hub.up()
    found = hub.found()
    if not found:
        raise Fail(tr("這台電腦上找不到 Claude Code 或 Codex。請先安裝並登入，再執行一次。"))
    todo = [x for x, miss in ((tr("名字"), not (a.name or d["who"])), (tr("要提供哪些 agent"), a.agents is None),
                           (tr("允許他們做到哪裡"), a.permission is None and (a.agents or "").lower() != "none"), (tr("每天上限"), a.cap is None and (a.agents or "").lower() != "none")) if miss]
    if todo:
        if desktop() and not (a.name or a.agents or a.cap or a.permission):
            print(tr("這是「%s」的團隊，還沒有加入。先問使用者想怎麼加入：\n"
                     "  - 在這台電腦的瀏覽器裡點：執行 join <邀請碼> --browser，會打開填好邀請的頁面，其他的他自己在上面選\n"
                     "  - 在這裡回答：照下面的說明，問他：%s\n") % (d["name"], listed(todo)))
        else:
            print(tr("這是「%s」的團隊。還沒有加入，請先問使用者：%s。\n") % (d["name"], listed(todo)))
        print(tr("這台電腦上可以提供的 agent："))
        for p in found:
            print(tr("  %s（%s）%s") % (p["id"], p["label"], tr("　需要先登入") if p["login"] is False else ""))
        print(tr("\n加入之後：\n  - 團隊的人可以請這些 agent 工作。他們只在這台電腦上執行，用你自己的登入和額度，登入資訊不會傳出去。"
              "\n  - 他們在 %s 底下各任務自己的資料夾工作。") % hub.boot()["settings"]["workspace"])
        print(tr("\n允許他們做到哪裡（請使用者自己選；團隊的每個人都看得到這個設定，只有他能改）："))
        for k, text in PERMISSION.items():
            print("  %-5s %s" % (k, text))
        print(tr("\n用到每天上限就停。以上隨時可以改，也可以退出團隊。\n\n問好之後執行（agent 用逗號分開，不提供就填 none；可以指定模型，例如 claude=claude-sonnet-5-6）："))
        print(tr("  join <邀請碼>%s --agents %s --permission edit --cap 5") % ("" if d["who"] else tr(" --name 名字"), ",".join(p["id"] for p in found)))
        return ASK
    cap, want = money(a.cap or "none"), [] if a.agents.lower() == "none" else [x.strip().partition("=") for x in a.agents.split(",") if x.strip()]
    ids = {p["id"]: p for p in found}
    for pid, _, model in want:
        if pid not in ids:
            raise Fail(tr("這台電腦上沒有 %s，可以選：%s") % (pid, listed(ids)))
        if ids[pid]["login"] is False:
            raise Fail(tr("%s 還沒有登入，請使用者先登入。") % ids[pid]["label"])
    try:
        t = hub.call("POST", "/api/teams", {"code": a.code if a.code != "-" else link.encode_invite(d["name"], d["addrs"], d["fingerprint"], d["secret"], d["who"]), "name": a.name or d["who"]}, 90)
    except Fail:
        if d["name"] not in [t["team"] for t in hub.boot()["teams"] if not t["out"]]:
            raise
        t = hub.team(d["name"])           # 已經在這個團隊裡：只更新要提供的 agent
    for pid, _, model in want:
        share(hub, t, pid, cap, model, a.permission)
    hub.call("POST", "/api/settings", {"welcomed": True})
    for _ in range(40):
        t = hub.team(t["id"])
        if t["online"]:
            break
        time.sleep(0.25)
    print(tr("已加入「%s」的團隊，你的名字是「%s」。\n") % (t["team"], t["me"]))
    show(hub, t)
    print(tr("\n用瀏覽器看團隊的任務、進度和用量：\n  ") + web_link(hub, t))
    print(tr("\nAgentHub 在背景執行，關掉這個終端機也會繼續。") + ("" if autostart.enabled() else tr("電腦重新開機後，用 up 再啟動它；使用者想要自動啟動的話，用 autostart on。")))


def share(hub, t, pid, cap, model="", permission=None):
    """提供一個 agent。沒有這家的 agent 就建立一個；已經有的沿用，只改有指定的部分。"""
    b = hub.boot()
    mine = [x for x in b["agents"] if not x.get("owner") and not x["archived"]]
    x = next((x for x in mine if x["name"].lower() == pid.lower()), None) or next((x for x in mine if x["provider"] == pid), None)
    kw = {k: v for k, v in (("model", model), ("permission", permission)) if v}
    if x and permission and LEVELS.index(x["permission"]) >= LEVELS.index(permission):
        kw.pop("permission")        # 他自己的權限已經夠，只要限制團隊；不夠時才一起放寬
    if x is None:
        p = next((p for p in b["providers"] if p["id"] == pid and p["installed"]), None)
        if not p:
            raise Fail(tr("找不到「%s」。") % pid)
        first = ((p.get("models") or [{}])[0]).get("id", "")
        x = hub.call("POST", "/api/agents", dict({"name": {"claude": "Claude", "codex": "Codex"}.get(pid, p["label"]), "provider": pid, "model": MODEL.get(pid) or first}, **kw))
    elif kw:
        hub.call("PATCH", "/api/agents/" + x["id"], kw)
    return hub.call("PATCH", "/api/teams/" + t["id"], {"share": dict({"agent": x["id"], "on": True, "cap": cap}, **({"allow": permission} if permission else {}))})


def show(hub, t):
    b = hub.boot()
    names = {x["id"]: x for x in b["agents"]}
    print(tr("「%s」的團隊：%s，你是「%s」") % (t["team"], tr("已連線") if t["online"] else tr("連線中斷，正在重試") + (tr("（%s）") % t["error"] if t["error"] else ""), t["me"]))
    if not t["shares"]:
        print(tr("  沒有提供 agent。"))
    for i, s in t["shares"].items():
        x = names.get(i)
        if x:
            print(tr("  提供 %s（%s）：%s，%s，今天用了 $%.2f") % (x["name"], x["model"] or x["provider"], can_text(s["permission"]), cap_text(s["cap"]), s["used"]))
    try:
        there = hub.call("GET", "/t/%s/api/bootstrap" % t["id"], timeout=20)
    except Fail:
        there = {}
    if there.get("me", {}).get("readonly"):
        print(tr("  你目前是唯讀：看得到進度，不能下指令。需要的話，請「%s」幫你打開。") % t["team"])
    try:
        ms = hub.call("GET", "/t/%s/api/missions" % t["id"], timeout=20)
    except Fail:
        return
    print(tr("  團隊的任務：") + ("" if ms else tr("還沒有")))
    for m in ms[:10]:
        print(tr("    %s（%s）") % (m["title"], doing(m)))


def doing(m):
    """任務現在的樣子，說法和網頁的任務列表一樣。"""
    if m.get("asks"):
        return tr("%d 件事等人決定") % m["asks"]
    if m.get("running"):
        return tr("%d 個 agent 工作中") % m["running"]
    if m.get("errors"):
        return tr("有 agent 停下來了")
    return tr("已暫停") if m["status"] == "paused" else tr("這一輪做完了")


def main(argv):
    ap = argparse.ArgumentParser(prog="agenthub", description=tr("不用瀏覽器的指令"))
    sub = ap.add_subparsers(dest="cmd", required=True, metavar=tr("指令"))
    p = sub.add_parser("join", help=tr("加入別人的團隊；少了要問使用者的事，會先列出來"))
    p.add_argument("code", help=tr("邀請碼（AH- 開頭）；填 - 就從標準輸入讀"))
    p.add_argument("--browser", action="store_true", help=tr("在這台電腦的瀏覽器打開填好邀請的頁面，由使用者自己選"))
    p.add_argument("--name", help=tr("團隊裡看到的名字"))
    p.add_argument("--agents", help=tr("要提供的 agent，例如 claude,codex；不提供填 none"))
    p.add_argument("--cap", help=tr("每個 agent 每天最多給團隊用多少美元；不限填 none"))
    p.add_argument("--permission", choices=list(PERMISSION), help=tr("團隊最多能請他們做到哪裡：read 看檔案、edit 改檔案、auto 執行指令"))
    p = sub.add_parser("share", help=tr("開始或停止提供 agent，或改允許範圍、每天上限、模型"))
    p.add_argument("agent", help=tr("claude、codex，或 agent 的名字"))
    p.add_argument("--cap", help=tr("每天最多幾美元；不限填 none"))
    p.add_argument("--model")
    p.add_argument("--permission", choices=list(PERMISSION))
    p.add_argument("--off", action="store_true", help=tr("不再提供"))
    p.add_argument("--team")
    for n, text in (("status", tr("看團隊、提供了誰、今天用多少")), ("login-link", tr("產生在瀏覽器打開團隊的連結")), ("leave", tr("退出團隊"))):
        sub.add_parser(n, help=text).add_argument("--team")
    sub.add_parser("up", help=tr("在背景啟動"))
    sub.add_parser("stop", help=tr("停止背景的 AgentHub"))
    sub.add_parser("autostart", help=tr("登入電腦（Linux 是開機）後要不要自動啟動")).add_argument("switch", nargs="?", choices=["on", "off"], help=tr("不填就只看現在的設定"))
    a = ap.parse_args(argv)
    try:
        return run(a) or 0
    except (Fail, link.LinkError) as e:
        print(tr("沒有完成：%s") % e, file=sys.stderr)
        return 1


def run(a):
    if a.cmd == "autostart":
        try:
            on = autostart.turn(a.switch == "on") if a.switch else autostart.enabled()
        except (OSError, subprocess.SubprocessError) as e:
            raise Fail(str(e))
        print(tr("%s%s自動啟動 AgentHub。") % (autostart.WHEN, tr("會") if on else tr("不會")))
        return
    hub = Hub()
    if a.cmd == "join":
        return join(hub, a)
    if a.cmd == "up":
        print(tr("已在背景啟動。") if hub.up() else tr("AgentHub 已經在執行。"))
        return
    if not hub.url:
        print(tr("這台電腦上的 AgentHub 沒有在執行。用 up 啟動。"))
        return 0 if a.cmd in ("status", "stop") else 1
    if a.cmd == "stop":
        hub.call("POST", "/api/shutdown", {})
        for _ in range(60):
            if not hub.find():
                break
            time.sleep(0.25)
        print(tr("已停止。你提供的 agent 會離線，用 up 就能恢復。"))
    elif a.cmd == "status":
        ts = [t for t in hub.boot()["teams"] if (not a.team or a.team in (t["team"], t["id"]))]
        print(tr("AgentHub 正在背景執行。") + ("" if ts else tr("還沒有加入團隊。")))
        for t in ts:
            if t["out"]:
                print(tr("「%s」的團隊：你已經不在裡面了。") % t["team"])
            else:
                show(hub, t)
    elif a.cmd == "login-link":
        print(web_link(hub, hub.team(a.team or "")))
    elif a.cmd == "leave":
        t = hub.team(a.team or "")
        hub.call("DELETE", "/api/teams/" + t["id"])
        print(tr("已退出「%s」的團隊。自己電腦上的檔案都還在。") % t["team"])
    elif a.cmd == "share":
        t = hub.team(a.team or "")
        mine = {x["id"]: x for x in hub.boot()["agents"]}
        on = next((i for i in t["shares"] if i in mine and a.agent.lower() in (mine[i]["name"].lower(), mine[i]["provider"])), None)
        if a.off:
            if not on:
                raise Fail(tr("本來就沒有提供「%s」。") % a.agent)
            hub.call("PATCH", "/api/teams/" + t["id"], {"share": {"agent": on, "on": False}})
        elif a.cap is None and not on:
            raise Fail(tr("請先問使用者每天最多給團隊用多少、允許做到哪裡，再加上 --cap（不限填 none）和 --permission（read、edit 或 auto）。"))
        elif not on and not a.permission:
            raise Fail(tr("請先問使用者允許他做到哪裡，再加上 --permission：") + tr("；").join("%s %s" % x for x in PERMISSION.items()))
        else:
            share(hub, t, mine[on]["name"] if on else a.agent, money(a.cap) if a.cap is not None else t["shares"][on]["cap"], a.model or "", a.permission)
        show(hub, hub.team(t["id"]))
