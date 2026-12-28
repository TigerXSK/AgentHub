// 組員：開放團隊、邀請、決定提供哪些 agent 和每天最多多少、看大家的用量；加入別人的團隊。
import { h, fill, api, localApi, act, SPACE, icon, avatar, ago, button, confirmBox, copyText, dialog, field, menu, meter, modelName, money, num, segments, SPANS, lastSpan, select, toast, toggle, withHelp } from "./ui.js";
import { S, SPACE_HOME, active, canManage, eachAgent, modelsOf, refresh, rootOf, talkOf } from "./app.js";
import { quotaCards, quotaGroups } from "./quota.js";
import { face } from "./mission.js";
import { PERM, canDo, limitText, rangeDialog } from "./range.js";
import { firstModel, PRODUCTS, ready } from "./roster.js";
import { devicesDialog } from "./members.js";
import { tr } from "./words.js";

const titles = (ids) => ids.map((id) => S.missions.find((m) => m.id === id)?.title).filter(Boolean).join(tr("、")) || tr("已封存或刪除的任務");
const WHERE = { windows: "Windows", mac: "macOS", darwin: "macOS", linux: "Linux" };
const day = (ts) => { const d = new Date(ts * 1000); return tr("{0} 月 {1} 日", d.getMonth() + 1, d.getDate()); };

/** 邀請碼裡寫的：n 是誰的團隊，w 是已經在團隊裡的那個人。看不懂就當作沒有。 */
function peek(code) {
  try { return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(code.slice(3).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)))); } catch { return null; }
}

/** 加入別人的團隊。given 是已經知道的邀請碼（從 agent 那裡打開的），就不用再貼。 */
export function joinDialog(given = "") {
  const to = given && peek(given);
  return dialog(to ? tr("加入「{0}」的團隊", to.n) : tr("加入別人的任務"), (close) => {
    const text = h("textarea", { rows: 3, required: true, placeholder: tr("貼上邀請碼（AH- 開頭）"), spellcheck: "false", class: "mono", autofocus: !to }), name = h("input", { value: to?.w || (SPACE ? "" : S.me.name || ""), readonly: !!to?.w, autofocus: !!to, maxlength: 20, required: true, placeholder: tr("大家看到的名字") }), addr = h("input", { placeholder: tr("例如 192.168.1.20:8766"), spellcheck: "false" });
    text.value = given;
    return h("form", { onsubmit: async (e) => {
      e.preventDefault();
      const t = await act(e.submitter, () => localApi("POST", "teams", { code: text.value.trim(), name: name.value, address: addr.value.trim() }));
      if (!t) return;
      close(t);
      const id = t.id || t.teams?.at(-1)?.id;
      if (id) location.href = "/t/" + id + "/#/people"; else refresh();
    } }, h("p", { class: "muted" }, tr("加入後，你看得到有你參加的任務，可以一起討論，也可以提供自己電腦上的 agent 給大家用。你的登入和檔案都留在自己的電腦上。")),
    to ? null : field(tr("邀請碼"), text, tr("AH- 開頭的一長串。把對方傳來的整段話貼上也可以。")), field(tr("你的名字"), name, to ? (to.w ? tr("名字已經定好了，不用再填。") : tr("團隊裡的人會看到這個名字。")) : tr("已經用瀏覽器加入過的話，會沿用原本的名字。")),
    h("details", {}, h("summary", { class: "muted" }, tr("連不上的時候，自己填對方的位址")), h("div", { style: { "margin-top": "8px" } }, field(tr("位址"), addr, tr("一般不用填。只有對方特別給你一個位址時才需要。")))),
    h("footer", {}, button(tr("取消"), () => close()), h("button", { class: "btn primary" }, tr("加入"))));
  }, { sticky: true });
}

/** 一個人在一個任務裡能做什麼。 */
const ROLES = [[false, tr("可以下指令"), tr("傳訊息、暫停，也看得到全部進度。")], [true, tr("唯讀"), tr("只看得到進度、檔案和用量。他仍然可以提供自己的 agent，並管理它們。")]];

/** 貼給自己的 agent 就能加入的一段話。who 有值代表他已經用瀏覽器進來過，不用再取名字。 */
const forAgent = (team, code, who = "") => tr("請幫我加入「{0}」的 AgentHub 團隊，讓這台電腦上的 agent 可以和團隊一起工作。\n\n1. 把 {1} 抓到 ~/.agenthub/app（已經有的話就更新），先讀裡面的 skills/agenthub/SKILL.md，照「Join a team」那一段做。\n2. 先問我想怎麼加入：在這台電腦的瀏覽器裡自己點，或在這裡回答你。這台沒有瀏覽器的話，直接在這裡問。\n3. 在這裡回答的話，加入之前要問我：{2}要提供哪些 agent、別人請他們做事時可以在我的電腦上做到哪裡（只能看檔案／可以改任務的檔案／還可以執行程式）、我的額度用到多少就先不幫別人做事。完成後把網頁連結給我，我要用瀏覽器看團隊的進度。\n\n邀請碼（只給我用，不要寫進任何檔案，也不要貼到別的地方）：\n{3}", team, S.repo, (who ? "" : tr("團隊裡要顯示的名字、")), code);
/** 自己的另一台電腦：只要問一件事，從這裡叫那邊的 agent 時最多做到哪裡。 */
const forMine = (team, code) => tr("這是我自己的電腦，請幫我接上我另一台電腦上的 AgentHub（「{0}」），讓我從那邊叫這裡的 agent 和開過的對話。\n\n1. 把 {1} 抓到 ~/.agenthub/app（已經有的話就更新，並重新啟動），先讀裡面的 skills/agenthub/SKILL.md，照「Connect the user's own computer」那一段做。\n2. 加入之前先問我：從那邊叫這裡的 agent 時，最多做到哪裡（只能看檔案／可以改檔案／還可以執行程式）？同意後，那邊看得到這台電腦所有的 agent，和所有對話的標題。\n\n邀請碼（只給我用，不要寫進任何檔案，也不要貼到別的地方）：\n{2}", team, S.repo, code);
const agentBox = (text) => [h("div", { class: "codebox", style: { "white-space": "pre-wrap", "max-height": "210px", overflow: "auto" }, tabindex: "0" }, text), h("div", { class: "row" }, button(tr("複製這段話"), () => copyText(text), { class: "primary", icon: "copy" }))];

/** 登入連結：進來還是同一個人。p 省略時是給自己的其他裝置。 */
async function loginLink(p) {
  const r = await act(null, () => api("POST", p ? "people/again/" + p.id : "people/again"));
  if (r) await dialog(p ? tr("給 {0} 的登入連結", p.name) : tr("在別的裝置登入"), (close) => [h("p", {}, tr("{0}點開就是「{1}」，不用再填名字。用一次就失效，{2} 前有效。", (p ? tr("傳給他，") : tr("在另一個裝置")), r.name, day(r.expires))), h("div", { class: "codebox mono" }, r.link),
    h("div", { class: "row" }, button(tr("複製連結"), () => copyText(r.link), { class: "primary", icon: "copy" }), button(tr("只複製通行碼"), () => copyText(r.passcode))),
    h("small", {}, tr("通行碼是連結最後的 16 碼。已經打開登入畫面的話，輸入它就好。"), " ", tr("之前給的、還沒用過的連結已經停用。")),
    toggle(tr("其他瀏覽器一起登出"), false, (on) => act(null, () => api("PATCH", p ? "people/again/" + p.id : "people/again", { solo: on })), tr("用了這個連結才會登出。不打開的話，已經登入的裝置都還能繼續用。")),
    h("footer", {}, button(tr("完成"), () => close()))], { class: "small" });
}

/** 對方現在是哪一種情況：決定要傳什麼給他。 */
const KINDS = [["agent", tr("有 Claude Code 或 Codex，還沒有 AgentHub")], ["hub", tr("已經有 AgentHub")], ["web", tr("只用瀏覽器，手機也可以")]];

