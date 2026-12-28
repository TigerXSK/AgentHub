// 進入點：登入、共用狀態、路由、側欄、搜尋、即時事件。
import { h, fill, api, localApi, spaceApi, url, SPACE, act, icon, toast, bytes, toggle, withHelp, avatar, brand, kinds, shades, button, menu, dialog, confirmBox, closeMenus, segments, onBack, touch, copyText } from "./ui.js";
import { missionView } from "./mission.js";
import { newView } from "./create.js";
import { usageView } from "./usage.js";
import { teamView, welcomeView } from "./team.js";
import { peopleView, joinDialog, closePublic } from "./people.js";
import { settingsView } from "./settings.js";
import { mustRestart, restart, shutdown, update } from "./power.js";
import { quotaBox, readNow, stale } from "./quota.js";
import { endTour, teamHome, tour } from "./home.js";
import { addDialog } from "./roster.js";
import { AUTO, CHOICE, LANG, LANGS, tr } from "./words.js";

export const S = { agents: [], missions: [], providers: [], settings: {}, limits: [], accounts: [], host_status: {}, people: [], teams: [], me: { id: "", name: "", host: true } };
export const agentOf = (id) => S.agents.find((a) => a.id === id);
export const providerOf = (id) => S.providers.find((p) => p.id === id);
export const personOf = (id) => S.people.find((p) => p.id === id);
/** 這一筆是誰的：同一個人的其他電腦和手機歸在他名下，回傳那個人的代號。 */
export const rootOf = (id, list = S.people) => { const of = list.find((p) => p.id === id)?.of; return of !== undefined && list.some((p) => p.id === of) ? of : id; };
/** 接著使用者原本的哪一段對話；不是這種 agent 就沒有。 */
export const talkOf = (a) => a?.config?.talk || S.agents.find((x) => x.id === a?.agent_id)?.config?.talk;
/** 幫手只屬於某一個任務，不列在可以選的 agent 裡。 */
export const eachAgent = () => S.agents.filter((a) => !a.archived && !a.config?.only && (!a.owner || a.remote?.on));
/** 可以選的 agent。同一個 agent 在自己的好幾台電腦上都有時，只列代表的那一個。 */
export const active = () => eachAgent().filter((a) => !a.main || a.main === a.id);
/** 代表這一筆的是哪一個 agent。 */
export const mainOf = (id) => S.agents.find((a) => a.id === id)?.main || id;
/** 自己的 agent 只寫名字，在哪台電腦另外寫。 */
export const callName = (a) => (a.owner && a.spots && a.remote?.name) || a.name;
/** 看得到、叫得動使用者所有的 agent：在他自己的電腦上，或在他同意過的手機和另一台電腦上。 */
export const trusted = () => !!(S.me.host || S.me.trust);
/** 這台電腦也是別的團隊主人的，而且他同意從這裡叫他所有的 agent。 */
export const homes = () => (S.me.host ? S.teams || [] : []).filter((t) => t.own && t.trust && !t.out && t.online);
const thisPc = (at) => (S.me.host ? !at : !!SPACE && at === S.me.id);
/** 在自己的哪一台電腦工作，放在句子裡用。 */
export const onPc = (at) => (thisPc(at) ? tr("在這台電腦") : tr("在「{0}」", pcName(at)));
/** 自己的哪一台電腦；空字串是開團隊的那一台。 */
export const pcName = (at) => (thisPc(at) ? tr("這台電腦") : at ? personOf(at)?.name || "" : S.me.pc || S.team_name);
/** 有其他人一起工作時，才需要說明東西是誰的。 */
export const shared = () => S.people.length > 1;
/** agent 是誰的：「我」或名字。 */
export const ownerName = (owner) => ((owner || "") === S.me.id ? tr("我") : personOf(owner || "")?.name || tr("已離開的人"));
/** 可以選哪些模型：看這個 agent 用的帳號；組員的 agent 以他電腦上的清單為準。x 可以是 agent，也可以是任務裡的一筆。 */
export function modelsOf(x) {
  const p = providerOf(x.provider), a = agentOf(x.agent_id || x.id);
  if (a?.owner) return a.remote?.models?.length ? { ...p, models: a.remote.models, efforts: a.remote.efforts || p?.efforts } : p;
  return catalog(p, x.account ?? x.config?.account);
}
/** 這家公司，換成某個帳號能用的模型。只有別的帳號才有的放在 barred，畫面上用灰字列出來。 */
export function catalog(p, acc) {
  const own = acc ? S.accounts.find((a) => a.id === acc) : p;
  return p?.multi && own?.asked ? { ...p, models: own.models, barred: p.all.filter((m) => !own.models.some((x) => x.id === m.id)) } : acc && p?.multi ? { ...p, asked: false } : p;
}
/** 從別人的團隊回到自己的 AgentHub。 */
export const SPACE_HOME = (hash = "") => { location.href = "/" + hash; };
export const online = (owner) => !owner || personOf(owner)?.online !== false;
export const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };

const side = document.getElementById("side"), main = document.getElementById("main");
const narrow = matchMedia("(max-width: 860px)");
let view = null;       // 目前的畫面：{el, on(event), close()}
let archived = null;   // 展開「已封存」時的清單

export async function refresh() {
  const r = await api("GET", "bootstrap");
  if (!r.me) throw Object.assign(new Error(tr("正在執行的還是舊版")), { old: true });
  if (S.version && r.version !== S.version) { location.reload(); return new Promise(() => {}); }     // AgentHub 換了版本，畫面也要換
  const knew = new Set((S.waiting || r.waiting || []).map((p) => p.id)), fresh = (r.waiting || []).filter((p) => !knew.has(p.id));
  Object.assign(S, r);
  if (fresh.length) toast(tr("{0} 想加入你的團隊，請到「組員」頁決定。", fresh.map((p) => p.name).join(", ")));
  if (SPACE) S.teams = await localApi("GET", "teams").then((r) => r.teams).catch(() => S.teams);
  const seen = {};
  for (const a of S.agents) {
    const from = kinds[a.id] = a.provider === "live" ? a.config.kind || "live" : a.provider, b = brand(from);
    shades[a.id] = a.archived || !b ? 0 : (seen[b] = (seen[b] ?? -1) + 1);
  }
  drawSide();
  reloadOthers();
}

