// 接續之前的任務：選一個任務，看清楚會帶哪些東西過去，不要的可以取消勾選。
import { h, fill, api, act, ago, button, bytes, clock, dialog, icon, markdown, toggle } from "./ui.js";
import { S } from "./app.js";
import { mates } from "./members.js";
import { tr } from "./words.js";

/** 帶哪一則回覆當結論：先選好最像結論的，可以換。 */
function conclusion(got, v, sync) {
  let at = got.best;
  const show = h("div", { class: "carried" }), draw = () => fill(show, markdown(got.said.find((x) => x.id === at).text));
  const line = (x) => clock(x.ts) + "　" + x.text.replace(/[#*`>|]/g, "").replace(/\s+/g, " ").slice(0, 40);
  draw();
  return h("div", { class: "stack tight" }, toggle(tr("leader 的結論"), true, (x) => { v.text = x ? at : 0; show.hidden = !x; sync(); }),
    got.said.length > 1 && h("select", { "aria-label": tr("帶入哪一則回覆"), onchange: (e) => { at = Number(e.target.value); if (v.text) v.text = at; draw(); } }, got.said.map((x) => h("option", { value: x.id, selected: x.id === at }, line(x)))), show);
}

/** 選好後回傳 {mission, title, text, files, names, project}；取消回傳 undefined。at：先選好的任務。 */
export async function pickCarry(at) {
  const old = await api("GET", "missions?archived=1").catch(() => []), all = [...S.missions, ...old];
  return dialog(tr("接續之前的任務"), (close) => {
    const box = h("div", { class: "stack" });
    const list = () => fill(box, h("p", { class: "muted" }, tr("選一個任務。它的結論和檔案會交給新任務的 leader，整段對話不會帶過去，比較省額度。")),
      all.length ? h("div", { class: "menulist tall" }, all.map((m) => h("button", { type: "button", class: "btn", onclick: () => look(m.id) }, h("span", { class: "grow clip" }, m.title), h("small", { class: "muted" }, (m.archived ? tr("已封存・") : "") + ago(m.updated))))) : h("p", { class: "note" }, icon("info"), tr("還沒有其他任務。")));
    async function look(id) {
      const got = await act(null, () => api("GET", "missions/" + id + "/carry"));
      if (!got) return at ? close() : null;
      const on = new Set(got.files.filter((f) => f.given).map((f) => f.id)), v = { text: got.best, project: !!got.project_dir };
      const file = (f) => h("label", { class: "addrow" }, h("input", { type: "checkbox", checked: on.has(f.id), onchange: (e) => { if (e.target.checked) on.add(f.id); else on.delete(f.id); sync(); } }), icon("file", 16), h("span", { class: "grow clip", title: f.name }, f.name), h("small", { class: "muted num" }, bytes(f.size)));
      const given = got.files.filter((f) => f.given), rest = got.files.filter((f) => !f.given);
      const ok = button(tr("帶入"), () => close({ mission: id, title: got.title, text: v.text, files: [...on], names: got.files.filter((f) => on.has(f.id)).map((f) => f.name), project: v.project ? got.project_dir : "" }), { class: "primary" });
      const sync = () => { ok.disabled = !v.text && !on.size && !v.project; };
      fill(box, h("p", {}, tr("從「{0}」帶入：", got.title)),
        got.said.length ? conclusion(got, v, sync) : h("p", { class: "note" }, icon("info"), tr("這個任務還沒有結論。")),
        given.length > 0 && h("div", { class: "stack tight" }, h("h3", {}, tr("做好的檔案")), given.map(file)),
        rest.length > 0 && h("details", {}, h("summary", { class: "muted" }, tr("其他檔案（{0}）", rest.length)), h("div", { class: "stack tight" }, rest.map(file))),
        got.project_dir && toggle(tr("在同一個專案資料夾工作"), true, (x) => { v.project = x; sync(); }, got.project_dir),
        mates().length > 0 && h("p", { class: "note" }, icon("info"), tr("新任務的組員都看得到帶入的內容。")),
        h("footer", {}, !at && button(tr("換一個任務"), list, { class: "plain" }), h("span", { class: "grow" }), button(tr("取消"), () => close()), ok));
      sync();
    }
    if (at) look(at); else list();
    return box;
  });
}