/** 在任務裡按邀請：先拿「組員」頁的資料。 */
export async function openInvite(mission) {
  const v = await act(null, () => api("GET", "people"));
  if (v) inviteDialog(v, () => refresh(), mission);
}
/** 從別的頁面加入自己的另一台電腦。 */
export async function addMyComputer() {
  const v = await act(null, () => api("GET", "people"));
  if (v) inviteDialog(v, () => refresh(), null, true);
}
/** 邀請：還沒開放就順便開放，不用先去找開關。v 是「組員」頁目前的資料；mission 是要邀請他參加的任務，沒有就讓使用者選。 */
function inviteDialog(v, done, mission = null, own = false) {
  let gone = false;
  return dialog(own ? tr("加入我的另一台電腦或手機") : mission ? tr("邀請組員參加「{0}」", mission.title) : tr("邀請組員"), (close) => {
    const box = h("div", { class: "stack" }), here = S.agents.filter((a) => !a.archived && !a.owner && a.provider !== "live" && !talkOf(a)), real = here.filter((a) => a.provider !== "demo"), mine = real.length ? real : here, lent = S.agents.some((a) => !a.archived && (a.owner ? a.remote?.on : a.share?.on)), pub = v.public, lend = new Set();
    let kind = "agent", uses = 1, days = 7, readonly = false, opener = false, approve = null, far = !!pub?.wanted, join = mission?.id || "";
    const which = h("select", { required: true, onchange: () => { join = which.value === "-" ? "" : which.value; } }, h("option", { value: "", disabled: true, selected: !own }, tr("請選擇")), S.missions.map((m) => h("option", { value: m.id }, m.title)), h("option", { value: "-", selected: own }, tr("先不選，之後再加")));
    const group = (title, body) => h("fieldset", { class: "plain" }, h("legend", {}, title), body);
    const pick = (name, list, cur, set) => h("div", { class: "radio" }, list.map(([x, a]) => h("label", {}, h("input", { type: "radio", name, checked: x === cur, onchange: () => set(x) }), h("span", { class: "grow" }, a))));
    const openRow = h("div", { class: "checks" }, h("label", {}, h("input", { type: "checkbox", onchange: (e) => { opener = e.target.checked; } }), h("span", {}, tr("也可以自己開新任務"), h("small", {}, tr("用的是大家提供的 agent 和額度")))));
    const label = h("input", { maxlength: 20, required: true, autofocus: true, placeholder: tr("例如：實驗室伺服器") });
    const farNote = farWarning(), gate = h("input", { type: "checkbox", onchange: (e) => { approve = e.target.checked; } });
    const drawNote = () => { farNote.hidden = !far || pub?.wanted; gate.checked = approve ?? (far || uses > 1); };
    const many = h("input", { type: "number", min: 2, max: 50, step: 1, value: 2, "aria-label": tr("可以邀請幾個人"), disabled: true, oninput: () => { uses = Number(many.value); } });
    const count = (x) => { many.disabled = !x; uses = x ? Number(many.value) : 1; drawNote(); if (x) many.focus(); };
    const make = async () => { const r = await api("POST", "people/invite", { ...(own ? { own: label.value.trim() } : {}), uses, days, readonly, opener: opener && !readonly, approve: gate.checked, missions: join ? [join] : [] }); if (!gone) show(r); done(); return true; };
    const ask = () => fill(box, h("form", { class: "stack", onsubmit: (e) => { e.preventDefault(); act(e.submitter, async () => {
      if (!v.on || far && !pub?.wanted) v = await api("PATCH", "people", { on: true, ...(far ? { public: true } : {}) });
      if (!v.on) throw new Error(v.error || tr("沒有開放成功，請再試一次"));
      for (const a of lend) await api("PATCH", "people/share", { agent: a.id, on: true, allow: a.permission === "read" ? "read" : "edit" });
      done();
      return far && !(v.public?.state === "on" && v.public.ready) ? wait() : make();
    }); } },
      !own && h("div", { class: "note" }, icon("info"), h("div", { class: "grow stack tight" }, h("span", {}, v.people.length > 1 ? tr("已經在團隊裡的人換手機或電腦，或是要加你自己的裝置，不用這樣邀請。") : tr("要加你自己的另一台電腦或手機，不用這樣邀請。")),
        h("div", { class: "row" }, v.people.length > 1 && button(tr("給他登入連結"), (e) => menu(e.currentTarget, v.people.filter((p) => !p.host).map((p) => ({ label: p.name, icon: "people", onclick: () => { close(); loginLink(p); } }))), { class: "tiny" }), button(tr("加我的裝置"), () => { close(); inviteDialog(v, done, mission, true); }, { class: "tiny" })))),
      own && field(tr("這台叫什麼名字？"), label, tr("會列在你的名字底下。")),
      group(own ? tr("那台現在是哪一種情況？") : tr("對方現在是哪一種情況？"), pick("kind", KINDS, kind, (x) => { kind = x; })),
      !mission && S.missions.length > 0 && field(own ? tr("讓那台參加哪個任務？") : tr("邀請他參加哪個任務？"), which, own ? tr("其他任務在那台上看不到，之後隨時可以再加。") : tr("其他任務他都看不到。")),
      pub && !pub.wanted && group(own ? tr("那台和這台在同一個網路嗎？") : tr("他和你在同一個網路嗎？"), pick("where", [[false, tr("同一個網路（同一個 Wi‑Fi、辦公室或實驗室）")], [true, tr("在別的地方")]], far, (x) => { far = x; drawNote(); })), farNote,
      group(own ? tr("在那台上可以下指令，還是只能看？") : tr("他可以下指令，還是只能看？"), pick("role", [[false, tr("可以下指令")], [true, tr("只能看進度（唯讀）")]], readonly, (x) => { readonly = x; openRow.hidden = x; })),
      openRow,
      !own && group(tr("可以邀請幾個人？"), h("div", { class: "radio" }, h("label", {}, h("input", { type: "radio", name: "uses", checked: true, onchange: () => count(false) }), h("span", { class: "grow" }, tr("只能邀請 1 個人"))),
        h("label", {}, h("input", { type: "radio", name: "uses", onchange: () => count(true) }), h("span", { class: "grow" }, tr("設定人數")), many))),
      h("div", { class: "checks" }, h("label", {}, gate, h("span", {}, tr("進來前要先經過我同意")))),
      !own && !lent && mine.length > 0 && group(tr("讓他用你的哪些 agent"), h("div", { class: "checks" }, mine.filter((a) => !S.providers.find((p) => p.id === a.provider)?.loose).map((a) => h("label", {}, h("input", { type: "checkbox", onchange: (e) => { if (e.target.checked) lend.add(a); else lend.delete(a); } }), h("span", {}, a.name, h("small", {}, a.permission === "read" ? tr("只能看檔案") : tr("可以改這個任務的檔案"), tr("；"), limitText(null, a.gauge?.by) === tr("沒有設上限") ? tr("用的是你的額度") : limitText(null, a.gauge?.by)))))),
        ),
      !own && !lent && h("small", {}, mine.length ? tr("都不勾也可以，之後在「組員」頁隨時能改。") : tr("團隊裡還沒有 agent，要等有人提供，任務才能開始。")),
      h("details", {}, h("summary", { class: "muted" }, tr("改有效期限")), h("div", { style: { "margin-top": "10px" } }, field(tr("幾天內有效"), select([1, 3, 7, 30].map((x) => ({ value: String(x), label: tr("{0} 天", x) })), "7", (x) => { days = Number(x); })))),
      !v.on && h("p", { class: "note" }, icon("info"), tr("這台電腦會開始接受加密連線，只有拿到邀請的人進得來。{0}你沒有加他進去的任務，他都看不到。", (S.windows ? tr("Windows 跳出防火牆詢問時，請按「允許」。") : ""))),
      h("footer", {}, button(tr("取消"), () => close()), h("button", { class: "btn primary" }, own ? tr("下一步") : tr("產生邀請")))));
    /** 等公開網址準備好，好了就自動產生邀請。 */
    const wait = () => {
      const state = h("div");
      fill(box, h("p", {}, tr("正在準備讓別的地方也能連進來的網址，好了會自動產生邀請。")), state, h("footer", {}, button(tr("先給同一個網路的人用"), () => { far = false; stop = true; act(null, make); }), button(tr("關閉"), () => close())));
      let stop = false;
      const look = async () => {
        if (stop || gone) return;
        try { v = await api("GET", "people"); } catch { /* 下一次再看 */ }
        if (stop || gone) return;
        fill(state, publicState(v.public));
        if (v.public?.state === "on" && v.public.ready) { stop = true; return act(null, make); }
        setTimeout(look, 2000);
      };
      look();
      return true;
    };
    const show = (r) => {
      const msg = tr("{0} 邀請你加入 AgentHub 團隊，點這個連結、填名字就能進來：\n{1}{2}", S.me.name, r.link, (r.anywhere ? "" : tr("\n（要和我在同一個網路。瀏覽器會先提醒「連線不是私人連線」，按「進階」，再按「繼續前往」就能進來。）")));
      const pass = h("details", {}, h("summary", { class: "muted" }, tr("連結打不開的時候")), h("div", { class: "stack tight", style: { "margin-top": "10px" } }, h("small", {}, own ? tr("在那台自己打開這個網址，再輸入通行碼。") : tr("請他自己打開這個網址，再輸入通行碼。和上面的連結是同一份邀請。")),
        r.urls.length ? r.urls.map((u) => h("div", { class: "cmd" }, h("code", {}, u), h("button", { type: "button", class: "bare", "aria-label": tr("複製網址"), title: tr("複製"), onclick: () => copyText(u) }, icon("copy", 16)))) : h("p", { class: "note warn" }, icon("alert"), tr("找不到其他人連得到的位址，請檢查這台電腦的網路。")), h("div", { class: "big-code mono" }, r.passcode)));
      const what = h("div"), who = r.uses === 1 ? tr("對方") : tr("他們"), end = day(r.expires);
      const send = own ? {
        agent: () => [h("p", {}, tr("在那台電腦上，把這段話貼給 Claude Code 或 Codex。它會自己抓程式，再問你最多做到哪裡。沒有瀏覽器的伺服器也可以。")), agentBox(forMine(S.me.name, r.code))],
        hub: () => [h("p", {}, tr("在那台電腦的 AgentHub 按左下角的名字，選「加入別人的任務」，再貼上這個邀請碼。連上後，在那台的「組員」頁按「讓我叫這裡的 agent」。")), h("div", { class: "codebox mono" }, r.code), h("div", { class: "row" }, button(tr("複製邀請碼"), () => copyText(r.code), { class: "primary", icon: "copy" }))],
        web: () => [h("p", {}, tr("在那台打開這個連結就進去了，不用填名字。")), h("div", { class: "codebox mono" }, r.link), h("div", { class: "row" }, button(tr("複製連結"), () => copyText(r.link), { class: "primary", icon: "copy" }), button(tr("只複製通行碼"), () => copyText(r.passcode))), pass],
      } : {
        agent: () => [h("p", {}, tr("把這段話傳給{0}，請他貼給自己的 Claude Code 或 Codex。agent 會自己抓程式，再讓他選要在瀏覽器裡點，還是在對話裡回答。沒有瀏覽器的伺服器也可以，完成後會給他一個網頁連結。", who)), agentBox(forAgent(S.me.name, r.code))],
        hub: () => [h("p", {}, tr("把邀請碼傳給{0}，請他在自己的 AgentHub 按左下角的名字，選「加入別人的任務」，再貼上。", who)), h("div", { class: "codebox mono" }, r.code), h("div", { class: "row" }, button(tr("複製邀請碼"), () => copyText(r.code), { class: "primary", icon: "copy" }))],
        web: () => [h("p", {}, tr("把這個連結傳給{0}，點開、填名字就進來了，不用安裝，也不用註冊。{1}之後想帶自己的 agent，在「組員」頁就能加。", who, (r.readonly ? tr("這份邀請是唯讀：可以看進度，不能下指令。") : tr("可以看進度、下指令，做事的是你和其他組員提供的 agent，用的是提供者的額度。")))),
          h("div", { class: "codebox mono" }, r.link), h("div", { class: "row" }, button(tr("複製邀請訊息"), () => copyText(msg), { class: "primary", icon: "copy" }), button(tr("只複製連結"), () => copyText(r.link)), button(tr("只複製通行碼"), () => copyText(r.passcode))), pass],
      };
      const warn = h("small", {}, tr("用瀏覽器打開時會先警告「連線不是私人連線」，因為憑證是這台電腦自己產生的；按「進階」再繼續就能進去。"));
      const draw = () => { fill(what, h("section", { class: "stack tight" }, send[kind]())); warn.hidden = kind !== "web"; };
      draw();
      fill(box, what, h("small", {}, own ? (r.approve ? tr("用一次就失效，{0} 前有效，只會顯示這一次。那台連上後，要在「組員」頁按同意才進得來。", end) : tr("用一次就失效，{0} 前有效，只會顯示這一次。別傳給其他人，拿到的人就能進來。", end)) : (r.uses === 1 ? tr("只能給 1 個人用。要邀請別人，就再開一次邀請。") : tr("合計最多 {0} 個人用。要邀請更多人，就再開一次邀請。", r.uses)) + " ", !own && (r.approve ? tr("{0} 前有效，只會顯示這一次。拿到的人填好名字後，要等你在「組員」頁按同意才進得來。", end) : tr("{0} 前有效，只會顯示這一次。請私下傳給本人；拿到的人就能進來。", end))),
        r.anywhere ? h("div", { class: "note warn" }, icon("alert"), h("span", {}, tr("這份邀請在網路上任何地方都能用。請用私訊傳給本人，不要貼在群組或公開的地方。"))) : h("div", { class: "note warn" }, icon("alert"), h("div", { class: "grow stack tight" }, h("b", {}, tr("這份邀請只有同一個網路的人能用")), h("small", {}, own ? tr("那台在別的網路的話，請先到「組員」頁打開「從任何地方加入」，再產生一次。") : tr("對方在別的地方，請先到「組員」頁打開「從任何地方加入」，再產生一次。")), warn)),
        h("details", {}, h("summary", { class: "muted" }, own ? tr("那台是別種情況？") : tr("對方是別種情況？")), h("div", { style: { "margin-top": "10px" } }, pick("other", KINDS, kind, (x) => { kind = x; draw(); }))),
        h("footer", {}, button(tr("完成"), () => close(), { class: "primary" })));
    };
    ask(); drawNote();
    return box;
  }, { sticky: true }).finally(() => { gone = true; });
}

