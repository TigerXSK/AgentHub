// 終端機畫面：解讀 VT/xterm 控制碼，把字畫成一列一列的元素。不用第三方套件。
import { h, api, toast, copyText } from "./ui.js";
import { tr } from "./words.js";

const KEEP = 3000;             // 往上捲可以看到的行數
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\u{1f300}-\u{1f64f}\u{1f680}-\u{1f6ff}\u{1f900}-\u{1f9ff}\u{20000}-\u{3fffd}]/u;
const ZERO = /[\u0300-\u036f\u200b-\u200f\u20d0-\u20ff\ufe00-\ufe0f]/;
const LINES = { j: "┘", k: "┐", l: "┌", m: "└", n: "┼", q: "─", t: "├", u: "┤", v: "┴", w: "┬", x: "│", a: "▒", "`": "◆", "~": "·" };
const PLAIN = { fg: "", bg: "", b: 0, d: 0, i: 0, u: 0, r: 0, s: 0 };

/** 控制碼解讀器。只管內容，不碰畫面，方便單獨測試。 */
export class Screen {
  constructor(cols, rows, reply = () => {}) {
    Object.assign(this, { cols, rows, reply, title: "", state: 0, buf: "", x: 0, y: 0, pen: PLAIN, saved: null, top: 0, bottom: rows - 1, wrap: false, autowrap: true, cursor: true, appKeys: false, paste: false, alt: null, set: 0, lines: [], dropped: 0, insert: false });
    this.lines = Array.from({ length: rows }, () => this.blank());
  }
  blank() { return { cells: [], dirty: true }; }
  row(y) { return this.lines[this.lines.length - this.rows + y]; }

