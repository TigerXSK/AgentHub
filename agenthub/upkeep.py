"""更新和移除 AgentHub 自己。每天向 GitHub 問一次有沒有新版（設定頁可以關），要更新一定是使用者按的。"""
import io
import logging
import os
import re
import shutil
import tarfile
import tempfile
import threading
import time
import urllib.request
from pathlib import Path, PurePosixPath

from . import REPO, __version__, autostart, branches, shortcut
from .db import DB
from .i18n import tr
from .link import web_context
from .paths import data_dir, default_workspace

ROOT = Path(__file__).resolve().parent.parent
SLUG = REPO.split("github.com/")[-1]
VERSION = re.compile(r'__version__ = "([\d.]+)"')
DAY, HOUR = 86400, 3600
_one = threading.RLock()        # 自動問和使用者按的不要同時動到程式資料夾裡的 git


class UpdateError(ValueError):
    pass


def _get(url):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "AgentHub"}), timeout=60, context=web_context()) as r:
            return r.read(50_000_000)
    except OSError as e:
        raise UpdateError(tr("連不上 GitHub：%s") % e)


def _num(v):
    return [int(x) for x in v.split(".")]


def _git(*args, **k):
    try:
        return branches.git(ROOT, *args, **k)
    except branches.BranchError as e:
        raise UpdateError(str(e))


def check(quiet=False):
    """有沒有新版。new：有；why：有但不能自動更新的原因；log：更新了什麼。quiet：背景自己問的，不能跳出登入視窗。"""
    with _one:
        return _check(quiet)


def _check(quiet):
    out = {"now": __version__, "latest": __version__, "new": False, "why": "", "log": [], "folder": str(ROOT)}
    if (ROOT / ".git").exists():
        if branches.git(ROOT, "rev-parse", "@{u}", fail=False, raw=True).returncode:
            return dict(out, why=tr("這份程式沒有連到 GitHub，請自己更新：%s") % ROOT)
        _git("fetch", "--quiet", quiet=quiet)
        behind = int(_git("rev-list", "--count", "HEAD..@{u}"))
        m = VERSION.search(_git("show", "@{u}:agenthub/__init__.py"))
        out.update(new=behind > 0, latest=m.group(1) if m and behind else __version__, log=_git("log", "--no-merges", "-n", "12", "--format=%s", "HEAD..@{u}").splitlines())
        if behind and int(_git("rev-list", "--count", "@{u}..HEAD")):
            out["why"] = tr("這份程式有自己的修改，和 GitHub 上的分岔了，請自己合併：%s") % ROOT
        elif behind and _git("status", "--porcelain", "--untracked-files=no"):
            out["why"] = tr("程式資料夾裡有還沒存的修改，先處理好再更新：%s") % ROOT
        return out
    m = VERSION.search(_get("https://raw.githubusercontent.com/%s/main/agenthub/__init__.py" % SLUG).decode("utf-8", "replace"))
    if not m:
        raise UpdateError(tr("看不懂 GitHub 上的版本"))
    out.update(latest=m.group(1), new=_num(m.group(1)) > _num(__version__))
    if "plugins" in ROOT.parts:
        out["why"] = tr("這份是外掛程式，請在 Claude Code 裡用 /plugin 更新")
    return out


def apply():
    """換成新版的檔案。執行中的 AgentHub 要重新啟動才會用新版。"""
    with _one:
        c = _check(False)
        if not c["new"]:
            return c
        if c["why"]:
            raise UpdateError(c["why"])
        if (ROOT / ".git").exists():
            _git("merge", "--ff-only", "--quiet", "@{u}")
        else:
            _replace(_get("https://codeload.github.com/%s/tar.gz/refs/heads/main" % SLUG), ROOT)
        return c


