// 右側面板裡的檔案、預覽網頁、終端機。
import { h, fill, api, act, url, avatar, icon, bytes, copyText, when, markdown, highlight, button, menu, select, empty, toast } from "./ui.js";
import { S, watching } from "./app.js";
import { editor } from "./editor.js";
import { terminal, termSize } from "./term.js";
import { tr } from "./words.js";

const ext = (n) => (n.match(/\.([^.\\/]+)$/)?.[1] || (/^(makefile|dockerfile)$/i.test(n) ? n : "")).toLowerCase();
const base = (n) => n.split(/[\\/]/).pop();

/** 解析 CSV／TSV，支援引號裡的逗號與換行。 */
export function csv(text, sep) {
  const rows = [[]];
  let cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += c; i++; } else quoted = false; } else cell += c; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === sep || c === "\n") { rows.at(-1).push(cell.replace(/\r$/, "")); cell = ""; if (c === "\n") { if (rows.length > 1000) return rows; rows.push([]); } }
    else cell += c;
  }
  if (cell || rows.at(-1).length) rows.at(-1).push(cell);
  return rows.filter((r) => r.length > 1 || r[0]);
}

/** 檔案內容。文字一律當純文字處理，不會執行。file：{name, url, sub, sha, web, edit} */
export function viewer(file, { back, browse, doc } = {}) {
  const kind = ext(file.name), join = file.url.includes("?") ? "&" : "?", body = h("div", { class: "v-body", tabindex: 0 }), tools = h("span", { class: "views" });
  let raw = false, wrap = localStorage.wrap !== "0", text = null, blob = "", part = false, ed = null;
  const nice = /^(md|markdown|csv|tsv|svg)$/.test(kind);
  const flip = (ic, label, on, fn) => h("button", { type: "button", class: "bare", "aria-pressed": String(on), "aria-label": label, title: label, onclick: () => { fn(); show(); } }, icon(ic));
  function show() {
    if (ed) return fill(tools, ed.state, button(tr("完成"), finish, { class: "tiny" }));
    fill(tools, text !== null && file.edit && doc && button(tr("編輯"), write, { class: "tiny", icon: "edit", size: 14 }), text !== null && nice && flip("file", raw ? tr("看排版後的樣子") : tr("看原始文字"), raw, () => { raw = !raw; }), text !== null && (raw || !nice) && flip("menu", tr("太長的行自動換行"), wrap, () => { wrap = !wrap; localStorage.wrap = wrap ? "1" : "0"; }));
    if (text === null) return;
    if (!text) return fill(body, empty(tr("空白檔案")));
    if (nice && !raw) {
      if (kind === "svg") { blob ||= URL.createObjectURL(new Blob([text], { type: "image/svg+xml" })); return fill(body, h("div", { class: "pic" }, h("img", { src: blob, alt: file.name }))); }
      if (kind === "csv" || kind === "tsv") {
        const [head, ...rows] = csv(text, kind === "tsv" ? "\t" : ","), n = rows.length, num = (v) => v !== "" && !Number.isNaN(Number(v));
        return fill(body, h("div", { class: "tablewrap" }, h("table", {}, h("thead", {}, h("tr", {}, (head || []).map((c) => h("th", {}, c)))), h("tbody", {}, rows.slice(0, 500).map((r) => h("tr", {}, r.map((c) => h("td", { class: num(c) ? "n" : null }, c)))))), n > 500 && h("small", {}, tr("只顯示前 500 列。"))));
      }
      return fill(body, markdown(text));
    }
    const lines = text.replace(/\n$/, "").split("\n").length;
    fill(body, h("div", { class: "source" + (wrap ? " wrap" : "") }, !wrap && h("div", { class: "no", "aria-hidden": "true" }, Array.from({ length: Math.min(lines, 20000) }, (_, i) => i + 1).join("\n")), h("pre", { style: wrap ? { "grid-column": "1 / -1", "padding-left": "16px" } : null }, highlight(text, kind))));
  }
  async function write(e) {
    ed = await act(e.currentTarget, () => editor(doc, file.edit, kind));
    if (ed) { fill(body, ed.el); show(); ed.focus(); }
  }
  async function finish() { const t = ed.text(); await ed.close(); ed = null; text = t; part = false; show(); }
  const web = file.web && /^html?$/.test(kind) && browse;
  const el = h("div", { class: "viewer" }, h("div", { class: "v-bar" }, back && h("button", { type: "button", class: "bare", "aria-label": tr("回到檔案清單"), title: tr("回到檔案清單"), onclick: back }, icon("left")),
    h("b", { class: "grow clip", title: file.name }, base(file.name)), tools, web && button(tr("預覽網頁"), () => browse(file.web), { class: "tiny", icon: "globe", size: 14 }),
    h("a", { class: "bare", href: file.url, download: base(file.name), "aria-label": tr("下載"), title: tr("下載") }, icon("down2"))), body,
    h("div", { class: "v-foot" }, h("div", { class: "clip", title: file.name }, [file.name !== base(file.name) && file.name, file.sub].filter(Boolean).join("・") || base(file.name)), file.sha && h("div", { class: "mono" }, "SHA-256 " + file.sha)));
  fill(body, h("p", { class: "stack muted" }, tr("載入中…")));
  fetch(file.url + join + "preview=1").then(async (r) => {
    if (!r.ok) throw new Error((await r.json()).error || tr("讀不到這個檔案"));
    const type = r.headers.get("Content-Type");
    if (type.startsWith("image/")) return fill(body, h("div", { class: "pic" }, h("img", { src: file.url + join + "preview=1", alt: file.name })));
    if (type === "application/pdf") return fill(body, h("iframe", { src: file.url + join + "preview=1#navpanes=0&view=FitH", title: file.name }));
    text = await r.text(); part = r.headers.get("X-Truncated") === "1"; show();
    if (part) body.append(h("p", { class: "v-foot" }, tr("檔案很大，只顯示前 200 KB。下載後可以看全部。")));
  }).catch((e) => fill(body, empty(tr("沒辦法在這裡顯示"), e.message, h("a", { class: "btn", href: file.url, download: base(file.name) }, icon("down2"), tr("下載")))));
  return { el, on: (e) => ed?.on(e), close: () => { ed?.close(); if (blob) URL.revokeObjectURL(blob); } };
}