/** 側欄也列出其他地方的任務：在自己的 AgentHub 時是別人團隊裡的，在別人的團隊時還有自己電腦上的。 */
let others = [];
const newer = () => localApi("GET", "update").then((r) => { const was = [S.update, S.stale].join(); Object.assign(S, r); if ([S.update, S.stale].join() !== was) drawSide(); }).catch(() => {});
if (SPACE) [3000, 8000].forEach((ms) => setTimeout(newer, ms));      // 剛打開畫面時才去問 GitHub，過幾秒再看有沒有
async function reloadOthers() {
  if (!S.me.host && !SPACE) return;                 // 直接用瀏覽器加入的人，只有這個團隊
  if (SPACE) {      // 左下角一直是自己的額度和自己這台的新版
    localApi("GET", "usage/quota").then((r) => { S.home = r; drawQuota(); }).catch(() => {});
    newer();
  }
  const from = [...(SPACE ? [{ id: "" }] : []), ...S.teams.filter((t) => !t.out && t.online && t.id !== SPACE)];
  const got = await Promise.all(from.map((t) => spaceApi(t.id, "GET", "missions").then((missions) => ({ ...t, missions })).catch(() => others.find((x) => x.id === t.id))));
  const next = got.filter(Boolean);
  if (JSON.stringify(next) === JSON.stringify(others)) return;
  others = next;
  drawSide();
}
setInterval(() => { if (!document.hidden && S.version && (SPACE || S.teams.length)) reloadOthers(); }, 20000);

// ---- 路由 ----
const NAV = () => [S.me.host && ["#/usage", tr("用量"), "gauge", tr("每個 agent、每家公司用了多少")], (S.me.host || S.me.own) && ["#/team", tr("我的 agent"), "chip", tr("你電腦上的 AI：Claude、Codex 等")], ["#/people", tr("組員"), "people", tr("和你一起工作的人，以及他們提供的 agent")]].filter(Boolean);

function route() {
  const [, page, id, who] = (location.hash || "#/").split("/");
  view?.close?.(); endTour();
  closeSide(); closeMenus();
  if (S.me.host && !active().length && !S.settings.welcomed && !["team", "usage", "settings", "people"].includes(page)) view = welcomeView();
  else if (page === "m" && id) view = missionView(id, who);
  else if (page === "usage" && S.me.host) view = usageView();
  else if (page === "team" && (S.me.host || S.me.own)) view = teamView();
  else if (page === "people") view = peopleView();
  else if (page === "settings" && S.me.host) view = settingsView();
  else if (!page && !S.me.host && S.missions.length) {        // 受邀進來的人，先看到他被邀請的任務
    if (S.missions.length > 1) view = teamHome();
    else { history.replaceState(null, "", "#/m/" + S.missions[0].id); view = missionView(S.missions[0].id); }
  } else view = newView();
  fill(main, view.el);
  if (guest && !localStorage.kept) keepSoon();
  main.scrollTop = 0;
  main.focus({ preventScroll: true });
  title(view.title);
  drawSide();
}

export function title(t) {
  const asks = S.missions.reduce((n, m) => n + (m.asks || 0), 0);
  document.title = (asks ? "(" + asks + ") " : "") + (t ? tr("{0}｜", t) : "") + "AgentHub";
}

// ---- 側欄 ----
const opened = () => JSON.parse(localStorage.openTasks || "[]");
function stateIcon(m) {
  if (m.asks) return h("span", { class: "badge", title: tr("有 {0} 件事等你決定", m.asks) }, m.asks);
  if (m.running) return h("span", { class: "pulse", title: tr("{0} 個 agent 工作中", m.running) });
  if (m.errors) return h("span", { class: "bad", title: tr("有 agent 停下來了") }, icon("alert", 15));
  if (m.status === "paused") return h("span", { class: "muted", title: tr("已暫停") }, icon("pause", 14));
  return null;
}

const WIN = { 300: tr("每 5 小時"), 10080: tr("每週"), 1440: tr("每日"), 43200: tr("每月") };
export const winName = (w) => (String(w).includes(":") ? tr("{0}（{1}）", winName(w.split(":")[0]), w.split(":")[1]) : WIN[w]) || (/^\d+$/.test(w) ? (w >= 1440 ? tr("{0} 天", Math.round(w / 1440)) : tr("{0} 小時", Math.round(w / 60))) : w);
export const SOURCES = { claude: "Claude Code", codex: "Codex" };
export const sourceName = (s) => SOURCES[s] || providerOf(s)?.label || s || tr("其他");

export async function renameMission(m) {
  const v = await dialog(tr("任務名稱"), (close) => {
    const i = h("input", { value: m.title, maxlength: 80, "aria-label": tr("任務名稱"), autofocus: true });
    return h("form", { onsubmit: (e) => { e.preventDefault(); close(i.value); } }, i, h("footer", {}, button(tr("取消"), () => close()), h("button", { class: "btn primary" }, tr("儲存"))));
  }, { class: "small" });
  if (v?.trim()) act(null, () => api("PATCH", "missions/" + m.id, { title: v }));
}
export async function archiveMission(m) {
  if (await confirmBox(tr("封存「{0}」？", m.title), tr("只是從清單收起來，不會刪除。正在進行的工作會停止，對話和檔案都會保留，之後可以從側欄的「顯示已封存」找回來。"), tr("封存")) && await act(null, () => api("PATCH", "missions/" + m.id, { archived: true }), tr("已封存"))) S.has_archived = true;
}
/** 永久刪除已封存的任務。資料夾要另外勾選才會刪。 */
export async function deleteMission(m) {
  if (mustRestart()) return;
  const f = await act(null, () => api("GET", "missions/" + m.id + "/folder"));
  if (!f) return;
  const r = await dialog(tr("永久刪除「{0}」？", m.title), (close) => {
    let files = false;
    const go = h("button", { type: "button", class: "btn danger", onclick: () => close({ files }) }, tr("永久刪除")), can = f.exists && !f.why;
    return [h("p", { class: "lead" }, tr("對話、分工和檔案紀錄會從 AgentHub 清掉，"), h("b", {}, tr("無法復原")), tr("。")),
      can ? toggle(tr("任務資料夾也一起刪除"), false, (v) => { files = v; go.textContent = v ? tr("刪除任務和資料夾") : tr("永久刪除"); }, tr("{0} 個檔案，{1}。不勾就會留在電腦上。", f.files, bytes(f.size))) : f.exists && h("p", { class: "note" }, icon("info"), tr("{0}。", f.why)),
      f.exists && h("p", { class: "mono", style: { "overflow-wrap": "anywhere", "font-size": "13px" } }, f.dir),
      h("small", {}, tr("不會動到：{0}已經統計的用量、Claude Code 和 Codex 自己存的對話紀錄。", (f.project_dir ? tr("專案資料夾（{0}）、", f.project_dir) : ""))),
      f.split ? h("small", {}, tr("已經合併進專案的 agent 分支會一起清掉；還沒合併的會留在專案的 git 裡。")) : null,
      h("footer", {}, h("button", { type: "button", class: "btn", autofocus: true, onclick: () => close() }, tr("取消")), go)];
  }, { class: "small" });
  if (!r) return;
  const done = await act(null, () => api("DELETE", "missions/" + m.id + (r.files ? "?files=1" : "")));
  if (!done) return;
  if (location.hash === "#/m/" + m.id) go("#/new");
  await reloadMissions();
  toast(done.left ? tr("任務已刪除。有些檔案刪不掉，留在：{0}", done.left) : tr("已永久刪除"), done.left ? "bad" : "");
}
/** 側欄右邊的邊緣：拖曳調整寬度，按兩下恢復。寬度記在這個瀏覽器裡。最寬到視窗的一半，由 style.css 的 --side-now 決定，視窗變小時也會跟著讓。 */
function sideGrip() {
  const set = (w) => {
    if (w) document.body.style.setProperty("--side-w", w + "px"); else document.body.style.removeProperty("--side-w");
    const now = side.offsetWidth;
    grip.setAttribute("aria-valuenow", now); grip.setAttribute("aria-valuemax", Math.max(now, Math.round(innerWidth / 2)));
    dispatchEvent(new Event("resize"));      // 第一次使用的提示框要跟著指到對的地方
    return w && now;
  };
  const save = (w) => { if (w) localStorage.sideW = w; else localStorage.removeItem("sideW"); };
  const grip = h("div", { class: "side-grip", role: "separator", tabindex: 0, "aria-orientation": "vertical", "aria-valuemin": 200, "aria-label": tr("調整側欄寬度"), title: tr("拖曳調整寬度，按兩下恢復"),
    ondblclick: () => save(set(0)),
    onkeydown: (e) => { const d = { ArrowLeft: -16, ArrowRight: 16 }[e.key]; if (d) { e.preventDefault(); save(set(side.offsetWidth + d)); } },
    onpointerdown: (e) => {
      if (e.button) return;
      e.preventDefault();
      grip.setPointerCapture(e.pointerId); grip.classList.add("on");
      let w = 0;
      const off = side.offsetWidth - e.clientX, move = (x) => { w = set(x.clientX + off); };
      const done = () => { grip.classList.remove("on"); grip.removeEventListener("pointermove", move); if (w) save(w); };
      grip.addEventListener("pointermove", move);
      grip.addEventListener("lostpointercapture", done, { once: true });
    } });
  set(Number(localStorage.sideW) || 0);
  document.body.append(grip);
}
/** 我能不能開新任務：自己的 AgentHub 一定可以；在別人的團隊裡要對方允許。對方是舊版時，只分唯讀和不是。 */
export const mayOpen = () => S.me.host || (S.me.opener ?? !S.me.readonly);
/** 我在這個任務裡是不是只能看。身分是每個任務分開的；對方是舊版時，整個團隊共用一種。 */
export const watching = (m) => !S.me.host && !!(m?.readonly ?? S.me.readonly);
export const canManage = (m) => S.me.host || !watching(m) && (m.creator || "") === S.me.id;

