// 進入點：登入、共用狀態、路由、側欄、搜尋、即時事件。
import { h, fill, api, localApi, url, SPACE, act, icon, toast, bytes, toggle, withHelp, brand, shades, button, menu, dialog, confirmBox, closeMenus, segments } from "./ui.js";
import { missionView } from "./mission.js";
import { newView } from "./create.js";
import { usageView } from "./usage.js";
import { teamView, welcomeView } from "./team.js";
import { peopleView, joinDialog } from "./people.js";
import { settingsView } from "./settings.js";
import { mustRestart, restart, shutdown } from "./power.js";
import { quotaBox, readNow, stale } from "./quota.js";
import { endTour, tour } from "./home.js";

export const S = { agents: [], missions: [], providers: [], settings: {}, limits: [], accounts: [], host_status: {}, people: [], teams: [], me: { id: "", name: "", host: true } };
export const agentOf = (id) => S.agents.find((a) => a.id === id);
export const providerOf = (id) => S.providers.find((p) => p.id === id);
export const personOf = (id) => S.people.find((p) => p.id === id);
export const active = () => S.agents.filter((a) => !a.archived && (!a.owner || a.remote?.on));
/** 有其他人一起工作時，才需要說明東西是誰的。 */
export const shared = () => S.people.length > 1;
/** agent 是誰的：「我」或名字。 */
export const ownerName = (owner) => ((owner || "") === S.me.id ? "我" : personOf(owner || "")?.name || "已離開的人");
/** 可以選哪些模型：組員的 agent 以他電腦上的清單為準。x 可以是 agent，也可以是任務裡的一筆。 */
export function modelsOf(x) {
  const p = providerOf(x.provider), a = agentOf(x.agent_id || x.id);
  return a?.owner && a.remote?.models?.length ? { ...p, models: a.remote.models, efforts: a.remote.efforts || p?.efforts } : p;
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
  if (!r.me) throw Object.assign(new Error("正在執行的還是舊版"), { old: true });
  if (S.version && r.version !== S.version) { location.reload(); return new Promise(() => {}); }     // AgentHub 換了版本，畫面也要換
  Object.assign(S, r);
  if (SPACE) S.teams = await localApi("GET", "teams").then((r) => r.teams).catch(() => S.teams);
  const seen = {};
  for (const a of S.agents) shades[a.id] = a.archived || !brand(a.provider) ? 0 : (seen[brand(a.provider)] = (seen[brand(a.provider)] ?? -1) + 1);
  drawSide();
}

// ---- 路由 ----
const NAV = () => [S.me.host && ["#/usage", "用量", "gauge", "每個 agent、每家公司用了多少"], S.me.host && ["#/team", "我的 agent", "chip", "你電腦上的 AI：Claude、Codex 等"], ["#/people", "組員", "people", "和你一起工作的人，以及他們提供的 agent"]].filter(Boolean);

function route() {
  const [, page, id] = (location.hash || "#/").split("/");
  view?.close?.(); endTour();
  closeSide(); closeMenus();
  if (S.me.host && !active().length && !S.settings.welcomed && !["team", "usage", "settings", "people"].includes(page)) view = welcomeView();
  else if (page === "m" && id) view = missionView(id);
  else if (page === "usage" && S.me.host) view = usageView();
  else if (page === "team" && S.me.host) view = teamView();
  else if (page === "people") view = peopleView();
  else if (page === "settings" && S.me.host) view = settingsView();
  else view = newView();
  fill(main, view.el);
  main.scrollTop = 0;
  main.focus({ preventScroll: true });
  title(view.title);
  drawSide();
}

export function title(t) {
  const asks = S.missions.reduce((n, m) => n + (m.asks || 0), 0);
  document.title = (asks ? "(" + asks + ") " : "") + (t ? t + "｜" : "") + "AgentHub";
}

