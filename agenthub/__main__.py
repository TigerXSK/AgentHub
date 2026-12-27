"""啟動方式：
python -m agenthub          在背景啟動並打開瀏覽器；已經在執行就只打開瀏覽器
python -m agenthub serve    在這個視窗裡執行，按 Ctrl+C 結束
python -m agenthub usage    只印出用量
"""
import argparse
import json
import logging
import logging.handlers
import os
import secrets
import signal
import socket
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

if sys.version_info < (3, 8):
    sys.exit("AgentHub needs Python 3.8 or later; this is %s. 需要 Python 3.8 以上。" % sys.version.split()[0])

from .accounts import homes
from .db import DB
from .hub import Hub
from .paths import data_dir, only_one, write_private
from .server import App, Events, instance_id, serve
from .usage import SOURCE_NAMES, Usage
from . import i18n, shortcut
from .i18n import listed, tr


def load_key(data):
    p = data / "access.key"
    try:
        k = p.read_text(encoding="ascii").strip()
        if len(k) >= 32:
            return k
    except OSError:
        pass
    k = secrets.token_urlsafe(32)
    try:
        fd = os.open(str(p), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:         # 同時打開好幾次：用先寫好的那一把
        for _ in range(20):
            time.sleep(0.1)
            try:
                old = p.read_text(encoding="ascii").strip()
            except (OSError, ValueError):
                old = ""
            if len(old) >= 32:
                return old
        write_private(p, k)         # 檔案壞了，換一把
        return k
    with os.fdopen(fd, "w", encoding="ascii") as f:
        f.write(k)
    return k


def running_url(data, key):
    """已經有一個在執行時，回傳它的網址。"""
    try:
        info = json.loads((data / "instance.json").read_text(encoding="utf-8"))
        with urllib.request.urlopen(info["url"] + "/api/ping", timeout=2) as r:
            if json.load(r).get("id") == instance_id(key):
                return info["url"]
    except (OSError, ValueError, KeyError):
        pass
    return ""


def background(db, usage, hub, events, news):
    """定時掃描用量、看有沒有新版。"""
    last_remote = 0
    while not hub.closing:
        try:
            usage.scan_local()
            usage.read_inbox()
            if time.time() - last_remote > hub.setting("remote_minutes") * 60:
                last_remote = time.time()
                for h in db.get_setting("hosts", []):
                    usage.scan_remote(h)
        except Exception:
            logging.getLogger("agenthub").exception("scan")
        for _ in range(int(max(10, hub.setting("scan_seconds")))):
            if hub.closing:
                return
            due = hub.quota_due() if events.clients or hub.busy() else []
            if due:
                threading.Thread(target=hub.read_quota, kwargs={"keys": due}, daemon=True).start()
            news.tick()
            time.sleep(1)


def print_usage(days):
    data = data_dir()
    db = DB(data / "agenthub.db")
    u = Usage(db)
    u.homes = lambda: homes(db, data)
    u.scan_local()
    r = u.report(days)

    def n(x):
        x = x or 0
        return "%.1fM" % (x / 1e6) if x >= 1e6 else "%.1fK" % (x / 1e3) if x >= 1e3 else str(x)
    print(tr("範圍：%s") % (tr("全部") if not days else tr("今天") if days == 1 else tr("最近 %d 天") % days))
    print("%-24s %8s %9s %9s %9s %10s" % ("agent / model", "calls", "input", "cached", "output", "USD"))
    for title, rows in (("source", r["sources"]), ("model", r["models"])):
        for x in rows:
            name = SOURCE_NAMES.get(x["id"], x["id"]) if title == "source" else "  " + x["id"]
            print("%-24s %8d %9s %9s %9s %10.2f" % (name[:24], x["calls"], n(x["inp"] + x["cw"]), n(x["cr"]), n(x["out"]), x["cost"]))
    names = {a["id"]: a["name"] for a in db.get_setting("accounts", [])}
    for x in r["limits"]:
        if not x["expired"]:
            who = SOURCE_NAMES.get(x["source"], x["source"]) + ("・" + names.get(x["account"], tr("已移除的帳號")) if x["account"] else "")
            print(tr("訂閱額度 %s（%s 分鐘視窗）：已用 %.0f%%") % (who, x["win"], x["used"]))


def show_link(link, no_browser):
    print(tr("\n  請用瀏覽器開啟：%s\n") % link)
    if os.environ.get("SSH_CONNECTION"):
        print(tr("  你是用 SSH 連進來的。請在自己的電腦另開終端機執行：\n    ssh -N -L {0}:127.0.0.1:{0} {1}\n  再開啟上面的連結。\n").format(
            link.split("/#")[0].rsplit(":", 1)[1], socket.gethostname()))
    elif not no_browser:
        webbrowser.open(link)


def main():
    for s in (sys.stdout, sys.stderr):
        if s and hasattr(s, "reconfigure"):
            s.reconfigure(encoding="utf-8", errors="replace")
    from . import cli
    i18n.from_file(data_dir() / "agenthub.db")
    if sys.argv[1:2] and sys.argv[1] in cli.COMMANDS:
        sys.exit(cli.main(sys.argv[1:]))
    ap = argparse.ArgumentParser(prog="agenthub", description=tr("多 AI agent 指揮台"), epilog=tr("不用瀏覽器的指令：%s。後面加 -h 看用法。") % listed(cli.COMMANDS))
    ap.add_argument("command", nargs="?", choices=["open", "serve", "usage"], default="open", help=tr("open 在背景執行（預設），serve 在這個視窗執行，usage 印出用量"))
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--no-browser", action="store_true", help=tr("不要自動開啟瀏覽器"))
    ap.add_argument("--days", type=int, default=7, help=tr("usage 的天數，0 為全部"))
    a = ap.parse_args()
    if a.command == "usage":
        return print_usage(a.days)

    data = data_dir()
    key = load_key(data)
    url = running_url(data, key)
    if a.command == "open":
        hub = cli.Hub()
        if not url:
            print(tr("\n  正在啟動 AgentHub…"), flush=True)
        try:
            hub.up(a.port)
        except cli.Fail as e:
            sys.exit("\n  %s\n" % e)
        print((tr("\n  AgentHub 已經在背景執行。") if url else tr("\n  AgentHub 開始在背景執行。")) + tr("這個視窗可以關掉，要停止請在網頁左下角的選單按「關閉 AgentHub」。"))
        return show_link(hub.url + "/#key=" + key, a.no_browser)
    if url:
        print(tr("AgentHub 已經在執行。"))
        return show_link(url + "/#key=" + key, a.no_browser)
    lock, end = only_one(data / "running.lock"), time.time() + 20
    while not lock and time.time() < end:            # 連點好幾下，或重新啟動時舊的還沒完全結束：等它，不要再開一個
        time.sleep(0.25)
        url = running_url(data, key)
        if url:
            print(tr("AgentHub 已經在執行。"))
            return show_link(url + "/#key=" + key, a.no_browser)
        lock = only_one(data / "running.lock")
    if not lock:
        sys.exit(tr("另一個 AgentHub 還開著，但是沒有回應。請重新開機，再打開一次。"))
    h = logging.handlers.RotatingFileHandler(str(data / "agenthub.log"), maxBytes=2_000_000, backupCount=2, encoding="utf-8")
    logging.basicConfig(level=logging.INFO, handlers=[h], format="%(asctime)s %(levelname)s %(message)s")

    db = DB(data / "agenthub.db")
    events = Events()
    usage = Usage(db, events.publish)
    hub = Hub(db, usage, data, events.publish)
    app = App(db, hub, usage, events, key, data)
    httpd = serve(app, a.port)
    hub.base_url = "http://127.0.0.1:%d" % httpd.server_port
    write_private(data / "instance.json", json.dumps({"url": hub.base_url, "pid": os.getpid()}))
    stop, again = threading.Event(), []
    app.on_shutdown = stop.set
    app.on_restart = lambda: (again.append(1), stop.set())
    for sig in ("SIGINT", "SIGTERM", "SIGBREAK", "SIGHUP"):
        if hasattr(signal, sig):
            signal.signal(getattr(signal, sig), lambda *_: stop.set())
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    threading.Thread(target=shortcut.refresh, daemon=True).start()
    hub.start()
    hub.people.start()
    hub.teams.start()
    threading.Thread(target=lambda: (hub.detect(), hub.read_models(), hub.read_quota()), daemon=True).start()
    threading.Thread(target=background, args=(db, usage, hub, app.events, app.news), daemon=True).start()

    link = hub.base_url + "/#key=" + key
    print(tr("\n  AgentHub 指揮台已啟動"))
    show_link(link, a.no_browser)
    print(tr("  要結束時按 Ctrl+C，或直接關閉這個視窗。"), flush=True)
    while not stop.wait(1):
        pass
    print(tr("  正在停止…"), flush=True)
    app.pages.cancel()
    hub.close()
    httpd.shutdown()
    httpd.server_close()
    (data / "instance.json").unlink()
    if again:
        hub.people.closed(5)         # 埠都放掉了，新的才接得上
        lock.close()
        cli.launch(data, httpd.server_port)


if __name__ == "__main__":
    main()
