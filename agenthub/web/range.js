// 提供 agent 給別人用：它能在主人的電腦上做到哪裡、主人的額度用到多少就停。所有人都看得到，只有主人能改。
import { h, fill, act, localApi, icon, button, dialog, field, money, moneyInput } from "./ui.js";
import { S, winName } from "./app.js";
import { tr } from "./words.js";

const RANK = ["read", "edit", "auto", "full"];
const CAN = [["read", tr("只能看檔案")], ["edit", tr("可以改這個任務的檔案")], ["auto", tr("還可以執行程式")]];
export const PERM = [["read", tr("只能看檔案")], ["edit", tr("可以改檔案")], ["auto", tr("還可以執行程式")]];
const reach = (perm) => Math.max(0, RANK.indexOf(perm));
const LENT = 80, count = (n) => Math.round(n).toLocaleString();

/** 一句話：它最多能做到哪裡。 */
export function canDo(a, perm) {
  const one = (name, text, cls) => h("span", { class: "can" }, h("span", { class: cls || "" }, icon(name, 13), text));
  if (a.provider === "live") return one("info", tr("自己開的對話，能做什麼由那個對話決定"));
  if (a.provider === "custom") return one("info", tr("自訂指令，能做什麼由它自己決定"));
  if (perm === "full") return one("alert", tr("完全放行：能改任何檔案、執行任何指令"), "all");
  return one(["eye", "edit", "term"][reach(perm)], [tr("只能看檔案"), tr("可以改這個任務的檔案"), tr("可以改檔案，也能執行程式")][reach(perm)]);
}

/** 用到多少就停。s 是主人的設定，by 是看百分比、金額還是 token 數。 */
export function limitText(s, by) {
  const out = [], l = s?.lines || { "*": LENT }, keys = Object.keys(l);
  if (by === "percent" && keys.length) out.push(keys.every((k) => l[k] === l[keys[0]]) ? tr("訂閱額度用到 {0}% 就停", l[keys[0]]) : tr("{0} 就停", keys.map((k) => (k === "*" ? tr("其他") : winName(k)) + " " + l[k] + "%").join(tr("、"))));
  if (s?.cap !== null && s?.cap !== undefined) out.push(tr("每天最多 {0}", money(s.cap)));
  if (s?.tokens !== null && s?.tokens !== undefined) out.push(tr("每天最多 {0} 個 token", count(s.tokens)));
  return out.join(tr("、")) || tr("沒有設上限");
}

const numberInput = (attrs, unit) => h("span", { class: "unit" }, h("input", { type: "number", inputmode: "decimal", ...attrs }), h("span", { "aria-hidden": "true" }, unit));

/** 決定做到哪裡、用到多少就停。place 是它工作的資料夾；save(allow, limit) 成功才關閉。 */
export function rangeDialog(a, p, now, place, save) {
  const g = a.gauge || p?.gauge || { by: "tokens", wins: [] }, old = now.on || now.allow ? now : { lines: null, cap: g.by === "money" ? 5 : null, tokens: g.by === "tokens" ? 3e6 : null };
  return dialog(now.on ? tr("「{0}」怎麼幫別人做事", a.name) : tr("讓「{0}」也幫別人做事", a.name), (close) => {
    const own = reach(a.permission), max = p?.api ? 1 : 2, shut = (i) => (i > max ? tr("這種 agent 不會執行程式。") : i < 2 ? p?.loose || "" : "");
    let level = Math.min(max, reach(now.on ? now.perm : now.allow || "edit"), now.on ? 2 : 1, reach(a.permission));
    if (shut(level)) level = -1;           // 限制不了讀取範圍的，只能由本人自己選「還可以執行程式」
    const limit = { cap: old.cap ?? null, tokens: old.tokens ?? null, lines: g.by === "percent" ? Object.fromEntries((g.wins.length ? g.wins.map((w) => w.win) : ["*"]).map((w) => [w, old.lines?.[w] ?? old.lines?.["*"] ?? LENT])) : old.lines || {} };
    const note = h("p", { class: "note" }), ok = h("button", { class: "btn primary" }, now.on ? tr("儲存") : tr("開始提供"));
    const say = () => {
      note.hidden = level < 0; note.className = "note" + (level === 2 ? " warn" : ""); ok.disabled = level < 0;
      fill(note, icon(level === 2 ? "alert" : "folder"), h("span", {}, level === 2 ? tr("能執行程式，就等於看得到這台電腦上的檔案。只給你信任的人用。") : tr("它只看得到這個任務自己的資料夾，在這台電腦的 {0} 裡面。", place), level > own ? h("small", { style: { display: "block" } }, tr("「{0}」自己的權限也會一起放寬。", a.name)) : null));
    };
    say();
    const group = (title, body) => h("fieldset", { class: "plain" }, h("legend", {}, title), body);
    return h("form", { class: "stack", onsubmit: async (e) => { e.preventDefault(); if (await act(e.submitter, async () => {
      if (level > own) await localApi("PATCH", "agents/" + a.id, { permission: RANK[level] });
      return save(RANK[level], limit);
    })) close(true); } },
      group(tr("別人請我的 agent 做事時，它可以在我的電腦上做到哪裡？"), p?.id === "custom" ? h("p", { class: "note" }, icon("info"), tr("自訂指令能做什麼由它自己決定，AgentHub 無法限制。")) : h("div", { class: "radio" }, CAN.map(([k, label], i) => h("label", { class: shut(i) ? "off" : "" }, h("input", { type: "radio", name: "can", checked: i === level, disabled: !!shut(i), onchange: () => { level = i; say(); } }), h("span", {}, label, shut(i) ? h("small", {}, shut(i)) : null))))),
      note,
      group(tr("我的額度用到多少，就先不幫別人做事？"), h("div", { class: "stack tight" },
        g.by === "percent" ? Object.keys(limit.lines).map((w) => { const cur = g.wins.find((x) => x.win === w); return h("label", { class: "line" }, h("span", { class: "grow" }, w === "*" ? tr("訂閱額度") : winName(w), cur && !cur.expired ? h("small", {}, tr("現在 {0}%", Math.round(cur.used))) : null), numberInput({ min: 1, max: 100, step: 1, required: true, value: limit.lines[w], oninput: (e) => { limit.lines[w] = Number(e.target.value); } }, "%")); }) : null,
        g.by === "money" || limit.cap !== null ? h("label", { class: "line" }, h("span", { class: "grow" }, tr("每天的費用")), moneyInput(limit.cap, (v) => { limit.cap = v; })) : null,
        g.by === "tokens" ? h("label", { class: "line" }, h("span", { class: "grow" }, tr("每天的 token 數"), h("small", {}, tr("讀不到這個帳號的額度百分比，所以改用 token 數。"))), numberInput({ min: 0, step: 1000, value: limit.tokens ?? "", placeholder: tr("不限"), oninput: (e) => { limit.tokens = e.target.value === "" ? null : Number(e.target.value); } }, "")) : null)),
      h("small", {}, tr("團隊裡的人都看得到這些設定，只有你能改。")),
      h("footer", {}, button(tr("取消"), () => close()), ok));
  }, { class: "small" });
}
