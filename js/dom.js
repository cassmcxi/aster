export const $ = (s, r = document) => r.querySelector(s),
  $$ = (s, r = document) => [...r.querySelectorAll(s)];
export function h(tag, p = {}, ...kids) {
  const e = document.createElement(tag);
  for (const k in p) {
    const v = p[k];
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "style") e.style.cssText = v;
    else if (k === "text") e.textContent = v;
    else if (k.startsWith("on") && typeof v === "function")
      e.addEventListener(k.slice(2), v);
    else if (k in e && typeof v !== "string") e[k] = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) {
    if (c == null || c === false) continue;
    e.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return e;
}
export const uid = () =>
  Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-5);
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const fmtDate = (d) =>
  new Date(d).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
export const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
let toastT;
export function toast(m) {
  const t = $("#toast");
  t.textContent = m;
  t.classList.add("on");
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove("on"), 2600);
}
export function ask(msg, yes = "Delete") {
  return new Promise((res) => {
    const c = $("#confirm");
    $("#cMsg").textContent = msg;
    $("#cYes").textContent = yes;
    c.hidden = false;
    $("#cNo").focus();
    const done = (v) => {
      c.hidden = true;
      $("#cYes").onclick = $("#cNo").onclick = null;
      res(v);
    };
    $("#cYes").onclick = () => done(true);
    $("#cNo").onclick = () => done(false);
  });
}
export function setSaved() {
  const s = $("#saved");
  s.textContent = "Saved";
  s.style.opacity = 1;
  clearTimeout(setSaved.t);
  setSaved.t = setTimeout(() => (s.style.opacity = 0.45), 1600);
}
