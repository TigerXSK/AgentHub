// 對話要看多少：只看 leader、看全部，或只看某一個 agent。只影響自己的畫面，不影響工作方式。
import { h, icon, avatar, button, clock, dur, segments } from "./ui.js";
import { tr } from "./words.js";

export const wide = () => localStorage.view === "all";

/** 對話上方固定的兩格切換。 */
export const lensBar = (onchange) => segments([{ value: "", label: tr("只看 leader") }, { value: "all", label: tr("看全部") }], wide() ? "all" : "", (v) => { localStorage.view = v; onchange(); }, tr("對話要看多少"));

/** 這幾則 agent 之間的往來，收成一句話。live：正在工作的其他 agent。 */
export function brief(group, d, mem, live) {
  const ids = new Set(group.filter((x) => x.m.kind === "task").map((x) => x.m.task_id)), tasks = d.tasks.filter((t) => ids.has(t.id));
  const names = [...new Set(group.flatMap((x) => [x.m.sender, ...x.all.map((y) => y.recipient)]))].filter((x) => x !== d.mission.leader_id && d.members.some((m) => m.agent_id === x)).map((x) => mem(x).name);
  const done = tasks.filter((t) => ["review", "done"].includes(t.status)).length;
  const doing = live.map((x) => { const t = d.tasks.find((y) => y.assignee === x.agent_id && y.status === "doing"); return t ? tr("{0} 正在做「{1}」", x.name, t.title) : tr("{0} 正在工作", x.name); });
  const said = tasks.length ? tr("{0}：{1}／{2} 項完成", names.join(tr("、")), done, tasks.length) : group.length ? tr("{0} 的往來 {1} 則", names.join(tr("、")) || "agent", group.length) : "";
  return [...doing, said].filter(Boolean).join(tr("，"));
}
export const hush = (text, live, open, onclick) => h("button", { type: "button", class: "hush", "aria-expanded": String(open), title: open ? tr("收起") : tr("看 agent 之間說了什麼"), onclick }, live ? h("span", { class: "pulse" }) : icon("team", 16), h("span", { class: "grow clip" }, text), h("span", { class: "link" }, open ? tr("收起") : tr("展開")));

/** 一個 agent 這一回合做了哪些步驟。 */
export function stepList(turn, steps, open, all) {
  const n = turn.steps || steps.length, time = turn.ended ? dur(turn.ended - turn.started) : "";
  if (!n) return h("div", { class: "did muted" }, tr("想了一下，沒有用工具{0}", time && tr("，花了 {0}", time)));
  return h("details", { class: "did", open }, h("summary", {}, icon("list", 15), h("span", {}, turn.ended ? tr("做了 {0} 步，花了 {1}", n, time) : tr("正在做，已經 {0} 步", n))),
    h("div", { class: "lines" }, n > steps.length && button(tr("看全部 {0} 步", n), all, { class: "tiny" }), steps.map((s) => h("div", { class: s.kind === "error" ? "bad" : "" }, h("time", {}, clock(s.ts)), h("span", {}, s.title)))));
}

/** 看單一 agent 時，對話上方的那一列。 */
export const agentBar = (x, lead, state, back, acts) => [button(tr("回到任務"), back, { class: "tiny", icon: "left", size: 14 }), avatar(x, "s"), h("b", { class: "clip" }, x.name), lead && h("span", { class: "tag lead" }, "leader"), h("span", { class: "row muted st grow" }, state), ...acts];
