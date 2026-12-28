// 任務畫面：中間是對話，下方輸入框選對象和模型，右側面板看 agent、任務、檔案、瀏覽器、終端機。
import { canDo } from "./range.js";
import { h, fill, refill, add, api, localApi, SPACE, act, url, icon, avatar, agentColor, brand, stopPick, stopHint, GAP, markdown, money, num, bytes, clock, when, ago, day, dur, effortName, modelName, button, dialog,
  confirmBox, menu, field, moneyInput, modelPop, meter, toggle, empty, toast, command, copyText, help, onBack, withHelp } from "./ui.js";
import { S, SPACE_HOME, active, agentOf, canManage, archiveMission, deleteMission, go, mayOpen, modelsOf, ownerName, personOf, providerOf, refresh, renameMission, rootOf, shared, talkOf, title as setTitle, watching, winName } from "./app.js";
import { accountDialog, accountName, accountOf, loginCommand, withAccount } from "./accounts.js";
import { addDialog } from "./roster.js";
import { composer as inputBox, touch } from "./composer.js";
import { CONTEXT, askCompact, commandHelp, fullness, longness, parseCommand, whom } from "./compact.js";
import { branchPane } from "./branches.js";
import { filesPane, termPane, webPane } from "./panel.js";
import { mustRestart } from "./power.js";
import { agentBar, brief, hush, lensBar, stepList, wide } from "./lens.js";
import { readNow, taskQuota, taskTight, usedNow } from "./quota.js";
import { tour } from "./home.js";
import { alone, mates, whoDialog, whoText } from "./members.js";
import { openInvite } from "./people.js";
import { LANG, tr } from "./words.js";

const TASK = { todo: [tr("待開始"), ""], doing: [tr("進行中"), ""], blocked: [tr("卡住"), "bad"], review: [tr("待驗收"), "warn"], done: [tr("完成"), "good"], cancelled: [tr("取消"), ""] };
const STATUS = { queued: [tr("排隊中"), "clock"], delivered: [tr("已送達"), "check"], read: [tr("處理中"), "clock"], done: [tr("已處理"), "check"], failed: [tr("沒有完成"), "alert"], stopped: [tr("已停止"), "stop"], held: [tr("暫停，等待繼續"), "pause"] };
const TABS = (split) => [["members", tr("agent"), "team"], ["tasks", tr("分工"), "list"], ["files", tr("檔案"), "folder"], S.me.host && split && ["branches", tr("分支"), "branch"], S.me.host && ["web", tr("預覽網頁"), "globe"], S.me.host && ["term", tr("終端機"), "term"]].filter(Boolean);
export const face = (name, size = "s") => h("span", { class: "face " + size, "aria-hidden": "true" }, [...(name || "?")][0].toUpperCase());

