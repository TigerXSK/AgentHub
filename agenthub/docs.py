"""很多人同時編輯同一個檔案。

每次修改寫成一串動作：正整數＝跳過幾個字，負整數＝刪掉幾個字，文字＝插入。兩個人同時改時，後到的那一份先換算成
「對方已經改過」之後的位置再套用，所以誰的字都不會不見（operational transformation）。位置用瀏覽器的算法（UTF-16）。

檔案放在哪台電腦，就由那台電腦讀寫。agent 或別的程式在編輯途中改了檔案，會當成另一個人的修改合併進來。
"""
import base64
import difflib
import hashlib
import logging
import os
import secrets
import threading
import time
import traceback
from pathlib import Path

from . import files as filelib
from .i18n import tr

log = logging.getLogger("agenthub")
MOST = 1_000_000            # 能編輯的檔案大小（位元組）
KEEP = 4000                 # 記得最近幾次修改；落後更多的人直接拿全文
QUIET, LONGEST = 0.6, 3.0   # 停手多久就存檔；一直打字時最久多久存一次
GONE = 40                   # 秒：多久沒消息就當作離開了
DISK = ""                   # 不是人改的（agent 或其他程式）


class DocError(RuntimeError):
    pass


# ---- 修改的運算 ----
def units(s):
    """換成 UTF-16 的一格一字，和瀏覽器的位置一致。"""
    if s.isascii() or all(ord(c) < 0x10000 for c in s):
        return s
    b = s.encode("utf-16-le", "surrogatepass")
    return "".join(chr(b[i] | b[i + 1] << 8) for i in range(0, len(b), 2))


def plain(s):
    """units 的反向。"""
    return s.encode("utf-16-le", "surrogatepass").decode("utf-16-le", "replace")


def tidy(op):
    out = []
    for x in op:
        if not x:
            continue
        if out and isinstance(x, str) and isinstance(out[-1], str):
            out[-1] += x
        elif out and not isinstance(x, str) and not isinstance(out[-1], str) and (x > 0) == (out[-1] > 0):
            out[-1] += x
        elif isinstance(x, str) and out and not isinstance(out[-1], str) and out[-1] < 0:      # 固定先插入再刪除，結果才會一致
            if len(out) > 1 and isinstance(out[-2], str):
                out[-2] += x
            else:
                out.insert(-1, x)
        else:
            out.append(x)
    return out


def check(op, n):
    """外面送來的修改：格式要對，長度要剛好等於全文。"""
    if not isinstance(op, list) or len(op) > 20000 or any(isinstance(x, bool) or not isinstance(x, (int, str)) for x in op):
        raise DocError(tr("修改的內容不正確"))
    if sum(abs(x) for x in op if not isinstance(x, str)) != n:
        raise DocError(tr("修改的內容不正確"))
    return tidy([units(x) if isinstance(x, str) else x for x in op])


def apply(text, op):
    out, i = [], 0
    for x in op:
        if isinstance(x, str):
            out.append(x)
        elif x > 0:
            out.append(text[i:i + x])
            i += x
        else:
            i -= x
    return "".join(out)


def transform(a, b):
    """a、b 是對同一份內容的兩個修改。回傳 (a', b')：先 b 再 a' 等於先 a 再 b'。同一個位置都插入時，a 的在前面。"""
    a, b, ra, rb = list(a)[::-1], list(b)[::-1], [], []
    while a or b:
        if a and isinstance(a[-1], str):
            s = a.pop()
            ra.append(s)
            rb.append(len(s))
            continue
        if b and isinstance(b[-1], str):
            s = b.pop()
            ra.append(len(s))
            rb.append(s)
            continue
        x, y = a.pop(), b.pop()
        n = min(abs(x), abs(y))
        if abs(x) > n:
            a.append(x - n if x > 0 else x + n)
        if abs(y) > n:
            b.append(y - n if y > 0 else y + n)
        if x > 0 and y > 0:
            ra.append(n)
            rb.append(n)
        elif x < 0 < y:
            ra.append(-n)
        elif y < 0 < x:
            rb.append(-n)
    return tidy(ra), tidy(rb)


def move(at, op):
    """某個位置在修改之後變成哪裡。"""
    i = j = 0
    for x in op:
        if i > at:
            break
        if isinstance(x, str):
            j += len(x)
        elif x > 0:
            if at < i + x:
                return j + at - i
            i, j = i + x, j + x
        else:
            if at < i - x:
                return j
            i -= x
    return j


def diff(old, new):
    """把 old 改成 new 的修改。以行為單位比對，兩邊改不同行時才能合併得乾淨。"""
    a, n = 0, min(len(old), len(new))
    while a < n and old[a] == new[a]:
        a += 1
    z = 0
    while z < n - a and old[-1 - z] == new[-1 - z]:
        z += 1
    if "\n" in old[a:len(old) - z] + new[a:len(new) - z]:         # 改了好幾行：從行首比到行尾
        a, end = old.rfind("\n", 0, a) + 1, old.find("\n", max(0, len(old) - z - 1))
        z = 0 if end < 0 else min(z, len(old) - end - 1)
    x, y, op = old[a:len(old) - z], new[a:len(new) - z], [a]
    lx, ly = x.splitlines(True), y.splitlines(True)
    if x and y and 1 < len(lx) < 3000 and len(ly) < 3000:
        for tag, i, j, k, m in difflib.SequenceMatcher(None, lx, ly, False).get_opcodes():
            was = sum(map(len, lx[i:j]))
            op += [was] if tag == "equal" else ["".join(ly[k:m]), -was]
    else:
        op += [y, -len(x)]
    return tidy(op + [z])


