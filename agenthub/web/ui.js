import { LANG, tr } from "./words.js";
// 共用元件：建立元素、圖示、格式化、對話框、選單、Markdown。所有文字都用 textContent，不碰 innerHTML。

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else if (k === "data") Object.assign(el.dataset, v);
    else if (["value", "checked", "disabled", "selected", "indeterminate"].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  add(el, kids);
  return el;
}

export function add(el, kids) {
  for (const k of [kids].flat(Infinity)) {
    if (k === null || k === undefined || k === false) continue;
    el.append(k instanceof Node ? k : String(k));
  }
  return el;
}

export const fill = (el, ...kids) => { el.replaceChildren(); return add(el, kids); };
/** 重畫內容，但鍵盤焦點留在原本的位置。 */
export function refill(el, ...kids) {
  const q = "button, a[href], input, select, textarea, summary", i = el.contains(document.activeElement) ? [...el.querySelectorAll(q)].indexOf(document.activeElement) : -1;
  fill(el, ...kids);
  if (i >= 0) el.querySelectorAll(q)[i]?.focus({ preventScroll: true });
  return el;
}

const SVG = "http://www.w3.org/2000/svg";
export function s(tag, props, ...kids) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  return add(el, kids);
}

const PATHS = {
  plus: "M10 4v12M4 10h12", send: "M10 16V4M5 9l5-5 5 5", pause: "M7 5v10M13 5v10", play: "M7 4.5v11l8.5-5.5z",
  branch: "M6.5 6.7v6.6M13.5 6.7v1a3 3 0 0 1-3 3h-1a3 3 0 0 0-3 2.6M6.5 3.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 1 0 0-3.4M13.5 3.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 1 0 0-3.4M6.5 13.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 1 0 0-3.4",
  stop: "M6 6h8v8H6z", folder: "M3 5.5h5l1.5 2H17v8H3z", file: "M5.5 3h6L15 6.5V17H5.5zM11 3v4h4",
  clip: "M14.5 9.5 9.6 14.4a3 3 0 0 1-4.3-4.3l5.8-5.7a2 2 0 0 1 2.9 2.8l-5.6 5.6a1 1 0 0 1-1.5-1.4l4.7-4.7",
  check: "M4.5 10.5 8.5 14.5 15.5 6", alert: "M10 3.5 17.5 16h-15zM10 8.5v3.5M10 14v.2", x: "M5 5l10 10M15 5 5 15",
  putin: "M14 14 6.5 6.5M6.5 12.5v-6h6", down: "M5.5 8 10 12.5 14.5 8", right: "M8 5.5 12.5 10 8 14.5", left: "M12 5.5 7.5 10 12 14.5",
  dots: "M4.6 10a.7.7 0 1 0 1.4 0 .7.7 0 1 0-1.4 0M9.3 10a.7.7 0 1 0 1.4 0 .7.7 0 1 0-1.4 0M14 10a.7.7 0 1 0 1.4 0 .7.7 0 1 0-1.4 0", gauge: "M3.5 14a7 7 0 1 1 13 0M10 13l3-4.5",
  team: "M7.5 9.5a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2zM2.5 16c.3-3 2.2-4.3 5-4.3s4.7 1.3 5 4.3M13 9.3a2.2 2.2 0 1 0-.6-4.3M14.7 11.9c1.7.4 2.6 1.7 2.8 4.1",
  gear: "M4 6.5h7M15 6.5h1M4 13.5h1M9 13.5h7M13 8.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM7 15.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  down2: "M10 3.5v9M6 9l4 4 4-4M4 16.5h12", refresh: "M15.5 8A6 6 0 1 0 16 11.5M16 4v4h-4", menu: "M3.5 6h13M3.5 10h13M3.5 14h13",
  copy: "M7 7h9v9H7zM13 7V4H4v9h3", clock: "M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM10 6.5V10l2.5 1.5", edit: "M4 16l.8-3.3L13 4.5l2.5 2.5-8.2 8.2z",
  laptop: "M4.5 4.5h11v8h-11zM2.5 15.5h15", phone: "M6 3h8v14H6zM9 14.7h2",
  eye: "M2.5 10s2.8-5 7.5-5 7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5zM10 12.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z",
  lock: "M4.5 9h11v7.5h-11zM7 9V6.5a3 3 0 0 1 6 0V9", side: "M3.5 4.5h13v11h-13zM8 4.5v11", search: "M9 14.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11zM13 13l3.5 3.5", globe: "M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM3 10h14M10 3c2.4 2 3.4 4.3 3.4 7S12.4 15 10 17c-2.4-2-3.4-4.3-3.4-7S7.6 5 10 3z",
  term: "M3.5 4.5h13v11h-13zM6.5 8l2.5 2-2.5 2M10.5 12.5h3", list: "M4 6l1 1 1.8-2M4 13l1 1 1.8-2M9.5 6.5H16M9.5 13.5H16", open: "M8 4.5H4.5v11h11V12M11.5 4h4.5v4.5M16 4l-7 7",
  people: "M7 9.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM13.5 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM2.5 15.5c.3-2.6 2-3.8 4.5-3.8s4.2 1.2 4.5 3.8M13.5 12.2c2.2 0 3.6 1 4 3.3",
  chip: "M6.5 6.5h7v7h-7zM8.5 3.5v3M11.5 3.5v3M8.5 13.5v3M11.5 13.5v3M3.5 8.5h3M3.5 11.5h3M13.5 8.5h3M13.5 11.5h3", sun: "M10 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM10 3v1.5M10 15.5V17M3 10h1.5M15.5 10H17M5 5l1 1M14 14l1 1M15 5l-1 1M6 14l-1 1",
  moon: "M15.8 11.8A6.3 6.3 0 0 1 8.2 4.2a6.3 6.3 0 1 0 7.6 7.6z", updown: "M7 8l3-3 3 3M7 12l3 3 3-3", link: "M8.5 11.5l3-3M9 6.5l1.5-1.5a2.8 2.8 0 0 1 4 4L13 10.5M11 13.5L9.5 15a2.8 2.8 0 0 1-4-4L7 9.5",
  crown: "M4 14.5h12M4 12.5l-.5-6L7 9l3-4.5L13 9l3.5-2.5-.5 6z", out: "M8 4H4.5v12H8M12 6.5L15.5 10 12 13.5M15 10H8", chat: "M3.5 4.5h13v9H9l-3.5 3v-3h-2z", box: "M3.5 5h13v3h-13zM4.5 8v7.5h11V8M8 11h4", pack: "M10 3v5M7.5 5.8 10 8.3l2.5-2.5M10 17v-5M7.5 14.2 10 11.7l2.5 2.5M4 10h12", trash: "M4.5 6h11M8 6V4h4v2M6 6l.7 10.5h6.6L14 6", info: "M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM10 9.5V13M10 7v.1",
};
export function icon(name, size = 18) {
  return s("svg", { viewBox: "0 0 20 20", width: size, height: size, class: "ico", "aria-hidden": "true" },
    s("path", { d: PATHS[name] || PATHS.info }));
}

