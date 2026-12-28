// 新任務：一個輸入框，下面選誰帶隊、誰參加、用什麼模型、在哪裡工作、最多花多少。
import { h, fill, refill, api, act, icon, avatar, modelName, effortName, button, dialog, field, menu, modelPop, money, moneyInput, popover, replace, stopPick, stopHint, toggle, empty, toast, pickFolder, help } from "./ui.js";
import { S, SPACE_HOME, active, callName, catalog, go, homes, mainOf, mayOpen, trusted, modelsOf, onPc, ownerName, pcName, providerOf, refresh, rootOf, shared, talkOf } from "./app.js";
import { accountName } from "./accounts.js";
import { baseName, demosLast, homeOf, makeAgent, placePick, ready, spare, spareIcon, spareNote } from "./roster.js";
import { pickCarry } from "./carry.js";
import { composer, touch } from "./composer.js";
import { examples, fresh, missionList, teamHome } from "./home.js";
import { alone, mates, whoDialog, whoText } from "./members.js";
import { askIcon } from "./power.js";
import { pays, usedNow } from "./quota.js";
import { tr } from "./words.js";

const recent = () => JSON.parse(localStorage.recentDirs || "[]");

export function newView() {
  const page = h("div", { class: "start" });
  if (!mayOpen() || !S.me.host && !active().length) return teamHome();
  if (!active().length) {
    fill(page, empty(tr("先加入第一個 agent"), tr("agent 是替你做事的 AI，例如 Claude Code 或 Codex。加入一個就能開始。"), button(tr("加入 agent"), () => go("#/team"), { class: "primary" })));
    return { el: page, title: tr("新任務"), on: (e) => { if (e.t === "boot" && active().length) go("#/new"); } };
  }
  const saved = JSON.parse(localStorage.lastCrew || "{}"), all = () => demosLast(active());
  const own = all().filter((a) => (a.owner === S.me.id || !a.owner && trusted()) && a.provider !== "live" && !talkOf(a)), real = own.filter((a) => a.provider !== "demo"), base = real.length ? real : own.length ? own : all();
  // 沿用上次的組合；但上次只是示範、現在有真的 agent 時，改選真的
  let known = [...new Set((saved.members || []).map(mainOf))].filter((i) => all().some((a) => a.id === i));
  if (real.length && !known.some((i) => real.some((a) => a.id === i))) known = [];
  const st = { members: new Set(known.length ? known : base.map((a) => a.id)), leader: null, over: {}, budget: saved.budget === undefined ? 5 : saved.budget, stop: saved.stop || null, even: !!saved.even, project: "", git: null, split: saved.split ?? null, people: new Set(), readers: new Set(), peer: true, turns: 40, title: "", rules: "", carry: null, at: {} };
  const chosen = sessionStorage.callAgent;          // 從用量頁叫來的
  if (chosen) { delete sessionStorage.callAgent; if (all().some((a) => a.id === mainOf(chosen))) { st.members = new Set([mainOf(chosen)]); st.at[mainOf(chosen)] = S.agents.find((a) => a.id === chosen).owner || ""; } }
  st.leader = st.members.has(mainOf(saved.leader)) ? mainOf(saved.leader) : [...st.members][0];
  // 這次在哪台電腦工作：選過的，不然就上次的；那台沒開就換一台開著的
  const at = (a) => homeOf(a, st.at[a.id] ?? saved.at?.[a.id]), movable = (a) => a.spots?.length > 1;
  const lead = () => all().find((a) => a.id === st.leader), crewList = () => all().filter((a) => st.members.has(a.id));
  const priv = () => crewList().some((a) => a.provider === "live");        // 自己開的對話只能用在只有自己看得到的任務
  const lenders = () => Object.fromEntries(crewList().filter((a) => at(a) && at(a) !== S.me.id).map((a) => [at(a), a.spots ? tr("有 agent 在這台工作") : tr("用了他的 agent，所以他看得到")]));
  const people = () => [...new Set([...(priv() ? [...st.people].filter((id) => rootOf(id) === rootOf(S.me.id)) : st.people), ...Object.keys(lenders())])];

  const who = h("span", { style: { display: "flex", "min-width": 0 } }), brain = h("span", { style: { display: "flex", "min-width": 0 } }), roster = h("div", { class: "roster" }), pills = h("div", { class: "pills" }), notes = h("div", { class: "stack tight" });
  const send = h("button", { type: "button", class: "btn primary send", "aria-label": tr("開始"), title: tr("開始（Enter）"), onclick: () => start() }, icon("send"));
  const box = composer({ key: "newDraft", label: tr("想完成的事"), drop: page, placeholder: tr("想完成什麼？例如：讀 data 資料夾裡的量測結果，一個 agent 整理成表格，另一個檢查有沒有算錯，最後給我一頁結論。"),
    bar: [who, h("span", { class: "grow" }), brain, send], submit: () => start(), input: () => { if (box) send.style.opacity = box.empty ? ".45" : "1"; } });

  // ---- 誰來做 ----
  function crewPop(btn) {
    const side = (a) => (a.spots || !a.owner && trusted() ? S.me.id : a.owner || ""), far = (o) => (o === S.me.id ? 0 : rootOf(o) === rootOf(S.me.id) ? 1 : 2);        // 自己的、自己的其他電腦、別人的
    const list = h("div", { class: "crew" }), groups = [...new Set(all().map(side))].sort((a, b) => far(a) - far(b));
    const row = (a) => {
      const on = st.members.has(a.id), p = modelsOf(a), bad = ready(a, at(a));
      return h("div", {}, h("label", {}, h("input", { type: "checkbox", checked: on, data: { a: a.id }, onchange: (e) => {
        if (e.target.checked) st.members.add(a.id); else st.members.delete(a.id);
        if (!st.members.has(st.leader)) st.leader = [...st.members][0] || null;
        redo('[data-a="' + a.id + '"]');
      } }), avatar(a), h("span", {}, h("b", { class: "clip", style: { display: "block" } }, callName(a)), h("small", { class: "clip" }, [a.spots && !movable(a) && a.owner && onPc(a.owner), p?.label || a.provider, !a.owner && accountName(a.provider, a.config?.account), modelName(p, a.model), a.effort && effortName(a.effort)].filter(Boolean).join("・")), bad && h("small", { style: { color: "var(--bad)" } }, bad))),
      on && movable(a) && placePick(a, at(a), (v) => { st.at[a.id] = v; redo('[data-p="' + a.id + '"]'); }),
      h("button", { type: "button", class: "crown", role: "radio", "aria-checked": String(st.leader === a.id), data: { l: a.id }, title: st.leader === a.id ? tr("他是這次的 leader") : tr("讓 {0} 當 leader", a.name), onclick: () => { st.members.add(a.id); st.leader = a.id; redo('[data-l="' + a.id + '"]'); } }, st.leader === a.id ? "leader" : tr("設為 leader")));
    };
    const extra = (x) => h("div", {}, h("label", {}, h("input", { type: "checkbox", onchange: async (e) => {
      const a = await act(e.target, () => makeAgent(x));
      if (!a) { e.target.checked = false; return; }
      await refresh(); st.members.add(a.id); st.leader ||= a.id; redo('[data-a="' + a.id + '"]');
    } }), spareIcon(x), h("span", {}, h("b", { class: "clip", style: { display: "block" } }, baseName(x.p)), h("small", { class: "clip" }, spareNote(x)))));
    const draw = () => {
      const demo = all().filter((a) => a.provider === "demo"), of = (g) => all().filter((a) => side(a) === g && a.provider !== "demo");
      fill(list, groups.filter((g) => of(g).length).map((g) => [shared() && h("h3", {}, g === S.me.id ? tr("我的") : tr("{0} 的", ownerName(g))), of(g).map(row)]), spare().length ? [h("h3", {}, tr("這台電腦上可以用，還沒加過")), spare().map(extra)] : null,
        demo.length ? [h("h3", {}, tr("示範用的 agent")), demo.map(row)] : null);
    };
    const redo = (focus) => { const top = list.scrollTop; draw(); list.scrollTop = top; list.querySelector(focus)?.focus(); drawAll(); };
    draw();
    popover(btn, h("div", { class: "pop" }, h("div", {}, h("h3", {}, tr("誰來做？")), h("small", {}, tr("leader 負責拆解工作、分給其他人，再向你回報。"))), list, S.me.host ? h("a", { href: "#/team" }, tr("管理 agent，或加入別家的 AI")) : trusted() && h("a", { href: "#/team" }, tr("看我所有的 agent")), homes().map((t) => h("a", { href: "/t/" + t.id + "/#/new" }, tr("用「{0}」電腦上的 agent 開新任務", t.team)))), { label: tr("選擇 agent 與 leader") });
  }

  // ---- 額度 ----
  /** 這次的 agent 花的是什麼：訂閱看百分比，用 API key 的才看金額。 */
  const plan = () => crewList().some((a) => ["percent", "tokens"].includes(pays(a))), paid = () => crewList().filter((a) => pays(a) === "money").length;
  function budgetPop(btn) {
    const el = h("div", { class: "pop" });
    const draw = () => {
      const chips = h("div", { class: "chips", role: "group", "aria-label": tr("最多花多少錢") }), opts = [1, 5, 20, null], n = paid();
      fill(chips, opts.map((v) => h("button", { type: "button", "aria-pressed": String(st.budget === v), onclick: () => { st.budget = v; draw(); drawPills(); } }, v === null ? tr("不限") : "$" + v)), moneyInput(opts.includes(st.budget) ? null : st.budget, (v) => { st.budget = v; draw(); drawPills(); }, tr("自訂")));
      chips.querySelector("input").setAttribute("aria-label", tr("自訂金額（美元）"));
      const subs = crewList().filter((a) => ["percent", "tokens"].includes(pays(a))), who = (list) => h("small", { class: "clip" }, list.map((a) => a.name).join(tr("、")));
      fill(el, plan() && [h("h3", {}, tr("訂閱制的 agent 用到多少就停？")), n > 0 && who(subs), stopPick(st.stop, S.settings.limit_stop, (v) => { st.stop = v; drawPills(); }, usedNow(subs)), h("small", {}, stopHint(S.settings.limit_stop, S.me.host))],
        n > 0 && [h("h3", {}, tr("用 API key 的 agent 最多花多少錢？")), plan() && who(crewList().filter((a) => pays(a) === "money")), chips,
          st.budget !== null && n > 1 && h("div", { class: "radio" }, [[false, tr("大家共用")], [true, tr("每人最多 {0}", money(Math.floor(st.budget / n * 100) / 100))]].map(([v, a]) => h("label", {}, h("input", { type: "radio", name: "split", checked: st.even === v, onchange: () => { st.even = v; drawPills(); } }), h("span", {}, a)))),
          h("small", {}, tr("依官方 API 牌價換算。用完就停下來等你，之後隨時可以調整。"))]);
      replace();
    };
    draw();
    popover(btn, el, { label: tr("用到多少就停") });
  }

  // ---- 在哪台電腦 ----
  function placeMenu(btn) {
    const crew = crewList().filter(movable), pcs = [...new Set(crew.flatMap((a) => a.spots.map((s) => s.at)))], spot = (a, p) => a.spots.find((s) => s.at === p);
    menu(btn, [...pcs.map((p) => {
      const can = crew.filter((a) => spot(a, p) && !spot(a, p).off), rest = crew.filter((a) => !spot(a, p));
      return { label: pcName(p), icon: "chip", checked: crew.every((a) => at(a) === p), disabled: !can.length, note: !can.length ? tr("沒有開著") : rest.length ? tr("{0} 不能在這台工作", rest.map(callName).join(tr("、"))) : undefined,
        onclick: () => { for (const a of can) st.at[a.id] = p; drawAll(); } };
    }), ...(crew.length > 1 ? [null, { label: tr("每個 agent 分開選…"), icon: "team", onclick: () => crewPop(btn) }] : [])]);
  }

  // ---- 其他 ----
  const useFolder = async (p) => { st.project = p; st.git = null; drawPills(); if (p) { const g = await api("GET", "git?path=" + encodeURIComponent(p)).catch(() => null); if (st.project === p) { st.git = g; drawPills(); } } };
  function folderMenu(btn) {
    const use = useFolder, base = S.settings.workspace;
    menu(btn, [{ label: tr("每個 agent 各用自己的資料夾"), note: tr("放在 {0}", base), icon: "team", checked: !st.project, onclick: () => use("") }, null,
      ...[...new Set([st.project, ...recent()].filter(Boolean))].slice(0, 6).map((p) => ({ label: p.split(/[\\/]/).filter(Boolean).pop() || p, note: p, icon: "folder", checked: st.project === p, onclick: () => use(p) })),
      { label: tr("選擇專案資料夾…"), note: tr("agent 直接在你的專案裡工作；git 專案可以讓每個 agent 各用自己的分支"), icon: "folder", onclick: async () => { const p = await pickFolder(st.project || recent()[0]); if (p) use(p); } }, null,
      { label: tr("換掉預設的位置…"), icon: "gear", onclick: async () => { const p = await pickFolder(base); if (p && p !== base && await act(null, () => api("POST", "settings", { workspace: p }), tr("之後的新任務都放在 {0}", p))) { S.settings.workspace = p; drawPills(); } } }]);
  }
  /** 接續之前的任務：帶入它的結論和檔案。 */
  async function carryOn(at) {
    const v = await pickCarry(at);
    if (!v) return;
    st.carry = v;
    if (v.project) useFolder(v.project); else drawPills();
    if (!touch) box.area.focus();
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
    const dir = (st.project || S.settings.workspace || "").split(/[\\/]/).filter(Boolean).pop(), extra = [st.title, st.rules.trim(), !st.peer, st.turns !== 40].filter(Boolean).length;
    const moving = crewList().filter(movable), places = new Set(moving.map(at));
    refill(pills, moving.length > 0 && pill("chip", [tr("在哪台電腦做？"), " ", h("b", {}, places.size > 1 ? tr("分開選了") : pcName([...places][0]))], placeMenu, tr("選好之後，這個任務都在那台做，不能中途換。對話和檔案都留在那台。")),
      S.me.host && crewList().some((a) => !at(a)) && pill("folder", [tr("在哪個資料夾工作？"), " ", h("b", {}, dir)], folderMenu, st.project || S.settings.workspace),
      st.git?.git && pill(split() ? "branch" : "folder", split() ? tr("各用自己的分支") : tr("共用同一份"), splitMenu, tr("agent 怎麼改專案裡的檔案")),
      (plan() || paid() > 0) && pill("gauge", [plan() && tr("額度用到 {0}% 就停", Math.min(st.stop || 100, S.settings.limit_stop)), paid() > 0 && (st.budget === null ? tr("金額不限") : tr("最多 {0}{1}", money(st.budget), (st.even && paid() > 1 ? tr("，平均分") : "")))].filter(Boolean).join("・"), budgetPop, tr("用到多少就停"), "dialog"),
      !st.carry && S.missions.length + (S.has_archived ? 1 : 0) > 0 && pill("send", tr("接續之前的任務"), () => carryOn(), tr("每個任務都是新的對話，agent 不記得其他任務。要接著做，可以帶入之前的結論和檔案"), "dialog"),
      mates().length > 0 && pill(alone(people()) ? "lock" : "people", alone(people()) ? tr("只有我看得到") : tr("{0}看得到", whoText(people())), () => (priv() ? toast(tr("用了你自己開的對話，這個任務只能自己看。"), "bad") : whoDialog({ on: st.people, readers: st.readers, must: lenders(), save: (ids, readers) => { st.people = new Set(ids); st.readers = new Set(readers); st.chose = true; drawPills(); } })), tr("誰可以參加這個任務"), "dialog"),
      pill("gear", tr("更多{0}", (extra ? tr("（{0}）", extra) : "")), more, tr("任務名稱、規則、連續回合數"), "dialog"),
      help([tr("這一排是這次任務的設定，不改也能直接開始。"), tr("資料夾：agent 在哪裡工作，開始後不能換。額度：用到多少就停下來。"), tr("輸入框左下角選誰參加、誰當 leader；右下角選 leader 用的模型；按中間的名字，可以換每個 agent 用的模型。")], tr("任務設定")));
    const c = st.carry;
    fill(notes, c && h("div", { class: "note" }, icon("send"), h("span", { class: "grow" }, tr("接續「{0}」：{1}", c.title, [c.text && tr("結論"), c.names.length && tr("{0} 個檔案", c.names.length), c.project && tr("同一個專案資料夾")].filter(Boolean).join(tr("、")))), button(tr("更改"), () => carryOn(c.mission), { class: "tiny" }), h("button", { type: "button", class: "bare", "aria-label": tr("不要接續"), title: tr("不要接續"), onclick: () => { st.carry = null; drawPills(); } }, icon("x", 15))),
      split() && st.git.dirty ? h("p", { class: "note" }, icon("info"), h("span", {}, tr("專案裡有 {0} 個檔案改了還沒 commit，agent 看不到這些修改。要他們看得到，先 commit 再開始。", st.git.dirty))) : null, crewList().some((a) => ready(a, at(a))) ? h("p", { class: "note warn" }, icon("alert"), h("span", {}, tr("{0}。", crewList().filter((a) => ready(a, at(a))).map((a) => tr("{0}：{1}", callName(a), ready(a, at(a)))).join(tr("；"))), S.me.host && crewList().some((a) => !at(a) && ready(a, "")) && h("a", { href: "#/team" }, tr("前往處理")))) : null);
  }
  /** 這次會用到的每個 agent：誰的 agent、什麼模型、思考強度。 */
  function drawRoster() {
    const l = lead(), list = [l, ...crewList().filter((a) => a !== l)].filter(Boolean);
    refill(roster, list.slice(0, 6).map((a) => {
      const p = modelsOf(a), { model, effort } = use(a), plain = fixed(a);
      return h("button", { type: "button", class: "who", title: plain ? tr("選擇 agent 與 leader") : tr("{0} 這次用的模型和思考強度", a.name), "aria-haspopup": "dialog", onclick: (e) => (plain ? crewPop : brainPop)(e.currentTarget, a) }, avatar(a, "s"), h("b", {}, callName(a)), a === l && list.length > 1 && h("span", { class: "tag lead" }, "leader"),
        h("span", { class: "muted" }, [a.spots ? (at(a) || movable(a)) && onPc(at(a)) : shared() && !(trusted() && !a.owner) && !a.name.startsWith(ownerName(a.owner)) && ownerName(a.owner), !plain && modelName(p, model), !plain && (effort ? tr("思考強度{0}", effortName(effort)) : tr("思考強度用預設"))].filter(Boolean).join("・")), !plain && icon("down", 12));
    }), h("button", { type: "button", class: "who muted", "aria-haspopup": "dialog", title: tr("選擇 agent 與 leader"), onclick: (e) => crewPop(e.currentTarget) }, icon("plus", 14), tr("加入 agent")), list.length > 6 && h("small", {}, tr("還有 {0} 個 agent", (list.length - 6))));
  }
  /** 每個 agent 這次用的模型：沒有另外選就是他自己的設定。 */
  const fixed = (a) => ["demo", "custom", "live"].includes(a.provider), use = (a) => st.over[a.id] || { model: a.model, effort: a.effort };
  function brainPop(btn, a, right) {
    modelPop(btn, modelsOf(a), use(a), (v) => { if (v.model === a.model && v.effort === (a.effort || "")) delete st.over[a.id]; else st.over[a.id] = v; drawBrain(); drawRoster(); }, { title: tr("{0} 這次用的模型", a.name), right, note: tr("只影響這個任務，開始後也能隨時更換。") });
  }
  function drawBrain() {
    const l = lead(), v = l && use(l);
    refill(brain, l && !fixed(l) && h("button", { type: "button", class: "bare", "aria-haspopup": "dialog", title: tr("leader 這次用的模型"), onclick: (e) => brainPop(e.currentTarget, l, true) }, h("span", { class: "clip whole" }, callName(l) + tr("：")), h("span", { class: "clip slim" }, modelName(modelsOf(l), v.model)), v.effort && h("span", { class: "muted word" }, effortName(v.effort)), icon("down", 14)));
  }
  function drawAll() {
    const l = lead(), rest = crewList().filter((a) => a !== l);
    refill(who, h("button", { type: "button", class: "bare", "aria-haspopup": "dialog", title: tr("選擇 agent 與 leader"), onclick: (e) => crewPop(e.currentTarget) },
      l ? [h("span", { class: "stackup" }, [l, ...rest].slice(0, 5).map((a) => avatar(a, "s"))), h("span", { class: "clip" }, callName(l) + (rest.length ? tr(" 帶領 {0}", (rest.length === 1 ? callName(rest[0]) : tr("{0} 個 agent", rest.length))) : tr(" 自己做")))] : tr("選擇 agent"), icon("down", 14)));
    drawBrain();
    drawRoster();
    drawPills();
  }

  async function start() {
    if (send.disabled || !box.check()) return;
    const l = lead();
    if (!l) return toast(tr("請至少選一個 agent"), "bad");
    const over = Object.fromEntries(Object.entries(st.over).filter(([i]) => st.members.has(i))), first = [...box.area.value.trim().split("\n")[0]];
    const cash = crewList().filter((a) => pays(a) === "money"), caps = st.even && cash.length > 1 && st.budget !== null ? Object.fromEntries(cash.map((a) => [a.id, Math.floor(st.budget / cash.length * 100) / 100])) : {};
    const m = await act(send, () => api("POST", "missions", { text: box.area.value, title: st.title.trim() || (first.length > 80 ? first.slice(0, 79).join("") + "…" : first.join("")) || box.uploads[0].name, members: [...st.members], leader_id: st.leader, models: over, caps, at: Object.fromEntries(crewList().filter((a) => a.spots && at(a) !== (a.owner || "")).map((a) => [a.id, at(a)])),
      budget_usd: cash.length ? st.budget : null, stop_pct: plan() ? st.stop : null, project_dir: st.project, split: split(), people: people(), ...(st.chose ? { readers: [...st.readers] } : {}), rules: st.rules.trim(), max_auto_turns: st.turns, peer_chat: st.peer, uploads: box.uploads, carry: st.carry && { mission: st.carry.mission, text: st.carry.text, files: st.carry.files } }));
    if (!m) return;
    localStorage.started = 1;
    localStorage.lastCrew = JSON.stringify({ members: [...st.members], leader: st.leader, at: Object.fromEntries(crewList().filter(movable).map((a) => [a.id, at(a)])), budget: st.budget, stop: st.stop, even: st.even, split: st.split });
    if (st.project) localStorage.recentDirs = JSON.stringify([st.project, ...recent().filter((x) => x !== st.project)].slice(0, 6));
    box.clear();
    S.missions = await api("GET", "missions").catch(() => S.missions);
    go("#/m/" + m.id);
  }

  drawAll(); send.style.opacity = box.empty ? ".45" : "1";
  const hour = new Date().getHours(), hi = hour < 5 ? tr("夜深了") : hour < 11 ? tr("早安") : hour < 18 ? tr("午安") : tr("晚安");
  const intro = fresh() || !S.missions.length, going = h("section", { class: "stack tight goings" }), list = () => { going.hidden = !S.missions.length; fill(going, h("h2", {}, trusted() ? tr("最近的任務") : tr("團隊正在做的事")), missionList(3)); };
  going.classList.toggle("wide", intro && !trusted()); list();
  fill(page, h("h1", {}, tr("{0}，想完成什麼？", (intro && !trusted() ? tr("歡迎，{0}", S.me.name) : hi))), h("p", { class: "muted sub" }, tr("{0}用平常說話的方式寫就好。leader 會把工作分給其他 agent，收齊後再回覆你。", (trusted() ? "" : tr("這是 {0} 的團隊。", S.team_name)))), box.el, roster, pills, notes, askIcon(), intro && examples(box.area), going);
  if (!touch) setTimeout(() => box.area.focus({ preventScroll: true }));
  if (sessionStorage.carry) { const at = sessionStorage.carry; delete sessionStorage.carry; setTimeout(() => carryOn(at)); }
  const steps = () => [[box.el, tr("寫下想完成的事"), tr("像平常傳訊息一樣寫就好。檔案可以直接拖進來。")], [roster, tr("這次誰來做"), tr("按名字可以換他這次用的模型。要換人、加人或換誰當 leader，按「加入 agent」。leader 負責分工，最後回報給你。")], [pills, tr("想設限制的話"), tr("例如最多花多少、在哪個資料夾工作。不改也能直接開始。")]];
  return { el: page, title: tr("新任務"), tour: steps, missions: list, on: (e) => { if (e.t === "boot") { if (!mayOpen() || !active().length) return go("#/new"); for (const i of st.members) if (!all().some((a) => a.id === i)) st.members.delete(i); if (!st.members.has(st.leader)) st.leader = [...st.members][0] || null; if (!document.querySelector(".menu")) drawAll(); } } };
}