// ---- 側欄 ----
function stateIcon(m) {
  if (m.asks) return h("span", { class: "badge", title: "有 " + m.asks + " 件事等你決定" }, m.asks);
  if (m.running) return h("span", { class: "pulse", title: m.running + " 個 agent 工作中" });
  if (m.errors) return h("span", { class: "bad", title: "有 agent 停下來了" }, icon("alert", 15));
  if (m.status === "paused") return h("span", { class: "muted", title: "已暫停" }, icon("pause", 14));
  return null;
}

const WIN = { 300: "每 5 小時", 10080: "每週", 1440: "每日", 43200: "每月" };
export const winName = (w) => WIN[w] || (/^\d+$/.test(w) ? (w >= 1440 ? Math.round(w / 1440) + " 天" : Math.round(w / 60) + " 小時") : w);
export const SOURCES = { claude: "Claude Code", codex: "Codex" };
export const sourceName = (s) => SOURCES[s] || providerOf(s)?.label || s || "其他";

export async function renameMission(m) {
  const v = await dialog("任務名稱", (close) => {
    const i = h("input", { value: m.title, maxlength: 80, "aria-label": "任務名稱", autofocus: true });
    return h("form", { onsubmit: (e) => { e.preventDefault(); close(i.value); } }, i, h("footer", {}, button("取消", () => close()), h("button", { class: "btn primary" }, "儲存")));
  }, { class: "small" });
  if (v?.trim()) act(null, () => api("PATCH", "missions/" + m.id, { title: v }));
}
export async function archiveMission(m) {
  if (await confirmBox("封存「" + m.title + "」？", "只是從清單收起來，不會刪除。正在進行的工作會停止，對話和檔案都會保留，之後可以從側欄的「顯示已封存」找回來。", "封存") && await act(null, () => api("PATCH", "missions/" + m.id, { archived: true }), "已封存")) S.has_archived = true;
}
/** 永久刪除已封存的任務。資料夾要另外勾選才會刪。 */
export async function deleteMission(m) {
  if (mustRestart()) return;
  const f = await act(null, () => api("GET", "missions/" + m.id + "/folder"));
  if (!f) return;
  const r = await dialog("永久刪除「" + m.title + "」？", (close) => {
    let files = false;
    const go = h("button", { type: "button", class: "btn danger", onclick: () => close({ files }) }, "永久刪除"), can = f.exists && !f.why;
    return [h("p", { class: "lead" }, "對話、分工和檔案紀錄會從 AgentHub 清掉，", h("b", {}, "無法復原"), "。"),
      can ? toggle("任務資料夾也一起刪除", false, (v) => { files = v; go.textContent = v ? "刪除任務和資料夾" : "永久刪除"; }, f.files + " 個檔案，" + bytes(f.size) + "。不勾就會留在電腦上。") : f.exists && h("p", { class: "note" }, icon("info"), f.why + "。"),
      f.exists && h("p", { class: "mono", style: { "overflow-wrap": "anywhere", "font-size": "13px" } }, f.dir),
      h("small", {}, "不會動到：" + (f.project_dir ? "專案資料夾（" + f.project_dir + "）、" : "") + "已經統計的用量、Claude Code 和 Codex 自己存的對話紀錄。"),
      h("footer", {}, h("button", { type: "button", class: "btn", autofocus: true, onclick: () => close() }, "取消"), go)];
  }, { class: "small" });
  if (!r) return;
  const done = await act(null, () => api("DELETE", "missions/" + m.id + (r.files ? "?files=1" : "")));
  if (!done) return;
  if (location.hash === "#/m/" + m.id) go("#/new");
  await reloadMissions();
  toast(done.left ? "任務已刪除。有些檔案刪不掉，留在：" + done.left : "已永久刪除", done.left ? "bad" : "");
}
/** 側欄右邊的邊緣：拖曳調整寬度，按兩下恢復。寬度記在這個瀏覽器裡。 */
function sideGrip() {
  const set = (w) => {
    w = w && Math.round(Math.max(200, Math.min(w, 480, innerWidth * 0.45)));
    if (w) document.body.style.setProperty("--side-w", w + "px"); else document.body.style.removeProperty("--side-w");
    grip.setAttribute("aria-valuenow", w || 268);
    return w;
  };
  const save = (w) => { if (w) localStorage.sideW = w; else localStorage.removeItem("sideW"); };
  const grip = h("div", { class: "side-grip", role: "separator", tabindex: 0, "aria-orientation": "vertical", "aria-valuemin": 200, "aria-valuemax": 480, "aria-label": "調整側欄寬度", title: "拖曳調整寬度，按兩下恢復",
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
export const canManage = (m) => S.me.host || !S.me.readonly && (m.creator || "") === S.me.id;

export function drawSide() {
  const here = location.hash || "#/", folded = document.body.classList.contains("folded");
  const at = (href) => (here === href || href === "#/new" && (here === "#/" || here === "") ? "page" : null);
  const item = (m) => h("div", { class: "item" }, h("a", { href: "#/m/" + m.id, "aria-current": at("#/m/" + m.id), title: m.title }, h("span", { class: "grow clip" }, m.title), h("span", { class: "state" }, stateIcon(m))),
    canManage(m) && h("button", { type: "button", class: "bare", "aria-label": m.title + " 的選項", "aria-haspopup": "menu", onclick: (e) => menu(e.currentTarget, [
      { label: "改名稱", icon: "edit", onclick: () => renameMission(m) },
      m.archived ? { label: "取消封存", note: "放回清單，可以繼續工作", icon: "refresh", onclick: () => act(null, () => api("PATCH", "missions/" + m.id, { archived: false })) } : { label: "封存", note: "從清單收起來，不會刪除", icon: "box", onclick: () => archiveMission(m) },
      m.archived && S.me.host && { label: "永久刪除…", note: "清掉對話，無法復原", icon: "trash", danger: true, onclick: () => deleteMission(m) }]) }, icon("dots", 16)));
  const scroll = side.querySelector(".missions")?.scrollTop || 0;
  fill(side,
    h("div", { class: "brand" }, h("img", { src: "/icon.svg", alt: "" }), h("span", { class: "grow" }, "AgentHub"),
      h("button", { class: "bare", type: "button", "aria-label": "搜尋", title: "搜尋（Ctrl+K）", onclick: search }, icon("search")),
      h("button", { class: "bare", type: "button", "aria-label": "收起側欄", title: "收起側欄（Ctrl+B）", onclick: fold }, icon("side"))),
    h("nav", { "aria-label": "主要" }, !S.me.readonly && h("a", { href: "#/new", class: "new", "aria-current": at("#/new"), title: "新任務（Ctrl+Shift+O）" }, h("i", {}, icon("plus", 16)), "新任務"),
      NAV().map(([href, label, ic, title]) => h("a", { href, title, "aria-current": at(href) }, icon(ic), label))),
    h("div", { class: "missions" },
      h("h2", {}, "最近"), S.missions.length ? S.missions.map(item) : h("small", {}, S.me.host ? "開始後的任務會列在這裡" : "團隊的任務會列在這裡"),
      archived ? [withHelp(h("h2", {}, "已封存"), ["封存只是把任務收起來。對話和檔案都還在，按標題就能看。", "按右邊的「⋯」可以取消封存，或永久刪除。"]), archived.length ? archived.map(item) : h("small", {}, "沒有封存的任務"),
        h("button", { type: "button", class: "link", onclick: () => { archived = null; drawSide(); } }, "收起已封存")]
        : (S.missions.length > 0 || S.has_archived) && h("button", { type: "button", class: "link", onclick: async () => { archived = await api("GET", "missions?archived=1").catch(() => []); drawSide(); } }, "顯示已封存")),
    S.stale && S.me.host && h("div", { class: "note stale" }, icon("refresh", 16), h("span", { class: "grow" }, "AgentHub 已更新"), button("重新啟動", () => restart(), { class: "tiny" })),
    quotaBox(),
    h("button", { type: "button", class: "me", "aria-haspopup": "menu", onclick: (e) => account(e.currentTarget) },
      h("span", { class: "face", "aria-hidden": "true" }, [...(S.me.name || "我")][0].toUpperCase()),
      h("span", { class: "grow" }, h("b", { class: "clip" }, S.me.name || "我"), h("small", { class: "clip" }, S.me.host ? (S.team_on ? "我開的團隊" : "這台電腦") : S.team_name + " 的團隊" + (S.me.readonly ? "・唯讀" : ""))), icon("updown", 16)));
  side.querySelector(".missions").scrollTop = scroll;
  side.inert = folded && !side.classList.contains("open");
}
/** 「還有多久重置」會隨時間變，只換這一小塊，不動其他地方。 */
function drawQuota() {
  const old = side.querySelector(".quota"), box = old && !old.contains(document.activeElement) && quotaBox();
  if (box) { const y = old.scrollTop; old.replaceWith(box); box.scrollTop = y; }
}
setInterval(() => { if (!document.hidden) drawQuota(); }, 30000);
document.addEventListener("visibilitychange", () => { if (!document.hidden && S.me && stale()) readNow().catch(() => {}); });

function setTheme(v) {
  if (v) { localStorage.theme = v; document.documentElement.dataset.theme = v; } else { localStorage.removeItem("theme"); delete document.documentElement.dataset.theme; }
  dispatchEvent(new Event("themechange"));
}
export const themePicker = () => segments([{ value: "", label: "跟著系統" }, { value: "light", label: "淺色" }, { value: "dark", label: "深色" }], localStorage.theme || "", setTheme, "外觀");

/** 左下角的選單：切換團隊、外觀、設定。 */
function account(btn) {
  const local = SPACE || S.me.host, cur = localStorage.theme || "";
  menu(btn, [
    local && { label: "我的 AgentHub", note: "這台電腦上的任務與 agent", icon: "chat", checked: !SPACE, onclick: () => { if (SPACE) location.href = "/"; } },
    ...(local ? S.teams : []).map((t) => ({ label: t.team + " 的團隊", note: t.out ? "已經不在這個團隊" : t.online ? "我是「" + t.me + "」" : "連線中斷，正在重試", icon: "people", checked: SPACE === t.id, disabled: t.out, onclick: () => { if (SPACE !== t.id) location.href = "/t/" + t.id + "/"; } })),
    local && { label: "加入別人的團隊…", icon: "plus", onclick: () => joinDialog() }, local && null,
    view?.tour && { label: "這一頁怎麼用", icon: "info", onclick: () => setTimeout(() => tour(view.tour())) }, view?.tour && null,
    { label: "跟著系統", icon: "gear", checked: !cur, onclick: () => setTheme("") }, { label: "淺色", icon: "sun", checked: cur === "light", onclick: () => setTheme("light") }, { label: "深色", icon: "moon", checked: cur === "dark", onclick: () => setTheme("dark") },
    null,
    S.me.host ? { label: "設定", icon: "gear", onclick: () => go("#/settings") } : SPACE ? { label: "設定", note: "回到我的 AgentHub", icon: "gear", onclick: () => { location.href = "/#/settings"; } }
      : { label: "登出", icon: "out", onclick: async () => { await api("POST", "logout", {}).catch(() => {}); location.reload(); } },
    S.me.host && { label: "關閉 AgentHub", icon: "out", onclick: shutdown },
  ]);
}

function fold() {
  if (narrow.matches) return side.classList.contains("open") ? closeSide() : openSide();
  const on = document.body.classList.toggle("folded");
  localStorage.folded = on ? "1" : "";
  drawSide();
}
function openSide() {
  side.classList.add("open"); side.inert = false;
  document.body.append(h("div", { class: "scrim", onclick: closeSide }));
  side.querySelector("a")?.focus();
}
function closeSide() {
  side.classList.remove("open");
  document.querySelector(".scrim")?.remove();
  side.inert = narrow.matches || document.body.classList.contains("folded");
}
narrow.addEventListener("change", closeSide);

// ---- 搜尋與快速鍵 ----
let finding = false;
function search() {
  if (finding) return;
  finding = true;
  dialog("搜尋", (close) => {
    let old = [], pos = 0;
    const list = h("div", { class: "found", role: "listbox" });
    const input = h("input", { placeholder: "搜尋任務，或輸入要去的地方", "aria-label": "搜尋", autofocus: true, oninput: () => { pos = 0; draw(); }, onkeydown: (e) => {
      const all = [...list.children];
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); pos = (pos + (e.key === "ArrowDown" ? 1 : -1) + all.length) % Math.max(1, all.length); draw(); }
      if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); all[pos]?.click(); }
    } });
    const draw = () => {
      const q = input.value.trim().toLowerCase(), hit = (t) => t.toLowerCase().includes(q);
      const rows = [...S.missions, ...old].filter((m) => hit(m.title)).slice(0, 30).map((m) => ["chat", m.title, m.archived ? "已封存" : "", "#/m/" + m.id]);
      rows.push(...[!S.me.readonly && ["plus", "新任務", "", "#/new"], ...NAV().map(([a, b, c]) => [c, b, "", a]), S.me.host && ["gear", "設定", "", "#/settings"]].filter(Boolean).filter((x) => hit(x[1])));
      fill(list, rows.map(([ic, t, note, to], i) => h("button", { type: "button", role: "option", "aria-selected": String(i === pos), onclick: () => { close(); go(to); } }, icon(ic), h("span", { class: "grow clip" }, t), note && h("small", {}, note))),
        !rows.length && h("p", { class: "muted" }, "找不到「" + input.value + "」"));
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
    const text = m.asks > b.asks ? "有事情等你決定" : b.running && !m.running && !m.asks ? (m.errors ? "停下來了，有 agent 需要處理" : "這一輪做完了") : "";
    if (!text) continue;
    const n = new Notification(m.title, { body: text, tag: m.id, icon: "/icon.svg" });
    n.onclick = () => { window.focus(); go("#/m/" + m.id); n.close(); };
  }
}

function listen() {
  const es = new EventSource(url("events"));
  es.onopen = () => {
    if (!live) { live = true; document.querySelector(".offline")?.remove(); toast("已重新連線"); refresh().then(() => view?.on?.({ t: "reconnect" })).catch(() => {}); }
  };
  es.onerror = () => {
    if (S.leaving) return es.close();
    if (live) {
      live = false;
      document.getElementById("toasts").append(h("div", { class: "offline toast bad", role: "alert" },
        icon("alert"), S.me.host ? "和 AgentHub 的連線中斷，正在重試。程式關掉了的話，再打開一次就會連回來。" : "和「" + S.team_name + "」的團隊連線中斷，正在重試。他的電腦可能關機或斷網了；回來之後這裡會自動恢復。"));
    }
    if (es.readyState === 2) { es.close(); setTimeout(listen, 4000); }      // 伺服器回了錯誤時，瀏覽器不會自己重連
  };
  es.onmessage = (m) => {
    const e = JSON.parse(m.data);
    if (e.t === "missions" || e.t === "mission") soon("missions", reloadMissions, 400);
    if (["agents", "providers", "settings", "hosts", "people", "teams"].includes(e.t)) soon("boot", async () => { await refresh(); view?.on?.({ t: "boot" }); });
    if (e.t === "usage") soon("limits", async () => { const r = await api("GET", "bootstrap"); S.limits = r.limits; S.quota = r.quota; drawSide(); }, 1500);
    view?.on?.(e);
  };
}

// ---- 登入 ----
let guest = false, ticket = "";
function needLogin() {
  side.replaceChildren();
  document.body.classList.add("solo");
  if (guest) return passcode();
  fill(main, h("div", { class: "page narrow" }, h("div", { class: "card stack" }, h("h1", {}, "請用專屬連結開啟"),
    h("p", {}, "為了不讓其他程式或網站操作你的 agent，這裡需要登入。再打開一次 AgentHub（Windows 點兩下 start.bat，Mac 點兩下 start.command），它會自動開啟專屬連結，不會影響正在進行的工作。"))));
}
/** 組員直接用瀏覽器進來。點邀請連結的人只要填名字；沒有連結就輸入通行碼，第一次再填名字。 */
async function passcode() {
  let team = "", bad = "";
  if (ticket) {
    try {
      const r = await api("POST", "login", { passcode: ticket });
      if (!r.need_name) return location.reload();          // 給我的登入連結：不用填任何東西
      team = r.team || "";
    } catch (e) { bad = e.message; ticket = ""; }
  }
  const code = h("input", { required: true, autocomplete: "one-time-code", spellcheck: "false", placeholder: "XXXX-XXXX-XXXX-XXXX", class: "mono", autofocus: true }), name = h("input", { maxlength: 20, required: !!ticket, placeholder: "大家看到的名字", autocomplete: "nickname" });
  if (ticket) code.value = ticket;
  const who = h("label", { class: "field", hidden: !ticket }, h("b", {}, "你的名字"), name), err = h("p", { class: "status bad", role: "alert" }, bad);
  const form = h("form", { class: "card stack login", onsubmit: async (e) => {
    e.preventDefault(); err.textContent = "";
    const btn = e.submitter; btn.disabled = true;
    try {
      const r = await api("POST", "login", { passcode: code.value, name: name.value });
      if (r.need_name) { who.hidden = false; name.required = true; name.focus(); return; }
      location.reload();
    } catch (x) { err.textContent = x.message; } finally { btn.disabled = false; }
  } }, h("img", { src: "/icon.svg", alt: "", width: 44, height: 44 }), h("h1", {}, ticket ? team + " 邀請你加入團隊" : "加入團隊"), h("p", { class: "muted" }, ticket ? "填個名字就能進去，不用安裝，也不用註冊。" : "輸入開團隊的人給你的通行碼，就能看到任務、傳訊息和檔案。"),
  h("label", { class: "field", hidden: !!ticket }, h("b", {}, "通行碼"), code), who, err, h("button", { class: "btn primary big" }, ticket ? "加入" : "進入"),
  h("small", {}, "進去就能看到團隊正在做的任務。想讓自己電腦上的 Claude Code 或 Codex 也一起工作，之後隨時可以加。"));
  fill(main, h("div", { class: "center" }, form));
  (ticket ? name : code).focus();
}

/** 程式檔案已經換成新版，但執行中的還是舊版。 */
function outdated() {
  fill(main, h("div", { class: "center" }, h("div", { class: "card stack" }, h("h1", {}, "請重新啟動 AgentHub"), h("p", {}, "程式已經更新，但現在執行的還是舊版。設定、任務和登入都會保留；正在工作的 agent 會先停下來，之後按「繼續」就能接著做。"),
    h("div", { class: "row" }, button("重新啟動", () => restart(), { class: "primary" })))));
}

async function boot() {
  const m = location.hash.match(/^#key=([\w-]+)$/);
  if (m) {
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
    if (e.old) return outdated();
    return fill(main, h("div", { class: "center" }, h("div", { class: "card stack" }, h("h1", {}, "暫時打不開"), h("p", {}, e.message), h("div", { class: "row" }, button("再試一次", () => location.reload(), { class: "primary" }), SPACE && h("a", { class: "btn", href: "/" }, "回到我的 AgentHub")))));
  }
  document.body.append(h("button", { type: "button", class: "bare unfold", "aria-label": "展開側欄", title: "展開側欄（Ctrl+B）", onclick: fold }, icon("side", 20)));
  addEventListener("hashchange", route);
  route();
  listen();
}
boot();
