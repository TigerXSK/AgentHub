"""多國語言。

程式裡直接寫繁體中文，原文就是翻譯的鍵；翻譯放在 web/lang/語言代號.json，網頁和這裡共用同一份。
要新增語言，只要照 en.json 再放一個檔案，選單就會出現（整理待翻的句子用 tests/translate.py）。沒翻到的句子先用英文，再不行才用原文。

- 每個請求照那個人的語言回答（thread 各自的設定）；背景工作與給 agent 的提示用這台電腦的語言。
- 帶變數的句子會記得原文和變數，所以存下來的系統訊息，每個人看的時候都能換成自己的語言。
"""
import json
import os
import re
import threading
from pathlib import Path

SOURCE = "zh-Hant"
FOLDER = Path(__file__).resolve().parent / "web" / "lang"
_here, _default, _tables = threading.local(), [SOURCE], {}
_SPEC = re.compile(r"%[-+ 0#]*\d*(?:\.\d+)?[sdgfr]")


def table(code):
    """某個語言的翻譯。鍵 "" 放語言自己的名字。"""
    if code == SOURCE:
        return {}
    f = FOLDER / (code + ".json")
    at = f.stat().st_mtime
    if _tables.get(code, (0,))[0] != at:
        d = json.loads(f.read_text(encoding="utf-8"))
        d.setdefault("", code)
        _tables[code] = at, dict(table("en"), **d) if code != "en" else d
    return _tables[code][1]


def languages():
    """[(代號, 名稱)]，原文排第一。"""
    out = [(SOURCE, "繁體中文")]
    for f in sorted(x for x in FOLDER.glob("*.json") if "." not in x.stem):        # ko.todo.json 是待翻的句子
        try:
            out.append((f.stem, table(f.stem)[""]))
        except (OSError, ValueError, TypeError, AttributeError):         # 正在翻的檔案格式還不對：先不列出來，其他語言照常
            pass
    return out


def match(tag):
    """系統或瀏覽器的語言標籤換成有的語言：zh-TW → zh-Hant、en-GB → en；沒有就回傳空字串。"""
    tag, have = str(tag or "").replace("_", "-").split(".")[0], [c for c, _ in languages()]
    if tag.lower().startswith("zh"):
        plain = re.search(r"(?i)hans|cn|sg", tag)
        return "zh-Hans" if plain and "zh-Hans" in have else SOURCE
    base = lambda x: x.split("-")[0].lower()  # noqa: E731
    same = (lambda c: c.lower() == tag.lower(), lambda c: c.lower() == base(tag), lambda c: base(c) == base(tag))       # 只有 pt-BR 時，pt-PT 的人也用它
    return next((c for ok in same for c in have if tag and ok(c)), "")


