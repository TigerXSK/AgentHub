"""檔案傳遞：每次傳送都存一份副本，記下大小、SHA-256 與版本，再放進收件人的收件匣。"""
import errno
import hashlib
import json
import os
import re
import shutil
from pathlib import Path

from .db import now
from .paths import safe_filename
from .i18n import tr

MAX_BYTES = 500 * 1024 * 1024
# 看起來像憑證的檔案一律不讓 agent 傳（使用者自己上傳不受限）
_SECRET = re.compile(r"(?i)^(\.env(\..*)?|.*\.(pem|pfx|p12|key|ppk|kdbx)|id_(rsa|dsa|ecdsa|ed25519).*|"
                     r"\.?credentials(\.json)?|auth\.json|\.netrc|\.npmrc|\.pypirc|\.git-credentials)$")
_SECRET_DIRS = {".ssh", ".gnupg", ".aws", ".codex", ".claude", ".agenthub"}


class FileError(Exception):
    pass


def trouble(e):
    """檔案或資料夾出了什麼問題，寫成看得懂的一句話。和檔案無關的錯誤回傳空字串。"""
    if e.errno in (errno.ENOSPC, getattr(errno, "EDQUOT", -1)):
        return tr("磁碟滿了，請清出空間再試。")
    if not e.filename:
        return ""
    if isinstance(e, PermissionError):
        return tr("沒有權限寫入「%s」。可能是資料夾設成唯讀，或檔案正被別的程式開著。") % e.filename
    if isinstance(e, (FileNotFoundError, NotADirectoryError)):
        return tr("找不到「%s」。可能被移走、刪掉，或磁碟沒有接上。") % e.filename
    return tr("「%s」不能使用：%s") % (e.filename, e.strerror or e)


def is_secret(name):
    return bool(_SECRET.match(os.path.basename(name.replace("\\", "/"))))


# 不給別人看的資料夾：登入資料、版本紀錄，以及會改變工具行為的設定
_PRIVATE = _SECRET_DIRS | {".git", ".vscode", ".husky", ".idea", ".gemini", ".cursor"}
_NOISE = {".git", "__pycache__", "node_modules", ".DS_Store"}


def within(root, rel, shared=False):
    """root 底下的路徑；跑到外面，或看起來是金鑰的檔案，都當作找不到。shared：看的人不是這台電腦的主人，再擋掉更多。"""
    root = Path(root).resolve()
    p = (root / str(rel or "").lstrip("/\\")).resolve()
    parts = p.relative_to(root).parts if p == root or root in p.parents else None
    if parts is None or any(is_secret(x) for x in parts) or shared and (_PRIVATE & {x.lower() for x in parts} or parts and parts[-1].lower() == ".mcp.json"):
        raise LookupError
    return p


def listing(root, rel, shared=False):
    """資料夾裡有什麼，給畫面上的資料夾樹。"""
    p, out, more = within(root, rel, shared), [], False
    if not p.is_dir():
        raise FileError(tr("找不到資料夾"))
    with os.scandir(p) as it:
        for e in it:
            if e.name in _NOISE or is_secret(e.name) or shared and e.name.lower() in _PRIVATE:
                continue
            if len(out) >= 2000:
                more = True
                break
            try:
                st = e.stat()
                out.append({"name": e.name, "dir": e.is_dir(), "size": st.st_size, "ts": st.st_mtime})
            except OSError:
                continue
    return {"path": p.relative_to(Path(root).resolve()).as_posix().strip("."), "entries": sorted(out, key=lambda x: (not x["dir"], x["name"].lower())), "more": more}


GIVE_FILES, GIVE_BYTES = 20, 50 * 1024 * 1024


def handover(root, touched, sent=()):
    """做好但還沒交出去的檔案。回傳 (可以附上的, 太大或太多而只列名稱的)；sent 是已經交過的 [名稱, sha256, 大小]。"""
    root, have, big = Path(root).resolve(), {x[1] for x in sent}, {(x[0], x[2]) for x in sent}
    give, left, total = [], [], 0
    for rel in dict.fromkeys(str(x) for x in touched):
        p = (root / rel).resolve()
        if root not in p.parents or not p.is_file():
            continue
        parts = p.relative_to(root).parts
        if is_secret(p.name) or _PRIVATE & {x.lower() for x in parts[:-1]}:
            continue
        size = p.stat().st_size
        if size > GIVE_BYTES:
            left += [] if (safe_filename(p.name), size) in big else [rel]
        elif sha256(p) in have:
            continue
        elif len(give) >= GIVE_FILES or total + size > GIVE_BYTES:
            left.append(rel)
        else:
            give.append(p)
            total += size
    return give, left