  write(text) {
    for (const ch of text) this.put(ch);
  }
  put(ch) {
    const c = ch.codePointAt(0);
    if (this.state === 0) {
      if (c >= 32 && c !== 127) return this.print(ch);
      if (c === 27) { this.state = 1; return; }
      return this.control(c);
    }
    if (this.state === 1) {                                   // ESC 之後
      this.state = 0;
      if (ch === "[") { this.state = 2; this.buf = ""; } else if (ch === "]" || ch === "P" || ch === "_" || ch === "^") { this.state = 3; this.buf = ""; this.osc = ch === "]"; }
      else if (ch === "(" || ch === ")" || ch === "*" || ch === "+" || ch === "#" || ch === " ") { this.state = 5; this.buf = ch; }
      else if (ch === "7") this.save(); else if (ch === "8") this.restore();
      else if (ch === "D") this.down(); else if (ch === "E") { this.x = 0; this.down(); } else if (ch === "M") this.up();
      else if (ch === "c") this.reset();
      return;
    }
    if (this.state === 2) {                                   // CSI
      if (c === 27) { this.state = 1; return; }
      if (c < 32) return this.control(c);
      if (c >= 0x40 && c <= 0x7e) { this.state = 0; this.csi(ch, this.buf); } else if (this.buf.length < 200) this.buf += ch;
      return;
    }
    if (this.state === 3) {                                   // OSC 等字串，到 BEL 或 ESC \ 為止
      if (c === 7) { this.state = 0; this.string(); } else if (c === 27) this.state = 4; else if (this.buf.length < 4000) this.buf += ch;
      return;
    }
    if (this.state === 4) { this.state = 0; this.string(); if (ch !== "\\") { this.state = 1; this.put(ch); } return; }
    if (this.state === 5) { this.state = 0; if (this.buf === "(") this.set = ch === "0" ? 1 : 0; }
  }
  string() { const m = this.osc && this.buf.match(/^[02];(.*)$/s); if (m) this.title = m[1].slice(0, 120); }
  control(c) {
    if (c === 13) { this.x = 0; this.wrap = false; } else if (c === 10 || c === 11 || c === 12) this.down();
    else if (c === 8) { if (this.x) this.x--; this.wrap = false; } else if (c === 9) this.x = Math.min(this.cols - 1, (this.x >> 3) + 1 << 3);
    else if (c === 14) this.set = 1; else if (c === 15) this.set = 0;
  }
  print(ch) {
    if (ZERO.test(ch)) { const r = this.row(this.y).cells, k = r[this.x - 1] ? this.x - 1 : -1; if (k >= 0 && r[k].c) r[k] = { ...r[k], c: r[k].c + ch }; return; }
    if (this.set && LINES[ch]) ch = LINES[ch];
    const w = WIDE.test(ch) ? 2 : 1;
    if (this.wrap || w === 2 && this.x === this.cols - 1 && this.autowrap) { this.x = 0; this.down(); this.wrap = false; }
    const r = this.row(this.y), cells = r.cells;
    while (cells.length < this.x) cells.push({ c: " ", p: PLAIN });
    if (this.insert) { cells.splice(this.x, 0, ...Array.from({ length: w }, () => ({ c: " ", p: this.pen }))); cells.length = Math.min(cells.length, this.cols); }
    if (cells[this.x]?.c === "" && this.x) cells[this.x - 1] = { c: " ", p: cells[this.x - 1].p };      // 蓋掉寬字的一半時，另一半也要清掉
    if (w === 1 && cells[this.x]?.w && cells[this.x + 1]) cells[this.x + 1] = { c: " ", p: this.pen };
    if (w === 2 && cells[this.x + 1]?.w && cells[this.x + 2]) cells[this.x + 2] = { c: " ", p: this.pen };
    cells[this.x] = { c: ch, p: this.pen, w: w === 2 };
    if (w === 2) cells[this.x + 1] = { c: "", p: this.pen };
    r.dirty = true;
    this.x += w;
    if (this.x >= this.cols) { this.x = this.cols - 1; this.wrap = this.autowrap; }
  }
  down() {
    if (this.y === this.bottom) this.scroll(1); else if (this.y < this.rows - 1) this.y++;
    this.wrap = false;
  }
  up() { if (this.y === this.top) this.scroll(-1); else if (this.y) this.y--; this.wrap = false; }
  /** 捲動區往上（n>0）或往下。整個畫面往上捲時，捲出去的那行留在歷史裡。 */
  scroll(n) {
    const base = this.lines.length - this.rows;
    for (let i = Math.min(Math.abs(n), this.rows); i > 0; i--) {
      if (n > 0 && !this.top && !this.alt) { this.lines.splice(this.lines.length - this.rows + this.bottom + 1, 0, this.blank()); continue; }
      if (n > 0) { this.lines.splice(base + this.top, 1); this.lines.splice(base + this.bottom, 0, this.blank()); }
      else { this.lines.splice(base + this.bottom, 1); this.lines.splice(base + this.top, 0, this.blank()); }
    }
    const over = this.lines.length - this.rows - KEEP;
    if (over > 0) { this.lines.splice(0, over); this.dropped += over; }
  }
  save() { this.saved = { x: this.x, y: this.y, pen: this.pen, set: this.set }; }
  restore() { Object.assign(this, this.saved || { x: 0, y: 0, pen: PLAIN, set: 0 }); this.y = Math.min(this.y, this.rows - 1); this.x = Math.min(this.x, this.cols - 1); this.wrap = false; }
  reset() { const { cols, rows, reply } = this; Object.assign(this, new Screen(cols, rows, reply)); }
  clear(r, a, b) {
    const row = this.row(r);
    if (a === 0 && b >= this.cols && !this.pen.bg) row.cells = [];
    else if (b >= this.cols && !this.pen.bg) { row.cells.length = Math.min(row.cells.length, a); }
    else for (let i = 0; i < Math.min(b, this.cols); i++) { if (i >= a) row.cells[i] = { c: " ", p: this.pen.bg ? { ...PLAIN, bg: this.pen.bg } : PLAIN }; else row.cells[i] ||= { c: " ", p: PLAIN }; }
    row.dirty = true;
  }
  alternate(on) {
    if (on === !!this.alt) return;
    if (on) { this.alt = { lines: this.lines, x: this.x, y: this.y }; this.lines = Array.from({ length: this.rows }, () => this.blank()); }
    else { const a = this.alt; this.alt = null; this.lines = a.lines; while (this.lines.length < this.rows) this.lines.push(this.blank()); this.x = Math.min(a.x, this.cols - 1); this.y = Math.min(a.y, this.rows - 1); }
    this.top = 0; this.bottom = this.rows - 1; this.swapped = true;
  }
  mode(v, on) {
    if (v === "?1") this.appKeys = on; else if (v === "?7") this.autowrap = on; else if (v === "?25") this.cursor = on; else if (v === "?2004") this.paste = on; else if (v === "4") this.insert = on;
    else if (v === "?1049" || v === "?47" || v === "?1047") this.alternate(on); else if (v === "?1048") { if (on) this.save(); else this.restore(); }
  }
  csi(f, raw) {
    const mark = /^[?>=!]/.test(raw) ? raw[0] : "", inter = raw.match(/[ -/]+$/)?.[0] || "", p = raw.slice(mark.length, raw.length - inter.length).split(";").map((v) => (v === "" ? NaN : parseInt(v, 10)));
    const n = (i, d = 1) => (Number.isNaN(p[i] ?? NaN) ? d : p[i]), at = Math.max(1, Math.min(n(0) || 1, 5000)), base = this.lines.length - this.rows;
    if (inter) { if (inter === "!" && f === "p") { this.pen = PLAIN; this.top = 0; this.bottom = this.rows - 1; } return; }
    if (mark && !["h", "l", "J", "K", "n"].includes(f)) return;
    if (f !== "m") this.wrap = false;
    const X = (v) => { this.x = Math.max(0, Math.min(this.cols - 1, v)); }, Y = (v) => { this.y = Math.max(0, Math.min(this.rows - 1, v)); };
    switch (f) {
      case "A": Y(Math.max(this.y >= this.top ? this.top : 0, this.y - at)); break;
      case "B": case "e": Y(Math.min(this.y <= this.bottom ? this.bottom : this.rows - 1, this.y + at)); break;
      case "C": case "a": X(this.x + at); break;
      case "D": X(this.x - at); break;
      case "E": X(0); Y(this.y + at); break;
      case "F": X(0); Y(this.y - at); break;
      case "G": case "`": X(at - 1); break;
      case "d": Y(at - 1); break;
      case "H": case "f": Y(at - 1); X((n(1) || 1) - 1); break;
      case "J": {
        const k = n(0, 0);
        if (k === 3) { if (!this.alt) { this.dropped += base; this.lines.splice(0, base); } break; }
        for (let r = 0; r < this.rows; r++) if (k === 2 || (k === 0 ? r > this.y : r < this.y)) this.clear(r, 0, this.cols);
        if (k === 0) this.clear(this.y, this.x, this.cols); if (k === 1) this.clear(this.y, 0, this.x + 1);
        break;
      }
      case "K": { const k = n(0, 0); this.clear(this.y, k === 0 ? this.x : 0, k === 1 ? this.x + 1 : this.cols); break; }
      case "L": case "M": if (this.y >= this.top && this.y <= this.bottom) for (let i = Math.min(at, this.rows); i > 0; i--) {
        this.lines.splice(base + (f === "L" ? this.bottom : this.y), 1); this.lines.splice(base + (f === "L" ? this.y : this.bottom), 0, this.blank());
      } this.x = 0; break;
      case "P": { const r = this.row(this.y); r.cells.splice(this.x, at); r.dirty = true; break; }
      case "@": { const r = this.row(this.y); while (r.cells.length < this.x) r.cells.push({ c: " ", p: PLAIN }); r.cells.splice(this.x, 0, ...Array.from({ length: Math.min(at, this.cols) }, () => ({ c: " ", p: PLAIN }))); r.cells.length = Math.min(r.cells.length, this.cols); r.dirty = true; break; }
      case "X": this.clear(this.y, this.x, Math.min(this.cols - 1, this.x + at) === this.cols - 1 && this.x + at >= this.cols ? this.cols : this.x + at); break;
      case "S": this.scroll(at); break;
      case "T": this.scroll(-at); break;
      case "r": this.top = Math.max(0, Math.min(this.rows - 1, at - 1)); this.bottom = Math.max(this.top, Math.min(this.rows, n(1, this.rows) || this.rows) - 1); this.x = 0; this.y = 0; break;
      case "s": this.save(); break;
      case "u": this.restore(); break;
      case "h": case "l": for (const v of p) this.mode(mark + v, f === "h"); break;
      case "n": if (mark) break; if (n(0, 0) === 6) this.reply("\x1b[" + (this.y + 1) + ";" + (this.x + 1) + "R"); else if (n(0, 0) === 5) this.reply("\x1b[0n"); break;
      case "c": if (!n(0, 0)) this.reply("\x1b[?1;2c"); break;
      case "b": { const c = this.row(this.y).cells[this.x - 1]?.c; if (c) for (let i = 0; i < Math.min(at, this.cols); i++) this.print(c); break; }
      case "m": this.sgr(raw); break;
      default:
    }
  }
  sgr(raw) {
    const p = raw.replace(/:/g, ";").split(";").map((v) => parseInt(v, 10) || 0), pen = { ...this.pen };
    const pick = (i) => (p[i + 1] === 5 ? [i + 2, p[i + 2] < 16 ? "var(--t" + p[i + 2] + ")" : cube(p[i + 2])] : p[i + 1] === 2 ? [i + 4, "rgb(" + [p[i + 2], p[i + 3], p[i + 4]].map((v) => Math.min(255, v || 0)).join(" ") + ")"] : [i + 1, ""]);
    for (let i = 0; i < p.length; i++) {
      const v = p[i];
      if (!v) Object.assign(pen, PLAIN); else if (v === 1) pen.b = 1; else if (v === 2) pen.d = 1; else if (v === 3) pen.i = 1; else if (v === 4) pen.u = 1; else if (v === 7) pen.r = 1; else if (v === 9) pen.s = 1;
      else if (v === 22) pen.b = pen.d = 0; else if (v === 23) pen.i = 0; else if (v === 24) pen.u = 0; else if (v === 27) pen.r = 0; else if (v === 29) pen.s = 0;
      else if (v >= 30 && v <= 37) pen.fg = "var(--t" + (v - 30) + ")"; else if (v >= 90 && v <= 97) pen.fg = "var(--t" + (v - 82) + ")"; else if (v === 39) pen.fg = "";
      else if (v >= 40 && v <= 47) pen.bg = "var(--t" + (v - 40) + ")"; else if (v >= 100 && v <= 107) pen.bg = "var(--t" + (v - 92) + ")"; else if (v === 49) pen.bg = "";
      else if (v === 38) [i, pen.fg] = pick(i); else if (v === 48) [i, pen.bg] = pick(i);
    }
    this.pen = pen;
  }
  /** 改大小：不重新折行。變高時在下面補空行，變矮時把上面的行推進歷史。 */
  resize(cols, rows) {
    if (cols === this.cols && rows === this.rows) return;
    const fit = (lines, y) => {
      const had = this.rows;
      for (let i = had; i < rows; i++) lines.push(this.blank());
      for (let i = had; i > rows; i--) { if (y < i - 1 && !lines.at(-1).cells.some((c) => c.c.trim())) lines.pop(); else { if (this.alt && lines === this.lines) lines.shift(); y--; } }
      while (lines.length < rows) lines.unshift(this.blank());
      return Math.max(0, Math.min(y, rows - 1));
    };
    if (this.alt) this.alt.y = fit(this.alt.lines, this.alt.y);
    this.y = fit(this.lines, this.y);
    this.cols = cols; this.rows = rows; this.x = Math.min(this.x, cols - 1); this.top = 0; this.bottom = rows - 1; this.wrap = false;
    for (const l of this.lines) l.dirty = true;
  }
  text() { return this.lines.map((l) => l.cells.map((c) => c.c).join("").trimEnd()).join("\n"); }
}
function cube(n) {
  if (n > 231) { const g = 8 + (n - 232) * 10; return "rgb(" + g + " " + g + " " + g + ")"; }
  const v = (x) => (x ? 55 + x * 40 : 0); n -= 16;
  return "rgb(" + v(Math.floor(n / 36)) + " " + v(Math.floor(n / 6) % 6) + " " + v(n % 6) + ")";
}

