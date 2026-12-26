// 新任務：一個輸入框，下面選誰帶隊、誰參加、用什麼模型、在哪裡工作、最多花多少。
import { h, fill, refill, api, act, icon, avatar, modelName, effortName, button, dialog, field, menu, modelPop, money, moneyInput, popover, replace, toggle, empty, toast, pickFolder, help } from "./ui.js";
import { S, SPACE_HOME, active, go, modelsOf, online, ownerName, providerOf, shared } from "./app.js";
import { accountName, loginOf, withAccount } from "./accounts.js";
import { composer, touch } from "./composer.js";
import { examples, fresh, missionList, teamHome } from "./home.js";
import { mates, whoDialog, whoText } from "./members.js";
import { tr } from "./words.js";

/** 還不能工作的原因；可以就回傳空字串。 */
export function ready(a) {
  if (a.owner) return !online(a.owner) ? tr("{0} 的電腦離線中", ownerName(a.owner)) : a.remote?.why || "";
  if (a.away) return a.away;
  const p = providerOf(a.provider);
  if (!p || p.installed === null) return "";
  if (!p.installed) return tr("{0} 沒有安裝或沒有啟動", p.label);
  const acc = a.config?.account || "";
  if (loginOf(p, acc) === false) return withAccount(p.label, p.id, acc) + (p.api ? tr(" 還沒有設定 API key") : tr(" 尚未登入"));
  return "";
}

const recent = () => JSON.parse(localStorage.recentDirs || "[]");

