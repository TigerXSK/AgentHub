"""同一個 git 專案裡，每個 agent 各用自己的分支：改同一個檔案也不會互相覆蓋，成果由使用者決定要不要合併回專案。

每個 agent 的資料夾是專案的 git worktree，放在任務資料夾裡；分支留在專案裡。
commit 一律由 AgentHub 做：agent 多半在沙箱裡，寫不進專案的 .git。
"""
import os
import re
import shutil
import subprocess
import threading
from pathlib import Path

from .files import is_secret
from .i18n import tr
from .paths import WINDOWS, slug

_locks, _guard = {}, threading.Lock()
_real = {}          # agent 的資料夾 -> 專案裡真正的 git 資料。agent 能改自己資料夾裡的 .git 檔，所以不看那個檔案
MARK = re.compile(rb"^(<{7} |>{7} )", re.M)


class BranchError(ValueError):
    pass


class Conflict(BranchError):
    def __init__(self, files):
        super().__init__(", ".join(files))
        self.files = files


def lock(project):
    """同一個專案一次只做一件會改動 git 的事。"""
    with _guard:
        return _locks.setdefault(os.path.normcase(str(project)), threading.RLock())


def top_of(d):
    return git(d, "rev-parse", "--show-toplevel")


def git(cwd, *args, fail=True, raw=False, quiet=False):
    """quiet：背景自己做的，需要登入時直接失敗，不跳出視窗問人。"""
    if not shutil.which("git"):
        raise BranchError(tr("這台電腦沒有安裝 git"))
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0", LC_ALL="C")
    if quiet:
        env.update(GCM_INTERACTIVE="never", GIT_ASKPASS="", SSH_ASKPASS_REQUIRE="never")
    for k in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR"):
        env.pop(k, None)
    at = Path(cwd)
    mine = next((p for p in (at, *at.parents) if str(p) in _real), None)
    if mine:
        env.update(GIT_DIR=_real[str(mine)], GIT_WORK_TREE=str(mine))
    try:
        r = subprocess.run(["git", "-c", "core.longpaths=true", "-c", "core.quotepath=false", "-c", "core.fsmonitor=false", *args], cwd=str(cwd), env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                           stderr=subprocess.PIPE, timeout=180, creationflags=0x08000000 if WINDOWS else 0)
    except subprocess.TimeoutExpired:
        raise BranchError(tr("git 太久沒有回應"))
    if r.returncode and fail:
        why = (r.stderr or r.stdout).decode("utf-8", "replace").strip().splitlines()
        raise BranchError("git: " + (why[-1] if why else "exit %d" % r.returncode)[:300])
    return r if raw else r.stdout.decode("utf-8", "replace").strip()


def info(project):
    """這個資料夾能不能用分支：不能的話 why 會說原因。"""
    out = {"git": False, "branch": "", "dirty": 0, "why": ""}
    try:
        r = git(project, "rev-parse", "--show-toplevel", fail=False, raw=True)
        if r.returncode:
            out["why"] = tr("這個資料夾不是 git 專案")
        elif git(project, "rev-parse", "--verify", "-q", "HEAD", fail=False, raw=True).returncode:
            out["why"] = tr("這個 git 專案還沒有任何 commit")
        else:
            out.update(git=True, branch=git(project, "rev-parse", "--abbrev-ref", "HEAD"), dirty=len(git(project, "status", "--porcelain").splitlines()))
    except BranchError as e:
        out["why"] = str(e)
    return out


def base(project):
    i = info(project)
    if not i["git"]:
        raise BranchError(i["why"])
    return git(project, "rev-parse", "HEAD")


def _who(cwd):
    """用使用者自己的 git 名字；沒設定過的才用 AgentHub。"""
    return [] if git(cwd, "config", "user.email", fail=False) else ["-c", "user.name=AgentHub", "-c", "user.email=agenthub@localhost"]


def ensure(m, member, name):
    """這個 agent 的資料夾；第一次用時才建立。回傳 (資料夾, 分支)。m 是任務，base 是任務開始時專案的版本。"""
    top = Path(top_of(m["project_dir"]))
    d = Path(member["dir"]).resolve() / top.name
    branch = member["branch"] or "agenthub/%s-%s" % (m["id"][:4], slug(name))
    with lock(str(top)):
        if not (d / ".git").exists():
            if d.exists() and any(d.iterdir()):
                raise BranchError(tr("資料夾「%s」裡有別的東西，不能拿來放分支") % d)
            git(top, "worktree", "prune")
            old = not git(top, "rev-parse", "--verify", "-q", "refs/heads/" + branch, fail=False, raw=True).returncode
            if old and not member["branch"]:            # 剛好有同名的分支：不能動別人的
                branch += "-" + member["agent_id"][:4]
                old = False
            git(top, "worktree", "add", *([str(d), branch] if old else ["-b", branch, str(d), m["base"]]))
        _real[str(d)] = _admin(top, d)
    work = d / Path(m["project_dir"]).resolve().relative_to(top.resolve())
    work.mkdir(parents=True, exist_ok=True)              # 選的是還沒 commit 過的子資料夾
    return work, branch