function draw(line, el, cur, bar) {
  const out = [], cells = line.cells, n = Math.max(cells.length, cur === null ? 0 : cur + 1);
  let run = "", pen = null;
  const flush = () => { if (run) out.push(pen === PLAIN || !style(pen) ? run : h("span", { style: style(pen) }, run)); run = ""; };
  for (let i = 0; i < n; i++) {
    const c = cells[i] || { c: " ", p: PLAIN };
    if (c.c === "" && i !== cur) continue;
    if (i === cur || c.w) {
      flush(); pen = null;
      out.push(h("span", { class: (c.w ? "w" : "") + (i === cur ? " cur" + (bar ? " bar" : "") : ""), style: style(c.p) }, c.c || " "));
      continue;
    }
    if (c.p !== pen) { flush(); pen = c.p; }
    run += c.c;
  }
  flush();
  el.replaceChildren(...out);
}
const lum = (c) => c.reduce((s, v, i) => s + [0.2126, 0.7152, 0.0722][i] * Math.pow(v / 255, 2.2), 0);
const fitted = new Map();
/** 程式自訂的文字顏色：在淺色底太淡就加深，在深色底太暗就調亮，兩種模式都讀得到。 */
function fit(color) {
  if (!color?.startsWith("rgb")) return color;
  if (!fitted.has(color)) {
    const c = color.match(/\d+/g).map(Number), L = lum(c), rgb = (x) => "rgb(" + x.map(Math.round).join(" ") + ")";
    const deep = L > 0.22 ? c.map((v) => v * Math.pow(0.22 / L, 1 / 2.2)) : c;
    let light = c;
    for (let k = 0.1; lum(light) < 0.18 && k <= 1; k += 0.1) light = c.map((v) => v + (255 - v) * k);
    fitted.set(color, "light-dark(" + rgb(deep) + ", " + rgb(light) + ")");
  }
  return fitted.get(color);
}
/** 底色是不是深的；決定上面的字要用深色版還是淺色版的配色。 */
const deepBg = (bg) => (bg.startsWith("rgb") ? lum(bg.match(/\d+/g).map(Number)) < 0.25 : ![3, 7, 9, 10, 11, 12, 13, 14, 15].includes(Number(bg.match(/\d+/)[0])));
function style(p) {
  if (!p) return null;
  let { fg, bg } = p;
  if (p.r) [fg, bg] = bg ? [bg, fg || "var(--ink)"] : ["var(--term-bg)", fit(fg) || "var(--ink)"];
  const s = {};
  if (bg && !p.r) { s["color-scheme"] = deepBg(bg) ? "dark" : "light"; fg ||= "var(--ink)"; bg = bg.replace("--t", "--b"); } else if (!p.r) fg = fit(fg);
  if (fg) s.color = fg; if (bg) s.background = bg; if (p.b) s["font-weight"] = "700"; if (p.d) s.opacity = ".7"; if (p.i) s["font-style"] = "italic";
  if (p.u || p.s) s["text-decoration"] = [p.u && "underline", p.s && "line-through"].filter(Boolean).join(" ");
  return Object.keys(s).length ? s : null;
}