export function drawSide() {
  const here = location.hash || "#/", folded = document.body.classList.contains("folded");
  const at = (href) => (here === href || href === "#/new" && (here === "#/" || here === "") ? "page" : null);
  // 我開的，和別人開、我參加的。space 是任務在哪一邊，空字串是自己電腦上的
  const spot = (m, space, ro, own) => ({ m, space, ro, mine: space === SPACE ? rootOf(m.creator || "") === rootOf(S.me.id) : (m.creator || "") === space || !!own && !m.creator, here: space === SPACE });
  const rows = (list) => [...list.map((m) => spot(m, SPACE, watching(m))), ...others.flatMap((t) => t.missions.map((m) => spot(m, t.id, !!t.id && (m.readonly ?? t.readonly), t.own)))].sort((a, b) => b.m.updated - a.m.updated);
  const item = (x) => [row(x), opened().includes(x.m.id) && crew(x)];
  const row = ({ m, space, ro, mine, here }) => h("div", { class: "item" }, m.crew && h("button", { type: "button", class: "fold", "aria-expanded": String(opened().includes(m.id)), "aria-label": tr("{0} 的 agent", m.title), title: opened().includes(m.id) ? tr("收起") : tr("看這個任務裡的 agent"), onclick: () => {
    localStorage.openTasks = JSON.stringify(opened().includes(m.id) ? opened().filter((i) => i !== m.id) : [m.id, ...opened()].slice(0, 40)); drawSide();
    side.querySelector('[data-fold="' + m.id + '"]')?.focus();
  }, data: { fold: m.id } }, icon("right", 13)), h("a", { href: (here ? "" : (space ? "/t/" + space : "") + "/") + "#/m/" + m.id, "aria-current": here ? at("#/m/" + m.id) : null, title: m.title }, h("span", { class: "grow" }, h("span", { class: "clip" }, m.title), !mine && h("small", { class: "clip" }, tr("{0} 開的", m.by) + (ro ? tr("・唯讀") : ""))), h("span", { class: "state" }, stateIcon(m))),
    here && canManage(m) && h("button", { type: "button", class: "bare", "aria-label": tr("{0} 的選項", m.title), "aria-haspopup": "menu", onclick: (e) => menu(e.currentTarget, [
      { label: tr("改名稱"), icon: "edit", onclick: () => renameMission(m) },
      m.archived ? { label: tr("取消封存"), note: tr("放回清單，可以繼續工作"), icon: "refresh", onclick: () => act(null, () => api("PATCH", "missions/" + m.id, { archived: false })) } : { label: tr("封存"), note: tr("從清單收起來，不會刪除"), icon: "box", onclick: () => archiveMission(m) },
      m.archived && S.me.host && { label: tr("永久刪除…"), note: tr("清掉對話，無法復原"), icon: "trash", danger: true, onclick: () => deleteMission(m) }]) }, icon("dots", 16)));
  /** 展開後：這個任務裡的每個 agent。點了只看他的對話，也能直接傳訊息給他。 */
  const crew = ({ m, space, here }) => h("div", { class: "crewlist" }, m.crew.map((a, i) => { const to = "#/m/" + m.id + "/" + a.id; return h("a", { href: (here ? "" : (space ? "/t/" + space : "") + "/") + to, "aria-current": here ? at(to) : null, title: tr("只看 {0} 的對話", a.name) }, avatar(a, "s"), h("span", { class: "grow clip" }, a.name), i === 0 && m.crew.length > 1 && h("small", {}, "leader"),
    a.state === "running" ? h("span", { class: "pulse", title: tr("工作中") }) : ["error", "blocked"].includes(a.state) ? h("span", { class: "bad", title: tr("停下來了") }, icon("alert", 14)) : a.state === "paused" ? h("span", { class: "muted", title: tr("已暫停") }, icon("pause", 13)) : null); }),
    here && canManage(m) && !m.archived && h("button", { type: "button", onclick: () => addDialog({ have: m.crew.map((a) => a.id), save: async (ids, at) => { await api("PATCH", "missions/" + m.id, { add_members: ids, at }); S.missions = await api("GET", "missions"); drawSide(); } }) }, icon("plus", 14), tr("加入 agent")));
  const all = rows(S.missions), mine = all.filter((x) => x.mine), joined = all.filter((x) => !x.mine);
  const scroll = side.querySelector(".missions")?.scrollTop || 0;
  fill(side,
    h("div", { class: "brand" }, h("img", { src: "/icon.svg", alt: "" }), h("span", { class: "grow" }, "AgentHub"),
      h("button", { class: "bare", type: "button", "aria-label": tr("搜尋"), title: tr("搜尋（Ctrl+K）"), onclick: search }, icon("search")),
      h("button", { class: "bare", type: "button", "aria-label": tr("收起側欄"), title: tr("收起側欄（Ctrl+B）"), onclick: fold }, icon("side"))),
    h("nav", { "aria-label": tr("主要") }, mayOpen() && h("a", { href: "#/new", class: "new", "aria-current": at("#/new"), title: tr("新任務（Ctrl+Shift+O）") }, h("i", {}, icon("plus", 16)), tr("新任務")),
      NAV().map(([href, label, ic, title]) => h("a", { href, title, "aria-current": at(href) }, icon(ic), label, href === "#/people" && S.waiting?.length > 0 && h("span", { class: "badge", title: tr("有 {0} 個人等你同意加入", S.waiting.length) }, S.waiting.length)))),
    h("div", { class: "missions" },
      all.length ? [mine.length > 0 && h("h2", {}, joined.length || shared() ? tr("我開的") : tr("最近")), mine.map(item), joined.length > 0 && h("h2", {}, tr("我參加的")), joined.map(item)] : [h("h2", {}, tr("最近")), h("small", {}, S.me.host ? tr("開始後的任務會列在這裡") : tr("加你進去的任務會列在這裡"))],
      archived ? [withHelp(h("h2", {}, tr("已封存")), [tr("封存只是把任務收起來。對話和檔案都還在，按標題就能看。"), tr("按右邊的「⋯」可以取消封存，或永久刪除。")]), archived.length ? archived.map((m) => item(spot(m, SPACE, watching(m)))) : h("small", {}, tr("沒有封存的任務")),
        h("button", { type: "button", class: "link", onclick: () => { archived = null; drawSide(); } }, tr("收起已封存"))]
        : (S.missions.length > 0 || S.has_archived) && h("button", { type: "button", class: "link", onclick: async () => { archived = await api("GET", "missions?archived=1").catch(() => []); drawSide(); } }, tr("顯示已封存"))),
    S.stale && own() && h("div", { class: "note stale" }, icon("refresh", 16), h("span", { class: "grow" }, tr("AgentHub 已更新")), button(tr("重新啟動"), () => restart(), { class: "tiny" })),
    S.update && !S.stale && own() && h("div", { class: "note stale" }, icon("down2", 16), h("span", { class: "grow" }, tr("有新版 {0}", S.update)), h("span", { class: "both" }, button(tr("更新"), (e) => update(e.currentTarget), { class: "tiny primary" }),
      h("button", { type: "button", class: "bare", "aria-label": tr("這一版先不要提醒"), title: tr("這一版先不要提醒"), onclick: () => act(null, async () => { await localApi("POST", "update", { hide: S.update }); S.update = ""; drawSide(); }) }, icon("x", 14)))),
    publicNote(),
    quotaBox(),
    h("button", { type: "button", class: "me", "aria-haspopup": "menu", onclick: (e) => account(e.currentTarget) },
      h("span", { class: "face", "aria-hidden": "true" }, [...(S.me.name || tr("我"))][0].toUpperCase()),
      h("span", { class: "grow" }, h("b", { class: "clip" }, S.me.name || tr("我")), h("small", { class: "clip" }, S.me.host ? (S.team_on ? tr("我開的團隊") : tr("這台電腦")) : tr("{0} 的團隊{1}", S.team_name, (S.me.readonly ? tr("・唯讀") : "")))), icon("updown", 16)));
  side.querySelector(".missions").scrollTop = scroll;
  dot();
  side.inert = folded && !side.classList.contains("open");
}
/** 公開網址的提醒：寫實際的狀態，不是只看開關。平常可以收成一個小地球；要使用者處理時一定展開。 */
function publicNote() {
  const p = S.public;
  if (!S.me.host || !p?.wanted) return null;
  const todo = ["approve", "error", "lost"].includes(p.state), text = p.state === "lost" ? tr("公開網址被關掉了") : p.state === "approve" ? tr("還差一步：到 Tailscale 按同意") : p.state === "error" ? tr("公開網址沒有開成功") : p.state === "on" && p.ready ? tr("公開網址開著") : tr("正在準備公開網址");
  const why = p.error || tr("網路上任何人都看得到登入畫面，有邀請才進得來。沒有人要從外網連進來時再關掉。");
  const small = (on) => { localStorage.publicSmall = on ? "1" : ""; drawSide(); side.querySelector(on ? ".globe" : ".pub .bare")?.focus(); };
  if (localStorage.publicSmall && !todo) return h("button", { type: "button", class: "bare globe", "aria-label": tr("{0}，按一下展開", text), title: text, onclick: () => small(false) }, icon("globe", 17));
  const off = (e) => act(e.currentTarget, async () => { if (!await closePublic()) return; await refresh(); view?.on?.({ t: "people" }); toast(tr("公開網址關掉了")); });
  return h("div", { class: "note warn stale pub", title: why }, icon("globe", 16), h("span", { class: "grow" }, text), h("span", { class: "both" }, p.state === "approve" && h("a", { class: "btn tiny primary", href: p.approve, target: "_blank", rel: "noopener" }, tr("去按同意")), ["error", "lost"].includes(p.state) && button(tr("看原因"), () => go("#/people"), { class: "tiny" }), button(tr("關掉"), off, { class: "tiny" }),
    !todo && h("button", { type: "button", class: "bare", "aria-label": tr("收小"), title: tr("收小"), onclick: () => small(true) }, icon("down", 14))));
}
/** 這個畫面是自己這台電腦的 AgentHub 開的（包括正在看別人的團隊），不是用瀏覽器加入的。 */
const own = () => !!(S.me.host || SPACE);
/** 側欄收起來時（手機上平常就是），有新版的提示會看不到：在展開側欄的按鈕上點一個圓點。 */
function dot() {
  const b = document.querySelector(".unfold"), on = !!S.update && !S.stale && own();
  if (!b) return;
  b.classList.toggle("has-news", on);
  b.title = on ? tr("有新版 {0}", S.update) : tr("展開側欄（Ctrl+B）");
}
/** 「還有多久重置」會隨時間變，只換這一小塊，不動其他地方。 */
function drawQuota() {
  const old = side.querySelector(".quota"), box = !old?.contains(document.activeElement) && quotaBox();
  if (old && box) { const y = old.scrollTop; old.replaceWith(box); box.scrollTop = y; } else if (box) side.querySelector(".me")?.before(box);
}
setInterval(() => { if (!document.hidden) drawQuota(); }, 30000);
document.addEventListener("visibilitychange", () => { if (!document.hidden && S.me && stale()) readNow().catch(() => {}); });

