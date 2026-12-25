// 設定：通知、保護線、共用規則、其他電腦、價格、資料夾。改了就存。
import { h, fill, api, act, icon, ago, button, confirmBox, field, toggle, toast, pickFolder } from "./ui.js";
import { S, themePicker } from "./app.js";
import { findHosts } from "./hosts.js";

export function settingsView() {
  const page = h("div", { class: "page narrow" }), hostBox = h("div", { class: "stack" }), priceBox = h("div", { class: "stack" });
  const save = (body, btn) => act(btn, async () => { await api("POST", "settings", body); Object.assign(S.settings, body); return true; }, "已儲存");
  const number = (key, label, hint, min, max) => field(label, h("input", { type: "number", min, max, value: S.settings[key], onchange: (e) => {
    const v = Number(e.target.value);
    if (e.target.value === "" || v < min || v > max) { e.target.value = S.settings[key]; return toast("請填 " + min + " 到 " + max + " 之間的數字", "bad"); }
    save({ [key]: v });
  } }), hint);

  // ---- 其他電腦 ----
  let aliases = [];
  const drawHosts = () => {
    const hosts = S.settings.hosts || [];
    const alias = h("input", { list: "ssh-aliases", placeholder: "SSH 名稱，例如 my-server", "aria-label": "SSH 名稱", spellcheck: "false" }), py = h("input", { placeholder: "python3", "aria-label": "那台電腦上的 Python", spellcheck: "false" });
    fill(hostBox, h("div", {}, button("自動尋找有紀錄的電腦", () => findHosts().then((v) => v && drawHosts()), { icon: "search" })),
      hosts.map((x) => {
        const s = S.host_status[x.alias];
        return h("div", { class: "row" }, h("b", { class: "grow" }, x.alias, h("small", { style: { display: "block", "font-weight": 400, "overflow-wrap": "anywhere", color: s?.state === "error" ? "var(--bad)" : null } },
          !s ? "等待第一次讀取" : s.state === "ok" ? "讀取成功，" + ago(s.ts) + (x.same?.length ? "。和 " + x.same.join("、") + " 共用同一份紀錄" : "") : s.state === "error" ? "讀不到：" + s.error : "讀取中…第一次要讀完全部紀錄，可能要幾分鐘")),
        button("移除", () => save({ hosts: hosts.filter((y) => y.alias !== x.alias) }).then(drawHosts), { class: "tiny" }));
      }),
      h("form", { class: "inline", onsubmit: async (e) => {
        e.preventDefault();
        if (!alias.value.trim()) return;
        if (await save({ hosts: [...hosts.filter((y) => y.alias !== alias.value.trim()), { alias: alias.value.trim(), python: py.value.trim() || "python3" }] }, e.submitter)) { drawHosts(); api("POST", "usage/scan").catch(() => {}); }
      } }, alias, py, h("button", { class: "btn" }, "加入"), h("datalist", { id: "ssh-aliases" }, aliases.map((a) => h("option", { value: a })))));
  };
  api("GET", "ssh").then((a) => { aliases = a; drawHosts(); }).catch(() => {});

  // ---- 價格 ----
  const drawPrices = async () => {
    const p = await api("GET", "prices").catch(() => null);
    if (!p) return;
    const mine = S.settings.prices || {}, model = h("input", { placeholder: "模型名稱", "aria-label": "模型名稱", list: "unpriced", spellcheck: "false" });
    const cell = (l) => h("input", { type: "number", step: "any", min: 0, required: true, placeholder: l, "aria-label": l + "（每百萬 token 美元）" }), i = cell("輸入"), c = cell("快取"), o = cell("輸出");
    fill(priceBox,
      p.unpriced.length ? h("p", { class: "note" }, icon("info"), h("span", { style: { "overflow-wrap": "anywhere" } }, "用過但沒有牌價的模型：" + p.unpriced.join("、"))) : null,
      Object.entries(mine).map(([m, v]) => h("div", { class: "row" }, h("span", { class: "grow" }, h("b", {}, m), h("small", { class: "num", style: { display: "block" } }, "輸入 $" + v[0] + "・快取 $" + v[1] + "・輸出 $" + v[v.length - 1])),
        button("移除", async () => { const x = { ...mine }; delete x[m]; if (await save({ prices: x })) drawPrices(); }, { class: "tiny" }))),
      h("form", { class: "prices", onsubmit: async (e) => {
        e.preventDefault();
        if (model.value.trim() && await save({ prices: { ...mine, [model.value.trim()]: [Number(i.value), Number(c.value), Number(o.value)] } }, e.submitter)) drawPrices();
      } }, model, i, c, o, h("button", { class: "btn" }, "加入"), h("datalist", { id: "unpriced" }, p.unpriced.map((m) => h("option", { value: m })))),
      h("details", {}, h("summary", { class: "muted" }, "內建牌價（" + p.as_of + " 取自官方網頁，每百萬 token 美元）"), h("div", { class: "tablewrap" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "模型"), ["輸入", "快取讀取", "輸出"].map((x) => h("th", { class: "n" }, x)))),
        h("tbody", {}, Object.entries(p.builtin).map(([m, v]) => h("tr", {}, h("td", {}, m), h("td", { class: "n" }, "$" + v[0]), h("td", { class: "n" }, "$" + v[1]), h("td", { class: "n" }, "$" + v[v.length - 1]))))))));
  };

  const rules = h("textarea", { rows: 9, value: S.settings.rules, "aria-label": "共用規則" }), folder = h("span", { class: "mono", style: { "overflow-wrap": "anywhere" } }, S.settings.workspace);
  drawHosts(); drawPrices();
  const sec = (t, sub, ...kids) => h("section", { class: "card stack" }, h("div", {}, h("h2", {}, t), sub && h("p", { class: "muted" }, sub)), kids);
  fill(page, h("header", {}, h("h1", {}, "設定")),
    sec("外觀", "預設跟著電腦的深淺色設定，電腦切換時會一起變。", h("div", {}, themePicker())),
    sec("通知", null, toggle("需要你決定，或一輪工作做完時，跳出桌面通知", localStorage.notify === "1" && window.Notification?.permission === "granted", async (v, el) => {
      if (!v) { localStorage.notify = "0"; return; }
      const ok = window.Notification && await Notification.requestPermission() === "granted";
      localStorage.notify = ok ? "1" : "0"; el.checked = ok;
      if (!ok) toast("瀏覽器沒有允許通知，請在網址列旁的網站設定裡開啟", "bad");
    }, "只在你切到別的視窗時才會跳。")),
    sec("訂閱額度保護", "Claude 與 Codex 的訂閱有每 5 小時或每週的額度。保留一些給你自己用，不要讓 agent 全部用完。", h("div", { class: "cols" },
      number("limit_warn", "提醒線（%）", "到這裡會標示為偏高。", 1, 100), number("limit_stop", "停止線（%）", "到這裡就不再開始新的回合，除非你按「仍要繼續」。", 1, 100))),
    sec("執行", null, h("div", { class: "cols" }, number("max_parallel", "同時工作的 agent 數", "越多越快，也越吃電腦資源。", 1, 32), number("stall_minutes", "幾分鐘沒動靜就提醒你", "填 0 代表不提醒。", 0, 1440), number("idle_kill_minutes", "幾分鐘沒動靜就自動停止", "填 0 代表不自動停止。", 0, 10080)),
      toggle("段落之間自動壓縮對話", !!S.settings.auto_compact, (v) => save({ auto_compact: v ? 1 : 0 }), "整個任務都停下來時，把用到七成或超過 200K token 的對話整理成摘要。壓縮本身會用掉一點額度；關著的話，只會提醒你。")),
    sec("共用規則", "每個新任務都會把這些規則交給所有成員。已經開始的任務請在該任務裡修改。", rules, h("div", { class: "row" }, button("儲存規則", (e) => save({ rules: rules.value }, e.currentTarget), { class: "primary" }),
      button("回復預設", async () => { if (await confirmBox("回復預設規則？", "你修改過的內容會被取代。", "回復預設")) { await save({ rules: "" }); S.settings = (await api("GET", "bootstrap")).settings; rules.value = S.settings.rules; } }))),
    sec("其他電腦的用量", "透過你現有的 SSH 設定讀取別台電腦的 Claude Code 與 Codex 紀錄。只傳回 token 數、模型、對話標題與資料夾名稱，不傳回對話內容，也不會在那邊安裝任何東西。", hostBox, h("div", { class: "cols" }, number("remote_minutes", "每幾分鐘讀取一次", "", 5, 1440))),
    sec("模型價格", "用來換算約當費用。新模型或 API 廠商的價格可以自己填，單位是每百萬 token 幾美元。", priceBox),
    sec("任務資料夾", "每個任務會在這裡建立一個資料夾，放成員的檔案。", h("div", { class: "row" }, h("span", { class: "grow" }, folder), button("變更…", async () => { const p = await pickFolder(S.settings.workspace); if (p && await save({ workspace: p })) folder.textContent = p; }))),
    h("div", { class: "row", style: { "justify-content": "space-between" } }, h("small", {}, "AgentHub " + S.version + (S.team_on ? "，已開放夥伴加入" : "，只在這台電腦上執行")), button("關閉 AgentHub", async () => {
      if (await confirmBox("關閉 AgentHub？", "正在工作的 agent 會停止。下次啟動後可以從停下來的地方繼續。", "關閉")) { await act(null, () => api("POST", "shutdown")); document.body.replaceChildren(h("p", { class: "boot" }, "AgentHub 已關閉。可以關掉這個分頁。")); }
    })));
  return { el: page, title: "設定", on: (e) => { if (e.t === "boot" && !hostBox.contains(document.activeElement)) drawHosts(); } };
}
