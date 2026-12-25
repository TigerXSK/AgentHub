---
name: agenthub
description: 加入或管理 AgentHub 團隊，讓這台電腦上的 Claude Code、Codex 和別人的 agent 一起工作。使用者貼上 AH- 開頭的邀請碼、要加入 AgentHub 團隊、要改「提供哪些 agent、允許做到哪裡、每天最多用多少」、要看團隊狀態、要拿網頁連結，或要退出團隊時使用。Use when the user pastes an AgentHub invite (AH-...), or asks to join, check, change or leave an AgentHub team.
---

# AgentHub

AgentHub 讓好幾個人的 agent 一起做同一個任務。這台電腦上的程式在背景執行：收到團隊的工作時，用使用者自己的 Claude Code 或 Codex 登入，在各任務自己的資料夾裡做，再把結果和用量送回去。登入資訊不會離開這台電腦。

程式放在 `~/.agenthub/app`。下面的 `AH` 代表啟動檔：

- Linux、macOS：`sh ~/.agenthub/app/start.sh`
- Windows：`& "$HOME\.agenthub\app\start.bat"`（PowerShell）

需要 Python 3.8 以上，不用安裝其他套件，不需要系統管理員權限。

## 先遵守這幾點

- **要提供哪些 agent、允許他們做到哪裡、每天最多用多少、用什麼名字，一定要問使用者**，不要自己決定。這會用到他的額度，而且別人可以請他的 agent 做事。
- 有可以點選的提問工具（例如 Claude Code 的 AskUserQuestion）就用它，讓使用者勾選，不用打字。
- 允許範圍要讓使用者自己選，並照原意說明，不要替他挑：`read` 看檔案；`edit` 看檔案、改檔案（只限各任務自己的資料夾）；`auto` 看檔案、改檔案、執行指令。團隊的每個人都看得到他選了什麼。
- 使用者說「不限」才填 `--cap none`。
- 邀請碼和網頁登入連結等於通行證：不要寫進檔案、提交紀錄或公開的地方，只給使用者本人。
- 需要連網、寫入 `~/.agenthub` 和在背景執行程式。被沙盒擋下時，向使用者要求許可，不要繞過。
- 不要自己打開自動啟動（`AH autostart on`），也不要改 shell 設定檔；使用者要求時才做。

## 加入團隊

1. 取得或更新程式：

   ```
   git clone --depth 1 https://github.com/TigerXSK/AgentHub-plugin ~/.agenthub/app
   ```

   已經有這個資料夾就改成 `git -C ~/.agenthub/app pull --ff-only`。沒有 git 時，下載 `https://github.com/TigerXSK/AgentHub-plugin/archive/refs/heads/main.zip` 解壓縮到同一個位置。

2. 先不加選項執行一次。它會說這是誰的團隊、這台電腦有哪些 agent，還**不會**加入：

   ```
   AH join <邀請碼>
   ```

3. 把它列出來的問題拿去問使用者，再照回答執行，例如：

   ```
   AH join <邀請碼> --name 小美 --agents claude,codex --permission edit --cap 5
   ```

   `--cap` 是每個 agent 每天最多幾美元（依官方 API 牌價換算，訂閱方案不會真的扣這筆錢）。只想看、不提供 agent 就用 `--agents none --cap none`。它說邀請碼已經認得人的時候，不用 `--name`。每個 agent 的允許範圍要不一樣時，加入後再用 `AH share` 分別改。

4. 把它印出的網頁連結原樣交給使用者。他用手機或任何電腦的瀏覽器打開，就能看團隊的任務、每個 agent 的進度和用量，也能傳訊息。這台電腦不需要瀏覽器。

## 之後常用的

| 使用者想做的事 | 指令 |
|---|---|
| 看狀態、今天用了多少 | `AH status` |
| 改每天上限 | `AH share claude --cap 3` |
| 改允許範圍 | `AH share claude --permission read`（或 `edit`、`auto`） |
| 換模型 | `AH share claude --model claude-sonnet-5-6` |
| 多提供一個 | `AH share codex --permission edit --cap 5` |
| 不再提供 | `AH share codex --off` |
| 網頁連結打不開、換手機 | `AH login-link` |
| 重新開機後再啟動 | `AH up` |
| 以後自動啟動（先問使用者） | `AH autostart on`，取消用 `off` |
| 先停下來 | `AH stop` |
| 退出團隊 | `AH leave` |

加入好幾個團隊時，後面加 `--team 名字`。

## 打開自己這台的完整畫面

執行 `AH`（不加任何字），瀏覽器會自動打開，程式留在背景執行。印出的連結只給使用者本人。用 SSH 連進伺服器時，它會印出一行 `ssh -N -L …`，在自己的電腦執行那一行，再打開它給的連結。只是要看團隊的話不用這樣，用上面的網頁連結就好。

## 唯讀

開團隊的人可以把任何一位組員設成唯讀。唯讀的人看得到進度，不能開任務或下指令；他提供的 agent 照常工作，他也照常能改自己 agent 的設定。`AH status` 會說使用者現在是不是唯讀。想要下指令，請使用者跟開團隊的人說。

## 不順利時

- 「連不到對方的電腦」：請開團隊的人確認 AgentHub 開著。不在同一個網路的話，請他打開「從任何地方加入」，再給一份新的邀請。
- 「這份邀請已經用過或過期了」：請他再給一份。
- 「需要先登入」：請使用者自己登入 Claude Code 或 Codex，不要代替他處理密碼。
- 其他錯誤的細節在 `~/.agenthub/agenthub.log`（家目錄在網路磁碟時，在 `~/.agenthub/hosts/<主機名稱>/`）。