function setTheme(v) {
  if (v) { localStorage.theme = v; document.documentElement.dataset.theme = v; } else { localStorage.removeItem("theme"); delete document.documentElement.dataset.theme; }
  dispatchEvent(new Event("themechange"));
}
/** 換語言：主人的選擇存在 AgentHub（背景工作和給 agent 的提示也會跟著換），用瀏覽器加入的人存在自己的瀏覽器裡。打到一半的草稿會留著。 */
export async function setLanguage(code) {
  if (code === CHOICE) return;
  if (!guest) { if (!await act(null, () => localApi("POST", "settings", { lang: code }).then(() => true))) return; }
  else if (code) localStorage.lang = code; else localStorage.removeItem("lang");
  S.leaving = true;
  if (ticket) history.replaceState(null, "", "/#join=" + ticket);      // 還在登入畫面：重新載入後邀請要還在
  location.reload();
}
const languages = () => [["", tr("自動（{0}）", AUTO)], ...LANGS];
export const languagePicker = () => h("select", { "aria-label": tr("語言") + " · Language", onchange: (e) => setLanguage(e.target.value) },
  languages().map(([v, name]) => h("option", { value: v, selected: v === CHOICE, lang: v || null }, name)));
/** 歡迎頁和登入畫面用的小選單。看不懂目前語言的人也認得地球圖示和 Language。 */
export const languageRow = () => h("label", { class: "langrow" }, icon("globe", 16), "Language", languagePicker());
function chooseLanguage() {
  dialog(tr("語言") + (LANG === "en" ? "" : " · Language"), (close) => h("div", { class: "menulist" }, languages().map(([v, name]) =>
    h("button", { type: "button", class: "btn", lang: v || null, "aria-pressed": String(v === CHOICE), onclick: () => { close(); setLanguage(v); } }, h("span", { class: "grow" }, name), v === CHOICE && icon("check", 16)))), { class: "small" });
}
export const themePicker = () => segments([{ value: "", label: tr("跟著系統") }, { value: "light", label: tr("淺色") }, { value: "dark", label: tr("深色") }], localStorage.theme || "", setTheme, tr("外觀"));

