// agent：加入、編輯、測試 agent；偵測這台電腦上有哪些 AI 可用；第一次使用的引導。
import { h, fill, api, spaceApi, act, icon, avatar, effortName, modelName, button, ago, brand, dialog, confirmBox, menu, field, modelPicker, select, toggle, empty, toast, command, withHelp } from "./ui.js";
import { S, active, agentOf, callName, catalog, homes, modelsOf, pcName, personOf, providerOf, refresh, rootOf, talkOf, trusted, go, languageRow } from "./app.js";
import { addMyComputer, joinDialog } from "./people.js";
import { askIcon } from "./power.js";
import { accountDialog, accountName, accountOf, accountPicker, accountRows, accountWho, loginCommand, loginOf, withAccount } from "./accounts.js";
import { quotaGroups, quotaLine } from "./quota.js";
import { baseName, firstModel, freeName, homeOf, PRODUCTS, ready } from "./roster.js";
import { tr } from "./words.js";

const PERM_CODEX = {
  read: tr("可以讀檔與執行唯讀的指令，不能改檔案。"),
  edit: tr("指令在 Codex 的沙箱裡執行，只能改工作資料夾，適合大多數情況。"),
  auto: tr("需要超出沙箱時，由 Codex 自己的自動審核決定准不准。"),
};
const PERM = {
  read: [tr("只能看"), tr("可以讀檔與搜尋，不能改檔案。")],
  edit: [tr("可以改檔案"), tr("只能改工作資料夾裡的檔案，適合大多數情況。")],
  auto: [tr("可以改檔案，也能執行指令"), tr("由 Claude Code 或 Codex 自己的自動審核把關，有風險的動作會被擋下。")],
  full: [tr("完全放行"), tr("能執行任何指令、改任何檔案，不會再問你。只在弄壞了也能重來的環境使用。")],
};
const ROLES = [[tr("寫程式"), tr("負責實作與修改程式，完成後自己先跑過測試。")], [tr("檢查"), tr("負責檢查別人的成果：找錯誤、漏洞與沒考慮到的情況，並說明怎麼重現。")], [tr("寫文件"), tr("負責把結果整理成清楚易讀的文件。")], [tr("查資料"), tr("負責查資料並附上來源，不確定的地方要標明。")]];

function provState(p) {
  if (p.installed === null) return h("span", { class: "tag" }, tr("偵測中…"));
  if (!p.installed) return h("span", { class: "tag" }, p.api ? tr("沒有啟動") : tr("沒有安裝"));
  if (p.login === true) return h("span", { class: "tag good" }, icon("check", 13), p.api ? tr("已設定 API key") : tr("可以使用"));
  if (p.login === false) return p.api ? h("span", { class: "tag" }, tr("需要 API key")) : h("span", { class: "tag warn" }, icon("alert", 13), tr("需要登入"));
  return h("span", { class: "tag" }, p.id === "api-ollama" || p.id === "api-lmstudio" ? tr("已啟動") : tr("可以加入"));
}

const redetect = (btn) => act(btn, async () => { await api("POST", "providers/detect", {}); await refresh(); }, tr("偵測完成"));

const tokens = (n) => (n >= 1000 ? Math.round(n / 1000) + "K" : String(n)), HEAVY = 60000;
/** 使用者自己的其他電腦。還不能叫的，說明要先做什麼。 */
const computers = () => api("GET", "live/computers").catch(() => []);
const whichPc = (list, at, pick) => S.me.host && field(tr("在哪一台電腦？"), select([{ value: "", label: tr("這台電腦") }, ...list.map((c) => ({ value: c.id, label: c.name })), { value: "+", label: tr("清單裡沒有的電腦…") }], at, pick));
/** 清單裡沒有的電腦：還沒加入，或加入了但沒歸到使用者名下。picked：歸好之後接著看那一台。 */
const newPc = (close, picked) => {
  const loose = S.people.filter((p) => !p.host && p.agents && p.of !== "");
  return h("div", { class: "stack" }, h("div", { class: "note" }, icon("info"), h("div", { class: "grow stack tight" }, h("span", {}, tr("要先把那台電腦加進來一次。之後它上面的 agent 和開過的對話，都能從這裡選。")),
    h("div", {}, button(tr("加入我的另一台電腦…"), () => { close(); addMyComputer(); }, { class: "tiny primary", icon: "plus", size: 14 })))),
    loose.map((p) => h("div", { class: "note" }, icon("people"), h("div", { class: "grow stack tight" }, h("span", {}, tr("「{0}」已經在團隊裡，但不是列在你的名字底下。它是你自己的電腦嗎？", p.name)),
      h("div", {}, button(tr("是我的電腦"), async (e) => { if (await act(e.currentTarget, () => api("PATCH", "people/" + p.id, { same: "host" }))) { await refresh(); picked(p.id); } }, { class: "tiny" }))))));
};
const notYet = (c) => h("div", { class: "note warn" }, icon("info"), h("div", { class: "grow stack tight" }, c.why === "off" ? tr("「{0}」現在沒有連線。打開那台電腦上的 AgentHub 就會連回來。", c.name)
  : c.why === "old" ? tr("「{0}」上的 AgentHub 要先更新，才能從這裡叫它的 agent。", c.name)
  : [h("span", {}, tr("要先在「{0}」上同意：打開那台的 AgentHub，到「組員」頁按「讓我叫這裡的 agent」。", c.name)), c.cmd && [h("span", {}, tr("那台沒有瀏覽器的話，把這段話貼給上面的 agent：")), command(tr("請執行 {0} talks on，再照它說的問我。", c.cmd))]]));