/** 檔案分頁：資料夾樹、傳送過的檔案、agent 改過的檔案。ctx：{id, data, mem, browse} */
export function filesPane(ctx) {
  const el = h("div", { class: "p-body" }), tree = h("div", { class: "tree", role: "tree", "aria-label": tr("資料夾") }), lists = h("div", { class: "stack tight" }), top = h("div", { class: "row", style: { "flex-wrap": "nowrap" } }), where = h("div", { class: "where" });
  let who = null, open = new Set(), cache = {}, view = null, sig = "", again = 0, scroll = 0;
  const may = (id) => !watching(ctx.data().mission) && !ctx.data().mission.archived && ctx.data().members.some((x) => x.agent_id === id && ((x.owner || "") === S.me.id || x.permission !== "read"));
  // 看得到資料夾的人：主持人，和能下指令的組員。共用同一個專案的 agent 只列一次
  const mem = () => ctx.data().members.find((x) => x.agent_id === who), here = (x = mem()) => S.me.host && !!x && !x.owner;
  const proj = () => { const m = ctx.data().mission; return m.split ? "" : m.project_dir; }, shared = () => !!proj() || !S.me.host && ctx.data().mission.shared_dir;
  function places() {
    if (watching(ctx.data().mission)) return [];
    const all = ctx.data().members, own = all.filter((x) => !x.owner), lead = own.find((x) => x.agent_id === ctx.data().mission.leader_id) || own[0];
    return [...(shared() ? [lead].filter(Boolean) : own), ...all.filter((x) => x.owner)].map((x) => ({ value: x.agent_id, label: shared() && !x.owner ? proj() ? base(proj()) : tr("專案資料夾") : tr("{0} 的資料夾", x.name) }));
  }
  const file = (path, size) => ({ name: path, url: url("missions/" + ctx.id + "/file?who=" + who + "&path=" + encodeURIComponent(path)), sub: size === undefined ? "" : bytes(size), web: here() ? { who, path } : null, edit: may(who) ? { who, path } : null });

  async function load(path) {
    try { cache[path] = await api("GET", "missions/" + ctx.id + "/tree?who=" + who + "&path=" + encodeURIComponent(path)); } catch (e) { if (path) { open.delete(path); delete cache[path]; } else cache[""] = { entries: [], error: e.message }; }
  }
  async function reload() { await Promise.all(["", ...open].map(load)); drawTree(); drawWhere(); }
  /** 這個資料夾在電腦上的位置，可以複製。 */
  function drawWhere() {
    const p = cache[""]?.root;
    where.hidden = !p;
    if (p && where.title !== p) { where.title = p; fill(where, h("span", { class: "clip" }, h("bdi", {}, p)), h("button", { type: "button", class: "bare", "aria-label": tr("複製路徑"), title: tr("複製路徑"), onclick: () => copyText(p) }, icon("copy", 15))); }
  }
  function drawTree() {
    const focus = tree.querySelector(":focus")?.dataset.p, out = [];
    const walk = (path, deep) => {
      const d = cache[path];
      if (!d) return;
      for (const e of d.entries) {
        const p = path ? path + "/" + e.name : e.name, on = open.has(p), pad = { "padding-left": 6 + deep * 15 + (e.dir ? 0 : 20) + "px" };
        out.push(h("button", { type: "button", role: "treeitem", "aria-expanded": e.dir ? String(on) : null, data: { p }, title: p, style: pad, onclick: async () => {
          if (!e.dir) return show(file(p, e.size));
          if (on) open.delete(p); else { open.add(p); if (!cache[p]) await load(p); }
          drawTree();
        } }, e.dir && h("span", { class: "twist", style: { display: "grid" } }, icon("right", 13)), icon(e.dir ? "folder" : "file", 16), h("span", { class: "clip" }, e.name), !e.dir && h("small", {}, bytes(e.size))));
        if (e.dir && on) { walk(p, deep + 1); if (cache[p] && !cache[p].entries.length) out.push(h("small", { class: "void", style: { "padding-left": 26 + (deep + 1) * 15 + "px" } }, tr("空的資料夾"))); }
      }
      if (d.more) out.push(h("small", { class: "void" }, tr("項目太多，只列出前 2000 個")));
    };
    walk("", 0);
    fill(tree, out.length ? out : h("small", { class: "void" }, cache[""]?.error || tr("資料夾是空的，agent 開始工作後檔案會出現在這裡。")));
    if (focus) tree.querySelector('[data-p="' + CSS.escape(focus) + '"]')?.focus();
  }
  const moveKey = (e) => {
    const all = [...tree.querySelectorAll("button")], i = all.indexOf(document.activeElement), b = all[i];
    if (!b) return;
    const go = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (go !== undefined) { e.preventDefault(); all[Math.max(0, Math.min(all.length - 1, go))].focus(); }
    if (e.key === "ArrowRight" && b.getAttribute("aria-expanded") === "false" || e.key === "ArrowLeft" && b.getAttribute("aria-expanded") === "true") { e.preventDefault(); b.click(); }
  };
  tree.addEventListener("keydown", moveKey);

  function show(f) {
    if (!view) scroll = el.scrollTop;
    view?.close();
    view = viewer(f, { back: () => { hide(); if (who !== null) reload(); }, browse: S.me.host && ctx.browse, doc: ctx.id });
    el.classList.add("fill");
    fill(el, view.el);
  }
  function hide() { view?.close(); view = null; el.classList.remove("fill"); compose(); el.scrollTop = scroll; }
  function compose() { fill(el, who !== null && [top, where, tree], lists); }

  function draw() {
    const d = ctx.data(), mine = places(), one = shared();
    if (mine.length && (who === null || !mine.some((x) => x.value === who))) { who = (mine.find((x) => x.value === d.mission.leader_id) || mine[0]).value; open = new Set(); cache = {}; reload(); }
    const now = JSON.stringify([d.files.length, d.files[0]?.id, Object.values(d.turns).map((t) => [t.id, t.changed]), mine, who]);
    if (now === sig) return;
    sig = now;
    fill(top, h("span", { class: "grow" }, mine.length === 1 ? h("b", { class: "clip", style: { display: "block" }, title: proj() || null }, mine[0].label) : select(mine, who, (v) => { who = v; open = new Set(); cache = {}; sig = ""; reload(); draw(); }, { "aria-label": tr("看誰的資料夾") })),
      h("button", { type: "button", class: "bare", "aria-label": tr("重新整理"), title: tr("重新整理"), onclick: (e) => act(e.currentTarget, reload) }, icon("refresh")),
      here() && h("button", { type: "button", class: "bare", "aria-label": tr("用檔案總管打開"), title: tr("用檔案總管打開"), onclick: (e) => act(e.currentTarget, () => api("POST", "missions/" + ctx.id + "/reveal", { project: !!proj() })) }, icon("open")));
    const seen = new Set(), made = [];
    for (const t of Object.values(d.turns).sort((a, b) => b.id - a.id)) for (const p of JSON.parse(t.changed || "[]")) {
      const k = (one && !d.members.some((x) => x.agent_id === t.agent_id && x.owner) ? "" : t.agent_id) + p;
      if (!seen.has(k)) { seen.add(k); made.push({ p, t }); }
    }
    const card = (ic, name, onclick, down, note) => h("div", { class: "filerow" }, h("button", { type: "button", title: name, onclick }, icon(ic, 16), h("span", {}, h("span", { class: "clip" }, name), h("small", { class: "clip" }, note))), down && h("a", { class: "bare", href: down, download: base(name), "aria-label": tr("下載 {0}", name), title: tr("下載") }, icon("down2")));
    fill(lists, !mine.length && !d.files.length && !made.length && empty(tr("還沒有檔案"), tr("agent 互傳或改過的檔案會列在這裡，你也可以直接把檔案拖進對話。")),
      d.files.length ? h("h3", {}, tr("傳送過的檔案")) : null,
      d.files.map((f) => card("file", f.name, () => show(sent(f)), url("files/" + f.id), ctx.mem(f.sender).name + " → " + f.recipients.map((x) => ctx.mem(x).name).join(tr("、")) + "・" + (f.version > 1 ? tr("第 {0} 版・", f.version) : "") + bytes(f.size) + "・" + when(f.ts))),
      made.length ? h("h3", {}, tr("agent 改過的檔案")) : null,
      made.slice(0, 100).map(({ p, t }) => card("edit", p, () => show(changed(p, t)), null, ctx.mem(t.agent_id).name + "・" + when(t.ended))));
    if (!view) compose();
  }
  const sent = (f) => ({ name: f.name, url: url("files/" + f.id), sub: tr("第 {0} 版・{1}", f.version, bytes(f.size)), sha: f.sha256 });
  const changed = (p, t) => ({ name: p, url: url("turns/" + t.id + "/file?path=" + encodeURIComponent(p)), sub: tr("{0} 改過", ctx.mem(t.agent_id).name), web: ctx.data().members.some((x) => x.agent_id === t.agent_id && !x.owner) ? { who: t.agent_id, path: p } : null, edit: may(t.agent_id) ? { who: t.agent_id, path: p } : null });
  return { el, on: (e) => view?.on(e), draw, show, sent, changed, refresh: () => { if (who !== null && Date.now() - again > (here() ? 1500 : 5000)) { again = Date.now(); reload(); } }, close: () => view?.close() };
}

