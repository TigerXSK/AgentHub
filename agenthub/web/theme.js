// 在畫面出現前就套用使用者選的外觀，避免先閃一下另一種顏色。沒選就跟著系統。
(() => {
  const picked = () => (["light", "dark"].includes(localStorage.theme) ? localStorage.theme : ""), system = matchMedia("(prefers-color-scheme: dark)"), bar = document.querySelector("meta[name=theme-color]");
  if (picked()) document.documentElement.dataset.theme = picked();
  /** 手機瀏覽器上下那一條，用和畫面一樣的底色。 */
  const paint = () => { bar.content = (picked() || (system.matches ? "dark" : "light")) === "dark" ? "#262624" : "#faf9f5"; };
  paint(); system.addEventListener("change", paint); addEventListener("themechange", paint);
})();
