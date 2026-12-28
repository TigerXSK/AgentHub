// 訂閱額度：誰的、哪個帳號、用了多少、什麼時候重置。側欄、用量頁和組員頁都用這一份。
import { SPACE, h, act, ago, brand, icon, localApi, meter, until, withHelp } from "./ui.js";
import { S, drawSide, ownerName, sourceName, winName } from "./app.js";
import { accountName, accountsOf } from "./accounts.js";
import { tr } from "./words.js";

/** 自己這台電腦的額度。在別人的團隊裡時另外向自己的 AgentHub 要；直接用瀏覽器加入的人沒有，除非這是主人自己的手機。 */
const home = () => (S.me.host || S.me.trust && !SPACE ? S : S.home);
/** 這台電腦上登入的帳號。程式更新後還沒重新啟動時，伺服器不會給 quota，先從供應商清單列出來。 */
const mine = (from = home()) => from?.quota || (S.me.host ? S.providers.filter((p) => p.multi && p.installed).flatMap((p) => [{ source: p.id, account: "", login: p.login }, ...accountsOf(p.id).map((a) => ({ source: p.id, account: a.id, login: a.login }))]) : []);
const over = (l) => Boolean(l.resets && l.resets < Date.now() / 1000);
const FREE = ["demo", "live", "api-ollama", "api-lmstudio"];
/** 這個 agent 花的是什麼：percent 訂閱額度、money 按量付費、tokens 讀不到額度、free 不用錢。只有按量付費的才談金額。 */
export const pays = (a) => (FREE.includes(a.provider) ? "free" : a.gauge?.by || a.remote?.meter || "money");
const label = (source, account, from = home()) => { const n = accountName(source, account, from?.accounts); return sourceName(source).replace(" Code", "") + (n ? "・" + n : ""); };

/** 一個帳號一組。everyone：連組員的一起列（每組寫明是誰的，同一個帳號只列一次）；否則只列自己電腦上的。from：額度從哪裡讀來的。 */
export function quotaGroups(limits, everyone, from = home()) {
  const out = everyone ? [] : mine(from).map((q) => ({ ...q, list: [] }));
  // 同一個帳號在兩台電腦上登入：先列原本那一份，另一台的併進來
  const first = (l) => (l.same === "*" ? "" : l.same), dup = (l) => Boolean(l.same) && first(l) !== l.account;
  for (const l of [...limits].sort((a, b) => dup(a) - dup(b))) {
    const owner = l.account.startsWith("r:") ? l.account.split(":")[1] : "";
    if (owner && !everyone) continue;
    const old = dup(l) && out.find((x) => x.source === l.source && x.account === first(l));
    if (old) { if (!old.also.includes(owner)) old.also.push(owner); continue; }
    let g = out.find((x) => x.source === l.source && x.account === l.account);
    if (!g) {
      if (over(l)) continue;
      out.push(g = { source: l.source, account: l.account, owner, ts: l.ts, ok: true, list: [], also: [] });
    }
    g.list.push({ ...l, expired: over(l) });
  }
  for (const g of out) {
    g.name = everyone ? tr("{0}的 ", ownerName(g.owner || "")) + (S.me.host && !g.owner ? label(g.source, g.account) : sourceName(g.source).replace(" Code", "")) : label(g.source, g.account, from);
    if (g.also?.length) g.who = tr("{0}也用這個帳號，額度是同一份", g.also.map(ownerName).join(tr("、")));
    g.list.sort((a, b) => parseInt(a.win) - parseInt(b.win));
    // 沒有數字時說明原因，不要整個消失
    g.why = g.list.some((l) => !l.expired) ? "" : g.login === false ? tr("還沒有登入") : !from?.quota && !everyone ? tr("重新啟動 AgentHub 後就能讀到") : !g.ts ? tr("正在讀取…") : g.ok ? "" : tr("沒有讀到，稍後會再試");
  }
  return out;
}
const used = (l) => Math.round(l.used) + "%";
const bar = (g, l) => meter(l.used / 100, { warn: S.settings.limit_warn / 100, color: brand(l.source), label: tr("{0} {1}額度已用", g.name, winName(l.win)) });

