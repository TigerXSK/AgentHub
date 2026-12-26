// 其他電腦的用量：統計範圍、自動找出有紀錄的電腦。用量頁和設定頁共用。
import { h, fill, api, act, button, dialog, icon, ago, help, toast, upload, url } from "./ui.js";
import { S } from "./app.js";
import { mustRestart } from "./power.js";
import { tr } from "./words.js";

const RANGE = [tr("AgentHub 讀的是 Claude Code 和 Codex 留在電腦裡的紀錄，所以在別台電腦或伺服器上用的，要先把那台加進來才會算到。"),
  tr("claude.ai 和 ChatGPT 的網頁、手機版不會留下紀錄，沒辦法統計。"),
  tr("Claude Code 會自動刪掉 30 天沒用過的對話紀錄。AgentHub 讀過的會一直留著；在加入之前就被刪掉的，補不回來。")];
const date = (ts) => { const d = new Date(ts * 1000); return (d.getFullYear() === new Date().getFullYear() ? "" : d.getFullYear() + "/") + (d.getMonth() + 1) + "/" + d.getDate(); };

/** 紀錄上寫的主機名稱，換成看得懂的說法。 */
export function hostName(id) {
  if (!id) return tr("這台電腦");
  const x = (S.settings.hosts || []).find((y) => S.host_status[y.alias]?.host === id || y.alias.toLowerCase() === id.toLowerCase());
  return x ? x.alias : id;
}
const shared = (x) => (x?.same?.length ? tr("和 {0} 共用同一份紀錄", x.same.join(tr("、"))) : "");

/** 用量頁最上面那一行：算了哪幾台電腦、各從哪一天開始。 */
export function scopeLine(scope, changed, files = {}) {
  const hosts = S.settings.hosts || [], rows = scope.length ? scope : [{ host: "" }], missing = hosts.filter((x) => !rows.some((r) => r.host && hostName(r.host) === x.alias));
  const chip = (name, sub, title, bad) => h("span", { class: "chip" + (bad ? " bad" : ""), title }, h("b", {}, name), sub && h("span", {}, sub));
  return h("div", { class: "scope" }, h("span", { class: "hd" }, h("span", { class: "muted" }, tr("統計範圍")), help(RANGE, tr("統計範圍"))),
    rows.map((r) => {
      const x = hosts.find((y) => y.alias === hostName(r.host)), s = x && S.host_status[x.alias], bad = s?.state === "error";
      return chip(hostName(r.host), bad ? tr("這次讀不到") : r.first ? tr("{0} 起", date(r.first)) : S.stale ? "" : tr("還沒有紀錄"), bad ? s.error : [shared(x), s?.ts && s.state === "ok" && tr("上次讀取：{0}", ago(s.ts)), files[r.host] && tr("用小工具傳來的，資料到 {0}。再執行一次小工具就會更新。", ago(files[r.host].made))].filter(Boolean).join("\n") || null, bad);
    }),
    missing.map((x) => { const s = S.host_status[x.alias]; return chip(x.alias, s?.state === "error" ? tr("讀不到") : s?.state === "ok" ? tr("沒有紀錄") : tr("正在讀取…"), s?.error, s?.state === "error"); }),
    button(tr("加入其他電腦"), () => findHosts().then((v) => v && changed()), { class: "tiny", icon: "plus", size: 14 }));
}

