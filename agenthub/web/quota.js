// 訂閱額度：誰的、哪個帳號、用了多少、什麼時候重置。側欄、用量頁和組員頁都用這一份。
import { h, act, ago, api, brand, icon, meter, until, withHelp } from "./ui.js";
import { S, ownerName, sourceName, winName } from "./app.js";
import { accountName, accountsOf } from "./accounts.js";
import { tr } from "./words.js";

/** 這台電腦上登入的帳號。程式更新後還沒重新啟動時，伺服器不會給 quota，先從供應商清單列出來。 */
const mine = () => S.quota || S.providers.filter((p) => p.multi && p.installed).flatMap((p) => [{ source: p.id, account: "", login: p.login }, ...accountsOf(p.id).map((a) => ({ source: p.id, account: a.id, login: a.login }))]);
const over = (l) => Boolean(l.resets && l.resets < Date.now() / 1000);

/** 一個帳號一組。everyone：連組員的一起列（每組寫明是誰的）；否則只列這台電腦的。 */
export function quotaGroups(limits, everyone = !S.me.host) {
  const out = S.me.host && !everyone ? mine().map((q) => ({ ...q, list: [] })) : [];
  for (const l of limits) {
    const owner = l.account.startsWith("r:") ? l.account.split(":")[1] : "";
    if (owner && !everyone) continue;
    let g = out.find((x) => x.source === l.source && x.account === l.account);
    if (!g) {
      if (over(l)) continue;
      out.push(g = { source: l.source, account: l.account, owner, ts: l.ts, ok: true, list: [] });
    }
    g.list.push({ ...l, expired: over(l) });
  }
  for (const g of out) {
    const base = sourceName(g.source).replace(" Code", ""), acc = S.me.host && !g.owner ? accountName(g.source, g.account) : "";
    g.name = (everyone ? tr("{0}的 ", ownerName(g.owner || "")) : "") + base + (acc ? "・" + acc : "");
    g.list.sort((a, b) => a.win - b.win);
    // 沒有數字時說明原因，不要整個消失
    g.why = g.list.some((l) => !l.expired) ? "" : g.login === false ? tr("還沒有登入") : !S.quota && !everyone ? tr("重新啟動 AgentHub 後就能讀到") : !g.ts ? tr("正在讀取…") : g.ok ? "" : tr("沒有讀到，稍後會再試");
  }
  return out;
}
const used = (l) => Math.round(l.used) + "%";
const bar = (g, l) => meter(l.used / 100, { warn: S.settings.limit_warn / 100, color: brand(l.source), label: tr("{0} {1}額度已用", g.name, winName(l.win)) });

const QUOTA = [tr("你付月費的方案，各家都有使用上限。這裡是目前用掉的比例，在 AgentHub 之外用掉的也算在內。"), tr("「每 5 小時」和「每週」是兩個分開的上限，時間到就各自歸零。任何一個用完，就要等它重置；停下來的 agent 會在重置後自動接著做。"), tr("開著這個畫面時每分鐘讀一次，有 agent 在工作時每 30 秒一次，也可以按右邊的箭頭馬上讀。讀取不花 token；對方不給讀時會自動放慢。"), tr("快用完時，AgentHub 會先停下 agent，留一些給你自己用。比例可以在「設定」調整。")];
/** 馬上重讀。離開一陣子再回到這個畫面時，也會自己讀一次。 */
export const readNow = () => api("POST", "usage/quota", {});
const newest = () => Math.max(0, ...mine().map((q) => q.ts || 0));
export const stale = () => S.me.host && S.restarts && Date.now() / 1000 - newest() > 60;
/** 側欄左下角的小方塊。 */
export function quotaBox() {
  const groups = quotaGroups(S.limits);
  if (!groups.length) return null;
  return h("div", { class: "quota" },
    h("div", { class: "head" }, withHelp(h("b", {}, S.me.host ? tr("我的訂閱額度") : tr("大家的訂閱額度")), QUOTA), h("div", { class: "row fresh" }, h("small", { class: "grow" }, S.me.host ? newest() ? tr("{0}更新", ago(newest())) : tr("這台電腦登入的帳號") : tr("組員提供的帳號")),
      S.me.host && h("button", { type: "button", class: "bare", "aria-label": tr("重新讀取訂閱額度"), title: tr("重新讀取（不花 token）"), onclick: (e) => act(e.currentTarget, readNow) }, icon("refresh", 14)))),
    h("a", { href: S.me.host ? "#/usage" : "#/people", "aria-label": tr("看訂閱額度與用量") }, groups.map((g) => h("span", { class: "acct" },
      h("span", { class: "row who", title: g.who || null }, h("i", { class: "key", style: { "--c": brand(g.source) } }), h("b", { title: g.name }, g.name), g.who && h("small", { class: "clip", title: g.who }, g.who)),
      g.why ? h("small", {}, g.why) : g.list.map((l) => h("span", { title: tr("{0}的數字", ago(l.ts)) },
        h("span", { class: "row" }, h("span", { class: "clip", title: l.resets ? until(l.resets) : null }, winName(l.win) + (l.expired ? "" : l.resets ? "・" + until(l.resets) : "")), h("b", { class: "num" }, l.expired ? tr("已重置") : tr("已用 {0}", used(l)))),
        !l.expired && bar(g, l)))))));
}

export const quotaTitle = (el) => withHelp(el, QUOTA);
/** 用量頁和組員頁的大卡片，一個帳號一張。 */
export function quotaCards(groups) {
  return h("div", { class: "gauges" }, groups.map((g) => {
    const top = Math.max(0, ...g.list.filter((l) => !l.expired).map((l) => l.used)), lv = top >= S.settings.limit_stop ? ["bad", tr("已到停止線")] : top >= S.settings.limit_warn ? ["warn", tr("偏高")] : null;
    const old = Math.min(...g.list.map((l) => l.ts));
    return h("div", { class: "card gauge" },
      h("div", { class: "row" }, h("div", { class: "grow" }, h("div", {}, h("i", { class: "key", style: { "--c": brand(g.source) } }), h("strong", {}, g.name)), g.who && h("small", { class: "clip", title: g.who }, g.who)), lv && h("span", { class: "tag " + lv[0] }, icon("alert", 13), lv[1])),
      g.why ? h("p", { class: "muted" }, g.why + (g.why === tr("沒有讀到，稍後會再試") ? tr("。用 API 金鑰登入的帳號沒有訂閱額度。") : "")) : [
        h("div", { class: "wins" }, g.list.map((l) => h("div", {}, h("div", { class: "row" }, h("span", {}, winName(l.win)), h("small", {}, l.expired ? "" : l.resets ? until(l.resets) : "")),
          l.expired ? [h("b", {}, tr("已重置")), h("small", {}, tr("下次讀取後更新"))] : [h("b", {}, h("small", {}, tr("已用 ")), h("span", { class: "num" }, used(l))), bar(g, l)]))),
        h("small", {}, tr("{0}的數字", ago(old)))]);
  }));
}