/** 像不像網址；不像的就拿去搜尋。 */
export const isAddress = (v) => /^https?:\/\//i.test(v) || !/\s/.test(v) && (/^\d{2,5}$/.test(v) || /^(localhost|\[::1\]|\d+\.\d+\.\d+\.\d+)(:\d+)?([/?#]|$)/i.test(v) || /^[^/?#@:]+\.[^./?#@:\d]{2,}(:\d+)?([/?#]|$)/.test(v));

/** 預覽網頁分頁：看 agent 做的網頁、這台電腦上跑起來的網站，或其他網址。 */
export function webPane(ctx) {
  const el = h("div", { class: "p-body fill" }), body = h("div", { class: "v-body" });
  let cur = null, past = [];
  const addr = h("input", { type: "text", inputmode: "url", placeholder: tr("輸入網址，或要搜尋的字"), "aria-label": tr("網址或要搜尋的字"), spellcheck: "false", autocomplete: "off" });
  const tool = (ic, label, fn) => h("button", { type: "button", class: "bare", "aria-label": label, title: label, onclick: fn }, icon(ic));
  let turn = 0;
  const backBtn = tool("left", tr("上一頁"), () => { past.pop(); const p = past.at(-1); cur = null; if (p) { past.pop(); open(p); } else home(); });
  const form = h("form", { class: "v-bar", onsubmit: (e) => { e.preventDefault(); if (addr.value.trim()) go(addr.value.trim()); } }, backBtn, tool("refresh", tr("重新載入"), () => { if (!cur) return home(); const p = past.pop(); open(p); }), h("span", { class: "grow" }, addr), tool("open", tr("用瀏覽器開啟"), () => { if (cur) window.open(cur.src, "_blank", "noopener"); }));
  fill(el, form, body);

  function go(v) {
    if (!isAddress(v)) { window.open("https://www.google.com/search?q=" + encodeURIComponent(v), "_blank", "noopener"); return toast(tr("已在瀏覽器搜尋「{0}」", v)); }
    if (!/^https?:\/\//i.test(v)) v = (/^(localhost|127\.|\[::1\]|\d+\.\d+\.\d+\.\d+)/i.test(v) ? "http://" : /^\d{2,5}$/.test(v) ? "http://localhost:" : "https://") + v;
    let u; try { u = new URL(v); } catch { return toast(tr("這不像網址"), "bad"); }
    if (u.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) { window.open(u.href, "_blank", "noopener"); return toast(tr("這個網站沒有加密，已改用瀏覽器開啟")); }
    if (u.host === location.host) return toast(tr("這是 AgentHub 自己的網址"), "bad");
    open({ src: u.href, name: u.href, out: true });
  }
  /** 不能顯示時直接說原因，不要留下瀏覽器灰色的錯誤畫面。 */
  const sorry = (p, title, text, again) => fill(body, empty(title, text, h("div", { class: "row" }, h("a", { class: "btn primary", href: p.src, target: "_blank", rel: "noopener noreferrer" }, icon("open"), tr("用瀏覽器開啟")), again && button(tr("再試一次"), () => { past.pop(); open(p); }, { icon: "refresh" }))));
  async function open(p) {
    const me = ++turn;
    cur = p; past.push(p); addr.value = p.name; backBtn.disabled = false;
    if (p.out) {
      fill(body, h("p", { class: "stack muted" }, tr("載入中…")));
      const r = await api("GET", "embed?url=" + encodeURIComponent(p.src)).catch(() => ({ ok: true })), host = new URL(p.src).host;
      if (me !== turn) return;
      if (r.why) return sorry(p, tr("連不上 {0}", host), /^(localhost|127\.|\[::1\])/.test(host) ? tr("這個網站可能還沒啟動，或已經停了。") : r.why, true);
      if (!r.ok) return sorry(p, tr("這個網站不能在這裡顯示"), tr("{0} 不允許放進別的畫面裡。", host));
    }
    // 沒有 allow-top-navigation：裡面的網頁不能把整個 AgentHub 換掉。agent 做的網頁再少給 allow-same-origin，碰不到登入。
    const f = h("iframe", { title: p.name, src: p.src, sandbox: "allow-scripts allow-forms allow-popups allow-modals allow-downloads" + (p.out ? " allow-same-origin" : ""), referrerpolicy: "no-referrer" });
    fill(body, f);
  }
  async function file(web) {
    const r = await act(null, () => api("POST", "missions/" + ctx.id + "/preview", { who: web.who }));
    if (r) open({ src: r.url + web.path.split(/[\\/]/).map(encodeURIComponent).join("/"), name: web.path });
  }
  function home() {
    turn++; cur = null; past = []; addr.value = ""; backBtn.disabled = true;
    const d = ctx.data(), seen = new Set(), pages = [];
    for (const t of Object.values(d.turns).sort((a, b) => b.id - a.id)) for (const p of JSON.parse(t.changed || "[]")) {
      const x = d.members.find((y) => y.agent_id === t.agent_id);
      if (/\.html?$/i.test(p) && x && !x.owner && !seen.has(t.agent_id + p)) { seen.add(t.agent_id + p); pages.push({ who: t.agent_id, path: p, name: x.name }); }
    }
    const ports = h("div", { class: "starts" }, h("small", {}, tr("正在找…"))), here = h("div", { class: "stack" },
      pages.length ? h("div", { class: "starts" }, h("h3", {}, tr("agent 做的網頁")), pages.slice(0, 12).map((p) => h("button", { type: "button", onclick: () => file(p) }, icon("file"), h("span", { class: "grow clip", title: p.path }, p.path), h("small", {}, p.name)))) : null,
      h("div", { class: "starts" }, h("h3", {}, tr("這台電腦上正在執行的網站")), ports),
      h("small", {}, tr("也可以在上面輸入其他網址。")));
    fill(body, here);
    api("GET", "ports").then((ps) => fill(ports, ps.length ? ps.map((p) => h("button", { type: "button", onclick: () => go("http://localhost:" + p) }, icon("globe"), h("span", { class: "grow" }, "localhost:" + p))) : h("small", {}, tr("目前沒有。agent 啟動網站之後，按重新載入就會列出來。")))).catch(() => fill(ports));
  }
  return { el, draw: () => { if (!body.firstChild) home(); }, file, refresh: () => { if (!cur && !body.contains(document.activeElement)) home(); }, close: () => {} };
}

/** 終端機分頁：開在 agent 或專案的資料夾。離開畫面後仍會繼續執行，回來會接上。 */
export function termPane(ctx) {
  const el = h("div", { class: "p-body fill" }), tabs = h("div", { class: "t-tabs", role: "tablist", "aria-label": tr("終端機") }), stage = h("div", { style: { flex: 1, "min-height": 0, display: "flex", "flex-direction": "column" } });
  const all = [];
  let cur = null, started = false;
  fill(el, tabs, stage);
  const add = (info) => { const t = { info, term: null, dead: false }; all.push(t); return t; };
  let ready = null;
  async function start() {
    started = true;
    const list = await api("GET", "terminals").catch(() => []);
    for (const i of list.filter((x) => x.mission === ctx.id && x.alive)) add(i);
    if (all.length) pick(all.at(-1)); else draw();
  }
  async function make(who, talk) {
    const info = await act(null, () => api("POST", "terminals", { mission: ctx.id, who, talk, ...termSize(stage) }));
    if (info) { pick(add(info)); }
  }
  /** 打開某個 agent 的對話（副本）。 */
  async function talk(who) { if (!started) ready = start(); await ready; await make(who, true); }
  /** 可以開在哪些資料夾。 */
  function spots() {
    const { mission: m, members } = ctx.data(), own = members.filter((x) => !x.owner);
    return [m.project_dir && { at: "project", icon: "folder", label: tr("專案資料夾"), dir: m.project_dir },
      ...(m.project_dir && !m.split ? [] : own.map((x) => ({ at: x.agent_id, avatar: x, label: tr("{0} 的資料夾", x.name), dir: m.split ? tr("專案的副本，在他自己的分支上") : x.dir }))),
      { at: "task", icon: "box", label: tr("任務資料夾"), dir: m.dir }].filter(Boolean);
  }
  const plus = (e) => menu(e.currentTarget, spots().map((s) => ({ label: s.label, note: s.dir, avatar: s.avatar, icon: s.icon, onclick: () => make(s.at) })));
  function pick(t) {
    cur = t;
    t.term ||= terminal(t.info, { end: () => { t.dead = true; draw(); } });
    fill(stage, t.term.el);
    draw(); setTimeout(() => t.term?.focus());
  }
  async function shut(t) {
    if (!t.dead) await api("DELETE", "terminals/" + t.info.id).catch(() => {});
    t.term?.close(); all.splice(all.indexOf(t), 1);
    if (cur === t) { cur = null; if (all.length) return pick(all.at(-1)); fill(stage); }
    draw();
  }
  function draw() {
    if (!started) { ready = start(); return; }
    // 分頁用資料夾的名字；同一個資料夾開好幾個時加上編號
    const title = (t) => t.info.title || t.info.shell, name = (t) => { const n = all.filter((x) => title(x) === title(t)).indexOf(t); return title(t) + (n ? " " + (n + 1) : ""); };
    fill(tabs, all.map((t) => h("span", { class: "t-tab" + (t === cur ? " on" : "") }, h("button", { type: "button", role: "tab", "aria-selected": String(t === cur), title: t.info.shell + "\n" + t.info.cwd, onclick: () => pick(t) }, icon("term", 15), name(t) + (t.dead ? tr("（已結束）") : "")),
      h("button", { type: "button", class: "bare", "aria-label": tr("關閉這個終端機"), title: tr("關閉"), onclick: () => shut(t) }, icon("x", 13)))),
    all.length ? h("button", { type: "button", class: "bare", "aria-label": tr("開新的終端機"), title: tr("開新的終端機"), "aria-haspopup": "menu", onclick: plus }, icon("plus", 16)) : null);
    tabs.hidden = !all.length;
    if (!all.length) fill(stage, h("div", { class: "v-body" }, h("div", { class: "stack" }, h("div", { class: "starts" }, h("h3", {}, tr("要在哪個資料夾開終端機？")), spots().map((s) => h("button", { type: "button", onclick: () => make(s.at) }, s.avatar ? avatar(s.avatar, "s") : icon(s.icon), h("span", { class: "grow", style: { "min-width": 0 } }, h("span", { class: "clip", style: { display: "block" } }, s.label), h("small", { class: "clip", style: { display: "block" }, title: s.dir }, s.dir))))))));
  }
  return { el, draw, talk, focus: () => cur?.term?.focus(), openFirst: () => ready?.then(() => { if (!all.length) stage.querySelector("button")?.click(); }), refresh: () => {}, close: () => { for (const t of all) t.term?.close(); } };
}