// ---- 與伺服器溝通 ----
/** 正在看別人的團隊時，網址是 /t/代號/，資料由自己的 AgentHub 轉接。 */
export const SPACE = location.pathname.match(/^\/t\/([0-9a-f]{12})\//)?.[1] || "";
export const url = (path) => (SPACE ? "/t/" + SPACE : "") + "/api/" + path;
export const api = (method, path, body) => call(url(path), method, body);
/** 自己電腦上的 AgentHub；看別人的團隊時也一樣。 */
export const localApi = (method, path, body) => call("/api/" + path, method, body);
/** 指定哪一邊：空字串是自己的 AgentHub，其他是加入的團隊。 */
export const spaceApi = (space, method, path, body) => call((space ? "/t/" + space : "") + "/api/" + path, method, body);
/** 接著使用者原本對話的 agent 要讓組員碰得到之前，先問一次。rows 是伺服器列出來的 agent。 */
function askTalks(rows) {
  const can = { read: tr("看得到這個資料夾裡的檔案"), edit: tr("看得到，也能請他改這個資料夾裡的檔案") };
  return dialog(tr("讓組員也能用「{0}」？", rows.map((r) => r.name).join(tr("、"))), (close) => [
    h("p", {}, tr("他接著你原本的對話。這個任務裡能下指令的組員，包括之後加入的，會：")),
    h("ul", { class: "facts" }, h("li", {}, tr("問得到整段對話的內容，包括你之後在裡面聊的")),
      rows.map((r) => h("li", {}, rows.length > 1 && h("b", {}, r.name + tr("：")), r.folder ? [can[r.permission] || tr("看得到，也能請他改這個資料夾裡的檔案、執行程式"), h("small", { class: "mono", style: { display: "block", "overflow-wrap": "anywhere" } }, r.folder)] : tr("碰不到他原本資料夾裡的檔案，他只在任務的資料夾工作")))),
    h("footer", {}, button(tr("取消"), () => close(false)), button(tr("同意"), () => close(true), { class: "primary" })),
  ], { class: "small" }).then(Boolean);
}

async function call(to, method, body) {
  let r;
  try {
    r = await fetch(to, {
      method, headers: { "X-Lang": LANG, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error(method === "GET" ? tr("現在連不上，請稍後再試一次。") : tr("現在連不上，剛才的動作沒有完成。連上後請再按一次。"));
  }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(d.error || tr("發生錯誤（{0}）", r.status));
    e.status = r.status;
    if (d.ask && !body?.talk_ok) {
      if (await askTalks(d.ask)) return call(to, method, { ...body, talk_ok: true });
      Object.assign(e, { message: tr("沒有變更。"), quiet: true });
    }
    throw e;
  }
  return d;
}

/** 執行使用者觸發的動作：按鈕先停用，失敗時跳出原因。 */
export async function act(btn, fn, done) {
  if (btn) { btn.disabled = true; btn.setAttribute("aria-busy", "true"); }
  try {
    const r = await fn();
    if (done) toast(done);
    return r;
  } catch (e) {
    if (!e.quiet) toast(e.message, "bad");
    return undefined;
  } finally {
    if (btn) { btn.disabled = false; btn.removeAttribute("aria-busy"); }
  }
}

export async function upload(file, name) {
  const r = await fetch(url("upload?name=") + encodeURIComponent(name || file.name), { method: "PUT", body: file, headers: { "X-Lang": LANG } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || tr("上傳失敗"));
  return d;
}

// ---- 格式化 ----
export function money(v) {
  if (v === null || v === undefined) return "—";
  if (v === 0) return "$0";
  if (v < 0.01) return "<$0.01";
  return "$" + v.toLocaleString("en-US", { minimumFractionDigits: v >= 1000 ? 0 : 2, maximumFractionDigits: v >= 1000 ? 0 : 2 });
}
export function num(v) {
  v = v || 0;
  for (const [n, u] of [[1e9, "B"], [1e6, "M"], [1e3, "K"]]) if (v >= n) return (v / n).toFixed(v / n >= 100 ? 0 : 1).replace(/\.0$/, "") + u;
  return String(Math.round(v));
}
export function bytes(v) {
  for (const [n, u] of [[1 << 30, " GB"], [1 << 20, " MB"], [1 << 10, " KB"]]) if (v >= n) return (v / n).toFixed(v / n >= 100 ? 0 : 1) + u;
  return v + " B";
}
const p2 = (n) => String(n).padStart(2, "0");
export function clock(ts) {
  const d = new Date(ts * 1000);
  return p2(d.getHours()) + ":" + p2(d.getMinutes());
}
export function day(ts) {
  const d = new Date(ts * 1000), t = new Date();
  const diff = Math.round((new Date(t.getFullYear(), t.getMonth(), t.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  if (diff === 0) return tr("今天");
  if (diff === 1) return tr("昨天");
  if (!LANG.startsWith("zh")) return d.toLocaleDateString(LANG, { month: "short", day: "numeric", year: d.getFullYear() !== t.getFullYear() ? "numeric" : undefined });
  return tr("{0} 月 {1} 日", (d.getFullYear() !== t.getFullYear() ? tr("{0} 年 ", d.getFullYear()) : "") + (d.getMonth() + 1), d.getDate());
}
export const when = (ts) => (ts ? (day(ts) === tr("今天") ? "" : day(ts) + " ") + clock(ts) : "—");
export function ago(ts) {
  if (!ts) return "—";
  const n = Date.now() / 1000 - ts;
  if (n < 60) return tr("剛剛");
  if (n < 3600) return tr("{0} 分鐘前", Math.floor(n / 60));
  if (n < 86400) return tr("{0} 小時前", Math.floor(n / 3600));
  return day(ts);
}
export function until(ts) {
  const n = ts - Date.now() / 1000;
  if (n <= 0) return tr("已重置");
  if (n < 3600) return tr("{0} 分鐘後重置", Math.ceil(n / 60));
  if (n < 86400) return tr("{0} 小時 {1} 分後重置", Math.floor(n / 3600), Math.floor(n % 3600 / 60));
  return tr("{0} 天 {1} 小時後重置", Math.floor(n / 86400), Math.floor(n % 86400 / 3600));
}
export function dur(sec) {
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return tr("{0} 秒", sec);
  if (sec < 3600) return tr("{0} 分 {1} 秒", Math.floor(sec / 60), sec % 60);
  return tr("{0} 小時 {1} 分", Math.floor(sec / 3600), Math.floor(sec % 3600 / 60));
}
export const EFFORTS = { low: tr("低"), medium: tr("中"), high: tr("高"), xhigh: tr("很高"), max: tr("最高"), minimal: tr("最低"), none: tr("關閉"), ultra: tr("極高") };
/** 模型的顯示名稱；不認得就用原本的代號。 */
export const modelName = (p, id) => [...(p?.models || []), ...(p?.all || [])].find((m) => m.id === id)?.name || id || tr("預設模型");
export const effortName = (e) => (e ? EFFORTS[e] || e : tr("預設"));

// ---- 小元件 ----
export function avatar(a, size) {
  const name = (a?.owner && a.spots && a.remote?.name) || a?.name || "?";          // 自己另一台電腦上的，不要取到電腦的名字
  return h("span", { class: "avatar" + (size ? " " + size : ""), "aria-hidden": "true", style: { "--c": agentColor(a) } },
    // 中文名字取最後一個字：小林、小陳用姓名的第一個字會分不出來
    /^[\u3400-\u9fff]{2,}$/.test(name) ? [...name].at(-1) : [...name][0].toUpperCase());
}
/** 每家公司的品牌色。同一家有好幾個 agent 時，第二位起用深淺變化，才分得出誰是誰。 */
const BRANDS = { claude: "claude", codex: "openai", "api-openai": "openai", antigravity: "google", "api-gemini": "gemini", "api-deepseek": "deepseek", "api-xai": "xai", "api-openrouter": "openrouter" };
export const brand = (provider) => (BRANDS[provider] ? "var(--b-" + BRANDS[provider] + ")" : "");
export const kinds = {};       // 自己開的對話 -> 是哪一家的，由 app.js 更新
export const shades = {};      // agent 代號 -> 同一家裡的第幾位，由 app.js 更新
export function agentColor(a) {
  const b = brand(kinds[a?.agent_id || a?.id] || a?.provider), n = (shades[a?.agent_id || a?.id] || 0) % 4;
  return !b ? color(a?.color) : n ? "color-mix(in srgb, " + b + " " + ["", "58%, var(--ink)", "58%, var(--panel)", "78%, var(--ink)"][n] + ")" : b;
}
export const color = (i) => (i === null || i === undefined ? "var(--muted)" : "var(--c" + (Number(i) % 8) + ")");

export function toast(text, kind = "") {
  const box = document.getElementById("toasts");
  const el = h("div", { class: "toast " + kind }, icon(kind === "bad" ? "alert" : "check"), h("span", {}, text),
    h("button", { class: "bare", "aria-label": tr("關閉通知"), onclick: () => el.remove() }, icon("x", 14)));
  // 開著對話框時，通知要放進最上層才看得到
  (document.querySelector("dialog[open]:last-of-type") || box).append(el);
  setTimeout(() => el.remove(), kind === "bad" ? 9000 : 3500);
}

export function button(label, onclick, opt = {}) {
  return h("button", { type: "button", class: "btn " + (opt.class || ""), onclick, title: opt.title, disabled: opt.disabled,
    "aria-label": opt.aria }, opt.icon && icon(opt.icon, opt.size), label);
}

/** 對話框。content(close) 回傳內容；close(value) 結束並回傳 value。 */
export function dialog(title, content, opt = {}) {
  return new Promise((resolve) => {
    let value;
    const back = document.activeElement;
    const close = (v) => { value = v; el.close(); };
    const el = h("dialog", { class: opt.class || "", "aria-label": title },
      h("header", {}, h("h2", {}, title), h("button", { type: "button", class: "bare", "aria-label": tr("關閉"), onclick: () => close() }, icon("x"))));
    add(el, content(close, el));
    el.addEventListener("close", () => { el.remove(); back?.focus?.(); resolve(value); });
    let downOutside = false;       // 在框內按下、拖到框外放開（例如選取文字）不算點外面
    el.addEventListener("mousedown", (e) => { downOutside = e.target === el; });
    el.addEventListener("click", (e) => { if (e.target === el && downOutside && !opt.sticky) close(); });
    document.body.append(el);
    el.showModal();
    if (touch && !el.querySelector("[autofocus]")) return;       // 手機：不要一打開就跳出鍵盤，或捲到最下面的按鈕
    const first = el.querySelector("[autofocus]") || el.querySelector("input,textarea,select") || el.querySelector("footer .primary:not(.danger)") || el;
    first.focus();
    if (first.matches("input") && !first.readOnly) first.select();       // 預填的文字先選起來，直接打字就會換掉
  });
}

export function confirmBox(title, text, ok, opt = {}) {
  return dialog(title, (close) => [
    h("p", { class: "lead" }, text),
    h("footer", {}, button(tr("取消"), () => close(false)),
      h("button", { type: "button", autofocus: true, class: "btn " + (opt.danger ? "danger" : "primary"), onclick: () => close(true) }, ok)),
  ], { class: "small" }).then(Boolean);
}

/** 按鈕旁的選單。items：{label, note, icon, checked, onclick} 或 null（分隔線）。 */
export function menu(anchor, items) {
  const el = h("div", { role: "menu", onkeydown: (e) => {
    const all = [...el.querySelectorAll("button:not(:disabled)")], i = all.indexOf(document.activeElement);
    if (e.key === "ArrowDown") { e.preventDefault(); all[(i + 1) % all.length].focus(); }
    if (e.key === "ArrowUp") { e.preventDefault(); all[(i - 1 + all.length) % all.length].focus(); }
    if (e.key === "Tab") close();
  } }, items.filter((x) => x !== undefined && x !== false).map((it) => it === null ? h("hr") : h("button", {
    type: "button", disabled: it.disabled, role: it.checked === undefined ? "menuitem" : "menuitemradio", "aria-checked": it.checked === undefined ? null : String(it.checked),
    class: it.danger ? "danger" : "", onclick: () => { close(true); it.onclick(); },
  }, it.avatar ? avatar(it.avatar, "s") : it.icon ? icon(it.icon) : null, h("span", {}, it.label, it.note && h("small", {}, it.note)), it.checked && icon("check", 16))));
  const close = popover(anchor, el, { class: "list" });
}

let closePop = null;
/** 貼著按鈕的小視窗。再按一次按鈕、按 Esc 或點外面就關閉。回傳關閉函式。 */
export function popover(anchor, content, opt = {}) {
  const again = closePop?.anchor === anchor;
  closePop?.();
  if (again) return () => {};
  const el = h("div", { class: "menu " + (opt.class || ""), role: opt.label ? "dialog" : null, "aria-label": opt.label }, content);
  const esc = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); } };
  const close = (focus) => {
    if (closePop !== close) return;
    closePop = null;
    unback();
    el.remove();
    now().setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside, true);
    removeEventListener("resize", place);
    removeEventListener("blur", away);
    document.removeEventListener("keydown", esc, true);
    opt.onclose?.();
    if (focus) now().focus();
  };
  const unback = onBack(() => close());
  const tip = anchor.title;             // 開著的時候按鈕可能被重畫，用同樣的說明找回來
  const now = () => (anchor.isConnected || !tip ? anchor : (anchor = [...document.querySelectorAll("[aria-haspopup]")].find((x) => x.title === tip) || anchor));
  const outside = (e) => { if (!el.contains(e.target) && !anchor.contains(e.target) && !e.target.closest?.("dialog:not(:has(.menu))")) close(); };
  const away = () => { if (document.activeElement?.tagName === "IFRAME") close(); };     // 點進預覽的網頁裡
  const place = () => {
    if (!now().isConnected) return close();
    const r = anchor.getBoundingClientRect(), m = el.getBoundingClientRect(), up = opt.up ? r.top > m.height + 8 : r.bottom + m.height + 6 > innerHeight && r.top > innerHeight - r.bottom;
    el.style.left = Math.max(8, Math.min(opt.right ? r.right - m.width : r.left, innerWidth - m.width - 8)) + "px";
    el.style.top = Math.max(8, up ? r.top - m.height - 6 : Math.min(r.bottom + 6, innerHeight - m.height - 8)) + "px";
  };
  close.anchor = anchor; close.place = place; closePop = close;
  (anchor.closest("dialog") || document.body).append(el);
  place();
  anchor.setAttribute("aria-expanded", "true");
  addEventListener("resize", place);
  addEventListener("blur", away);
  document.addEventListener("keydown", esc, true);
  document.addEventListener("pointerdown", outside, true);
  (el.querySelector("[autofocus]") || el.querySelector("[aria-checked=true], input:checked") || el.querySelector("button:not(:disabled), input"))?.focus({ preventScroll: true });
  return close;
}
/** 小視窗的內容變高變矮之後，重新對齊按鈕。 */
export const replace = () => closePop?.place();
export const closeMenus = () => closePop?.();

export const touch = matchMedia("(pointer: coarse)").matches;
/** 手機的「返回」先收起蓋在畫面上的東西，不離開這一頁。瀏覽器不支援時（iPhone）沒有作用。回傳取消的函式。 */
export function onBack(fn) {
  if (!touch || !window.CloseWatcher) return () => {};
  const w = new CloseWatcher();
  w.onclose = fn;
  return () => w.destroy();
}

/** 名詞旁邊的小「?」。滑過、用鍵盤移到或點一下就顯示說明；點過會留著，按 Esc 或點別的地方才關，所以觸控螢幕也能用。 */
let tip = null;
export function help(text, about = "") {
  const btn = h("button", { type: "button", class: "help", "aria-label": tr("{0}說明", (about ? tr("{0}的", about) : "")), "aria-expanded": "false",
    onpointerenter: (e) => { if (e.pointerType === "mouse" && !tip?.kept) tipOn(btn, text, false); },
    onfocus: () => { if (btn.matches(":focus-visible") && tip?.btn !== btn) tipOn(btn, text, false); },
    onblur: () => { if (tip?.btn === btn) tipOff(); },
    onclick: (e) => { e.preventDefault(); e.stopPropagation(); if (tip?.btn === btn && tip.kept) tipOff(); else tipOn(btn, text, true); } }, h("i", { "aria-hidden": "true" }, "?"));
  return btn;
}
/** 標題或名稱後面接一個「?」。 */
export const withHelp = (el, text, about) => h("div", { class: "hd" }, el, help(text, about || el.textContent));
function tipOff() {
  if (!tip) return;
  tip.el.remove(); tip.btn.setAttribute("aria-expanded", "false"); tip.btn.removeAttribute("aria-describedby");
  for (const [t, f] of tip.on) removeEventListener(t, f, true);
  tip = null;
}
function tipOn(btn, text, kept) {
  tipOff();
  const el = h("div", { class: "helptip", role: "tooltip", id: "helptip" }, [text].flat().map((x) => h("p", {}, x)));
  (btn.closest("dialog") || document.body).append(el);
  const r = btn.getBoundingClientRect(), m = el.getBoundingClientRect(), up = r.bottom + m.height + 8 > innerHeight && r.top > m.height + 8;
  el.style.left = Math.max(8, Math.min(r.left + r.width / 2 - m.width / 2, innerWidth - m.width - 8)) + "px";
  el.style.top = Math.max(8, up ? r.top - m.height - 4 : Math.min(r.bottom + 4, innerHeight - m.height - 8)) + "px";
  btn.setAttribute("aria-expanded", "true"); btn.setAttribute("aria-describedby", "helptip");
  // 畫面隨時可能重畫，按鈕會換成新的，所以看滑鼠位置，不看元件
  const box = el.getBoundingClientRect(), near = (e) => [r, box].some((b) => e.clientX > b.left - 8 && e.clientX < b.right + 8 && e.clientY > b.top - 8 && e.clientY < b.bottom + 8);
  const on = [["keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); tipOff(); } }], ["scroll", (e) => { if (!el.contains(e.target)) tipOff(); }], ["resize", tipOff], ["hashchange", tipOff],
    ["pointerdown", (e) => { if (!el.contains(e.target) && !btn.contains(e.target)) tipOff(); }]];
  if (!kept) on.push(["pointermove", (e) => { if (!near(e) && document.activeElement !== btn) tipOff(); }]);
  for (const [t, f] of on) addEventListener(t, f, true);
  tip = { el, btn, kept, on };
}

export function field(label, control, hint, more) {
  const id = "f" + Math.random().toString(36).slice(2, 8);
  const target = control.matches?.("input,select,textarea") ? control : control.querySelector?.("input,select,textarea");
  if (target && !target.id) target.id = id;
  const name = h("label", { for: target?.id }, label);
  return h("div", { class: "field" }, more ? withHelp(name, more) : name, control, hint && h("small", {}, hint));
}

export function select(options, value, onchange, props = {}) {
  const one = (o) => h("option", { value: o.value, selected: o.value === value, disabled: o.disabled }, o.label);
  return h("select", { ...props, onchange: (e) => onchange?.(e.target.value) }, options.map((o) => (o.group ? h("optgroup", { label: o.group }, o.options.map(one)) : one(o))));
}

export function toggle(label, checked, onchange, hint) {
  return h("label", { class: "toggle" }, h("input", { type: "checkbox", checked, onchange: (e) => onchange?.(e.target.checked, e.target) }),
    h("i", { "aria-hidden": "true" }), h("span", {}, label, hint && h("small", {}, hint)));
}

/** 看用量的時間範圍（天）。最長一年；更早的用自選日期看。 */
export const SPANS = [[1, tr("今天")], [7, tr("7 天")], [30, tr("30 天")], [90, tr("3 個月")], [180, tr("6 個月")], [270, tr("9 個月")], [365, tr("1 年")]].map(([value, label]) => ({ value, label }));
/** 上次選的範圍；以前的「全部」換成一年。 */
export const lastSpan = (v) => (v === "0" ? 365 : Number(v ?? 7));

export function segments(options, value, onchange, label) {
  const el = h("div", { class: "segments", role: "group", "aria-label": label });
  const draw = (v) => fill(el, options.map((o) => h("button", { type: "button", "aria-pressed": String(o.value === v),
    onclick: () => { draw(o.value); onchange(o.value); } }, o.label)));
  draw(value);
  return el;
}

export function meter(ratio, opt = {}) {
  const pct = Math.max(0, Math.min(100, ratio * 100));
  const level = ratio >= 1 ? "full" : ratio >= (opt.warn || 0.8) ? "warn" : "";
  return h("div", { class: "meter " + level, role: "meter", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round(pct),
    "aria-label": opt.label || tr("已使用") }, h("i", { style: { width: pct + "%", background: level ? null : opt.color } }));
}

/** 模型＋思考強度選擇器。models 為空或選「自行輸入」時改成文字框。 */
export function modelPicker(provider, model, effort, onchange, opt = {}) {
  const el = h("div", { class: "row pick" });
  let typing = false;
  const st = { model: model || "", effort: effort || "" };
  const emit = () => onchange({ ...st });
  const draw = () => {
    const list = provider?.models || [];
    const known = list.find((m) => m.id === st.model);
    const efforts = effortsOf(provider, known), opt1 = (m) => ({ value: m.id, label: m.name + (m.note ? tr("（{0}）", m.note) : "") }), old = list.filter((m) => m.old), barred = provider?.barred || [];
    if (st.effort && !efforts.includes(st.effort)) { st.effort = ""; emit(); }
    const freeText = typing || !list.length || list.length > 40;
    const dl = "dl" + Math.random().toString(36).slice(2, 8);
    fill(el,
      field(tr("模型"), freeText
        ? h("span", { class: "wide" }, h("input", { value: st.model, list: dl, placeholder: opt.inherit || tr("模型名稱"), autocomplete: "off", spellcheck: "false",
          oninput: (e) => { st.model = e.target.value.trim(); emit(); } }), h("datalist", { id: dl }, list.map((m) => h("option", { value: m.id }))))
        : select([opt.inherit && { value: "", label: opt.inherit }, !opt.inherit && !st.model && { value: "", label: tr("請選擇…") },
          st.model && !known && { value: st.model, label: st.model },
          ...list.filter((m) => !m.old).map(opt1), old.length && { group: tr("較舊的模型"), options: old.map(opt1) },
          barred.length && { group: tr("這個帳號不能用"), options: barred.map((m) => ({ ...opt1(m), disabled: true })) }, { value: "\0", label: tr("自行輸入…") }].filter(Boolean),
        st.model, (v) => { if (v === "\0") typing = true; else st.model = v; emit(); draw(); if (typing) el.querySelector("input")?.focus(); })),
      efforts.length ? field(tr("思考強度"), select([{ value: "", label: opt.inherit ? tr("不變") : tr("預設") }, ...efforts.map((e) => ({ value: e, label: effortName(e) }))],
        st.effort, (v) => { st.effort = v; emit(); }), null, tr("回答前先想多久。越高通常越仔細，也越慢、越花額度。一般工作用「預設」就好。")) : null, opt.hint && h("small", { class: "wide" }, opt.hint));
  };
  draw();
  return el;
}

/** 這個模型可以選哪些思考強度。 */
const effortsOf = (p, m) => m?.efforts ?? p?.efforts ?? [];

/** 金額輸入：空白＝不限。 */
export function moneyInput(value, onchange, placeholder = tr("不限")) {
  return h("span", { class: "money" }, h("span", { "aria-hidden": "true" }, "$"),
    h("input", { type: "number", min: 0, step: "any", inputmode: "decimal", value: value ?? "", placeholder,
      onchange: (e) => onchange?.(e.target.value === "" ? null : Number(e.target.value)) }));
}

/** 訂閱額度用到幾 % 就停：滑桿和輸入方格連動。null 是跟著設定頁的停止線走，也就是拉到最右邊。used 是目前用到多少，會標在滑桿上。 */
export function stopPick(value, line, onchange, used = null) {
  const low = Math.min(10, line), now = used === null ? null : Math.round(used), at = (v) => (line > low ? Math.max(0, Math.min(1, (v - low) / (line - low))) : 1);
  const clean = (v) => Math.max(1, Math.min(line, Math.round(Number(v)) || line));
  const bar = h("input", { type: "range", min: low, max: line, step: 1, "aria-label": tr("用到多少就停"), oninput: (e) => put(e.target.value, bar) });
  const box = h("input", { type: "number", inputmode: "numeric", min: 1, max: line, step: 1, "aria-label": tr("用到幾 % 就停"), oninput: (e) => { if (e.target.value && Number(e.target.value) <= line) put(e.target.value, box); }, onchange: (e) => put(e.target.value) });
  const say = h("small", { role: "status" });
  const draw = (v, from) => {
    if (from !== bar) bar.value = v;
    if (from !== box) box.value = v;
    bar.style.setProperty("--to", at(v) * 100 + "%");
    const stop = now !== null && v <= now;
    say.className = stop ? "hot" : "";
    fill(say, now === null ? null : stop ? tr("現在已經用了 {0}%，設在這裡會馬上停下來。", now) : tr("現在用了 {0}%。", now));
  };
  const put = (raw, from) => { const v = clean(raw); draw(v, from); onchange(v >= line ? null : v); };
  draw(clean(value && value < line ? value : line));
  return h("div", { class: "slide" }, h("div", { class: "row" }, h("span", { class: "track" }, bar, now !== null && now >= low && now <= line && h("i", { "aria-hidden": "true", title: tr("現在用了 {0}%。", now), style: { "--at": at(now) } })), h("span", { class: "unit" }, box, h("span", { "aria-hidden": "true" }, "%"))), say);
}
/** 停止線的說明，和最高只能設到哪裡。 */
export const GAP = /^(zh|ja)/.test(LANG) ? "" : " ";         // 兩句話中間：中文不用空格
export const stopHint = (line, host) => [tr("5 小時、每週等任何一個上限到了就先停，重置後會自動接著做。"), GAP, host ? [tr("最高 {0}%，要再高請改", line), GAP, h("a", { href: "#/settings" }, tr("設定頁的停止線")), tr("。")] : tr("最高 {0}%。", line)];

export function empty(title, text, ...actions) {
  return h("div", { class: "empty" }, h("h3", {}, title), text && h("p", {}, text), actions.length ? h("div", { class: "row" }, actions) : null);
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); } catch {
    const t = h("textarea", { value: text });
    document.body.append(t); t.select(); document.execCommand("copy"); t.remove();
  }
  toast(tr("已複製"));
}

export function command(text) {
  return h("div", { class: "cmd" }, h("code", {}, text), h("button", { type: "button", class: "bare", "aria-label": tr("複製指令"), title: tr("複製"), onclick: () => copyText(text) }, icon("copy", 16)));
}

/** 資料夾選擇器，回傳路徑或 undefined。 */
export function pickFolder(start) {
  return dialog(tr("選擇資料夾"), (close) => {
    let cur = "";
    const list = h("div", { class: "dirs" }), path = h("input", { "aria-label": tr("路徑"), spellcheck: "false", onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); go(path.value); } } });
    const go = async (p) => {
      try {
        const d = await api("GET", "browse?path=" + encodeURIComponent(p || ""));
        cur = d.path; path.value = d.path;
        fill(list, d.parent && h("button", { type: "button", onclick: () => go(d.parent) }, icon("left"), tr("上一層")),
          !d.parent && d.roots.length > 1 && d.roots.map((r) => h("button", { type: "button", onclick: () => go(r) }, icon("folder"), r)),
          d.dirs.map((n) => h("button", { type: "button", onclick: () => go(d.path.replace(/[\\/]$/, "") + (d.path.includes("\\") ? "\\" : "/") + n) }, icon("folder"), n)),
          !d.dirs.length && h("p", { class: "muted" }, tr("裡面沒有其他資料夾")));
      } catch (e) { toast(e.message, "bad"); }
    };
    go(start || "");
    return [h("div", { class: "row" }, path, button(tr("前往"), () => go(path.value))), list,
      h("footer", {}, button(tr("取消"), () => close()), button(tr("使用這個資料夾"), () => close(cur), { class: "primary" }))];
  });
}

