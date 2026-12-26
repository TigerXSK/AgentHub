"""示範 agent：不連網、不花額度，用固定規則演出一次協作，讓人先熟悉介面；自動測試也用它。"""
import re
import time
from pathlib import Path

from .base import Adapter, Result


class Demo(Adapter):
    id = "demo"
    label = "示範 agent"
    company = "不耗用額度"

    def detect(self):
        return {"installed": True, "login": True, "detail": "內建，免費"}

    def models(self, config=None):
        return [{"id": "demo", "name": "固定劇本"}]

    compacts = True
    sizes = {}                    # 對話代號 -> 假裝的長度，讓人先看過「快滿了」和壓縮長什麼樣子

    def compact(self, t):
        pace, was = float(t.agent["config"].get("pace", 0.6)), self.sizes.get(t.session_id, 20000)
        t.emit("read")
        if "[fail]" in t.prompt:
            return Result(False, error="示範用的錯誤", kind="error")
        if t.cancel.wait(pace * 3):
            return Result(False, error="已停止", kind="cancelled")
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
            return Result(False, error="已停止", kind="cancelled")
        t.emit("read")
        self.sizes[sid] = self.sizes.get(sid, 6000) + int(t.agent["config"].get("grow", 12000))
        t.emit("context", n=self.sizes[sid], max=100000)
        t.emit("usage", key=None, model="demo", i=900, cr=2000, w5=0, w1=0, o=250, r=0,
               cost=float(t.agent["config"].get("cost", 0.004)))
        p = t.prompt
        if "[fail]" in p:
            return Result(False, error="示範用的錯誤", kind="error")
        if "[slow]" in p and t.cancel.wait(30):
            return Result(False, error="已停止", kind="cancelled")
        leader = "你是這個任務的 leader" in p or t.agent.get("is_leader")
        fresh = p.split("## 新訊息", 1)[-1]
        if leader and re.search("使用者(「[^」]*」)?說", fresh):
            if "[ask]" in fresh:
                t.call_tool("ask_user", {"title": "要覆寫舊報告嗎？", "detail": "report.md 已經存在。",
                                         "options": ["覆寫", "另存新檔"], "kind": "approval"})
                return Result(True, "我需要你先決定一件事，決定後我會接著做。")
            others = [m for m in t.agent.get("teammates", []) if m]
            for i, name in enumerate(others):
                if step("assign_task " + name):
                    return Result(False, error="已停止", kind="cancelled")
                t.call_tool("assign_task", {"to": name, "title": ["整理重點", "檢查結果", "補充範例"][i % 3],
                                            "detail": "請依使用者的需求完成你負責的部分，並把成果檔傳給我。"})
            return Result(True, "已把工作分成 %d 份交給隊友，收齊後我會整理給你。" % len(others) if others
                          else "（示範）目前只有我一個人，完成了。")
        if leader and re.search("使用者(本人|「[^」]*」)的決定", fresh):
            return Result(True, "收到你的決定，我會照做。")
        if leader:
            nums = re.findall(r"任務 #(\d+)", fresh)
            for n in dict.fromkeys(nums):
                t.call_tool("update_task", {"task": int(n), "status": "done", "note": "已確認"})
            if step("寫入 summary.md"):
                return Result(False, error="已停止", kind="cancelled")
            Path(t.cwd, "summary.md").write_text("# 總結\n\n隊友的成果都已收齊並確認。\n", encoding="utf-8")
            return Result(True, "**完成了。** 隊友的成果都已確認，總結在 `summary.md`。\n\n"
                                "| 項目 | 狀態 |\n|---|---|\n| 整理重點 | 完成 |\n| 檢查結果 | 完成 |")
        name = "%s-結果.md" % t.agent["name"]
        if step("寫入 " + name, 2):
            return Result(False, error="已停止", kind="cancelled")
        Path(t.cwd, name).write_text("# %s 的結果\n\n示範內容。\n" % t.agent["name"], encoding="utf-8")
        if t.agent.get("leader_name"):
            t.call_tool("send_files", {"to": t.agent["leader_name"], "paths": [name], "note": "我負責的部分"})
        return Result(True, "我負責的部分完成了，成果在 `%s`，已傳給 leader。" % name)