def _admin(top, d):
    """專案的 .git 裡，屬於這個 worktree 的那一份。"""
    common = Path(top, git(top, "rev-parse", "--git-common-dir")).resolve()
    for x in (common / "worktrees").glob("*/gitdir"):
        if Path(x.read_text(encoding="utf-8").strip()).resolve() == d / ".git":
            return str(x.parent)
    raise BranchError(tr("找不到這個分支的 git 資料：%s") % d)


def merging(d):
    return git(d, "rev-parse", "-q", "--verify", "MERGE_HEAD", fail=False, raw=True).returncode == 0


def unsolved(d):
    """還留著衝突記號的檔案。"""
    top, out = Path(top_of(d)), []
    for f in git(d, "diff", "--name-only", "--diff-filter=U").splitlines():
        p = top / f
        if p.is_file() and MARK.search(p.read_bytes()):
            out.append(f)
    return out


def save(d, message):
    """把改好的都 commit 起來。沒有東西可存回傳 False；衝突還沒解完就丟出 Conflict，什麼都不存。"""
    top = top_of(d)
    with lock(top):
        left = unsolved(d)
        if left:
            raise Conflict(left)
        git(top, "add", "-A")
        for f in git(top, "diff", "--cached", "--name-only", "--diff-filter=A").splitlines():
            if is_secret(f):                   # 看起來是金鑰的新檔案，不放進紀錄
                git(top, "rm", "--cached", "-q", "--", ":(top,literal)" + f)
        if not merging(d) and not git(top, "diff", "--cached", "--quiet", "--ignore-submodules=dirty", fail=False, raw=True).returncode:
            return False
        git(top, *_who(d), "-c", "commit.gpgsign=false", "commit", "-q", "--no-verify", "-m", message[:200] or "AgentHub")
        return True


def merge(d, ref, message):
    """把 ref 合併到 d 目前的分支。回傳有沒有新東西；有衝突就停在原地，讓 agent 去解。"""
    if merging(d):
        raise BranchError(tr("上一次合併的衝突還沒解完，先處理好再合併下一個"))
    if not int(git(d, "rev-list", "--count", "HEAD.." + ref)):
        return False
    r = git(d, *_who(d), "-c", "commit.gpgsign=false", "merge", "--no-ff", "-m", message, ref, fail=False, raw=True)
    if r.returncode:
        files = git(d, "diff", "--name-only", "--diff-filter=U").splitlines()
        if files:
            raise Conflict(files)
        raise BranchError("git: " + ((r.stderr or r.stdout).decode("utf-8", "replace").strip().splitlines() or ["?"])[0][:300])
    return True


def land(project, branch, message):
    """把分支合併回使用者的專案。專案有沒存的修改就不做；有衝突就整個取消，專案維持原樣。"""
    with lock(top_of(project)):
        if git(project, "symbolic-ref", "-q", "HEAD", fail=False, raw=True).returncode:
            raise BranchError(tr("專案目前不在任何分支上，請先切換到要合併進去的分支"))
        if git(project, "status", "--porcelain", "--untracked-files=no"):
            raise BranchError(tr("專案裡有還沒 commit 的修改。先 commit 或收起來，再合併。"))
        try:
            return merge(project, branch, message)
        except Conflict as e:
            git(project, "merge", "--abort")
            raise Conflict(e.files)


def status(project, start, branch):
    """分支從開始到現在改了什麼，以及是不是已經在專案裡了。"""
    if git(project, "rev-parse", "--verify", "-q", "refs/heads/" + branch, fail=False, raw=True).returncode:
        return {"commits": 0, "files": [], "merged": False, "gone": True}
    rows = []
    for x in git(project, "diff", "--numstat", "-M", "%s...%s" % (start, branch)).splitlines():
        a, b, f = x.split("\t", 2)
        rows.append({"path": f, "add": int(a) if a.isdigit() else None, "del": int(b) if b.isdigit() else None})
    n = int(git(project, "rev-list", "--count", "--no-merges", "%s..%s" % (start, branch)))
    return {"commits": n, "files": rows[:500], "more": len(rows) > 500, "gone": False,
            "merged": bool(n) and not git(project, "merge-base", "--is-ancestor", branch, "HEAD", fail=False, raw=True).returncode}


def patch(project, start, branch, path=""):
    """修改內容，太長就截斷。"""
    out = git(project, "diff", "-M", "%s...%s" % (start, branch), *(["--", ":(top,literal)" + path] if path else []))
    return {"text": out[:200_000], "more": len(out) > 200_000}


def forget(project, branches):
    """任務永久刪除後：收掉 git 裡的紀錄；已經合併的分支一起刪，還沒合併的留著。回傳留下的分支。"""
    left = []
    try:
        with lock(top_of(project)):
            git(project, "worktree", "prune")
            for b in branches:
                if not git(project, "merge-base", "--is-ancestor", b, "HEAD", fail=False, raw=True).returncode:
                    git(project, "branch", "-D", b, fail=False)
                elif not git(project, "rev-parse", "--verify", "-q", "refs/heads/" + b, fail=False, raw=True).returncode:
                    left.append(b)
    except (BranchError, OSError):
        pass
    return left
