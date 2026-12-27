// 第一次進來的人看到的東西：團隊的首頁、可以直接點的例子、指著畫面說明的導覽。
import { SPACE, h, fill, icon, button, ago } from "./ui.js";
import { S, go, mayOpen } from "./app.js";
import { tr } from "./words.js";

/** 還沒有自己開過任務的人。 */
export const fresh = () => !localStorage.started;

const EXAMPLES = [
  [tr("比較兩個選擇"), tr("幫我比較「A」和「B」：一個 agent 整理各自的優缺點，另一個專門挑毛病，最後給我一張表格和你們的建議。")],
  [tr("整理檔案"), tr("讀我附上的檔案，整理成一頁重點。再請另一個 agent 對照原文，檢查有沒有漏掉或寫錯。")],
  [tr("寫一個小程式"), tr("寫一個小程式，把資料夾裡的照片依拍攝日期改檔名。一個 agent 負責寫，另一個負責測試，確認可以用再交給我。")],
];
/** 不知道寫什麼時，按一下就把例子放進輸入框，改一改就能送出。 */
export const examples = (area) => h("section", { class: "examples" }, h("h2", {}, tr("不知道寫什麼？點一句放進輸入框，再改成你的")), EXAMPLES.map(([label, text]) =>
  h("button", { type: "button", title: text, onclick: () => { area.value = text; area.dispatchEvent(new Event("input")); area.focus(); } }, icon("putin", 16), h("b", {}, label), h("span", { class: "clip" }, text))));

function stateOf(m) {
  if (m.asks) return [tr("有 {0} 件事等人決定", m.asks), "warn"];
  if (m.running) return [tr("{0} 個 agent 工作中", m.running), "good"];
  if (m.errors) return [tr("有 agent 停下來了"), "bad"];
  if (m.status === "paused") return [tr("已暫停"), ""];
  return [tr("這一輪做完了・{0}", ago(m.updated)), ""];
}
/** 正在進行的任務，點了就打開。 */
export const missionList = (n = 5) => h("div", { class: "going" }, S.missions.slice(0, n).map((m) => {
  const [text, tone] = stateOf(m);
  return h("a", { href: "#/m/" + m.id, title: m.title }, icon("chat", 18), h("span", { class: "grow clip" }, m.title), h("small", { class: "tone " + tone }, m.running ? h("span", { class: "pulse" }) : null, text));
}));

/** 參加別人任務的人看到的首頁：這是哪裡、有哪些任務、我能做什麼。 */
export function teamHome() {
  const page = h("div", { class: "page narrow" });
  const row = (ok, title, text, act) => h("div", {}, h("span", { class: "mark " + (ok ? "yes" : "") }, icon(ok ? "check" : "x", 15)), h("div", { class: "grow" }, h("b", {}, title), h("small", {}, text)), act);
  const draw = () => {
    const ro = S.me.readonly, open = mayOpen(), some = S.agents.some((a) => !a.archived), boss = S.team_name;
    fill(page, h("header", {}, h("div", {}, h("h1", {}, tr("歡迎，{0}", S.me.name)), h("p", {}, tr("這是 {0} 的團隊。大家的 AI agent 在這裡一起做任務，每個人都看得到進度。", boss)))),
      h("section", { class: "card stack" }, h("h2", {}, tr("團隊正在做的事")), S.missions.length ? missionList() : h("p", { class: "muted" }, tr("還沒有任務。有人開始之後，會自動出現在這裡。"))),
      h("section", { class: "card stack" }, h("h2", {}, tr("你可以做什麼")), h("div", { class: "people able" },
        row(true, tr("看進度"), tr("點上面的任務，就能看到對話、檔案和花費。")),
        ro ? row(false, tr("下指令"), tr("你目前是唯讀。需要的話，請 {0} 幫你打開。", boss)) : S.missions.length > 0 && row(true, tr("下指令"), tr("打開任務，在下面的輸入框打字就可以。")),
        !open ? row(false, tr("開新任務"), tr("需要的話，請 {0} 在「組員」頁幫你打開。", boss)) : some ? row(true, tr("開新任務"), tr("用大家提供的 agent，開一個自己的任務。"), button(tr("新任務"), () => go("#/new"), { class: "tiny" })) : row(false, tr("開新任務"), tr("現在沒有可以工作的 agent。有人提供之後，這裡會自動變成輸入框。")),
        row(true, tr("讓自己的 agent 一起工作"), tr("你電腦上的 Claude Code 或 Codex 都可以。能做到哪裡、每天最多用多少，由你決定。"), button(SPACE ? tr("提供") : tr("怎麼做"), () => go("#/people"), { class: ro ? "tiny" : "tiny primary" })))));
  };
  draw();
  return { el: page, title: tr("團隊"), missions: draw, on: (e) => { if (e.t === "boot") go(location.hash || "#/"); } };
}

let now = null;
export function endTour() { now?.(); }
/** 指著畫面上的東西，一次說一句。steps：[元素或函式, 標題, 說明]；看不到的會自動跳過。按 Esc 或「略過」結束。 */
export function tour(steps, done) {
  endTour();
  const find = (s) => { const e = typeof s[0] === "function" ? s[0]() : s[0]; return e?.getClientRects().length ? e : null; };
  const all = steps.filter((s) => s && find(s));
  if (!all.length) return;
  let i = 0;
  const ring = h("div", { class: "ring", "aria-hidden": "true" }), box = h("div", { class: "coach", role: "dialog", "aria-label": tr("導覽") });
  const close = () => { now = null; ring.remove(); box.remove(); removeEventListener("resize", place); removeEventListener("scroll", place, true); document.removeEventListener("keydown", esc, true); done?.(); };
  const esc = (e) => { if (e.key === "Escape" && !document.querySelector("dialog[open], .menu")) { e.stopPropagation(); close(); } };
  function place() {
    const t = find(all[i]);
    ring.hidden = box.hidden = !t;          // 指著的東西暫時被蓋住（手機打開右側面板）
    if (!t) return;
    const r = t.getBoundingClientRect(), pad = 4, x = Math.max(4, r.left - pad), y = Math.max(4, r.top - pad), w = Math.min(innerWidth - 4, r.right + pad) - x, b = Math.min(innerHeight - 4, r.bottom + pad);
    Object.assign(ring.style, { left: x + "px", top: y + "px", width: w + "px", height: b - y + "px" });
    const W = box.offsetWidth, H = box.offsetHeight, below = innerHeight - b > H + 16, above = y > H + 16;
    // 上下都放不下（很高的區塊），就放在它裡面靠上的地方
    box.style.top = (below ? b + 10 : above ? y - H - 10 : Math.max(8, Math.min(y + 16, innerHeight - H - 8))) + "px";
    box.style.left = Math.max(8, Math.min(x + w / 2 - W / 2, innerWidth - W - 8)) + "px";
  }
  function draw() {
    const last = i === all.length - 1;
    fill(box, h("b", {}, all[i][1]), h("p", {}, all[i][2]), h("div", { class: "row" }, h("small", { class: "grow" }, all.length > 1 ? i + 1 + " / " + all.length : ""), !last && button(tr("略過"), close, { class: "tiny" }), button(last ? tr("知道了") : tr("下一個"), () => { if (last) close(); else { i++; draw(); } }, { class: "tiny primary" })));
    place();
  }
  document.body.append(ring, box);
  now = close;
  draw();
  addEventListener("resize", place); addEventListener("scroll", place, true); document.addEventListener("keydown", esc, true);
}