const QUOTA = [tr("你付月費的方案，各家都有使用上限。這裡是目前用掉的比例，在 AgentHub 之外用掉的也算在內。"), tr("「每 5 小時」和「每週」是兩個分開的上限，時間到就各自歸零。任何一個用完，就要等它重置；停下來的 agent 會在重置後自動接著做。"), tr("開著這個畫面時每分鐘讀一次，有 agent 在工作時每 30 秒一次，也可以按右邊的箭頭馬上讀。讀取不花 token；對方不給讀時會自動放慢。"), tr("快用完時，AgentHub 會先停下 agent，留一些給你自己用。比例可以在「設定」調整。")];
/** 馬上重讀。離開一陣子再回到這個畫面時，也會自己讀一次。 */
export const readNow = (source) => localApi("POST", "usage/quota", source ? { now: true, source } : {});
const newest = () => Math.max(0, ...mine().map((q) => q.ts || 0));
export const stale = () => S.me.host && S.restarts && Date.now() / 1000 - newest() > 60;
const WARN = () => home()?.settings || S.settings;
/** 最接近上限的那一個。 */
const tight = (list) => list.filter((l) => !l.expired).sort((a, b) => b.used / (b.line || 100) - a.used / (a.line || 100))[0];
const whole = (list) => list.map((l) => winName(l.win) + " " + (l.expired ? tr("已重置") : tr("已用 {0}", used(l)) + (l.resets ? tr("（{0}）", until(l.resets)) : ""))).join("\n");
/** 側欄左下角的小方塊：只列自己所有 AI 帳號的額度。平常一個帳號一行，按箭頭才展開。 */
export function quotaBox() {
  if (!home()) return null;
  const groups = quotaGroups(home().limits || []), open = localStorage.quotaOpen === "1", { limit_warn: warn, limit_stop: stop } = WARN();
  if (!groups.length) return null;
  const flip = () => { localStorage.quotaOpen = open ? "0" : "1"; drawSide(); side()?.focus(); }, side = () => document.querySelector(".quota .flip");
  const line = (g) => {
    const l = tight(g.list), hot = l && l.used >= warn;
    return h("span", { class: "acct" + (hot ? " hot" : ""), title: g.why || whole(g.list) }, h("span", { class: "row who" }, h("i", { class: "key", style: { "--c": brand(g.source) } }), h("b", {}, g.name), l && bar(g, l), h("span", { class: "num" }, l ? used(l) : g.why ? "—" : tr("已重置"))),
      hot && h("small", {}, l.used >= stop ? tr("{0}額度到停止線了，{1}", winName(l.win), l.resets ? until(l.resets) : tr("等重置")) : tr("{0}額度快用完了，到 {1}% 會停", winName(l.win), stop)));
  };
  const full = (g) => h("span", { class: "acct" }, h("span", { class: "row who", title: g.who || null }, h("i", { class: "key", style: { "--c": brand(g.source) } }), h("b", { title: g.name }, g.name), g.who && h("small", { class: "clip", title: g.who }, g.who)),
    g.why ? h("small", {}, g.why) : g.list.map((l) => h("span", { title: tr("{0}的數字", ago(l.ts)) },
      h("span", { class: "row" }, h("span", { class: "clip", title: l.resets ? until(l.resets) : null }, winName(l.win) + (l.expired ? "" : l.resets ? "・" + until(l.resets) : "")), h("b", { class: "num" }, l.expired ? tr("已重置") : tr("已用 {0}", used(l)))),
      !l.expired && bar(g, l))));
  return h("div", { class: "quota" + (open ? "" : " folded") },
    h("div", { class: "head" }, h("div", { class: "row" }, withHelp(h("b", {}, tr("我的訂閱額度")), QUOTA), h("button", { type: "button", class: "bare flip", "aria-expanded": String(open), "aria-label": open ? tr("收起訂閱額度") : tr("展開訂閱額度"), title: open ? tr("收起") : tr("展開，看每個上限和重置時間"), onclick: flip }, icon(open ? "down" : "right", 15))),
      open && h("div", { class: "row fresh" }, h("small", { class: "grow" }, newest() ? tr("{0}更新", ago(newest())) : tr("這台電腦登入的帳號")),
        h("button", { type: "button", class: "bare", "aria-label": tr("重新讀取訂閱額度"), title: tr("重新讀取（不花 token）"), onclick: (e) => act(e.currentTarget, readNow) }, icon("refresh", 14)))),
    h("a", { href: S.me.host ? "#/usage" : SPACE ? "/#/usage" : "#/team", "aria-label": tr("看訂閱額度與用量") }, groups.map(open ? full : line)));
}

