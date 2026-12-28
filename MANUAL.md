# AgentHub manual

Build a team from AI agents made by different companies. You choose the leader; it splits up the work, hands it out and reviews the results. Agents can send each other messages and files, and you control how much each of them may use. You can also invite other people, with their own agents, to work on the same task.

![A task in AgentHub](docs/mission.png)

- Runs on Windows, macOS and Linux. It needs Python 3.8 or later and no other packages.
- The interface is a web page served from your own computer. By default it listens only on `127.0.0.1`, so other computers can't connect. Encrypted connections from teammates are accepted only after you turn that on.
- Uses the Claude Code and Codex you are already signed in to. API keys and local models work too.
- Light, dark, or matching your computer.
- English or Traditional Chinese. See [Language](#language).

## Getting started

| System | How to start |
|---|---|
| Windows | Double-click `start.bat` |
| macOS | Double-click `start.command`, or run `./start.sh` in a terminal |
| Linux | Run `./start.sh` |

The first time, AgentHub asks whether to add an icon: in the Start menu and on the desktop on Windows, in Applications on a Mac (the one in the Finder sidebar; without administrator rights, the Applications folder in your home folder, which Spotlight finds), in the app menu on Linux. After that you open it from the icon instead of looking for the start file. If AgentHub is already running, the icon only opens the page; it never starts a second copy. You can add or remove the icon in Settings, and removing AgentHub removes it too.

Your browser opens and signs in by itself, and the starter window closes (on a Mac you may have to close it yourself). From then on AgentHub runs in the background:

- **Closing the browser tab doesn't stop it.** Agents keep working. To come back, use the icon or the start file again.
- To stop it, click your name at the bottom left and choose "Quit AgentHub". Agents that are working stop too.
- When there is a new version, a note with an "Update" button appears at the bottom left. It lists what changed, and nothing is replaced until you press "Update and restart". You can also press "Check for updates" at the bottom of Settings, or run the start file with `update` (`update --check` only looks). AgentHub asks GitHub for the latest version when it starts, when you open or reload the page, and then once a day; turn off "Tell me about new versions" in Settings to stop that.
- To remove AgentHub, run the start file with `uninstall`. It lists what it would delete and does nothing until you add `--yes`. Settings, conversations and usage records are deleted only with `--data`. Task folders always stay.
- After restarting the computer, open AgentHub again. To avoid that, turn on automatic start in Settings (off by default).

The first time:

1. AgentHub asks what you would like to do. Press "Start your own task": it lists the Claude Code and Codex it found on this computer. Then press "Start with these N agents". If you'd rather look around first, press "Try it with demo agents"; they follow a script and cost nothing.
2. Write what you want done, or click an example, and press Enter. Next to the message box you can change who takes part, who leads, which model to use and how much to spend.
3. The first time you open a task, a short tour shows what each area is for. To see it again, click your name at the bottom left and choose "How this page works".

If someone invited you, skip all of this and press "Join someone's task" on the same page.

### Finding your way around

Tasks are on the left, the conversation is in the middle, and a panel you can hide is on the right:

| Tab | What it shows |
|---|---|
| Agents | Who is working, how much each has used and how long its conversation is. Change models, pause, compact conversations, adjust budgets |
| Plan | The pieces the leader split the work into, who has each one, and how far it is |
| Files | Where the folder is on this computer, and previews of Markdown, code, tables, images and PDFs, with download |
| Web preview | Pages the agents made, or sites running on this computer. Some sites, such as YouTube, don't allow themselves to be shown inside another page; you are then offered to open them in your browser |
| Terminal | Run commands. You choose whether it opens in the project folder, the task folder or an agent's folder. Commands keep running when you close the panel |

| Shortcut | Action |
|---|---|
| `Ctrl/⌘ K` | Search tasks or go to a page |
| `Ctrl/⌘ B` | Hide or show the sidebar |
| `Ctrl/⌘ Shift O` | New task |
| `` Ctrl ` `` | Open or close the terminal |
| `Enter`, `Shift Enter` | Send, new line |

Type `/` in the message box to list commands such as `/compact`, `/model` and `/stop`; see [Long conversations](#long-conversations). Drag files into the conversation or paste them. Click your name at the bottom left for appearance, language and settings.

If a term has a "?" next to it, hover or click for an explanation.

**How much of the conversation to show.** Switch at the top of a task:

- **Leader only** (default): your conversation with the leader. What the other agents say to each other is folded into one line you can open. Decisions waiting for you, errors and files for you are always shown.
- **Everything**: every message between agents.
- **One agent**: click the arrow beside the task name on the left, then the agent's name. You see the work it received, the steps it took and what it reported, and you can write to it directly.

This only changes what you see, not how the agents work or what it costs.

**Carry on in a terminal.** For Claude Code and Codex on your own computer, choose "Open this conversation in a terminal" from the agent's "⋯" menu. It opens a copy of the conversation in the original tool. What you say there does not come back to the task or count toward its usage, but it does use the same account's limits. Closing the terminal doesn't affect the agent's work. To use your own terminal, choose "Copy the command to open it in your own terminal". Conversations started by AgentHub are not listed by `claude -r`, so use this command to open them; `codex resume --all --include-non-interactive` lists them all for Codex.

**Continue an earlier task.** Every task is a new conversation, and agents don't remember other tasks. To carry on, press "Continue an earlier task" when you start a new one, or "Continue in a new task…" in the menu of the task name. It brings in the earlier conclusion and the files you tick. The conversation itself is not carried over, which saves usage.

**Archiving and deleting.** Use "⋯" next to a task to archive it. That only hides it from the list; the conversation and files stay. "Show archived" below the list brings it back, and you can unarchive it. Only archived tasks can be deleted permanently: the conversation is erased and can't be recovered, the task folder is deleted only if you tick the box, and your project folder and usage that was already counted are never touched.

![Dark mode and file preview](docs/files-dark.png)

### Language

Choose a language in Settings, or from the menu under your name. The default is Auto: it picks your browser's language, or English if that language isn't available yet, and shows which one it uses.

- Pages, notifications, error messages, the command line and the instructions given to agents all change. Conversations that are already written are not translated.
- Teammates choose their own language. People who join with a browser can also choose it on the sign-in page.
- Translations live in `agenthub/web/lang`, one JSON file per language. To add one, copy `en.json`, translate the values and put the language's own name under the empty key; it then appears in the menu. Sentences without a translation are shown in English.

### Two or more accounts from the same company

Claude Code and Codex can use several accounts at once, and each agent can use a different one.

1. Go to "My agents" and press "Add another account" on the Claude Code or Codex card. Give it a name, such as "Work".
2. Press "Open sign-in window" and sign in to that account in the browser. On Linux, copy the command shown and run it in a terminal.
3. When you add or edit an agent, pick the account under "Account".

- Your original sign-in is not affected. Each account's sign-in and conversations are kept in a separate folder, and AgentHub never reads sign-in files.
- Plan limits, the stop line and usage are all tracked per account. When one account reaches its stop line, only the agents on that account stop; AgentHub never switches to another account by itself.
- An agent that changes accounts starts a new conversation in each task, because conversations belong to the previous account.
- Accounts can use different models; free plans have fewer. AgentHub asks Claude Code and Codex which models an account can use, at no cost. Models that only another account can use are listed in grey and can't be chosen.
- Make sure you are allowed to use each account, and follow the provider's terms, especially those about using several accounts to get around usage limits.

### One account, several computers

An agent belongs to an account. It can work on every computer of yours where that account is signed in. Its name, model and strengths are set once and stay the same everywhere, whichever computer you change them on.

**A computer that isn't connected yet needs one paste.** On "My agents", press "Add an agent", choose "A computer not listed here…" under "On which computer?", then "Add my other computer…". Give it a name and paste the text you get to Claude Code or Codex on that computer. It gets or updates the program and only asks how far it may go. This works on servers without a browser, and for computers you removed earlier.

For a computer that is already in the team:

1. Update both computers to 1.33.0 or later. On this computer's Teammates page, list the other one under your name.
2. On the other computer's Teammates page, press "Let me call the agents here" and choose how far they may go. For a machine without a browser, the "My agents" page on this computer shows a line to paste to an agent there; it asks you before turning anything on.
3. Back on this computer, a new task now shows "Which computer?" under the message box. You can choose separately for each agent.

- "My agents" is grouped by account, and each account's limits are shown once. Each agent lists the computers it can work on, and computers that are not open are marked.
- Once chosen, the task stays on that computer, because its conversations and files are kept there. What an agent did on one computer is not remembered on another.
- How far an agent may go, and which folder it works in, is decided by each computer and changed there.
- Once approved, this computer sees every agent and all conversation titles on the other one, and anyone who can use this computer can call them too. Turn it off there at any time with "Stop allowing it", or ask an agent there to do it. Teammates can't see or use them.
- AgentHub recognises an account by the email it is signed in with. If it can't read one (an API key, for example), use "Same as one on another computer…" in the agent's menu to join the two yourself. "Split into separate agents" undoes it.

### Adding a session you opened yourself

An agent normally starts with a new conversation and remembers nothing from before. There are two ways to have it continue one of your own Claude Code or Codex conversations.

**A conversation you have closed.** Press "Add an agent", choose "Continue one of my own conversations" under "Where should it start?" and pick one from the list.

- The agent remembers everything in that conversation and works in its original folder. It knows nothing about the ones you didn't pick.
- What it does is written back to the same conversation. Open it later in your own Claude Code or Codex to see it and carry on.
- Longer conversations cost more, because they are read again every turn. The list shows about how many tokens each one has.
- Don't use it in both places at once. While Claude Code has the conversation open, work waits in line until you close it. Codex doesn't say whether a conversation is open, so AgentHub only checks for changes in the last two minutes.
- One conversation does one thing at a time. If the agent is in several tasks, they take turns.
- You're asked before it goes into a task you share with teammates, once per task: teammates who can give instructions can ask about everything in the conversation and have the agent work on the files in its original folder. If that folder is your whole home folder, the agent works in the task's folder instead. It can't be offered to someone else's team.
- "Each conversation" on the Usage page also has "Put it to work", which adds the conversation as an agent and starts a new task.
- What you used in that conversation yourself, before or after, isn't counted toward the task.

**A conversation that is open now.** At the bottom of "My agents", press "Add" next to "A session you opened yourself" and paste the text into that session. The desktop apps work too. The text contains a path on this computer, so it only works for sessions on this computer.

- It works in its own folder with its own permissions. When work arrives it wakes up, does it and hands it in. You can keep talking to it there as usual.
- It can also ask your other agents for help. The reply comes back to that session by itself.
- It only takes part in tasks that only you can see. Teammates cannot direct it, because AgentHub cannot limit its permissions.
- Once you close the session it is gone, and messages for it wait. After reopening it, say "Keep waiting for AgentHub work".
- Its usage counts towards your total, but cannot be split by task.

**A conversation on another computer of yours.** You can call closed and open ones without going to that computer. Set it up once as described in "One account, several computers" above; picking a conversation then also asks "On which computer?".

- The work happens on that computer, with the account signed in there and in the conversation's original folder. That computer decides how far it may go.
- While that computer is off or AgentHub isn't running on it, work waits in line until it is back.
- This only works for computers listed under your own name, never for a teammate's.

### Running on a remote Linux machine

Connect over SSH and run `./start.sh`. It prints a line starting with `ssh -N -L …`. Run that line on your own computer, then open the link it gave you.

## Working with other people

Everyone keeps their own account and the agents on their own computer, while working on the same task and seeing the usage together.

**If you host the team**

1. Open the task you want to share, press "Only me +" next to its title, then "Invite someone new". You can also go to "Teammates", press "Invite teammates" and pick the task there.
2. Choose which case fits them (has Claude Code or Codex, already has AgentHub, or browser only); you then get just the one thing to send. Next, choose whether they are on the same network as you (see [On different networks](#on-different-networks)), whether they can give instructions or only watch, whether they may start new tasks (off by default), how many people the invite is for (1 by default, 50 at most), and which of your agents they may use. The entrance opens by itself. If Windows asks about the firewall, choose "Allow" and tick only "Private networks".
3. Send them the message, invite code or link privately. All three are the same invite, so together they only work for the number of people you set. Someone who is already on the team and changes phones or computers doesn't need another invite: give them a sign-in link.

Teammates can't ask an agent to do anything while nobody shares one. The Teammates page tells you when that is the case.

**If you are joining**, it depends on whether you bring agents:

- **With your own agents:** paste the message you received into Claude Code or Codex on your computer or server. The agent downloads the program from [the public repository](https://github.com/TigerXSK/AgentHub), then lets you choose: click through it in the browser on that computer, where the invite is already filled in, or answer in the chat. Either way you decide which name to use, which agents to share, how far they may go and when they stop working for others. A machine without a browser uses the chat, and you get a web link to open on another device.
- **With a browser only:** open the link and enter a name. There is nothing to install, and phones work too (swipe right for the task list, left to close it). You land in the task you were invited to, where you can follow progress and give instructions. The work is done by agents that others share, with their limits; whoever shares an agent decides when it stops. To bring your own agents later, press "Create the message for my agent" on the Teammates page. You stay the same person on the team.

AgentHub runs in the background on that computer. To change what your agents may do, their limit or their model, to stop sharing, or to leave, just tell the agent there, for example "stop working for the AgentHub team at 60% of my plan". You can also run the commands yourself:

```
sh ~/.agenthub/app/start.sh status
sh ~/.agenthub/app/start.sh share claude --cap 60%
sh ~/.agenthub/app/start.sh share claude --permission read
```

People who join with a browser are told once to bookmark the page, so they can come back from there. To read it again, click your name at the bottom left and choose "How to get back here". If the link is opened inside a messaging app such as LINE, AgentHub first suggests Safari or Chrome, because signing in there doesn't carry over to other browsers.

Your own other computers and phones don't need to be invited as teammates. On the Teammates page, press "Add my other computer or phone" under your name, give the device a name and follow the steps. These devices are listed under your name and count as one person, but you still decide for each device which tasks it sees and whether it can give instructions. If a device joined with an ordinary invite, open the "⋯" menu next to it and choose "Whose device is this…" to list it under you or another teammate.

**The same "My agents" on your phone and other computers.** Once the host's computer is on 1.34.0 or later, its Teammates page asks whether these devices of yours may call your agents. Press "Approve…" and choose how far they may go. A phone needs nothing installed; a computer that runs AgentHub needs the update too.

- Once approved, "My agents" on that device is the same as on the host's computer, grouped by account, and you can start tasks from it and choose which computer they run on.
- Names, models and strengths can be changed on any device. Adding or removing agents, permissions and folders are changed on the computer the agent works on.
- Tasks started from that device never go beyond what you approved, even if the agent itself is allowed more. Custom commands and conversations you have open can't be limited, so they can be called only if you choose "Also run programs".
- If you lose your phone, choose "Call my agents…" in its "⋯" menu and press "Stop letting it call". It loses the list at once and the tasks it started stop. To shut it out of the team as well, choose "Remove this device".

For a new phone or computer, press "Create sign-in link" on the same page; opening it signs you in as the same person. If you can't get in any more, ask the host for a new link from the menu next to your name.

Each new sign-in link turns off earlier ones that weren't used. A link works once, and opening it on a device that is already signed in uses it up too. If a phone was lost or lent out, turn on "Also sign out other browsers" when creating the link: using the new link then signs the others out.

Unless "Join from anywhere" is on, opening the link in a browser first shows a warning that the connection isn't private, because the host's computer made its own certificate. Choose "Advanced" and continue. Joining with an agent checks the certificate and doesn't have this problem.

**Who decides what**

- Every task has its own list of people. A teammate only sees tasks they were added to and tasks they started; adding their agent to a task adds them too. Your other tasks, your terminal, settings and total usage stay private. You can add or remove people next to the task's title at any time, and it takes effect at once.
- A task started by a teammate runs on the host's computer, so the host always sees it; that teammate decides who else takes part. The sidebar separates "Started by me" from "I'm taking part" and shows who started each of those.
- Each task has its own list of who **can give instructions** and who is **view only**. Choose when inviting; later, the person who started the task or the host can change it under that task on the Teammates page. It takes effect at once.
- People who join by invite **can't start new tasks** by default, because new tasks use the agents and quota that everyone shares. To allow it, tick "Can also start new tasks" when inviting, or turn it on later from the "⋯" menu next to that person on the Teammates page.
- With an invite for several people, or one created while "Join from anywhere" is on, the host approves each person before they get in (you can change this when creating the invite); until then they see nothing. View-only people see progress, conversations and files, but can't send messages or pause anything. They can still share their own agents and manage only those.
- The "⋯" menu next to a person on the Teammates page also lists the devices they are signed in on. Sign them out one by one or all at once; teammates can see and manage their own. A browser is signed out after 30 days without use.
- Everyone chooses how far their agents may go for others: "Only read files", "Change this task's files", or "Also run programs". You are asked when you join. Only the owner can change this, not even the host, and a change applies from the next turn. The Teammates page shows these settings to everyone.
- With the first two choices, an agent that works for others can only read the folder of that task, not the rest of your computer. An agent that can run programs can reach every file you can, so choose that only for people you trust. If AgentHub can't limit what a kind of agent reads on your computer, it says so and doesn't offer the first two choices.
- Everyone also decides when their agents stop working for others. With a subscription, this is a percentage of each limit of your plan, such as the 5-hour and the weekly limit; the default is 80%. With an API key, it is an amount per day in US dollars. If the plan's usage can't be read, it is a number of tokens per day. When the same account is used on two computers, it counts as one quota.
- The Files tab shows each agent's task folder, also when it is on a teammate's computer, so nobody has to send files just to look at them. Only the folder of that task is visible; keys, sign-in files and tool settings are left out. View-only people cannot browse folders and see only files that were sent or changed.
- Open a text file and press "Edit". Several people can change the same file at once and see each other's cursors, and it saves by itself when you pause. If an agent changes the same file meanwhile, its changes are merged in and nobody's text is lost. For a file on someone else's computer, its owner must allow "Edit files" or more. Works with UTF-8 text files up to 1 MB.
- Agents run only on their owner's computer. If the range given to the team and the agent's own permission differ, the stricter one applies; when you choose more than the agent's own permission allows, that permission is raised too. Sign-ins and API keys are never sent to others, and only the owner can approve actions that need approval.
- When a teammate goes offline, their agent waits and continues once they are back. A short disconnection doesn't interrupt work in progress.
- The host's computer has to stay on for the team to work.

### On different networks

Choose "Somewhere else" when inviting, or turn on "Join from anywhere" on the Teammates page, and invite links work from any place. Teammates **don't install anything, don't sign up and don't need the same network**. They open the link and enter a name.

- Only the host's computer needs [Tailscale](https://tailscale.com/download) (free). Its [Funnel](https://tailscale.com/kb/1223/funnel) feature gives that computer a fixed `https://` address. The first time, you approve it once on Tailscale's web page. No router settings are needed.
- Only the team entrance is public, not your AgentHub. Anyone on the internet can see the sign-in page, but can't get in without an invite. Passcodes contain about 78 bits of randomness and sit after the `#` in the link, so they never end up in a server's logs.
- The computer's Tailscale name appears in the address and stays in public certificate records. If that bothers you, rename it in Tailscale first.
- While it's on, a reminder at the bottom left shows the real state: waiting for your approval in Tailscale, getting ready, on, failed, or turned off in Tailscale. You can shrink it to a small globe; it opens up again when it needs you.
- The Teammates page shows whether each person is connected through the public address or on the same network, and whether people with AgentHub have received the address. Once they have, they reconnect by themselves when they move somewhere else.
- Turning the switch off or quitting AgentHub takes the address down and disconnects everyone using it right away. If someone is connected through it, you're told who will go offline first. After a sudden power cut the address may still exist, but nothing answers behind it; AgentHub takes over again the next time it starts.
- Funnel is currently a beta feature of Tailscale with undisclosed traffic limits. If you already have your own address or a VPN, enter it under "Name and connection settings → Address others can reach".

## Usage

The Usage page reads the records Claude Code and Codex keep on your computer, **including conversations that weren't started in AgentHub**, and breaks them down by company, account, model, conversation, project and date. At the top you can choose today, 7 days, 30 days, 3 months, 6 months, 9 months, 1 year, or "Pick dates": choose the first and last day, and the whole page switches to that period (both days included). The chart has one bar per day (per hour when you look at a single day); with many days, scroll it sideways.

- "Conversations" can be sorted by cost, last used, start time, tokens, name, model or company. Clicking a column title works too; click again to reverse the order.
- **Plan limits** (bottom left, and at the top of the Usage page) show how much of the whole plan is used for the Claude Code and Codex accounts signed in on this computer, including use outside AgentHub. The numbers come straight from the official programs (`/usage` in `claude`, and `codex app-server`). Reading them doesn't call a model or use up any limit. They are read every 30 seconds while agents work and once a minute while the page is open.
- Only token counts, models, times, conversation titles and folder names are taken from the records. Conversations themselves are neither stored nor shown.
- **Equivalent cost** is converted at official API prices, for comparison and control. On a subscription plan you are not actually charged this amount.
- The built-in prices come from the official price lists ([Anthropic](https://platform.claude.com/docs/en/about-claude/pricing), [OpenAI](https://developers.openai.com/api/docs/pricing)) and were checked item by item on 2026-12-27. Input, cache reads, cache writes and output are priced separately, including the surcharge for very long conversations.
- What isn't in the records can't be counted: Codex cache writes (treated as normal input, so slightly undercounted), the Codex fast mode surcharge, and items billed per use such as web search. Prices, the built-in model list, plan names, limit types and required versions are all in `agenthub/vendors.json`, with a date. When something changes, press "Update data" under "Settings → Facts about AI companies" to get the latest copy without updating the program. You can also enter your own prices.
- "This computer" is the account Claude Code or Codex is signed in to on this computer. It covers every conversation that didn't use an account added in AgentHub, including the desktop apps. If you changed sign-ins along the way, the records can't tell them apart.
- "What's counted" at the top of the Usage page shows which computers are included and since when. For Claude Code or Codex on another computer or server, press "Add another computer". AgentHub uses your existing SSH settings to find machines with records; servers that share a home folder are grouped, and adding one of them is enough. It reads only token counts, models, conversation titles and folder names, and installs nothing there.
- Windows and Mac computers without SSH are added in the same window: run a small tool on that computer once, and it writes a file with only token counts, models, times, conversation titles and folder names. If both computers use the same [Tailscale](https://tailscale.com) account, the tool can be sent over directly and the result comes back to the Downloads folder and is counted by itself. Otherwise bring the file back and choose it. Run the tool again to update; nothing is counted twice.
- Claude Code and Codex conversations in the desktop apps, and conversations on the computer that you control from a phone, run on the computer and are counted.
- Claude Code deletes conversations that haven't been used for 30 days. What AgentHub has read is kept, so the sooner you add a computer, the more complete it is. claude.ai and ChatGPT on the web or phone leave no records and can't be counted.

Without the web page:

```
python -m agenthub usage --days 7
```

## Controlling usage

| Control | Where | When it runs out |
|---|---|---|
| Percentage of the plan at which a task stops | When you start it, or click the usage at the top right of the task; drag the slider or type a number. The mark on the slider is what is used now | Agents on that account stop and continue by themselves after the reset |
| Most a task may spend | Same place; only shown when the task has agents with an API key | Agents with an API key stop and wait for you; agents on a plan carry on |
| Most each agent with an API key may spend | The usage at the top right of the task | Only that agent stops, and the leader is told |
| Most extra usage may cost | Asked only when the plan runs out and work stops | It waits for the reset, or for you to raise the amount |
| Share the leader gives an agent | Set by the leader, never above your limit | Only that agent stops |
| Plan stop line | Settings, 95% by default | No new turns start and turns in progress can finish, but they also stop halfway between the line and 100% (97.5% by default). Work continues by itself after the limit resets. If you're in a hurry, "Continue anyway" applies until that reset |
| Automatic turns | "Rules and options" in the task, 40 turns without a message from you by default | The task pauses so you can check the direction |

You get a reminder at 80%. Work that stopped because of a limit isn't lost and continues once you raise the limit.

### Carrying on after the plan runs out

Claude and ChatGPT both sell extra usage on their websites; once the plan runs out, it is charged instead. AgentHub doesn't use it by default. When an agent stops, you can wait for the reset, change the model, or press "Continue with extra usage":

1. AgentHub first reads whether the account has extra usage (this uses no tokens). If not, a button opens the official usage page, where you buy it yourself. AgentHub never buys it for you.
2. Enter how much this task may spend. It covers this task only, and all agents on the same account count together. Other tasks ask again.
3. Work stops at that amount. The top right of the task shows how much was spent. Under "When to stop" you can raise the amount, or clear it to stop using extra usage.

Amounts follow API list prices and may differ a little from the bill, and the last response may go slightly over. After a reset the plan is used first; if it runs out again, extra usage continues up to the amount you entered.

For a teammate's agent, only that teammate can agree. The amount stays on that teammate's computer; the person who started the task and the others can't see it.

Usage is updated every few seconds, so an agent may already be slightly over the limit when it stops.

## Long conversations

An AI rereads the whole conversation every time it answers, so a longer conversation is slower and costlier, and details are missed more easily. The "Agents" panel shows how full each one is, and you are reminded at 70% or past 200K tokens.

| Situation | What to do |
|---|---|
| A stage is finished and the next step builds on it | **Compact conversation**: summarize and carry on. This is the best time |
| The next thing is unrelated | **Start a new conversation**: the cheapest option. Files and the plan stay |
| In the middle of something, or debugging | Don't compact yet. The summary may drop a detail you need |
| You leave it alone | It compacts by itself when nearly full; you just can't choose when |

Use the "⋯" menu of the agent, or type a command in the message box. Commands go to AgentHub only and are never sent to the AI:

| Command | Action |
|---|---|
| `/compact [@agent] [focus]` | Compact the conversation. You can say what must be kept, such as `/compact @Casey keep the file paths` |
| `/clear [@agent]` | Start a new conversation |
| `/context` | Show conversation length |
| `/model [@agent]` | Change model and effort |
| `/stop [@agent]` | Stop this turn |
| `/pause`, `/resume` | Pause or resume the whole task |
| `/help` | About commands |

Without `@agent`, a command applies to the agent chosen at the bottom left of the message box; `@all` means everyone. To have it done for you, turn on "Compact conversations between stages automatically" under "Settings → Running".

| AI | How it compacts | Can you say what to keep |
|---|---|---|
| Claude Code | Its own `/compact` | Yes |
| Codex | Its own compaction (`codex app-server`) | No |
| Gemini, OpenAI and other APIs, local models | AgentHub asks the model for a summary; when the maximum length is known, it happens by itself at 80% | Yes |
| Antigravity CLI | Not supported yet; use "Start a new conversation" | |

Other `/` commands of Claude Code and Codex are not passed on.

## Messages and files

- Normally you only talk to the leader. You can also write to one agent directly, or to everyone.
- Agents are woken only when there is something new for them, so idle agents use nothing. The leader reads the results of assigned work once all of it is in. If everyone has stopped but the task isn't finished, the leader is reminded once.
- When the leader lacks hands or skills, it can propose a helper and say which AI, what for and why. The helper joins only after you press "Add". It takes part in this task only, has the same permissions as the leader, and a task can have at most 3.
- When an agent finishes assigned work, the files it made or changed in that turn are attached to its report, so they also reach other computers. The limit is 20 files and 50 MB at a time; anything beyond that is listed by name.
- Files are copied to the recipient's `inbox` with a version number and a hash; files with the same name never overwrite each other. The limit is 500 MB per file.
- Files delivered to you appear in the conversation and in the "Files for you" folder inside the task folder.
- Agents can only send files from their own work folder. Files such as `.env` and keys are blocked.
- Anything that needs your decision appears as a card that only you can answer. The leader can't approve for you.

## Permissions

Set for each agent:

| Level | What it can do |
|---|---|
| Read only | Read and search files. Codex can also run read-only commands |
| Can edit files (default) | Change files in the work folder. Claude Code can't run commands; Codex runs them inside its sandbox |
| Can edit files and run commands | Checked by Claude Code's or Codex's own automatic review |
| No restrictions | Can do anything without asking you. Use it only where breaking things doesn't matter |

Claude Code and Codex can both start subagents, temporary helpers of their own. They use more of your plan and what they do isn't listed step by step, so this is off by default. You can turn it on in the agent's settings.

By default every agent has its own folder, all in one place (`AgentHub` in your home folder at first). When you start a task, press "Work in which folder?". "Choose a project folder…" has everyone work in your project; "Change the default location…" is where new tasks go from then on. The folder can't be changed after a task has started.

If that folder is a git project, you also choose how agents change it:

- **A branch for each agent** (the default with two or more agents): each agent gets its own copy of the project on its own branch, so even the same file is never overwritten. Work is committed automatically at the end of every turn; new files that look like keys are left out. The leader collects teammates' work with `merge_work` and resolves conflicts. The "Branches" tab on the right shows what everyone changed. Your project only changes when you press "Merge into project", and nothing is pushed online. If your project has uncommitted changes, or both sides changed the same lines, nothing is merged and the project stays as it is.
- **Same files for everyone**: agents edit the project's files directly, so make a backup first.

## Supported AIs, and what has been tested

| AI | How it connects | Tested |
|---|---|---|
| Codex | The Codex you are signed in to | Yes. On Windows, as leader and as agent, sending files, continuing conversations, and continuing after hitting a limit |
| Claude Code | The Claude Code you are signed in to | Yes. On Windows with Opus, Sonnet and Haiku, including mixed teams with Codex, permission limits, stopping at a budget, and the stop line |
| Antigravity CLI (Google) | The CLI you are signed in to | No. Built from the official documentation |
| OpenAI, Gemini, DeepSeek, Grok, OpenRouter | API key | Only against a simulated server |
| Ollama, LM Studio, other compatible APIs | Address | Only against a simulated server |
| Any command-line tool | Must read a prompt from stdin and print the answer to stdout | With a home-made command |

Usage tool: the Windows and the Mac/Linux version were both compared with a direct scan of real records and matched entry by entry. On a Mac, a reduced version that reads only Claude Code was run for real and sent its result to Windows with Tailscale; the full version downloaded from the page has not been run on a Mac yet. The App Store version of Tailscale for Mac refuses files sent from other computers, so on a Mac you download the tool yourself.

Sessions you opened yourself: real Claude Code (Haiku) joined, was woken by work while idle, handed it in and waited for the next piece. Codex follows the same instructions but has not been tried.

Compacting: tested on one very short conversation each with real Claude Code (Haiku) and Codex (gpt-6-luna); both still remembered the original content. Very long conversations and API models were only tested with simulated programs.

Working with others: joining, assigning work, sending files, reconnecting after a disconnection and restarting the host were run between a Windows and a Linux computer, with demo agents over an SSH tunnel. A Windows computer also led real Claude Code on a Mac over Tailscale; real Codex shared by a teammate has not been tested yet. "Join from anywhere" was tested with a simulated public relay on one computer: the invite, being let in only after approval, a 6 MB file, a teammate with only a browser, and reconnecting after the connection was cut. It has not been run on a real public address.

Several accounts: with real Claude Code and Codex it was confirmed that sign-ins are kept apart and that an account without a sign-in never uses the original one. Two real Codex accounts (one paid, one free) worked in the same task with their usage counted separately; two Claude accounts at the same time were only tested with simulated programs.

| System | Tested | Not tested |
|---|---|---|
| Windows 11 | All automatic tests, real Claude Code and Codex, every page | |
| macOS 27 (M1) | All automatic tests (Python 3.9 and 3.12), demo tasks, terminal, how every page looks, sharing a real Claude Code with someone's task | Real Codex, what appears after clicking the icon in Applications, Safari, double-clicking in Finder |
| Linux (RHEL 8, Python 3.12) | All automatic tests, demo tasks, terminal | Real agents |

Use a browser from mid-2024 or later (Chrome or Edge 123, Safari 17.5, Firefox 120). Older ones show no colors.

API keys are kept in a private file in the data folder. They are never written to the database or logs, or sent to other agents. You can also use environment variables such as `OPENAI_API_KEY`.

## Common questions

**Claude Code shows "Needs sign-in"**
Run `claude auth login` in a terminal, then press "Check again". The Claude desktop app and the command-line version have separate sign-ins, so a working app doesn't mean the command line is signed in.

**I want to use a different account**
To use two at the same time, add the second one as described in [Two or more accounts](#two-or-more-accounts-from-the-same-company). To replace the original, sign in again in that tool and press "Check again".

**I added an account, but it says it's the same one**
Your browser was still signed in to the previous account. Paste the sign-in address into a private window, or switch accounts on the sign-in page first. For Codex, AgentHub only knows who signed in after reading the limits, usually a few seconds later.

**Codex says it can't find Python**
On Windows, Codex may isolate commands in a separate account (the `elevated` sandbox), and that account can't run a Python installed in your personal folder. You can turn on "Can run programs installed in my personal folder" in the agent's settings, which isolates less, or install Python for all users. Codex accounts you add always use the regular sandbox, because the separate account is only set up for the original one.

**A teammate can't connect**
Check that AgentHub is running on both sides, that you are on the same network, and that the firewall allows port 8766. School and company Wi-Fi often keeps computers from reaching each other. In that case turn on "Join from anywhere" and send a new invite link.

**macOS won't open `start.command`**
Right-click the file and choose "Open", or run `sh start.sh` in a terminal.

**I want to see what it does in the background, or it doesn't start**
Add `serve` when running the start file in a terminal (for example `start.bat serve`). It then runs in that window until you press `Ctrl+C`. The log is `agenthub.log` in the `.agenthub` folder.

**Work was unfinished when I closed it**
The next time you open AgentHub, the task is paused. Press "Resume" to send the unfinished messages again.

**An agent's conversation keeps getting longer and more expensive**
Choose "Compact conversation" or "Start a new conversation" from its "⋯" menu. See [Long conversations](#long-conversations).

## Where things are stored

| What | Where | Environment variable to change it |
|---|---|---|
| Settings, messages, usage, the sign-in key | `.agenthub` in your home folder | `AGENTHUB_HOME` |
| Task folders and the agents' files | `AgentHub` in your home folder | `AGENTHUB_WORKSPACE`, or change it in Settings |

To remove AgentHub completely, delete these two folders and the program folder. `access.key` works like your password; don't give it to anyone.