# ---- 檔案 ----
def read_text(raw):
    """(文字, 換行, 有沒有 BOM)。存回去時不能一字不差的就不給改，免得弄壞。"""
    if len(raw) > MOST:
        raise DocError(tr("檔案超過 1 MB，請用自己的編輯器改。"))
    bom = raw.startswith(b"\xef\xbb\xbf")
    try:
        text = raw.decode("utf-8-sig")
    except ValueError:
        raise DocError(tr("這不是 UTF-8 文字檔，不能在這裡改。"))
    eol = "\r\n" if "\r\n" in text else "\n"
    text = text.replace("\r\n", "\n")
    if "\r" in text or "\0" in text or write_text(text, eol, bom) != raw:
        raise DocError(tr("這個檔案的換行方式不一致，為了不弄壞它，不能在這裡改。"))
    return text, eol, bom


def write_text(text, eol, bom):
    return (b"\xef\xbb\xbf" if bom else b"") + text.replace("\n", eol).encode("utf-8", "replace")


def sig(raw):
    return hashlib.sha256(raw).hexdigest()


_disk = threading.Lock()


def disk_read(p, same=""):
    """讀這台電腦上的檔案；內容和 same 一樣時只說一樣。"""
    if p.stat().st_size > MOST:
        raise DocError(tr("檔案超過 1 MB，請用自己的編輯器改。"))
    with _disk:
        raw = p.read_bytes()
    s = sig(raw)
    return {"sig": s} if s == same else {"sig": s, "raw": base64.b64encode(raw).decode()}


def disk_write(p, raw, was):
    """檔案還是 was 那一版才寫；已經被別的程式改過就回傳現在的內容。"""
    with _disk:
        now = p.read_bytes()
        if sig(now) != was:
            return {"sig": sig(now), "raw": base64.b64encode(now).decode()}
        with open(str(p), "r+b") as f:          # 直接改寫原檔，權限和連結都不變
            f.write(raw)
            f.truncate()
        return {"sig": sig(raw)}


