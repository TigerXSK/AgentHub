// 第一次進來的人看到的東西：團隊的首頁、可以直接點的例子、指著畫面說明的導覽。
import { SPACE, h, fill, icon, button, ago } from "./ui.js";
import { S, go } from "./app.js";

/** 還沒有自己開過任務的人。 */
export const fresh = () => !localStorage.started;

const EXAMPLES = [
  ["比較兩個選擇", "幫我比較「A」和「B」：一個 agent 整理各自的優缺點，另一個專門挑毛病，最後給我一張表格和你們的建議。"],
  ["整理檔案", "讀我附上的檔案，整理成一頁重點。再請另一個 agent 對照原文，檢查有沒有漏掉或寫錯。"],
  ["寫一個小程式", "寫一個小程式，把資料夾裡的照片依拍攝日期改檔名。一個 agent 負責寫，另一個負責測試，確認可以用再交給我。"],
];
/** 不知道寫什麼時，按一下就把例子放進輸入框，改一改就能送出。 */
export const examples = (area) => h("div", { class: "pills", role: "group", "aria-label": "例子" }, EXAMPLES.map(([label, text]) =>
  h("button", { type: "button", class: "pill", title: text, onclick: () => { area.value = text; area.dispatchEvent(new Event("input")); area.focus(); } }, h("span", { class: "clip" }, label))));

function stateOf(m) {
  if (m.asks) return ["有 " + m.asks + " 件事等人決定", "warn"];
  if (m.running) return [m.running + " 個 agent 工作中", "good"];
  if (m.errors) return ["有 agent 停下來了", "bad"];
  if (m.status === "paused") return ["已暫停", ""];
  return ["這一輪做完了・" + ago(m.updated), ""];
}
/** 正在進行的任務，點了就打開。 */
export const missionList = (n = 5) => h("div", { class: "going" }, S.missions.slice(0, n).map((m) => {
  const [text, tone] = stateOf(m);
  return h("a", { href: "#/m/" + m.id, title: m.title }, icon("chat", 18), h("span", { class: "grow clip" }, m.title), h("small", { class: "tone " + tone }, m.running ? h("span", { class: "pulse" }) : null, text));
}));

/** 現在不能開任務的人（唯讀，或團隊裡還沒有人提供 agent）看到的首頁：這是哪裡、在做什麼、我能做什麼。 */
export function teamHome() {
  const page = h("div", { class: "page narrow" });
  const row = (ok, title, text, act) => h("div", {}, h("span", { class: "mark " + (ok ? "yes" : "") }, icon(ok ? "check" : "x", 15)), h("div", { class: "grow" }, h("b", {}, title), h("small", {}, text)), act);
  const draw = () => {
    const ro = S.me.readonly, boss = S.team_name;
    fill(page, h("header", {}, h("div", {}, h("h1", {}, "歡迎，" + S.me.name), h("p", {}, "這是 " + boss + " 的團隊。大家的 AI agent 在這裡一起做任務，每個人都看得到進度。"))),
      h("section", { class: "card stack" }, h("h2", {}, "團隊正在做的事"), S.missions.length ? missionList() : h("p", { class: "muted" }, "還沒有任務。有人開始之後，會自動出現在這裡。")),
      h("section", { class: "card stack" }, h("h2", {}, "你可以做什麼"), h("div", { class: "people able" },
        row(true, "看進度", "點上面的任務，就能看到對話、檔案和花費。"),
        ro ? row(false, "開任務、下指令", "你目前是唯讀。需要的話，請 " + boss + " 幫你打開。") : row(false, "開任務、下指令", "現在沒有可以工作的 agent。有人提供之後，這裡會自動變成輸入框。"),
        row(true, "讓自己的 agent 一起工作", "你電腦上的 Claude Code 或 Codex 都可以。能做到哪裡、每天最多用多少，由你決定。", button(SPACE ? "提供" : "怎麼做", () => go("#/people"), { class: ro ? "tiny" : "tiny primary" })))));
  };
  draw();
  return { el: page, title: "團隊", missions: draw, on: (e) => { if (e.t === "boot") go("#/new"); } };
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
  const ring = h("div", { class: "ring", "aria-hidden": "true" }), box = h("div", { class: "coach", role: "dialog", "aria-label": "導覽" });
  const close = () => { now = null; ring.remove(); box.remove(); removeEventListener("resize", place); removeEventListener("scroll", place, true); document.removeEventListener("keydown", esc, true); done?.(); };
  const esc = (e) => { if (e.key === "Escape" && !document.querySelector("dialog[open], .menu")) { e.stopPropagation(); close(); } };
  function place() {
    const t = find(all[i]);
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
    fill(box, h("b", {}, all[i][1]), h("p", {}, all[i][2]), h("div", { class: "row" }, h("small", { class: "grow" }, all.length > 1 ? i + 1 + " / " + all.length : ""), !last && button("略過", close, { class: "tiny" }), button(last ? "知道了" : "下一個", () => { if (last) close(); else { i++; draw(); } }, { class: "tiny primary" })));
    place();
  }
  document.body.append(ring, box);
  now = close;
  draw();
  addEventListener("resize", place); addEventListener("scroll", place, true); document.addEventListener("keydown", esc, true);
}