class News:
    """每次啟動、使用者打開畫面時（最多一分鐘一次）和之後每天，問一次有沒有新版，有的話畫面上會提示。
    只問，不更新；問不到就一小時後再問，不打擾人。"""

    def __init__(self, db, on, tell, look=lambda: check(quiet=True)):
        self.db, self.on, self.tell, self.look = db, on, tell, look
        self.next, self.busy = time.time() + 20, False          # 剛啟動先忙別的
        self.asked = 0

    def _seen(self):
        return self.db.get_setting("update_seen") or {}

    def get(self):
        """要提示的版本；沒有新版、使用者關掉提醒、或說過這一版先不要，就是空的。"""
        x = self._seen()
        v = x.get("latest", "")
        return v if v and self.on() and x.get("hidden") != v and _num(v) > _num(__version__) else ""

    def saw(self, c):
        old = self.get()
        self.db.set_setting("update_seen", dict(self._seen(), at=time.time(), latest=c["latest"]))
        if self.get() != old:
            self.tell()

    def hide(self, version):
        self.db.set_setting("update_seen", dict(self._seen(), hidden=str(version)[:20]))
        self.tell()

    def opened(self):
        """使用者打開或重新整理了畫面：他可能就是想看有沒有新版，不用等到明天。"""
        t = time.time()
        if self.next - t > 20 and not 0 <= t - self.asked < 60:
            self.next = t

    def tick(self):
        """每秒叫一次。到了該問的時候才會真的去問，而且在另一條執行緒。"""
        t = time.time()
        if self.busy or 0 < self.next - t <= DAY or not self.on():
            return
        self.busy, self.asked = True, t
        threading.Thread(target=self._ask, daemon=True).start()

    def _ask(self):
        try:
            self.saw(self.look())
            self.next = time.time() + DAY
        except Exception as e:           # 沒有網路、GitHub 沒回應……都不是使用者要處理的事
            logging.getLogger("agenthub").info("update check: %s", e)
            self.next = time.time() + HOUR
        finally:
            self.busy = False


def _replace(raw, root):
    """沒有 git 時：先整包解開、確認完整，再一項一項換過去；中途失敗就換回來。"""
    tmp = Path(tempfile.mkdtemp(prefix=".agenthub-update-", dir=str(root.parent)))
    done = []
    try:
        new, old = tmp / "new", tmp / "old"
        new.mkdir()
        old.mkdir()
        with tarfile.open(fileobj=io.BytesIO(raw), mode="r:gz") as t:
            for x in t:
                rel = PurePosixPath(*PurePosixPath(x.name).parts[1:])
                if not x.isfile() or ".." in rel.parts or rel.is_absolute():
                    continue
                p = new / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_bytes(t.extractfile(x).read())
                if x.mode & 0o100:
                    p.chmod(0o755)
        if not (new / "agenthub" / "__main__.py").is_file():
            raise UpdateError(tr("下載的檔案不完整，沒有更新"))
        for p in new.iterdir():
            at = root / p.name
            if at.exists():
                shutil.move(str(at), str(old / p.name))
            done.append(p.name)
            shutil.move(str(p), str(at))
    except (OSError, tarfile.TarError) as e:
        for n in done:
            if (tmp / "old" / n).exists():
                if (root / n).exists():
                    shutil.move(str(root / n), str(tmp / (n + ".half")))
                shutil.move(str(tmp / "old" / n), str(root / n))
        raise UpdateError(tr("沒有更新成功，已經換回原來的版本：%s") % e)
    finally:
        shutil.rmtree(str(tmp), ignore_errors=True)


def plan(data):
    """移除時會做什麼。app：程式資料夾由 AgentHub 裝的才會刪；kept：會留下的。"""
    home = data_dir()
    app = ROOT if ROOT in [(x / "app").resolve() for x in (home, Path.home() / ".agenthub")] else None
    work = default_workspace()
    if (home / "agenthub.db").exists():
        db = DB(home / "agenthub.db")
        work = Path(db.get_setting("workspace") or work).expanduser()
        db.close()
    near = lambda p: p.resolve() == work.resolve() or p.resolve() in work.resolve().parents            # noqa: E731  任務資料夾一定留著
    gone = [p for p in home.iterdir() if p.resolve() != ROOT and not near(p)] if data else []
    return {"app": app, "root": ROOT, "data": home, "gone": gone, "auto": autostart.enabled(), "icon": shortcut.on(), "work": work if work.is_dir() else None}


def remove(p):
    """照 plan 的內容做。回傳刪不掉的東西。"""
    from .hub import _rmtree
    if p["auto"]:
        autostart.turn(False)
    if p["icon"]:
        shortcut.turn(False)
    os.chdir(str(Path.home()))
    left = p["gone"] + (list(p["app"].iterdir()) if p["app"] else [])
    for i in range(40):                  # 剛停下來的 AgentHub 還會用幾秒鐘
        for x in left:
            if x.is_dir() and not x.is_symlink():
                _rmtree(x)
            else:
                try:
                    x.unlink()
                except OSError:
                    pass
        left = [x for x in left if os.path.lexists(str(x))]
        if not left:
            break
        time.sleep(0.25)
    for d in (p["app"], p["data"]):
        try:
            if d and not left:
                d.rmdir()            # 空的才刪得掉
        except OSError:              # Windows 上 start.bat 還開著程式資料夾；它結束前會自己刪
            pass
    return left