# ---- 一份正在編輯的檔案 ----
class Doc:
    def __init__(self, mid, who, path, store, every):
        self.id, self.mission, self.who, self.path, self.store, self.every = secrets.token_hex(8), mid, who, path, store, every
        self.lock = threading.RLock()
        d = store({"do": "read"})
        self.sig, raw = d["sig"], base64.b64decode(d["raw"])
        text, self.eol, self.bom = read_text(raw)
        self.text = self.saved = units(text)
        self.log, self.base = [], 0              # base：log 第一筆是第幾版
        self.people, self.wrote = {}, set()      # 正在看的人；改過的人
        self.dirty = self.since = 0.0
        self.looked, self.error = time.time(), ""

    @property
    def rev(self):
        return self.base + len(self.log)

    def _push(self, op, by):
        self.text = apply(self.text, op)
        self.log.append((by, op))
        for p in self.people.values():
            p["at"] = [move(v, op) for v in p["at"]]
        if len(self.log) > KEEP * 1.25:
            cut = len(self.log) - KEEP
            self.log, self.base = self.log[cut:], self.base + cut

    def _here(self, c, name, at=None, rev=None):
        p = self.people.setdefault(c, {"name": name, "at": [0, 0], "n": 0, "seq": 0, "ack": None})
        p["seen"] = time.time()
        if at is not None:
            at = [max(0, int(v)) for v in list(at)[:2]]
            for _, op in self.log[max(0, rev - self.base):]:
                at = [move(v, op) for v in at]
            at = [min(v, len(self.text)) for v in at]
            p["n"] += at != p["at"]              # 游標移動過幾次
            p["at"] = at
        return p

    def since_rev(self, c, name, rev):
        """第 rev 版之後的修改，和大家現在的位置。"""
        with self.lock:
            self._here(c, name)
            out = {"rev": self.rev, "saved": not self.dirty, "error": self.error,
                   "people": [{"c": k, "name": p["name"], "at": p["at"], "n": p["n"]} for k, p in self.people.items() if k != c and time.time() - p["seen"] < GONE]}
            if not self.base <= rev <= self.rev:
                return dict(out, text=self.text)
            return dict(out, ops=[op for _, op in self.log[rev - self.base:]])

    def edit(self, c, name, d):
        """一個人送來的修改。seq：他的第幾次修改；斷線重送同一次時不會套用兩遍。"""
        with self.lock:
            rev, seq = int(d["rev"]), int(d.get("seq") or 0)
            if not self.base <= rev <= self.rev:
                raise DocError(tr("離線太久，請重新打開這個檔案。"))
            p = self._here(c, name)
            if d.get("op") is not None:
                if p["ack"] and p["seq"] == seq:
                    return dict(p["ack"], ops=[o for _, o in self.log[rev - self.base:p["ack"]["rev"] - 1 - self.base]])
                n = len(self.text)
                for _, o in self.log[rev - self.base:]:
                    n -= sum(len(x) if isinstance(x, str) else min(0, x) for x in o)
                op, before = check(d["op"], n), [o for _, o in self.log[rev - self.base:]]
                at = [max(0, int(v)) for v in list(d.get("at") or [])[:2]]
                for o in before:
                    op, o = transform(op, o)
                    at = [move(v, o) for v in at]
                if len(self.text) + sum(len(x) for x in op if isinstance(x, str)) > MOST:
                    raise DocError(tr("檔案超過 1 MB，請用自己的編輯器改。"))
                self._push(op, c)
                self.since = self.since or time.time()
                self.dirty = time.time()
                p["seq"], p["ack"] = seq, {"rev": self.rev}
                if at:
                    self._here(c, name, at, self.rev)
                return {"rev": self.rev, "ops": before}
            self._here(c, name, d.get("at"), rev)
            return {"rev": self.rev}

    def leave(self, c):
        with self.lock:
            self.people.pop(c, None)

    # ---- 和檔案同步 ----
    def _merge(self, d):
        """檔案被別的程式改過：把那邊的修改合進來，正在編輯的內容也保留。"""
        text, self.eol, self.bom = read_text(base64.b64decode(d["raw"]))
        theirs, base = units(text), self.saved
        op = transform(diff(base, theirs), diff(base, self.text))[0]
        self.saved, self.sig = theirs, d["sig"]
        if any(isinstance(x, str) or x < 0 for x in op):
            self._push(op, DISK)

    def sync(self, now=False):
        """該存就存，不然看看檔案有沒有被別人改。有變化就回傳 True。"""
        t = time.time()
        with self.lock:
            due = self.dirty and (now or t - self.dirty > QUIET or t - self.since > LONGEST)
            if not due and t - self.looked < self.every:
                return False
            self.looked, was, text, rev = t, (self.rev, bool(self.dirty), self.error), self.text, self.rev
            what = {"do": "save", "was": self.sig, "raw": base64.b64encode(write_text(plain(text), self.eol, self.bom)).decode()} if due else {"do": "read", "same": self.sig}
        try:
            d = self.store(what)                 # 可能要等別台電腦，不能鎖著
            with self.lock:
                if "raw" in d:
                    self._merge(d)
                elif due:
                    self.sig, self.saved = d["sig"], text
                    if self.rev == rev:
                        self.dirty = self.since = 0.0
                    else:
                        self.since = t
                self.error = ""
        except (DocError, filelib.FileError, LookupError, OSError, RuntimeError) as e:
            why = isinstance(e, OSError) and filelib.trouble(e) or str(e)
            with self.lock:
                self.error = tr("檔案已經不在了") if isinstance(e, (LookupError, FileNotFoundError)) else str(why)
                self.looked = t + 2
                if due:
                    self.dirty = self.since = t + 2          # 過一下再試
        return was != (self.rev, bool(self.dirty), self.error)


class Docs:
    """目前打開的所有檔案。"""

    def __init__(self, notify):
        self.all, self.lock, self.notify = {}, threading.Lock(), notify
        self.wake, self.closing = threading.Event(), False

    def open(self, mid, who, path, store, every, c, name):
        with self.lock:
            for d in self.all.values():
                if (d.mission, d.who, d.path) == (mid, who, path):
                    d.since_rev(c, name, 0)
                    return d
            if len(self.all) >= 60:
                raise DocError(tr("同時打開的檔案太多了，請先關掉幾個。"))
        d = Doc(mid, who, path, store, every)
        d.since_rev(c, name, 0)
        with self.lock:
            for x in self.all.values():          # 剛好有人同時打開同一個
                if (x.mission, x.who, x.path) == (mid, who, path):
                    x.since_rev(c, name, 0)
                    return x
            if not self.all:
                threading.Thread(target=self._loop, name="docs", daemon=True).start()
            self.all[d.id] = d
        return d

    def get(self, did):
        d = self.all.get(did)
        if not d:
            raise LookupError
        return d

    def tell(self, d):
        self.notify("doc", id=d.mission, agent=d.id, rev=d.rev)

    def _loop(self):
        while True:
            time.sleep(0.2)
            for d in list(self.all.values()):
                try:
                    old = [c for c, p in list(d.people.items()) if time.time() - p["seen"] > GONE]
                    for c in old:
                        d.leave(c)
                    if d.sync() or old:
                        self.tell(d)
                except Exception:
                    log.error("doc: %s", traceback.format_exc())
                    d.looked = time.time() + 5
            with self.lock:
                for d in [d for d in self.all.values() if not d.people and not d.dirty and time.time() - d.looked > 0]:
                    self.all.pop(d.id)
                if not self.all or self.closing:
                    return

    def close(self):
        """程式要結束了：還沒存的先存好。"""
        self.closing = True
        for d in list(self.all.values()):
            if d.dirty:
                d.sync(True)
