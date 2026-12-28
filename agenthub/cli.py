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

from . import autostart, link, quota, shortcut, upkeep
from .paths import WINDOWS, data_dir, desktop
from .i18n import every, later, listed, tr

ASK = 2         # 結束代碼：還需要使用者回答
COMMANDS = ("join", "status", "share", "talks", "login-link", "leave", "up", "stop", "autostart", "icon", "update", "uninstall", "here", "wait", "answer", "ask", "agents")
MODEL = {"claude": "claude-opus-5-6"}
PERMISSION = {"read": later("只能看檔案"), "edit": later("可以改這個任務的檔案"), "auto": later("還可以執行程式（等於看得到這台電腦上的檔案，只給信任的人）")}
LEVELS = list(PERMISSION) + ["full"]
TALKS = {"read": later("只能看檔案"), "edit": later("可以改檔案"), "auto": later("還可以執行程式")}


def can_text(level):
    """給人看的一句話。full 只會出現在舊設定裡。"""
    return {"edit": tr("可以改這個任務的檔案"), "auto": tr("可以改檔案，也能執行程式"), "full": tr("完全放行")}.get(level, tr("只能看檔案"))


class Fail(Exception):
    pass


def launch(data, port=0):
    """在背景啟動：沒有視窗，關掉終端機、瀏覽器或 agent 的對話都會繼續執行。"""
    env = {k: v for k, v in os.environ.items() if not k.startswith("CODEX_SANDBOX") and k != "SSH_CONNECTION"}
    if not desktop():
        env["AGENTHUB_NO_DESKTOP"] = "1"         # 從 SSH 啟動的：看不到桌面，不要在那裡跳出視窗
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


def limit(text):
    """「80%」是訂閱額度用到 80% 就停，「5」是每天 5 美元，「3000000t」是每天 300 萬個 token。"""
    text = str(text).strip().lower()
    if text in ("none", "no", *every("不限")):
        return {"cap": None, "tokens": None, "lines": {}}
    try:
        v = float(text.strip("$%t"))
        if text.endswith("%") and 1 <= v <= 100:
            return {"cap": None, "tokens": None, "lines": {"*": v}}
        if text.endswith("t") and 0 <= v < 1e13:
            return {"cap": None, "tokens": v}
        if text[-1:].isdigit() and 0 <= v < 1e6:
            return {"cap": v, "tokens": None}
    except ValueError:
        pass
    raise Fail(tr("上限請填訂閱額度的百分比，例如 80%；用 API 金鑰的填每天幾美元，例如 5；不設上限填 none"))


