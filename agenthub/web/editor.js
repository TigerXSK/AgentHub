// 檔案編輯器：好幾個人（和 agent）可以同時改同一個檔案，看得到彼此的游標。
import { h, fill, api, highlight, color, toast } from "./ui.js";
import { S } from "./app.js";
import { apply, compose, diff, idle, invert, move, tidy, transform } from "./merge.js";
import { tr } from "./words.js";

const ME = Math.random().toString(36).slice(2, 10), PLAIN = 40000;      // 太長的檔案不上色，打字才跟得上
const hue = (c) => color([...c].reduce((n, x) => (n * 31 + x.charCodeAt(0)) % 997, 7));

/** 打開 where = {who, path}。連上了才回傳 {el, state, text, on, close, focus}。 */
export async function editor(mission, where, kind) {
  const first = await api("POST", "missions/" + mission + "/doc", { ...where, c: ME });
  let id = first.doc, text = first.text, known = text, rev = first.rev, seq = 0, sending = null, waiting = null, busy = false, want = false, open = true, typing = false, people = first.people, saved = first.saved, wrong = first.error || "", off = false, moved = false, held = [];
  let undo = [], redo = [], last = 0;
  const tags = new Map();                             // 名牌只在游標移動時出現，不一直蓋住上面那行字
  const back = h("pre", { "aria-hidden": "true" }), marks = h("div", { class: "ed-marks", "aria-hidden": "true" });
  const box = h("textarea", { spellcheck: "false", autocomplete: "off", autocapitalize: "off", "aria-label": tr("編輯 {0}", where.path) });
  const el = h("div", { class: "ed" }, back, marks, box), state = h("span", { class: "ed-state", role: "status" });
  box.value = text;

  // ---- 畫面 ----
  let shown = "", paint = 0, frame = 0;
  const soon = () => { frame ||= requestAnimationFrame(() => { frame = 0; place(); }); };      // 一個畫面最多算一次位置
  function draw() {
    const v = box.value;
    if (v === shown) return soon();
    clearTimeout(paint);
    if (v.length > 4000 && patch(v)) paint = setTimeout(full, 400); else full();
    soon();
  }
  function full() { shown = box.value; fill(back, blocks([shown.length < PLAIN ? highlight(shown, kind) : shown, "\n\u200b"].flat())); soon(); }
  /** 每幾十行一塊，打字時瀏覽器只需要重排那一塊。 */
  function blocks(list) {
    const out = [], cur = () => out.at(-1);
    let lines = 1e9;
    for (const x of list) for (const part of typeof x === "string" ? x.match(/(?:[^\n]*\n){1,40}|[^\n]+$/g) || [] : [x]) {
      if (lines >= 40) { out.push(h("div")); lines = 0; }
      cur().append(part);
      if (typeof part === "string" && part.endsWith("\n")) lines += part.split("\n").length - 1;
    }
    return out;
  }
  /** 長檔案打字時只改那幾個字，停手再重新上色。改到的地方跨過不同顏色就不行。 */
  function patch(v) {
    const op = diff(shown, v), at = typeof op[0] === "number" && op[0] > 0 ? op[0] : 0, put = op.find((x) => typeof x === "string") || "", cut = -(op.find((x) => x < 0) || 0);
    const walk = document.createTreeWalker(back, NodeFilter.SHOW_TEXT);
    for (let n, left = at; (n = walk.nextNode()); left -= n.length) if (left < n.length || !cut && left === n.length && !n.data.endsWith("\n")) {
      if (left + cut > n.length) return false;
      n.replaceData(left, cut, put); shown = v;
      return true;
    }
    return false;
  }
  function spot(at) {
    const walk = document.createTreeWalker(back, NodeFilter.SHOW_TEXT);
    for (let n, left = at; (n = walk.nextNode()); left -= n.length) if (left < n.length) {
      const r = document.createRange(); r.setStart(n, left); r.setEnd(n, Math.min(n.length, left + 1));
      return [...r.getClientRects()].at(left < n.length && n.data[left] !== "\n" ? 0 : -1);
    }
  }
  function place() {
    const o = el.getBoundingClientRect(), now = Date.now(), local = (v) => { for (const op of [sending?.op, waiting]) if (op) v = move(v, op); return v; };
    fill(marks, people.map((p) => {
      const r = spot(Math.min(local(p.at[1]), text.length)), tag = tags.get(p.c);
      if (tag?.n !== p.n) { tags.set(p.c, { n: p.n, until: now + 2500 }); clearTimeout(place.t); place.t = setTimeout(soon, 2600); }
      return r && h("span", { class: tags.get(p.c).until > now ? "ed-mark" : "ed-mark still", style: { "--c": hue(p.c), left: r.left - o.left + "px", top: r.top - o.top + "px", height: r.height + "px" } }, h("i", {}, p.name));
    }));
    fill(state, people.length > 0 && h("span", { class: "ed-who", title: tr("也在編輯") }, people.map((p) => h("span", { style: { "--c": hue(p.c) } }, p.name))),
      h("small", { class: wrong || off ? "bad" : "" }, wrong || (off ? tr("離線，連上後會接著存") : sending || waiting || !saved ? tr("儲存中…") : tr("已儲存"))));
  }

  // ---- 自己的修改 ----
  function mine(op, note) {
    if (idle(op)) return;
    const inv = invert(op, text), now = Date.now();
    text = apply(text, op);
    if (note === "undo") redo.push(inv); else if (note === "redo") undo.push(inv);
    else { if (now - last < 900 && undo.length) undo.push(compose(inv, undo.pop())); else undo.push(inv); redo = []; last = now; if (undo.length > 300) undo.shift(); }
    waiting = waiting ? compose(waiting, op) : op;
    sync();
  }
  function took() {
    if (typing) return draw();
    mine(diff(text, box.value, box.selectionEnd));
    draw();
  }
  function again(from, note) {
    const op = from.pop();
    if (!op) return;
    mine(op, note); last = 0;
    let at = 0, end = 0;
    for (const x of op) { if (typeof x === "string") { at += x.length; end = at; } else if (x > 0) at += x; else end = at; }
    put(end, end);
  }
  function put(a, b) { box.value = text; box.setSelectionRange(a, b); draw(); }

  // ---- 別人的修改 ----
  function theirs(op) {
    known = apply(known, op);                          // known：伺服器上第 rev 版的內容
    if (sending) [sending.op, op] = transform(sending.op, op);
    if (waiting) [waiting, op] = transform(waiting, op);
    if (idle(op)) return;
    for (const list of [undo, redo]) { let o = op; for (let i = list.length - 1; i >= 0; i--) [list[i], o] = transform(list[i], o); }
    undo = undo.filter((x) => !idle(x)); redo = redo.filter((x) => !idle(x));
    const a = move(box.selectionStart, op), b = move(box.selectionEnd, op);
    text = apply(text, op);
    if (box.value !== text) put(a, b);
  }
  function got(r) {
    if (r.text !== undefined) rebase(r.text);
    for (const op of r.ops || []) theirs(op);
    rev = r.rev;
    if (r.people) { people = r.people; saved = r.saved; wrong = r.error || ""; }
  }

  /** 落後太多，或 AgentHub 重新啟動過：從現在的全文接著改，自己還沒送出的修改合進去。 */
  function rebase(now) {
    waiting = sending ? waiting ? compose(sending.op, waiting) : sending.op : waiting; sending = null;
    if (now === text) { known = now; waiting = null; } else theirs(diff(known, now));
  }

  /** 一次只送一件事：有自己的修改就送出，沒有就拿別人的。 */
  async function sync() {
    if (busy || !open || typing) { want = true; return; }
    busy = true; want = false;
    try {
      if (!sending && waiting) { sending = { op: waiting, seq: ++seq }; waiting = null; }
      if (sending) {
        const at = [box.selectionStart, box.selectionEnd], r = await api("POST", "docs/" + id, { c: ME, rev, seq: sending.seq, op: sending.op, at: waiting ? undefined : at });
        for (const op of r.ops) theirs(op);
        known = apply(known, sending.op); rev = r.rev; sending = null; saved = false; want = true; moved = false;
      } else {
        if (moved) { moved = false; const r = { c: ME, rev, at: [box.selectionStart, box.selectionEnd] }; await api("POST", "docs/" + id, r); }
        got(await api("GET", "docs/" + id + "?c=" + ME + "&rev=" + rev));
      }
      off = false;
    } catch (e) {
      if (e.status === 404) { try { const r = await api("POST", "missions/" + mission + "/doc", { ...where, c: ME }); id = r.doc; got(r); } catch (x) { if (x.status) wrong = x.message; else off = true; } } else if (e.status) { wrong = e.message; } else off = true;
      setTimeout(() => sync(), 2000);
    }
    busy = false;
    if (open && !typing) { soon(); if (want || waiting) setTimeout(sync, 30); }
  }
  // ---- 鍵盤 ----
  box.addEventListener("compositionstart", () => { typing = true; el.classList.add("typing"); });
  box.addEventListener("compositionend", () => { typing = false; el.classList.remove("typing"); took(); if (want) sync(); });
  box.addEventListener("input", took);
  box.addEventListener("beforeinput", (e) => { if (e.inputType === "historyUndo") { e.preventDefault(); again(undo, "undo"); } if (e.inputType === "historyRedo") { e.preventDefault(); again(redo, "redo"); } });
  box.addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase(), cmd = (e.ctrlKey || e.metaKey) && !e.altKey;
    if (typing) return;
    if (cmd && k === "z") { e.preventDefault(); e.shiftKey ? again(redo, "redo") : again(undo, "undo"); }
    else if (cmd && k === "y") { e.preventDefault(); again(redo, "redo"); }
    else if (cmd && k === "s") { e.preventDefault(); toast(tr("會自動儲存")); }
    else if (e.key === "Tab" && !cmd && !e.shiftKey) {                    // 縮排；要用鍵盤離開輸入框，先按 Esc
      if (el.dataset.esc) return;
      e.preventDefault();
      const a = box.selectionStart, b = box.selectionEnd, tab = /^\t/m.test(text) ? "\t" : "  ";
      mine(tidy([a, tab, a - b, text.length - b])); put(a + tab.length, a + tab.length);
    }
    if (e.key === "Escape") el.dataset.esc = "1"; else if (e.key !== "Tab" && e.key !== "Shift") delete el.dataset.esc;
  });
  const look = () => { if (document.activeElement === box) { moved = true; clearTimeout(look.t); look.t = setTimeout(sync, 250); } };
  document.addEventListener("selectionchange", look);
  const size = new ResizeObserver(soon); size.observe(el);
  const beat = setInterval(() => sync(), 12000);
  draw();
  return {
    el, state, text: () => text, focus: () => { box.focus({ preventScroll: true }); box.setSelectionRange(0, 0); },
    on: (e) => { if (e.t === "reconnect" || e.agent === id) sync(); },
    async close() {
      clearInterval(beat); clearTimeout(look.t); clearTimeout(paint); clearTimeout(place.t); size.disconnect(); document.removeEventListener("selectionchange", look);
      for (let i = 0; i < 40 && open && (busy || sending || waiting); i++) { if (!busy) sync(); await new Promise((r) => setTimeout(r, 50)); }
      open = false;
      api("POST", "docs/" + id, { c: ME, rev, leave: true }).catch(() => {});
    },
  };
}
