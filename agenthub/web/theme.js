// 在畫面出現前就套用使用者選的外觀，避免先閃一下另一種顏色。沒選就跟著系統。
(() => { const t = localStorage.theme; if (t === "light" || t === "dark") document.documentElement.dataset.theme = t; })();