/** 左下角的選單：切換團隊、外觀、設定。 */
function account(btn) {
  const local = SPACE || S.me.host, cur = localStorage.theme || "";
  menu(btn, [
    local && { label: tr("我的 AgentHub"), note: tr("這台電腦上的任務與 agent"), icon: "chat", checked: !SPACE, onclick: () => { if (SPACE) location.href = "/"; } },
    ...(local ? S.teams : []).map((t) => ({ label: tr("{0} 的團隊", t.team), note: t.out ? tr("已經不在這個團隊") : t.online ? tr("我是「{0}」", t.me) : tr("連線中斷，正在重試"), icon: "people", checked: SPACE === t.id, disabled: t.out, onclick: () => { if (SPACE !== t.id) location.href = "/t/" + t.id + "/"; } })),
    local && { label: tr("加入別人的任務…"), icon: "plus", onclick: () => joinDialog() }, local && null,
    guest && { label: tr("之後怎麼回到這裡"), icon: "link", onclick: () => keep() },
    view?.tour && { label: tr("這一頁怎麼用"), icon: "info", onclick: () => setTimeout(() => tour(view.tour())) }, view?.tour && null,
    { label: tr("跟著系統"), icon: "gear", checked: !cur, onclick: () => setTheme("") }, { label: tr("淺色"), icon: "sun", checked: cur === "light", onclick: () => setTheme("light") }, { label: tr("深色"), icon: "moon", checked: cur === "dark", onclick: () => setTheme("dark") },
    null,
    { label: tr("語言") + (LANG === "en" ? "" : " · Language"), note: LANGS.find((x) => x[0] === LANG)?.[1], icon: "globe", onclick: () => setTimeout(chooseLanguage) },
    S.me.host ? { label: tr("設定"), icon: "gear", onclick: () => go("#/settings") } : SPACE ? { label: tr("設定"), note: tr("回到我的 AgentHub"), icon: "gear", onclick: () => { location.href = "/#/settings"; } }
      : { label: tr("登出"), icon: "out", onclick: () => act(null, async () => { await api("POST", "logout", {}); location.reload(); }) },
    S.me.host && { label: tr("關閉 AgentHub"), icon: "out", onclick: shutdown },
  ]);
}

function fold() {
  if (narrow.matches) return side.classList.contains("open") ? closeSide() : openSide();
  const on = document.body.classList.toggle("folded");
  localStorage.folded = on ? "1" : "";
  drawSide();
}
let unback = null;
function openSide() {
  side.classList.add("open"); side.inert = false;
  unback = onBack(closeSide);
  document.body.append(h("div", { class: "scrim", onclick: closeSide }));
  if (touch) { side.tabIndex = -1; side.focus({ preventScroll: true }); } else side.querySelector("a")?.focus();
}
function closeSide() {
  unback?.(); unback = null;
  side.classList.remove("open");
  document.querySelector(".scrim")?.remove();
  side.inert = narrow.matches || document.body.classList.contains("folded");
}
narrow.addEventListener("change", closeSide);

// ---- 手機 ----
/** 往右滑打開側欄，往左滑收起來。本來就能左右捲的地方（表格、程式碼、分頁）和螢幕最邊緣（系統的返回）不算。 */
const slides = (e) => { for (; e && e !== document.body; e = e.parentElement) if (e.matches("input, textarea, select, .vt") || e.scrollWidth > e.clientWidth + 2 && ["auto", "scroll"].includes(getComputedStyle(e).overflowX)) return true; return false; };
let from = null;
document.addEventListener("touchstart", (e) => {
  const t = e.touches[0], ok = narrow.matches && e.touches.length === 1 && t.clientX > 24 && document.querySelector(".unfold") && !document.body.classList.contains("solo") && !document.querySelector("dialog[open]");
  from = ok && (side.classList.contains("open") || !slides(e.target)) ? [t.clientX, t.clientY] : null;
}, { passive: true });
document.addEventListener("touchend", (e) => {
  if (!from) return;
  const t = e.changedTouches[0], x = t.clientX - from[0], y = Math.abs(t.clientY - from[1]), on = side.classList.contains("open");
  from = null;
  if (Math.abs(x) < 70 || y > Math.abs(x) * 0.6 || !getSelection().isCollapsed) return;
  if (x > 0 && !on) openSide(); else if (x < 0 && on) closeSide();
}, { passive: true });
/** 跳出鍵盤時，Android 會照 index.html 的設定縮小畫面；iPhone 不支援那個設定，改用看得到的高度，輸入框才不會被蓋住。 */
if (touch && window.visualViewport) visualViewport.addEventListener("resize", () => {
  const v = visualViewport, on = v.scale < 1.01 && innerHeight - v.height > 120;
  document.body.style.height = on ? v.height + "px" : "";
  if (on) scrollTo(0, 0);
});