def cap_text(s):
    lines, out = s.get("lines") or {}, []
    if s.get("by") == "percent" and lines:
        v = set(lines.values())
        out.append(tr("訂閱額度用到 %g%% 就停") % v.pop() if len(v) == 1 else tr("%s 就停") % listed("%s %g%%" % (tr("其他") if k == "*" else quota.win_name(k), n) for k, n in lines.items()))
    if s.get("cap") is not None:
        out.append(tr("每天最多 $%g") % s["cap"])
    if s.get("tokens") is not None:
        out.append(tr("每天最多 %s 個 token") % format(int(s["tokens"]), ","))
    return listed(out) if out else tr("沒有設上限")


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
    if a.mine:
        return my_computer(hub, a, d)
    found = hub.found()
    if not found:
        raise Fail(tr("這台電腦上找不到 Claude Code 或 Codex。請先安裝並登入，再執行一次。"))
    todo = [x for x, miss in ((tr("名字"), not (a.name or d["who"])), (tr("要提供哪些 agent"), a.agents is None),
                           (tr("允許他們做到哪裡"), a.permission is None and (a.agents or "").lower() != "none"), (tr("額度用到多少就先不幫別人做事"), a.cap is None and (a.agents or "").lower() != "none")) if miss]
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
        print(tr("\n別人請他們做事時，可以在這台電腦上做到哪裡（請使用者自己選；團隊的每個人都看得到這個設定，只有他能改）："))
        for k, text in PERMISSION.items():
            print("  %-5s %s" % (k, text))
        print(tr("\n上限：訂閱制填百分比，例如 80% 是任何一個訂閱額度用到 80% 就先不幫別人做事，留給他自己用；用 API 金鑰的填每天幾美元，例如 5。\n以上隨時可以改，也可以退出團隊。\n\n問好之後執行（agent 用逗號分開，不提供就填 none；可以指定模型，例如 claude=claude-sonnet-5-6）："))
        print(tr("  join <邀請碼>%s --agents %s --permission edit --cap 80%%") % ("" if d["who"] else tr(" --name 名字"), ",".join(p["id"] for p in found)))
        return ASK
    cap, want = limit(a.cap or "none"), [] if a.agents.lower() == "none" else [x.strip().partition("=") for x in a.agents.split(",") if x.strip()]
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
        if t["online"] or t.get("waiting"):
            break
        time.sleep(0.25)
    if t.get("waiting"):
        print(tr("已經向「%s」申請加入，名字是「%s」。對方同意後會自動連上，不用再執行一次。\n") % (t["team"], t["me"]))
    else:
        print(tr("已加入「%s」的團隊，你的名字是「%s」。\n") % (t["team"], t["me"]))
    show(hub, t)
    print(tr("\n用瀏覽器看團隊的任務、進度和用量：\n  ") + web_link(hub, t))
    print(tr("\nAgentHub 在背景執行，關掉這個終端機也會繼續。") + ("" if autostart.enabled() else tr("電腦重新開機後，用 up 再啟動它；使用者想要自動啟動的話，用 autostart on。")))


def my_computer(hub, a, d):
    """使用者自己的另一台電腦：加入，再讓那邊叫這裡的 agent 和對話。"""
    if a.permission is None:
        print(ask_talks(d["name"]))
        return ASK
    try:
        t = hub.call("POST", "/api/teams", {"code": link.encode_invite(d["name"], d["addrs"], d["fingerprint"], d["secret"], d["who"]), "name": a.name or d["who"]}, 90)
    except Fail:
        if d["name"] not in [t["team"] for t in hub.boot()["teams"] if not t["out"]]:
            raise
        t = hub.team(d["name"])
    hub.call("POST", "/api/settings", {"welcomed": True})
    for _ in range(60):
        t = hub.team(t["id"])
        if t["online"] and t.get("own") or t.get("waiting"):
            break
        time.sleep(0.25)
    if t.get("waiting"):
        print(tr("已經向「%s」申請加入，名字是「%s」。到那台電腦的「組員」頁按同意，再回來執行：talks on --permission %s") % (t["team"], t["me"], a.permission))
        return
    if t.get("own"):
        t = hub.call("PATCH", "/api/teams/" + t["id"], {"talks": a.permission})
    show(hub, t)


def ask_talks(team):
    return tr("先問使用者兩件事，他同意了才執行，並加上 --permission（%s）：\n1. 要讓「%s」的電腦叫這裡的 agent 和對話嗎？那邊會看得到這台電腦所有的 agent，和所有對話的標題。\n2. 從那邊叫的時候，最多做到哪裡？") % (listed("%s %s" % x for x in TALKS.items()), team)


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
    return hub.call("PATCH", "/api/teams/" + t["id"], {"share": dict(cap, agent=x["id"], on=True, **({"allow": permission} if permission else {}))})


def talks_text(t):
    """這台電腦上的 agent 和對話，使用者能不能從他另一台電腦叫。"""
    if t.get("talks"):
        return tr("「%s」的電腦可以叫這裡的 agent 和對話來工作，最多做到：%s。") % (t["team"], TALKS[t["talks"]])
    return tr("「%s」的電腦不能叫這裡的 agent 和對話。") % t["team"] + ("" if t.get("own") else tr("要先到那邊的「組員」頁，把這台電腦排到使用者的名下。"))