// ---- Markdown（只支援常用語法）----
function inline(text) {
  const out = [];
  const re = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|\*\*([^*\n]+?(?:\*[^*\n]+\*[^*\n]*)*)\*\*|(?<![\w*])\*([^*\s][^*\n]*?)\*(?![\w*])|~~([^~\n]+)~~|\[([^\]\n]+)\]\(([^()\s]+(?:\([^()\s]*\)[^()\s]*)*)\)|(https?:\/\/[^\s<>()"'，。；、）」]+[^\s<>()"'，。；、）」.,;:!?])/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[2] !== undefined) out.push(h("code", {}, m[2].trim() || m[2]));
    else if (m[3] !== undefined) out.push(h("strong", {}, inline(m[3])));
    else if (m[4] !== undefined) out.push(h("em", {}, inline(m[4])));
    else if (m[5] !== undefined) out.push(h("s", {}, inline(m[5])));
    else if (m[6] !== undefined) out.push(/^https?:\/\//.test(m[7]) ? h("a", { href: m[7], target: "_blank", rel: "noopener noreferrer" }, inline(m[6])) : h("span", { title: m[7] }, inline(m[6])));
    else out.push(h("a", { href: m[8], target: "_blank", rel: "noopener noreferrer" }, m[8]));
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const LIST = /^(\s*)([-*+]|\d{1,4}[.)、])\s+(.*)$/;
const cells = (l) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));

