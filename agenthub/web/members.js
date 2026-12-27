// 誰參加一個任務：選組員的視窗，以及登入的裝置。
import { h, fill, act, ago, api, button, confirmBox, dialog, icon, select } from "./ui.js";
import { S, personOf, rootOf } from "./app.js";
import { face } from "./mission.js";
import { tr } from "./words.js";

/** 可以加進任務的組員（不含自己；主人一定看得到，也不列）。 */
export const mates = () => S.people.filter((p) => !p.host && p.id !== S.me.id);

/** 除了自己，還有哪些人看得到一個任務。自己的其他電腦和手機不算別人。ids 是參加的組員。 */
const others = (ids) => {
  const who = new Set([...(S.me.host ? [] : [""]), ...mates().filter((p) => ids.includes(p.id)).map((p) => rootOf(p.id))]);
  who.delete(rootOf(S.me.id));
  return [...who].map((id) => (id === "" && S.team_name) || personOf(id)?.name).filter(Boolean);
};
export const alone = (ids) => !others(ids).length;
/** 誰看得到一個任務，一句話。 */
export function whoText(ids) {
  const names = others(ids);
  return !names.length ? tr("只有我") : names.length > 2 ? tr("我和 {0} 個人", names.length) : tr("我和{0}", names.join(tr("、")));
}

/** 一個人在一個任務裡能做什麼。 */
export const ROLES = () => [{ value: "", label: tr("可以下指令") }, { value: "1", label: tr("唯讀") }];

/**
 * 選誰可以參加，以及他在這個任務裡能不能下指令。on：已經勾的；readers：其中只能看的；must：{代號: 原因}，一定看得到的；
 * opener：開這個任務的人；save(參加的, 只能看的) 成功才關閉，沒有就是只給看；invite：邀請還不在名單上的人。
 */
export function whoDialog({ on, readers, must = {}, opener, save, invite }) {
  const mine = (p) => rootOf(p.id) === rootOf(S.me.id), list = mates().sort((a, b) => mine(b) - mine(a)), split = list.some(mine) && !list.every(mine);
  const pick = new Set([...on, ...Object.keys(must)]), look = new Set(readers || []), was = new Set(on);
  for (const p of list) if (!was.has(p.id) && p.readonly) look.add(p.id);          // 還沒加進來的人：照邀請他時決定的
  return dialog(tr("誰可以參加這個任務？"), (close) => h("form", { class: "stack", onsubmit: async (e) => { e.preventDefault(); if (!save || await act(e.submitter, async () => { await save([...pick], [...look].filter((x) => pick.has(x))); return true; })) close(true); } },
    !S.me.host && h("p", { class: "note" }, icon("info"), tr("{0} 是開團隊的人，任務在他的電腦上，所以他一定看得到。", S.team_name)),
    list.length ? h("div", { class: "checks" }, list.map((p, i) => {
      const role = save && p.id !== opener ? select(ROLES(), look.has(p.id) ? "1" : "", (x) => { if (x) look.add(p.id); else look.delete(p.id); }, { "aria-label": tr("{0} 在這個任務裡能做什麼", p.name), hidden: !pick.has(p.id) }) : null;
      return [split && (!i || mine(p) !== mine(list[i - 1])) && h("h3", {}, mine(p) ? tr("我的裝置") : tr("組員")), h("div", { class: "seat" }, h("label", {}, h("input", { type: "checkbox", checked: pick.has(p.id), disabled: !save || p.id in must, onchange: (e) => { if (e.target.checked) pick.add(p.id); else pick.delete(p.id); if (role) role.hidden = !e.target.checked; } }), face(p.name),
        h("span", {}, p.name, (must[p.id] || !save) && h("small", {}, must[p.id] || (look.has(p.id) ? tr("唯讀") : tr("可以下指令"))))), role)];
    })) : h("p", { class: "muted" }, tr("還沒有其他人。")),
    h("small", {}, save ? tr("沒有勾的人看不到這個任務。") : tr("只有開這個任務的人可以改。")),
    h("footer", {}, invite && button(tr("邀請新的人…"), () => { close(); invite(); }, { icon: "plus" }), h("span", { class: "grow" }), button(save ? tr("取消") : tr("關閉"), () => close()), save && list.length > 0 && h("button", { class: "btn primary" }, tr("儲存")))), { class: "small" });
}

/** 一個人登入的裝置。可以一台一台登出。 */
export async function devicesDialog(p) {
  let list = (await act(null, () => api("GET", (S.me.host ? "people/devices/" : "people/devices") + (S.me.host ? p.id : ""))))?.devices;
  if (!list) return;
  const me = p.id === S.me.id;
  dialog(me ? tr("我登入的裝置") : tr("{0} 登入的裝置", p.name), (close) => {
    const box = h("div", { class: "people" });
    const drop = (ids) => async (e) => {
      if (ids.includes("hub") && !await confirmBox(tr("登出他電腦上的 AgentHub？"), tr("它會離線，{0}提供的 agent 也會停止工作。要再進來，得用新的登入連結。", me ? tr("我") : p.name), tr("登出"), { danger: true })) return;
      act(e.currentTarget, async () => { for (const id of ids) list = (await api("DELETE", "people/devices/" + (S.me.host ? p.id + "/" : "") + id)).devices; draw(); return true; }, tr("已登出"));
    };
    const draw = () => fill(box, list.length ? list.map((d) => h("div", {}, icon(d.id === "hub" ? "chip" : "globe"), h("div", { class: "grow" }, h("b", {}, d.id === "hub" ? tr("電腦上的 AgentHub") : d.device || tr("瀏覽器")), h("small", {}, d.now ? tr("就是現在這一台") : tr("上次使用：{0}", ago(d.seen)))),
      button(tr("登出"), drop([d.id]), { class: "tiny" }))) : h("p", { class: "muted" }, tr("沒有登入中的裝置。")));
    draw();
    return [box, h("small", {}, tr("瀏覽器 30 天沒有使用，會自動登出。")), h("footer", {}, list.length > 1 && button(tr("全部登出"), (e) => drop(list.map((d) => d.id))(e), { class: "danger" }), h("span", { class: "grow" }), button(tr("關閉"), () => close(), { class: "primary" }))];
  }, { class: "small" });
}
