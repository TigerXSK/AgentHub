// 找人來做：已經有的 agent 直接勾；這台電腦上可以用、還沒加過的 AI 也列在同一張清單，勾了就一次加好。
import { h, api, act, avatar, brand, button, dialog, icon, modelName, refill } from "./ui.js";
import { S, active, catalog, go, modelsOf, ownerName, providerOf, refresh, shared } from "./app.js";
import { accountName, accountOf, accountsOf } from "./accounts.js";
import { tr } from "./words.js";

/** agent 預設的名字。 */
export const PRODUCTS = { claude: "Claude", codex: "Codex", antigravity: "Antigravity", demo: tr("示範"), custom: tr("自訂") };
export const baseName = (p) => PRODUCTS[p.id] || p.label.replace(/ API$|（.*$| \(.*$/, "");
/** 名字不能重複，重複就加上號碼。 */
export function freeName(base, but) {
  let n = base, i = 2;
  while (S.agents.some((a) => !a.archived && a.name.toLowerCase() === n.toLowerCase() && a.id !== but)) n = base + " " + i++;
  return n;
}
/** 預設用哪個模型：這個帳號能用的裡面，建議的那個，沒有就第一個。 */
export const firstModel = (p) => (p.id === "demo" ? "demo" : p.models?.find((m) => m.id === p.first)?.id || p.models?.[0]?.id || p.first || "");
/** 示範用的排最後，不和真的混在一起。 */
export const demosLast = (list) => [...list].sort((a, b) => (a.provider === "demo") - (b.provider === "demo"));

/** 這台電腦上可以用、但還沒有 agent 的 AI。一家有好幾個帳號時分開列。 */
export function spare() {
  if (!S.me.host) return [];
  const used = (p, acc) => active().some((a) => !a.owner && a.provider === p.id && (a.config?.account || "") === acc);
  return S.providers.filter((p) => p.installed && p.login !== false && !["demo", "custom", "live"].includes(p.id) && (!p.api || p.models?.length)).flatMap((p) => ["", ...accountsOf(p.id).filter((a) => a.login).map((a) => a.id)].filter((acc) => !used(p, acc)).map((acc) => ({ p: catalog(p, acc), acc })));
}
export const spareNote = ({ p, acc }) => [accountName(p.id, acc) || p.label, (acc ? accountOf(acc) : p)?.plan, modelName(p, firstModel(p))].filter(Boolean).join("・");
export const makeAgent = ({ p, acc }) => api("POST", "agents", { name: freeName(baseName(p)), provider: p.id, model: firstModel(p), effort: "", permission: "edit", config: acc ? { account: acc } : {} });
export const spareIcon = ({ p }) => avatar({ id: p.id, name: baseName(p), provider: p.id, color: brand(p.id) }, "s");

/** 加入 agent。have：已經在裡面的 agent 代號。save(代號們) 做完才關。 */
export function addDialog({ have, note, save }) {
  const rest = demosLast(active().filter((a) => !have.includes(a.id))), more = spare(), on = new Set(), extra = new Set();
  return dialog(tr("加入 agent"), (close) => {
    const go1 = h("button", { class: "btn primary" }), sync = () => { const n = on.size + extra.size; go1.disabled = !n; refill(go1, n ? tr("加入 {0} 個", n) : tr("加入 agent")); };
    const row = (set, key, img, name, sub, tag) => h("label", { class: "addrow" }, h("input", { type: "checkbox", onchange: (e) => { if (e.target.checked) set.add(key); else set.delete(key); sync(); } }), img, h("span", { class: "grow" }, h("b", { class: "clip" }, name), h("small", { class: "clip", title: sub }, sub)), tag);
    const line = (a) => row(on, a.id, avatar(a, "s"), a.name, [shared() && tr("{0}的", ownerName(a.owner)), providerOf(a.provider)?.label, !a.owner && accountName(a.provider, a.config?.account), a.provider !== "demo" && modelName(modelsOf(a), a.model)].filter(Boolean).join("・"));
    const real = rest.filter((a) => a.provider !== "demo"), demo = rest.filter((a) => a.provider === "demo");
    sync();
    return h("form", { onsubmit: async (e) => {
      e.preventDefault();
      if (await act(go1, async () => {
        const ids = [...on];
        for (const x of extra) { ids.push((await makeAgent(x)).id); await refresh(); }
        await save(ids);
        return true;
      }, tr("已加入"))) close(true);
    } },
      real.length ? h("div", { class: "stack tight" }, real.map(line)) : null,
      more.length ? h("div", { class: "stack tight" }, h("h3", {}, tr("這台電腦上可以用，還沒加過")), more.map((x) => row(extra, x, spareIcon(x), baseName(x.p), spareNote(x)))) : null,
      !real.length && !more.length && h("p", { class: "note" }, icon("info"), S.me.host ? tr("這台電腦上能用的 AI 都已經在這裡了。要用另一家或另一個帳號，請到「我的 agent」加入。") : tr("沒有其他 agent 可以加。請開任務的人或組員提供他們的 agent。")),
      demo.length ? h("details", {}, h("summary", { class: "muted" }, tr("示範用的 agent")), h("div", { class: "stack tight" }, demo.map(line))) : null,
      rest.some((a) => a.owner && a.owner !== S.me.id) && note,
      h("footer", {}, S.me.host && button(tr("管理 agent…"), () => { close(); go("#/team"); }, { class: "plain" }), h("span", { class: "grow" }), button(tr("取消"), () => close()), go1));
  }, { class: "small" });
}