def show(hub, t):
    b = hub.boot()
    names = {x["id"]: x for x in b["agents"]}
    print(tr("「%s」的團隊：%s，你是「%s」") % (t["team"], tr("已連線") if t["online"] else tr("等對方同意") if t.get("waiting") else tr("連線中斷，正在重試") + (tr("（%s）") % t["error"] if t["error"] and not t.get("waiting") else ""), t["me"]))
    if t.get("own"):
        print("  " + talks_text(t) + ("" if t["talks"] else tr("使用者想從那邊叫的話，執行 talks on。")))
    if not t["shares"]:
        print(tr("  沒有提供 agent。"))
    for i, s in t["shares"].items():
        x = names.get(i)
        if x:
            print(tr("  提供 %s（%s）：%s，%s，今天用了 $%.2f") % (x["name"], x["model"] or x["provider"], can_text(s["permission"]), cap_text(s), s["used"]))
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
    p.add_argument("--mine", action="store_true", help=tr("這是使用者自己的另一台電腦：讓他從那邊叫這裡的 agent 和對話"))
    p.add_argument("--browser", action="store_true", help=tr("在這台電腦的瀏覽器打開填好邀請的頁面，由使用者自己選"))
    p.add_argument("--name", help=tr("團隊裡看到的名字"))
    p.add_argument("--agents", help=tr("要提供的 agent，例如 claude,codex；不提供填 none"))
    p.add_argument("--cap", help=tr("用到多少就先不幫別人做事：訂閱額度的百分比，例如 80%%；或每天幾美元，例如 5；不限填 none"))
    p.add_argument("--permission", choices=list(PERMISSION), help=tr("別人請他們做事時最多做到哪裡：read 只能看檔案、edit 可以改任務的檔案、auto 還可以執行程式"))
    p = sub.add_parser("share", help=tr("開始或停止提供 agent，或改做到哪裡、用到多少就停、模型"))
    p.add_argument("agent", help=tr("claude、codex，或 agent 的名字"))
    p.add_argument("--cap", help=tr("用到多少就停：80%% 或每天幾美元；不限填 none"))
    p.add_argument("--model")
    p.add_argument("--permission", choices=list(PERMISSION))
    p.add_argument("--off", action="store_true", help=tr("不再提供"))
    p.add_argument("--team")
    p = sub.add_parser("talks", help=tr("使用者自己的另一台電腦，能不能叫這台電腦上的對話來工作"))
    p.add_argument("switch", nargs="?", choices=["on", "off"], help=tr("不填就只看現在的設定"))
    p.add_argument("--permission", choices=list(TALKS), help=tr("從那邊叫的時候，最多做到哪裡"))
    p.add_argument("--team")
    for n, text in (("status", tr("看團隊、提供了誰、今天用多少")), ("login-link", tr("產生在瀏覽器打開團隊的連結")), ("leave", tr("退出團隊"))):
        sub.add_parser(n, help=text).add_argument("--team")
    sub.add_parser("up", help=tr("在背景啟動"))
    sub.add_parser("stop", help=tr("停止背景的 AgentHub"))
    sub.add_parser("autostart", help=tr("登入電腦（Linux 是開機）後要不要自動啟動")).add_argument("switch", nargs="?", choices=["on", "off"], help=tr("不填就只看現在的設定"))
    sub.add_parser("icon", help=tr("在%s放一個 AgentHub 圖示") % shortcut.WHERE).add_argument("switch", nargs="?", choices=["on", "off"], help=tr("不填就只看現在的設定"))
    sub.add_parser("update", help=tr("更新到最新版")).add_argument("--check", action="store_true", help=tr("只看有沒有新版，不更新"))
    p = sub.add_parser("uninstall", help=tr("移除 AgentHub；先列出會刪什麼，加上 --yes 才會做"))
    p.add_argument("--data", action="store_true", help=tr("連設定、對話和用量紀錄也刪掉"))
    p.add_argument("--yes", action="store_true", help=tr("使用者已經同意"))
    for n, text in (("here", tr("把你自己開的對話加入 AgentHub")), ("wait", tr("自己開的對話：等一件工作")), ("answer", tr("自己開的對話：交回做完的工作")), ("ask", tr("自己開的對話：請其他 agent 幫忙"))):
        p = sub.add_parser(n, help=text)
        p.add_argument("--name", required=n != "here", help=tr("這個對話的名字"))
        if n == "wait":
            p.add_argument("--minutes", type=float, default=480, help=tr("最多等幾分鐘"))
        if n == "ask":
            p.add_argument("--to", required=True, help=tr("要問的 agent"))
        if n in ("answer", "ask"):
            p.add_argument("--file", help=tr("內容放在檔案裡（UTF-8）"))
            p.add_argument("text", nargs="*", help=tr("內容；填 - 就從標準輸入讀"))
    sub.add_parser("agents", help=tr("列出你的 agent"))
    a = ap.parse_args(argv)
    try:
        return run(a) or 0
    except (Fail, link.LinkError, upkeep.UpdateError) as e:
        print(tr("沒有完成：%s") % e, file=sys.stderr)
        return 1


