// 多國語言。檔名只能用小寫字母：更新時還在執行的 1.9 以前的版本不會送出其他檔名，頁面會卡住。
// 程式裡直接寫繁體中文，原文就是鍵；翻譯在 lang/語言代號.json。
// 開團隊的人的選擇存在他的 AgentHub 裡（由網頁帶過來），用瀏覽器加入的人存在自己的瀏覽器裡。
const root = document.documentElement, SOURCE = "zh-Hant";
/** [[代號, 名稱]] */
export const LANGS = JSON.parse(root.dataset.langs || '[["zh-Hant","繁體中文"]]');
const have = (c) => LANGS.some((x) => x[0] === c);
const match = (tag) => (/^zh/i.test(tag) ? (/hans|cn|sg/i.test(tag) && have("zh-Hans") ? "zh-Hans" : SOURCE)
  : LANGS.find((x) => x[0].toLowerCase() === tag.toLowerCase())?.[0] || LANGS.find((x) => x[0] === tag.split("-")[0].toLowerCase())?.[0]);
const chosen = [root.dataset.lang, localStorage.lang].find((c) => c && have(c)) || "";
/** 使用者選的；空字串是跟著瀏覽器。 */
export const CHOICE = chosen;
export const LANG = chosen || (navigator.languages || [navigator.language || "en"]).map(match).find(Boolean) || (have("en") ? "en" : SOURCE);
root.lang = LANG;
const words = LANG === SOURCE ? {} : await fetch("/lang/" + LANG + ".json").then((r) => r.json()).catch(() => ({}));

/** 原文 → 目前語言。{0} 是變數；{0|file|files} 依數量選單複數。 */
export const tr = (s, ...a) => {
  const t = words[s] || s;
  return a.length ? t.replace(/\{(\d)(?:\|([^|}]*)\|([^}]*))?\}/g, (_, i, one, many) => (one === undefined ? a[i] : Number(String(a[i]).replace(/,/g, "")) === 1 ? one : many)) : t;
};