/** 關掉公開網址。有人正從那裡連進來，就先問一次，寫出誰會離線。沒有關就回傳空的。 */
export async function closePublic() {
  const far = (await api("GET", "people")).people.filter((p) => p.far && (p.online || p.looking)).map((p) => p.name).join(tr("、"));
  if (far && !await confirmBox(tr("關掉公開網址？"), tr("現在從公開網址連進來的是 {0}，關掉後就會離線。重新打開，會自己連回來。", far), tr("關掉"), { danger: true })) return null;
  return api("PATCH", "people", { public: false });
}
/** 打開公開網址之前要知道的事。 */
const FAR = () => [tr("這台電腦會有一個公開的網址，網路上任何人都看得到登入畫面。"), tr("拿到邀請的人就可能進來。可以下指令的人，能請你提供的 agent 做事。"), tr("沒有人要從外網連進來時請關掉。開著的時候，左邊會一直有提醒。"), tr("這台電腦要裝 Tailscale（免費），對方什麼都不用裝。電腦在 Tailscale 上的名字會出現在網址裡，也會留在公開的憑證紀錄中。")];
const farWarning = () => h("div", { class: "note warn" }, icon("alert"), h("ul", { class: "facts" }, FAR().map((x) => h("li", {}, x))));

/** 公開網址目前的狀態，以及需要使用者做什麼。 */
function publicState(p, again) {
  const web = (href, text) => h("a", { class: "btn primary", href, target: "_blank", rel: "noopener" }, text);
  return {
    starting: () => h("p", { class: "note" }, h("span", { class: "dot pulse" }), tr("正在向 Tailscale 要一個公開網址…")),
    approve: () => h("div", { class: "note warn" }, icon("alert"), h("div", { class: "grow stack tight" }, h("b", {}, tr("還差一步：請你在 Tailscale 按同意")), h("small", {}, tr("只有第一次需要。同意之後這裡會自動完成。")), h("div", {}, web(p.approve, tr("打開 Tailscale 的同意頁"))))),
    on: () => h("div", { class: "note good" }, icon("check"), h("div", { class: "grow stack tight" }, h("span", {}, p.ready ? tr("已開好。之後產生的邀請連結，在哪裡都打得開。") : tr("網址有了，正在準備憑證。第一次可能要等幾分鐘。")), h("small", { style: { "overflow-wrap": "anywhere" } }, p.url))),
    lost: () => h("div", { class: "note warn" }, icon("alert"), h("div", { class: "grow stack tight" }, h("span", {}, tr("公開網址在 Tailscale 那邊被關掉了，現在從外網連不進來。")), again && h("div", {}, button(tr("重新打開"), again, { class: "primary" })))),
    error: () => h("div", { class: "note bad" }, icon("alert"), h("div", { class: "grow stack tight" }, h("span", {}, p.error), p.installed ? h("small", {}, tr("處理好之後會自己再試，不用重開。")) : h("div", {}, web("https://tailscale.com/download", tr("下載 Tailscale"))))),
  }[p?.state]?.() || null;
}