def came_from():
    """使用者或 agent 下指令時所在的資料夾；start.bat 和 start.sh 會先換到程式的資料夾。"""
    return Path(os.environ.get("AGENTHUB_FROM") or os.getcwd())


def me():
    """用來呼叫 AgentHub 的那段指令。"""
    return '& "%s"' % (upkeep.ROOT / "start.bat") if WINDOWS else 'sh "%s"' % (upkeep.ROOT / "start.sh")


def live_text(cmd=""):
    """cmd：對話在另一台電腦上時，那台用來呼叫 AgentHub 的指令。"""
    return tr("請把這個對話加入我的 AgentHub，讓它能和我其他的 agent 一起工作。執行下面的指令，再照它印出來的說明做：\n%s here") % (cmd or me())


def sid():
    """現在是在哪一段對話裡執行的。"""
    return os.environ.get("CLAUDE_CODE_SESSION_ID" if os.environ.get("CLAUDECODE") else "CODEX_THREAD_ID", "")


def live(hub, a):
    """使用者自己開的對話用的指令。"""
    if a.cmd == "here":
        name = a.name or came_from().name or "agent"
        kind = "claude" if os.environ.get("CLAUDECODE") else "codex" if any(k.startswith("CODEX_") for k in os.environ) else ""
        x = hub.call("POST", "/api/live/here", {"name": name, "folder": str(came_from()), "kind": kind, "sid": sid()})
        print(tr("""這個對話已經加入 AgentHub，名字是「{0}」。使用者和其他 agent 可以在 AgentHub 裡找你做事。名字用的是使用者看到的對話標題，只有他能改；不要自己換名字或換一個名字重新加入。

等工作（一有工作就會印出來並結束）：
  {1} wait --name "{0}"
- 你能在背景執行指令、而且指令結束時會收到通知（例如 Claude Code）：在背景執行它，然後結束這一回合，照常和使用者對話。
- 不能的話（例如 Codex）：在前景執行，時間上限設長一點；沒有工作就再執行一次。
- 上面是 PowerShell 的寫法；在 Git Bash 裡，去掉最前面的 &。

做完一件工作後交回，再開始等下一件：
  {1} answer --name "{0}" --file 回答.md

想請其他 agent 幫忙：先看有誰，再問。回答會從 wait 送來：
  {1} agents
  {1} ask --name "{0}" --to 名字 "問題"

工作來自使用者在這台電腦上的 AgentHub，訊息會寫是誰說的。照你和使用者原本的約定做事；超出約定、或有風險的，先問使用者。""").format(x["name"], me()))
        return 0
    if a.cmd == "agents":
        for x in hub.boot()["agents"]:
            if not x["archived"] and not x["owner"]:
                print("- " + "  ".join(v for v in (x["name"], x["model"], x["role"][:80], x.get("away")) if v))
        return 0
    if a.cmd == "ask":
        r = hub.call("POST", "/api/live/ask", {"name": a.name, "to": a.to, "text": words(a), "sid": sid()})
        print(tr("已經問了，在任務「%s」裡。執行 wait 等回答。") % r["title"] + (tr("\n他現在不能開工：%s") % r["away"] if r["away"] else ""))
        return 0
    if a.cmd == "answer":
        hub.call("POST", "/api/live/answer", {"name": a.name, "text": words(a), "sid": sid()})
        print(tr("已交回。接著執行 wait 等下一件。"))
        return 0
    end, lost = time.time() + a.minutes * 60, None
    while True:
        try:
            r = hub.call("POST", "/api/live/wait", {"name": a.name, "sid": sid(), "seconds": max(1, min(25, end - time.time()))})
            lost = None
        except Fail:
            hub.url, r = hub.find(), {}
            lost = lost or time.time()
            if hub.url and time.time() - lost < 1 or time.time() - lost > 120:       # 重新啟動要一下子；找不到這個名字之類的就直接說
                raise
            time.sleep(2)
            hub.url = hub.find() or hub.url
        if r.get("text"):
            print(r["text"] + tr("\n---\n做完後交回，再等下一件：\n  {1} answer --name \"{0}\" --file 回答.md\n  {1} wait --name \"{0}\"").format(a.name, me()))
            return 0
        if time.time() >= end:
            print(tr("目前沒有工作。還要繼續的話，再執行一次 wait。"))
            return 0