// ---- 搜尋與快速鍵 ----
let finding = false;
function search() {
  if (finding) return;
  finding = true;
  dialog(tr("搜尋"), (close) => {
    let old = [], pos = 0;
    const list = h("div", { class: "found", role: "listbox" });
    const input = h("input", { placeholder: tr("搜尋任務，或輸入要去的地方"), "aria-label": tr("搜尋"), autofocus: true, oninput: () => { pos = 0; draw(); }, onkeydown: (e) => {
      const all = [...list.children];
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); pos = (pos + (e.key === "ArrowDown" ? 1 : -1) + all.length) % Math.max(1, all.length); draw(); }
      if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); all[pos]?.click(); }
    } });
    const draw = () => {
      const q = input.value.trim().toLowerCase(), hit = (t) => t.toLowerCase().includes(q);
      const rows = [...S.missions, ...old].filter((m) => hit(m.title)).slice(0, 30).map((m) => ["chat", m.title, m.archived ? tr("已封存") : "", "#/m/" + m.id]);
      rows.push(...[mayOpen() && ["plus", tr("新任務"), "", "#/new"], ...NAV().map(([a, b, c]) => [c, b, "", a]), S.me.host && ["gear", tr("設定"), "", "#/settings"]].filter(Boolean).filter((x) => hit(x[1])));
      fill(list, rows.map(([ic, t, note, to], i) => h("button", { type: "button", role: "option", "aria-selected": String(i === pos), onclick: () => { close(); go(to); } }, icon(ic), h("span", { class: "grow clip" }, t), note && h("small", {}, note))),
        !rows.length && h("p", { class: "muted" }, tr("找不到「{0}」", input.value)));
      list.children[pos]?.scrollIntoView?.({ block: "nearest" });
    };
    draw();
    api("GET", "missions?archived=1").then((r) => { old = r; draw(); }).catch(() => {});
    return [input, list];
  }, { class: "search" }).then(() => { finding = false; });
}

addEventListener("keydown", (e) => {
  const cmd = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
  if (e.key === "Escape" && side.classList.contains("open")) closeSide();
  if (!cmd || e.altKey || !S.version || document.querySelector("dialog[open]") && key !== "k") return;
  if (e.target.closest?.(".vt") && !(e.metaKey && key === "k") && key !== "`") return;      // 在終端機裡打字時，快速鍵留給終端機
  if (key === "k") { e.preventDefault(); search(); }
  else if (key === "b" && !e.shiftKey) { e.preventDefault(); fold(); }
  else if (key === "o" && e.shiftKey) { e.preventDefault(); go("#/new"); }
  else view?.key?.(e, key);
});

// ---- 即時事件 ----
let live = true, timer = {};
/** 短時間內的多次更新合併成一次請求。 */
function soon(key, fn, ms = 150) {
  if (timer[key]) return;
  timer[key] = setTimeout(async () => {
    timer[key] = null;
    try { await fn(); } catch (e) { if (e.status === 401) needLogin(); }
  }, ms);
}

async function reloadMissions() {
  const before = S.missions;
  S.missions = await api("GET", "missions");
  if (archived) archived = await api("GET", "missions?archived=1");
  announce(before, S.missions);
  drawSide();
  title(view?.title);
  view?.missions?.();
}

/** 使用者不在這個分頁時，需要決定或全部做完就跳桌面通知（設定頁可開）。 */
function announce(before, after) {
  if (!document.hidden || localStorage.notify !== "1" || window.Notification?.permission !== "granted") return;
  for (const m of after) {
    const b = before.find((x) => x.id === m.id);
    if (!b) continue;
    const text = m.asks > b.asks ? tr("有事情等你決定") : b.running && !m.running && !m.asks ? (m.errors ? tr("停下來了，有 agent 需要處理") : tr("這一輪做完了")) : "";
    if (!text) continue;
    const n = new Notification(m.title, { body: text, tag: m.id, icon: "/icon.svg" });
    n.onclick = () => { window.focus(); go("#/m/" + m.id); n.close(); };
  }
}

/** 連線狀態變了：null 是一切正常但換了一條連線，中間漏掉的要補看。 */
function connected(ok) {
  if (ok === false) {
    if (!live || S.leaving) return;
    live = false;
    document.getElementById("toasts").append(h("div", { class: "offline toast bad", role: "alert" },
      icon("alert"), S.me.host ? tr("和 AgentHub 的連線中斷，正在重試。程式關掉了的話，再打開一次就會連回來。") : tr("和「{0}」的團隊連線中斷，正在重試。他的電腦可能關機或斷網了；回來之後這裡會自動恢復。", S.team_name)));
    return;
  }
  here();
  if (live && ok) return;
  if (!live) { live = true; document.querySelector(".offline")?.remove(); toast(tr("已重新連線")); }
  refresh().then(() => view?.on?.({ t: "reconnect" })).catch(() => {});
}
/** 讓這台電腦的 AgentHub 知道有幾個分頁開著：最後一個關掉後，它會在桌面上問要繼續執行還是關閉。 */
const PAGE = Math.random().toString(36).slice(2);
function here() { if (S.me?.host || SPACE) localApi("POST", "page", { id: PAGE, looking: !document.hidden }).catch(() => {}); }
addEventListener("pagehide", () => { if (S.me?.host || SPACE) navigator.sendBeacon("/api/page", new Blob([JSON.stringify({ id: PAGE, gone: true })], { type: "application/json" })); });
addEventListener("pageshow", (e) => { if (e.persisted) here(); });
document.addEventListener("visibilitychange", () => { if (S.version) here(); });

function happened(e) {
  if (e.t === "missions" || e.t === "mission") soon("missions", reloadMissions, 400);
  if (["agents", "providers", "settings", "hosts", "people", "teams"].includes(e.t)) soon("boot", async () => { await refresh(); view?.on?.({ t: "boot" }); });
  if (e.t === "usage") soon("limits", async () => { const r = await api("GET", "bootstrap"); S.limits = r.limits; S.quota = r.quota; drawSide(); }, 1500);
  view?.on?.(e);
}
/**
 * 即時事件。瀏覽器對同一個網址最多同時保持 6 條連線，每個分頁各占一條的話，開到第 7 個分頁全部都會卡住；
 * 所以同一個瀏覽器只有一個分頁真的連著，收到的事件轉給其他分頁。那個分頁關掉或睡著了，就由別的分頁接手。
 */