const KEYS = { ArrowUp: "A", ArrowDown: "B", ArrowRight: "C", ArrowLeft: "D", Home: "H", End: "F" };
const TILDE = { Insert: 2, Delete: 3, PageUp: 5, PageDown: 6, F5: 15, F6: 17, F7: 18, F8: 19, F9: 20, F10: 21, F11: 23, F12: 24 };
const FN = { F1: "P", F2: "Q", F3: "R", F4: "S" };

const LH = 18;
function cellWidth(box) {
  const probe = h("span", { style: { position: "absolute", visibility: "hidden" } }, "0".repeat(50));
  box.append(probe);
  const w = probe.getBoundingClientRect().width / 50;
  probe.remove();
  return w;
}
const room = (el, cw) => ({ cols: Math.max(20, Math.floor((el.clientWidth - 24) / cw)), rows: Math.max(5, Math.floor((el.clientHeight - 16) / LH)) });
/** 這塊地方放得下幾欄幾列。先量好再開 shell，提示字元才不會照錯的寬度排版。 */
export function termSize(stage) {
  const el = h("div", { class: "vt", style: { visibility: "hidden", position: "absolute", inset: 0 } });
  stage.append(el);
  const size = stage.clientWidth ? room(stage, cellWidth(el)) : { cols: 80, rows: 24 };
  el.remove();
  return size;
}

