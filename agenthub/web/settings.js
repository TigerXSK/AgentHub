// 設定：通知、保護線、共用規則、其他電腦、價格、資料夾。改了就存。
import { h, fill, api, act, icon, ago, button, confirmBox, field, toggle, toast, pickFolder } from "./ui.js";
import { S, languagePicker, themePicker } from "./app.js";
import { findHosts } from "./hosts.js";
import { autostart, iconToggle, restart, shutdown, update } from "./power.js";
import { AUTO, LANG, MISSING, tr } from "./words.js";

export function settingsView() {
  const page = h("div", { class: "page narrow" }), hostBox = h("div", { class: "stack" }), priceBox = h("div", { class: "stack" });
  const save = (body, btn) => act(btn, async () => { await api("POST", "settings", body); Object.assign(S.settings, body); return true; }, tr("已儲存"));
  const number = (key, label, hint, min, max) => field(label, h("input", { type: "number", min, max, value: S.settings[key], onchange: (e) => {
    const v = Number(e.target.value);
    if (e.target.value === "" || v < min || v > max) { e.target.value = S.settings[key]; return toast(tr("請填 {0} 到 {1} 之間的數字", min, max), "bad"); }
    save({ [key]: v });
  } }), hint);

  // ---- 其他電腦 ----
  let aliases = [];
  const drawHosts = () => {
    const hosts = S.settings.hosts || [];
    const alias = h("input", { list: "ssh-aliases", placeholder: tr("SSH 名稱，例如 my-server"), "aria-label": tr("SSH 名稱"), spellcheck: "false" }), py = h("input", { placeholder: "python3", "aria-label": tr("那台電腦上的 Python"), spellcheck: "false" });
    fill(hostBox, h("div", {}, button(tr("自動尋找有紀錄的電腦"), () => findHosts().then((v) => v && drawHosts()), { icon: "search" })),
      hosts.map((x) => {
        const s = S.host_status[x.alias];
        return h("div", { class: "row" }, h("b", { class: "grow" }, x.alias, h("small", { style: { display: "block", "font-weight": 400, "overflow-wrap": "anywhere", color: s?.state === "error" ? "var(--bad)" : null } },
          !s ? tr("等待第一次讀取") : s.state === "ok" ? tr("讀取成功，{0}{1}", ago(s.ts), (x.same?.length ? tr("。和 {0} 共用同一份紀錄", x.same.join(tr("、"))) : "")) : s.state === "error" ? tr("讀不到：{0}", s.error) : tr("讀取中…第一次要讀完全部紀錄，可能要幾分鐘"))),
        button(tr("移除"), () => save({ hosts: hosts.filter((y) => y.alias !== x.alias) }).then(drawHosts), { class: "tiny" }));
      }),
      h("form", { class: "inline", onsubmit: async (e) => {
        e.preventDefault();
        if (!alias.value.trim()) return;
        if (await save({ hosts: [...hosts.filter((y) => y.alias !== alias.value.trim()), { alias: alias.value.trim(), python: py.value.trim() || "python3" }] }, e.submitter)) { drawHosts(); api("POST", "usage/scan").catch(() => {}); }
      } }, alias, py, h("button", { class: "btn" }, tr("新增")), h("datalist", { id: "ssh-aliases" }, aliases.map((a) => h("option", { value: a })))));
  };
  api("GET", "ssh").then((a) => { aliases = a; drawHosts(); }).catch(() => {});

  // ---- 價格 ----
  const drawPrices = async () => {
    const p = await api("GET", "prices").catch(() => null);
    if (!p) return;
    const mine = S.settings.prices || {}, model = h("input", { placeholder: tr("模型名稱"), "aria-label": tr("模型名稱"), list: "unpriced", spellcheck: "false" });
    const cell = (l) => h("input", { type: "number", step: "any", min: 0, required: true, placeholder: l, "aria-label": tr("{0}（每百萬 token 美元）", l) }), i = cell(tr("輸入")), c = cell(tr("快取")), o = cell(tr("輸出"));
    fill(priceBox,
      p.unpriced.length ? h("p", { class: "note" }, icon("info"), h("span", { style: { "overflow-wrap": "anywhere" } }, tr("用過但沒有牌價的模型：{0}", p.unpriced.join(tr("、"))))) : null,
      h("div", { class: "row" }, h("span", { class: "grow" }, tr("目前用的是 {0} 的資料", p.as_of)), button(tr("更新資料"), async (e) => { const r = await act(e.currentTarget, () => api("POST", "vendors/update")); if (r) { toast(r.new ? tr("已換成 {0} 的資料", r.as_of) : tr("已經是最新的")); drawPrices(); } }, { class: "tiny", icon: "refresh", size: 14 })),
      Object.entries(mine).map(([m, v]) => h("div", { class: "row" }, h("span", { class: "grow" }, h("b", {}, m), h("small", { class: "num", style: { display: "block" } }, tr("輸入 ${0}・快取 ${1}・輸出 ${2}", v[0], v[1], v[v.length - 1]))),
        button(tr("移除"), async () => { const x = { ...mine }; delete x[m]; if (await save({ prices: x })) drawPrices(); }, { class: "tiny" }))),
      h("form", { class: "prices", onsubmit: async (e) => {
        e.preventDefault();
        if (model.value.trim() && await save({ prices: { ...mine, [model.value.trim()]: [Number(i.value), Number(c.value), Number(o.value)] } }, e.submitter)) drawPrices();
      } }, model, i, c, o, h("button", { class: "btn" }, tr("新增")), h("datalist", { id: "unpriced" }, p.unpriced.map((m) => h("option", { value: m })))),
      h("details", {}, h("summary", { class: "muted" }, tr("內建牌價（{0} 取自官方網頁，每百萬 token 美元）", p.as_of)), h("div", { class: "tablewrap" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, tr("模型")), [tr("輸入"), tr("快取讀取"), tr("輸出")].map((x) => h("th", { class: "n" }, x)))),
        h("tbody", {}, Object.entries(p.builtin).map(([m, v]) => h("tr", {}, h("td", {}, m), h("td", { class: "n" }, "$" + v[0]), h("td", { class: "n" }, "$" + v[1]), h("td", { class: "n" }, "$" + v[v.length - 1]))))))));
  };

  const rules = h("textarea", { rows: 9, value: S.settings.rules, "aria-label": tr("共用規則") }), folder = h("span", { class: "mono", style: { "overflow-wrap": "anywhere" } }, S.settings.workspace);
  drawHosts(); drawPrices();
  const sec = (t, sub, ...kids) => h("section", { class: "card stack" }, h("div", {}, h("h2", {}, t), sub && h("p", { class: "muted" }, sub)), kids);
  fill(page, h("header", {}, h("h1", {}, tr("設定"))),
    sec(tr("外觀"), tr("預設跟著電腦的深淺色設定，電腦切換時會一起變。"), h("div", {}, themePicker())),
    sec(tr("語言") + (LANG === "en" ? "" : " · Language"), S.team_on ? tr("畫面、通知和給 agent 的說明都會換。已經寫好的對話不會翻譯；組員各自選自己的語言，不受影響。") : tr("畫面、通知和給 agent 的說明都會換。已經寫好的對話不會翻譯。"), h("div", {}, languagePicker()),
      h("small", {}, MISSING ? tr("你的瀏覽器用的是{0}，這裡還沒有這個語言，所以「自動」先用 {1}。", new Intl.DisplayNames([LANG], { type: "language" }).of(MISSING), AUTO) : tr("「自動」會照你瀏覽器的語言選。"))),
    sec(tr("通知"), null, toggle(tr("需要你決定，或一輪工作做完時，跳出桌面通知"), localStorage.notify === "1" && window.Notification?.permission === "granted", async (v, el) => {
      if (!v) { localStorage.notify = "0"; return; }
      const ok = window.Notification && await Notification.requestPermission() === "granted";
      localStorage.notify = ok ? "1" : "0"; el.checked = ok;
      if (!ok) toast(tr("瀏覽器沒有允許通知，請在網址列旁的網站設定裡開啟"), "bad");
    }, tr("只在你切到別的視窗時才會跳。"))),
    sec(tr("訂閱額度保護"), tr("Claude 與 Codex 的訂閱有每 5 小時或每週的額度。保留一些給你自己用，不要讓 agent 全部用完。"), h("div", { class: "cols" },
      number("limit_warn", tr("提醒線（%）"), tr("到這裡會標示為偏高。"), 1, 100), number("limit_stop", tr("停止線（%）"), tr("到這裡就不再開始新的回合，正在做的可以收尾，但過了和 100% 的一半也會先停。額度重置後自動接著做；急著用可以按「仍要繼續」。"), 1, 100))),
    sec(tr("執行"), null, h("div", { class: "cols" }, number("max_parallel", tr("同時工作的 agent 數"), tr("越多越快，也越吃電腦資源。"), 1, 32), number("stall_minutes", tr("幾分鐘沒動靜就提醒你"), tr("填 0 代表不提醒。"), 0, 1440), number("idle_kill_minutes", tr("幾分鐘沒動靜就自動停止"), tr("填 0 代表不自動停止。"), 0, 10080)),
      toggle(tr("段落之間自動壓縮對話"), !!S.settings.auto_compact, (v) => save({ auto_compact: v ? 1 : 0 }), tr("整個任務都停下來時，把用到七成或超過 200K token 的對話整理成摘要。壓縮本身會用掉一點額度；關著的話，只會提醒你。"))),
    sec(tr("共用規則"), tr("每個新任務都會把這些規則交給所有 agent。已經開始的任務請在該任務裡修改。"), rules, h("div", { class: "row" }, button(tr("儲存規則"), (e) => save({ rules: rules.value }, e.currentTarget), { class: "primary" }),
      button(tr("回復預設"), async () => { if (await confirmBox(tr("回復預設規則？"), tr("你修改過的內容會被取代。"), tr("回復預設"))) { await save({ rules: "" }); S.settings = (await api("GET", "bootstrap")).settings; rules.value = S.settings.rules; } }))),
    sec(tr("其他電腦的用量"), tr("透過你現有的 SSH 設定讀取別台電腦的 Claude Code 與 Codex 紀錄。只傳回 token 數、模型、對話標題與資料夾名稱，不傳回對話內容，也不會在那邊安裝任何東西。"), hostBox, h("div", { class: "cols" }, number("remote_minutes", tr("每幾分鐘讀取一次"), "", 5, 1440))),
    sec(tr("各家 AI 的資料"), tr("價格、模型、方案名稱會變。按「更新資料」會從 GitHub 抓最新的一份，不會改到程式。價格用來換算約當費用，也可以自己填，單位是每百萬 token 幾美元。"), priceBox),
    sec(tr("任務資料夾"), tr("每個任務會在這裡建立一個資料夾，放 agent 的檔案。"), h("div", { class: "row" }, h("span", { class: "grow" }, folder), button(tr("變更…"), async () => { const p = await pickFolder(S.settings.workspace); if (p && await save({ workspace: p })) folder.textContent = p; }))),
    sec(tr("啟動與關閉"), tr("AgentHub 在背景執行，關掉瀏覽器分頁不會停止，agent 會繼續工作。"), iconToggle(), autostart(),
      toggle(tr("關掉所有畫面時，問我要繼續執行還是完整關閉"), !!S.settings.ask_on_close, (v) => save({ ask_on_close: v ? 1 : 0 }), tr("會在這台電腦的桌面上跳出小視窗。關著的話，一律繼續在背景執行。")),
      S.restarts && toggle(tr("有新版時提醒我"), !!S.settings.update_check, (v) => save({ update_check: v ? 1 : 0 }), tr("啟動時、打開畫面時和之後每天，向 GitHub 問一次最新的版本。不會自己更新，要你按了才會換。")), h("div", { class: "row" }, button(S.update ? tr("更新到 {0}", S.update) : tr("檢查更新"), (e) => update(e.currentTarget), { icon: "down2", class: S.update ? "primary" : "" }), button(tr("重新啟動"), () => restart(), { icon: "refresh" }), button(tr("關閉 AgentHub"), () => shutdown()),
      h("small", {}, tr("版本 {0}{1}", S.version, (S.team_on ? tr("，已開放組員加入") : tr("，只在這台電腦上執行")))))));
  return { el: page, title: tr("設定"), on: (e) => { if (e.t === "boot" && !hostBox.contains(document.activeElement)) drawHosts(); } };
}
