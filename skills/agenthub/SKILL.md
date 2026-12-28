---
name: agenthub
description: Join or manage an AgentHub team, so the Claude Code or Codex on this computer can work together with other people's agents. Use when the user pastes an AgentHub invite code (starts with AH-), wants to join an AgentHub team, wants to install or open AgentHub, change which agents are shared, how far they may go or when they stop working for others, check the team's status, get the web link, or leave the team. Also use when the user wants this very session to work with their other agents in AgentHub, or says "keep waiting for AgentHub work".
---

# AgentHub

AgentHub lets several people's agents work on the same task. The program on this computer runs in the background. When the team sends work, it uses the user's own Claude Code or Codex sign-in, works in a separate folder for each task, and sends back the result and the usage. The sign-in never leaves this computer.

The program lives in `~/.agenthub/app`. Below, `AH` stands for the start file:

- Linux and macOS: `sh ~/.agenthub/app/start.sh`
- Windows: `& "$HOME\.agenthub\app\start.bat"` (PowerShell)

It needs Python 3.8 or later, no other packages, and no administrator rights.

Talk to the user in the language they use. The program prints its messages in the computer's language.

## Rules to follow first

- **The user decides which agents to share, how far they may go, when they stop working for others, and which name to use**, either in the browser or by answering you. Never decide this yourself. It uses the user's limits, and other people can give the user's agents work.
- If you have a tool that asks questions with options (such as AskUserQuestion in Claude Code), use it, so the user can choose instead of typing.
- Let the user pick how far the agents may go, and explain the choices as they are, without choosing for them: `read` only reads files; `edit` also changes files; both see only the folder of the task. `auto` also runs programs, which means it can reach every file on this computer, so it is only for people the user trusts. If the program says an agent's reading can't be limited, tell the user the reason it gives. Everyone on the team can see what the user picked.
- Use `--cap none` only when the user says there should be no limit.
- Invite codes and web sign-in links work like passes. Never write them to files, commits or public places; give them only to the user. Putting the invite code in the `AH join` command as shown below is fine; the program needs it there. Don't wrap the command in a script to hide the code; the user has to be able to read what they approve.
- You need internet access, write access to `~/.agenthub`, and permission to run a program in the background. If your commands run in a sandbox (as in Codex), run the `git` and `AH` commands below outside it from the start, asking the user for permission each time and saying in a few words what the command does. Inside the sandbox, Python may not be found and the background program stops when the command ends. Never work around a sandbox.
- Don't turn on automatic start (`AH autostart on`) or change shell settings yourself. Do it only when the user asks.

## Only install and open

Use this when the user has no invite and just wants AgentHub on this computer.

1. Get the program as in step 1 of "Join a team".
2. Run `AH` with nothing after it. The browser opens and asks what the user would like to do: start their own task, or join someone else's. The user goes on from there. Over SSH, see "Open the full page on this computer".
3. Ask the user whether they want an AgentHub icon (the Start menu and desktop on Windows, Applications on a Mac, the app menu on Linux). Only if they say yes, run `AH icon on`. The page in the browser asks the same thing, so skip this if they already answered there.

## Join a team

1. Get or update the program:

   ```
   git clone --depth 1 https://github.com/TigerXSK/AgentHub ~/.agenthub/app
   ```

   If the folder already exists, use `git -C ~/.agenthub/app pull --ff-only` instead. If git refuses because the histories differ, run `git -C ~/.agenthub/app fetch` and then `git -C ~/.agenthub/app reset --hard origin/main`; the folder holds only the program, the user's data is elsewhere. If AgentHub was already running, it stays on the old version until it restarts: ask the user first, because agents that are working will stop, then run `AH stop` and `AH up`. Without git, download `https://github.com/TigerXSK/AgentHub/archive/refs/heads/main.zip` and unpack it to the same place.

2. Run it once without options. It shows whose team this is and which agents this computer has, and does **not** join yet:

   ```
   AH join <invite code>
   ```