/** 接上伺服器的一個終端機。el 放進畫面後會自動量大小。 */
export function terminal(info, on = {}) {
  const box = h("div", { class: "rows" }), input = h("textarea", { "aria-label": tr("終端機輸入"), autocapitalize: "off", autocomplete: "off", spellcheck: "false", rows: 1 });
  const el = h("div", { class: "vt", role: "group", "aria-label": tr("終端機") }, input, box);
  const scr = new Screen(info.cols || 80, info.rows || 24, (t) => send(t));
  let at = 0, es = null, closed = false, alive = info.alive !== false, frame = 0, dropped = 0, cw = 0, lh = LH, lastTitle = "", queue = "", busy = false;

  // ---- 輸入：依序送出，前一批還在路上時先累積 ----
  function send(t) { if (!alive) return; queue += t; flush(); }
  async function flush() {
    if (busy || !queue) return;
    busy = true;
    const t = queue; queue = "";
    try { await api("POST", "terminals/" + info.id, { input: t }); } catch (e) { toast(e.message, "bad"); }
    busy = false; flush();
  }
  /** 看得到的時候才接著收輸出：瀏覽器能同時保持的連線很少，開著很多終端機時會把整個畫面卡住。程式照常執行，再看時從上次的地方接著讀。 */
  function sync() {
    const show = !closed && alive && el.clientWidth > 0 && !document.hidden;
    if (show && !es) listen(); else if (!show && es) { es.close(); es = null; }
  }
  function listen() {
    es = new EventSource("/api/terminals/" + info.id + "/stream?from=" + at);
    es.onmessage = (m) => {
      const d = JSON.parse(m.data);
      if (d.text) { scr.write(d.text); at = d.next; paint(); }
      if (!d.alive) { alive = false; sync(); paint(); on.end?.(); }
    };
    es.onerror = () => { es.close(); setTimeout(async () => {
      if (closed || !alive) return;
      const all = await api("GET", "terminals").catch(() => null);
      if (all && !all.some((t) => t.id === info.id)) { alive = false; on.end?.(); }
      es = null; sync();
    }, 1500); };
  }

  // ---- 畫面 ----
  const paint = () => { frame ||= requestAnimationFrame(render); };
  function render() {
    frame = 0;
    if (closed) return;
    const stick = el.scrollHeight - el.scrollTop - el.clientHeight < 40, L = scr.lines;
    if (scr.swapped) { box.replaceChildren(); for (const l of L) { l.el = null; l.dirty = true; } scr.swapped = false; }
    for (; dropped < scr.dropped; dropped++) box.firstChild?.remove();
    const cy = L.length - scr.rows + scr.y;
    L.forEach((l, i) => {
      const cur = scr.cursor && alive && i === cy ? scr.x : null;
      if (!l.el) { l.el = h("div", { class: "r" }); l.dirty = true; }
      if (l.dirty || l.cur !== cur) { draw(l, l.el, cur); l.dirty = false; l.cur = cur; }
      if (box.children[i] !== l.el) box.insertBefore(l.el, box.children[i] || null);
    });
    while (box.children.length > L.length) box.lastChild.remove();
    if (stick) el.scrollTop = el.scrollHeight;
    input.style.top = 8 + cy * lh + "px"; input.style.left = 12 + scr.x * cw + "px";
    if (scr.title !== lastTitle) { lastTitle = scr.title; on.title?.(lastTitle); }
  }
  let sizing = 0;
  function measure() {
    sync();
    if (!el.clientWidth || closed) return;
    cw = cellWidth(box);
    const { cols, rows } = room(el, cw);
    if (cols === scr.cols && rows === scr.rows) return;
    scr.resize(cols, rows); paint();
    clearTimeout(sizing);
    sizing = setTimeout(() => { if (!closed && alive) api("POST", "terminals/" + info.id, { cols, rows }).catch(() => {}); }, 120);
  }
  const watch = new ResizeObserver(measure);

  // ---- 鍵盤、輸入法、貼上 ----
  let ime = false;
  input.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    const k = e.key, mod = (e.shiftKey ? 1 : 0) + (e.altKey ? 2 : 0) + (e.ctrlKey ? 4 : 0);
    let out = "";
    if (e.metaKey) return;                                   // macOS 的 Cmd+C / Cmd+V 交給瀏覽器
    if (e.ctrlKey && k === "`") return;                       // 收起終端機：交給外層
    if (e.ctrlKey && !e.altKey && k.toLowerCase() === "c" && (e.shiftKey || String(getSelection()).trim() && el.contains(getSelection().anchorNode))) { e.preventDefault(); copyText(clean(String(getSelection()))); getSelection().removeAllRanges(); return; }
    if (e.ctrlKey && k.toLowerCase() === "v") return;        // 貼上事件會處理
    if (KEYS[k]) out = mod ? "\x1b[1;" + (mod + 1) + KEYS[k] : (scr.appKeys ? "\x1bO" : "\x1b[") + KEYS[k];
    else if (TILDE[k]) { if (k.startsWith("Page") && e.shiftKey) { el.scrollTop += (k === "PageUp" ? -1 : 1) * el.clientHeight * 0.9; e.preventDefault(); return; } out = "\x1b[" + TILDE[k] + (mod ? ";" + (mod + 1) : "") + "~"; }
    else if (FN[k]) out = "\x1bO" + FN[k];
    else if (k === "Enter") out = e.altKey ? "\x1b\r" : "\r"; else if (k === "Backspace") out = (e.altKey ? "\x1b" : "") + (e.ctrlKey ? "\b" : "\x7f"); else if (k === "Tab") out = e.shiftKey ? "\x1b[Z" : "\t"; else if (k === "Escape") out = "\x1b";
    else if (e.ctrlKey && !e.altKey && k.length === 1) { const c = k.toUpperCase().charCodeAt(0); out = k === " " ? "\0" : c >= 64 && c <= 95 ? String.fromCharCode(c - 64) : k === "/" ? "\x1f" : ""; }
    else if (e.altKey && !e.ctrlKey && k.length === 1 && !/Mac/.test(navigator.platform)) out = "\x1b" + k;
    if (out) { e.preventDefault(); e.stopPropagation(); getSelection().removeAllRanges(); el.scrollTop = el.scrollHeight; send(out); }
  });
  input.addEventListener("compositionstart", () => { ime = true; input.classList.add("ime"); });
  input.addEventListener("compositionend", () => { ime = false; input.classList.remove("ime"); send(input.value); input.value = ""; });
  input.addEventListener("input", (e) => { if (ime || e.isComposing) return; if (input.value) send(input.value); input.value = ""; });
  const paste = (e) => { const t = e.clipboardData.getData("text").replace(/\r?\n/g, "\r"); e.preventDefault(); if (t) send(scr.paste ? "\x1b[200~" + t.replace(/\x1b/g, "") + "\x1b[201~" : t); };
  input.addEventListener("paste", paste);
  input.addEventListener("focus", () => el.classList.add("on")); input.addEventListener("blur", () => el.classList.remove("on"));
  el.addEventListener("copy", (e) => { e.clipboardData.setData("text/plain", clean(String(getSelection()))); e.preventDefault(); });
  el.addEventListener("mouseup", () => { if (!String(getSelection())) input.focus({ preventScroll: true }); });
  const clean = (t) => t.replace(/[ \u00a0]+$/gm, "");

  watch.observe(el);
  document.addEventListener("visibilitychange", sync);
  measure(); setTimeout(measure);
  return { el, id: info.id, screen: scr, focus: () => input.focus({ preventScroll: true }), get alive() { return alive; }, close: () => { closed = true; sync(); document.removeEventListener("visibilitychange", sync); watch.disconnect(); cancelAnimationFrame(frame); clearTimeout(sizing); } };
}
