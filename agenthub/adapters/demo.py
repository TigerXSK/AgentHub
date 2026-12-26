"""示範 agent：不連網、不花額度，用固定規則演出一次協作，讓人先熟悉介面；自動測試也用它。"""
import re
import time
from pathlib import Path

from .base import Adapter, Result
from ..i18n import every, later, tr


def _any(*sources):
    """任何一種語言寫的這幾句話：組員的示範 agent 收到的，是開團隊那台電腦的語言。"""
    return "|".join(re.escape(x).replace("%s", ".*?") for s in sources for x in s)


SAYS = [w + v for w in every("使用者") + every("使用者「%s」") for v in every("說：")]
ASKED = _any(SAYS)
DECIDED = _any(every("使用者本人的決定"), [w + v for w in every("使用者「%s」") for v in every("的決定")])
TASK = "(?:%s)#([0-9]+)" % "|".join(x.split("#%d")[0] for x in every("任務 #%d「%s」"))


class Demo(Adapter):
    id = "demo"
    label = later("示範 agent")
    company = later("不耗用額度")

    def detect(self):
        return {"installed": True, "login": True, "detail": tr("內建，免費")}

    def models(self, config=None):
        return [{"id": "demo", "name": tr("固定劇本")}]

    def loose(self, agent):
        return ""                 # 照劇本演，不讀電腦上的檔案

    compacts = True
    sizes = {}                    # 對話代號 -> 假裝的長度，讓人先看過「快滿了」和壓縮長什麼樣子

    def compact(self, t):
        pace, was = float(t.agent["config"].get("pace", 0.6)), self.sizes.get(t.session_id, 20000)
        t.emit("read")
        if "[fail]" in t.prompt:
            return Result(False, error=tr("示範用的錯誤"), kind="error")
        if t.cancel.wait(pace * 3):
            return Result(False, error=tr("已停止"), kind="cancelled")
        self.sizes[t.session_id] = now = 4000 + was // 20
        t.emit("usage", key=None, model="demo", i=0, cr=was, w5=0, w1=0, o=400, r=0, cost=float(t.agent["config"].get("cost", 0.004)))
        t.emit("context", n=now, max=100000)
        t.emit("compacted", before=was, after=now)
        return Result(True)

    def run(self, t):
        pace = float(t.agent["config"].get("pace", 0.6))

        def step(title, n=1):
            t.emit("activity", kind="tool", title=title, detail="")
            return t.cancel.wait(pace * n)

        sid = t.session_id or "demo-%d" % time.time_ns()
        t.emit("session", id=sid)
        if t.cancel.wait(pace):
            return Result(False, error=tr("已停止"), kind="cancelled")
        t.emit("read")
        self.sizes[sid] = self.sizes.get(sid, 6000) + int(t.agent["config"].get("grow", 12000))
        t.emit("context", n=self.sizes[sid], max=100000)
        t.emit("usage", key=None, model="demo", i=900, cr=2000, w5=0, w1=0, o=250, r=0,
               cost=float(t.agent["config"].get("cost", 0.004)))
        p = t.prompt
        if "[fail]" in p:
            return Result(False, error=tr("示範用的錯誤"), kind="error")
        if "[slow]" in p and t.cancel.wait(30):
            return Result(False, error=tr("已停止"), kind="cancelled")
        leader = t.agent.get("is_leader")
        fresh = p
        for title in every("## 新訊息\n"):
            fresh = fresh.split(title, 1)[-1]
        if leader and re.search(ASKED, fresh):
            if "[ask]" in fresh:
                t.call_tool("ask_user", {"title": tr("要覆寫舊報告嗎？"), "detail": tr("report.md 已經存在。"),
                                         "options": [tr("覆寫"), tr("另存新檔")], "kind": "approval"})
                return Result(True, tr("我需要你先決定一件事，決定後我會接著做。"))
            others = [m for m in t.agent.get("teammates", []) if m]
            for i, name in enumerate(others):
                if step("assign_task " + name):
                    return Result(False, error=tr("已停止"), kind="cancelled")
                t.call_tool("assign_task", {"to": name, "title": [tr("整理重點"), tr("檢查結果"), tr("補充範例")][i % 3],
                                            "detail": tr("請依使用者的需求完成你負責的部分，並把成果檔傳給我。")})
            return Result(True, tr("已把工作分成 %d 份交給隊友，收齊後我會整理給你。") % len(others) if others
                          else tr("（示範）目前只有我一個人，完成了。"))
        if leader and re.search(DECIDED, fresh):
            return Result(True, tr("收到你的決定，我會照做。"))
        if leader:
            nums = re.findall(TASK, fresh)
            for n in dict.fromkeys(nums):
                t.call_tool("update_task", {"task": int(n), "status": "done", "note": tr("已確認")})
            if step(tr("寫入 summary.md")):
                return Result(False, error=tr("已停止"), kind="cancelled")
            if any(x["name"] == "merge_work" for x in t.agent.get("hub_tools") or []):
                t.call_tool("merge_work", {"from": "all"})
            Path(t.cwd, "summary.md").write_text(tr("# 總結\n\n隊友的成果都已收齊並確認。\n"), encoding="utf-8")
            return Result(True, tr("**完成了。** 隊友的成果都已確認，總結在 `summary.md`。\n\n"
                                "| 項目 | 狀態 |\n|---|---|\n| 整理重點 | 完成 |\n| 檢查結果 | 完成 |"))
        name = tr("%s-結果.md") % t.agent["name"]
        if step(tr("寫入 ") + name, 2):
            return Result(False, error=tr("已停止"), kind="cancelled")
        Path(t.cwd, name).write_text(tr("# %s 的結果\n\n示範內容。\n") % t.agent["name"], encoding="utf-8")
        if t.agent.get("leader_name"):
            t.call_tool("send_files", {"to": t.agent["leader_name"], "paths": [name], "note": tr("我負責的部分")})
        return Result(True, tr("我負責的部分完成了，成果在 `%s`，已傳給 leader。") % name)
