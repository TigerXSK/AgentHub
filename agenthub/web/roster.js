// 找人來做：已經有的 agent 直接勾；這台電腦上可以用、還沒加過的 AI 也列在同一張清單，勾了就一次加好。
import { h, api, act, avatar, brand, button, dialog, icon, modelName, refill, select } from "./ui.js";
import { S, active, agentOf, callName, catalog, go, mainOf, modelsOf, onPc, online, ownerName, pcName, providerOf, refresh, shared, trusted } from "./app.js";
import { accountName, accountOf, accountsOf, loginOf, withAccount } from "./accounts.js";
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

/** 還不能工作的原因；可以就回傳空字串。at：要他在自己的哪一台電腦上工作。 */
export function ready(a, at = a.owner || "") {
  if (a.spots && at !== (a.owner || "")) {
    const s = a.spots.find((x) => x.at === at), row = agentOf(s?.id);
    return !s || s.off ? tr("{0} 的電腦離線中", pcName(at)) : row ? ready(row) : "";
  }
  if (a.owner) return !online(a.owner) ? tr("{0} 的電腦離線中", ownerName(a.owner)) : a.remote?.why || "";
  if (a.away) return a.away;
  const p = providerOf(a.provider);
  if (!p || p.installed === null) return "";
  if (!p.installed) return tr("{0} 沒有安裝或沒有啟動", p.label);
  const acc = a.config?.account || "";
  if (loginOf(p, acc) === false) return withAccount(p.label, p.id, acc) + (p.api ? tr(" 還沒有設定 API key") : tr(" 尚未登入"));
  if (catalog(p, acc).barred?.some((m) => m.id === a.model)) return tr("這個帳號不能用 {0}，請換一個模型", modelName(p, a.model));
  return "";
}

/** 他在自己的哪台電腦工作。want 是想要的那台；不能用就選這台、再來是其他開著的。別人的 agent 只會在別人的電腦上。 */
export function homeOf(a, want) {
  const own = a.owner || "", ok = (at) => a.spots.some((s) => s.at === at && !s.off);
  return !a.spots ? own : want !== undefined && ok(want) ? want : ok(own) ? own : a.spots.find((s) => !s.off)?.at ?? own;
}
/** 選他在哪台電腦工作。 */
export const placePick = (a, at, pick) => select(a.spots.map((s) => ({ value: s.at, label: pcName(s.at) + (s.off ? tr("（沒有開著）") : ""), disabled: s.off })), at, pick, { class: "place", "aria-label": tr("{0} 在哪台電腦工作", callName(a)), data: { p: a.id } });

/** 這台電腦上可以用、但還沒有 agent 的 AI。一家有好幾個帳號時分開列。 */
export function spare() {
  if (!S.me.host) return [];
  const used = (p, acc) => active().some((a) => (a.spots ? a.spots.some((s) => !s.at) : !a.owner) && a.provider === p.id && (a.account ?? a.config?.account ?? "") === acc);
  return S.providers.filter((p) => p.installed && p.login !== false && !["demo", "custom", "live"].includes(p.id) && (!p.api || p.models?.length)).flatMap((p) => ["", ...accountsOf(p.id).filter((a) => a.login).map((a) => a.id)].filter((acc) => !used(p, acc)).map((acc) => ({ p: catalog(p, acc), acc })));
}
export const spareNote = ({ p, acc }) => [accountName(p.id, acc) || p.label, (acc ? accountOf(acc) : p)?.plan, modelName(p, firstModel(p))].filter(Boolean).join("・");
export const makeAgent = ({ p, acc }) => api("POST", "agents", { name: freeName(baseName(p)), provider: p.id, model: firstModel(p), effort: "", permission: "edit", config: acc ? { account: acc } : {} });
export const spareIcon = ({ p }) => avatar({ id: p.id, name: baseName(p), provider: p.id, color: brand(p.id) }, "s");

/** 加入 agent。have：已經在裡面的 agent 代號。save(代號們, {代號: 在哪台電腦}) 做完才關。 */
export function addDialog({ have, note, save }) {
  const rest = demosLast(active().filter((a) => !have.map(mainOf).includes(a.id))), more = spare(), on = new Set(), extra = new Set(), at = {};
  return dialog(tr("加入 agent"), (close) => {
    const go1 = h("button", { class: "btn primary" }), sync = () => { const n = on.size + extra.size; go1.disabled = !n; refill(go1, n ? tr("加入 {0} 個", n) : tr("加入 agent")); };
    const row = (set, key, img, name, sub, tag) => h("label", { class: "addrow" }, h("input", { type: "checkbox", onchange: (e) => { if (e.target.checked) set.add(key); else set.delete(key); sync(); } }), img, h("span", { class: "grow" }, h("b", { class: "clip" }, name), h("small", { class: "clip", title: sub }, sub)), tag);
    const place = (a) => at[a.id] ?? homeOf(a);
    const line = (a) => row(on, a.id, avatar(a, "s"), callName(a), [a.spots ? !(a.spots.length > 1) && a.owner && onPc(a.owner) : shared() && !(trusted() && !a.owner) && tr("{0}的", ownerName(a.owner)), providerOf(a.provider)?.label, !a.owner && accountName(a.provider, a.config?.account), a.provider !== "demo" && modelName(modelsOf(a), a.model)].filter(Boolean).join("・"), a.spots?.length > 1 && placePick(a, place(a), (v) => { at[a.id] = v; }));
    const real = rest.filter((a) => a.provider !== "demo"), demo = rest.filter((a) => a.provider === "demo");
    sync();
    return h("form", { onsubmit: async (e) => {
      e.preventDefault();
      if (await act(go1, async () => {
        const ids = [...on];
        for (const x of extra) { ids.push((await makeAgent(x)).id); await refresh(); }
        await save(ids, Object.fromEntries([...on].map((i) => agentOf(i)).filter((a) => a?.spots && place(a) !== (a.owner || "")).map((a) => [a.id, place(a)])));
        return true;
      }, tr("已加入"))) close(true);
    } },
      real.length ? h("div", { class: "stack tight" }, real.map(line)) : null,
      more.length ? h("div", { class: "stack tight" }, h("h3", {}, tr("這台電腦上可以用，還沒加過")), more.map((x) => row(extra, x, spareIcon(x), baseName(x.p), spareNote(x)))) : null,
      !real.length && !more.length && h("p", { class: "note" }, icon("info"), S.me.host ? tr("這台電腦上能用的 AI 都已經在這裡了。要用另一家或另一個帳號，請到「我的 agent」加入。") : tr("沒有其他 agent 可以加。請開任務的人或組員提供他們的 agent。")),
      demo.length ? h("details", {}, h("summary", { class: "muted" }, tr("示範用的 agent")), h("div", { class: "stack tight" }, demo.map(line))) : null,
      rest.some((a) => a.owner && a.owner !== S.me.id && !a.spots) && note,
      h("footer", {}, S.me.host && button(tr("管理 agent…"), () => { close(); go("#/team"); }, { class: "plain" }), h("span", { class: "grow" }), button(tr("取消"), () => close()), go1));
  }, { class: "small" });
}