class Files:
    def __init__(self, db):
        self.db = db

    def resolve(self, path, roots):
        """把 agent 給的路徑解析成實際檔案；只允許在他的工作範圍內。"""
        p = Path(os.path.expanduser(path))
        cands = [p] if p.is_absolute() else [Path(r) / p for r in roots]
        roots = [Path(r).resolve() for r in roots]
        for c in cands:
            real = c.resolve()
            if not real.is_file():
                continue
            root = next((r for r in roots if r == real or r in real.parents), None)
            if root is None:
                raise FileError(tr("只能傳送自己工作資料夾裡的檔案：%s") % path)
            if _SECRET.match(real.name) or _SECRET_DIRS & {x.lower() for x in real.relative_to(root).parts[:-1]}:
                raise FileError(tr("「%s」看起來是金鑰或登入檔，已擋下。真的需要時請使用者自己上傳。") % real.name)
            return real
        raise FileError(tr("找不到檔案：%s") % path)

    def add(self, mission, src, sender, recipients, note="", name=None):
        """recipients 是 agent 資料（含 dir，或直接指定 inbox）的列表。回傳檔案紀錄，deliveries 為各人收到的路徑。"""
        src = Path(src)
        size = src.stat().st_size
        if size > MAX_BYTES:
            raise FileError(tr("檔案超過 500 MB：%s") % src.name)
        name = safe_filename(name or src.name)
        sha = sha256(src)
        same = self.db.one("SELECT * FROM files WHERE mission_id=? AND name=? AND sha256=? ORDER BY id DESC",
                           mission["id"], name, sha)
        if same:
            version, store = same["version"], same["store"]
        else:
            version = (self.db.val("SELECT max(version) FROM files WHERE mission_id=? AND name=?",
                                   mission["id"], name) or 0) + 1
            store = str(Path(mission["dir"]) / ".files" / sha[:16] / name)
        if not os.path.isfile(store):            # 第一次傳，或任務資料夾被刪過
            Path(store).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, store)
        fid = self.db.insert("files", mission_id=mission["id"], name=name, version=version, size=size, sha256=sha,
                             sender=sender, recipients=json.dumps([m["agent_id"] for m in recipients]), note=note,
                             store=store, ts=now())
        paths = {m["agent_id"]: str(self._deliver(store, m, name, version, sha)) for m in recipients}
        return dict(self.db.one("SELECT * FROM files WHERE id=?", fid), deliveries=paths)

    def _deliver(self, store, member, name, version, sha):
        inbox = Path(member.get("inbox") or Path(member["dir"]) / "inbox")
        inbox.mkdir(parents=True, exist_ok=True)
        dest = inbox / name
        if dest.exists() and sha256(dest) != sha:
            # 不覆蓋收件人手上的舊版，新版另取名字
            stem, ext = os.path.splitext(name)
            dest = inbox / ("%s.v%d%s" % (stem, version, ext))
        if not dest.exists():
            shutil.copyfile(store, dest)
        return dest


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def human_size(n):
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return ("%d %s" if unit == "B" else "%.1f %s") % (n, unit)
        n /= 1024


_SKIP = {".git", "node_modules", "__pycache__", ".files", ".venv", "venv", "inbox"}


def snapshot(root, limit=6000):
    """工作資料夾的檔案清單，用來找出一回合改了哪些檔案；太大就放棄。"""
    out = {}
    for base, dirs, names in os.walk(root):
        dirs[:] = [d for d in dirs if d not in _SKIP and not d.startswith(".")]
        for n in names:
            if n.startswith("."):
                continue
            p = os.path.join(base, n)
            try:
                st = os.stat(p)
            except OSError:
                continue
            out[os.path.relpath(p, root)] = (st.st_mtime_ns, st.st_size)
            if len(out) > limit:
                return None
    return out


def changed(before, after):
    if before is None or after is None:
        return []
    return sorted(k for k, v in after.items() if before.get(k) != v)[:50]