export function peopleView() {
  const page = h("div", { class: "page narrow" }), host = S.me.host && !SPACE;
  let v = null, mine = null, team = null, use = null, said = null, days = lastSpan(localStorage.teamDays), closed = false;

  async function load() {
    try {
      if (host) v = await api("GET", "people");
      else { v = await api("GET", "people"); if (SPACE) { mine = await localApi("GET", "teams"); team = mine.teams.find((t) => t.id === SPACE); } }
      if (!host || v.people.length > 1) use = await api("GET", "people/usage?days=" + days);
    } catch (e) { if (!closed && !v) fill(page, h("div", { class: "center" }, h("p", {}, e.message))); return; }
    if (!closed) draw();
  }
  const change = (btn, body, done) => act(btn, async () => { v = await api("PATCH", "people", body); await refresh(); draw(); return true; }, done);

  function draw() {
    if (page.contains(document.activeElement) && document.activeElement.matches("input:not([type=checkbox])")) return;
    const was = new Map([...page.querySelectorAll("details[data-id]")].map((x) => [x.dataset.id, x.open]));
    const own = (host ? S.teams : [team]).filter((t) => t?.own && !t.out).map(talksBox);
    fill(page, h("header", {}, h("div", {}, h("h1", {}, host ? tr("組員") : tr("{0} 的團隊", S.team_name)), h("p", {}, host ? tr("每個任務有自己的組員。這裡也看得到他們提供的 agent。") : tr("這裡是團隊裡的人、大家提供的 agent 和用量。"))),
      host ? h("div", { class: "row" }, button(tr("加入別人的任務"), () => joinDialog()), (v.on || v.people.length > 1) && button(tr("邀請組員"), () => inviteDialog(v, load), { class: "primary", icon: "plus" })) : null),
    host && askBox(), host && (v.wanted || v.people.length > 1 ? hostBox() : startBox()), host && nobody(), host && ownBox(), host && callBox(), own, ...(SPACE && team && !Object.keys(team.shares).length ? [shareBox(), tasksBox(), peopleBox()] : [tasksBox(), (!host || v.people.length > 1 || v.on) && peopleBox(), shareBox()]), use && use.people.length ? usageBox() : null, limitsBox(), host ? teamsBox() : leaveBox());
    for (const x of page.querySelectorAll("details[data-id]")) if (was.has(x.dataset.id)) x.open = was.get(x.dataset.id);       // 打開或收起的地方，重畫後不變
  }

  // ---- 開放 ----
  /** 還沒有和別人一起用過：只有一個按鈕，其他都在邀請的時候問。 */
  function startBox() {
    return h("section", { class: "card stack" }, h("h2", {}, tr("和別人一起工作")), h("p", { class: "muted" }, tr("把邀請傳給對方，他就能進來看進度、下指令，也能讓他自己的 agent 一起做事。")),
      h("div", { class: "row" }, button(tr("邀請組員"), () => inviteDialog(v, load), { class: "primary big", icon: "plus" })), v.error && h("p", { class: "note bad" }, icon("alert"), v.error), netBox());
  }
  /** 有組員，卻沒有任何可以用的 agent：他們進來什麼都不能做。 */
  function nobody() {
    if (v.people.length < 2 || S.agents.some((a) => !a.archived && (a.owner ? a.remote?.on : a.share?.on))) return null;
    return h("div", { class: "note warn" }, icon("alert"), h("div", { class: "grow" }, tr("組員現在還不能請 agent 做事，因為團隊裡沒有人提供 agent。"), h("div", { class: "row" }, button(tr("提供我的 agent"), () => page.querySelector("[data-share]")?.scrollIntoView({ block: "center", behavior: "smooth" }), { class: "tiny primary" }))));
  }
  /** 用邀請進來、等主持人同意的人。 */
  function askBox() {
    if (!v.waiting?.length) return null;
    const answer = (p, yes) => async (e) => act(e.currentTarget, async () => { v = await api(yes ? "POST" : "DELETE", "people/" + (yes ? "accept/" : "") + p.id); await refresh(); draw(); return true; }, yes ? tr("{0} 進來了", p.name) : tr("沒有讓 {0} 進來", p.name));
    return h("section", { class: "card" }, h("h2", {}, tr("想加入你的團隊")), h("p", { class: "muted" }, tr("名字是對方自己填的。不確定是不是本人，先問一聲再同意。")), h("div", { class: "people" }, v.waiting.map((p) => h("div", {}, face(p.name, "l"), h("div", { class: "grow" }, h("b", {}, p.name, p.mine && h("span", { class: "tag", style: { "margin-left": "7px" } }, tr("你的裝置"))),
      h("small", {}, ago(p.joined) + "・" + (p.readonly ? tr("進來後是唯讀") : p.opener ? tr("進來後可以下指令、開新任務") : tr("進來後可以下指令"))), p.missions && h("small", {}, tr("參加：{0}", titles(p.missions.split(" "))))), button(tr("不要"), answer(p, false), { class: "tiny" }), button(tr("同意"), answer(p, true), { class: "tiny primary" })))));
  }
  function hostBox() {
    return h("section", { class: "card stack" }, toggle(tr("開放組員加入"), v.wanted, async (on, el) => {
      if (on && !await confirmBox(tr("開放組員加入？"), tr("這台電腦會開始接受其他電腦的加密連線（連接埠 {0}），只有拿到你的邀請的人才進得來。\n\n{1}\n你沒有加他們進去的任務，他們都看不到。", v.port, (S.windows ? tr("Windows 可能會跳出防火牆詢問，請選「允許」，並只勾「私人網路」。") : tr("如果電腦有開防火牆，請允許這個連接埠。"))), tr("開放"))) { el.checked = false; return; }
      if (!on && v.people.length > 1 && !await confirmBox(tr("暫停開放？"), tr("組員會離線，他們的 agent 也會停下來。重新開放後會自動連回來，不用再邀請。"), tr("暫停開放"))) { el.checked = true; return; }
      await change(null, { on }, on ? tr("已開放") : tr("已暫停開放"));
    }, v.on ? tr("其他人可以用邀請加入。這台電腦要開著，團隊才能運作。") : v.wanted ? "" : tr("目前只有你自己能使用。")),
    v.error && h("p", { class: "note bad" }, icon("alert"), v.error),
    v.on && anywhere(),
    v.on && [v.invites.length ? h("div", { class: "stack tight" }, v.invites.map((i) => h("div", { class: "row" }, icon("link", 16), h("span", { class: "grow" }, tr("還沒用完的邀請{0}：剩 {1} 個名額，{2} 到期", (i.readonly ? tr("（唯讀）") : ""), i.left, day(i.expires)), i.missions && h("small", { class: "clip", style: { display: "block" } }, tr("參加：{0}", titles(i.missions.split(" "))))), button(tr("作廢"), (e) => act(e.currentTarget, async () => { v = await api("DELETE", "people/invite/" + i.id); draw(); }, tr("已作廢")), { class: "tiny" })))) : null],
    netBox());
  }

  /** 名字、連接埠、位址：多數人不用打開。 */
  function netBox() {
    const name = h("input", { value: v.name, maxlength: 20, "aria-label": tr("你的名字"), onchange: () => change(null, { name: name.value }, tr("已儲存")) }), port = h("input", { type: "number", min: 1024, max: 65535, value: v.port, onchange: () => change(null, { port: Number(port.value) }, tr("已儲存")) });
    const extra = h("input", { value: (Array.isArray(v.extra) ? v.extra.join(tr("、")) : v.extra) || "", spellcheck: "false", placeholder: tr("例如 my-pc.tail1234.ts.net:8766 或 https://hub.example.com"), onchange: () => change(null, { extra: extra.value.trim() }, tr("已儲存")) });
    return h("details", { data: { id: "net" } }, h("summary", { class: "muted" }, tr("名字與連線設定")), h("div", { class: "stack", style: { "margin-top": "12px" } }, h("div", { class: "cols" }, field(tr("你的名字"), name, tr("組員看到的名字。")), field(tr("連接埠"), port)),
      field(tr("別人連得到的位址"), extra, tr("一般不用填。已經有自己的網址或 VPN 時，才在這裡填。")), v.addrs.length ? h("small", { style: { "overflow-wrap": "anywhere" } }, tr("邀請裡會附上這些位址：{0}", v.addrs.join(tr("、")))) : null));
  }
  /** 從任何地方加入：開一個公開的 https 網址，指到這台電腦的組員入口。 */
  function anywhere() {
    const p = v.public;
    if (!p) return h("p", { class: "note" }, icon("info"), tr("重新啟動 AgentHub 後，就能讓不同網路的人點連結加入。"));
    return h("div", { class: "stack tight" }, toggle(tr("從任何地方加入"), p.wanted, async (on, el) => {
      if (on && !await confirmBox(tr("讓組員從任何地方加入？"), FAR().map((x) => "・" + x).join("\n") + "\n\n" + tr("關掉開關，或關閉 AgentHub，網址就會停用。"), tr("打開"))) { el.checked = false; return; }
      if (on) return change(null, { public: true });
      const r = await act(null, closePublic);
      if (!r) { el.checked = true; return; }
      v = r; await refresh(); draw();
    }, p.state === "on" ? "" : tr("不同網路的人也能點連結進來。只有你這台要裝 Tailscale（免費），組員什麼都不用裝。")), publicState(p, (e) => change(e.currentTarget, { public: true })));
  }

  // ---- 人 ----
  /** 每個任務自己的組員：誰參加、他在這個任務裡能做什麼。 */
  function tasksBox() {
    const list = S.missions.filter((m) => !host || m.people.length), alone = S.missions.length - list.length;
    if (!list.length) return null;
    const put = (m, d, done) => act(null, async () => { await api("PATCH", "missions/" + m.id, d); S.missions = await api("GET", "missions"); draw(); return true; }, done);
    const seat = (m, p, sub) => {
      const open = (m.creator || "") === p.id, look = m.readers?.includes(p.id), me = p.id === S.me.id, ags = (m.crew || []).filter((c) => (S.agents.find((a) => a.id === c.id)?.owner || "") === p.id);
      const tone = look ? " warn" : " good", word = look ? tr("唯讀") : tr("可以下指令");
      const role = p.host && !open ? h("span", { class: "tag" }, tr("開團隊的人")) : open && !look ? h("span", { class: "tag" }, tr("開任務的人")) : !m.readers ? null : !canManage(m) ? h("span", { class: "tag" + tone }, word)
        : h("button", { type: "button", class: "tag word with" + tone, "aria-haspopup": "menu", title: tr("{0} 在這個任務裡能做什麼", p.name), onclick: (e) => menu(e.currentTarget, [...ROLES.map(([on, label, note]) => ({ label, note, icon: on ? "eye" : "edit", checked: on === look, onclick: () => on === look || put(m, { readers: on ? [...m.readers, p.id] : m.readers.filter((x) => x !== p.id) }, on ? tr("{0} 在這個任務裡是唯讀", p.name) : tr("{0} 在這個任務裡可以下指令", p.name)) })),
          !open && null, !open && (ags.length ? { label: tr("移出這個任務"), note: tr("他的 agent 還在這個任務裡，不能移出"), icon: "out", disabled: true } : { label: tr("移出這個任務"), note: tr("他會看不到這個任務，但還在團隊裡"), icon: "out", onclick: () => put(m, { people: m.people.filter((x) => x !== p.id) }, tr("{0} 看不到這個任務了", p.name)) })]) }, word, icon("down", 13));
      return h("div", { class: sub ? "sub" : "" }, sub ? icon(gadget(p), 17) : face(p.name), h("div", { class: "grow" }, h("b", {}, p.name), (me || !sub && rootOf(S.me.id, v.people) === p.id) && h("span", { class: "tag", style: { "margin-left": "7px" } }, sub ? tr("這一台") : tr("你")), ags.length > 0 && h("small", {}, tr("帶了 {0}", ags.map((a) => a.name).join(tr("、"))))), role);
    };
    return h("section", { class: "card stack tight" }, withHelp(h("h2", {}, tr("每個任務的組員")), [tr("加進任務的人才看得到那個任務。"), tr("「可以下指令」和「唯讀」每個任務分開設定，由開任務的人或開團隊的人決定，馬上生效。")]),
      list.map((m, i) => { const cast = [...new Set([m.creator || "", "", ...m.people])].map((x) => v.people.find((p) => p.id === x)).filter(Boolean); return h("details", { class: "tgroup", open: i < 3, data: { id: "t-" + m.id } }, h("summary", {}, h("b", { class: "clip" }, m.title), h("small", {}, tr("{0} 人", units(cast).length))), h("div", { class: "people" }, units(cast).map(([r, subs]) => [cast.includes(r) ? seat(m, r) : h("div", {}, face(r.name), h("b", { class: "grow" }, r.name)), subs.map((x) => seat(m, x, true))])),
        h("div", { class: "row" }, host && button(tr("邀請組員"), () => inviteDialog(v, load, m), { class: "tiny", icon: "plus", size: 14 }), h("a", { class: "btn tiny", href: "#/m/" + m.id }, tr("打開任務")))); }),
      host && alone > 0 && h("small", {}, tr("另外 {0} 個任務只有你看得到。", alone)));
  }
  /** 同一個人的其他電腦和手機排在他底下：[[人, [裝置…]], …]。 */
  const units = (list) => [...new Set(list.map((p) => rootOf(p.id, v.people)))].map((id) => [v.people.find((p) => p.id === id), list.filter((p) => p.id !== id && rootOf(p.id, v.people) === id)]);
  const gadget = (p) => (p.host || p.agents ? "laptop" : "phone");
  /** 第一次有別人進來時問一次：裡面有沒有自己的裝置。 */
  function ownBox() {
    const list = v.people.filter((p) => !p.host && p.of === undefined);
    if (!list.length || localStorage.ownAsked || v.people.some((p) => p.of !== undefined)) return null;
    const pick = new Set(), ok = button(tr("排到我底下"), (e) => act(e.currentTarget, async () => { for (const id of pick) v = await api("PATCH", "people/" + id, { same: "host" }); await refresh(); draw(); return true; }, tr("已經排到你底下")), { class: "tiny primary", disabled: true });
    return h("section", { class: "card stack tight" }, h("h2", {}, tr("這些人裡面，有你自己的其他電腦或手機嗎？")), h("p", { class: "muted" }, tr("勾選的會排在你的名字底下，算成你自己，不再算成另一個人。")),
      h("div", { class: "checks" }, list.map((p) => h("label", {}, h("input", { type: "checkbox", onchange: (e) => { if (e.target.checked) pick.add(p.id); else pick.delete(p.id); ok.disabled = !pick.size; } }), h("span", {}, p.name, h("small", {}, uses(p) || tr("沒有登入中的裝置。")))))),
      h("div", { class: "row" }, ok, button(tr("都不是"), () => { localStorage.ownAsked = 1; draw(); }, { class: "tiny" })));
  }
  /** 自己的手機或另一台電腦能不能叫這裡的 agent：每台問一次，之後在那台的選單裡改。 */
  const setCall = (p, most, done) => act(null, async () => { v = await api("PATCH", "people/" + p.id, { trust: most }); await refresh(); draw(); return true; }, done);
  function callDialog(p) {
    let most = p.trust || "edit";
    return dialog(tr("「{0}」叫你的 agent 時，最多做到哪裡？", p.name), (close) => h("form", { class: "stack", onsubmit: async (e) => { e.preventDefault(); if (await setCall(p, most, tr("已儲存"))) close(); } },
      h("div", { class: "radio" }, PERM.map(([k, label]) => h("label", {}, h("input", { type: "radio", name: "most", checked: k === most, onchange: () => { most = k; } }), h("span", { class: "grow" }, label)))),
      h("p", { class: "muted" }, tr("它會看到「我的 agent」的整份清單，包括你其他電腦上的，也能用他們開新任務。拿到那台裝置的人，也做得到。")),
      h("footer", {}, p.trust && button(tr("不再讓它叫"), async () => { if (await setCall(p, "", tr("已關掉，它開的任務也停下來了"))) close(); }, { class: "plain danger" }), h("span", { class: "grow" }), button(tr("取消"), () => close()), h("button", { class: "btn primary" }, p.trust ? tr("儲存") : tr("同意")))), { class: "small" });
  }
  function callBox() {
    const no = JSON.parse(localStorage.noCall || "[]"), list = v.people.filter((p) => p.of === "" && !p.trust && !no.includes(p.id));
    return list.length > 0 && h("section", { class: "card stack tight" }, h("h2", {}, tr("要讓你的這些裝置叫這裡的 agent 嗎？")), h("p", { class: "muted" }, tr("同意之後，從那台看到的「我的 agent」和這裡一樣，也能直接開新任務。手機不見時，在這裡關掉就馬上停。")),
      h("div", { class: "people" }, list.map((p) => h("div", {}, h("span", { class: "muted" }, icon(gadget(p), 18)), h("div", { class: "grow" }, h("b", {}, p.name)), button(tr("先不要"), () => { localStorage.noCall = JSON.stringify([...no, p.id]); draw(); }, { class: "tiny" }), button(tr("同意…"), () => callDialog(p), { class: "tiny primary", aria: tr("讓「{0}」叫我的 agent", p.name) })))));
  }
  /** 這一筆是誰的裝置。 */
  function whoseDialog(p) {
    const tops = v.people.filter((x) => x.of === undefined && x.id !== p.id);
    let to = p.of === undefined ? "" : p.of || "host";
    return dialog(tr("「{0}」是誰的？", p.name), (close) => h("form", { class: "stack", onsubmit: (e) => { e.preventDefault(); act(e.submitter, async () => { v = await api("PATCH", "people/" + p.id, { same: to }); await refresh(); draw(); close(); return true; }, tr("已儲存")); } },
      h("p", { class: "muted" }, tr("同一個人的電腦和手機會排在一起，算成同一個人。")),
      h("div", { class: "radio" }, [...tops.map((x) => [x.host ? "host" : x.id, x.host ? tr("我的（{0}）", x.name) : tr("{0} 的", x.name)]), ["", tr("他是另外一個人")]].map(([x, label]) => h("label", {}, h("input", { type: "radio", name: "whose", checked: x === to, onchange: () => { to = x; } }), h("span", { class: "grow" }, label)))),
      h("footer", {}, button(tr("取消"), () => close()), h("button", { class: "btn primary" }, tr("儲存")))), { class: "small" });
  }
  const uses = (p) => (p.devices || []).map((d) => (d.id === "hub" ? "AgentHub" + (WHERE[d.os] ? tr("（{0}）", WHERE[d.os]) : "") : d.device || tr("瀏覽器"))).join(tr("、"));
  function peopleBox() {
    // 公開網址開著時才需要分：他是從哪裡連進來的，換到別的地方後連不連得回來
    const way = (p) => (!host || p.host || v.public?.state !== "on" ? "" : p.far ? tr("・從公開網址連進來") : tr("・從同一個網路連進來") + (!p.devices.some((d) => d.id === "hub") ? "" : p.told ? tr("，已經拿到公開網址") : tr("，還沒拿到公開網址")));
    const isMe = (p) => p.id === S.me.id, on = (p) => isMe(p) || p.online || p.looking;
    const state = (p) => h("small", {}, h("span", { class: "dot inl" + (on(p) ? " on" : "") }), (on(p) ? tr("在線上") + way(p) : tr("離線・上次上線：{0}", ago(p.seen))) + (p.devices ? "" : (WHERE[p.os] ? "・" + WHERE[p.os] : "") + (!p.host && !p.agents ? tr("・用瀏覽器加入") : "")));
    const about = (p) => {
      const ags = eachAgent().filter((a) => (a.owner || "") === p.id && (a.owner || (a.share?.on ?? !S.me.host)));
      return [p.devices?.length > 0 && h("small", {}, tr("裝置：{0}", uses(p))),
        host && !p.host && !S.missions.some((m) => m.people.includes(p.id)) && h("small", {}, p.agents && p.of !== undefined ? tr("還沒有參加任何任務。開新任務或在任務裡加入 agent 時，選這台的 agent 就會參加。") : tr("還沒有參加任何任務。在任務上方按「只有我」旁邊的加號，就能加他進去。")),
        ags.length ? h("ul", { class: "offers" }, ags.map((a) => h("li", {}, avatar(a, "s"), h("b", {}, a.name), h("span", { class: "muted" }, modelName(modelsOf(a), a.model)), canDo(a, a.share?.permission || a.permission),
          h("span", { class: "muted num" }, a.owner ? limitText(a.remote, a.remote?.meter) : limitText(a.share, a.gauge?.by)), ready(a) && h("span", { class: "status bad" }, icon("alert", 14), ready(a))))) : null];
    };
    const mine = (p) => p.of === "", tags = (p) => (p.trust ? h("span", { class: "tag good" }, tr("可以叫你的 agent")) : p.opener && h("span", { class: "tag good" }, tr("可以開新任務")));
    const more = (p, devs) => host && !p.host && h("button", { type: "button", class: "bare", "aria-label": tr("{0} 的選項", p.name), "aria-haspopup": "menu", onclick: (e) => menu(e.currentTarget, [mine(p) ? { label: tr("叫我的 agent…"), note: p.trust ? tr("已同意，最多做到：{0}", PERM.find(([k]) => k === p.trust)?.[1]) : tr("還沒同意"), icon: "chip", onclick: () => callDialog(p) } : { label: tr("可以開新任務"), note: tr("用的是大家提供的 agent 和額度"), icon: "plus", checked: p.opener, onclick: () => act(null, async () => { v = await api("PATCH", "people/" + p.id, { opener: !p.opener }); draw(); }, p.opener ? tr("{0} 不能開新任務了", p.name) : tr("{0} 可以開新任務了", p.name)) }, null,
      { label: tr("這是誰的裝置…"), note: tr("同一個人的會排在一起"), icon: "people", onclick: () => whoseDialog(p) }, { label: tr("登入的裝置（{0}）", p.devices.length), icon: "lock", onclick: () => devicesDialog(p) }, { label: tr("給他新的登入連結"), note: tr("換手機、換電腦，或打不開時用"), icon: "link", onclick: () => loginLink(p) }, { label: mine(p) ? tr("移除這台裝置") : tr("請他離開團隊"), note: mine(p) ? tr("它的邀請和登入會失效") : tr("他的邀請和登入會失效"), icon: "out", danger: true, onclick: async () => {
        const ask = mine(p) ? [tr("移除「{0}」？", p.name), tr("那台會馬上連不進來，它的 agent 也會停止工作。過去的對話與檔案都會保留。"), tr("移除")] : [tr("請 {0} 離開團隊？", p.name), tr("他會馬上看不到團隊的任務，他的 agent 也會停止工作。過去的對話與檔案都會保留。") + (devs.length ? "\n" + tr("排在他底下的裝置也會一起離開：{0}", devs.map((x) => x.name).join(tr("、"))) : ""), tr("請他離開")];
        if (await confirmBox(...ask, { danger: true })) act(null, async () => { v = await api("DELETE", "people/" + p.id); await refresh(); draw(); }, mine(p) ? tr("已移除 {0}", p.name) : tr("{0} 已離開團隊", p.name));
      } }].filter(Boolean)) }, icon("dots"));
    const spot = (p, name, devs) => h("li", {}, icon(gadget(p), 18), h("div", { class: "grow" }, h("div", { class: "row", style: { gap: "7px" } }, h("b", {}, name), isMe(p) && !p.host && h("span", { class: "tag" }, tr("這一台")), tags(p)), state(p), about(p)), p.of !== undefined && more(p, devs));
    return h("section", { class: "card" }, withHelp(h("h2", {}, tr("團隊裡的人")), [tr("這份名單每個人都看得到。"), host && tr("同一個人的電腦和手機排在一起，算一個人。他要換裝置，就給他新的登入連結，不用再邀請一次。"), tr("每個 agent 後面寫的，是別人請他做事時最多做到哪裡、用到多少就停。只有他的主人能改。")].filter(Boolean)), h("div", { class: "people" }, units(v.people).map(([p, devs]) => {
      const name = h("div", { class: "row", style: { gap: "7px" } }, h("b", {}, p.name), (isMe(p) || devs.some(isMe)) && h("span", { class: "tag" }, tr("你")), p.host ? h("span", { class: "tag" }, tr("開團隊的人")) : !devs.length && tags(p));
      const add = host && p.host && h("div", { style: { "margin-top": "10px" } }, button(tr("加入我的另一台電腦或手機"), () => inviteDialog(v, load, null, true), { class: "tiny", icon: "plus", size: 14 }));
      if (!devs.length) return h("div", {}, face(p.name, "l"), h("div", { class: "grow" }, name, state(p), about(p), add), more(p, devs));
      return h("div", { class: "withdevs" }, face(p.name, "l"), h("div", { class: "grow" }, name, h("ul", { class: "devs" }, spot(p, p.host ? (host ? tr("這台電腦") : tr("開團隊的電腦")) : p.agents ? tr("他的電腦") : tr("他的瀏覽器"), devs), devs.map((x) => spot(x, x.name, []))), add), more(p, devs));
    })), host && v.people.length === 1 && h("p", { class: "muted", style: { "margin-top": "8px" } }, tr("還沒有其他人。按右上角的「邀請組員」，把連結傳給他們。")));
  }

  /** 用瀏覽器加入的人，把自己電腦上的 agent 帶進來。 */
  function bring() {
    const mine = v.people.find((p) => p.id === S.me.id);
    const talk = said ? h("div", { class: "stack tight" }, agentBox(forAgent(S.team_name, said.code, said.name)), h("small", {}, tr("用一次就失效，{0} 前有效。別傳給其他人，它代表你。", day(said.expires))))
      : h("div", {}, button(tr("產生要貼給 agent 的話"), async (e) => { said = await act(e.currentTarget, () => api("POST", "people/again")) || null; draw(); }, { class: "primary", icon: "copy" }));
    return h("section", { class: "card stack" }, h("h2", {}, tr("讓我的 agent 一起工作")), mine?.agents
      ? h("p", { class: "muted" }, tr("你的 AgentHub 已經連上這個團隊。要提供哪些 agent、別人能請他們做到哪裡、用到多少就停，跟那台電腦上的 agent 說就能改，例如「AgentHub 用到 60% 就先不要幫別人做事」。"))
      : [h("p", { class: "muted" }, tr("Claude、Codex 等 agent 只在你自己的電腦上執行，用你自己的登入和額度，登入資訊不會傳出去。別人能請他們做到哪裡、用到多少就停，都由你決定。")),
        h("p", {}, tr("把一段話貼給你電腦或伺服器上的 Claude Code、Codex，它會自己抓程式、問你要提供什麼，再用「{0}」加入。那台不需要瀏覽器，進度在這裡就看得到。", S.me.name)), talk],
    h("div", { class: "row" }, h("span", { class: "grow" }, tr("在手機或別台電腦打開這個團隊"), h("small", { style: { display: "block" } }, tr("用同一個身分，不用再邀請一次。"))), button(tr("登入的裝置"), () => devicesDialog({ id: S.me.id, name: S.me.name }), { icon: "lock", class: "tiny" }), button(tr("產生登入連結"), () => loginLink(), { icon: "link", class: "tiny" })));
  }

  // ---- 這台電腦也是開團隊的人的 ----
  /** 讓我從另一台電腦叫這裡的對話：要在這台電腦上同意。 */
  function talksBox(t) {
    const put = (most, done) => act(null, async () => { const r = await localApi("PATCH", "teams/" + t.id, { talks: most }); Object.assign(t, r); await refresh(); await load(); return true; }, done);
    const ask = () => { let most = t.talks || "edit"; return dialog(tr("從那邊叫的時候，最多做到哪裡？"), (close) => h("form", { class: "stack", onsubmit: async (e) => { e.preventDefault(); if (await put(most, tr("已儲存"))) close(); } },
      h("div", { class: "radio" }, PERM.map(([k, label]) => h("label", {}, h("input", { type: "radio", name: "most", checked: k === most, onchange: () => { most = k; } }), h("span", { class: "grow" }, label)))),
      h("footer", {}, button(tr("取消"), () => close()), h("button", { class: "btn primary" }, t.talks ? tr("儲存") : tr("同意")))), { class: "small" }); };
    return h("section", { class: "card stack tight" }, h("h2", {}, t.talks ? tr("從「{0}」的電腦叫這裡的 agent", t.team) : tr("要讓我從「{0}」的電腦叫這裡的 agent 嗎？", t.team)),
      t.talks ? [h("p", {}, tr("已同意，最多做到：{0}。", PERM.find(([k]) => k === t.talks)?.[1] || t.talks)), t.lent?.length > 0 && h("small", {}, tr("那邊叫得到：{0}", t.lent.join(tr("、")))),
        h("div", { class: "row" }, button(tr("修改"), ask, { class: "tiny" }), button(tr("不再讓那邊叫"), () => put("", tr("已關掉")), { class: "tiny" }))]
        : [h("p", { class: "muted" }, tr("這台電腦上所有的 agent 和原本的對話，那邊都看得到、叫得動；同一個帳號的 agent 也能選在這台工作。能用那台電腦的人，也叫得到。")), h("div", { class: "row" }, button(tr("讓我叫這裡的 agent"), ask, { class: "primary" }))]);
  }

  // ---- 我提供的 agent ----
  function shareBox() {
    if (host && !v.on && v.people.length === 1) return null;
    if (!host && !SPACE) return bring();
    if (SPACE && !team) return null;
    const list = host ? S.agents.filter((a) => !a.archived && !a.owner && a.provider !== "live" && !talkOf(a)) : mine.agents, prov = host ? S.providers : mine.providers;
    const get = (a) => host ? { ...a.share, on: !!a.share?.on, used: null, perm: a.share?.permission || a.permission } : { ...team.shares[a.id], on: a.id in team.shares, used: team.shares[a.id]?.used ?? 0, perm: team.shares[a.id]?.permission || a.permission };
    const put = async (a, on, limit, allow) => {
      if (host) { v = await api("PATCH", "people/share", { agent: a.id, on, ...limit, allow }); await refresh(); } else { const r = await localApi("PATCH", "teams/" + SPACE, { share: { agent: a.id, on, ...limit, allow } }); Object.assign(team, r.id ? r : (await localApi("GET", "teams")).teams.find((t) => t.id === SPACE)); }
      document.activeElement?.blur?.(); draw(); return true;
    };
    // 限制不了讀取範圍，又不能由本人決定放行的，不能提供
    const never = (p) => p?.loose && !p.multi, place = (host ? S.place : mine.place) || "~/AgentHub";
    // 這台電腦上找到、還沒有加進來的：決定好範圍才建立，不用先跑去別的頁面
    const found = prov.filter((p) => ["claude", "codex", "antigravity"].includes(p.id) && p.installed && !list.some((a) => a.provider === p.id));
    const bringIn = (p) => { let name = PRODUCTS[p.id]; while (list.some((a) => a.name.toLowerCase() === name.toLowerCase())) name += " 2"; return rangeDialog({ name, provider: p.id, permission: "auto" }, p, { on: false }, place, async (allow, limit) => {
      const a = await localApi("POST", "agents", { name, provider: p.id, model: firstModel(p), permission: allow });
      await localApi("POST", "settings", { welcomed: true });
      if (host) await refresh(); else mine = await localApi("GET", "teams");
      return put(a, true, limit, allow);
    }); };
    const ask = (a, p) => rangeDialog(a, p, get(a), place, (allow, limit) => put(a, true, limit, allow));
    return h("section", { class: "card", data: { share: 1 } }, h("h2", {}, tr("我提供給團隊的 agent")), h("p", { class: "muted", style: { "margin-bottom": "6px" } }, tr("組員開的任務可以請他們工作。他們只在你的電腦上執行，用你的額度；登入資訊不會離開這台電腦。")),
      SPACE && !Object.keys(team.shares).length && (list.length || found.length) ? h("p", { class: "note" }, icon("info"), tr("你已經加入了。想讓哪個 agent 一起工作，就打開他的開關；不提供也沒關係。")) : null,
      list.length ? list.map((a) => {
        const s = get(a), p = prov.find((x) => x.id === a.provider);
        return h("div", { class: "shareline" }, avatar(a), h("div", { class: "grow" }, h("b", {}, a.name), h("small", {}, [p?.label || a.provider, modelName(p, a.model), s.on && limitText(s, a.gauge?.by), s.on && s.used !== null && a.gauge?.by === "money" && tr("今天用了 {0}", money(s.used))].filter(Boolean).join("・")), s.on ? canDo(a, s.perm) : never(p) && h("small", { class: "muted" }, icon("info", 13), " ", p.loose)),
          s.on && button(tr("修改"), () => ask(a, p), { class: "tiny", title: tr("修改 {0} 能做到哪裡、用到多少就停", a.name) }),
          !s.on && never(p) ? null : toggle(h("span", { class: "sr" }, tr("提供 {0}", a.name)), s.on, async (on, el) => { if (!on) return act(null, () => put(a, false)); el.checked = false; await ask(a, p); }));
      }) : null,
      found.map((p) => h("div", { class: "shareline" }, avatar({ id: p.id, name: PRODUCTS[p.id], provider: p.id }), h("div", { class: "grow" }, h("b", {}, p.label), h("small", {}, p.login === false ? tr("這台電腦上有，但還沒有登入。登入之後就能提供。") : never(p) ? p.loose : tr("在這台電腦上找到，還沒有提供"))),
        p.login === false || never(p) ? null : toggle(h("span", { class: "sr" }, tr("提供 {0}", p.label)), false, async (on, el) => { if (!on) return; el.checked = false; await bringIn(p); }))),
      !list.length && !found.length && h("p", { class: "note" }, icon("info"), prov.some((p) => p.installed === null) ? tr("正在找這台電腦上的 agent…") : tr("這台電腦上沒有找到 Claude Code 或 Codex。裝好並登入之後，會出現在這裡。")),
      h("small", { style: { display: "block", "margin-top": "10px" } }, tr("{0}，他們會自動停下來，保留給你自己用。", (host ? tr("另外，你的訂閱額度用到 {0}%（設定頁可改）時", S.settings.limit_stop) : tr("另外，你的訂閱額度快用完時（門檻在你自己的設定頁）")))),
      SPACE && folders());
  }
  /** 我的 agent 在別人的任務裡，要在哪個資料夾工作。 */
  function folders() {
    const ms = S.missions.filter((m) => !m.archived);
    if (!ms.length) return null;
    const set = (mid, path) => act(null, async () => { await localApi("PATCH", "teams/" + SPACE, { folder: { mission: mid, path } }); team = (await localApi("GET", "teams")).teams.find((t) => t.id === SPACE); draw(); }, tr("已儲存"));
    return h("details", { data: { id: "dirs" }, style: { "margin-top": "12px" } }, h("summary", { class: "muted" }, tr("進階：指定我的 agent 在各任務使用哪個資料夾")), h("div", { class: "stack tight", style: { "margin-top": "8px" } }, h("small", {}, tr("預設會自動建立獨立的資料夾。如果你電腦上也有同一份專案（例如用 git 同步），可以指定它。")),
      ms.slice(0, 20).map((m) => h("div", { class: "row", style: { "flex-wrap": "nowrap" } }, h("span", { class: "grow" }, h("span", { class: "clip", style: { display: "block" } }, m.title), h("small", { class: "clip mono", style: { display: "block" } }, team.folders[m.id] || tr("自動建立"))),
        button(tr("選擇…"), async () => { const { pickFolder } = await import("./ui.js"); const p = await pickFolder(team.folders[m.id]); if (p) set(m.id, p); }, { class: "tiny" }), team.folders[m.id] && button(tr("恢復自動"), () => set(m.id, ""), { class: "tiny" })))));
  }

  // ---- 用量 ----
  function usageBox() {
    const max = Math.max(...use.people.map((p) => p.cost), 1e-9);
    return h("section", { class: "card stack" }, h("div", { class: "cardhead", style: { margin: 0 } }, h("h2", {}, tr("團隊用量")), segments(SPANS, days, (x) => { days = x; localStorage.teamDays = x; load(); }, tr("時間範圍"))),
      h("div", { class: "tablewrap" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, tr("誰的額度")), h("th", { class: "opt" }), h("th", { class: "n" }, tr("約當費用")), h("th", { class: "n" }, tr("輸出")), h("th", { class: "n" }, tr("全部 token")))), h("tbody", {}, use.people.map((p) => [
        h("tr", {}, h("td", {}, h("span", { class: "row", style: { gap: "8px", "flex-wrap": "nowrap" } }, face(p.name), h("b", {}, p.name))), h("td", { class: "opt", style: { width: "26%", "vertical-align": "middle" } }, meter(p.cost / max * 0.999, { warn: 9, label: tr("{0} 的用量", p.name) })), h("td", { class: "n" }, money(p.cost)), h("td", { class: "n" }, num(p.out)), h("td", { class: "n" }, num(p.inp + p.cr + p.cw + p.out))),
        use.agents.filter((a) => a.owner === p.id).map((a) => h("tr", {}, h("td", { style: { "padding-left": "36px" } }, h("span", { class: "row", style: { gap: "6px", "flex-wrap": "nowrap" } }, avatar({ ...a, id: a.id }, "s"), h("span", { style: { "white-space": "nowrap" } }, a.name))), h("td", { class: "opt" }), h("td", { class: "n muted" }, money(a.cost)), h("td", { class: "n muted" }, num(a.out)), h("td", { class: "n muted" }, num(a.inp + a.cr + a.cw + a.out))))])))),
      h("small", {}, tr("只計算你和組員一起參加的任務。約當費用是依官方 API 牌價換算，方便比較不同公司的模型。")));
  }
  function limitsBox() {
    const groups = quotaGroups(v.limits || [], true);
    return groups.length && !(host && v.people.length === 1) ? h("section", {}, h("h2", {}, tr("大家的訂閱額度")), quotaCards(groups)) : null;
  }

  // ---- 加入的團隊 ----
  function teamsBox() {
    if (!S.teams.length) return null;
    return h("section", { class: "card" }, h("h2", {}, tr("我加入的團隊")), h("div", { class: "people" }, S.teams.map((t) => h("div", {}, face(t.team, "l"), h("div", { class: "grow" }, h("b", {}, tr("{0} 的團隊", t.team)), h("small", {}, t.out ? (t.waiting ? tr("對方沒有同意你加入。") : tr("已經不在這個團隊")) : tr("{0}・你是「{1}」・提供 {2} 個 agent", (t.online ? tr("已連線") : t.waiting ? tr("等對方同意") : tr("連線中斷，正在重試{0}", (t.error ? tr("：{0}", t.error) : ""))), t.me, Object.keys(t.shares).length))),
      !t.out && h("a", { class: "btn tiny", href: "/t/" + t.id + "/" }, tr("打開團隊")), button(t.out ? tr("從清單移除") : tr("退出"), () => leave(t), { class: "tiny" })))));
  }
  async function leave(t) {
    if (!t.out && !await confirmBox(tr("退出 {0} 的團隊？", t.team), tr("你提供的 agent 會停止工作，你也看不到那裡的任務了。自己電腦上的檔案都會保留。"), tr("退出"), { danger: true })) return;
    if (await act(null, async () => { await localApi("DELETE", "teams/" + t.id); return true; }, t.out ? tr("已移除") : tr("已退出"))) { if (SPACE) SPACE_HOME("#/people"); else { await refresh(); draw(); } }
  }
  function leaveBox() {
    if (!SPACE || !team) return null;
    const addr = h("input", { value: team.manual || "", placeholder: tr("自動（用邀請碼裡的位址）"), spellcheck: "false", onchange: () => act(null, () => localApi("PATCH", "teams/" + SPACE, { address: addr.value.trim() }), tr("已儲存")) });
    return h("section", { class: "card stack" }, h("h2", {}, tr("這個團隊的設定")), !team.online && h("p", { class: "note warn" }, icon("alert"), tr("連線中斷，正在重試。{0}", (team.error || ""))), field(tr("對方的位址"), addr, tr("對方換了網路、連不上時才需要改。")),
      team.passcode && h("div", { class: "row" }, h("span", { class: "grow" }, tr("在手機或別台電腦用瀏覽器登入這個團隊"), h("small", { style: { display: "block" } }, tr("用同一個身分，不用再邀請一次。"))), button(tr("顯示我的通行碼"), () => dialog(tr("你的通行碼"), (close) => [h("div", { class: "big-code mono" }, team.passcode), h("small", {}, tr("只給自己用。拿到的人可以用你的身分登入這個團隊。")), h("footer", {}, button(tr("複製"), () => copyText(team.passcode), { icon: "copy" }), button(tr("關閉"), () => close(), { class: "primary" }))], { class: "small" }))),
      h("div", {}, button(tr("退出這個團隊"), () => leave(team))));
  }

  load();
  return { el: page, title: tr("組員"), close: () => { closed = true; }, on: (e) => { if (["boot", "people", "teams", "reconnect"].includes(e.t)) load(); } };
}