def words(a):
    if a.file:
        try:
            return (came_from() / a.file).read_text(encoding="utf-8-sig")
        except (OSError, ValueError) as e:
            raise Fail(tr("讀不到檔案：%s") % e)
    return " ".join(a.text) if a.text != ["-"] else sys.stdin.read()


def stop(hub):
    hub.call("POST", "/api/shutdown", {})
    for _ in range(60):
        if not hub.find():
            return
        time.sleep(0.25)
    raise Fail(tr("AgentHub 沒有停下來，請過一會再試"))


def update(hub, only_look):
    c = upkeep.check() if only_look else upkeep.apply()
    if not c["new"]:
        print(tr("已經是最新版（%s）。") % c["now"])
        return
    print((tr("有新版：%s → %s") if only_look else tr("已更新：%s → %s")) % (c["now"], c["latest"]))
    for x in c["log"]:
        print("  - " + x)
    if only_look:
        print(c["why"] or tr("要更新的話，執行 update。"))
    elif hub.url and any(m.get("running") for m in hub.boot()["missions"]):
        print(tr("有 agent 正在工作，所以還沒有重新啟動。等他們做完，執行 stop 再執行 up，就會用新版。"))
    elif hub.url:
        old = hub.call("POST", "/api/restart", {})
        for _ in range(120):
            time.sleep(0.25)
            hub.url = hub.find()
            if hub.url and hub.call("GET", "/api/ping").get("run") != old["run"]:
                print(tr("已重新啟動，正在用新版。"))
                return
        raise Fail(tr("新版的檔案換好了，但是沒有重新啟動成功。請執行 stop 再執行 up。"))


def uninstall(hub, a):
    p = upkeep.plan(a.data)
    todo = [tr("停止 AgentHub，你提供的 agent 會離線")] if hub.url else []
    todo += [tr("取消自動啟動")] if p["auto"] else []
    todo += [tr("拿掉%s的圖示") % shortcut.WHERE] if p["icon"] else []
    todo += [tr("刪除程式：%s") % p["app"]] if p["app"] else []
    todo += [tr("刪除設定、對話、用量紀錄和其他帳號的登入：%s（無法復原）") % p["data"]] if p["gone"] else []
    keep = [] if p["app"] else [tr("程式資料夾，請自己刪：%s") % p["root"]]
    keep += [] if a.data else [tr("設定、對話和用量紀錄：%s（要一起刪就加上 --data）") % p["data"]]
    keep += [tr("任務資料夾和裡面的檔案：%s") % p["work"]] if p["work"] else []
    print("\n".join([tr("會做的事：")] + ["  - " + x for x in todo or [tr("沒有")]] + [tr("會留下的：")] + ["  - " + x for x in keep or [tr("沒有")]]))
    if not a.yes:
        print(tr("\n還沒有動任何東西。使用者同意後，再加上 --yes 執行一次。"))
        return ASK
    if hub.url:
        stop(hub)
    good, bad = str(tr("\n已移除。")), str(tr("\n這些刪不掉，請自己刪：\n  "))          # 先準備好：等一下連翻譯檔都沒有了
    left = upkeep.remove(p)
    print(bad + "\n  ".join(map(str, left)) if left else good)


