// 用量：總量、每家公司、每個模型、每段對話、每個 agent、每台電腦。
import { h, s, fill, refill, api, act, money, num, ago, SPACE, day, clock, button, segments, SPANS, lastSpan, select, empty, agentColor, brand, icon, withHelp } from "./ui.js";
import { S, go, refresh, sourceName } from "./app.js";
import { agentDialog, liveDialog } from "./team.js";
import { accountName, withAccount } from "./accounts.js";
import { hostName, scopeLine } from "./hosts.js";
import { quotaCards, quotaGroups, quotaTitle } from "./quota.js";
import { LANG, tr } from "./words.js";

// 顏色跟著來源固定，篩選或排名改變時不會換色
const FIXED = ["claude", "codex", "antigravity", "api-openai", "api-gemini", "api-deepseek", "api-xai"];
const srcColor = (x) => (x === "api-openai" ? "color-mix(in srgb, var(--b-openai) 60%, var(--ink))" : brand(x) || "var(--muted)");     // Codex 與 OpenAI API 同一家，用深淺分開
const METRICS = {
  cost: { label: tr("約當費用"), get: (r) => r.cost, fmt: money, axis: (v) => "$" + (v >= 1000 ? num(v) : +v.toFixed(2)) },
  out: { label: tr("輸出 token"), get: (r) => r.out, fmt: num, axis: num },
  all: { label: tr("全部 token"), get: (r) => r.inp + r.cr + r.cw + r.out, fmt: num, axis: num },
};
const EXPLAIN = {
  [tr("約當費用")]: [tr("把 token 依官方 API 牌價換算成美元，方便比較不同公司的模型。"), tr("你用的是訂閱方案的話，不會真的扣這筆錢；真正的上限看「我的訂閱額度」。")],
  [tr("輸出 token")]: [tr("AI 寫出來的字數，包含看不到的思考。單價最高，通常決定大部分的費用。"), tr("token 是 AI 計算文字的單位，一個中文字大約 1 到 2 個。")],
  [tr("輸入 token")]: [tr("AI 讀進去的內容。每次回應都會把整段對話重讀一次，所以對話越長，這個數字長得越快。"), tr("讀過的部分會「快取」，只收約一成的價錢，所以快取的比例越高越省。")],
  [tr("對話數")]: [tr("這段時間有用到的對話數，和 AI 總共回應了幾次。"), tr("一段對話就是一個 agent 從開始到清掉記憶之間的內容。")],
};
const total = METRICS.all.get, unpriced = (r) => r.unpriced === r.calls, modelsOf = (r) => (r.models || "").split(",").map((x) => x.replace(/^claude-/, "")).join(tr("、"));
// 每段對話可以怎麼排：val 是比較用的值，沒有值（null）的不管哪個方向都排最後；way 是 [預設方向, 反過來] 的說法
const HIGH = [tr("由高到低"), tr("由低到高")], NEW = [tr("由新到舊"), tr("由舊到新")], AZ = [tr("A 到 Z"), tr("Z 到 A")];
const SORTS = {
  cost: { label: tr("約當費用"), val: (r) => (unpriced(r) ? null : r.cost), way: HIGH },
  last: { label: tr("最後使用"), val: (r) => r.last, way: NEW },
  first: { label: tr("開始時間"), val: (r) => r.first ?? r.last, way: NEW },
  all: { label: tr("全部 token"), val: total, way: HIGH },
  out: { label: tr("輸出 token"), val: (r) => r.out, way: HIGH },
  name: { label: tr("名稱"), val: (r) => sessionName(r), way: AZ },
  model: { label: tr("模型"), val: (r) => modelsOf(r) || null, way: AZ },
  source: { label: tr("公司"), val: (r) => sourceName(r.source), way: AZ },
};
const words = new Intl.Collator(LANG, { numeric: true, sensitivity: "base" });
/** 文字由 A 到 Z、數字由大到小；back 是反過來。一樣大時維持原本的順序（費用高的在前）。 */
function sorted(rows, val, back) {
  return rows.map((r) => [val(r), r]).sort(([a], [b]) => (a === null || b === null ? (a === null) - (b === null) : (typeof a === "string" ? words.compare(a, b) : b - a) * (back ? -1 : 1))).map((x) => x[1]);
}
/** 可以按的表格標題。cur 是目前的 {key, back}，pick(key, back) 換排序。 */
function headers(cols, cur, pick) {
  return h("thead", {}, h("tr", {}, cols.map((c) => {
    const on = cur.key === c.key, up = on && (c.text ? !cur.back : cur.back);
    return h("th", { class: c.text ? "" : "n", "aria-sort": on ? (up ? "ascending" : "descending") : null },
      h("button", { type: "button", class: "sort" + (on ? " on" : "") + (up ? " up" : ""), title: tr("依{0}排序{1}", c.label, (on ? tr("（再按一次反過來）") : "")), onclick: () => pick(c.key, on && !cur.back) }, h("span", {}, c.label), icon("down", 14)));
  })));
}
function sessionOwner(r) {
  const a = r.agent_id && S.agents.find((x) => x.id === r.agent_id), m = r.mission_id && S.missions.find((x) => x.id === r.mission_id);
  return { a, m, away: r.mission_id?.startsWith("t:") && S.teams.find((t) => t.id === r.mission_id.slice(2)) };
}
function sessionName(r) {
  const { a, m, away } = sessionOwner(r);
  return a ? a.name + (m ? tr("（{0}）", m.title) : away ? tr("（{0} 的團隊）", away.team) : "") : r.title || tr("未命名的對話");
}
const local = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");

