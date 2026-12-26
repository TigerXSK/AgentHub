// 允許範圍：每個 agent 的主人勾選「團隊可以請他做到哪裡」，所有人都看得到。
import { h, fill, act, localApi, icon, button, dialog, field, moneyInput } from "./ui.js";
import { tr } from "./words.js";

const RANK = ["read", "edit", "auto", "full"];
const CAN = [["read", tr("看檔案"), tr("讀檔與搜尋；任務資料夾裡的檔案，能下指令的組員也看得到。這項一定會有。")], ["edit", tr("改檔案"), tr("只能改任務的工作資料夾。")], ["auto", tr("執行指令"), tr("由 Claude Code 或 Codex 自己的自動審核把關，有風險的動作會被擋下。")]];
const reach = (perm) => Math.max(0, RANK.indexOf(perm));

/** 打勾的清單，例如「✓ 看檔案　✓ 改檔案　✗ 執行指令」。 */
export function ticks(a, perm) {
  if (a.provider === "live") return h("span", { class: "can" }, h("span", {}, icon("info", 13), tr("自己開的對話，能做什麼由那個對話決定")));
  if (a.provider === "custom") return h("span", { class: "can" }, h("span", {}, icon("info", 13), tr("自訂指令，能做什麼由它自己決定")));
  if (perm === "full") return h("span", { class: "can" }, h("span", { class: "all" }, icon("alert", 13), tr("完全放行：能改任何檔案、執行任何指令")));
  return h("span", { class: "can" }, CAN.map(([k, label], i) => h("span", { class: i <= reach(perm) ? "" : "no", title: (i <= reach(perm) ? tr("可以") : tr("不可以")) + label }, icon(i <= reach(perm) ? "check" : "x", 13), h("span", { class: "sr" }, i <= reach(perm) ? tr("可以") : tr("不可以")), label)));
}

/** 勾選允許範圍和每天上限。save(allow, cap) 成功才關閉。 */
export function rangeDialog(a, p, now, save) {
  return dialog(now.on ? tr("{0} 的允許範圍", a.name) : tr("提供 {0} 給團隊", a.name), (close) => {
    // 沒有指定過的舊設定照他自己的權限；第一次提供，先勾到「改檔案」
    let level = Math.min(2, reach(now.on ? now.perm : now.allow || "edit"), reach(a.permission)), cap = now.on || now.allow ? now.cap : 5;
    const own = reach(a.permission), max = p?.api ? 1 : 2, boxes = h("div", { class: "checks" });
    const draw = () => fill(boxes, CAN.map(([k, label, hint], i) => h("label", {}, h("input", { type: "checkbox", checked: i <= level, disabled: i === 0 || i > max, data: { k }, onchange: (e) => { level = e.target.checked ? i : i - 1; draw(); boxes.querySelector('[data-k="' + k + '"]').focus(); } }),
      h("span", {}, label, h("small", {}, i > max ? tr("這種 agent 不會執行指令。") : hint + (i > own ? tr("他自己現在的權限不到這裡，勾了會一起放寬。") : ""))))));
    draw();
    return h("form", { class: "stack", onsubmit: async (e) => { e.preventDefault(); if (await act(e.submitter, async () => {
      if (level > own) await localApi("PATCH", "agents/" + a.id, { permission: RANK[level] });
      return save(RANK[level], cap);
    })) close(true); } },
      h("p", { class: "muted" }, tr("團隊請他工作時，最多做到你勾的範圍。大家都看得到這些設定，只有你能改。")),
      p?.id === "custom" ? h("p", { class: "note" }, icon("info"), tr("自訂指令能做什麼由它自己決定，AgentHub 無法限制。")) : boxes,
      p?.id === "codex" && h("small", {}, tr("Codex 沒有勾「執行指令」時，仍會在它的沙箱裡跑指令，但動不到勾選範圍以外的檔案。")),
      field(tr("每天最多給團隊用多少"), moneyInput(cap, (v) => { cap = v; }), tr("約當美元，用完就停，明天自動恢復。留白代表不限。")),
      h("footer", {}, button(tr("取消"), () => close()), h("button", { class: "btn primary" }, now.on ? tr("儲存") : tr("開始提供"))));
  }, { class: "small" });
}