function parseList(lines, i, indent) {
  const ordered = /\d/.test(lines[i].match(LIST)[2]);
  const el = h(ordered ? "ol" : "ul", ordered ? { start: parseInt(lines[i].match(LIST)[2], 10) } : {});
  while (i < lines.length) {
    const m = lines[i].match(LIST);
    if (!m) {
      if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && el.lastChild) { add(el.lastChild, [h("br"), inline(lines[i].trim())]); i++; continue; }
      if (!lines[i].trim() && lines[i + 1]?.match(LIST) && lines[i + 1].match(LIST)[1].length >= indent) { i++; continue; }
      break;
    }
    const ind = m[1].length;
    if (ind < indent) break;
    if (ind > indent + 1 && el.lastChild) { const [sub, j] = parseList(lines, i, ind); el.lastChild.append(sub); i = j; continue; }
    if (/\d/.test(m[2]) !== ordered) break;
    const box = m[3].match(/^\[([ xX])\]\s+(.*)$/);
    el.append(box ? h("li", { class: "todo" }, h("input", { type: "checkbox", disabled: true, checked: box[1] !== " " }), inline(box[2])) : h("li", {}, inline(m[3])));
    i++;
  }
  return [el, i];
}

export function markdown(text) {
  const root = h("div", { class: "md" }), lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    let m;
    if (!l.trim()) { i++; continue; }
    if ((m = l.match(/^\s*(`{3,}|~{3,})\s*([\w+#.-]*)/))) {
      const buf = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(m[1]); i++) buf.push(lines[i]);
      i++;
      const code = buf.join("\n");
      root.append(h("div", { class: "codeblock" }, h("button", { type: "button", class: "bare", "aria-label": tr("複製程式碼"), title: tr("複製"), onclick: () => copyText(code) }, icon("copy", 15)),
        h("pre", { tabindex: 0 }, h("code", {}, highlight(code, m[2])))));
    } else if ((m = l.match(/^(#{1,6})\s+(.*?)\s*#*$/))) {
      root.append(h("h" + Math.min(6, m[1].length + 2), {}, inline(m[2]))); i++;
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { root.append(h("hr")); i++;
    } else if (l.includes("|") && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1] || "") && lines[i + 1].includes("|")) {
      const align = cells(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? "center" : /-:$/.test(c) ? "right" : null));
      const cell = (tag) => (c, k) => h(tag, { class: c.length <= 10 ? "nobr" : null, style: align[k] ? { "text-align": align[k] } : null }, inline(c));
      const head = cells(l), body = h("tbody");
      for (i += 2; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) body.append(h("tr", {}, cells(lines[i]).map(cell("td"))));
      root.append(h("div", { class: "tablewrap", tabindex: 0 }, h("table", {}, h("thead", {}, h("tr", {}, head.map(cell("th")))), body)));
    } else if (LIST.test(l)) { const [el, j] = parseList(lines, i, l.match(LIST)[1].length); root.append(el); i = j;
    } else if (/^\s*>/.test(l)) {
      const buf = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) buf.push(lines[i].replace(/^\s*>\s?/, ""));
      root.append(h("blockquote", {}, ...markdown(buf.join("\n")).childNodes));
    } else {
      const buf = [];
      while (i < lines.length && lines[i].trim() && !/^\s*(`{3}|~{3}|#{1,6}\s|>)/.test(lines[i]) && !(buf.length && LIST.test(lines[i]))
        && !(buf.length && lines[i].includes("|") && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] || ""))) buf.push(lines[i++]);
      if (!buf.length) buf.push(lines[i++]);
      root.append(h("p", {}, buf.flatMap((b, k) => [k ? h("br") : null, inline(b)])));
    }
  }
  return root;
}

