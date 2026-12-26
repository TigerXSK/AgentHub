// 對話長度、壓縮對話、「/」指令。任務頁用。
import { h, num, button, dialog, field, icon, toast } from "./ui.js";
import { tr } from "./words.js";

/** 用了幾成；不知道上限時回傳 null。 */
export const fullness = (x) => (x.ctx && x.ctx_max ? Math.min(100, Math.round(x.ctx / x.ctx_max * 100)) : null);
export const longness = (x) => (fullness(x) !== null ? tr("已用 {0}%", fullness(x)) : num(x.ctx) + " token");

export const CONTEXT = [tr("「對話長度」是這個 agent 目前記得的內容有多少。每次回應，AI 都會把整段對話重讀一次，所以越長就越慢、越花額度，也越容易漏掉細節。"),
  tr("變長了可以「壓縮對話」：他會把前面的內容整理成摘要再繼續。用到七成，或超過 200K token 時，這裡會提醒你。")];
const WHEN = [
  [tr("最好的時機"), tr("剛做完一個段落，而且下一步還跟前面有關。這時重點已經清楚，摘要不容易漏。")],
  [tr("先不要壓縮"), tr("事情做到一半、正在除錯的時候。摘要可能會省略正需要的細節。")],
  [tr("換成「開始新的對話」"), tr("下一件事跟前面無關的時候。連摘要都不用帶，最省。")],
  [tr("都不管也可以"), tr("快滿時會自動壓縮，只是時間點不能選，可能剛好在做事的中途。")],
];
const WHO = [["Claude Code", tr("可以，也能指定要保留的重點")], ["Codex", tr("可以，不能指定重點")], [tr("Gemini、OpenAI 等 API 和本機模型"), tr("可以，由 AgentHub 請模型自己寫摘要")],
  ["Antigravity CLI", tr("還不行，請用「開始新的對話」")], [tr("自訂指令"), tr("不需要，每回合本來就重新開始")]];
export const whenList = () => h("dl", { class: "when" }, WHEN.map(([a, b]) => [h("dt", {}, a), h("dd", {}, b)]));

/** 壓縮前確認。回傳 {focus}；取消回傳 undefined。 */
export function askCompact(x) {
  const keep = h("input", { placeholder: tr("例如：介面配色的決定、還沒修好的兩個錯誤"), maxlength: 500, autofocus: true });
  const short = x.ctx && x.ctx < 50000 && (fullness(x) ?? 0) < 40;
  return dialog(tr("壓縮 {0} 的對話？", x.name), (close) => h("form", { class: "stack", onsubmit: (e) => { e.preventDefault(); close({ focus: keep.value.trim() }); } },
    h("p", { class: "lead" }, tr("他會把目前的對話整理成摘要再繼續，之後每次回應比較快、也比較省。檔案、任務清單和你在這裡看到的訊息都不會變。")),
    x.ctx && h("p", { class: "note" }, icon("info"), h("span", {}, tr("目前的長度：{0} token{1}。{2}", num(x.ctx), (fullness(x) !== null ? tr("，用了 {0}%", fullness(x)) : ""), (short ? tr("還很短，現在壓縮省不了多少。") : tr("壓縮這一次本身也會用掉一點額度。"))))),
    x.compact_focus && field(tr("一定要保留的重點（可以不填）"), keep),
    h("details", {}, h("summary", { class: "muted" }, tr("什麼時候適合壓縮？")), whenList()),
    h("footer", {}, button(tr("取消"), () => close()), h("button", { class: "btn primary", autofocus: !x.compact_focus }, tr("壓縮")))), { class: "small" });
}

