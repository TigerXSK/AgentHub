// 同時編輯的運算，和 docs.py 同一套：正整數＝跳過，負整數＝刪除，文字＝插入。
const text = (x) => typeof x === "string";

export function tidy(op) {
  const out = [];
  for (const x of op) {
    if (!x) continue;
    const last = out.at(-1);
    if (text(x) && text(last)) out[out.length - 1] += x;
    else if (out.length && !text(x) && !text(last) && x > 0 === last > 0) out[out.length - 1] += x;
    else if (text(x) && out.length && !text(last) && last < 0) { if (text(out.at(-2))) out[out.length - 2] += x; else out.splice(-1, 0, x); }
    else out.push(x);
  }
  return out;
}
export const idle = (op) => op.every((x) => !text(x) && x > 0);

export function apply(s, op) {
  let out = "", i = 0;
  for (const x of op) { if (text(x)) out += x; else if (x > 0) { out += s.slice(i, i + x); i += x; } else i -= x; }
  return out;
}

/** 先 b 再 a' 等於先 a 再 b'。同一個位置都插入時，a 的在前面。 */
export function transform(a, b) {
  a = [...a].reverse(); b = [...b].reverse();
  const ra = [], rb = [];
  while (a.length || b.length) {
    if (a.length && text(a.at(-1))) { const s = a.pop(); ra.push(s); rb.push(s.length); continue; }
    if (b.length && text(b.at(-1))) { const s = b.pop(); ra.push(s.length); rb.push(s); continue; }
    const x = a.pop(), y = b.pop(), n = Math.min(Math.abs(x), Math.abs(y));
    if (Math.abs(x) > n) a.push(x > 0 ? x - n : x + n);
    if (Math.abs(y) > n) b.push(y > 0 ? y - n : y + n);
    if (x > 0 && y > 0) { ra.push(n); rb.push(n); } else if (x < 0 && y > 0) ra.push(-n); else if (y < 0 && x > 0) rb.push(-n);
  }
  return [tidy(ra), tidy(rb)];
}

/** 接連的兩個修改合成一個。 */
export function compose(a, b) {
  a = [...a].reverse(); b = [...b].reverse();
  const out = [];
  while (a.length || b.length) {
    if (a.length && !text(a.at(-1)) && a.at(-1) < 0) { out.push(a.pop()); continue; }
    if (b.length && text(b.at(-1))) { out.push(b.pop()); continue; }
    const x = a.pop(), y = b.pop(), lx = text(x) ? x.length : x, n = Math.min(lx, Math.abs(y));
    if (lx > n) a.push(text(x) ? x.slice(n) : x - n);
    if (Math.abs(y) > n) b.push(y > 0 ? y - n : y + n);
    if (y > 0) out.push(text(x) ? x.slice(0, n) : n); else if (!text(x)) out.push(-n);
  }
  return tidy(out);
}

/** 把 op 還原的修改；s 是修改之前的內容。 */
export function invert(op, s) {
  const out = [];
  let i = 0;
  for (const x of op) { if (text(x)) out.push(-x.length); else if (x > 0) { out.push(x); i += x; } else { out.push(s.slice(i, i - x)); i -= x; } }
  return tidy(out);
}

export function move(at, op) {
  let i = 0, j = 0;
  for (const x of op) {
    if (i > at) break;
    if (text(x)) j += x.length; else if (x > 0) { if (at < i + x) return j + at - i; i += x; j += x; } else { if (at < i - x) return j; i -= x; }
  }
  return j;
}

/** 輸入框裡剛才改了哪裡。at：現在的游標，用來分辨連續相同的字是在哪裡打的。 */
export function diff(old, now, at = now.length) {
  let z = 0;
  const n = Math.min(old.length, now.length), most = Math.min(n, now.length - at);
  while (z < most && old[old.length - 1 - z] === now[now.length - 1 - z]) z++;
  let a = 0;
  while (a < n - z && old[a] === now[a]) a++;
  while (z < n - a && old[old.length - 1 - z] === now[now.length - 1 - z]) z++;
  return tidy([a, now.slice(a, now.length - z), -(old.length - z - a), z]);
}