// ---- 程式碼上色（通用規則：註解、字串、數字、常見關鍵字）----
const WORDS = "abstract|and|as|assert|async|await|begin|break|case|catch|class|const|continue|def|default|del|delete|do|elif|else|end|endmodule|enum|except|export|extends|false|False|final|finally|fn|for|from|func|function|global|go|if|impl|import|in|include|input|instanceof|interface|is|lambda|let|logic|match|module|mut|new|nil|None|not|null|or|output|package|pass|private|protected|pub|public|raise|reg|return|self|static|struct|super|switch|this|throw|trait|true|True|try|type|typedef|typeof|undefined|union|use|using|var|void|while|wire|with|yield|always|always_ff|always_comb|assign|parameter|localparam|int|float|double|char|bool|string|echo|then|fi|done|SELECT|FROM|WHERE|INSERT|UPDATE|CREATE|TABLE";
const HASH = /^(py|pyi|sh|bash|zsh|rb|yml|yaml|toml|ini|cfg|conf|r|pl|tcl|mk|makefile|dockerfile|ps1|sdc|gitignore|env)$/i;
export function highlight(text, lang = "") {
  if (/^(txt|text|log|csv|md|markdown|)$/i.test(lang) || text.length > 150000) return [text];
  const xml = /^(html?|xml|svg|vue)$/i.test(lang), notes = xml ? "<!--[\\s\\S]*?-->" : HASH.test(lang) ? "#[^\\n]*" : /^(sql|lua|vhdl?|hs)$/i.test(lang) ? "--[^\\n]*" : "\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/";
  const re = new RegExp("(" + notes + ")|(\"\"\"[\\s\\S]*?\"\"\"|\"(?:\\\\.|[^\"\\\\\\n])*\"|'(?:\\\\.|[^'\\\\\\n])*'|`(?:\\\\.|[^`\\\\])*`)|\\b(\\d[\\w.']*)\\b|" + (xml ? "(<\\/?[\\w:-]+|\\/?>)" : "(?<![\\w.$-])(" + WORDS + ")(?![\\w-])"), "g");
  const out = [];
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(h("span", { class: m[1] !== undefined ? "hl-c" : m[2] !== undefined ? "hl-s" : m[3] !== undefined ? "hl-n" : "hl-k" }, m[0]));
    last = re.lastIndex;
  }
  out.push(text.slice(last));
  return out;
}