export function commandHelp(list) {
  return dialog(tr("指令"), (close) => [
    h("p", { class: "muted" }, tr("在輸入框打「/」就會列出來。指令只會給 AgentHub，不會當成訊息送給 AI。")),
    h("table", { class: "cmdtable" }, h("tbody", {}, list.map((c) => h("tr", {}, h("td", {}, h("code", {}, "/" + c.name)), h("td", {}, c.label, c.arg && h("small", { style: { display: "block" } }, c.arg)))))),
    h("p", { class: "muted" }, tr("不寫「@agent」時，會用在輸入框左下角選的那個 agent；「@全部」就是每個人。例如："), h("code", {}, tr("/compact @{0} 保留檔案路徑", (list.who || tr("小陳"))))),
    h("h3", {}, tr("什麼時候該壓縮對話？")), whenList(),
    h("h3", {}, tr("各家能不能壓縮")), h("dl", { class: "when" }, WHO.map(([a, b]) => [h("dt", {}, a), h("dd", {}, b)])),
    h("footer", {}, button(tr("知道了"), () => close(), { class: "primary" })),
  ]);
}

/** 拆出「/指令 其他內容」；不是指令就回傳 null。中文輸入法打出來的全形斜線也算。 */
export function parseCommand(text, list) {
  const m = /^\s*[/／]([a-z]+)(?:\s+([\s\S]*))?$/i.exec(text), key = m?.[1].toLowerCase(), c = m && list.find((x) => x.name === key || x.alias === key);
  return c ? { cmd: c, arg: (m[2] || "").trim() } : null;
}

/** 輸入框上方的指令清單。回傳 {el, key(e) 有處理就回傳 true, update()}。 */
export function commandMenu(area, commands, run) {
  let list = [], at = 0, hidden = "";
  const el = h("div", { class: "menu cmds", role: "listbox", id: "cmds", "aria-label": tr("指令"), hidden: true });
  const pick = (i) => { const c = list[i], arg = parseCommand(area.value, [c])?.arg || ""; run(c, arg); };
  const draw = () => {
    el.hidden = !list.length;
    el.replaceChildren(...list.map((c, i) => h("button", { type: "button", role: "option", id: "cmd" + i, tabindex: -1, "aria-selected": String(i === at), class: i === at ? "on" : "", onpointerdown: (e) => e.preventDefault(), onclick: () => pick(i), onpointermove: () => { if (at !== i) { at = i; draw(); } } },
      h("code", {}, "/" + c.name), h("span", {}, c.label, h("small", {}, [c.arg, c.note].filter(Boolean).join(tr("　")))))));
    area.setAttribute("aria-expanded", String(!el.hidden));
    if (el.hidden) area.removeAttribute("aria-activedescendant"); else { area.setAttribute("aria-activedescendant", "cmd" + at); el.children[at]?.scrollIntoView({ block: "nearest" }); }
  };
  area.setAttribute("aria-controls", "cmds");
  return { el,
    update() {
      const v = area.value, word = /^\s*[/／]([a-z]*)$/i.exec(v), full = parseCommand(v, commands());
      if (v !== hidden) hidden = "";
      list = hidden ? [] : word ? commands().filter((c) => c.name.startsWith(word[1].toLowerCase()) || c.alias?.startsWith(word[1].toLowerCase())) : full ? [full.cmd] : [];
      at = 0; draw();
    },
    key(e) {
      if (el.hidden || e.isComposing) return false;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") at = (at + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length;
      else if (e.key === "Escape") { hidden = area.value; list = []; }
      else if (e.key === "Tab" && !e.shiftKey) { if (!parseCommand(area.value, [list[at]])) { area.value = "/" + list[at].name + " "; area.dispatchEvent(new Event("input")); } }
      else if (e.key === "Enter" && !e.shiftKey) pick(at);
      else return false;
      e.preventDefault(); e.stopPropagation(); draw();
      return true;
    } };
}

/** 「@agent 其他內容」→ [agent 清單, 其他內容]。找不到人就提示並回傳 null。 */
export function whom(arg, members, fallback) {
  if (!/^[@＠]/.test(arg)) return [fallback, arg];
  const rest = arg.slice(1), all = /^(全部|所有人|all|everyone)(?=\s|$)/i.exec(rest);
  if (all) return [members, rest.slice(all[0].length).trim()];
  const x = [...members].sort((a, b) => b.name.length - a.name.length).find((y) => rest.toLowerCase().startsWith(y.name.toLowerCase()));
  if (!x) { toast(tr("這個任務裡沒有「{0}」", rest.split(/\s/)[0]), "bad"); return null; }
  return [[x], rest.slice(x.name.length).trim()];
}
