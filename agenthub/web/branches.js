// 右側面板的「分支」：每個 agent 在自己的分支上改了什麼，由使用者決定合併回專案。
import { h, fill, api, act, icon, avatar, button, dialog, empty, toast } from "./ui.js";
import { tr } from "./words.js";

/** 修改內容：增加的行綠底、刪掉的行紅底。 */
export function patchView(text) {
  const out = [];
  for (const line of text.split("\n")) {
    if (/^(index |old mode|new mode|similarity|new file mode|deleted file mode|--- |\+\+\+ |rename )/.test(line)) continue;
    const m = line.match(/^diff --git "?a\/(.*?)"? "?b\/(.*?)"?$/);
    if (m) { out.push(h("b", { class: "d-file" }, m[2])); continue; }
    const k = line.startsWith("@@") ? "d-at" : line[0] === "+" ? "d-add" : line[0] === "-" ? "d-del" : "";
    out.push(h("span", { class: k }, line.startsWith("@@") ? line.replace(/^@@ -(\d+).*? \+(\d+).*?@@/, (_, a, b) => tr("第 {0} 行", b)) : line || " "));
  }
  return h("pre", { class: "patch", tabindex: 0 }, out);
}

export function branchPane(ctx) {
  const el = h("div", { class: "p-body" }), path = "missions/" + ctx.id;
  let data = null, sig = "", last = 0, busy = false;

  async function look(row, file) {
    const r = await act(null, () => api("GET", path + "/patch?who=" + row.agent_id + "&path=" + encodeURIComponent(file || "")));
    if (r) dialog(file || tr("{0} 的修改", row.name), (close) => [r.text ? patchView(r.text) : h("p", { class: "muted" }, tr("沒有可以顯示的文字內容。")), r.more && h("p", { class: "muted" }, tr("內容很長，只顯示前面一部分。")), h("footer", {}, button(tr("關閉"), () => close()))], { class: "patchbox" });
  }
  async function land(row, btn) {
    const p = data.project;
    const ok = await dialog(tr("把 {0} 的分支合併進專案？", row.name), (close) => [
      h("p", { class: "lead" }, tr("會在專案的「{0}」分支上多一個合併的 commit，改到 {1} 個檔案。不會推送到網路上。", p.branch, row.files.length)),
      h("p", { class: "muted" }, tr("兩邊改到同一段時不會硬合併，專案會維持原樣。")),
      h("footer", {}, button(tr("取消"), () => close(false)), button(tr("合併"), () => close(true), { class: "primary" }))]);
    if (!ok) return;
    const r = await act(btn, () => api("POST", path + "/land", { who: row.agent_id }));
    if (r?.conflict) {
      const go = await dialog(tr("有 {0} 個檔案兩邊都改了", r.conflict.length), (close) => [
        h("p", { class: "lead" }, tr("專案沒有被改動。可以請 {0} 先把專案的新內容合併進他的分支、解決衝突，再合併一次。", row.name)),
        h("ul", { class: "clashes mono" }, r.conflict.slice(0, 12).map((f) => h("li", {}, f))),
        h("footer", {}, button(tr("先不要"), () => close(false)), button(tr("請 {0} 解決", row.name), () => close(true), { class: "primary" }))]);
      if (go) await act(btn, () => api("POST", path + "/messages", { to: [row.agent_id], text: tr("專案裡有新的修改和你的分支衝突。請用 merge_work 把「專案」合併進你的分支，解決衝突並確認可以用，完成後告訴我。") }), tr("已經請 {0} 處理", row.name));
    } else if (r) toast(tr("已合併進專案"), "good");
    reload();
  }
  function card(row) {
    const add = row.files.reduce((n, f) => n + (f.add || 0), 0), del = row.files.reduce((n, f) => n + (f.del || 0), 0), all = 6;
    const files = h("div", {}), draw = (n) => fill(files, row.files.slice(0, n).map((f) => h("div", { class: "filerow" }, h("button", { type: "button", title: f.path, onclick: () => look(row, f.path) }, icon("file", 16), h("span", { class: "grow clip" }, f.path), count(f.add, f.del)))),
      row.files.length > n && button(tr("再顯示 {0} 個檔案", row.files.length - n), () => draw(row.files.length), { class: "tiny" }));
    draw(all);
    return h("div", { class: "member" }, h("div", { class: "top" }, avatar(ctx.mem(row.agent_id)), h("div", {}, h("div", { class: "who" }, h("b", { class: "clip" }, row.name), row.leader && h("span", { class: "tag lead" }, "leader"), row.merged && h("span", { class: "tag good" }, tr("已在專案裡"))),
      h("small", { class: "mono clip", title: row.branch, style: { display: "block" } }, row.branch))),
    row.gone ? h("p", { class: "muted" }, tr("這個分支已經不在專案裡。")) : row.files.length ? [files, h("div", { class: "row" }, h("small", { class: "grow" }, tr("{0} 個檔案", row.files.length), " ", count(add, del)),
      button(tr("看全部修改"), () => look(row), { class: "tiny" }), !row.merged && button(tr("合併進專案"), (e) => land(row, e.currentTarget), { class: "tiny" + (row.leader ? " primary" : ""), disabled: row.running, title: row.running ? tr("他還在工作，等這一回合結束") : "" }))]
      : h("p", { class: "muted" }, row.running ? tr("正在工作，做完這一回合才會出現。") : tr("還沒有修改。")));
  }
  const count = (a, b) => h("span", { class: "num d-count" }, a !== null && h("span", { class: "plus" }, "+" + a), b !== null && h("span", { class: "minus" }, "−" + b), a === null && h("span", { class: "muted" }, tr("二進位檔")));

  function paint() {
    if (!data) return;
    const p = data.project, top = el.scrollTop;
    fill(el, h("p", { class: "muted" }, tr("每個 agent 在自己的分支上改，不會互相覆蓋，也不會動到專案。leader 會收齊大家的成果，通常合併 leader 的就好。")),
      p.why ? h("p", { class: "note warn" }, icon("alert"), p.why) : p.dirty ? h("p", { class: "note" }, icon("info"), tr("專案裡有 {0} 個檔案改了還沒 commit，agent 看不到這些修改。", p.dirty)) : null,
      data.rows.length ? data.rows.map(card) : empty(tr("還沒有分支"), tr("agent 開始工作後，他的分支會出現在這裡。")));
    el.scrollTop = top;
  }
  async function reload() {
    if (busy) return;
    busy = true; last = Date.now();
    try {
      const x = await api("GET", path + "/branches"), now = JSON.stringify(x);
      if (now !== sig) { sig = now; data = x; paint(); }
    } catch (e) { if (!data) fill(el, empty(tr("讀不到分支"), e.message)); } finally { busy = false; }
  }
  let turns = "";
  return { el, draw: () => { const now = ctx.data().members.map((x) => x.state).join() + ctx.data().messages.at(-1)?.id; if (now !== turns) { turns = now; reload(); } }, refresh: () => { if (Date.now() - last > 3000) reload(); }, close: () => {} };
}