/** 模型與思考強度的小視窗：點一下就換，和輸入框旁的按鈕搭配。 */
export function modelPop(anchor, provider, cur, onchange, opt = {}) {
  const st = { model: cur.model || "", effort: cur.effort || "" }, box = h("div", { class: "modelpop" });
  const draw = () => {
    const list = provider?.models || [], known = list.find((m) => m.id === (st.model || opt.base)), efforts = effortsOf(provider, known), old = list.length > 40 ? [] : list.filter((m) => m.old), barred = provider?.barred || [];
    const set = (v) => { Object.assign(st, v); draw(); onchange({ ...st }); replace(); };
    const shown = list.length > 40 ? list.slice(0, 40) : list.filter((m) => !m.old || m.id === st.model), unfold = box.querySelector(".models details")?.open, top = box.querySelector(".models")?.scrollTop || 0;
    refill(box, opt.title && h("h3", {}, opt.title),
      h("div", { class: "models", role: "radiogroup", "aria-label": tr("模型") }, opt.inherit && row({ id: "", name: opt.inherit }), st.model && !known && row({ id: st.model, name: st.model }), shown.map(row),
        barred.map((m) => h("button", { type: "button", role: "radio", "aria-checked": "false", disabled: true }, h("span", {}, m.name, h("small", {}, tr("這個帳號不能用"))))),
        old.length ? h("details", { open: unfold }, h("summary", {}, tr("較舊的模型")), old.filter((m) => m.id !== st.model).map(row)) : null),
      (list.length > 40 || !list.length || opt.free) && h("form", { class: "row", onsubmit: (e) => { e.preventDefault(); const v = e.target.elements[0].value.trim(); if (v) set({ model: v, effort: "" }); } },
        h("input", { placeholder: tr("其他模型名稱"), "aria-label": tr("其他模型名稱"), spellcheck: "false", autocomplete: "off", list: "allmodels" }), h("datalist", { id: "allmodels" }, list.map((m) => h("option", { value: m.id }))), h("button", { class: "btn tiny" }, tr("使用"))),
      efforts.length ? h("div", { class: "effort" }, h("span", {}, tr("思考強度")), h("div", { class: "chips" }, ["", ...efforts].map((e) => h("button", { type: "button", "aria-pressed": String(st.effort === e), onclick: () => set({ effort: e }) }, effortName(e))))) : null,
      opt.note && h("small", {}, opt.note));
    if (box.querySelector(".models")) box.querySelector(".models").scrollTop = top;
    function row(m) {
      return h("button", { type: "button", role: "radio", "aria-checked": String(m.id === st.model), onclick: () => set({ model: m.id, effort: effortsOf(provider, m).includes(st.effort) ? st.effort : "" }) },
        h("span", {}, m.name || m.id, m.note && h("small", {}, m.note)), m.id === st.model && icon("check", 16));
    }
  };
  draw();
  return popover(anchor, box, { label: tr("模型與思考強度"), up: true, right: opt.right });
}