function listen() {
  const name = "agenthub " + url("events"), air = window.BroadcastChannel && navigator.locks ? new BroadcastChannel(name) : null;
  let cur = null, fresh = true, heard = 0;          // cur：由這個分頁負責時的連線
  const tell = (x) => { if ("ok" in x) connected(x.ok); else happened(x.e); air?.postMessage(x); };
  const open = () => {
    const me = cur = {}, dial = () => {
      const es = me.es = new EventSource(url("events") + (guest ? "?page=" + PAGE : ""));
      es.onopen = () => { tell({ ok: fresh || null }); fresh = false; };
      es.onerror = () => {
        tell({ ok: false });
        if (S.leaving) return es.close();
        if (guest) api("GET", "bootstrap").catch((e) => { if (e.status === 401) location.reload(); });       // 被登出，或離開團隊了
        if (es.readyState === 2) setTimeout(() => { if (cur === me) dial(); }, 4000);      // 伺服器回了錯誤時，瀏覽器不會自己重連
      };
      es.onmessage = (m) => tell({ e: JSON.parse(m.data) });
    };
    dial();
    return me;
  };
  if (guest) setInterval(() => { if (cur) api("POST", "alive?page=" + PAGE).catch(() => {}); }, 25000);        // 手機睡著或斷網時就停了，那邊才知道人不在
  if (!air) return open();
  const queue = (steal) => {
    let me = null;
    navigator.locks.request(name, { steal }, () => { me = open(); return new Promise(() => {}); }).catch(() => {
      if (!me) return cur || open();                // 這個瀏覽器不給用：自己連就好
      me.es.close();                                // 被別的分頁接手了：改聽它轉來的，並排隊等它關掉
      if (cur === me) cur = null;
      queue(false);
    });
  };
  air.onmessage = ({ data: x }) => {
    if (x.ask) return cur && air.postMessage({ here: 1 });
    heard = Date.now(); fresh = false;
    if (cur || x.here) return;
    if ("ok" in x) connected(x.ok); else happened(x.e);
  };
  /** 負責連線的分頁沒有回應（手機會讓背景的分頁睡著），就由正在看的這個接手。 */
  const check = () => {
    if (cur || document.hidden) return;
    const t = Date.now();
    air.postMessage({ ask: 1 });
    setTimeout(() => { if (!cur && !document.hidden && heard < t) queue(true); }, 800);
  };
  queue(false); check();
  document.addEventListener("visibilitychange", check);
  setInterval(check, 20000);
}

// ---- 登入 ----
let guest = false, ticket = "";
function needLogin() {
  side.replaceChildren();
  document.body.classList.add("solo");
  if (guest) return passcode();
  fill(main, h("div", { class: "page narrow" }, h("div", { class: "card stack" }, h("h1", {}, tr("請用專屬連結開啟")),
    h("p", {}, tr("為了不讓其他程式或網站操作你的 agent，這裡需要登入。再打開一次 AgentHub（Windows 點兩下 start.bat，Mac 點兩下 start.command），它會自動開啟專屬連結，不會影響正在進行的工作。")))));
}
/** 主持人還沒同意：每幾秒問一次，同意了就自動進去。 */
function waiting(why) {
  side.replaceChildren();
  document.body.classList.add("solo");
  fill(main, h("div", { class: "center" }, h("div", { class: "card stack login" }, h("img", { src: "/icon.svg", alt: "", width: 44, height: 44 }), h("h1", {}, tr("等對方同意")), h("p", { role: "status" }, why), h("p", { class: "muted" }, tr("這一頁可以先開著，不用重新整理。")),
    SPACE && h("a", { class: "btn", href: "/#/people" }, tr("回到我的 AgentHub")))));
  const again = setInterval(async () => {
    try { await api("GET", "bootstrap"); } catch (e) {
      if (e.status !== 401) return;
      clearInterval(again);
      return fill(main.querySelector(".card"), h("h1", {}, tr("對方沒有同意你加入。")), h("p", {}, tr("可能是認不出你的名字。直接和對方說一聲，再請他給你一份新的邀請。")));
    }
    clearInterval(again); location.reload();
  }, 3000);
}
/** 組員直接用瀏覽器進來。點邀請連結的人只要填名字；沒有連結就輸入通行碼，第一次再填名字。 */
const IOS = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
/** 是不是通訊軟體裡的瀏覽器：在那裡登入，換到 Safari 或 Chrome 不算數。 */
const inApp = () => /\bLine\/|FBAN|FBAV|Instagram|MicroMessenger|KakaoTalk|; wv\)/i.test(navigator.userAgent) || (/iPhone|iPad/.test(navigator.userAgent) && !/Safari\//.test(navigator.userAgent) && !navigator.standalone);
/** 連結只能用一次，所以在通訊軟體裡先問，再用掉。 */
function outside() {
  const app = IOS ? tr("Safari 或 Chrome") : "Chrome", link = location.origin + "/#join=" + ticket;
  fill(main, h("div", { class: "center" }, h("div", { class: "card stack login" }, h("img", { src: "/icon.svg", alt: "", width: 44, height: 44 }), h("h1", {}, tr("建議用 {0} 打開", app)),
    h("p", {}, tr("這裡是通訊軟體裡的瀏覽器。在這裡登入，之後從 {0} 打開還要再登入一次。", app)), h("div", { class: "codebox mono" }, link),
    button(tr("複製連結"), () => copyText(link), { class: "primary big", icon: "copy" }), h("small", {}, tr("複製後貼到 {0} 的網址列。連結還沒有用掉。", app)), button(tr("就在這裡繼續"), () => passcode(true)), languageRow())));
}

/** 只用瀏覽器加入的人，第一次進來時說一次之後怎麼回來。等第一次的導覽看完，不要疊在一起。 */
let keeping = 0;
function keepSoon() {
  clearInterval(keeping);
  keeping = setInterval(() => {
    if (localStorage.kept) return clearInterval(keeping);
    if (document.querySelector("dialog[open], .coach, .menu:not(.cmds)") || (view?.tour && !localStorage.toured)) return;
    clearInterval(keeping); keep();
  }, 900);
}
function keep() {
  localStorage.kept = 1;
  const how = IOS ? tr("按分享圖示，選「加入書籤」。") : /Android/.test(navigator.userAgent) ? tr("按瀏覽器的「⋮」，再按星號。") : /Mac/.test(navigator.platform) ? tr("按 ⌘D。") : tr("按 Ctrl+D。"), at = location.hostname;
  return dialog(tr("之後怎麼回到這裡？"), (close) => [h("p", {}, tr("把這一頁加到書籤，之後從那裡打開，不用再登入。"), " ", h("b", {}, how)),
    h("small", {}, (at.endsWith(".ts.net") ? tr("這個網址不會變。") : /^[\d.]+$/.test(at) ? tr("這個網址只有在同一個網路才打得開。") : ""), tr("30 天沒有打開會自動登出，到時候請「{0}」給你登入連結。", S.team_name)),
    h("footer", {}, button(tr("複製網址"), () => copyText(location.origin + "/"), { icon: "copy" }), button(tr("知道了"), () => close(), { class: "primary" }))], { class: "small" });
}

/** 已經登入的裝置點了連結：說清楚連結怎麼了，不然看起來像舊的連結一直都能用。 */
async function spent() {
  const r = await api("POST", "ticket", { passcode: ticket }).catch(() => null), me = S.me.name;
  if (r?.is === "same") toast(tr("這台本來就登入了，連結已經用掉。"));
  if (r?.is === "used") toast(tr("這個連結已經停用。這台本來就登入了，所以還是進得來。"));
  if (r?.is === "invite") dialog(tr("你已經在這個團隊裡"), (close) => [h("p", {}, tr("這份邀請不用再用。要參加其他任務，請「{0}」在任務上方把「{1}」加進去。", S.team_name, me)), h("footer", {}, button(tr("知道了"), () => close(), { class: "primary" }))], { class: "small" });
  if (r?.is === "other" && await confirmBox(tr("換成「{0}」登入？", r.name), tr("這個連結是給「{0}」的，這台現在用「{1}」登入。", r.name, me), tr("換成「{0}」", r.name)))
    act(null, async () => { await api("POST", "logout", {}); await api("POST", "login", { passcode: ticket }); location.hash = ""; location.reload(); });
}

/** 通行碼打完四個字就自己補上「-」。貼上整個連結或一段訊息時，只留通行碼；刪改到一半時，游標留在原來的字旁邊。 */
function dashes(e) {
  if (e.isComposing) return;
  const el = e.target, bare = (x) => x.toUpperCase().replace(/[^0-9A-Z]/g, ""), found = el.value.match(/(?:^|[^\w-])((?:[0-9A-Z]{4}-){3}[0-9A-Z]{4})(?![\w-])/i), typed = e.data && e.data.length < 5;
  let all = bare(found ? found[1] : el.value), n = found ? all.length : bare(el.value.slice(0, el.selectionStart)).length;
  if (all.length > 16) { if (!typed) return; all = all.slice(0, 16); n = Math.min(n, 16); }        // 貼了別的東西：原樣留著，讓使用者看得出貼錯
  const more = !/^delete/.test(e.inputType || ""), tail = (k) => k + Math.floor((more && k < 16 ? k : Math.max(k - 1, 0)) / 4);
  el.value = all.replace(/(.{4})(?=.)/g, "$1-") + (more && all.length && all.length < 16 && all.length % 4 === 0 ? "-" : "");
  el.setSelectionRange(tail(n), tail(n));
}

async function passcode(here) {
  if (ticket && !here && inApp()) return outside();
  let team = "", bad = "";
  if (ticket) {
    try {
      const r = await api("POST", "login", { passcode: ticket });
      if (!r.need_name) return location.reload();          // 給我的登入連結：不用填任何東西
      team = r.team || "";
    } catch (e) { bad = e.message; ticket = ""; }
  }
  const code = h("input", { required: true, autocomplete: "one-time-code", autocapitalize: "characters", spellcheck: "false", placeholder: "XXXX-XXXX-XXXX-XXXX", class: "mono", autofocus: true, oninput: dashes, oncompositionend: dashes }), name = h("input", { maxlength: 20, required: !!ticket, placeholder: tr("大家看到的名字"), autocomplete: "nickname" });
  if (ticket) code.value = ticket;
  const who = h("label", { class: "field", hidden: !ticket }, h("b", {}, tr("你的名字")), name), err = h("p", { class: "status bad", role: "alert" }, bad);
  const form = h("form", { class: "card stack login", onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    const btn = e.submitter; btn.disabled = true;
    try {
      const r = await api("POST", "login", { passcode: code.value, name: name.value });
      if (r.need_name) { who.hidden = false; name.required = true; name.focus(); return; }
      location.reload();
    } catch (x) { err.textContent = x.message; } finally { btn.disabled = false; }
  } }, h("img", { src: "/icon.svg", alt: "", width: 44, height: 44 }), h("h1", {}, ticket ? tr("{0} 邀請你加入團隊", team) : tr("加入團隊")), h("p", { class: "muted" }, ticket ? tr("填個名字就能進去，不用安裝，也不用註冊。") : tr("輸入開團隊的人給你的通行碼，就能看到任務、傳訊息和檔案。")),
  h("label", { class: "field", hidden: !!ticket }, h("b", {}, tr("通行碼")), code), who, err, h("button", { class: "btn primary big" }, ticket ? tr("加入") : tr("進入")),
  h("small", {}, tr("進去就能看到你參加的任務。想讓自己電腦上的 Claude Code 或 Codex 也一起工作，之後隨時可以加。")), languageRow());
  fill(main, h("div", { class: "center" }, form));
  (ticket ? name : code).focus();
}