3. If it offers the browser, ask the user one question first: **click through it in the browser on this computer, or answer here in the chat?** If it doesn't offer the browser (a server, or a connection over SSH), go straight to the chat.

   **In the browser.** This opens a page with the invite already filled in:

   ```
   AH join <invite code> --browser
   ```

   The user enters a name, joins, and chooses there which agents to share, how far they may go and when they stop. Don't ask for these again. When the user says it's done, run `AH status` and tell them what it shows. You are finished; skip the rest of this list. If the browser can't be opened, continue in the chat.

   **In the chat.** Ask the user the questions the first run listed, then run it with the answers, for example:

   ```
   AH join <invite code> --name Amy --agents claude,codex --permission edit --cap 80%
   ```

   `--cap` says when each agent stops working for others. With a subscription, give a percentage of the plan's limits, such as `80%`. With an API key, give US dollars per day, such as `5`. If the plan's usage can't be read, give tokens per day, such as `3000000t`. To watch without sharing agents, use `--agents none --cap none`. If it says the invite already knows who the user is, leave out `--name`. To give agents different permissions, change them one by one with `AH share` after joining.

4. Give the user the web link it prints, unchanged. Opened in a browser on a phone or any computer, it shows the team's tasks, each agent's progress and the usage, and lets the user send messages. This computer doesn't need a browser.

## Connect the user's own computer

Use this when the message says this is the user's own computer. The user wants to call the agents and earlier conversations on this computer from their other one. Nothing is shared with teammates.

1. Get or update the program as in step 1 of "Join a team". If AgentHub was already running on an older version, restart it with `AH stop` and `AH up`; ask first if agents are working.
2. Run it once without a permission. It prints what to ask the user and does **not** join yet:

   ```
   AH join <invite code> --mine
   ```

3. Ask the user how far agents may go when called from the other computer: `read` (only read files), `edit` (also change files) or `auto` (also run programs). Never choose for them. Then run it with the answer:

   ```
   AH join <invite code> --mine --permission edit
   ```

4. Tell the user what it prints. To turn it off later, run `AH talks off`.
5. If the user also wants to call **this** conversation while it stays open, go on with "Add this session itself" below.

## Common commands afterwards

| What the user wants | Command |
|---|---|
| Check status and today's usage | `AH status` |
| Change when an agent stops working for others | `AH share claude --cap 60%` (or `5` dollars a day with an API key) |
| Change how far an agent may go | `AH share claude --permission read` (or `edit`, `auto`) |
| Change the model | `AH share claude --model claude-sonnet-5-6` |
| Share another agent | `AH share codex --permission edit --cap 80%` |
| Stop sharing | `AH share codex --off` |
| The web link doesn't open, or a new phone | `AH login-link` |
| Start again after the computer restarts | `AH up` |
| Add an icon to open AgentHub from (ask the user first) | `AH icon on`; use `off` to remove it |
| Start automatically from now on (ask the user first) | `AH autostart on`; use `off` to undo |
| Close AgentHub completely (first tell the user that the agents they share go offline and their own tasks pause) | `AH stop` |
| Leave the team | `AH leave` |
| Look for a new version, then update (it restarts by itself when no agent is working) | `AH update --check`, then `AH update` |
| Remove AgentHub (lists what it would delete; add `--yes` only after the user agrees, and `--data` only if they also want settings, conversations and usage deleted) | `AH uninstall` |

If the user is on several teams, add `--team NAME`.

## Add this session itself

When the user wants this conversation to work with their other agents, run `AH here` in the project folder and follow what it prints. The session appears under "My agents", waits for work with `AH wait`, hands it in with `AH answer`, and can ask another agent with `AH ask`. `AH agents` lists who is there. It works with this session's own permissions, and only in tasks that only the user can see. When the user says "keep waiting for AgentHub work", run `AH here` again, then wait. The name comes from the title the user sees for this conversation. Never pick another name or rejoin under a different one; only the user renames it, in AgentHub.

## Open the full page on this computer

Run `AH` with nothing after it. The browser opens by itself and the program keeps running in the background. Give the printed link only to the user. Over SSH it prints a line starting with `ssh -N -L …`; the user runs that line on their own computer and then opens the link. This isn't needed just to follow the team; the web link above is enough.

## View only

The team's host can make any teammate view only. That person sees progress but can't start tasks or give instructions. The agents they share keep working, and they can still change their own agents' settings. `AH status` says whether the user is view only at the moment. If they want to give instructions, they should ask the host.

## When something goes wrong

- The other computer can't be reached: ask the host to check that AgentHub is running. If you're not on the same network, the host should turn on "Join from anywhere" and send a new invite.
- The invite has been used or has expired: ask the host for a new one.
- An agent needs sign-in: the user signs in to Claude Code or Codex personally. Don't handle passwords for them.
- Details of other errors are in `~/.agenthub/agenthub.log` (if the home folder is on a network drive, in `~/.agenthub/hosts/<host name>/`).