def run(a):
    if a.cmd == "autostart":
        try:
            on = autostart.turn(a.switch == "on") if a.switch else autostart.enabled()
        except (OSError, subprocess.SubprocessError) as e:
            raise Fail(str(e))
        print(tr("%s%s自動啟動 AgentHub。") % (autostart.WHEN, tr("會") if on else tr("不會")))
        return
    if a.cmd == "icon":
        try:
            on = shortcut.turn(a.switch == "on") if a.switch else shortcut.on()
        except OSError as e:
            raise Fail(tr("放不了圖示：%s") % e)
        print((tr("%s有 AgentHub 的圖示。") if on else tr("%s沒有 AgentHub 的圖示。")) % shortcut.WHERE)
        return
    hub = Hub()
    if a.cmd == "join":
        return join(hub, a)
    if a.cmd == "update":
        return update(hub, a.check)
    if a.cmd == "uninstall":
        return uninstall(hub, a)
    if a.cmd in ("here", "wait", "answer", "ask", "agents"):
        hub.up()
        return live(hub, a)
    if a.cmd == "up":
        print(tr("已在背景啟動。") if hub.up() else tr("AgentHub 已經在執行。"))
        return
    if not hub.url:
        print(tr("這台電腦上的 AgentHub 沒有在執行。用 up 啟動。"))
        return 0 if a.cmd in ("status", "stop") else 1
    if a.cmd == "stop":
        stop(hub)
        print(tr("已停止。你提供的 agent 會離線，用 up 就能恢復。"))
    elif a.cmd == "status":
        b = hub.boot()
        ts = [t for t in b["teams"] if (not a.team or a.team in (t["team"], t["id"]))]
        print(tr("AgentHub 正在背景執行。") + ("" if ts else tr("還沒有加入團隊。")))
        for t in ts:
            if t["out"]:
                print((tr("「%s」沒有同意你加入。") if t.get("waiting") else tr("「%s」的團隊：你已經不在裡面了。")) % t["team"])
            else:
                show(hub, t)
        if b.get("update"):
            print(tr("有新版 %s。要更新的話，執行 update。") % b["update"])
    elif a.cmd == "login-link":
        print(web_link(hub, hub.team(a.team or "")))
    elif a.cmd == "leave":
        t = hub.team(a.team or "")
        hub.call("DELETE", "/api/teams/" + t["id"])
        print(tr("已退出「%s」的團隊。自己電腦上的檔案都還在。") % t["team"])
    elif a.cmd == "talks":
        t = hub.team(a.team or "")
        if a.switch == "on" and not a.permission:
            raise Fail(ask_talks(t["team"]))
        if a.switch:
            t = hub.call("PATCH", "/api/teams/" + t["id"], {"talks": a.permission if a.switch == "on" else ""})
        print(talks_text(t))
    elif a.cmd == "share":
        t = hub.team(a.team or "")
        mine = {x["id"]: x for x in hub.boot()["agents"]}
        on = next((i for i in t["shares"] if i in mine and a.agent.lower() in (mine[i]["name"].lower(), mine[i]["provider"])), None)
        if a.off:
            if not on:
                raise Fail(tr("本來就沒有提供「%s」。") % a.agent)
            hub.call("PATCH", "/api/teams/" + t["id"], {"share": {"agent": on, "on": False}})
        elif a.cap is None and not on:
            raise Fail(tr("請先問使用者額度用到多少就停、允許做到哪裡，再加上 --cap（例如 80%；不限填 none）和 --permission（read、edit 或 auto）。"))
        elif not on and not a.permission:
            raise Fail(tr("請先問使用者允許他做到哪裡，再加上 --permission：") + tr("；").join("%s %s" % x for x in PERMISSION.items()))
        else:
            share(hub, t, mine[on]["name"] if on else a.agent, limit(a.cap) if a.cap is not None else {}, a.model or "", a.permission)
        show(hub, hub.team(t["id"]))