/** who：只看這個 agent 的對話，直接和他說話。 */
export function missionView(id, who = "") {
  let d = null, limit = 200, to = null, closed = false, busy = false, again = false, box = null;
  const solo1 = !!who;
  let first = true;
  const shown = new Set();             // 展開的往來
  let tab = TABS(true).some((x) => x[0] === localStorage.panelTab) ? localStorage.panelTab : "members", open = localStorage.panel !== "0" && innerWidth > 1000;
  const live = {};
  const head = h("div", { class: "m-head" }), log = h("div", { class: "log", tabindex: 0, role: "log", "aria-label": tr("對話") });
  const notices = h("div"), typing = h("div"), hint = h("div", { class: "hint" });
  const jump = button(tr("跳到最新"), () => { log.scrollTo({ top: log.scrollHeight, behavior: "smooth" }); }, { class: "jump tiny", icon: "down", size: 14 });
  jump.hidden = true;
  const lens = h("div", { class: "lens" });
  const chat = h("div", { class: "chat" }, lens, log, h("div", { class: "dock" }, jump, notices, typing, hint));
  const panel = h("aside", { class: "panel", "aria-label": tr("右側面板") });
  const root = h("div", { class: "mission" }, head, chat, panel);
  const lensTip = () => [() => lens.querySelector(".segments"), tr("對話要看多少，你決定"), tr("「只看 leader」只顯示你和 leader 的對話，其他 agent 的往來收成一行，按一下展開。「看全部」會列出每一則。想單獨看某個 agent，在左邊的任務名稱旁按箭頭，再按他的名字。")];
  const steps = () => who ? [] : [[log, tr("全部過程都在這裡"), tr("leader 會把工作分給其他 agent，做完再回報給你。")], lensTip(),
    mayAct() && !d.mission.archived && [() => box?.el, tr("隨時可以插話"), tr("想改方向或補資料，直接在這裡打字。需要你決定的事，也會出現在這個位置。")],
    [() => head.querySelector(".budget"), tr("用了多少"), tr("這個任務用掉的 token，和訂閱額度現在用到幾 %。按一下可以設定用到多少就停。")],
    [() => head.querySelector(".views"), tr("進度和檔案"), tr("按這裡打開或收起右邊：每個 agent 在做什麼、分工，還有做好的檔案。")]];
  const view = { el: root, title: "", tour: () => (d ? steps() : []), on, key, close: () => { closed = true; unback?.(); fit.disconnect(); keep.disconnect(); clearInterval(tick); for (const p of Object.values(panes)) p.close?.(); } };
  const mem = (x) => d.members.find((m) => m.agent_id === x) || { name: x === "user" ? tr("你") : x === "system" ? tr("指揮台") : agentOf(x)?.name || tr("已離開的 agent"), color: agentOf(x)?.color };
  const nearEnd = () => log.scrollHeight - log.scrollTop - log.clientHeight < 90;
  const boss = () => canManage(d.mission);           // 能改預算、leader、規則的人
  const mayAct = () => !watching(d?.mission);         // 唯讀的人只能看，和管自己的 agent
  const mayEdit = (x) => boss() || (x.owner || "") === S.me.id;
  const ofWhom = (x) => (shared() && x.owner !== undefined ? tr("{0}的", ownerName(x.owner)) : "");
  let atEnd = true;
  log.addEventListener("scroll", () => { jump.hidden = atEnd = nearEnd(); });
  /** 輸入框變高、手機跳出鍵盤時對話區會變矮：原本在看最新的，就繼續停在最新。 */
  const keep = new ResizeObserver(() => { if (atEnd && !first) log.scrollTop = log.scrollHeight; });
  keep.observe(log);

  // ---- 資料 ----
  async function load() {
    if (busy) { again = true; return; }
    busy = true;
    try {
      const x = await api("GET", "missions/" + id + "?limit=" + limit + (who ? "&agent=" + who : ""));
      if (who && !x.members.some((m) => m.agent_id === who)) return go("#/m/" + id);
      if (closed) return;
      d = x;
      draw();
    } catch (e) {
      if (!closed && (!d || e.message === tr("找不到這個任務"))) fill(root, h("div", { class: "center", style: { "grid-column": "1/-1", "grid-row": "1/-1" } }, empty(tr("打不開這個任務"), e.message, button(tr("回到新任務"), () => go("#/new")))));
    } finally {
      busy = false;
      if (again && !closed) { again = false; setTimeout(load, 120); }
    }
  }
  function on(e) {
    if (e.t === "mission" && e.id === id || e.t === "reconnect" || e.t === "boot" || e.t === "usage" && d?.quota?.length) load();
    if (e.t === "doc" && e.id === id || e.t === "reconnect") panes.files.on(e);
    if (e.t === "live" && e.id === id) {
      live[e.agent] = e.text;
      const el = log.querySelector('[data-live="' + e.agent + '"]');
      if (el) { const stick = nearEnd(); el.textContent = tail(e.text); if (stick) log.scrollTop = log.scrollHeight; }
    }
  }
  function key(e, k) {
    if (k === "`" && S.me.host) { e.preventDefault(); if (open && tab === "term") toggleOpen(false); else { show("term"); panes.term.openFirst(); panes.term.focus(); } }
  }
  const tail = (t) => (t || "").replace(/\s+/g, " ").slice(-160);
  const tick = setInterval(() => {
    for (const el of root.querySelectorAll("[data-since]")) el.textContent = dur(Date.now() / 1000 - Number(el.dataset.since));
  }, 1000);
  /** 內容沒變就不重畫，避免打斷使用者正在操作的元件。 */
  function part(el, key, make) {
    const sig = JSON.stringify(key);
    if (el._sig === sig) return;
    el._sig = sig;
    refill(el, make());
  }
  const patch = (body) => api("PATCH", "missions/" + id, body);
  const patchMember = (aid, body) => api("PATCH", "members/" + id + "/" + aid, body);

  function draw() {
    const m = d.mission, stick = first || nearEnd();
    view.title = m.title;
    setTitle(m.title);
    drawHead(); drawLens(); drawLog(); drawNotices(); drawInput(); drawPanel();
    if (stick) log.scrollTop = log.scrollHeight;     // 下方出現卡片時對話區會變矮，要重新貼底
    jump.hidden = nearEnd();
    if (first) {
      first = false;
      if (!touch) box?.area.focus({ preventScroll: true });
      const tips = who ? [] : !localStorage.toured ? steps() : !localStorage.sawLens && d.members.length > 1 ? [lensTip()] : [];
      if (tips.length) setTimeout(() => { if (!closed) tour(tips, () => { localStorage.toured = 1; if (d.members.length > 1) localStorage.sawLens = 1; }); }, 500);      // 第一次打開任務
    }
  }

  // ---- 標題列 ----
  function drawHead() {
    const m = d.mission, running = d.members.filter((x) => x.state === "running").length;
    part(head, [m.title, m.status, m.spent, m.tokens, taskTight(d.quota), priced(), m.budget_usd, extra(), m.archived, m.people, m.readers, running, open, tab, boss(), d.tasks.length, d.files.length, shared()], () => [
      h("div", { class: "m-title" }, h("h1", {}, h("button", { type: "button", class: "bare", title: m.title, "aria-haspopup": "menu", onclick: (e) => more(e.currentTarget) }, h("span", { class: "clip" }, m.title), icon("down", 14))),
        m.archived ? h("span", { class: "tag" }, tr("已封存")) : m.status === "paused" ? h("span", { class: "tag warn" }, icon("pause", 13), tr("已暫停")) : running ? h("span", { class: "tag good" }, h("span", { class: "pulse" }), tr("{0} 個工作中", running)) : null,
        h("button", { type: "button", class: "tag word with", title: tr("誰可以參加這個任務"), "aria-haspopup": "dialog", onclick: withWhom }, icon(alone(m.people) ? "lock" : "people", 13), whoText(m.people).replace(/^./, (c) => c.toUpperCase()), boss() && icon("plus", 13))),
      spendButton(),
      h("div", { class: "views", role: "group", "aria-label": tr("右側面板") }, h("button", { type: "button", class: "bare", "aria-pressed": String(open), "aria-label": tr("右側面板"), title: open ? tr("收起右側面板") : tr("打開右側面板：{0}", TABS(m.split).map((x) => x[1]).join(tr("、"))), onclick: () => toggleOpen(!open) }, h("span", { style: { transform: "scaleX(-1)", display: "grid" } }, icon("side", 20)))),
    ]);
  }

  /** 有按量付費的 agent，或自己設了金額上限時，才顯示金額；訂閱的看 token 和額度百分比。 */
  const priced = () => d.members.some((x) => x.billed || x.cap !== null);
  /** 這個任務的加購額度：{cap, used}。在別人的團隊裡時，看的是自己電腦上替自己的 agent 記的。 */
  const extra = () => { if (S.me.host) return d.mission.extra_cap || d.mission.extra_used > 0 ? { cap: d.mission.extra_cap, used: d.mission.extra_used } : null; const x = S.teams.find((t) => t.id === SPACE)?.extra?.[id]; return x ? { cap: x.usd, used: x.used } : null; };
  function spendButton() {
    const m = d.mission, l = taskTight(d.quota);
    return h("button", { type: "button", class: "budget" + (l || priced() ? " more" : ""), title: tr("這個任務用了多少。按一下可以設定用到多少就停"), onclick: allocate },
      h("span", { class: "tok num" }, tr("{0} tokens", num(m.tokens.reduce((a, b) => a + b, 0)))),
      l && h("span", { class: "win" }, h("span", { class: "muted" }, winName(l.win)), h("span", { class: "num" }, Math.round(l.used) + "%"), meter(l.used / l.line, { warn: Math.max(.5, (l.line - 10) / l.line), color: brand(l.source), label: tr("{0}額度已用", winName(l.win)) })),
      extra() && h("span", { class: "usd extra" }, h("span", {}, tr("加購")), h("span", { class: "num" }, money(extra().used) + (extra().cap ? " / " + money(extra().cap) : ""))),
      priced() && h("span", { class: "usd" }, h("span", { class: "num" }, money(m.spent)), m.budget_usd !== null && h("span", { class: "muted" }, "/ " + money(m.budget_usd)), m.budget_usd !== null && meter(m.budget_usd ? m.spent / m.budget_usd : 1, { label: tr("任務預算已用") })));
  }

  function more(btn) {
    const m = d.mission, ok = boss();
    menu(btn, [
      mayOpen() && { label: tr("開新任務接著做…"), note: tr("帶入這個任務的結論和檔案"), icon: "send", onclick: () => { sessionStorage.carry = id; go("#/new"); } },
      { label: tr("規則與選項"), icon: "gear", onclick: options },
      { label: tr("用到多少就停…"), icon: "gauge", onclick: allocate },
      S.me.host && null,
      S.me.host && { label: tr("打開任務資料夾"), note: m.dir, icon: "folder", onclick: () => act(null, () => api("POST", "missions/" + id + "/reveal")) },
      S.me.host && m.project_dir && { label: tr("打開專案資料夾"), note: m.project_dir, icon: "folder", onclick: () => act(null, () => api("POST", "missions/" + id + "/reveal", { project: true })) },
      ok && { label: S.me.host ? tr("邀請組員、誰可以參加…") : tr("誰可以參加…"), icon: "people", onclick: withWhom },
      ok && null,
      ok && { label: tr("改名稱"), icon: "edit", onclick: () => renameMission(m) },
      ok && (m.archived ? { label: tr("取消封存"), icon: "refresh", onclick: () => act(null, () => patch({ archived: false })) } : { label: tr("封存"), note: tr("從清單收起來，不會刪除"), icon: "box", onclick: () => archiveMission(m) }),
      m.archived && S.me.host && { label: tr("永久刪除…"), note: tr("清掉對話，無法復原"), icon: "trash", danger: true, onclick: () => deleteMission(m) },
    ].filter((x) => x !== false && x !== undefined));
  }

  /** 誰可以參加：還沒有組員就直接邀請。 */
  function withWhom() {
    const m = d.mission, invite = S.me.host ? () => openInvite(m) : null;
    if (invite && !mates().length) return invite();
    const must = Object.fromEntries(d.members.filter((x) => x.owner && x.owner !== S.me.id).map((x) => [x.owner, tr("他的 agent 在這個任務裡，所以他看得到")]));
    if (m.creator && m.creator !== S.me.id) must[m.creator] = tr("這個任務是他開的");
    whoDialog({ on: m.people, readers: m.readers, must, opener: m.creator, save: boss() ? (people, readers) => patch({ people, readers }) : null, invite });
  }

  function options() {
    const m = d.mission, ok = boss();
    dialog(tr("規則與選項"), (close) => {
      const rules = h("textarea", { value: m.rules, rows: 9, readonly: !ok }), turns = h("input", { type: "number", min: 1, max: 1000, value: m.max_auto_turns, disabled: !ok });
      let peer = !!m.peer_chat, batch = !!m.batch_reports;
      const form = h("form", { onsubmit: async (e) => {
        e.preventDefault();
        if (await act(e.submitter, () => patch({ rules: rules.value, max_auto_turns: Number(turns.value), peer_chat: peer, batch_reports: batch }), tr("已儲存"))) close();
      } },
      !ok && h("p", { class: "note" }, icon("info"), tr("只有開這個任務的 {0} 或開團隊的人可以修改。", ownerName(m.creator))),
      field(tr("共用規則（第 {0} 版）", m.rules_version), rules, tr("修改後，每個 agent 下次開工時會收到新版。看過的：{0}", (d.members.filter((x) => x.rules_ack >= m.rules_version).map((x) => x.name).join(tr("、")) || tr("還沒有人")))),
      toggle(tr("agent 之間可以直接溝通"), peer, (v) => { peer = v; }, tr("關閉後，agent 只能和 leader 說話。")),
      toggle(tr("收齊回報再交給 leader"), batch, (v) => { batch = v; }, tr("等分派出去的工作都做完，leader 才開始看，比較省額度。")),
      field(tr("連續自動進行幾回合後停下來問你"), turns, tr("防止 agent 互相對話停不下來。目前連續 {0} 回合。", m.auto_turns)),
      h("footer", {}, button(ok ? tr("取消") : tr("關閉"), () => close()), ok && h("button", { class: "btn primary" }, tr("儲存"))));
      if (!ok) for (const x of form.querySelectorAll(".toggle input")) x.disabled = true;
      return form;
    });
  }

  // ---- 額度 ----
  /** 用到多少就停。訂閱制的看百分比，用 API key 的看金額；任務裡沒有的那一種就不顯示。 */
  function allocate() {
    const m = d.mission, ok = boss(), line = S.settings.limit_stop, subs = d.members.filter((x) => !x.billed && x.pays !== "free"), paid = d.members.filter((x) => x.billed), free = d.members.filter((x) => !x.billed && x.pays === "free");
    dialog(tr("用到多少就停"), (close) => {
      let total = m.budget_usd, stop = m.stop_pct;
      const more = extra(), own = subs.find((x) => (x.owner || "") === S.me.id && x.extra);
      let cash = more?.cap ?? null;
      const caps = Object.fromEntries(d.members.map((x) => [x.agent_id, x.cap_usd])), warn = h("div"), even = h("div", { class: "row" }), grids = [];
      const person = (x) => h("span", { class: "row", style: { "flex-wrap": "nowrap" } }, avatar(x, "s"), h("span", { class: "grow" }, h("span", { class: "clip", style: { display: "block" } }, x.name, x.agent_id === m.leader_id && tr("（leader）")),
        shared() && h("small", { style: { display: "block" } }, tr("{0}的 agent{1}", ownerName(x.owner), (x.day_cap !== null && x.day_cap !== undefined ? tr("，今天最多給團隊 {0}（已用 {1}）", money(x.day_cap), money(x.day_used)) : ""))),
        x.old && h("small", { style: { display: "block" } }, tr("他的 AgentHub 是舊版，更新後數字才會準")),
        x.pays === "tokens" && h("small", { style: { display: "block" } }, tr("讀不到他的額度百分比，只能用金額限制")),
        x.alloc_usd !== null && h("small", {}, tr("leader 給的配額 {0}", money(x.alloc_usd))), x.billed && !x.priced && h("small", { style: { display: "block" } }, tr("這個模型沒有牌價，金額上限管不到它"))));
      const capInput = (x) => { const el = moneyInput(caps[x.agent_id], (v) => { caps[x.agent_id] = v; check(); }), i = el.querySelector("input"); i.setAttribute("aria-label", tr("{0} 的上限（美元）", x.name)); i.disabled = !mayEdit(x); return el; };
      /** 訂閱制的只列用了多少；另外設過金額上限、或讀不到百分比的，才多一格金額。 */
      const table = (list, usd) => {
        const el = h("div", { class: "alloc" }), limited = usd || list.some((x) => x.cap_usd !== null || x.pays === "tokens");
        const draw = () => { el.classList.toggle("two", !limited); fill(el, h("span", { class: "h" }, tr("agent")), h("span", { class: "h used" }, tr("已用")), limited && h("span", { class: "h" }, usd ? tr("上限") : tr("換算金額上限")),
          list.map((x) => [person(x), h("span", { class: "num used" }, usd ? money(x.spent_usd) : num(x.tokens) + " tokens"), limited && (usd || x.cap_usd !== null || x.pays === "tokens" ? h("div", {}, capInput(x)) : h("span", { class: "muted" }, "—"))])); };
        draw(); grids.push(draw);
        return el;
      };
      const check = () => {
        const vals = paid.map((x) => caps[x.agent_id]).filter((v) => v !== null), sum = vals.reduce((a, b) => a + b, 0);
        fill(warn, total !== null && vals.length === paid.length && sum > total + 1e-9
          ? h("p", { class: "note" }, icon("info"), tr("各 agent 上限加起來是 {0}，比總額度多。誰先用到都可以，但總額度用完時全部會停。", money(sum))) : null);
        fill(even, ok && paid.length > 1 && total > 0 && button(tr("把 {0} 平均分給這 {1} 個 agent", money(total), paid.length), () => { for (const x of paid) caps[x.agent_id] = Math.floor(total / paid.length * 100) / 100; again(); }, { class: "tiny" }),
          ok && vals.length > 0 && button(tr("不分別設上限"), () => { for (const x of paid) caps[x.agent_id] = null; again(); }, { class: "tiny" }));
      };
      const again = () => { grids.forEach((f) => f()); check(); };
      check();
      const known = subs.some((x) => x.pays === "percent"), part2 = (title, ...body) => h("section", { class: "pay" }, h("h3", {}, title), body);
      return h("form", { onsubmit: async (e) => {
        e.preventDefault();
        const done = await act(e.submitter, async () => {
          if (total !== m.budget_usd || stop !== m.stop_pct) await patch({ ...(total !== m.budget_usd && { budget_usd: total }), ...(stop !== m.stop_pct && { stop_pct: stop }) });
          for (const x of d.members) if (caps[x.agent_id] !== x.cap_usd) await patchMember(x.agent_id, { cap_usd: caps[x.agent_id] });
          if (own && cash !== more.cap) await patchMember(own.agent_id, { extra: cash });
          return true;
        }, tr("已更新"));
        if (done) { close(); if (SPACE) refresh(); load(); }
      } },
      subs.length > 0 && part2(tr("訂閱制的 agent"), table(subs, false),
        known && field(tr("用到多少就停？"), Object.assign(stopPick(stop, line, (v) => { stop = v; }, own ? null : usedNow(subs)), { inert: !ok }), [stopHint(line, S.me.host), shared() && GAP + tr("組員的 agent 還會照他自己設的上限。")]),
        own ? field(tr("加購額度最多花多少？"), moneyInput(cash, (v) => { cash = v; }, tr("不用加購額度")), tr("這個任務已用 {0}。清空就不再用加購額度。", money(more?.used || 0))) : known && h("small", {}, tr("額度用完會停下來問你，不會自己用加購額度。"))),
      paid.length > 0 && part2(tr("用 API key 的 agent"),
        field(tr("最多花多少錢？"), Object.assign(moneyInput(total, (v) => { total = v; check(); }), { inert: !ok }), tr("目前用了 {0}。用到 80% 會提醒，用完就停下來等人決定。", money(m.spent))),
        table(paid, true), even, warn),
      free.length > 0 && h("small", {}, tr("{0} 不會用到訂閱額度，也不另外計費。", free.map((x) => x.name).join(tr("、")))),
      !ok && h("p", { class: "note" }, icon("info"), tr("只有開任務的 {0} 或開團隊的人可以改。", ownerName(m.creator))),
      h("footer", {}, button(tr("取消"), () => close()), h("button", { class: "btn primary" }, tr("儲存"))));
    });
  }

  /** 方案的額度用完後，用加購額度繼續。要先填最多花多少；買的動作一定由使用者自己在官方網站做。 */
  function extraDialog(x) {
    const maker = x.provider === "claude" ? "Claude" : "ChatGPT", site = x.provider === "claude" ? "https://claude.ai/settings/usage" : "https://chatgpt.com/settings/usage", acc = (x.account || "").startsWith("r:") ? x.account.split(":")[2] : x.account || "";
    const had = extra() || { cap: null, used: 0 };
    dialog(tr("用加購額度繼續？"), (close) => {
      let usd = had.cap && had.cap > had.used ? had.cap : Math.ceil(had.used) + 5, on;
      const state = h("div", { "aria-live": "polite" }, h("p", { class: "note" }, tr("正在讀取…"))), chips = h("div", { class: "chips", role: "group", "aria-label": tr("這個任務最多花多少？") }), ok = h("button", { class: "btn primary", disabled: true }, tr("用加購額度繼續"));
      const ready = () => { ok.disabled = on === undefined || on === false || !(usd > had.used); };
      const link = () => h("a", { class: "btn tiny", href: site, target: "_blank", rel: "noopener" }, tr("打開 {0} 的用量頁", maker)), look = (again) => button(tr("買好了，重新檢查"), (e) => act(e.currentTarget, () => read(true)), { class: "tiny" });
      async function read(fresh) {
        if (fresh) await readNow(x.provider);
        const e = (await localApi("GET", "usage/quota")).quota.find((q) => q.source === x.provider && q.account === acc)?.extra;
        on = e ? e.on : null;
        fill(state, on ? h("div", { class: "note good" }, icon("check"), h("span", { class: "grow" }, e.used !== null && e.used !== undefined ? tr("這個帳號開了加購額度，這個月用了 {0}{1}。", money(e.used), e.limit ? tr("，每月上限 {0}", money(e.limit)) : "") : e.balance ? tr("這個帳號還有 {0} 點加購額度。", num(e.balance)) : tr("這個帳號開了加購額度。")))
          : h("div", { class: "note warn" }, icon("alert"), h("div", { class: "grow stack tight" }, h("span", {}, on === false ? tr("這個帳號還沒有加購額度。要先在 {0} 的網站打開並付款，AgentHub 不會替你買。", maker) : tr("讀不到這個帳號有沒有加購額度。沒有的話，它還是會停下來。")), h("div", { class: "row" }, link(), look()))));
        ready();
        return true;
      }
      const opts = [1, 5, 20].map((v) => v + Math.ceil(had.used));
      const draw = () => { fill(chips, opts.map((v) => h("button", { type: "button", "aria-pressed": String(usd === v), autofocus: usd === v, onclick: () => { usd = v; draw(); chips.querySelector("[aria-pressed=true]")?.focus(); } }, "$" + v)), moneyInput(opts.includes(usd) ? null : usd, (v) => { usd = v; draw(); }, tr("自訂"))); chips.querySelector("input").setAttribute("aria-label", tr("自訂金額（美元）")); ready(); };
      draw();
      read(true).catch(() => { on = null; fill(state, h("p", { class: "note warn" }, icon("alert"), tr("讀不到這個帳號有沒有加購額度。沒有的話，它還是會停下來。"))); ready(); });
      return h("form", { class: "stack", onsubmit: async (e) => { e.preventDefault(); if (await act(e.submitter, () => patchMember(x.agent_id, { action: "resume", extra: usd }))) { close(); if (SPACE) refresh(); load(); } } },
        h("p", {}, tr("方案的額度用完後，{0} 會改收加購額度的錢。", maker)), state,
        h("div", { class: "field" }, h("b", {}, tr("這個任務最多花多少？")), chips, h("small", {}, had.used > 0 ? tr("已用 {0}，包含在裡面。", money(had.used)) + GAP : "", tr("花到就停。方案的額度重置後，會先用方案的。金額照 API 牌價換算，和帳單可能有一點差。"))),
        h("footer", {}, button(tr("取消"), () => close()), ok));
    }, { class: "small" });
  }

  // ---- 對話 ----
  /** 在終端機接著聊：只有自己電腦上的 Claude Code 和 Codex 可以。 */
  const canTalk = (x) => S.me.host && !x.owner && ["claude", "codex"].includes(x.provider);
  const talkNote = tr("打開的是副本：在那裡聊的內容不會回到這個任務，也不算在這個任務的用量裡，但用的是同一個帳號的額度。關掉終端機不影響他工作。");
  function openTalk(x) { show("term"); panes.term.talk(x.agent_id); }
  function drawLens() {
    const x = who && mem(who), lead = who === d.mission.leader_id;
    lens.hidden = !who && d.members.length < 2;
    lens.classList.toggle("solo", !!who);
    if (!who) return part(lens, [wide()], () => lensBar(() => { shown.clear(); drawLens(); drawLog(); drawInput(); log.scrollTop = log.scrollHeight; }));
    part(lens, [x.name, x.color, x.state, x.queued, x.away, x.until, lead, !!x.session_id], () => agentBar(x, lead, stateLine(x), () => go("#/m/" + id),
      [canTalk(x) && x.session_id && button(tr("在終端機打開這段對話"), () => openTalk(x), { class: "tiny", icon: "term", size: 15 }), canTalk(x) && x.session_id && help(talkNote, tr("在終端機打開這段對話"))]));
  }
  function items() {
    const out = [];
    for (const m of d.messages) {
      const p = out.at(-1);
      if (p && p.m.sender === m.sender && p.m.body === m.body && p.m.kind === m.kind && !m.task_id && m.kind !== "system" && m.ts - p.m.ts < 2) p.all.push(m);
      else out.push({ m, all: [m] });
    }
    return out;
  }

  function drawLog() {
    const old = new Map([...log.children].map((el) => [el.dataset.key, el])), next = [];
    const put = (key, sig, make) => {
      sig = JSON.stringify(sig);
      let el = old.get(key);
      if (!el || el._sig !== sig) {
        const open = el?.open, full = el?._full;
        el = make(full);
        if (open) el.open = true;
        el.dataset.key = key; el._sig = sig;
      }
      next.push(el);
    };
    if (d.total_messages > d.messages.length) put("more", limit, () => h("div", { style: { "text-align": "center" } }, button(tr("載入更早的訊息"), async () => {
      const before = log.scrollHeight - log.scrollTop; limit += 400; await load(); log.scrollTop = log.scrollHeight - before;
    }, { class: "tiny" })));
    let last = "";
    const names = [d.members.map((x) => [x.agent_id, x.name, x.color]), shared() && S.people.map((x) => x.name)];
    const onDay = (ts) => { const dd = day(ts); if (dd !== last) { last = dd; put("day" + dd, dd, () => h("div", { class: "day" }, dd)); } };
    const one = (it) => {
      onDay(it.m.ts);
      const turn = d.turns[it.m.meta.turn];
      put("m" + it.m.id, [it.all.map((x) => [x.id, x.status, x.resent, ["failed", "stopped"].includes(x.status) && [mem(x.recipient).state, d.mission.status]]), turn && [turn.steps, turn.cost, turn.ended], names], (full) => message(it, turn, full));
    };
    const all = items(), less = !who && !wide() && d.members.length > 1, helpers = less ? d.members.filter((x) => x.state === "running" && x.agent_id !== d.mission.leader_id) : [];
    let told = false;
    if (who) {              // 他收到的、每一回合做的步驟、他說的，照時間排
      const turns = Object.values(d.turns).filter((t) => (d.steps[t.id] || t.steps) && (t.ended || t.status === "running")), from = d.total_messages > d.messages.length ? d.messages[0]?.ts || 0 : 0, newest = Math.max(0, ...turns.map((t) => t.id));
      for (const x of [...all.map((it) => ({ ts: it.m.ts, it })), ...turns.filter((t) => t.started >= from).map((t) => ({ ts: t.started, t }))].sort((a, b) => a.ts - b.ts)) {
        if (x.it) { one(x.it); continue; }
        onDay(x.ts);
        put("t" + x.t.id, [x.t.steps, x.t.ended], () => stepList(x.t, d.steps[x.t.id] || [], x.t.id === newest, () => turnDialog(x.t.id)));
      }
    } else for (let i = 0; i < all.length; i++) {
      const quiet = (it) => less && isInner(it.m) && !it.all.some((x) => ["failed", "stopped"].includes(x.status));
      if (!quiet(all[i])) { one(all[i]); continue; }
      let j = i; while (j < all.length && quiet(all[j])) j++;
      const group = all.slice(i, j), key = group[0].m.id, now = j === all.length ? helpers : [], text = brief(group, d, mem, now), on = shown.has(key);
      onDay(group[0].m.ts);
      told ||= now.length > 0;
      put("g" + key, [text, now.length, on], () => hush(text, now.length > 0, on, () => { if (on) shown.delete(key); else shown.add(key); drawLog(); }));
      if (on) group.forEach(one);
      i = j - 1;
    }
    if (helpers.length && !told) { const text = brief([], d, mem, helpers); put("gnow", text, () => h("div", { class: "hush" }, h("span", { class: "pulse" }), h("span", { class: "grow clip" }, text))); }
    const run = d.members.filter((x) => x.state === "running" && (who ? x.agent_id === who : !less || x.agent_id === d.mission.leader_id || !helpers.includes(x)));
    for (const x of run) {
      const steps = d.activity[x.turn_id] || [], step = steps.at(-1);
      const quiet = Date.now() / 1000 - (x.last_event || x.started || 0) > 90;
      put("live" + x.agent_id, [x.turn_id, step?.id, quiet, x.name], () => h("div", { class: "live" },
        h("div", { class: "row" }, avatar(x), h("b", {}, x.name), h("span", { class: "pulse" }), h("span", { class: "muted num grow clip" }, x.job ? tr("正在壓縮對話 ") : tr("工作中 "), h("span", { data: { since: x.started || Date.now() / 1000 } }, dur(Date.now() / 1000 - x.started)), quiet && tr("，有一陣子沒新動靜（可能在思考）")),
          button(tr("過程"), () => turnDialog(x.turn_id), { class: "tiny" }), button(tr("停止"), (e) => act(e.currentTarget, () => patchMember(x.agent_id, { action: "stop" })), { class: "tiny", icon: "stop", size: 14 })),
        step && h("div", { class: "step clip", title: step.title }, step.title),
        h("div", { class: "tail", data: { live: x.agent_id } }, tail(live[x.agent_id] || x.live))));
    }
    if (!d.messages.length && who) put("none", 1, () => empty(tr("他還沒有收到工作"), tr("可以直接在下面傳訊息給他，不經過 leader。")));
    else if (!d.messages.length) put("empty", 1, () => empty(tr("從一句話開始"), tr("把想完成的事告訴 leader，他會拆解工作、分給隊友，做完再回報給你。")));
    // 只動有變的節點，捲動位置與展開狀態才不會跳
    next.forEach((el, i) => { if (log.children[i] !== el) log.insertBefore(el, log.children[i] || null); });
    while (log.children.length > next.length) log.lastChild.remove();
  }

  const isInner = (m) => m.kind !== "system" && m.kind !== "notice" && m.sender !== "user" && m.recipient !== "user";

  function status(it) {
    const { m, all } = it;
    if (["log", "user"].includes(m.recipient)) return null;
    const bad = all.filter((x) => ["failed", "stopped"].includes(x.status));
    if (bad.length) return h("span", { class: "status bad" }, icon(STATUS[bad[0].status][1], 14), STATUS[bad[0].status][0] + (all.length > 1 ? tr("：{0}", bad.map((x) => mem(x.recipient).name).join(tr("、"))) : ""),
      // 停下來的原因已經有卡片可以處理時，這裡不重複放按鈕
      d.mission.status !== "paused" && !bad.some((x) => ["error", "blocked"].includes(mem(x.recipient).state)) && mayAct() && button(tr("重送"), (e) => act(e.currentTarget, async () => { for (const x of bad) await api("POST", "messages/" + x.id + "/resend"); }), { class: "tiny" }));
    const order = ["held", "queued", "delivered", "read", "done"], low = all.map((x) => x.status).sort((a, b) => order.indexOf(a) - order.indexOf(b))[0];
    const [t, ic] = STATUS[low] || [low, "clock"];
    return h("span", { class: "status", title: all.map((x) => tr("{0}：{1}", mem(x.recipient).name, STATUS[x.status]?.[0])).join("\n") + (m.resent ? tr("\n重送過 {0} 次", m.resent) : "") }, icon(ic, 14), t);
  }

  const recipients = (it) => (it.m.kind === "files" ? it.m.meta.to || [] : it.all.map((x) => x.recipient).filter((x) => x !== "log")).map((x) => mem(x).name).join(tr("、"));

  const leftOut = (m) => m.meta.left?.length > 0 && h("small", { class: "muted" }, tr("太大或太多，沒有自動附上：{0}", m.meta.left.join(tr("、"))));
  const broughtIn = (x) => x && h("details", { class: "carried" }, h("summary", {}, icon("send", 14), tr(" 接續「{0}」", x.title)), x.text ? markdown(x.text) : h("small", {}, tr("只帶了檔案，沒有帶結論。")));
  function chips(files, touched, turn) {
    touched = (touched || []).filter((p) => !(files || []).some((f) => f.name === p.split(/[\\/]/).pop()));      // 自動附上的不用列兩次
    if (!files?.length && !touched?.length) return null;
    const more = (touched || []).slice(8);
    return h("div", { class: "files" },
      (files || []).map((f) => h("button", { type: "button", class: "chip", title: tr("{0}\n第 {1} 版\nSHA-256 {2}", f.name, f.version, f.sha256), onclick: () => showFile({ name: f.name, url: url("files/" + f.id), sub: tr("第 {0} 版，{1}", f.version, bytes(f.size)), sha: f.sha256 }) },
        icon("file", 16), h("span", { class: "clip" }, f.name), h("small", {}, (f.version > 1 ? tr("第 {0} 版 ", f.version) : "") + bytes(f.size)))),
      (touched || []).slice(0, 8).map((p) => h("button", { type: "button", class: "chip", title: tr("這一回合改過的檔案：{0}", p), onclick: () => showFile(panes.files.changed(p, d.turns[turn])) },
        icon("edit", 15), h("span", { class: "clip" }, p))),
      more.length ? h("button", { type: "button", class: "chip", onclick: () => dialog(tr("這一回合改過的檔案"), (close) => h("div", { class: "stack tight" }, touched.map((p) => h("button", { type: "button", class: "chip", onclick: () => close() || showFile(panes.files.changed(p, d.turns[turn])) }, icon("file", 16), p)))) }, tr("還有 {0} 個", more.length)) : null);
  }

  function longText(text, el, full) {
    const body = markdown(text), box = h("div", {}, body);
    if (text.length > 1800 || text.split("\n").length > 32) {
      const btn = h("button", { type: "button", class: "link more", onclick: () => { el()._full = !el()._full; set(); } });
      const set = () => { const f = el()?._full ?? full; body.classList.toggle("clamp", !f); btn.textContent = f ? tr("收起") : tr("顯示全部"); };
      body.classList.toggle("clamp", !full); btn.textContent = full ? tr("收起") : tr("顯示全部");
      box.append(btn);
    }
    return box;
  }

  function message(it, turn, full) {
    const { m } = it, who = mem(m.sender), time = h("time", { title: new Date(m.ts * 1000).toLocaleString(LANG) }, clock(m.ts));
    let el;
    const text = m.body && longText(m.body, () => el, full);
    if (m.kind === "system" || m.kind === "notice") {
      const lv = m.meta.level || "info";
      return h("div", { class: "sys " + lv }, lv !== "info" && icon("alert", 16), h("span", {}, m.kind === "notice" ? tr("已通知 {0}：{1}", mem(m.recipient).name, m.body) : m.body, tr("　"), time));
    }
    const foot = turn && h("div", { class: "foot" }, h("span", {}, modelName(modelsOf(agentOf(turn.agent_id) || {}), turn.model) + (turn.effort ? tr("，{0}", effortName(turn.effort)) : "")), turn.ended && h("span", { class: "num" }, dur(turn.ended - turn.started)),
      h("span", { class: "num", title: tr("輸入 {0}（另有快取 {1}），輸出 {2}", num(turn.inp), num(turn.cached), num(turn.out)) }, mem(turn.agent_id).pays === "money" ? tr("{0} tokens，{1}", num(turn.inp + turn.cached + turn.out), money(turn.cost)) : tr("{0} tokens", num(turn.inp + turn.cached + turn.out))),
      h("button", { type: "button", class: "link", onclick: () => turnDialog(turn.id) }, turn.steps ? tr("看過程（{0} 步）", turn.steps) : tr("看過程")));
    if (!isInner(m) || solo1) {
      const told = solo1 && isInner(m), task = told && d.tasks.find((t) => t.id === m.task_id);
      const human = m.sender === "user", mine = human && (m.person || "") === S.me.id, name = human ? ownerName(m.person) : who.name;
      el = h("article", { class: "msg" + (mine ? " mine" : human ? " other" : "") }, !mine && (human ? face(name) : avatar(who)),
        h("div", { class: "meta" }, !mine && h("b", {}, name), !human && m.sender === d.mission.leader_id && h("span", { class: "tag lead" }, "leader"),
          (human || told) && recipients(it) && h("span", {}, tr("給 {0}", recipients(it))), task && h("span", { class: "tag clip", title: task.title }, "#" + task.num + " " + task.title), m.kind === "decision" && h("span", { class: "tag" }, tr("決定")), time, human && status(it)),
        h("div", { class: "body" }, m.kind === "decision" && h("p", { class: "muted", style: { "font-size": "13.5px" } }, m.meta.title), text, broughtIn(m.meta.from), chips(m.files, m.meta.files, m.meta.turn), leftOut(m), foot));
      el._full = full;
      return el;
    }
    const task = d.tasks.find((t) => t.id === m.task_id), n = m.files.length;
    const what = { task: m.meta?.rework || m.body.startsWith("請修改後再交一次") ? tr("退回") : tr("指派"), report: tr("回報"), reply: tr("回覆"), files: tr("傳送 {0} 個檔案", n), note: tr("工作紀錄"), text: m.expect_reply ? tr("詢問") : tr("告訴") }[m.kind] || tr("訊息");
    const label = [avatar(who, "s"), h("span", { class: "what" }, who.name + " " + what), h("span", { class: "to clip", title: task ? "#" + task.num + " " + task.title : null }, task && "#" + task.num + " " + task.title + " ", recipients(it) && (m.kind === "text" ? "" : "→ ") + recipients(it))];
    const peek = h("span", { class: "peek clip", title: tr("按一下看全文") }, m.body.replace(/[#*`>|]/g, "").replace(/\s+/g, " ").slice(0, 160));
    const st = it.all.every((x) => x.status === "done") ? null : status(it);
    if (!m.body && m.kind === "files") return h("div", { class: "inner", style: { "--c": agentColor(who) } }, h("div", { class: "line" }, label, h("span", { class: "grow" }), time), chips(m.files));
    el = h("details", { class: "inner", style: { "--c": agentColor(who) } }, h("summary", {}, label, peek, st, time),
      h("div", { class: "body" }, text, chips(m.files, m.meta.files, m.meta.turn), leftOut(m), foot));
    el._full = full;
    return el;
  }

  function turnDialog(tid) {
    dialog(tr("工作過程"), () => {
      const box = h("div", { class: "stack" }, h("p", { class: "muted" }, tr("載入中…")));
      api("GET", "turns/" + tid).then((t) => {
        const a = mem(t.agent_id);
        fill(box, h("div", { class: "row" }, avatar(a), h("b", {}, a.name), h("span", { class: "muted" }, tr("{0}，{1} 開始{2}", modelName(modelsOf(agentOf(t.agent_id) || {}), t.model) + (t.effort ? tr("，思考強度{0}", effortName(t.effort)) : ""), when(t.started), (t.ended ? tr("，花了 {0}", dur(t.ended - t.started)) : tr("，進行中"))))),
          t.ended && h("div", { class: "row muted num" }, tr("新輸入 {0}", num(t.inp)), tr("・快取 {0}", num(t.cached)), tr("・輸出 {0}", num(t.out)), a.pays === "money" && tr("・約當 {0}", money(t.cost))),
          t.error && h("div", { class: "note bad" }, icon("alert"), h("span", { style: { "overflow-wrap": "anywhere", "white-space": "pre-line" } }, t.error)),
          t.activity.length ? h("div", { class: "steps" }, t.activity.map((x) => h("div", {}, h("time", { class: "muted num" }, clock(x.ts)), x.kind === "tool" ? h("span") : icon(x.kind === "error" ? "alert" : "chat", 16),
            x.kind === "text" ? h("div", { class: "md" }, markdown(x.detail || x.title)) : x.detail && x.detail !== x.title ? h("details", {}, h("summary", {}, x.title), h("pre", {}, x.detail)) : h("span", { style: { "overflow-wrap": "anywhere" } }, x.title)))) : h("p", { class: "muted" }, tr("這一回合沒有使用工具。")));
      }).catch((e) => fill(box, h("p", {}, e.message)));
      return box;
    }, { class: "large" });
  }

  // ---- 要你處理的事 ----
  function drawNotices() {
    const m = d.mission, asks = d.approvals.filter((a) => a.status === "pending");
    const stuck = d.members.filter((x) => ["blocked", "error"].includes(x.state)), tidy = m.archived ? [] : d.members.filter(wantTidy);
    part(notices, [asks, m.status, m.note, m.archived, m.leader_id, stuck.map((x) => [x.agent_id, x.state, x.reason, x.until, x.spent_usd, x.cap, x.day_cap]), d.members.map((x) => [x.agent_id, x.name, x.color]), tidy.map((x) => [x.agent_id, x.ctx]), shared(), mayAct()], () => {
      const out = asks.map(askCard);
      if (m.archived) return [out, h("div", { class: "note banner" }, icon("info"), h("div", { class: "grow" }, tr("這個任務已封存：從清單收起來，對話和檔案都還在。"), boss() && h("div", { class: "row" }, button(tr("取消封存"), (e) => act(e.currentTarget, () => patch({ archived: false })), { class: "tiny" }), S.me.host && button(tr("永久刪除…"), () => deleteMission(m), { class: "tiny" }))))];
      if (m.status === "paused") out.push(h("div", { class: "note banner" + (m.note === "user" ? "" : " warn") }, icon("pause"), h("div", { class: "grow" },
        { guard: tr("團隊已連續自動進行很多回合，先停下來讓你確認方向對不對。按「繼續」會再給他們一輪，也可以直接輸入新的指示。"), restart: tr("上次 AgentHub 關閉時還有工作沒做完。按「繼續」會把沒處理完的訊息重送。") }[m.note] || tr("已暫停。按「繼續」會接著做；直接送出新訊息，也會帶著你的新指示繼續。"),
        mayAct() && h("div", { class: "row" }, button(tr("繼續"), (e) => act(e.currentTarget, () => api("POST", "missions/" + id + "/resume")), { class: "tiny primary", icon: "play", size: 14 })))));
      else out.push(...stuck.map(stuckCard));
      for (const x of tidy) out.push(h("div", { class: "note banner" }, icon("info"), h("div", { class: "grow" }, h("div", {}, h("b", {}, x.name), tr(" 的對話已經很長（{0}），每次回應都要重讀 {1} token。如果這個段落做完了，現在壓縮最合適。", longness(x), num(x.ctx))),
        h("div", { class: "row" }, button(tr("壓縮對話"), () => compact(x), { class: "tiny primary" }), button(tr("先不要"), () => { sessionStorage["tidy:" + id + x.agent_id] = x.ctx; drawNotices(); }, { class: "tiny" })))));
      return out;
    });
  }
  /** 閒下來、對話又很長的 agent。按過「先不要」的，再長兩成才會又提醒。 */
  const wantTidy = (x) => x.ctx_need && x.state === "idle" && !x.queued && mayEdit(x) && x.ctx > 1.2 * Number(sessionStorage["tidy:" + id + x.agent_id] || 0);
  async function compact(x, focus) {
    if (mustRestart()) return false;
    const v = focus === undefined ? await askCompact(x) : { focus };
    return !!v && !!(await act(null, () => patchMember(x.agent_id, { compact: true, ...v }), tr("正在壓縮 {0} 的對話", x.name)));
  }
  async function renew(x) {
    if (talkOf(x)) { toast(tr("他接著你原本的對話，不能換成新的。要從頭開始，請另外加入一個 agent。"), "bad"); return false; }
    return await confirmBox(tr("讓 {0} 開始新的對話？", x.name), tr("他會忘記這個任務先前的對話，但檔案和任務清單都還在。如果接下來的事還跟前面有關，用「壓縮對話」比較好。"), tr("開始新的對話")) && !!(await act(null, () => patchMember(x.agent_id, { reset_session: true })));
  }

  // ---- 「/」指令 ----
  const one = "[@agent]";
  const COMMANDS = [
    { name: "compact", label: tr("壓縮對話"), arg: tr("{0} [一定要保留的重點]", one), note: tr("整理成摘要再繼續"), run: async (xs, rest) => (await Promise.all(xs.map((x) => compact(x, rest)))).some(Boolean) },
    { name: "clear", alias: "new", label: tr("開始新的對話"), arg: one, note: tr("清掉記憶，檔案還在"), run: async (xs) => { for (const x of xs) if (!(await renew(x))) return false; return true; } },
    { name: "context", label: tr("看對話長度"), note: tr("打開 agent 面板"), run: () => { show("members"); return true; } },
    { name: "model", label: tr("換模型與思考強度"), arg: one, run: (xs) => { setTimeout(() => pickModel(brain.querySelector("button") || box.el, xs[0], true)); return true; } },
    { name: "stop", label: tr("停止這一回合"), arg: one, run: async (xs) => { const on = xs.filter((x) => x.state === "running"); if (!on.length) toast(tr("他現在沒有在工作")); for (const x of on) await act(null, () => patchMember(x.agent_id, { action: "stop" })); return true; } },
    { name: "pause", label: tr("暫停整個任務"), run: async () => !!(await act(null, () => api("POST", "missions/" + id + "/pause"))) },
    { name: "resume", label: tr("繼續整個任務"), run: async () => !!(await act(null, () => api("POST", "missions/" + id + "/resume"))) },
    { name: "help", label: tr("指令說明"), note: tr("也說明什麼時候該壓縮"), run: () => { commandHelp(Object.assign([...COMMANDS], { who: d.members.at(-1)?.name })); return true; } },
  ];
  async function runCommand(c, arg) {
    const x = to === "all" ? d.members : [mem(to || d.mission.leader_id)], got = whom(arg, d.members, x);
    if (!got) return false;
    if (c.arg && got[0].some((y) => !mayEdit(y)) && c.name !== "stop") { toast(tr("只有 agent 的主人、開任務的人或開團隊的人可以這樣做"), "bad"); return false; }
    return c.run(...got);
  }

  // 自己的手機或另一台電腦：agent 能做的沒有超過同意的範圍，才能替他回答
  const reaches = (x) => S.me.host || !!S.me.trust && ["read", "edit", "auto", "full"].indexOf(["live", "custom"].includes(x.provider) && x.permission !== "full" ? "auto" : x.permission) <= ["read", "edit", "auto"].indexOf(S.me.trust);
  function askCard(a) {
    const who = mem(a.agent_id), owner = who.owner || "", wait = a.kind === "approval" && owner !== S.me.id && !(rootOf(owner) === "" && reaches(who));
    if (wait) return h("div", { class: "note banner" }, icon("clock"), h("div", { class: "grow stack tight" }, h("div", {}, h("b", {}, who.name), tr(" 在 {0} 的電腦上需要同意，等 {1} 決定：", ownerName(owner), ownerName(owner))), h("div", {}, a.title)));
    if (a.kind !== "approval" && !mayAct()) return h("div", { class: "note banner" }, icon("clock"), h("div", { class: "grow stack tight" }, h("div", {}, h("b", {}, who.name), tr(" 有問題要問，等可以下指令的人回答：")), h("div", {}, a.title)));
    const comment = h("input", { placeholder: a.options.length ? tr("補充說明（可省略）") : tr("輸入你的回答"), "aria-label": tr("回答或補充") });
    const answer = (btn, text, extra) => act(btn, () => api("POST", "approvals/" + a.id, { answer: text, comment: extra }));
    return h("form", { class: "ask", role: "alert", onsubmit: (e) => { e.preventDefault(); if (!a.options.length && comment.value.trim()) answer(e.submitter, comment.value, ""); } },
      h("div", { class: "row" }, avatar(who, "s"), h("b", {}, who.name + (a.kind === "approval" ? tr(" 需要你同意") : tr(" 想問你"))), h("time", { class: "muted" }, ago(a.ts))),
      h("strong", {}, a.title), a.detail && markdown(a.detail),
      h("div", { class: "row" }, h("span", { class: "grow", style: { "min-width": "180px" } }, comment),
        a.options.length ? a.options.map((o) => button(o, (e) => answer(e.currentTarget, o, comment.value))) : h("button", { class: "btn primary" }, tr("回答"))));
  }

  function stuckCard(x) {
    const p = providerOf(x.provider), resume = (label, main = true) => (mayAct() || mayEdit(x)) && button(label, (e) => act(e.currentTarget, () => patchMember(x.agent_id, { action: "resume" })), { class: "tiny" + (main ? " primary" : "") });
    const err = Object.values(d.turns).filter((t) => t.agent_id === x.agent_id && t.error).sort((a, b) => b.id - a.id)[0]?.error || "";
    const full = d.mission.budget_usd !== null && d.mission.spent >= d.mission.budget_usd, payMore = (S.me.host || SPACE) && ["claude", "codex"].includes(x.provider) && button(tr("用加購額度繼續…"), () => extraDialog(x), { class: "tiny" + (x.spent_up || x.state === "error" ? " primary" : "") });
    const mine = (x.owner || "") === S.me.id, whose = mine ? "" : ownerName(x.owner), swap = mayEdit(x) && !["demo", "custom", "live"].includes(x.provider) && button(tr("換模型"), (e) => pickModel(e.currentTarget, x), { class: "tiny", icon: "down", size: 13 });
    let text, more, btns;
    const back = x.reason === "limit" && x.until ? tr("約 {0} 重置，到時會自動接著做。", when(x.until)) : "";
    if (x.reason === "share") {
      text = tr("{0}今天給團隊的額度{1} 用完了，{2} 先停下來，明天會自動恢復。{3}", (mine ? tr("你") : whose), (x.day_cap !== null && x.day_used >= x.day_cap ? " " + money(x.day_cap) : ""), x.name, (mine ? "" : tr("也可以請 {0} 調高，或改派別人。", whose)));
      btns = [mine && button(tr("調整每日額度"), () => (S.me.host ? go("#/people") : SPACE_HOME("#/people")), { class: "tiny primary" })];
    } else if (x.reason === "budget") {
      text = full ? tr("整個任務的額度 {0} 用完了，{1} 停下來等你。", money(d.mission.budget_usd), x.name) : tr("{0} 的額度用完了（{1} / {2}）。", x.name, money(x.spent_usd), money(x.cap));
      btns = [mayEdit(x) && button(tr("調整額度"), allocate, { class: "tiny primary" })];
    } else if (x.reason === "limit" && x.state === "blocked" && !mine) {
      text = x.spent_up ? tr("{0} 用的是 {1} 的訂閱額度，已經用完了。{2}要不要用加購額度由他決定，也可以改派別人。", x.name, whose, back) : tr("{0} 用的是 {1} 的訂閱額度，快用完了，先停下來保留給 {2}。{3}要不要繼續由他決定，也可以改派別人。", x.name, whose, whose, back); btns = [];
    } else if (x.reason === "auth" && !mine) {
      text = tr("{0} 需要 {1} 在自己的電腦上重新登入。", x.name, whose); btns = [resume(tr("登入好了，重試"))];
    } else if (x.reason === "limit" && x.state === "blocked") {
      const plan = withAccount(p?.label || "", x.provider, x.account), e = extra();
      text = x.spent_up && x.extra && e?.cap ? tr("{0} 的加購額度花到你設的 {1} 了，先停下來。{2}", x.name, money(e.cap), back) : x.spent_up ? tr("{0} 的 {1} 訂閱額度用完了。{2}", x.name, plan, back) : tr("{0} 的 {1} 訂閱額度快用完了，先停下來保留給你自己用。{2}", x.name, plan, back);
      btns = [!x.spent_up && resume(tr("仍要繼續")), payMore, swap];
    } else if (x.reason === "auth") {
      text = tr("{0} 需要登入 {1}。", x.name, withAccount(p?.label || "", x.provider, x.account));
      const acc = accountOf(x.account), cmd = S.me.host && !acc && loginCommand(p, x.account);
      more = cmd && [h("small", {}, tr("在終端機執行這行，完成後再按重試：")), command(cmd)];
      btns = [resume(tr("登入好了，重試")), acc && button(tr("登入這個帳號"), () => accountDialog(x.provider, acc), { class: "tiny" })];
    } else if (x.reason === "busy") {
      text = tr("{0} 暫時連不上 {1}。{2}", x.name, p?.label || tr("模型"), (x.until ? tr("{0} 會自動再試。", when(x.until)) : tr("已經試了好幾次，請檢查網路，或換別的模型。")));
      more = err && h("small", { style: { display: "block", "overflow-wrap": "anywhere" } }, err.slice(0, 400)); btns = [resume(tr("現在重試")), mayEdit(x) && swap];
    } else if (x.reason === "long") {
      text = tr("{0} 的對話太長，放不下了。開始新的對話就能接著做，檔案和任務清單都還在。", x.name);
      btns = [mayEdit(x) && !talkOf(x) && button(tr("開始新的對話並重試"), (e) => act(e.currentTarget, () => patchMember(x.agent_id, { reset_session: true, action: "resume" })), { class: "tiny primary" }), mayEdit(x) && swap];
    } else {
      text = x.name + (x.reason === "limit" ? tr(" 的 {0} 用量到上限了。{1}", (p?.label || ""), (back || tr("要等額度重置，或換別的模型。"))) : tr(" 執行失敗。")); more = err && h("small", { style: { display: "block", "overflow-wrap": "anywhere" } }, err.slice(0, 400));
      const pay = x.reason === "limit" && mine && payMore;
      btns = [pay, resume(tr("重試"), !pay), mayEdit(x) && swap];
    }
    return h("div", { class: "note warn banner" }, icon("alert"), h("div", { class: "grow stack tight" }, h("div", {}, text), more, h("div", { class: "row" }, btns)));
  }

  // ---- 輸入框：給誰、用哪個模型、送出 ----
  const target = h("span", { style: { display: "flex", "min-width": 0 } }), brain = h("span", { style: { display: "flex", "min-width": 0 } }), sendBox = h("span");
  function drawInput() {
    const m = d.mission;
    typing.hidden = hint.hidden = !!m.archived;
    if (m.archived) return;
    if (!mayAct()) {
      box = null; hint.hidden = true;
      return part(typing, ["readonly", S.team_name], () => h("p", { class: "note", style: { margin: 0 } }, icon("eye"), h("span", {}, tr("你在這個任務裡是唯讀：可以看進度、對話和檔案，不能下指令。需要的話，請 {0} 幫你打開。", S.team_name))));
    }
    if (!box) {
      typing._sig = null;
      box = inputBox({ key: "draft:" + id, label: tr("訊息"), placeholder: tr("輸入訊息，或打 / 使用指令"), submit, commands: () => COMMANDS, run: runCommand, drop: chat, bar: [target, h("span", { class: "grow" }), brain, sendBox], input: () => { mention(); if (box) drawBar(); } });
      mention();
      fill(typing, box.el);
    }
    drawBar();
  }
  /** 開頭寫「@名字 」就是直接給他。 */
  function mention() {
    const x = d.members.find((y) => box?.area.value.toLowerCase().startsWith("@" + y.name.toLowerCase() + " "));
    if (x && !who && wide()) to = x.agent_id;
  }
  function drawBar() {
    const m = d.mission, lead = mem(m.leader_id), free = wide() || d.members.length < 2;
    if (who) to = who === m.leader_id ? null : who; else if (!free) to = null;
    const x = to === "all" ? null : to ? mem(to) : lead, busy = d.members.some((y) => y.state === "running");
    const p = x && modelsOf(x), stop = busy && box.empty && m.status !== "paused";
    part(target, [to, x?.name, x?.color, d.members.length, free, boss()], () => who ? h("span", { class: "bare still", title: tr("這則訊息直接交給他") }, avatar(x, "s"), h("span", { class: "clip" }, x.name), !to && h("span", { class: "muted word" }, "leader")) : h("button", { type: "button", class: "bare", "aria-haspopup": "menu", title: tr("這則訊息給誰"), onclick: (e) => menu(e.currentTarget, [
      { label: lead.name, note: tr("leader 會決定要不要分給別人"), avatar: lead, checked: !to, onclick: () => { to = null; drawBar(); box.area.focus(); } }, null,
      ...d.members.filter((y) => y.agent_id !== m.leader_id).map((y) => ({ label: y.name, note: ofWhom(y) + tr("・直接交給他，不經過 leader").slice(shared() ? 0 : 1), avatar: y, checked: to === y.agent_id, onclick: () => { if (!free) return go("#/m/" + id + "/" + y.agent_id); to = y.agent_id; drawBar(); box.area.focus(); } })),
      free && d.members.length > 1 && { label: tr("所有人"), note: tr("每個人都會各自處理，用量也會變多"), icon: "team", checked: to === "all", onclick: () => { to = "all"; drawBar(); box.area.focus(); } },
      boss() && null, boss() && { label: tr("加入 agent…"), note: tr("讓別的 agent 也來做這個任務"), icon: "plus", onclick: addMembers },
    ].filter((y) => y !== false)) }, x ? avatar(x, "s") : icon("team"), h("span", { class: "clip" }, x ? x.name : tr("所有人")), x && !to && h("span", { class: "muted word" }, "leader"), icon("down", 14)));
    part(brain, [x?.agent_id, x?.use_model, x?.use_effort, x && mayEdit(x), p?.models?.length], () => !x || ["demo", "custom", "live"].includes(x.provider) ? [] : h("button", { type: "button", class: "bare", disabled: !mayEdit(x), title: tr("{0} 用的模型與思考強度", x.name), "aria-haspopup": "dialog", onclick: (e) => pickModel(e.currentTarget, mem(x.agent_id), true) },
      h("span", { class: "clip whole" }, x.name + tr("：")), h("span", { class: "clip slim" }, modelName(p, x.use_model)), x.use_effort && h("span", { class: "muted word" }, effortName(x.use_effort)), icon("down", 14)));
    part(sendBox, [stop], () => stop ? h("button", { type: "button", class: "btn send", "aria-label": tr("全部暫停"), title: tr("全部暫停"), onclick: (e) => act(e.currentTarget, () => api("POST", "missions/" + id + "/pause")) }, icon("stop"))
      : h("button", { type: "button", class: "btn primary send", "aria-label": tr("送出"), title: tr("送出（Enter）"), onclick: submit }, icon("send")));
    const b = sendBox.querySelector(".primary"); if (b) b.style.opacity = box.empty ? ".45" : "1";
    part(hint, [touch], () => (touch ? "" : tr("Enter 送出，Shift+Enter 換行，/ 使用指令")));
  }
  async function submit() {
    const btn = sendBox.querySelector("button");
    if (btn.disabled) return;
    const c = parseCommand(box.area.value, COMMANDS);
    if (c) return box.command(c.cmd, c.arg);
    if (!box.check()) return;
    const ok = await act(btn, () => api("POST", "missions/" + id + "/messages", { text: box.area.value, to: to ? [to] : null, uploads: box.uploads }));
    if (ok) { box.clear(); log.scrollTop = log.scrollHeight; await load(); log.scrollTop = log.scrollHeight; }
    if (!ok || !touch) box.area.focus();
  }
  /** 換模型：馬上儲存，下一回合生效。停在錯誤或保護線的 agent 會接著恢復工作。 */
  function pickModel(btn, x, up) {
    const base = agentOf(x.agent_id) || {}, p = modelsOf(x);
    modelPop(btn, p, { model: x.model, effort: x.effort }, (v) => act(null, () => patchMember(x.agent_id, { ...v, ...(["error", "blocked"].includes(x.state) && !["budget", "share"].includes(x.reason) ? { action: "resume" } : {}) })),
      { title: tr("{0} 的模型", x.name), inherit: tr("預設：{0}", modelName(p, base.model)), base: base.model, up, right: up, note: tr("只影響這個任務，下一回合生效。") });
  }

  // ---- 右側面板 ----
  const ctx = { id, data: () => d, mem, browse: (web) => { show("web"); panes.web.file(web); } };
  const plain = (make, sig) => { const el = h("div", { class: "p-body" }); return { el, draw: () => {
    const kept = new Set([...el.querySelectorAll("details[open]")].map((x) => x.dataset.id)), top = el.scrollTop;
    part(el, sig(), () => make(kept)); el.scrollTop = top;
  } }; };
  const panes = {
    members: plain(membersPanel, () => [mayAct(), d.members.map((x) => ({ ...x, live: 0, last_event: 0, last_activity: 0, brief: 0, turn_id: 0 })), d.mission.leader_id, d.quota, Math.floor(Date.now() / 60000), S.people.map((x) => [x.name, x.online])]),
    tasks: plain(tasksPanel, () => [d.tasks, d.members.map((x) => x.name), d.files.length]),
    files: filesPane(ctx), web: webPane(ctx), term: termPane(ctx), branches: branchPane(ctx),
  };
  const tabBar = h("div", { class: "p-tabs", role: "tablist", "aria-label": tr("右側面板"), onkeydown: (e) => {
    const all = [...tabBar.children], i = all.indexOf(document.activeElement), n = { ArrowRight: i + 1, ArrowLeft: i - 1 }[e.key];
    if (n !== undefined) { e.preventDefault(); all[(n + all.length) % all.length].click(); [...tabBar.children][(n + all.length) % all.length].focus(); }
  } }), stage = h("div", { style: { flex: 1, "min-height": 0, display: "flex", "flex-direction": "column" } });
  const grip = h("div", { class: "grip", role: "separator", tabindex: 0, "aria-orientation": "vertical", "aria-label": tr("調整面板寬度"), title: tr("拖曳調整寬度，按兩下恢復"), ondblclick: () => { delete localStorage[wkey()]; size(); }, onkeydown: (e) => {
    const n = { ArrowLeft: 24, ArrowRight: -24 }[e.key];
    if (n) { e.preventDefault(); localStorage[wkey()] = Math.max(280, panel.offsetWidth + n); size(); }
  }, onpointerdown: (e) => {
    e.preventDefault(); grip.setPointerCapture(e.pointerId); grip.classList.add("on"); root.classList.add("sizing");
    const right = panel.getBoundingClientRect().right;
    const move = (ev) => { localStorage[wkey()] = Math.round(Math.max(280, right - ev.clientX)); size(); };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("lostpointercapture", () => { grip.removeEventListener("pointermove", move); grip.classList.remove("on"); root.classList.remove("sizing"); }, { once: true });
  } });
  fill(panel, grip, h("div", { class: "p-head" }, tabBar, h("button", { type: "button", class: "bare", "aria-label": tr("收起右側面板"), title: tr("收起右側面板"), onclick: () => toggleOpen(false) }, icon("x"))), stage);
  /** 清單類用窄的，看內容的分頁用寬的；兩種寬度各自記住。 */
  const solo = () => root.classList.contains("solo");
  let unback = null;                  // 手機上面板會蓋住對話，按「返回」先收起面板
  const fit = new ResizeObserver(() => { root.classList.toggle("solo", root.clientWidth < 720); size(); });
  fit.observe(root);
  const wkey = () => (["members", "tasks"].includes(tab) ? "panelW" : "panelWide");
  const size = () => { root.style.setProperty("--panel-w", (localStorage[wkey()] || (wkey() === "panelW" ? Math.round(Math.max(340, Math.min(440, innerWidth * 0.17))) : Math.max(440, Math.round(root.clientWidth * 0.46)))) + "px"); };
  function show(v) { tab = v; localStorage.panelTab = v; toggleOpen(true); }
  function toggleOpen(v) {
    open = v; if (!solo()) localStorage.panel = v ? "1" : "0";
    if (d) { drawHead(); drawPanel(); if (!open && !touch) box?.area.focus({ preventScroll: true }); }
    dispatchEvent(new Event("resize"));       // 導覽的提示框跟著移動
  }
  /** 從對話點檔案：在右側面板看，不蓋住對話。 */
  function showFile(f) { show("files"); panes.files.show(f); }

  function drawPanel() {
    root.classList.toggle("open", open);
    const cover = open && solo();
    if (cover && !unback) unback = onBack(() => { unback = null; toggleOpen(false); }); else if (!cover && unback) { unback(); unback = null; }
    if (!open) return;
    if (tab === "branches" && !d.mission.split) tab = "files";
    size();
    const count = { tasks: d.tasks.filter((t) => !["done", "cancelled"].includes(t.status)).length, files: d.files.length };
    part(tabBar, [tab, count, S.me.host], () => TABS(d.mission.split).map(([v, label, ic]) => h("button", { type: "button", role: "tab", "aria-selected": String(v === tab), tabindex: v === tab ? 0 : -1, onclick: () => show(v) }, label, count[v] ? h("small", { class: "num" }, count[v]) : null)));
    tabBar.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const p = panes[tab], fresh = p.el.parentNode !== stage;
    if (fresh) fill(stage, p.el);
    p.draw();
    if (fresh || d.members.some((x) => x.state === "running")) p.refresh?.();
  }

  function stateLine(x) {
    if (x.away && x.state !== "running") return [h("span", { class: "dot" }), h("span", {}, x.away.replace(/[。.]$/, ""), x.queued ? tr("（{0} 則訊息等他回來）", x.queued) : "")];
    if (x.state === "running") return [h("span", { class: "pulse" }), x.job ? tr("正在壓縮對話 ") : x.spent_up && x.extra ? tr("用加購額度工作中 ") : tr("工作中 "), h("span", { class: "num", data: { since: x.started || Date.now() / 1000 } }, dur(Date.now() / 1000 - (x.started || Date.now() / 1000)))];
    if (x.state === "paused") return [icon("pause", 15), x.reason === "leader" ? tr("leader 讓他暫停") : tr("已暫停")];
    if (x.state === "blocked") return [h("span", { style: { color: "var(--warn)" } }, icon("alert", 15)), x.reason === "limit" ? (x.spent_up ? tr("用量到上限{0}", (x.until ? tr("，{0} 繼續", when(x.until)) : "")) : tr("訂閱額度保護中{0}", (x.until ? tr("，{0} 繼續", when(x.until)) : ""))) : x.reason === "share" ? tr("今天的額度用完") : tr("額度用完")];
    if (x.state === "error") return [h("span", { style: { color: "var(--bad)" } }, icon("alert", 15)), x.reason === "auth" ? tr("需要重新登入") : x.reason === "limit" ? tr("用量到上限{0}", (x.until ? tr("，{0} 再試", when(x.until)) : "")) : x.reason === "busy" ? tr("暫時連不上{0}", (x.until ? tr("，{0} 再試", when(x.until)) : "")) : x.reason === "long" ? tr("對話太長") : tr("發生錯誤")];
    return [h("span", { class: "dot" }), x.queued ? tr("排隊中（{0} 則訊息）", x.queued) : tr("閒置")];
  }

  function membersPanel() {
    const m = d.mission, all = d.members.reduce((a, x) => a + x.tokens, 0);
    return [
      h("div", { class: "member" }, h("div", { class: "use" }, withHelp(h("span", {}, tr("這個任務用了 {0} tokens", num(all))), [tr("這個任務裡每個 agent 各用了多少 token，和他們用到的訂閱額度。同一個帳號只列一次。"), tr("訂閱額度是整個帳號的數字，在 AgentHub 之外用掉的也算在內。"), ...CONTEXT, tr("按 agent 右邊的「⋯」可以換模型、暫停、壓縮對話，或改由他當 leader。")]), h("button", { type: "button", class: "link", onclick: allocate }, tr("用到多少就停"))),
        all > 0 && d.members.length > 1 && h("div", { class: "share", role: "img", "aria-label": d.members.map((x) => x.name + " " + num(x.tokens)).join(tr("，")) }, d.members.filter((x) => x.tokens > 0).map((x) => h("i", { title: x.name + " " + num(x.tokens) + " tokens", style: { "--c": agentColor(x), flex: x.tokens } }))),
        all > 0 && d.members.length > 1 && h("div", { class: "shares" }, d.members.filter((x) => x.tokens > 0).map((x) => h("span", {}, h("i", { style: { "--c": agentColor(x) } }), h("span", { class: "clip" }, x.name), h("b", { class: "num" }, num(x.tokens))))),
        d.quota?.length > 0 && h("div", { class: "plans" }, taskQuota(d.quota, (i) => mem(i).name))),
      d.members.map((x) => {
        const p = providerOf(x.provider), lead = x.agent_id === m.leader_id;
        return h("div", { class: "member" }, h("div", { class: "top" }, avatar(x), h("div", {}, h("div", { class: "who" }, h("b", { class: "clip" }, x.name), lead && h("span", { class: "tag lead" }, "leader"), shared() && !x.name.startsWith(ownerName(x.owner)) && h("span", { class: "tag", title: tr("在 {0} 的電腦上執行", ownerName(x.owner)) }, tr("{0}的", ownerName(x.owner)))),
          h("small", { class: "clip", style: { display: "block" }, title: withAccount(p?.label || "", x.provider, x.account) + " " + x.use_model }, [p?.label || x.provider, !x.owner && accountName(x.provider, x.account), modelName(modelsOf(x), x.use_model), x.use_effort && effortName(x.use_effort)].filter(Boolean).join("・"))),
        h("button", { type: "button", class: "bare", "aria-label": tr("{0} 的選項", x.name), "aria-haspopup": "menu", hidden: !mayAct() && !mayEdit(x), onclick: (e) => memberMenu(e.currentTarget, x, lead) }, icon("dots"))),
        h("div", { class: "st" }, stateLine(x)),
        shared() && d.mission.team ? h("div", { class: "st", title: tr("別人請他做事時，最多做到這裡。由 {0} 決定。", (x.owner === S.me.id ? tr("你") : ownerName(x.owner))) }, canDo(x, x.permission)) : null,
        h("div", { class: "use num" }, h("span", {}, num(x.tokens) + " tokens"), (x.pays === "money" || x.cap !== null) && h("span", {}, money(x.spent_usd) + (x.cap !== null ? " / " + money(x.cap) : ""))),
        x.ctx > 0 && h("div", { class: "use num" + (x.ctx_need ? " long" : ""), title: tr("他目前記得的內容，每次回應都會重讀一次") }, h("span", {}, tr("對話長度{0}", (fullness(x) !== null ? " " + fullness(x) + "%" : ""))),
          x.ctx_need && mayEdit(x) && x.state !== "running" ? h("button", { type: "button", class: "link", onclick: () => compact(x) }, tr("壓縮")) : h("span", {}, num(x.ctx) + (x.ctx_max ? " / " + num(x.ctx_max) : ""))),
        x.cap !== null && meter(x.cap ? x.spent_usd / x.cap : 1, { color: agentColor(x), label: tr("{0} 的額度已用", x.name) }),
        x.day_cap !== null && x.day_cap !== undefined && h("small", { class: "num" }, tr("今天給團隊 {0} / {1}", money(x.day_used), money(x.day_cap))));
      }),
      boss() && button(tr("加入 agent"), addMembers, { icon: "plus" }),
    ];
  }

  function memberMenu(btn, x, lead) {
    const doit = (body, done) => act(null, () => patchMember(x.agent_id, body), done);
    const edit = mayEdit(x);
    menu(btn, [
      { label: tr("只看他的對話"), note: mayAct() ? tr("也能直接傳訊息給他") : "", icon: "chat", onclick: () => { if (solo()) toggleOpen(false); go("#/m/" + id + "/" + x.agent_id); } },
      canTalk(x) && { label: tr("在終端機打開這段對話"), icon: "term", disabled: !x.session_id, note: x.session_id ? tr("打開的是副本，聊的內容不會回到這個任務") : tr("還沒有對話內容"), onclick: () => openTalk(x) },
      S.me.host && x.owner && rootOf(x.owner) === "" && talkOf(x) && { label: tr("複製指令，在「{0}」打開", ownerName(x.owner)), icon: "copy", note: tr("打開的就是原本那段對話；等他做完再開"), onclick: () => copyText((x.provider === "claude" ? "claude --resume " : "codex resume ") + talkOf(x).sid) },
      canTalk(x) && x.session_id && !x.account && { label: tr("複製指令，在自己的終端機打開"), icon: "copy", note: talkOf(x) ? tr("打開的就是原本那段對話；等他做完再開") : tr("打開的是副本，聊的內容不會回到這個任務"),
        onclick: () => copyText(x.provider === "claude" ? "claude --resume " + x.session_id + (talkOf(x) ? "" : " --fork-session") : "codex " + (talkOf(x) ? "resume " : "fork ") + x.session_id) },
      (mayAct() || edit) && x.state === "running" && { label: tr("停止這一回合"), icon: "stop", onclick: () => doit({ action: "stop" }) },
      (mayAct() || edit) && (["paused", "blocked", "error"].includes(x.state) ? { label: tr("恢復工作"), icon: "play", onclick: () => doit({ action: "resume" }) } : { label: tr("暫停他"), note: tr("先不要派工作給他"), icon: "pause", onclick: () => doit({ action: "pause" }) }),
      edit && null,
      edit && !["demo", "custom", "live"].includes(x.provider) && { label: tr("模型與思考強度"), note: tr("只影響這個任務"), icon: "gear", onclick: () => pickModel(btn, x) },
      edit && { label: tr("用到多少就停…"), icon: "gauge", onclick: allocate },
      boss() && !lead && { label: tr("改由他當 leader"), icon: "crown", onclick: async () => {
        if (await confirmBox(tr("改由 {0} 當 leader？", x.name), tr("還沒驗收的任務會一起交給他。新的 leader 看不到前任的對話，建議接著用一兩句話說明目前的狀況。"), tr("換 leader"))) act(null, () => patch({ leader_id: x.agent_id }), tr("leader 換成 {0}", x.name));
      } },
      edit && x.provider !== "custom" && { label: tr("壓縮對話…"), icon: "pack", disabled: !x.compacts || !x.ctx || x.state === "running", onclick: () => compact(x),
        note: S.stale ? tr("重新啟動 AgentHub 後就能用") : !x.compacts ? tr("這家還不支援，請用「開始新的對話」") : !x.ctx ? tr("還沒有對話內容") : x.state === "running" ? tr("等這一回合做完") : tr("整理成摘要再繼續（{0}）", longness(x)) },
      edit && !talkOf(x) && { label: tr("開始新的對話"), note: tr("清掉他的記憶，適合換一件不相關的事"), icon: "refresh", onclick: () => renew(x) },
    ].filter((y) => y !== false));
  }

  const addMembers = () => addDialog({ have: d.members.map((x) => x.agent_id), note: h("p", { class: "note" }, icon("info"), tr("加入組員的 agent 之後，那位組員就看得到這個任務。")), save: (ids, at) => patch({ add_members: ids, at }) });

  function tasksPanel(open) {
    if (!d.tasks.length) return empty(tr("還沒有分工"), tr("leader 指派工作後會列在這裡。"));
    const rank = { blocked: 0, doing: 1, review: 2, todo: 3, done: 4, cancelled: 5 };
    return [h("div", { class: "p-note" }, h("small", {}, tr("leader 分派出去的工作")), help([tr("leader 把工作拆開分給隊友，每一項會列在這裡，按一下看細節。"), tr("「待驗收」是隊友已經做完，等 leader 檢查；「卡住」是需要別人幫忙才能繼續。")], tr("分工"))), ...[...d.tasks].sort((a, b) => rank[a.status] - rank[b.status] || a.num - b.num).map((t) => {
      const [label, cls] = TASK[t.status], who = mem(t.assignee), due = Math.abs(t.due || 0);
      const got = d.files.filter((f) => f.sender === t.assignee && f.ts >= t.created);
      return h("details", { class: "task", open: open.has("t" + t.id), data: { id: "t" + t.id } }, h("summary", {}, h("span", { class: "t" }, h("span", { class: "muted num" }, "#" + t.num), t.title),
        h("span", { class: "i" }, h("span", { class: "tag " + cls }, label), h("span", { class: "row", style: { gap: "5px" } }, avatar(who, "s"), who.name), h("span", {}, ago(t.updated)),
          due && !["done", "cancelled"].includes(t.status) ? h("span", { class: due < Date.now() / 1000 ? "status bad" : "" }, (due < Date.now() / 1000 ? tr("已超過期限 ") : tr("期限 ")) + when(due)) : null)),
      h("div", { class: "d stack tight" }, t.note && h("div", { class: "note" }, icon("info"), h("span", {}, t.note)), markdown(t.detail), got.length ? h("small", {}, tr("交付過的檔案：{0}", [...new Set(got.map((f) => f.name))].join(tr("、")))) : null));
    })];
  }

  load();
  return view;
}