/** 問每一台 SSH 電腦有沒有紀錄，按一下就加入。有加入任何一台就回傳 true。 */
export async function findHosts() {
  if (mustRestart()) return false;
  let any = false, timer;
  await dialog(tr("加入其他電腦的用量"), (close) => {
    const mine = h("div", { class: "stack" }), box = h("div", { class: "stack" }), foot = h("footer", {}, button(tr("手動填寫"), () => { close(); location.hash = "#/settings"; }), button(tr("完成"), () => close(), { class: "primary" }));
    const look = async () => {
      fill(box, h("p", { class: "row", style: { "flex-wrap": "nowrap" } }, h("span", { class: "dot pulse" }), h("span", {}, tr("正在看你 SSH 設定裡的電腦，哪幾台有 Claude Code 或 Codex 的紀錄。最多要等 40 秒。"))));
      let r;
      try { r = await api("POST", "ssh/find"); } catch (e) { return fill(box, h("p", { class: "note bad" }, icon("alert"), h("span", {}, e.message)), h("div", {}, button(tr("再試一次"), look))); }
      if (!box.isConnected) return;
      fill(box, r.found.length ? h("p", { class: "muted" }, tr("只會讀 token 數、模型、對話標題和資料夾名稱，不讀對話內容，也不會在那邊安裝東西。")) : h("p", {}, r.none.length || r.fail.length ? tr("沒有找到其他電腦的紀錄。") : tr("這台電腦的 SSH 設定裡沒有其他電腦。要先能用 ssh 指令連到那台電腦，才讀得到它的用量。")),
        r.found.map((x) => {
          const done = h("span", { class: "tag good" }, icon("check", 13), tr("已加入"));
          const add = button(tr("新增"), async (e) => {
            const b = e.currentTarget; b.disabled = true;
            const hosts = [...(S.settings.hosts || []).filter((y) => y.alias !== x.alias), { alias: x.alias, python: "python3", same: x.same }];
            try { await api("POST", "settings", { hosts }); S.settings.hosts = hosts; any = true; b.replaceWith(done); api("POST", "usage/scan").catch(() => {}); toast(tr("已加入 {0}，正在讀取用量", x.alias)); } catch (err) { b.disabled = false; toast(err.message, "bad"); }
          }, { class: "primary tiny" });
          return h("div", { class: "row card hostrow" }, h("div", { class: "grow" }, h("b", {}, x.alias), h("small", {}, tr("{0} 個紀錄檔", x.files)), x.same.length > 0 && h("small", {}, tr("{0}，加這一台就夠了", shared(x)))), x.joined ? done : add);
        }),
        r.none.length > 0 && h("small", {}, tr("沒有另外的紀錄：{0}", r.none.join(tr("、")))),
        r.fail.length > 0 && h("details", {}, h("summary", { class: "muted" }, tr("連不上 {0} 台", r.fail.length)), h("p", { class: "muted" }, tr("需要輸入密碼、或不在同一個網路的電腦，AgentHub 沒辦法自己連。設定好免密碼登入（SSH 金鑰）後再試一次。")), r.fail.map((x) => h("small", { style: { display: "block", "overflow-wrap": "anywhere" } }, h("b", {}, x.alias), tr("　{0}", x.error)))),
        h("div", {}, button(tr("重新尋找"), look, { icon: "refresh", class: "tiny" })));
    };
    let had;
    const sent = new Set(), told = (x) => (x.new ? tr("新增 {0} 筆", x.new) : tr("沒有新的紀錄"));
    const pull = async () => {
      let r;
      try { r = await api("POST", "usage/devices"); } catch { return; }
      if (!mine.isConnected) return;
      // 檔案可能是背景先收走的，所以看的是收到的時間，不是這一次有沒有收到
      for (const [host, f] of Object.entries(r.files)) if (had && f.ts > (had[host]?.ts || 0)) { any = true; const x = r.new.find((y) => y.host === host); toast(tr("已收到 {0} 的用量{1}", host, (x ? tr("，{0}", told(x)) : ""))); }
      had = r.files;
      if (mine._sig !== JSON.stringify([r.devices, r.files, [...sent]])) { mine._sig = JSON.stringify([r.devices, r.files, [...sent]]); drawMine(r); }
    };
    const drawMine = (r) => {
      const got = (d) => Object.entries(r.files).find(([host, f]) => f.device === d.name || host.toLowerCase() === d.name.toLowerCase());
      const pick = h("input", { type: "file", accept: ".gz", hidden: true, "aria-label": tr("用量檔"), onchange: async () => {
        const f = pick.files[0]; pick.value = ""; if (!f) return;
        const x = await act(null, async () => api("POST", "usage/import", await upload(f)));
        if (x) { any = true; toast(tr("已加入 {0} 的用量，{1}", x.host, told(x))); pull(); }
      } });
      const get = (os, label) => h("a", { class: "btn tiny", href: url("usage/tool?os=" + os), download: "" }, icon("down2", 14), label);
      fill(mine, h("h3", {}, tr("你的 Windows 和 Mac")),
        h("p", { class: "muted" }, tr("在那台電腦執行一個小工具就好，不用設定連線。它只讀 token 數、模型、時間、對話標題和資料夾名稱，不讀對話內容，也不安裝東西。")),
        r.devices.map((d) => {
          const f = got(d), win = d.os === "windows";
          return h("div", { class: "row card hostrow" }, h("div", { class: "grow" }, h("b", {}, d.name),
            sent.has(d.name) && !f ? h("small", {}, win ? tr("已傳過去。請到那台的「下載」資料夾，在 AgentHub-usage 上點兩下；若 Windows 出現保護畫面，按「其他資訊 → 仍要執行」。用量會自動傳回來。") : [tr("已傳過去。請在那台的終端機執行 "), h("code", {}, "python3 ~/Downloads/agenthub-usage.py"), tr("，用量會自動傳回來。")])
              : h("small", {}, (win ? "Windows" : d.os === "macOS" ? "Mac" : "Linux") + (f ? tr("，已加入，資料到 {0}", ago(f[1].made)) : d.online ? tr("，在線上") : tr("，目前沒有上線（要開機並打開 Tailscale）")))),
            d.online && button(f || sent.has(d.name) ? tr("再傳一次") : tr("傳小工具過去"), (e) => act(e.currentTarget, async () => { await api("POST", "usage/send", { device: d.name }); sent.add(d.name); drawMine(r); }), { class: "tiny" + (f || sent.has(d.name) ? "" : " primary") }));
        }),
        h("details", { open: !r.devices.length }, h("summary", { class: "muted" }, r.devices.length ? tr("不在上面的電腦") : tr("怎麼做")),
          h("div", { class: "stack tight", style: { "margin-top": "8px" } }, h("p", {}, tr("1. 下載小工具，拿到那台電腦上執行。Windows 點兩下；Mac 和 Linux 在終端機執行 "), h("code", {}, "python3 agenthub-usage.py"), tr("。")), h("div", { class: "row" }, get("windows", tr("Windows 版")), get("unix", tr("Mac／Linux 版"))),
            h("p", {}, tr("2. 它會在桌面留下一個檔案。把檔案拿回來，在這裡選它。")), h("div", {}, button(tr("選擇用量檔…"), () => pick.click(), { class: "tiny" }), pick))));
    };
    pull(); timer = setInterval(pull, 5000);
    look();
    return [mine, h("h3", { style: { "margin-top": "14px" } }, tr("伺服器（SSH）")), box, foot];
  });
  clearInterval(timer);
  return any;
}