export function newView() {
  const page = h("div", { class: "start" });
  if (S.me.readonly || !S.me.host && !active().length) return teamHome();
  if (!active().length) {
    fill(page, empty(tr("先加入第一個 agent"), tr("agent 是替你做事的 AI，例如 Claude Code 或 Codex。加入一個就能開始。"), button(tr("加入 agent"), () => go("#/team"), { class: "primary" })));
    return { el: page, title: tr("新任務"), on: (e) => { if (e.t === "boot" && active().length) go("#/new"); } };
  }
  const saved = JSON.parse(localStorage.lastCrew || "{}"), all = active;
  const own = all().filter((a) => (a.owner === S.me.id || !a.owner && S.me.host) && a.provider !== "live"), real = own.filter((a) => a.provider !== "demo"), base = real.length ? real : own.length ? own : all();
  // 沿用上次的組合；但上次只是示範、現在有真的 agent 時，改選真的
  let known = (saved.members || []).filter((i) => all().some((a) => a.id === i));
  if (real.length && !known.some((i) => real.some((a) => a.id === i))) known = [];
  const st = { members: new Set(known.length ? known : base.map((a) => a.id)), leader: null, over: {}, budget: saved.budget === undefined ? 5 : saved.budget, even: !!saved.even, project: "", git: null, split: saved.split ?? null, people: new Set(), peer: true, turns: 40, title: "", rules: "" };
  st.leader = st.members.has(saved.leader) ? saved.leader : [...st.members][0];
  const lead = () => all().find((a) => a.id === st.leader), crewList = () => all().filter((a) => st.members.has(a.id));
  const others = () => crewList().some((a) => (a.owner || "") !== S.me.id);
  const priv = () => crewList().some((a) => a.provider === "live");        // 自己開的對話只能用在只有自己看得到的任務
  const lenders = () => Object.fromEntries(crewList().filter((a) => a.owner && a.owner !== S.me.id).map((a) => [a.owner, tr("用了他的 agent，所以他看得到")]));
  const people = () => (priv() ? [] : [...new Set([...st.people, ...Object.keys(lenders())])]);

  const who = h("span", { style: { display: "flex", "min-width": 0 } }), brain = h("span", { style: { display: "flex", "min-width": 0 } }), roster = h("div", { class: "roster" }), pills = h("div", { class: "pills" }), notes = h("div", { class: "stack tight" });
  const send = h("button", { type: "button", class: "btn primary send", "aria-label": tr("開始"), title: tr("開始（Enter）"), onclick: () => start() }, icon("send"));
  const box = composer({ key: "newDraft", label: tr("想完成的事"), drop: page, placeholder: tr("想完成什麼？例如：讀 data 資料夾裡的量測結果，一個 agent 整理成表格，另一個檢查有沒有算錯，最後給我一頁結論。"),
    bar: [who, h("span", { class: "grow" }), brain, send], submit: () => start(), input: () => { if (box) send.style.opacity = box.empty ? ".45" : "1"; } });

  // ---- 誰來做 ----
  function crewPop(btn) {
    const list = h("div", { class: "crew" }), groups = [...new Set(all().map((a) => a.owner || ""))].sort((a, b) => (a !== S.me.id) - (b !== S.me.id));
    const row = (a) => {
      const on = st.members.has(a.id), p = modelsOf(a), bad = ready(a);
      return h("div", {}, h("label", {}, h("input", { type: "checkbox", checked: on, data: { a: a.id }, onchange: (e) => {
        if (e.target.checked) st.members.add(a.id); else st.members.delete(a.id);
        if (!st.members.has(st.leader)) { st.leader = [...st.members][0] || null; st.over = {}; }
        redo('[data-a="' + a.id + '"]');
      } }), avatar(a), h("span", {}, h("b", { class: "clip", style: { display: "block" } }, a.name), h("small", { class: "clip" }, [p?.label || a.provider, !a.owner && accountName(a.provider, a.config?.account), modelName(p, a.model), a.effort && effortName(a.effort)].filter(Boolean).join("・")), bad && h("small", { style: { color: "var(--bad)" } }, bad))),
      h("button", { type: "button", class: "crown", role: "radio", "aria-checked": String(st.leader === a.id), data: { l: a.id }, title: st.leader === a.id ? tr("他是這次的 leader") : tr("讓 {0} 當 leader", a.name), onclick: () => { st.members.add(a.id); if (st.leader !== a.id) { st.leader = a.id; st.over = {}; } redo('[data-l="' + a.id + '"]'); } }, st.leader === a.id ? "leader" : tr("設為 leader")));
    };
    const draw = () => fill(list, groups.map((g) => [shared() && h("h3", {}, g === S.me.id ? tr("我的") : tr("{0} 的", ownerName(g))), all().filter((a) => (a.owner || "") === g).map(row)]));
    const redo = (focus) => { const top = list.scrollTop; draw(); list.scrollTop = top; list.querySelector(focus)?.focus(); drawAll(); };
    draw();
    popover(btn, h("div", { class: "pop" }, h("div", {}, h("h3", {}, tr("誰來做？")), h("small", {}, tr("leader 負責拆解工作、分給其他人，再向你回報。"))), list, S.me.host && h("a", { href: "#/team" }, tr("管理 agent"))), { label: tr("選擇 agent 與 leader") });
  }

  // ---- 額度 ----
  function budgetPop(btn) {
    const chips = h("div", { class: "chips", role: "group", "aria-label": tr("總額度") }), opts = [1, 5, 20, null], split = h("div");
    const draw = () => {
      fill(chips, opts.map((v) => h("button", { type: "button", "aria-pressed": String(st.budget === v), onclick: () => { st.budget = v; draw(); drawPills(); } }, v === null ? tr("不限") : "$" + v)), moneyInput(opts.includes(st.budget) ? null : st.budget, (v) => { st.budget = v; draw(); drawPills(); }, tr("自訂")));
      chips.querySelector("input").setAttribute("aria-label", tr("自訂總額度（美元）"));
      const n = st.members.size;
      fill(split, st.budget !== null && n > 1 && h("div", { class: "radio" }, [[false, tr("大家共用"), tr("leader 可以依工作量再分配。")], [true, tr("每人一樣多"), tr("每位最多 {0}，用完就停下來等你。", money(Math.floor(st.budget / n * 100) / 100))]].map(([v, a, b]) =>
        h("label", {}, h("input", { type: "radio", name: "split", checked: st.even === v, onchange: () => { st.even = v; drawPills(); } }), h("span", {}, a, h("small", {}, b))))));
      replace();
    };
    draw();
    popover(btn, h("div", { class: "pop" }, h("h3", {}, tr("這個任務最多花多少")), chips, split, h("small", {}, tr("約當美元，用官方 API 牌價換算。用完就停下來等你，之後隨時可以調整。"))), { label: tr("額度") });
  }

  // ---- 其他 ----
  function folderMenu(btn) {
    const use = async (p) => { st.project = p; st.git = null; drawPills(); if (p) { const g = await api("GET", "git?path=" + encodeURIComponent(p)).catch(() => null); if (st.project === p) { st.git = g; drawPills(); } } };
    menu(btn, [{ label: tr("每個 agent 各用自己的資料夾"), note: tr("成果用傳檔案交換，不會互相覆蓋"), icon: "team", checked: !st.project, onclick: () => use("") }, null,
      ...[...new Set([st.project, ...recent()].filter(Boolean))].slice(0, 6).map((p) => ({ label: p.split(/[\\/]/).filter(Boolean).pop() || p, note: p, icon: "folder", checked: st.project === p, onclick: () => use(p) })),
      { label: tr("選擇專案資料夾…"), note: tr("agent 直接在你的專案裡工作；git 專案可以讓每個 agent 各用自己的分支"), icon: "folder", onclick: async () => { const p = await pickFolder(st.project || recent()[0]); if (p) use(p); } }]);
  }
  /** 用 git 專案時，每個 agent 各用自己的分支；兩個以上 agent 時預設這樣。 */
  const split = () => !!(st.project && st.git?.git) && (st.split ?? st.members.size > 1);
  function splitMenu(btn) {
    const use = (v) => { st.split = v; drawPills(); };
    menu(btn, [{ label: tr("各用自己的分支"), note: tr("改同一個檔案也不會互相覆蓋。做完由你決定合併回專案"), icon: "branch", checked: split(), onclick: () => use(true) },
      { label: tr("共用同一份"), note: tr("大家直接改專案裡的檔案，馬上看得到"), icon: "folder", checked: !split(), onclick: () => use(false) }]);
  }
  function more() {
    dialog(tr("更多選項"), (close) => {
      const v = { ...st }, rules = h("textarea", { rows: 5, value: st.rules, placeholder: tr("省略時使用{0}共用規則", (S.me.host ? tr("「設定」頁的") : "")) });
      return h("form", { onsubmit: (e) => { e.preventDefault(); Object.assign(st, { title: v.title, peer: v.peer, turns: v.turns, rules: rules.value }); drawPills(); close(); } },
        field(tr("任務名稱"), h("input", { maxlength: 80, value: st.title, placeholder: tr("省略時取內容的第一句"), oninput: (e) => { v.title = e.target.value; } })),
        toggle(tr("agent 之間可以直接溝通"), st.peer, (x) => { v.peer = x; }, tr("關閉後，agent 只能和 leader 說話。")),
        field(tr("連續自動進行幾回合後停下來問你"), h("input", { type: "number", min: 1, max: 1000, value: st.turns, oninput: (e) => { v.turns = Number(e.target.value) || 40; } })),
        field(tr("這個任務專用的規則"), rules), h("footer", {}, button(tr("取消"), () => close()), h("button", { class: "btn primary" }, tr("套用"))));
    });
  }

  const pill = (ic, label, onclick, title, pop = "menu") => h("button", { type: "button", class: "pill", title, "aria-haspopup": pop, onclick: (e) => onclick(e.currentTarget) }, icon(ic, 16), h("span", { class: "clip" }, label));
  function drawPills() {
    const dir = st.project.split(/[\\/]/).filter(Boolean).pop(), extra = [st.title, st.rules.trim(), !st.peer, st.turns !== 40].filter(Boolean).length;
    refill(pills, S.me.host && pill("folder", dir || tr("各自的資料夾"), folderMenu, tr("在哪裡工作{0}", (st.project ? tr("：{0}", st.project) : ""))),
      st.git?.git && pill(split() ? "branch" : "folder", split() ? tr("各用自己的分支") : tr("共用同一份"), splitMenu, tr("agent 怎麼改專案裡的檔案")),
      pill("gauge", st.budget === null ? tr("不限額度") : tr("最多 {0}{1}", money(st.budget), (st.even && st.members.size > 1 ? tr("，平均分") : "")), budgetPop, tr("額度"), "dialog"),
      mates().length > 0 && pill(people().length || !S.me.host ? "people" : "lock", people().length || !S.me.host ? tr("{0}看得到", whoText(people())) : tr("只有我看得到"), () => (priv() ? toast(tr("用了你自己開的對話，這個任務只能自己看。"), "bad") : whoDialog({ on: st.people, must: lenders(), save: (ids) => { st.people = new Set(ids); drawPills(); } })), tr("誰可以參加這個任務"), "dialog"),
      pill("gear", tr("更多{0}", (extra ? tr("（{0}）", extra) : "")), more, tr("任務名稱、規則、連續回合數"), "dialog"),
      help([tr("這一排是這次任務的設定，不改也能直接開始。"), tr("資料夾：agent 在哪裡工作。最多多少：這個任務的花費上限，用完會停下來問你。"), tr("輸入框左下角選誰參加、誰當 leader；右下角選 leader 用的模型。")], tr("任務設定")));
    fill(notes, split() && st.git.dirty ? h("p", { class: "note" }, icon("info"), h("span", {}, tr("專案裡有 {0} 個檔案改了還沒 commit，agent 看不到這些修改。要他們看得到，先 commit 再開始。", st.git.dirty))) : null, crewList().filter(ready).length ? h("p", { class: "note warn" }, icon("alert"), h("span", {}, tr("{0}。", crewList().filter(ready).map((a) => tr("{0}：{1}", a.name, ready(a))).join(tr("；"))), S.me.host && crewList().some((a) => !a.owner && ready(a)) && h("a", { href: "#/team" }, tr("前往處理")))) : null);
  }
  /** 這次會用到的每個 agent：誰的 agent、什麼模型、思考強度。 */
  function drawRoster() {
    const l = lead(), list = [l, ...crewList().filter((a) => a !== l)].filter(Boolean);
    refill(roster, list.slice(0, 6).map((a) => {
      const p = modelsOf(a), over = a === l && st.over.model, model = over ? st.over.model : a.model, effort = over ? st.over.effort : a.effort, plain = ["demo", "custom", "live"].includes(a.provider);
      return h("button", { type: "button", class: "who", title: tr("換 agent 或 leader"), "aria-haspopup": "dialog", onclick: (e) => crewPop(e.currentTarget) }, avatar(a, "s"), h("b", {}, a.name), a === l && list.length > 1 && h("span", { class: "tag lead" }, "leader"),
        h("span", { class: "muted" }, [shared() && !a.name.startsWith(ownerName(a.owner)) && ownerName(a.owner), !plain && modelName(p, model), !plain && (effort ? tr("思考強度{0}", effortName(effort)) : tr("思考強度用預設"))].filter(Boolean).join("・")));
    }), list.length > 6 && h("small", {}, tr("還有 {0} 個 agent", (list.length - 6))));
  }
  function drawAll() {
    const l = lead(), rest = crewList().filter((a) => a !== l);
    refill(who, h("button", { type: "button", class: "bare", "aria-haspopup": "dialog", title: tr("選擇 agent 與 leader"), onclick: (e) => crewPop(e.currentTarget) },
      l ? [h("span", { class: "stackup" }, [l, ...rest].slice(0, 5).map((a) => avatar(a, "s"))), h("span", { class: "clip" }, l.name + (rest.length ? tr(" 帶領 {0}", (rest.length === 1 ? rest[0].name : tr("{0} 個 agent", rest.length))) : tr(" 自己做")))] : tr("選擇 agent"), icon("down", 14)));
    const p = l && modelsOf(l), cur = { model: st.over.model || l?.model, effort: st.over.model ? st.over.effort : l?.effort };
    refill(brain, l && !["demo", "custom", "live"].includes(l.provider) && h("button", { type: "button", class: "bare", "aria-haspopup": "dialog", title: tr("leader 這次用的模型"), onclick: (e) => modelPop(e.currentTarget, p, cur, (v) => { st.over = v; Object.assign(cur, v); fill(e0, label()); drawRoster(); }, { title: tr("leader 這次用的模型"), right: true, note: tr("其他 agent 用各自的預設，開始後也能隨時更換。") }) }, null));
    const e0 = brain.firstChild, label = () => [h("span", { class: "clip" }, modelName(p, cur.model)), cur.effort && h("span", { class: "muted word" }, effortName(cur.effort)), icon("down", 14)];
    if (e0) fill(e0, label());
    drawRoster();
    drawPills();
  }

  async function start() {
    if (send.disabled || !box.check()) return;
    const l = lead(), n = st.members.size;
    if (!l) return toast(tr("請至少選一個 agent"), "bad");
    const over = st.over.model && (st.over.model !== l.model || st.over.effort !== l.effort) ? st.over : null, first = box.area.value.trim().split("\n")[0];
    const caps = st.even && n > 1 && st.budget !== null ? Object.fromEntries([...st.members].map((i) => [i, Math.floor(st.budget / n * 100) / 100])) : {};
    const m = await act(send, () => api("POST", "missions", { text: box.area.value, title: st.title.trim() || (first.length > 28 ? first.slice(0, 28) + "…" : first) || box.uploads[0].name, members: [...st.members], leader_id: st.leader, leader_model: over, caps,
      budget_usd: st.budget, project_dir: st.project, split: split(), people: people(), rules: st.rules.trim(), max_auto_turns: st.turns, peer_chat: st.peer, uploads: box.uploads }));
    if (!m) return;
    localStorage.started = 1;
    localStorage.lastCrew = JSON.stringify({ members: [...st.members], leader: st.leader, budget: st.budget, even: st.even, split: st.split });
    if (st.project) localStorage.recentDirs = JSON.stringify([st.project, ...recent().filter((x) => x !== st.project)].slice(0, 6));
    box.clear();
    S.missions = await api("GET", "missions").catch(() => S.missions);
    go("#/m/" + m.id);
  }

  drawAll(); send.style.opacity = box.empty ? ".45" : "1";
  const hour = new Date().getHours(), hi = hour < 5 ? tr("夜深了") : hour < 11 ? tr("早安") : hour < 18 ? tr("午安") : tr("晚安");
  const intro = fresh() || !S.missions.length, going = h("section", { class: "stack tight goings" }), list = () => { going.hidden = !S.missions.length; fill(going, h("h2", {}, S.me.host ? tr("最近的任務") : tr("團隊正在做的事")), missionList(3)); };
  going.classList.toggle("wide", intro && !S.me.host); list();
  fill(page, h("h1", {}, tr("{0}，想完成什麼？", (intro && !S.me.host ? tr("歡迎，{0}", S.me.name) : hi))), h("p", { class: "muted sub" }, tr("{0}用平常說話的方式寫就好。leader 會把工作分給其他 agent，收齊後再回覆你。", (S.me.host ? "" : tr("這是 {0} 的團隊。", S.team_name)))), box.el, roster, pills, notes, intro && examples(box.area), going);
  if (!touch) setTimeout(() => box.area.focus({ preventScroll: true }));
  const steps = () => [[box.el, tr("寫下想完成的事"), tr("像平常傳訊息一樣寫就好。檔案可以直接拖進來。")], [roster, tr("這次誰來做"), tr("按名字可以換人，或換誰當 leader。leader 負責分工，最後回報給你。")], [pills, tr("想設限制的話"), tr("例如最多花多少、在哪個資料夾工作。不改也能直接開始。")]];
  return { el: page, title: tr("新任務"), tour: steps, missions: list, on: (e) => { if (e.t === "boot") { if (S.me.readonly || !active().length) return go("#/new"); for (const i of st.members) if (!all().some((a) => a.id === i)) st.members.delete(i); if (!st.members.has(st.leader)) { st.leader = [...st.members][0] || null; st.over = {}; } if (!document.querySelector(".menu")) drawAll(); } } };
}