/** 從開過的對話裡挑一段，回傳那一段或 undefined。source 省略時兩家都列；at 是自己的另一台電腦。 */
export async function talkPicker(source = "", at = "") {
  let pcs = await computers();
  return dialog(tr("選一段對話"), (close) => {
    const list = h("div", { class: "talks" }, h("p", { class: "muted" }, tr("正在找…"))), find = h("input", { type: "search", placeholder: tr("找標題或資料夾"), "aria-label": tr("找標題或資料夾"), autofocus: true, oninput: () => draw() });
    let rows = null;
    const load = () => {
      const c = pcs.find((x) => x.id === at), mine = at;
      rows = null; find.hidden = !!c?.why || at === "+";
      if (at === "+") return fill(list, newPc(close, moved));
      if (c?.why) return fill(list, notYet(c));
      fill(list, h("p", { class: "muted" }, tr("正在找…")));
      api("GET", "live/talks?source=" + source + "&at=" + at).then((r) => { if (mine === at) { rows = r; draw(); } }, (e) => mine === at && fill(list, h("p", { class: "note bad" }, icon("alert"), e.message)));
    };
    const draw = () => {
      if (!rows) return;
      const q = find.value.trim().toLowerCase(), hit = rows.filter((r) => !q || (r.title + " " + r.folder).toLowerCase().includes(q)), folder = (r) => r.folder.split(/[\\/]/).filter(Boolean).pop() || "";
      fill(list, !hit.length ? h("p", { class: "muted" }, rows.length ? tr("沒有符合的對話。") : at ? tr("那台電腦上沒有找到可以接著做的對話。") : tr("這台電腦上沒有找到可以接著做的對話。")) : [hit.some((r) => r.open && !r.agent) && h("p", { class: "note" }, icon("info"), tr("正開著的對話不用關掉。按下去會給你一段話，貼進那個對話就加入了。")), ...hit.slice(0, 60).map((r) => h("button", { type: "button", class: "talk", disabled: !!r.agent, onclick: () => { if (!r.open) return close(r); close(); liveDialog(at); } },
        h("span", { class: "row" }, h("i", { class: "key", style: { "--c": brand(r.source) } }), h("b", { class: "clip grow" }, r.title || tr("（沒有標題）")), r.agent ? h("span", { class: "tag", title: r.agent }, tr("已加入")) : r.open && h("span", { class: "tag warn" }, tr("正開著，加入"))),
        h("small", { class: "clip", title: r.folder }, [folder(r), ago(r.last), tr("約 {0} token", tokens(r.size)), r.account && accountName(r.source, r.account)].filter(Boolean).join("・"))))]);
    };
    const where = h("div"), top = () => fill(where, whichPc(pcs, at, (v) => { at = v; load(); }));
    const moved = async (id) => { pcs = await computers(); at = id; top(); load(); };
    top(); load();
    return h("div", { class: "stack" }, where, find, list, h("footer", {}, button(tr("取消"), () => close())));
  });
}

