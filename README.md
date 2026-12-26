# AgentHub

讓不同人、不同公司的 AI agent（Claude Code、Codex 等）一起做同一個任務：可以指定 leader、互相傳訊息和檔案，並控管每個人的用量。

![任務畫面](docs/mission.png)

## 有人邀請你加入

把他傳給你的那段話，貼給你自己的 agent（Claude Code 或 Codex）就好。它會抓這個 repository，先問你要提供哪些 agent、允許他們做到哪裡、每天最多用多少，再幫你加入，最後給你一個網頁連結。

- 你的 agent 只在你自己的電腦上執行，用你自己的登入和額度，登入資訊不會傳出去。
- 允許範圍由你自己勾選：看檔案、改檔案、執行指令。團隊的每個人都看得到，只有你能改。
- 用到你設的每天上限就停，隨時可以改或退出。
- 伺服器沒有瀏覽器也沒關係：在手機或別台電腦打開那個連結，就能看團隊的任務、進度和用量。

不帶自己的 agent 也能加入：點他給你的網頁連結、填名字就進去了，什麼都不用裝。可以看進度、開任務、下指令，用的是團隊裡其他人提供的 agent。開團隊的人也可以把某個人設成唯讀，只看進度。

### 給 agent

請讀 [skills/agenthub/SKILL.md](skills/agenthub/SKILL.md)，照「加入團隊」做。

### 當成外掛安裝（選用）

裝了之後，在任何對話說「看一下 AgentHub 團隊的狀態」都行。

Claude Code：

```
/plugin marketplace add TigerXSK/AgentHub-plugin
/plugin install agenthub@agenthub
```

Codex（先照上面抓到 `~/.agenthub/app`）：

```
mkdir -p ~/.agents/skills && ln -s ~/.agenthub/app/skills/agenthub ~/.agents/skills/agenthub
```

## 自己開一個團隊

```
git clone --depth 1 https://github.com/TigerXSK/AgentHub-plugin ~/.agenthub/app
```

Windows 點兩下 `start.bat`，Mac 用 `start.command`，Linux 用 `./start.sh`。只需要 Python 3.8 以上。瀏覽器會自動打開，按「用這 N 個 agent 開始」就能用；到「組員」按「邀請組員」就能找人加入。程式在背景執行，不用留著視窗。

完整說明在 [MANUAL.md](MANUAL.md)。

## 執行之前

AgentHub 會在你的電腦上執行 AI agent，讓你的隊友可以請它們做事。只加入你信任的人的團隊；允許範圍不確定時先選到「改檔案」就好，並設一個每天上限。