def system():
    """這台電腦的語言。"""
    if os.environ.get("AGENTHUB_LANG"):
        return match(os.environ["AGENTHUB_LANG"]) or "en"
    if os.name == "nt":
        try:
            import ctypes
            buf = ctypes.create_unicode_buffer(85)
            ctypes.windll.kernel32.GetUserDefaultLocaleName(buf, 85)
            return match(buf.value) or "en"
        except (AttributeError, OSError):
            return "en"
    tag = os.environ.get("LC_ALL") or os.environ.get("LC_MESSAGES") or os.environ.get("LANG") or ""
    if tag.split(".")[0] in ("", "C", "POSIX") and os.path.exists("/usr/bin/defaults"):        # macOS 從桌面啟動時沒有這些變數
        import subprocess
        try:
            tag = re.search(rb'"?([A-Za-z-]+)"?', subprocess.run(["/usr/bin/defaults", "read", "-g", "AppleLanguages"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=5).stdout.split(b"(", 1)[-1]).group(1).decode()
        except (OSError, AttributeError, subprocess.TimeoutExpired):
            pass
    return match(tag) or "en"


def set_default(code):
    """這台電腦的語言：背景工作、給 agent 的提示、命令列都用它。"""
    _default[0] = code if code in dict(languages()) else SOURCE


def use(code):
    """這個 thread 接下來用哪個語言；空字串或不認得的就用預設。"""
    _here.lang = match(code) if code else ""


def lang():
    return getattr(_here, "lang", "") or _default[0]


def _fill(code, src, args):
    out = table(code).get(src) or src
    if args is None:
        return out
    if not re.search(r"%\d\$", out):
        return out % args
    specs = [m for m in _SPEC.findall(src.replace("%%", ""))]       # 翻譯的語序不同時寫成 %1$、%2$，格式照原文
    return re.sub(r"%(\d)\$s", lambda m: specs[int(m.group(1)) - 1] % (args[int(m.group(1)) - 1],), out).replace("%%", "%")


class Text(str):
    """翻譯好的字，同時記得原文和變數。"""

    def __new__(cls, text, src=None, args=None, parts=None):
        t = super().__new__(cls, text)
        t.src, t.args, t.parts = src, args, parts
        return t

    def __str__(self):                  # 用 str() 或 %s 取出時，照當時的語言
        return "".join(str(p) for p in self.parts) if self.parts else str.__str__(self) if self.src is None else _fill(lang(), self.src, self.args)

    def __mod__(self, args):
        if self.src is None or self.args is not None or isinstance(args, dict):         # argparse 會用字典套說明文字
            return str.__str__(self) % args
        args = args if isinstance(args, tuple) else (args,)
        return Text(_fill(lang(), self.src, args), self.src, args)

    def __add__(self, other):
        return Text("".join((str(self), str(other))), parts=[self, other]) if isinstance(other, str) else NotImplemented

    def __radd__(self, other):
        return Text("".join((str(other), str(self))), parts=[other, self]) if isinstance(other, str) else NotImplemented


def tr(src):
    """繁體中文原文 → 目前語言。"""
    return Text(table(lang()).get(src) or src, src)


def own(src):
    """這台電腦的語言怎麼說：存進資料庫、大家都會看到的字用它，不管現在是誰的請求。"""
    return table(_default[0]).get(src) or src


def every(src):
    """這句話在每一種語言的寫法：比對別人傳來的文字時用，因為兩台電腦的語言可能不同。"""
    return list(dict.fromkeys([src] + [table(c).get(src) or src for c, _ in languages()]))


def folder(parent, src, *args):
    """用目前的語言取資料夾名稱；換過語言的話，沿用原本已經建立的那一個。"""
    names = [(s % args if args else s) for s in every(src)]
    return next((parent / n for n in names if (parent / n).is_dir()), parent / str(tr(src) % args if args else tr(src)))


def listed(items):
    """把好幾個詞接起來：「甲、乙」或「A, B」。每一項仍然記得自己的原文。"""
    parts = []
    for x in items:
        parts += [tr("、"), x] if parts else [x]
    return Text("".join(str(p) for p in parts), parts=parts)


def later(src):
    """寫在模組層級的字：那時還不知道語言，用到的時候才翻譯。"""
    return Text(src, src)


def local(x):
    """整份資料裡記得原文的字，都換成目前語言。"""
    if isinstance(x, Text):
        return str(x)
    if isinstance(x, dict):
        return {k: local(v) for k, v in x.items()}
    return [local(v) for v in x] if isinstance(x, (list, tuple)) else x


def saved(db):
    """決定這台電腦的語言：設定頁選的 → 上次打開網頁時用的 → 系統的。加入語言功能之前就在用的人，維持中文。"""
    pick = db.get_setting("lang")
    if pick is None:
        pick = SOURCE if db.val("SELECT 1 FROM agents") or db.val("SELECT 1 FROM missions") else ""
        db.set_setting("lang", pick)
    set_default(pick or db.get_setting("lang_seen") or system())


def from_file(path):
    """命令列用：和這台電腦上的 AgentHub 用同一個語言，但不動它的資料庫。"""
    import sqlite3
    got = {}
    if path.exists():
        try:
            con = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=5)
            try:
                got = {k: json.loads(v) for k, v in con.execute("SELECT key, value FROM settings WHERE key IN ('lang','lang_seen')")}
            finally:
                con.close()
        except (sqlite3.Error, ValueError):
            pass
        got.setdefault("lang", SOURCE)
    set_default(got.get("lang") or got.get("lang_seen") or system())


def pack(x):
    """存進資料庫的樣子；普通的字原樣放著。"""
    if isinstance(x, Text):
        return {"p": [pack(p) for p in x.parts]} if x.parts else {"s": x.src, "a": None if x.args is None else [pack(a) for a in x.args]}
    return x if isinstance(x, (int, float)) and not isinstance(x, bool) else str(x)


def show(x):
    """pack() 的內容 → 目前語言。"""
    if not isinstance(x, dict):
        return x
    if "p" in x:
        return "".join(str(show(p)) for p in x["p"])
    return _fill(lang(), x["s"], None if x["a"] is None else tuple(show(a) for a in x["a"]))
