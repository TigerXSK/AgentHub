// 同一家 AI 的多個帳號：名稱、登入狀態、新增與登入的對話框。
import { h, fill, api, act, icon, button, dialog, confirmBox, menu, field, select, command, toast } from "./ui.js";
import { S, providerOf, refresh } from "./app.js";
import { tr } from "./words.js";

export const accountsOf = (provider) => (S.accounts || []).filter((a) => a.provider === provider);
export const accountOf = (id) => (S.accounts || []).find((a) => a.id === id);
/** 帳號名稱。只有一個帳號時不必提，回傳空字串。 */
export const accountName = (provider, id, all = S.accounts || []) => (id ? all.find((a) => a.id === id)?.name || tr("已移除的帳號") : all.some((a) => a.provider === provider) ? tr("本機帳號") : "");
/** 完整寫出是哪一個帳號：名稱、方案、信箱。 */
export function accountLabel(provider, id) {
  const a = id ? accountOf(id) : providerOf(provider), more = [a?.plan, whoIs(provider, id)].filter(Boolean).join("・");
  return (id ? a?.name || tr("已移除的帳號") : tr("這台電腦目前登入的帳號")) + (more ? tr("（{0}）", more) : "");
}
export const withAccount = (label, provider, id) => { const n = accountName(provider, id); return n ? label + "・" + n : label; };
/** 這個帳號登入了沒：true／false／null（不知道）。 */
export const loginOf = (p, id) => (id ? accountOf(id)?.login ?? null : p?.login);

export function loginCommand(p, id) {
  if (id) return accountOf(id)?.command || "";
  const tail = { claude: " auth login", codex: " login" }[p?.id];
  if (!tail) return p?.id === "antigravity" ? "agy" : "";
  return p.path ? (S.windows ? '& "' + p.path + '"' : "'" + p.path + "'") + tail : p.id + tail;
}

export function loginTag(login) {
  return login ? h("span", { class: "tag good" }, icon("check", 13), tr("可以使用")) : login === false ? h("span", { class: "tag warn" }, icon("alert", 13), tr("需要登入")) : h("span", { class: "tag" }, tr("狀態不明"));
}

/** 帳號的方案和信箱；讀不到就是空字串。 */
export const accountWho = (provider, id) => [(id ? accountOf(id) : providerOf(provider))?.plan, whoIs(provider, id)].filter(Boolean).join("・");
const mail = (s) => (String(s || "").match(/[^\s・]+@[^\s・]+/) || [""])[0].toLowerCase();
/** 帳號登入的信箱。Codex 的登入狀態不會說是誰，讀額度時才知道。 */
const whoIs = (provider, id, detail) => mail(detail ?? (id ? accountOf(id) : providerOf(provider))?.detail) || mail(S.quota?.find((q) => q.source === provider && q.account === (id || ""))?.who);
/** 兩個帳號其實登入了同一個人時，回傳另一個的名稱；分不出來就回空字串。 */
function twin(a) {
  const me = whoIs(a.provider, a.id, a.detail);
  if (!me) return "";
  if (whoIs(a.provider, "") === me) return tr("這台電腦目前登入的帳號");
  return accountsOf(a.provider).find((x) => x.id !== a.id && whoIs(a.provider, x.id) === me)?.name || "";
}

/** agent 設定裡的帳號選單；選「加入另一個帳號」會開對話框，完成後直接選起來。 */
export function accountPicker(p, value, onchange) {
  const list = accountsOf(p.id), note = (login) => (login === false ? tr("（需要登入）") : "");
  return field(tr("帳號"), select([{ value: "", label: accountLabel(p.id, "") + note(p.login) }, ...list.map((a) => ({ value: a.id, label: accountLabel(p.id, a.id) + note(a.login) })), { value: "+", label: tr("加入另一個帳號…") }], value || "", async (v) => {
    if (v === "+") v = (await accountDialog(p.id))?.id ?? value ?? "";
    onchange(v);
  }), tr("額度和用量會算在這個帳號上。"));
}