const PICK = -1, date = (k) => new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8, 10))), md = (k) => Number(k.slice(5, 7)) + "/" + Number(k.slice(8, 10));

export function usageView() {
  const today = local(new Date()), week = new Date(); week.setDate(week.getDate() - 6);
  const st = { days: lastSpan(localStorage.usageDays), from: localStorage.usageFrom || local(week), to: localStorage.usageTo || today, source: "", metric: localStorage.usageMetric || "cost", sort: SORTS[localStorage.usageSort] ? localStorage.usageSort : "cost", back: localStorage.usageSortBack === "1" };
  const tables = {};     // 「看數字」的表格各自的排序
  const talks = { here: {}, far: {} };        // 還接得回去的對話：這台電腦上的、自己其他電腦上的
  let d = null, closed = false, wait = null, asked = 0;
  const oneDay = () => st.days === 1 || (st.days === PICK && st.from === st.to);
  const day1 = (k, label) => { const e = h("input", { type: "date", value: st[k], max: today, "aria-label": label, onchange: () => {
    if (!e.value) { e.value = st[k]; return; }
    st[k] = e.value; st.at = 0;
    if (st.from > st.to) st[k === "from" ? "to" : "from"] = e.value;            // 開始比結束晚：另一個跟著移過來
    first.value = st.from; last.value = st.to; localStorage.usageFrom = st.from; localStorage.usageTo = st.to; load();
  } }); return e; };
  const first = day1("from", tr("從哪一天")), last = day1("to", tr("到哪一天")), dates = h("div", { class: "row dates", hidden: st.days !== PICK }, h("label", {}, tr("從"), first), h("label", {}, tr("到"), last), h("small", {}, tr("頭尾兩天都算")));
  const body = h("div", { class: "stack", style: { gap: "26px" } }, h("p", { class: "muted" }, tr("正在整理用量…")));
  const scanned = h("small"), srcPick = h("span"), scope = h("div");
  const page = h("div", { class: "page" },
    h("header", {}, h("div", {}, h("h1", {}, tr("用量")), h("p", {}, tr("所有 Claude Code 與 Codex 的對話都算，不只是在 AgentHub 裡用的。"))),
      h("div", { class: "row" }, scanned, button(tr("重新整理"), (e) => act(e.currentTarget, async () => { await api("POST", "usage/scan"); await load(); }), { icon: "refresh" }))),
    h("div", { class: "row" }, segments([...SPANS, { value: PICK, label: tr("自選日期") }], st.days, (v) => { st.days = v; st.at = 0; localStorage.usageDays = v; dates.hidden = v !== PICK; load(); }, tr("時間範圍")),
      segments(Object.entries(METRICS).map(([k, v]) => ({ value: k, label: v.label })), st.metric, (v) => { st.metric = v; localStorage.usageMetric = v; draw(); }, tr("比較項目")), srcPick),
    dates, scope, body);

  async function load() {
    const n = ++asked, when = st.days === PICK ? "from=" + st.from + "&to=" + st.to : "days=" + st.days;
    try {
      const r = await api("GET", "usage?" + when + (st.source ? "&source=" + st.source : ""));
      if (n !== asked) return;            // 又換了範圍：晚到的舊結果不要蓋掉新的
      d = r;
    } catch (e) { if (!closed && n === asked) fill(body, h("p", {}, e.message)); return; }
    if (!closed) draw();
    if (S.me.host && !SPACE) lookUp();
  }

  /** 哪些對話叫得動：這台電腦上的，加上自己其他電腦上同意過的。 */
  async function lookUp() {
    const pcs = await api("GET", "live/computers").catch(() => []);
    for (const at of ["", ...pcs.filter((c) => !c.why).map((c) => c.id)]) api("GET", "live/talks?at=" + at).then((r) => { for (const x of r) talks[at ? "far" : "here"][x.source + ":" + x.sid] = x; if (!closed) draw(); }, () => {});
  }

  /** 叫這段對話來工作：加成 agent，接著開新任務。 */
  function call(r) {
    const t = talks[r.host ? "far" : "here"][r.id], a = t?.agent && S.agents.find((x) => x.name === t.agent && !x.archived), link = (label, fn, title) => h("button", { type: "button", class: "link", title, onclick: fn }, label);
    const start = (id) => { sessionStorage.callAgent = id; go("#/new"); };
    if (!t || t.agent && !a) return null;
    return a ? link(tr("叫他工作"), () => start(a.id), tr("開一個新任務，由 {0} 來做", a.name)) : t.open ? link(tr("正開著，加入"), () => liveDialog(t.at), tr("這段對話正開著，要在那邊貼一段話加入"))
      : link(tr("叫他工作"), async () => { const b = await agentDialog(null, t.source, t); if (b) { await refresh(); start(b.id); } }, tr("把這段對話加成 agent，再開新任務給他"));
  }

  function draw() {
    if (!d) return;
    const M = METRICS[st.metric], t = d.total, input = (t.inp || 0) + (t.cr || 0) + (t.cw || 0);
    scanned.textContent = d.last_scan ? tr("更新於 {0}", ago(d.last_scan)) : tr("正在讀取紀錄…");
    refill(scope, scopeLine(d.scope || d.hosts.map((x) => ({ host: x.id })), load, d.files));
    if (!st.source) st.known = d.sources.map((x) => x.id);
    fill(srcPick, (st.known || []).length > 1 && select([{ value: "", label: tr("所有來源") }, ...st.known.map((x) => ({ value: x, label: sourceName(x) }))], st.source, (v) => { st.source = v; load(); }, { "aria-label": tr("來源"), style: { width: "auto" } }));
    const open = new Set([...body.querySelectorAll("details[open]")].map((x) => x.dataset.k)), side = Object.fromEntries([...body.querySelectorAll(".tablewrap[data-k]")].map((x) => [x.dataset.k, [x.scrollLeft, x.scrollTop]]));
    refill(body,
      gauges(),
      !t.calls ? h("div", { class: "card" }, empty(tr("這段時間沒有用量"), d.last_scan ? tr("換個時間範圍看看。如果是在別台電腦上用的，按上面的「加入其他電腦」。") : tr("第一次讀取紀錄需要幾秒鐘。"))) : [
        h("div", { class: "kpis" }, kpi(tr("約當費用"), money(t.cost), tr("依官方 API 牌價換算")), kpi(tr("輸出 token"), num(t.out), tr("其中思考 {0}", num(t.rsn))),
          kpi(tr("輸入 token"), num(input), tr("{0}% 來自快取", (input ? Math.round(t.cr / input * 100) : 0))), kpi(tr("對話數"), num(t.sessions), tr("共 {0} 次模型回應", num(t.calls)))),
        h("section", { class: "card" }, h("div", { class: "cardhead" }, h("h2", {}, (st.days === 1 ? tr("今天每小時的") : oneDay() ? tr("{0} 每小時的", md(st.from)) : tr("每天的")) + M.label), legend()), chart(M), seriesTable(M, open)),
        h("div", { class: "split" },
          h("section", { class: "card" }, withHelp(h("h2", {}, tr("各家用量")), tr("表格裡的「其中子代理」，是 Claude Code 自己另外叫出來幫忙的小幫手用掉的，已經包含在總數裡。")), bars(d.sources, M, (r) => sourceName(r.id), (r) => srcColor(r.id)), table(open, "sources", d.sources, [[tr("來源"), (r) => sourceName(r.id)]], [[tr("其中子代理"), (r) => money(r.subcost), (r) => r.subcost]])),
          h("section", { class: "card" }, h("h2", {}, tr("各模型用量")), bars(d.models, M, (r) => r.id || tr("未知"), (r) => srcColor(r.source)), table(open, "models", d.models, [[tr("模型"), (r) => r.id || tr("未知")]]))),
        accounts(M, open),
        d.members.length ? h("section", { class: "card" }, withHelp(h("h2", {}, tr("AgentHub agent")), tr("只算在 AgentHub 任務裡的用量。你自己直接開 Claude Code 或 Codex 用掉的，在下面「每段對話」裡。")), bars(d.members, M, (r) => r.name, (r) => agentColor(r)), table(open, "members", d.members, [["agent", (r) => r.name], [tr("來源"), (r) => sourceName(r.provider)]], [[tr("最後使用"), (r) => day(r.last) + " " + clock(r.last), (r) => r.last]])) : null,
        sessions(),
        d.hosts.length > 1 ? h("section", { class: "card" }, h("h2", {}, tr("各台電腦")), bars(d.hosts, M, (r) => hostName(r.id), () => "var(--ink)"), table(open, "hosts", d.hosts, [[tr("電腦"), (r) => hostName(r.id)]])) : null,
        t.unpriced ? h("p", { class: "note" }, icon("info"), h("span", {}, tr("有 {0} 次回應的模型沒有牌價，只計入 token，沒有算進費用。可以到", num(t.unpriced)), h("a", { href: "#/settings" }, tr("設定")), tr("填入價格。"))) : null,
        h("small", {}, tr("約當費用是把 token 依官方 API 牌價換算的金額，方便不同公司之間比較。訂閱方案不會真的扣這筆錢。同一則回應在紀錄檔裡重複出現時只算一次。")),
      ]);
    for (const x of body.querySelectorAll("details")) if (open.has(x.dataset.k)) x.open = true;
    for (const x of body.querySelectorAll(".tablewrap[data-k]")) [x.scrollLeft, x.scrollTop] = side[x.dataset.k] || [0, 0];
    const roll = body.querySelector(".chart .roll"); if (roll) roll.scrollLeft = roll.scrollWidth - roll.clientWidth - (st.at || 0);      // 先停在最近的日子，重畫時留在原本看的地方
  }

  /** 只有加過額外帳號時才出現；只列分得出帳號的來源。 */
  function accounts(M, open) {
    const rows = d.accounts.filter((r) => r.account || accountName(r.source, ""));
    if (!rows.some((r) => r.account) && !S.accounts.length) return null;
    const name = (r) => sourceName(r.source) + "・" + (accountName(r.source, r.account) || tr("本機帳號"));
    return rows.length ? h("section", { class: "card" }, h("h2", {}, tr("各帳號用量")), bars(rows, M, name, (r) => srcColor(r.source)), table(open, "accounts", rows, [[tr("帳號"), name]])) : null;
  }

  const kpi = (label, v, sub) => h("div", { class: "kpi" }, withHelp(h("span", { class: "muted" }, label), EXPLAIN[label]), h("b", { class: "num" }, v), h("small", {}, sub));
  const legend = () => d.sources.length > 1 && h("div", { class: "legend" }, d.sources.map((x) => h("span", {}, h("i", { style: { "--c": srcColor(x.id) } }), sourceName(x.id))));

  function gauges() {
    const groups = quotaGroups(d.limits);
    return groups.length ? h("section", {}, quotaTitle(h("h2", {}, tr("我的訂閱額度"))), h("p", { class: "muted", style: { margin: "0 0 10px" } }, tr("這台電腦上登入的帳號。數字直接向各家讀取，在 AgentHub 之外用掉的也算在內。{0}", (S.people.length > 1 ? tr("組員的額度在「組員」頁。") : ""))), quotaCards(groups)) : null;
  }

  // ---- 堆疊長條圖 ----
  function buckets() {
    const by = {}, keys = [];
    for (const r of d.series) (by[r.d] ||= {})[r.s] = r;
    const now = new Date();
    if (oneDay()) for (let i = 0; i < 24; i++) keys.push((st.days === 1 ? local(now) : st.from) + " " + String(i).padStart(2, "0"));
    else if (st.days === PICK) for (const t = date(st.from); local(t) <= st.to; t.setDate(t.getDate() + 1)) keys.push(local(t));
    else for (let i = st.days - 1; i >= 0; i--) keys.push(local(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)));
    const old = keys[0].slice(0, 4) !== today.slice(0, 4), name = (k) => (oneDay() ? tr("{0} 時", k.slice(11)) : (old ? k.slice(0, 4) + "/" : "") + md(k));      // 有去年的就寫出年份
    return { by, keys, name, wide: old && !oneDay() };
  }

  function chart(M) {
    const { by, keys, name, wide } = buckets(), srcs = [...d.sources].sort((a, b) => FIXED.indexOf(a.id) - FIXED.indexOf(b.id)).map((x) => x.id);
    const W = Math.max(320, Math.min(1060, body.clientWidth - 42 || 900)), H = 230, L = 52, B = 26, T = 10, ph = H - B - T;
    // 一直是一天一格。天數太多、一格會太窄時，圖比畫面寬，左右捲著看，左邊的刻度不動
    const slot = matchMedia("(pointer: coarse)").matches ? 8 : 5, long = (W - L - 4) / keys.length < slot, pw = long ? keys.length * slot : W - L - 4, X = long ? 0 : L;
    const totals = keys.map((k) => srcs.reduce((a, x) => a + (by[k]?.[x] ? M.get(by[k][x]) : 0), 0)), max = Math.max(...totals, 1e-9);
    const mag = 10 ** Math.floor(Math.log10(max)), step = [1, 2, 2.5, 5, 10].map((x) => x * mag / 2).find((x) => max / x <= 4) || mag * 5, top = Math.ceil(max / step) * step;
    const y = (v) => T + ph - v / top * ph, bw = pw / keys.length, w = Math.min(24, Math.max(2, bw * 0.66));
    const tip = h("div", { class: "tip", hidden: true }), box = h("div", { class: "chart" + (long ? " long" : "") });
    const roll = long && h("div", { class: "roll", tabindex: "0", role: "group", "aria-label": tr("左右捲動看其他日期"), onscroll: () => { st.at = roll.scrollWidth - roll.clientWidth - roll.scrollLeft; tip.hidden = true; } });
    const show = (i) => {
      const k = keys[i], rows = srcs.filter((x) => by[k]?.[x]);
      fill(tip, h("b", {}, name(k)), rows.length ? rows.map((x) => h("div", {}, h("span", {}, h("i", { class: "key", style: { "--c": srcColor(x) } }), sourceName(x)), h("span", { class: "num" }, M.fmt(M.get(by[k][x]))))) : tr("沒有用量"),
        rows.length > 1 && h("div", {}, h("span", {}, tr("合計")), h("span", { class: "num" }, M.fmt(totals[i]))));
      tip.hidden = false;
      const x = long ? L + bw * (i + 0.5) - roll.scrollLeft : (L + bw * (i + 0.5)) * box.clientWidth / W;
      tip.style.left = Math.max(0, Math.min(x + 14 + tip.offsetWidth > box.clientWidth ? x - tip.offsetWidth - 14 : x + 14, box.clientWidth - tip.offsetWidth)) + "px";
      tip.style.top = "8px";
    };
    const every = Math.ceil(keys.length / Math.max(2, Math.floor(pw / (wide ? 88 : 64)))), size = (w) => ({ viewBox: "0 0 " + w + " " + H, ...(long ? { style: "width:" + w + "px;height:" + H + "px" } : {}) });
    const axis = long && s("svg", { ...size(L), "aria-hidden": "true" }), end = X + pw;
    const svg = s("svg", { ...size(long ? pw : W), role: "img", "aria-label": tr("{0}的長條圖，下方有完整數字", M.label) });
    for (let v = 0; v <= top + 1e-9; v += step) {
      svg.append(s("line", { x1: X, x2: end, y1: y(v), y2: y(v), class: v ? "grid" : "base" }));
      (axis || svg).append(s("text", { x: L - 8, y: y(v) + 4, "text-anchor": "end" }, M.axis(v)));
    }
    keys.forEach((k, i) => {
      const x = X + bw * i + (bw - w) / 2, back = keys.length - 1 - i;
      let at = 0;
      const parts = srcs.filter((q) => by[k]?.[q] && M.get(by[k][q]) > 0);
      parts.forEach((q, j) => {
        const v = M.get(by[k][q]), y1 = y(at + v), last = j === parts.length - 1, hh = Math.max(1, y(at) - y1 - (j ? 2 : 0)), yy = y1, r = last ? Math.min(4, w / 2, hh) : 0;
        svg.append(s("path", { d: `M${x} ${yy + hh}V${yy + r}Q${x} ${yy} ${x + r} ${yy}H${x + w - r}Q${x + w} ${yy} ${x + w} ${yy + r}V${yy + hh}Z`, style: "fill:" + srcColor(q) }));
        at += v;
      });
      if ((oneDay() ? i : back) % every === 0 && !(long && back && i * bw < 34)) svg.append(s("text", { x: long && !back ? end : X + bw * (i + 0.5), y: H - 7, "text-anchor": long && !back ? "end" : "middle" }, oneDay() ? k.slice(11) : name(k)));
      svg.append(s("rect", { class: "hit", x: X + bw * i, y: T, width: bw, height: ph, onmouseenter: () => show(i), onmouseleave: () => { tip.hidden = true; } }));
    });
    if (!long) { box.append(svg, tip); return box; }
    roll.append(svg); box.append(axis, roll, tip);
    return [box, h("small", { class: "muted" }, tr("左右捲動看其他日期"))];
  }

  function seriesTable(M, open) {
    const { by, keys, name } = buckets(), srcs = d.sources.map((x) => x.id);
    return h("details", { data: { k: "series" } }, h("summary", { class: "muted" }, tr("看數字")), h("div", { class: "tablewrap tall", data: { k: "series" } }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, oneDay() ? tr("時間") : tr("日期")), srcs.map((x) => h("th", { class: "n" }, sourceName(x))))),
      h("tbody", {}, [...keys].reverse().filter((k) => by[k]).map((k) => h("tr", {}, h("td", {}, name(k)), srcs.map((x) => h("td", { class: "n" }, by[k][x] ? M.fmt(M.get(by[k][x])) : "—"))))))));
  }

  function bars(rows, M, name, col) {
    const list = [...rows].sort((a, b) => M.get(b) - M.get(a)), top = list.slice(0, 8), max = Math.max(...list.map(M.get), 1e-9), rest = list.slice(8);
    return h("div", { class: "bars" }, top.map((r) => [h("span", { class: "clip", title: name(r) }, name(r)), h("span", {}, h("span", { class: "bar", style: { display: "block", width: Math.max(0.5, M.get(r) / max * 100) + "%", "--c": col(r) } })), h("span", { class: "num" }, M.fmt(M.get(r)))]),
      rest.length ? [h("span", { class: "muted" }, tr("其他 {0} 項", rest.length)), h("span"), h("span", { class: "num" }, M.fmt(rest.reduce((a, r) => a + M.get(r), 0)))] : null);
  }

  function table(open, key, rows, first, extra = []) {
    const n = (label, show, val) => ({ key: label, label, show, val });
    const cols = [...first.map(([label, show]) => ({ key: label, label, show, val: show, text: true })), n(tr("回應"), (r) => num(r.calls), (r) => r.calls), n(tr("新輸入"), (r) => num(r.inp + r.cw), (r) => r.inp + r.cw), n(tr("快取輸入"), (r) => num(r.cr), (r) => r.cr), n(tr("輸出"), (r) => num(r.out), (r) => r.out),
      n(tr("約當費用"), (r) => (unpriced(r) ? tr("沒有牌價") : money(r.cost)), SORTS.cost.val), ...extra.map((x) => n(...x))];
    const cur = tables[key] ||= { key: tr("約當費用"), back: false }, list = sorted(rows, cols.find((c) => c.key === cur.key).val, cur.back);
    return h("details", { data: { k: key }, style: { "margin-top": "12px" } }, h("summary", { class: "muted" }, tr("看數字")), h("div", { class: "tablewrap", data: { k: key } }, h("table", {}, headers(cols, cur, (k, back) => { tables[key] = { key: k, back }; draw(); }),
      h("tbody", {}, list.map((r) => h("tr", {}, cols.map((c) => h("td", { class: c.text ? "t" : "n" }, c.show(r)))))))));
  }

  let shown = 12;
  function sortBy(key, back) {
    Object.assign(st, { sort: key, back: !!back });
    localStorage.usageSort = key; localStorage.usageSortBack = back ? "1" : "";
    draw();
  }
  function sessions() {
    const by = SORTS[st.sort], rows = sorted(d.sessions, by.val, st.back), time = st.sort === "first" ? "first" : "last";
    const cols = [{ key: "name", label: tr("對話"), text: true }, { key: "model", label: tr("模型"), text: true }, { key: "out", label: tr("輸出") }, { key: "all", label: tr("全部 token") }, { key: "cost", label: tr("約當費用") }, { key: time, label: SORTS[time].label }];
    return h("section", { class: "card" }, h("div", { class: "cardhead" }, withHelp(h("h2", {}, tr("每段對話（每個 agent）")), [tr("一列是一段對話。同一個 agent 開了新對話，就會是另一列。"), tr("按表格的標題，或用右邊的「排序」選單，可以依費用、時間、token、名稱等排列；再按一次會反過來。"), tr("「叫他工作」只有這台電腦上、紀錄還在的對話才有。別台電腦的對話，要在那台電腦的 AgentHub 裡叫。")], tr("每段對話")),
      rows.length > 1 && h("div", { class: "row sorter" }, h("label", { class: "row" }, h("span", { class: "muted" }, tr("排序")), select(Object.entries(SORTS).map(([k, v]) => ({ value: k, label: v.label })), st.sort, (k) => sortBy(k), { style: { width: "auto" } })),
        button(by.way[st.back ? 1 : 0], () => sortBy(st.sort, !st.back), { icon: "updown", title: tr("反過來排") }))),
    h("div", { class: "tablewrap", data: { k: "sessions" } }, h("table", {}, headers(cols, { key: st.sort, back: st.back }, sortBy),
      h("tbody", {}, rows.slice(0, shown).map((r) => {
        const { m } = sessionOwner(r), title = sessionName(r), folder = (r.cwd || "").split(/[\\/]/).filter(Boolean).pop(), at = r[time] ?? r.last;
        return h("tr", {}, h("td", { style: { "min-width": "220px", "max-width": "380px" } }, h("div", { class: "row", style: { "flex-wrap": "nowrap", "align-items": "flex-start" } }, h("i", { class: "key", title: sourceName(r.source), style: { "--c": srcColor(r.source), flex: "none", "margin-top": "7px", "margin-right": 0 } }),
          h("div", { class: "grow" }, m ? h("a", { href: "#/m/" + m.id }, title) : h("span", { style: { "overflow-wrap": "anywhere" } }, title), h("small", { class: "clip", style: { display: "block" }, title: r.cwd }, [withAccount(sourceName(r.source), r.source, r.account), folder, r.host && hostName(r.host)].filter(Boolean).join("・")), call(r)))),
        h("td", {}, h("small", {}, modelsOf(r).split(tr("、")).map((x, i) => [i > 0 && tr("、"), h("span", { class: "nobr" }, x)]))), h("td", { class: "n" }, num(r.out)), h("td", { class: "n" }, num(total(r))), h("td", { class: "n" }, unpriced(r) ? "—" : money(r.cost)), h("td", { class: "n" }, day(at) + " " + clock(at)));
      })))), rows.length > shown && h("div", { class: "row", style: { "margin-top": "10px" } }, button(tr("顯示更多"), () => { shown += 24; draw(); }, { class: "tiny" }), h("small", {}, tr("先列 {0} 段，共 {1} 段", shown, rows.length))));
  }

  let width = 0;
  const watch = new ResizeObserver(() => { if (Math.abs(body.clientWidth - width) > 30) { width = body.clientWidth; draw(); } });
  watch.observe(body);
  load();
  return { el: page, title: tr("用量"), close: () => { closed = true; watch.disconnect(); clearTimeout(wait); }, on: (e) => {
    if (["usage", "boot", "reconnect", "hosts"].includes(e.t) && !wait) wait = setTimeout(() => { wait = null; if (!body.contains(document.activeElement) || !document.activeElement.matches("select") || !d) load(); }, 2500);
  } };
}