/** 新增或編輯 agent。talk：接著使用者原本的這一段對話。 */
export function agentDialog(cur, preset, talk) {
  return dialog(cur ? tr("編輯 {0}", callName(cur)) : tr("加入 agent"), (close) => {
    const c = { name: cur ? callName(cur) : "", provider: cur?.provider || preset || "", model: cur?.model || "", effort: cur?.effort || "", role: cur?.role || "", permission: cur?.permission || "edit", config: { ...(cur?.config || {}) }, api_key: "" };
    let named = !!cur;
    const form = h("form");
    const setProvider = (id) => {
      const p = providerOf(id);
      c.config.account = ""; c.config.talk = undefined; talk = null;
      c.provider = id; c.model = firstModel(catalog(p, "")); c.effort = "";
      if (!named) c.name = freeName(baseName(p), cur?.id);
    };
    const from = talk, talk0 = cur && talkOf(cur);
    const far = () => !S.me.host || cur?.owner || talk?.at || "";           // 不在這台電腦上：帳號、設定都是那台的
    const theirs = () => (cur?.owner ? modelsOf(cur) : catalog(providerOf(c.provider), c.config.account));
    if (!cur && c.provider) setProvider(c.provider);
    const follow = (r) => {
      talk = r; c.config.talk = r ? { sid: r.sid, at: r.at } : undefined; c.config.account = r?.account || "";
      const q = catalog(providerOf(c.provider), c.config.account);
      if (r && (r.at || q.models?.some((m) => m.id === r.model))) { c.model = r.model; c.effort = ""; }
      if (!named) c.name = r?.title ? freeName(r.title.split(/[，,。：:；;（(]/)[0].slice(0, 20).trim() || r.title.slice(0, 20), cur?.id) : freeName(baseName(providerOf(c.provider)), cur?.id);
    };
    if (from) { setProvider(from.source); follow(from); }
    const about = (r) => h("div", { class: "note" }, icon("chat"), h("div", { class: "grow stack tight" }, h("b", {}, r.title || tr("（沒有標題）")), far() && h("span", {}, tr("這段對話在「{0}」上，他會在那台電腦上工作。", personOf(far())?.name || "")), h("span", {}, tr("他記得這段對話的所有內容，在原本的資料夾工作：{0}", r.folder)),
      h("span", {}, tr("做的事會寫回同一段對話，在你自己的 Claude Code 或 Codex 打開就看得到。")), r.size > HEAVY && h("span", {}, tr("這段對話約 {0} token，每回合都要重讀，比新的對話花額度。", tokens(r.size))), h("span", {}, tr("放進跟組員共用的任務之前，會先問你。"))));
    const start = () => h("fieldset", { style: { border: 0, padding: 0, margin: 0 } }, h("legend", { style: { "font-weight": 600, "font-size": "14px", "margin-bottom": "5px" } }, tr("他從哪裡開始？")),
      h("div", { class: "stack tight" }, h("div", { class: "radio" }, [[false, tr("新的對話")], [true, tr("接著我原本的一段對話")]].map(([v, label]) => h("label", {}, h("input", { type: "radio", name: "start", checked: !!talk === v, onchange: async () => {
        if (!v) follow(null); else { const r = await talkPicker(c.provider); if (r) follow(r); }
        draw();
      } }), h("span", { class: "grow" }, label)))), talk && [about(talk), h("div", {}, button(tr("換一段"), async () => { const r = await talkPicker(c.provider, talk.at); if (r) { follow(r); draw(); } }, { class: "tiny" }))]));
    async function save(btn, test) {
      const body = !S.me.host ? { name: c.name, model: c.model, effort: c.effort, role: c.role } : { name: c.name, provider: c.provider, model: c.model, effort: c.effort, role: c.role, permission: c.permission, config: c.config };
      if (c.api_key) body.api_key = c.api_key;
      const full = S.me.host && c.permission === "full" && cur?.permission !== "full" && !["demo", "custom", "live"].includes(c.provider) && !c.provider.startsWith("api-");
      if (full && !await confirmBox(tr("讓 {0} 完全放行？", c.name), tr("他能在這台電腦上執行任何指令、刪改任何檔案，而且不會再問你。確定的話請按「我了解，完全放行」。"), tr("我了解，完全放行"), { danger: true })) return;
      const a = await act(btn, () => (cur ? api("PATCH", "agents/" + cur.id, body) : api("POST", "agents", body)));
      if (!a) return;
      const fresh = !cur;
      if (!S.settings.welcomed) await api("POST", "settings", { welcomed: true }).catch(() => {});
      await refresh();
      tests.delete(a.id);
      toast(fresh ? tr("已加入 {0}", a.name) : tr("已儲存"));
      close(a);
      if (test) runTest(a);
    }
    function draw() {
      const p = theirs(), apiKind = p?.api, group = (label, ps) => ps.length ? h("optgroup", { label }, ps.map((x) => h("option", { value: x.id, selected: x.id === c.provider }, x.label + (far() ? "" : x.installed === false ? tr("（{0}）", (x.api ? tr("沒有啟動") : tr("沒有安裝"))) : x.login === false && !x.api ? tr("（需要登入）") : "")))) : null;
      const cli = S.providers.filter((x) => ["claude", "codex", "antigravity"].includes(x.id)), apis = S.providers.filter((x) => x.api), rest = S.providers.filter((x) => !cli.includes(x) && !apis.includes(x) && (cur || x.id !== "live"));
      const all = ["read", "edit", "auto", "full"], most = all.indexOf(cur?.remote?.most || talk?.most), perms = apiKind ? all.slice(0, 2) : all.slice(0, far() ? most + 1 : 4);
      if (far() && most >= 0 && !perms.includes(c.permission)) c.permission = perms.at(-1);
      const key = apiKind && !far() && !["api-ollama", "api-lmstudio"].includes(p.id);
      const picker = p && !["demo", "custom", "live"].includes(p.id) ? modelPicker(p, c.model, c.effort, (v) => Object.assign(c, v), { hint: tr("之後隨時可以改：在這一頁按「編輯」，或在任務裡按輸入框右下角的模型。") }) : null;
      fill(form, !cur && !from && whichPc(S.computers || [], "", (v) => { if (v) { close(); liveDialog(v); } }),
        field(tr("用哪家的 AI"), h("select", { disabled: !!cur, onchange: (e) => { setProvider(e.target.value); draw(); } }, !c.provider && h("option", { value: "" }, tr("請選擇…")), group(tr("這台電腦上的程式"), cli), group(tr("API 與本機模型"), apis), group(tr("其他"), rest)),
          p && (!S.me.host ? "" : p.id === "antigravity" ? tr("依官方文件實作，還沒有在真實帳號上測過。") : far() ? tr("使用那台電腦上登入的帳號與訂閱方案。") : apiKind ? tr("由 AgentHub 提供讀寫檔案與團隊溝通的工具，費用依該公司的 API 計價。") : p.id === "custom" ? tr("任何能從標準輸入讀提示、把答案印出來的指令。沒有對話記憶。") : p.id === "demo" ? tr("照固定劇本演出，不連網、不花額度。") : tr("使用你在這台電腦上登入的帳號與訂閱方案。"))),
        p && [
          ["claude", "codex"].includes(p.id) && S.me.host && (p.installed || far()) && (cur ? cur.config.talk && about({ size: 0, ...cur.config.talk }) : start()),
          p.multi && p.installed && !c.config.talk && !far() && accountPicker(p, c.config.account, (v) => { c.config.account = v; const q = catalog(providerOf(c.provider), v); if (q.barred?.some((m) => m.id === c.model) || !c.model) { c.model = firstModel(q); c.effort = ""; } draw(); }),
          cur && !far() && p.multi && (c.config.account || "") !== (cur.config.account || "") && h("p", { class: "note" }, icon("info"), tr("換帳號後，他在各任務裡會開始新的對話；檔案和任務清單都還在。")),
          !far() && loginOf(p, c.config.account) === false && accountOf(c.config.account) && h("div", { class: "note warn" }, icon("alert"), h("div", { class: "grow stack tight" }, tr("這個帳號還沒有登入。"), h("div", {}, button(tr("登入"), async () => { await accountDialog(p.id, accountOf(c.config.account)); draw(); }, { class: "tiny" })))),
          p.login === false && !apiKind && !c.config.account && !far() && h("div", { class: "note warn" }, icon("alert"), h("div", { class: "grow stack tight" }, tr("需要先登入。在終端機執行下面的指令，完成後按「重新偵測」："), command(loginCommand(p)), h("div", {}, button(tr("重新偵測"), async (e) => { await redetect(e.currentTarget); draw(); }, { class: "tiny" })))),
          p.installed === false && p.install && !far() && h("div", { class: "note" }, icon("info"), h("div", {}, tr("這台電腦上找不到。"), h("a", { href: p.install, target: "_blank", rel: "noopener noreferrer" }, tr("看安裝說明")))),
          field(tr("名稱"), h("input", { value: c.name, maxlength: 30, required: true, oninput: (e) => { c.name = e.target.value; named = true; } }), tr("agent 之間會用這個名稱互相稱呼。")),
          p.id === "api-compatible" && !far() && field(tr("API 網址"), h("input", { value: c.config.base_url || "", placeholder: "https://example.com/v1", oninput: (e) => { c.config.base_url = e.target.value; } })),
          key && field("API key", h("input", { type: "password", autocomplete: "off", placeholder: p.has_key ? tr("已儲存，留空就不變") : tr("貼上 key"), oninput: (e) => { c.api_key = e.target.value.trim(); } }), tr("只存在這台電腦的 AgentHub 資料夾，同一家公司的 agent 共用。")),
          key && h("div", {}, button(tr("讀取可用模型"), async (e) => {
            const list = await act(e.currentTarget, () => api("POST", "providers/models", { provider: p.id, api_key: c.api_key, config: c.config }));
            if (!list) return;
            if (!list.length) return toast(tr("讀不到模型清單，請檢查 key 或網址；也可以直接輸入模型名稱"), "bad");
            p.models = list; if (c.api_key) p.has_key = true; c.model ||= list[0].id; draw(); toast(tr("找到 {0} 個模型", list.length));
          }, { class: "tiny", icon: "refresh", size: 14 })),
          p.id === "custom" && !far() && field(tr("指令"), h("input", { class: "mono", value: c.config.command || "", placeholder: "mytool --model {model}", oninput: (e) => { c.config.command = e.target.value; } }), tr("提示會從標準輸入送進去。{model} 和 {effort} 會換成下面的設定。")),
          p.id === "custom" && field(tr("模型名稱"), h("input", { value: c.model, placeholder: tr("可省略"), oninput: (e) => { c.model = e.target.value; } })),
          picker,
          field(tr("專長與分工"), h("div", { class: "stack tight" }, h("textarea", { rows: 2, value: c.role, placeholder: tr("例如：負責檢查程式的正確性。可省略"), oninput: (e) => { c.role = e.target.value; } }),
            h("div", { class: "row" }, ROLES.map(([n, t]) => button(n, () => { c.role = t; form.querySelector("textarea").value = t; }, { class: "tiny" })))), tr("leader 會參考這段文字來分派工作。"), tr("寫清楚擅長什麼、不要做什麼，leader 會分得更準。例如「負責寫程式，不要改測試」。")),
          !S.me.host || cur?.owner && !talk0 ? h("p", { class: "note" }, icon("info"), tr("他能做到哪裡、在哪個資料夾工作，要在「{0}」上改。", pcName(cur.owner))) : ["demo", "custom", "live"].includes(p.id) ? (p.id === "custom" ? h("p", { class: "note" }, icon("info"), tr("自訂指令能做什麼由它自己決定，AgentHub 無法限制。")) : null)
            : h("fieldset", { style: { border: 0, padding: 0, margin: 0 } }, h("legend", { style: { "font-weight": 600, "font-size": "14px", "margin-bottom": "5px" } }, withHelp(h("span", {}, cur?.spots?.length > 1 ? tr("在這台電腦上的權限") : tr("權限")), [tr("決定他能不能改檔案、執行指令。不確定時先選中間的，不夠用再放寬。"), cur?.spots?.length > 1 && tr("他在其他電腦上能做到哪裡，要在那台改。")].filter(Boolean))), h("div", { class: "radio" }, perms.map((k) => h("label", {}, h("input", { type: "radio", name: "perm", checked: (apiKind && c.permission !== "read" ? "edit" : c.permission) === k, onchange: () => { c.permission = k; } }), h("span", {}, PERM[k][0], h("small", {}, (p.id === "codex" && PERM_CODEX[k]) || PERM[k][1])))))),
          ["claude", "codex"].includes(p.id) && !far() && toggle(tr("載入我自己的 MCP 與外掛設定"), !!c.config.user_mcp, (v) => { c.config.user_mcp = v; }, tr("預設關閉。開啟後每回合會多用一些 token。")),
          ["claude", "codex"].includes(p.id) && !far() && toggle(tr("他可以自己再開 subagent"), !!c.config.subagents, (v) => { c.config.subagents = v; }, tr("預設關閉。subagent 是他臨時分身出去做事的小幫手，會多用額度，做了什麼也不會一一列出來。")),
          p.sandbox === "elevated" && !c.config.account && !far() && toggle(tr("可以執行裝在我個人資料夾的程式，例如 Python"), !!c.config.user_sandbox, (v) => { c.config.user_sandbox = v; }, tr("你的 Codex 用獨立帳號隔離，比較安全，但那個帳號執行不了裝在個人資料夾的程式。開啟後，這個 agent 改用 Codex 的一般沙箱，隔離較弱。")),
          !far() && h("p", { class: "muted small" }, tr("「儲存並測試」會再送一句話給他，確認登入和模型都能用。會花一點點額度，結果顯示在他的卡片上。")),
        ],
        h("footer", {}, button(tr("取消"), () => close()), !far() && button(tr("儲存並測試"), (e) => save(e.currentTarget, true), { disabled: !p }), h("button", { class: "btn primary", disabled: !p }, tr("儲存"))));
    }
    form.onsubmit = (e) => { e.preventDefault(); save(e.submitter, false); };
    draw();
    return form;
  });
}

/** 把使用者自己開的對話加進來：關掉的從清單選；正開著的，複製一段話貼進去。at：對話在自己的另一台電腦上。 */
export async function liveDialog(at = "") {
  let pcs = await computers();
  const texts = {}, box = h("div", { class: "stack" });
  const draw = async (close) => {
    const c = pcs.find((x) => x.id === at), mine = at, add = at === "+";
    if (!c?.why && !add) texts[at] ||= (await act(null, () => api("GET", "live/invite?at=" + at)))?.text;
    if (mine === at) fill(box, whichPc(pcs, at, (v) => { at = v; draw(close); }), add ? newPc(close, async (id) => { pcs = await computers(); at = id; draw(close); }) : c?.why ? notYet(c) : ways(close, c, texts[at] || ""), h("footer", {}, h("button", { type: "button", class: "btn primary", onclick: () => close() }, tr("完成"))));
  };
  const ways = (close, c, text) => [
    c && h("p", { class: "note" }, icon("info"), tr("「{0}」上的 agent 已經列在「我的 agent」。要叫你在那台開過的對話，用下面的方法加入。", c.name)),
    h("h3", {}, tr("已經關掉的對話")), h("p", {}, tr("AgentHub 接著跑它，它記得原本的所有內容。")), h("div", {}, button(tr("選一段對話…"), async () => { const t = await talkPicker("", at); if (t) { close(); agentDialog(null, t.source, t); } }, { class: "primary", icon: "chat" })),
    h("h3", { style: { "margin-top": "8px" } }, tr("正開著的對話")), h("p", {}, c ? tr("複製下面這段話，貼到「{0}」上任何一個 Claude Code 或 Codex 對話，桌面版也可以。它會自己加入，出現在「我的 agent」。", c.name) : tr("複製下面這段話，貼到這台電腦上任何一個 Claude Code 或 Codex 對話，桌面版也可以。它會自己加入，出現在「我的 agent」。")), command(text),
    h("ul", {}, [c ? tr("你和其他 agent 可以在 AgentHub 裡找它做事。") : tr("你和其他 agent 可以在 AgentHub 裡找它做事，它也能請其他 agent 幫忙。"), tr("它在原本的對話裡工作，用原本的權限；AgentHub 管不到它的權限，也算不出它在某個任務花了多少。"), tr("它只能參加只有你看得到的任務，組員不能指揮它。"), tr("關掉那個對話，它就不在了；重新打開後說「繼續等 AgentHub 的工作」。"), pcs.length ? tr("這段話只在上面選的那台電腦有用。") : tr("這段話只在這台電腦有用。要叫自己另一台電腦上的對話，先到「組員」頁按「加入我的另一台電腦或手機」。")].map((x) => h("li", {}, x)))];
  dialog(tr("加入我原本的對話"), (close) => { draw(close); return box; }, { class: "small" });
}

const tests = new Map();        // agent -> 測試中或測完的結果，卡片重畫時還在
let paint = null;               // 「我的 agent」頁開著的時候，重畫卡片
async function runTest(a) {
  tests.set(a.id, null); paint?.(a.id);
  const r = await api("POST", "agents/" + a.id + "/test").catch((e) => ({ ok: false, error: e.message }));
  tests.set(a.id, r);
  if (paint) paint(a.id); else toast(r.ok ? tr("{0} 可以使用", a.name) : tr("{0} 沒有測試成功：{1}", a.name, r.error), r.ok ? "" : "bad");
}
function testBox(a) {
  if (!tests.has(a.id)) return null;
  const r = tests.get(a.id);
  if (!r) return h("p", { class: "note", "aria-live": "polite" }, h("span", { class: "pulse", style: { "margin-top": "8px" } }), tr("測試中：正在送一句話給 {0}，通常需要幾秒到一分鐘…", a.name));
  return (r.ok ? h("p", { class: "note" }, h("span", { style: { color: "var(--good)" } }, icon("check")), tr("可以使用。{0} 花了 {1} 秒回答：{2}", a.name, r.seconds, (r.text || tr("（空白）"))))
    : h("div", { class: "note bad" }, icon("alert"), h("div", { class: "grow stack tight" }, h("b", {}, r.kind === "auth" ? tr("需要登入") : r.kind === "limit" ? tr("用量到上限了") : tr("沒有成功")), h("span", { style: { "overflow-wrap": "anywhere" } }, r.error), r.kind === "auth" && (accountOf(a.config.account) ? h("div", {}, button(tr("登入這個帳號"), () => accountDialog(a.provider, accountOf(a.config.account)), { class: "tiny" })) : loginCommand(providerOf(a.provider)) && command(loginCommand(providerOf(a.provider)))))));
}

/** 這台電腦上沒有、但在自己其他電腦上的 agent。清單由開團隊的那台給，畫面和它那邊的「我的 agent」同一份。 */
async function elsewhere() {
  const out = [];
  for (const t of homes()) {
    const r = await spaceApi(t.id, "GET", "bootstrap").catch(() => null);
    if (r?.me?.trust) out.push({ t, r, pc: (at) => (at === r.me.id ? tr("這台電腦") : at ? r.people.find((p) => p.id === at)?.name || "" : r.me.pc) });
  }
  return out;
}

export function teamView() {
  const page = h("div", { class: "page" });
  let away = [];
  const seek = () => elsewhere().then((r) => { if (JSON.stringify(r) !== JSON.stringify(away)) { away = r; draw(); } });
  const draw = () => {
    if (!trusted()) return fill(page, h("header", {}, h("div", {}, h("h1", {}, tr("我的 agent")))), h("div", { class: "card" }, empty(tr("這台裝置還不能叫你的 agent"), tr("到「{0}」打開 AgentHub，在「組員」頁讓「{1}」叫你的 agent。", S.me.pc, S.me.name))));
    const list = groups(), main = S.providers.filter((p) => ["claude", "codex", "antigravity"].includes(p.id)), more = S.providers.filter((p) => p.api);
    fill(page,
      h("header", {}, h("div", {}, h("h1", {}, tr("我的 agent")), h("p", {}, tr("agent 就是幫你做事的 AI。把不同公司的 AI 加進來，每次開任務時再決定誰參加、誰當 leader。每個任務都是新的對話，他不記得其他任務的內容；要接著做，開新任務時選「接續之前的任務」。")), !S.me.host && h("p", { class: "muted" }, tr("要加入或移除 agent、改他能做到哪裡，到「{0}」上做。", S.me.pc))), S.me.host && button(tr("加入 agent"), () => agentDialog(), { class: "primary", icon: "plus" })),
      (S.computers || []).filter((c) => ["ask", "old"].includes(c.why)).map(notYet),
      list.length ? list.map((g) => h("section", { class: "acctsec" }, h("div", { class: "cardhead" }, h("div", {}, h("h2", {}, g.color && h("i", { class: "key", style: { "--c": g.color } }), g.name), g.who && h("small", {}, g.who)), quotaLine(g.quota)), h("div", { class: "agents" }, g.list.map((a) => (a.from ? farCard(a) : card(a))))))
        : h("section", {}, h("div", { class: "card" }, empty(tr("還沒有 agent"), tr("從下面選一家開始。")))),
      S.me.host && h("section", {}, h("div", { class: "cardhead", style: { "margin-bottom": "10px" } }, withHelp(h("h2", {}, tr("這台電腦上可用的 AI")), [tr("AgentHub 直接用你電腦上已經裝好、登入好的 Claude Code 和 Codex，不會看到你的密碼。"), tr("剛安裝或剛登入，按「重新偵測」。同一家想用第二個帳號，按「加另一個帳號」，額度會分開算。")]), button(tr("重新偵測"), (e) => redetect(e.currentTarget), { class: "tiny", icon: "refresh", size: 14 })), h("div", { class: "providers" }, main.map(provCard))),
      S.me.host && h("section", {}, h("h2", {}, tr("用 API key 或本機模型")), h("div", { class: "card provlist" }, more.map(provRow))),
      S.me.host && h("section", {}, h("h2", {}, tr("其他")), h("div", { class: "card provlist" }, S.providers.filter((p) => ["custom", "demo"].includes(p.id)).map(provRow), liveRow())));
  };

  /** 用的是哪一家的帳號：使用者自己開的對話，看是在 Claude Code 還是 Codex 裡開的。 */
  const madeBy = (a) => (a.provider === "live" && PRODUCTS[a.config?.kind] ? a.config.kind : a.provider);
  /** 照帳號分組。同一個帳號在幾台電腦上登入都是同一組，額度只列一次。 */
  function groups() {
    const out = new Map(), rest = { live: tr("我自己開的對話"), demo: tr("示範用的 agent"), custom: tr("自訂") }, limits = S.limits || [];
    for (const a of active().filter((x) => rootOf(x.owner || "") === "").sort((x, y) => (x.provider === "live") - (y.provider === "live"))) {
      const by = madeBy(a), p = providerOf(by), acc = a.account ?? a.config?.account ?? "", far = acc.startsWith("r:") ? acc.split(":")[1] : "", api = p?.api && tr("用 API key 或本機模型"), key = rest[by] ? by : api ? "api" : by + "|" + acc;
      if (!out.has(key)) {
        const own = !rest[by] && !api;
        out.set(key, { list: [], rank: rest[by] ? 3 + Object.keys(rest).indexOf(by) : api ? 2 : far ? 1 : 0, name: rest[by] || api || (far ? PRODUCTS[by] || p?.label : withAccount(PRODUCTS[by] || p?.label, by, acc)), color: own && brand(by),
          who: own && (far ? (a.remote?.same ? tr("登入在「{0}」", pcName(far)) : tr("登入在「{0}」，讀不到是哪個帳號", pcName(far))) : accountWho(by, acc)), quota: own && quotaGroups(limits, !!far, S).find((g) => g.source === by && g.account === acc) });
      }
      out.get(key).list.push(a);
    }
    for (const { t, r, pc } of away) for (const a of r.agents.filter((x) => !x.archived && !x.config?.only && (!x.owner || x.remote?.on) && (!x.main || x.main === x.id) && (r.people.find((p) => p.id === x.owner)?.of === "" || !x.owner) && !here(x, r) && x.provider !== "demo")) {
      const by = madeBy(a), acc = a.account ?? a.config?.account ?? "", q = r.quota?.find((x) => x.source === by && x.account === acc), at = acc.startsWith("r:") ? acc.split(":")[1] : a.owner || "";
      const who = q ? [q.plan, q.who].filter(Boolean).join("・") : tr("登入在「{0}」", pc(at)), same = q?.who && [...out.values()].find((g) => g.name.startsWith(PRODUCTS[by]) && g.who?.includes(q.who)), key = same ? "" : t.id + by + acc;
      if (!same && !out.has(key)) out.set(key, { list: [], rank: 1, name: PRODUCTS[by] || r.providers.find((p) => p.id === by)?.label || by, color: brand(by), who, quota: quotaGroups(r.limits, !q, r).find((g) => g.source === by && g.account === acc) });
      (same || out.get(key)).list.push({ ...a, from: { t, r, pc } });
    }
    return [...out.values()].sort((a, b) => a.rank - b.rank);
  }
  /** 那份清單上的這一個，就是這台電腦上的哪一個 agent。 */
  const here = (x, r) => { const row = r.agents.find((y) => y.owner === r.me.id && (y.id === x.id || (y.main || y.id) === x.id)); return row && active().find((a) => a.id === row.remote?.rid); };
  /** 這台電腦上的這個 agent，還能在哪幾台工作。 */
  const also = (a) => { for (const { r, pc } of away) { const x = r.agents.find((y) => y.spots?.length > 1 && here(y, r) === a); if (x) return x.spots.map((s) => pc(s.at) + (s.off ? tr("（{0}）", tr("沒有開著")) : "")).join(tr("、")); } return ""; };
  function farCard(a) {
    const { t, r, pc } = a.from, p = r.providers.find((x) => x.id === a.provider), name = callName(a), models = a.remote?.models?.length ? { ...p, models: a.remote.models } : p;
    return h("article", { class: "card agentcard" }, h("div", { class: "row", style: { "flex-wrap": "nowrap", "align-items": "flex-start" } }, avatar(a, "l"), h("div", { class: "grow" }, h("h3", { class: "clip" }, name), h("small", {}, (p?.label || a.provider) + "・" + (p?.company || "")))),
      h("dl", {}, h("dt", {}, tr("電腦")), h("dd", {}, (a.spots || [{ at: a.owner || "" }]).map((s) => pc(s.at) + (s.off ? tr("（{0}）", tr("沒有開著")) : "")).join(tr("、"))), a.config?.talk && [h("dt", {}, tr("接著")), h("dd", {}, a.config.talk.title || tr("（沒有標題）"))], a.provider !== "live" && [h("dt", {}, tr("模型")), h("dd", {}, modelName(models, a.model) + (a.effort ? tr("，思考強度{0}", effortName(a.effort)) : ""))], a.role && [h("dt", {}, tr("專長")), h("dd", {}, a.role)]),
      h("div", { class: "row" }, button(tr("叫他工作"), () => { sessionStorage.callAgent = a.id; location.href = "/t/" + t.id + "/#/new"; }, { class: "tiny" }), h("a", { class: "btn tiny", style: { "text-decoration": "none" }, href: "/t/" + t.id + "/#/team" }, tr("編輯"))));
  }
  const rowsAt = (a) => (a.spots || []).filter((s) => s.id).map((s) => s.at);
  /** 可能是同一個 agent 的：同一家 AI、在不同的電腦上，但認不出是同一個帳號。 */
  const others = (a) => (!a.spots || a.provider === "live" || talkOf(a) ? [] : active().filter((b) => b !== a && b.spots && b.provider === a.provider && !talkOf(b) && !rowsAt(b).some((at) => rowsAt(a).includes(at))));
  function sameDialog(a) {
    const list = others(a);
    let to = list[0].id;
    dialog(tr("{0} 和哪一個是同一個 agent？", callName(a)), (close) => h("form", { class: "stack", onsubmit: async (e) => { e.preventDefault(); if (await act(e.submitter, async () => { await api("POST", "agents/" + a.id + "/same", { to }); await refresh(); return true; }, tr("合成一個了"))) { close(); draw(); } } },
      h("div", { class: "radio" }, list.map((b) => h("label", {}, h("input", { type: "radio", name: "same", checked: b.id === to, onchange: () => { to = b.id; } }), h("span", { class: "grow" }, h("b", {}, callName(b)), h("small", {}, [modelName(modelsOf(b), b.model), rowsAt(b).map(pcName).join(tr("、"))].join("・")))))),
      h("p", { class: "muted" }, tr("之後名字、模型和專長只設定一次，每台電腦都一樣。現在不一樣的，照這台電腦上的。")),
      h("footer", {}, button(tr("取消"), () => close()), h("button", { class: "btn primary" }, tr("合成一個")))), { class: "small" });
  }
  /** 他可以在哪幾台電腦工作；權限和這台不一樣的另外寫。 */
  const where = (a) => a.spots.map((s) => { const row = agentOf(s.id), more = [s.off && tr("沒有開著"), row && row !== a && row.permission !== a.permission && PERM[row.permission][0]].filter(Boolean); return pcName(s.at) + (more.length ? tr("（{0}）", more.join(tr("、"))) : ""); }).join(tr("、"));

  function card(a) {
    const p = modelsOf(a), bad = ready(a, homeOf(a)), pcs = S.computers?.length > 0 && a.spots, more = !pcs && also(a), testing = tests.has(a.id) && !tests.get(a.id);
    return h("article", { class: "card agentcard", data: { a: a.id } }, h("div", { class: "row", style: { "flex-wrap": "nowrap", "align-items": "flex-start" } }, avatar(a, "l"), h("div", { class: "grow" }, h("h3", { class: "clip" }, callName(a)), h("small", {}, (p?.label || a.provider) + "・" + (p?.company || ""))),
      S.me.host && h("button", { type: "button", class: "bare", "aria-label": tr("{0} 的選項", a.name), "aria-haspopup": "menu", onclick: (e) => menu(e.currentTarget, [
        { label: tr("編輯"), icon: "edit", onclick: () => agentDialog(a) },
        !a.owner && { label: tr("複製一個"), note: tr("同樣設定，另取名稱"), icon: "copy", onclick: () => copy(a) },
        others(a).length > 0 && { label: tr("和另一台電腦上的是同一個…"), icon: "chip", onclick: () => sameDialog(a) },
        rowsAt(a).length > 1 && { label: tr("分開成不同的 agent"), note: tr("每台電腦各自設定"), icon: "chip", onclick: () => act(null, async () => { await api("POST", "agents/" + a.id + "/same", { to: "" }); await refresh(); draw(); return true; }, tr("分開了")) }, null,
        { label: tr("移除"), icon: "trash", danger: true, onclick: async () => {
          if (await confirmBox(tr("移除 {0}？", callName(a)), (rowsAt(a).length > 1 ? tr("在「{0}」上都會移除。", rowsAt(a).map(pcName).join(tr("、"))) : "") + tr("他不會再出現在新任務裡。過去的對話、檔案與用量都會保留。"), tr("移除"), { danger: true })) act(null, async () => { await api("DELETE", "agents/" + a.id); await refresh(); draw(); }, tr("已移除"));
        } }]) }, icon("dots"))),
      h("dl", {}, (pcs || more) && [h("dt", {}, tr("電腦")), h("dd", {}, pcs ? where(a) : more)], a.provider === "live" ? [h("dt", {}, tr("資料夾")), h("dd", {}, a.config.folder || "—"), h("dt", {}, tr("模型")), h("dd", {}, tr("照那個對話原本的設定，權限也是"))] : [a.config.talk && [h("dt", {}, tr("接著")), h("dd", {}, a.config.talk.title || tr("（沒有標題）"))], h("dt", {}, tr("模型")), h("dd", {}, modelName(p, a.model) + (a.effort ? tr("，思考強度{0}", effortName(a.effort)) : ""))], !["demo", "custom", "live"].includes(a.provider) && [h("dt", {}, tr("權限")), h("dd", {}, PERM[a.permission][0])], a.role && [h("dt", {}, tr("專長")), h("dd", {}, a.role)]),
      bad ? h("p", { class: "status bad" }, icon("alert", 15), bad) : a.provider === "live" && h("p", { class: "status" }, icon("check", 15), tr("在等工作")), testBox(a),
      h("div", { class: "row" }, !S.me.host && button(tr("叫他工作"), () => { sessionStorage.callAgent = a.id; go("#/new"); }, { class: "tiny" }), button(tr("編輯"), () => agentDialog(a), { class: "tiny" }), S.me.host && !a.owner && button(testing ? tr("測試中…") : tr("測試連線"), () => runTest(a), { class: "tiny", disabled: testing, title: tr("送一句話給他，確認能用。會花一點點額度。") })));
  }

  async function copy(a) {
    let n = 2; while (S.agents.some((x) => !x.archived && x.name === a.name + " " + n)) n++;
    const b = await act(null, () => api("POST", "agents", { name: a.name + " " + n, provider: a.provider, model: a.model, effort: a.effort, role: a.role, permission: a.permission, config: { ...a.config, talk: undefined } }));
    if (b) { await refresh(); draw(); agentDialog(b); }
  }

  const dropKey = (p) => p.has_key && button(tr("刪除 key"), async () => { if (await confirmBox(tr("刪除 {0} 的 API key？", p.label), tr("用這家公司的 agent 會無法工作，直到你再填一次。"), tr("刪除"), { danger: true })) act(null, async () => { await api("DELETE", "secrets/" + p.id); await refresh(); draw(); }, tr("已刪除")); }, { class: "tiny" });
  const liveRow = () => h("div", {}, h("div", { class: "grow" }, h("b", {}, tr("你自己開的對話")), h("small", {}, tr("讓你在終端機或編輯器裡開的 Claude Code、Codex 也一起工作"))), button(tr("加入"), () => liveDialog(), { class: "tiny", icon: "plus", size: 14, aria: tr("加入你自己開的對話") }));

  const provRow = (p) => h("div", {}, h("div", { class: "grow" }, h("b", {}, p.label), h("small", {}, { custom: tr("任何能讀提示、印出答案的指令"), demo: tr("照劇本演出，免費") }[p.id] || (p.company === p.label ? tr("一個 key 使用多家模型") : p.company))),
    provState(p), dropKey(p), button(tr("新增"), () => agentDialog(null, p.id), { class: "tiny", icon: "plus", size: 14, aria: tr("加入 {0}", p.label) }));

  function provCard(p) {
    const off = p.installed === false, cmd = p.login === false && !p.api && loginCommand(p);
    return h("div", { class: "card prov" }, h("div", { class: "stack tight" }, h("div", { class: "row", style: { "justify-content": "space-between" } }, h("b", {}, p.label), provState(p)),
      h("small", { style: { "overflow-wrap": "anywhere" } }, [p.company !== p.label && p.company, p.version && tr("版本 {0}", p.version), p.detail && !off && p.login !== false && p.detail].filter(Boolean).join("・")),
      p.id === "antigravity" && h("small", {}, tr("依官方文件實作，還沒有在真實帳號上測過。")), cmd && [h("small", {}, tr("在終端機執行：")), command(cmd)], accountRows(p, draw)),
    h("div", { class: "row" }, off && p.install ? h("a", { class: "btn tiny", style: { "text-decoration": "none" }, href: p.install, target: "_blank", rel: "noopener noreferrer" }, tr("安裝說明")) : button(tr("加入 agent"), () => agentDialog(null, p.id), { class: "tiny", icon: "plus", size: 14, aria: tr("加入 {0} agent", p.label) }),
      p.multi && p.installed && button(tr("加另一個帳號"), async () => { await accountDialog(p.id); draw(); }, { class: "tiny", aria: tr("加另一個 {0} 帳號", p.label) })));
  }
  draw(); seek();
  paint = (id) => { draw(); page.querySelector('[data-a="' + id + '"] .note')?.scrollIntoView({ block: "center" }); };
  return { el: page, title: tr("我的 agent"), on: (e) => { if (e.t === "boot") { draw(); seek(); } }, close: () => { paint = null; } };
}

export function welcomeView() {
  const page = h("div", { class: "page narrow" }), off = new Set(), ask = askIcon();
  let own = false;              // 選了「開始自己的任務」
  const draw = () => {
    const main = S.providers.filter((p) => ["claude", "codex", "antigravity"].includes(p.id)), wait = main.some((p) => p.installed === null);
    const found = main.filter((p) => p.installed), on = found.filter((p) => !off.has(p.id) && !(p.login === false));
    const way = (ic, title, text, onclick, extra) => h("button", { type: "button", class: "card way", onclick, ...extra }, icon(ic, 26), h("b", {}, title), h("small", {}, text));
    fill(page, h("header", {}, h("div", {}, h("h1", {}, tr("你要做什麼？")), h("p", {}, tr("AgentHub 讓不同公司的 AI 一起工作，用量算在同一張表裡。")))),
      h("div", { class: "ways" }, way("plus", tr("開始自己的任務"), tr("用這台電腦上的 AI"), () => { own = !own; draw(); page.querySelector(".way").focus(); }, { "aria-expanded": String(own) }), way("people", tr("加入別人的任務"), tr("有人傳邀請給你"), () => joinDialog(), { "aria-haspopup": "dialog" })),
      own && h("section", { class: "card stack" }, h("div", { class: "cardhead", style: { margin: 0 } }, h("h2", {}, wait ? tr("正在找這台電腦上的 AI…") : found.length ? tr("在這台電腦上找到") : tr("這台電腦上還沒有找到 AI 程式")), !wait && button(tr("重新偵測"), (e) => redetect(e.currentTarget), { class: "tiny", icon: "refresh", size: 14 })),
        main.filter((p) => p.installed !== false).map((p) => h("div", { class: "stack tight" }, h("label", { class: "row" }, h("input", { type: "checkbox", checked: !off.has(p.id) && p.login !== false && p.installed, disabled: !p.installed || p.login === false, onchange: (e) => { if (e.target.checked) off.delete(p.id); else off.add(p.id); draw(); } }),
          h("b", {}, p.label), provState(p), h("small", {}, [p.company, p.version && tr("版本 {0}", p.version)].filter(Boolean).join("・"))), p.login === false && [h("small", {}, tr("在終端機執行這行來登入，完成後按「重新偵測」：")), command(loginCommand(p))])),
        !wait && !found.length && main.filter((p) => p.install).map((p) => h("div", { class: "row" }, h("b", {}, p.label), h("small", { class: "grow" }, p.company), h("a", { class: "btn tiny", style: { "text-decoration": "none" }, href: p.install, target: "_blank", rel: "noopener noreferrer" }, tr("安裝說明")))),
        h("div", { class: "row" }, found.length > 0 && button(on.length ? tr("用這 {0} 個 agent 開始", on.length) : tr("請先勾選"), (e) => create(e.currentTarget, on), { class: "primary", disabled: !on.length }), button(tr("自己設定"), () => go("#/team"), { title: tr("也能加入 Gemini、DeepSeek、Grok、OpenRouter 的 API，或 Ollama、LM Studio 的本機模型") }))),
      h("section", { class: "card row" }, h("div", { class: "grow", style: { "flex-basis": "240px" } }, h("b", {}, tr("想先看看怎麼運作？")), h("p", { class: "muted" }, tr("三個示範 agent 會照劇本合作一次。不連網，也不花任何額度。"))), button(tr("用示範 agent 試試看"), (e) => demo(e.currentTarget))),
      ask, languageRow());
  };
  async function create(btn, ps) {
    const ok = await act(btn, async () => {
      for (const p of ps) { await api("POST", "agents", { name: PRODUCTS[p.id], provider: p.id, model: firstModel(catalog(p, "")) }); }
      await api("POST", "settings", { welcomed: true }); await refresh(); return true;
    });
    if (ok) go("#/new");
  }
  async function demo(btn) {
    const ok = await act(btn, async () => {
      for (const n of [tr("小林"), tr("小陳"), tr("小安")]) await api("POST", "agents", { name: n, provider: "demo", model: "demo" });
      await api("POST", "settings", { welcomed: true }); await refresh();
      sessionStorage.newDraft ||= tr("整理一份週報：一個 agent 整理重點，另一個負責檢查。"); return true;
    });
    if (ok) go("#/new");
  }
  draw();
  return { el: page, title: tr("開始使用"), on: (e) => { if (e.t === "boot") draw(); } };
}
