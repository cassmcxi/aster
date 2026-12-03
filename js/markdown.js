export function stripFront(md) {
  md = md.replace(/^﻿/, "").replace(/\r/g, "");
  if (md.startsWith("---\n")) {
    const e = md.indexOf("\n---", 4);
    if (e > 0) md = md.slice(md.indexOf("\n", e + 1) + 1);
  }
  return md;
}
export function mdTitle(md) {
  const m = stripFront(md).match(/^\s*#\s+(.+)$/m);
  return m ? m[1].replace(/[*_`~]/g, "").trim() : "";
}
function mdInline(s) {
  s = s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  s = s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (m, a, b) => b || a)
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1");
  s = s
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/__([^_]+)__/g, "<b>$1</b>")
    .replace(/~~([^~]+)~~/g, "<s>$1</s>")
    .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\*)/g, "$1<i>$2</i>")
    .replace(/(^|[^\w])_([^_\s][^_]*?)_(?![\w])/g, "$1<i>$2</i>");
  return s;
}
export function mdToHtml(md) {
  const lines = stripFront(md).split("\n");
  let out = "",
    list = null,
    quote = [],
    fence = false;
  const close = () => {
      if (list) {
        out += "</" + list + ">";
        list = null;
      }
    },
    flushQ = () => {
      if (quote.length) {
        out += "<blockquote>" + quote.join("<br>") + "</blockquote>";
        quote = [];
      }
    };
  for (const raw of lines) {
    const l = raw.replace(/\s+$/, "");
    let m;
    if (/^\s*```/.test(l)) {
      fence = !fence;
      continue;
    }
    if (fence) {
      close();
      flushQ();
      out += "<div>" + (mdInline(l) || "<br>") + "</div>";
      continue;
    }
    if ((m = l.match(/^\s*>\s?(.*)$/))) {
      close();
      quote.push(mdInline(m[1]));
      continue;
    }
    flushQ();
    if ((m = l.match(/^\s*#{1,6}\s+(.*)$/))) {
      close();
      out += "<h3>" + mdInline(m[1]) + "</h3>";
      continue;
    }
    if ((m = l.match(/^\s*[-*+]\s+(?:\[( |x|X)\]\s+)?(.*)$/))) {
      if (list !== "ul") {
        close();
        out += "<ul>";
        list = "ul";
      }
      const d = m[1] && m[1].toLowerCase() === "x";
      out +=
        "<li>" +
        (d ? "<s>" : "") +
        mdInline(m[2]) +
        (d ? "</s>" : "") +
        "</li>";
      continue;
    }
    if ((m = l.match(/^\s*\d+[.)]\s+(.*)$/))) {
      if (list !== "ol") {
        close();
        out += "<ol>";
        list = "ol";
      }
      out += "<li>" + mdInline(m[1]) + "</li>";
      continue;
    }
    close();
    if (/^\s*([-*_]\s*){3,}$/.test(l)) {
      out += "<div><br></div>";
      continue;
    }
    out += l.trim() ? "<div>" + mdInline(l) + "</div>" : "<div><br></div>";
  }
  close();
  flushQ();
  return out.replace(/^(<div><br><\/div>)+/, "");
}
