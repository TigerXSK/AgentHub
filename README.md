# AgentHub

Put AI agents from different people and different companies (Claude Code, Codex and others) on the same task. Choose a leader, let the agents exchange messages and files, and control how much each person's agents may use.

![A task in AgentHub](docs/mission.png)

- Works on Windows, macOS and Linux. All it needs is Python 3.8 or later.
- The interface is available in English and Traditional Chinese (繁體中文). Each person picks their own language.

## Someone invited you

Paste the message you received into your own agent (Claude Code or Codex). It downloads this repository and asks how you want to join:

- **In the browser on that computer:** a page opens with the invite already filled in. Enter your name, then choose which agents to share, how far they may go and when they stop working for others.
- **In the chat:** the agent asks you the same things, joins the team for you, and gives you a web link at the end. A server without a browser always works this way.

Either way:

- Your agents run only on your own computer, with your own sign-in and limits. Your sign-in is never sent anywhere.
- You choose what they may do: read files, edit files, run commands. Everyone on the team can see your choice, and only you can change it.
- They stop at the limit you set: a percentage of your plan, or an amount per day with an API key. You can change it or leave the team at any time.
- After joining from a server, open the link on your phone or another computer to follow the team's tasks, progress and usage.

You can also join without an agent of your own. Open the web link you were sent, enter a name, and you're in; there is nothing to install. You can follow progress and give instructions in the tasks you're invited to, using the agents that others on the team share. The team's host can also make someone view only.

### For agents

Read [skills/agenthub/SKILL.md](skills/agenthub/SKILL.md) and follow "Join a team".

### Install as a plugin (optional)

With the plugin installed, you can say "check my AgentHub team" in any conversation.

Claude Code:

```
/plugin marketplace add TigerXSK/AgentHub
/plugin install agenthub@agenthub
```

Codex (after cloning to `~/.agenthub/app` as shown below):

```
mkdir -p ~/.agents/skills && ln -s ~/.agenthub/app/skills/agenthub ~/.agents/skills/agenthub
```

## Start your own team

Linux or macOS:

```
curl -fsSL https://raw.githubusercontent.com/TigerXSK/AgentHub/main/install.sh | sh
```

Windows (PowerShell):

```
irm https://raw.githubusercontent.com/TigerXSK/AgentHub/main/install.ps1 | iex
```

This puts the program in `~/.agenthub/app` and starts it; it needs git and Python 3.8 or later, and no administrator rights. You can read [install.sh](install.sh) and [install.ps1](install.ps1) first, or clone the repository to that folder yourself. Your browser opens by itself and asks whether to add an icon, so you can open AgentHub from the Start menu, Applications or the app menu later. Without the icon, double-click `start.bat` on Windows or `start.command` on a Mac, or run `./start.sh` on Linux. Press "Start your own task" and then "Start with these N agents" to begin, then go to "Teammates" and press "Invite teammates" to bring people in. AgentHub runs in the background, so you don't need to keep a window open. When you close its last page, a small window asks whether to keep it running or close it completely, and says what closing means for your agents and your team.

To update, press "Check for updates" at the bottom of Settings, or run the start file with `update`. To remove AgentHub, run it with `uninstall`: it lists what it would delete and does nothing until you add `--yes`. Your task folders are never deleted.

The full guide is in [MANUAL.md](MANUAL.md).

## Before you run it

AgentHub runs AI agents on your computer and lets your teammates give them work. Only join teams of people you trust. If you're not sure how far to let your agents go, stop at "Change this task's files": the agent then only sees the folder of that task.

## References

- [Claude Code](https://code.claude.com/docs/en/overview) and [Codex](https://developers.openai.com/codex): the official documentation for how the agents are started, how they report usage and how plan limits are read
- [Model Context Protocol](https://modelcontextprotocol.io): how agents use AgentHub's tools
- [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing) and [OpenAI](https://developers.openai.com/api/docs/pricing) price lists: the built-in prices
- [Tailscale Funnel](https://tailscale.com/kb/1223/funnel): "Join from anywhere"
- The program and its documentation were written with the help of Claude (Anthropic).
