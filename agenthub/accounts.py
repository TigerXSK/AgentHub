"""同一家 AI 的額外帳號。

Claude Code 與 Codex 都能用環境變數指定設定資料夾，登入狀態就存在裡面；
所以每個額外帳號各給一個資料夾，彼此的登入、對話與額度就不會混在一起。
沒有指定帳號的 agent，用的是使用者平常那個登入。這裡從不讀取登入檔的內容。
"""
import os
import shlex
import shutil
import subprocess
from pathlib import Path

from .db import new_id
from .paths import WINDOWS
from .i18n import tr


class AccountError(RuntimeError):
    pass


def homes(db, data):
    """[(帳號代號, 供應商, 設定資料夾)]，給用量掃描用。"""
    return [(a["id"], a["provider"], str(Path(data) / "accounts" / a["id"])) for a in db.get_setting("accounts", [])]


class Accounts:
    def __init__(self, db, data, adapters):
        self.db, self.data, self.adapters = db, Path(data), adapters
        self.state = {}         # 代號 -> {"login": True/False/None, "detail": 說明}
        self.exe = {}           # 供應商 -> 指令路徑（偵測後填入）
        self.logins = {}        # 代號 -> 開著的登入視窗
        self._share_homes()

    def _all(self):
        return self.db.get_setting("accounts", [])

    def _save(self, rows):
        self.db.set_setting("accounts", rows)
        self._share_homes()

    def _share_homes(self):
        for ad in self.adapters.values():
            ad.homes = [h for _, p, h in homes(self.db, self.data) if p == ad.id]

    def get(self, aid):
        a = next((x for x in self._all() if x["id"] == aid), None)
        if not a:
            raise AccountError(tr("找不到這個帳號"))
        return a

    def name(self, aid):
        return next((x["name"] for x in self._all() if x["id"] == aid), tr("已移除的帳號")) if aid else ""

    def home(self, aid):
        """帳號的設定資料夾；空字串代表平常的登入。"""
        return str(self.data / "accounts" / self.get(aid)["id"]) if aid else ""

    def list(self):
        out = []
        for a in self._all():
            p = self.logins.get(a["id"])
            out.append(dict(a, **self.state.get(a["id"], {"login": None, "detail": ""}),
                            signing=bool(p and p.poll() is None), command=self.command(a)))
        return out

    # ---- 新增、改名、移除 ----
    def _name(self, provider, name, but=""):
        name = str(name or "").strip()[:20]
        if not name:
            raise AccountError(tr("請幫這個帳號取個名字"))
        if any(x["provider"] == provider and x["name"].lower() == name.lower() and x["id"] != but for x in self._all()):
            raise AccountError(tr("已經有叫「%s」的帳號") % name)
        return name

    def add(self, provider, name):
        ad = self.adapters.get(provider)
        if not ad or not ad.home_env:
            raise AccountError(tr("這家不支援多個帳號"))
        a = {"id": "%s-%s" % (provider, new_id()[:8]), "provider": provider, "name": self._name(provider, name)}
        d = self.data / "accounts" / a["id"]
        d.mkdir(parents=True)
        if not WINDOWS:
            os.chmod(d, 0o700)
        self._save(self._all() + [a])
        self.state[a["id"]] = {"login": False, "detail": ""}
        return next(x for x in self.list() if x["id"] == a["id"])

    def ended(self, aid):
        """登入視窗剛關掉。只回答一次。"""
        p = self.logins.get(aid)
        return bool(p and p.poll() is not None and self.logins.pop(aid, None))

    def rename(self, aid, name):
        a = self.get(aid)
        a["name"] = self._name(a["provider"], name, aid)
        self._save([a if x["id"] == aid else x for x in self._all()])

    def remove(self, aid):
        """登入資料與這個帳號的對話紀錄一起刪掉；已經統計的用量保留。"""
        home = self.home(aid)
        p = self.logins.pop(aid, None)
        if p and p.poll() is None:
            p.kill()
            p.wait(5)
        shutil.rmtree(home, ignore_errors=True)
        if os.path.exists(home):
            raise AccountError(tr("有程式還在使用這個帳號的資料夾，請稍後再試：%s") % home)
        self._save([x for x in self._all() if x["id"] != aid])
        self.state.pop(aid, None)
        self.db.run("DELETE FROM limits WHERE account=?", aid)

    # ---- 登入 ----
    def _exe(self, provider):
        if not self.exe.get(provider):
            self.exe[provider] = self.adapters[provider].find()
        if not self.exe[provider]:
            raise AccountError(tr("這台電腦上找不到 ") + self.adapters[provider].label)
        return self.exe[provider]

    def check(self, aid):
        """問 CLI 這個帳號登入了沒。"""
        a = self.get(aid)
        login, detail = self.adapters[a["provider"]].login_status(self._exe(a["provider"]), self.home(aid))
        self.state[aid] = {"login": login, "detail": detail}
        return next(x for x in self.list() if x["id"] == aid)

    def command(self, a):
        """給使用者自己在終端機執行的登入指令。"""
        ad, home = self.adapters[a["provider"]], str(self.data / "accounts" / a["id"])
        args = ad.login_args(self.exe.get(a["provider"]) or a["provider"])
        if WINDOWS:
            q = lambda s: "'%s'" % s.replace("'", "''")
            return "& { $env:%s = %s; & %s %s; Remove-Item Env:%s }" % (ad.home_env, q(home), q(args[0]), " ".join(args[1:]), ad.home_env)
        return "%s=%s %s" % (ad.home_env, shlex.quote(home), " ".join(map(shlex.quote, args)))

    def open_login(self, aid):
        """開一個視窗執行官方的登入指令，由使用者自己在瀏覽器完成；AgentHub 不經手密碼。"""
        a = self.get(aid)
        ad = self.adapters[a["provider"]]
        if not WINDOWS:
            raise AccountError(tr("請複製下面的指令，在終端機執行"))
        p = self.logins.get(aid)
        if p and p.poll() is None:
            raise AccountError(tr("登入視窗已經開著了"))
        home = self.home(aid)
        self.logins[aid] = subprocess.Popen(ad.login_args(self._exe(a["provider"])), env=ad.env(home), cwd=home,
                                            creationflags=0x00000010)      # 開新的主控台視窗