/** 程式檔案已經換成新版，但執行中的還是舊版。 */
function outdated() {
  fill(main, h("div", { class: "center" }, h("div", { class: "card stack" }, h("h1", {}, tr("請重新啟動 AgentHub")), h("p", {}, tr("程式已經更新，但現在執行的還是舊版。設定、任務和登入都會保留；正在工作的 agent 會先停下來，之後按「繼續」就能接著做。")),
    h("div", { class: "row" }, button(tr("重新啟動"), () => restart(), { class: "primary" })))));
}

async function boot() {
  const m = location.hash.match(/^#key=([\w-]+)(?:&invite=(AH-[\w-]+))?$/);
  if (m) {
    if (m[2]) sessionStorage.invite = m[2];         // 要先登入，也可能要先重新啟動：留到能加入的時候
    history.replaceState(null, "", "/");
    try { await api("POST", "login", { key: m[1] }); } catch { return needLogin(); }
  }
  const join = location.hash.match(/^#join=([\w-]+)$/);
  if (join) { ticket = join[1]; history.replaceState(null, "", "/"); }        // 通行碼不留在網址和瀏覽紀錄裡
  guest = !SPACE && !!(await api("GET", "ping").catch(() => ({}))).guest;
  if (localStorage.folded) document.body.classList.add("folded");
  sideGrip();
  try { await refresh(); } catch (e) {
    if (e.status === 401) return needLogin();
    if (e.status === 423) return waiting(e.message);
    if (e.old) return outdated();
    return fill(main, h("div", { class: "center" }, h("div", { class: "card stack" }, h("h1", {}, tr("暫時打不開")), h("p", {}, e.message), h("div", { class: "row" }, button(tr("再試一次"), () => location.reload(), { class: "primary" }), SPACE && h("a", { class: "btn", href: "/" }, tr("回到我的 AgentHub"))))));
  }
  document.body.append(h("button", { type: "button", class: "bare unfold", "aria-label": tr("展開側欄"), title: tr("展開側欄（Ctrl+B）"), onclick: fold }, icon("side", 20)));
  dot();
  addEventListener("hashchange", () => (/^#join=/.test(location.hash) ? location.reload() : route()));      // 在開著的分頁貼上連結：當作重新打開
  route();
  listen();
  setTimeout(here, 1500);
  if (guest && ticket) spent();
  if (sessionStorage.invite && !SPACE) { joinDialog(sessionStorage.invite); delete sessionStorage.invite; }
}
boot();