/** 新增帳號，或替現有的帳號登入。回傳帳號或 undefined。 */
export function accountDialog(provider, cur) {
  const p = providerOf(provider);
  let timer = 0, open = true, last = cur;
  return dialog(cur ? tr("登入「{0}」", cur.name) : tr("加入另一個 {0} 帳號", p.label), (close) => {
    const box = h("div", { class: "stack" });
    const naming = () => {
      const name = h("input", { maxlength: 20, required: true, autofocus: true, placeholder: tr("例如：工作、實驗室") });
      const form = h("form", { class: "stack" }, field(tr("帳號名稱"), name, tr("只是給你自己辨認用，之後可以改。")),
        h("p", { class: "muted" }, tr("原本的登入不會受影響。下一步會請你登入這個帳號，AgentHub 看不到你的密碼。")),
        h("footer", {}, button(tr("取消"), () => close()), h("button", { class: "btn primary" }, tr("下一步"))));
      form.onsubmit = async (e) => {
        e.preventDefault();
        const a = await act(e.submitter, () => api("POST", "accounts", { provider, name: name.value }));
        if (!a) return;
        last = a; await refresh(); login();
      };
      fill(box, form);
      name.focus();
    };
    const login = () => {
      const a = last, state = h("div", { "aria-live": "polite" });
      const begin = button(tr("開啟登入視窗"), async (e) => { if (await act(e.currentTarget, async () => { await api("POST", "accounts/" + a.id + "/login"); return true; })) { signing = true; closed = false; show(); } }, { class: "primary" });
      let signing = a.signing, closed = false;
      const show = () => fill(state, closed ? h("p", { class: "note warn" }, icon("alert"), tr("登入視窗關閉了，但這個帳號還沒有登入成功。請再開一次。")) : signing ? h("p", { class: "note" }, h("span", { class: "pulse", style: { "margin-top": "8px" } }), tr("已開啟登入視窗，請在瀏覽器完成登入。完成後這裡會自動更新。")) : null);
      const manual = h("div", { class: "stack tight" }, h("small", {}, S.windows ? tr("視窗沒有出現的話，也可以自己在 PowerShell 執行：") : tr("在終端機執行這行，完成後這裡會自動更新：")), command(a.command));
      fill(box, h("p", {}, tr("請用「{0}」這個帳號登入。瀏覽器如果已經登入別的帳號，請先在登入頁切換，或把網址貼到無痕視窗開啟。", a.name)),
        S.windows && h("div", {}, begin), state, manual,
        h("footer", {}, button(a.login ? tr("不換了") : tr("稍後再登入"), () => close(a))));
      show();
      const poll = async () => {
        const r = await api("POST", "accounts/" + a.id + "/check").catch(() => null);
        if (!open) return;
        const ended = r && signing && !r.signing;
        // 原本就登入的帳號，要等這次登入結束或換了人才算完成，不然一打開就會說登入好了
        if (r?.login && (!a.login || ended || r.detail !== a.detail)) { last = r; await refresh().catch(() => {}); return done(); }
        if (r && r.signing !== signing) { signing = r.signing; closed = ended; show(); }
        timer = setTimeout(poll, 2500);
      };
      timer = setTimeout(poll, 1500);
    };
    const done = () => {
      const same = twin(last);
      fill(box, same ? h("p", { class: "note warn" }, icon("alert"), tr("這和「{0}」登入的是同一個帳號（{1}），額度還是共用的。要用另一個帳號，請重新登入。", same, mail(last.detail)))
        : h("p", { class: "note" }, h("span", { style: { color: "var(--good)" } }, icon("check")), tr("登入好了{0}。", (last.detail ? tr("（{0}）", last.detail) : ""))),
      h("footer", {}, same && button(tr("重新登入"), login), h("button", { type: "button", class: "btn primary", autofocus: true, onclick: () => close(last) }, tr("完成"))));
      box.querySelector(".primary").focus();
    };
    if (cur) login(); else naming();
    return box;
  }, { sticky: true }).then((v) => { open = false; clearTimeout(timer); return v; });
}

/** agent 頁卡片裡的帳號清單。 */
export function accountRows(p, redraw) {
  const list = accountsOf(p.id);
  if (!p.multi || !p.installed) return null;
  const rename = (a) => dialog(tr("重新命名帳號"), (close) => {
    const name = h("input", { value: a.name, maxlength: 20, required: true });
    const f = h("form", { class: "stack" }, field(tr("帳號名稱"), name), h("footer", {}, button(tr("取消"), () => close()), h("button", { class: "btn primary" }, tr("儲存"))));
    f.onsubmit = async (e) => { e.preventDefault(); if (await act(e.submitter, () => api("PATCH", "accounts/" + a.id, { name: name.value }))) { await refresh(); redraw(); close(); } };
    return f;
  }, { class: "small" });
  const remove = async (a) => {
    if (!await confirmBox(tr("移除「{0}」？", a.name), tr("這台電腦上的登入，以及這個帳號的 {0} 對話紀錄會一起刪除，無法復原。用量統計會保留，其他帳號不受影響。", p.label), tr("移除"), { danger: true })) return;
    if (await act(null, () => api("DELETE", "accounts/" + a.id))) { await refresh(); redraw(); toast(tr("已移除")); }
  };
  return h("div", { class: "accounts" }, list.map((a) => h("div", {}, h("div", { class: "grow" }, h("b", { class: "clip" }, a.name), a.login && h("small", { class: "clip", title: accountLabel(p.id, a.id) }, [a.plan, whoIs(p.id, a.id)].filter(Boolean).join("・"))), loginTag(a.login),
    h("button", { type: "button", class: "bare", "aria-label": tr("{0} 的選項", a.name), "aria-haspopup": "menu", onclick: (e) => menu(e.currentTarget, [
      { label: a.login ? tr("重新登入") : tr("登入"), icon: "refresh", onclick: async () => { await accountDialog(p.id, a); redraw(); } },
      { label: tr("重新命名"), icon: "edit", onclick: () => rename(a) }, null,
      { label: tr("移除"), icon: "trash", danger: true, onclick: () => remove(a) }]) }, icon("dots")))));
}