/** 一個帳號的額度排成一行，放在「我的 agent」頁那個帳號的名字旁邊。 */
export const quotaLine = (g) => g && (g.why ? h("small", { class: "muted" }, g.why) : h("div", { class: "qline" }, g.list.filter((l) => !l.expired).map((l) => h("span", { title: l.resets ? until(l.resets) : null }, h("small", {}, winName(l.win)), bar(g, l), h("small", { class: "num" }, tr("已用 {0}", used(l)))))));
/** 任務用到的訂閱額度（mission_view 的 quota）：最接近停止線的那一個，給標題列用。 */
export const taskTight = (quota) => tight((quota || []).flatMap((g) => g.rows.filter((l) => !over(l)).map((l) => ({ ...l, source: g.source }))));
/** 右側面板最上面：這個任務用到哪些帳號，各個上限用了多少、什麼時候重置。同一個帳號只列一次。 */
export function taskQuota(quota, nameOf) {
  return (quota || []).map((g) => {
    const base = sourceName(g.source).replace(" Code", ""), mineToo = (g.owner || "") === S.me.id;
    const name = S.me.host && !g.owner ? label(g.source, g.account) : mineToo ? tr("我的 {0}", base) : tr("{0}的 {1}", ownerName(g.owner), base);
    const rows = g.rows.filter((l) => !over(l)).sort((a, b) => parseInt(a.win) - parseInt(b.win)), who = g.agents.map(nameOf).join(tr("、"));
    return h("div", { class: "acct" }, h("div", { class: "row who" }, h("i", { class: "key", style: { "--c": brand(g.source) } }), h("b", { class: "clip" }, name), who !== name && h("small", { class: "clip", title: who }, who)),
      rows.length ? rows.map((l) => h("div", { title: tr("{0}的數字", ago(l.ts)) + (l.line < 100 ? "\n" + tr("用到 {0}% 就停", l.line) : "") }, h("div", { class: "row" }, h("span", { class: "clip" }, winName(l.win) + (l.resets ? "・" + until(l.resets) : "")), h("b", { class: "num" }, used(l))),
        meter(l.used / l.line, { warn: Math.max(.5, (l.line - 10) / l.line), color: brand(g.source), label: tr("{0} {1}額度已用", name, winName(l.win)) }),
        l.used >= l.line - 10 && h("small", { class: "hot" }, l.used >= l.line ? tr("到 {0}% 的停止線了", l.line) : tr("到 {0}% 會停", l.line)))) : h("small", {}, tr("剛重置，下次讀取後更新")));
  });
}

/** 這幾個 agent 的帳號，目前最高用到幾 %；只管某個模型的上限不算。讀不到是 null。 */
export function usedNow(agents) {
  const n = agents.flatMap((a) => (S.limits || []).filter((l) => l.source === a.provider && l.account === (a.account ?? a.config?.account ?? "") && !over(l) && !l.win.includes(":")).map((l) => l.used));
  return n.length ? Math.max(...n) : null;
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
