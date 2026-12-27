/** 重新啟動、關閉、自動啟動。程式在背景執行，沒有視窗可以關，所以都在這裡操作。 */
import { h, fill, localApi, act, button, confirmBox, dialog, icon, toast, toggle, touch } from "./ui.js";
import { S } from "./app.js";
import { tr } from "./words.js";

const HOW = tr("要再打開，{0}。", (/Win/.test(navigator.platform) ? tr("點兩下 start.bat") : /Mac/.test(navigator.platform) ? tr("點兩下 start.command") : tr("執行 start.sh")));
const full = (...kids) => { S.leaving = true; document.querySelectorAll("dialog[open]").forEach((d) => d.close()); document.body.className = "solo"; document.body.replaceChildren(h("main", { id: "main" }, h("div", { class: "center" }, h("div", { class: "card stack", role: "status" }, kids)))); };
const working = () => S.missions.some((m) => m.running);

export async function restart(why = "", sure = false) {
  const busy = working();
  if (!sure && (why || busy || S.team_on) && !await confirmBox(tr("重新啟動 AgentHub？"), [why, busy ? tr("正在工作的 agent 會先停下來，重新啟動後在任務裡按「繼續」就能接著做。") : tr("大約幾秒鐘，設定、任務和登入都會保留。"), S.team_on && tr("組員會暫時斷線，之後自動連回來。")].filter(Boolean).join(""), tr("重新啟動"))) return false;
  if (!S.restarts) {           // 執行中的還是沒有這個功能的舊版：只能先關掉
    if (await act(null, () => localApi("POST", "shutdown"))) full(h("h1", {}, tr("舊版已經關閉")), h("p", {}, tr("{0}這次之後，就能直接在畫面裡重新啟動。", HOW)));
    return false;
  }
  const old = await act(null, () => localApi("POST", "restart"));
  if (!old) return false;
  full(h("h1", {}, tr("正在重新啟動…")), h("p", { class: "muted" }, tr("好了會自動回到剛才的畫面。")));
  for (let i = 0; i < 120; i++) {
    await new Promise((ok) => setTimeout(ok, 500));
    const now = await localApi("GET", "ping").catch(() => null);
    if (now?.run && now.run !== old.run) return location.reload();
  }
  full(h("h1", {}, tr("還沒有接上")), h("p", {}, tr("等了一分鐘，新的 AgentHub 沒有回應。{0}", HOW)), h("div", {}, button(tr("再試一次"), () => location.reload(), { class: "primary" })));
  return false;
}

export async function shutdown() {
  const { costs } = await localApi("GET", "shutdown").catch(() => ({ costs: [] }));
  if (!await confirmBox(tr("完整關閉 AgentHub？"), [...costs, HOW, tr("只是不想看畫面的話，直接關掉瀏覽器就好，agent 會繼續工作。")].join("\n"), tr("完整關閉"))) return;
  if (await act(null, () => localApi("POST", "shutdown"))) full(h("h1", {}, tr("AgentHub 已關閉")), h("p", {}, tr("可以關掉這個分頁。{0}", HOW)));
}

/** 看 GitHub 上有沒有新版；要更新就換好檔案再重新啟動。 */
export async function update(btn) {
  if (mustRestart()) return;
  const c = await act(btn, () => localApi("POST", "update", {}));
  if (!c) return;
  if (!c.new) return toast(tr("已經是最新版（{0}）", c.now), "good");
  const ok = await dialog(c.latest === c.now ? tr("有更新") : tr("有新版 {0}", c.latest), (close) => [
    h("p", { class: "lead" }, tr("你現在用的是 {0}。更新會換掉程式檔案，再重新啟動；設定、任務和檔案都不會動。", c.now)),
    c.log.length ? h("ul", { class: "clashes" }, c.log.map((x) => h("li", {}, x))) : null,
    c.why ? h("p", { class: "note warn" }, icon("alert"), c.why) : working() ? h("p", { class: "note warn" }, icon("alert"), tr("正在工作的 agent 會先停下來，重新啟動後在任務裡按「繼續」就能接著做。")) : null,
    h("footer", {}, button(c.why ? tr("關閉") : tr("先不要"), () => close(false)), !c.why && button(tr("更新並重新啟動"), () => close(true), { class: "primary" }))]);
  if (ok && await act(btn, () => localApi("POST", "update", { apply: true }))) restart("", true);
}

/** 程式已更新、執行中的還是舊版：需要新版的功能先問要不要重新啟動。沒有更新就回傳 false。 */
export const mustRestart = () => !!S.stale && (restart(tr("AgentHub 已更新，要重新啟動才能用這個功能。")), true);

/** 還沒有圖示時問一次：要不要放一個，下次從那裡打開。回答過就不再出現。 */
export function askIcon() {
  const box = h("div", { class: "note askicon", hidden: true });
  if (!S.me.host || !S.ask_icon || touch) return box;
  localApi("GET", "icon").then((r) => {
    const answer = async (e, on) => {
      const now = await act(e.currentTarget, () => localApi("POST", "icon", { on }), on ? tr("放好了，下次從{0}打開。", r.where) : "");
      if (now) { S.ask_icon = false; box.remove(); }
    };
    box.hidden = !r.can || r.on;
    fill(box, h("img", { src: "/icon.svg", alt: "", width: 24, height: 24 }), h("span", { class: "grow" }, tr("要在{0}放一個 AgentHub 圖示嗎？", r.where)), button(tr("放圖示"), (e) => answer(e, true), { class: "tiny primary" }), button(tr("不用"), (e) => answer(e, false), { class: "tiny" }));
  }).catch(() => {});
  return box;
}
/** 設定頁：隨時可以放或拿掉。 */
export function iconToggle() {
  const box = h("div", {});
  if (S.restarts) localApi("GET", "icon").then((r) => r.can && fill(box, toggle(tr("在{0}放一個 AgentHub 圖示", r.where), r.on, async (v) => {
    const now = await localApi("POST", "icon", { on: v }).catch((e) => { toast(e.message, "bad"); return null; });
    if (!now || now.on !== v) box.querySelector("input").checked = !v; else S.ask_icon = false;
  }))).catch(() => {});
  return box;
}

export function autostart() {
  const box = h("div", {});
  if (S.restarts) localApi("GET", "autostart").then((r) => fill(box, toggle(tr("{0}自動啟動", r.when), r.on, async (v) => {
    const now = await localApi("POST", "autostart", { on: v }).catch((e) => { toast(e.message, "bad"); return null; });
    if (!now || now.on !== v) box.querySelector("input").checked = !v;
  }, tr("在背景啟動，不會跳出視窗，也不會自己打開瀏覽器。提供 agent 給團隊的話，打開它就不用每次開機後再啟動。")))).catch(() => {});
  return box;
}
