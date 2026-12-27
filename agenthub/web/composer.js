// 輸入框：新任務與對話共用。文字、附件（選取、拖放、貼上）、草稿。
import { h, fill, icon, bytes, toast, touch, upload } from "./ui.js";
import { commandMenu } from "./compact.js";
import { tr } from "./words.js";

export { touch };

/** opt：{key 草稿名稱, placeholder, label, submit(), input(), drop 可拖放的範圍, bar 下方按鈕, commands() 可用的「/」指令, run(指令, 內容) 成功就回傳 true} */
export function composer(opt) {
  const fkey = opt.key + ":files";
  let files = [];
  try { files = JSON.parse(sessionStorage[fkey] || "[]"); } catch { /* 草稿壞掉就當作沒有 */ }
  const list = h("div", { class: "files" }), pick = h("input", { type: "file", multiple: true, hidden: true, onchange: () => { take(pick.files); pick.value = ""; } });
  const area = h("textarea", { rows: 1, value: sessionStorage[opt.key] || "", placeholder: opt.placeholder, "aria-label": opt.label, onkeydown: (e) => {
    if (slash?.key(e)) return;
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229 && !touch) { e.preventDefault(); opt.submit(); }
  }, oninput: () => { sessionStorage[opt.key] = area.value; grow(); slash?.update(); opt.input?.(); }, onpaste: (e) => { if (e.clipboardData.files.length) { e.preventDefault(); take(e.clipboardData.files); } } });
  const set = (v) => { area.value = v; area.dispatchEvent(new Event("input")); };
  /** 指令沒有成功時把打過的字放回去。 */
  const command = async (c, arg) => { const was = area.value; set(""); if (!(await opt.run(c, arg)) && !area.value) set(was); };
  const slash = opt.commands && commandMenu(area, opt.commands, command);
  /** 跟著內容變高。量的時候先撐住外框，上面的對話才不會每打一個字就被推動。 */
  const grow = () => { el.style.minHeight = el.offsetHeight + "px"; area.style.height = "auto"; area.style.height = area.scrollHeight + 2 + "px"; el.style.minHeight = ""; };
  const draw = () => {
    const up = files.filter((u) => u.id);
    if (up.length) sessionStorage[fkey] = JSON.stringify(up); else delete sessionStorage[fkey];
    fill(list, files.map((u) => h("span", { class: "chip" }, icon("file", 16), h("span", { class: "clip" }, u.name), h("small", {}, u.id ? bytes(u.size) : tr("上傳中…")),
    h("button", { type: "button", class: "bare", "aria-label": tr("移除 {0}", u.name), title: tr("移除"), onclick: () => { files = files.filter((x) => x !== u); draw(); } }, icon("x", 14))))); opt.input?.(); };
  const take = (all) => { for (const f of all) {
    const u = { name: f.name || tr("貼上的圖片.png"), size: f.size };
    files.push(u);
    upload(f, u.name).then((r) => { Object.assign(u, r); draw(); }).catch((e) => { files = files.filter((x) => x !== u); draw(); toast(tr("{0}：{1}", u.name, e.message), "bad"); });
  } draw(); };
  const attach = h("button", { type: "button", class: "bare", "aria-label": tr("加入檔案"), title: tr("加入檔案（也可以拖進來或直接貼上）"), onclick: () => pick.click() }, icon("plus", 20));
  const el = h("div", { class: "composer", onclick: (e) => { if (e.target === el || e.target.classList.contains("bar")) area.focus(); } }, slash?.el, area, list, pick, h("div", { class: "bar" }, attach, opt.bar));
  const zone = opt.drop || el;
  zone.addEventListener("dragover", (e) => { if ([...e.dataTransfer.types].includes("Files")) { e.preventDefault(); el.classList.add("drop"); } });
  zone.addEventListener("dragleave", (e) => { if (!zone.contains(e.relatedTarget)) el.classList.remove("drop"); });
  zone.addEventListener("drop", (e) => { el.classList.remove("drop"); if (e.dataTransfer.files.length) { e.preventDefault(); take(e.dataTransfer.files); } });
  setTimeout(() => { draw(); grow(); });
  return { el, area, grow, command,
    get empty() { return !area.value.trim() && !files.length; },
    get uploads() { return files.map((u) => ({ id: u.id, name: u.name })); },
    /** 可以送出嗎；不行時會說明原因。 */
    check() {
      if (this.empty) { area.focus(); return false; }
      if (files.some((u) => !u.id)) { toast(tr("檔案還在上傳，請稍等一下"), "bad"); return false; }
      return true;
    },
    clear() { area.value = ""; files = []; delete sessionStorage[opt.key]; draw(); grow(); if (touch) area.blur(); /* 收起鍵盤，才看得到回覆 */ } };
}
