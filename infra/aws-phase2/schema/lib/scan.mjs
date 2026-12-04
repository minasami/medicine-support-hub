// Tiny JS/TS lexical helpers. No dependencies, no execution of repo code.
// All helpers work on a "masked" copy of the source: comments are replaced by spaces (newlines kept), so every
// index into the masked text is also a valid index into the original file (line numbers stay exact).

const REGEX_PREV = new Set(["(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);

/** Replace comments with spaces. Strings, template literals and regex literals are kept intact. */
export function maskComments(src) {
  let out = "";
  let i = 0;
  let lastSig = "";
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === "/" && d === "/") {
      while (i < n && src[i] !== "\n") { out += " "; i++; }
      continue;
    }
    if (c === "/" && d === "*") {
      out += "  "; i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) { out += src[i] === "\n" ? "\n" : " "; i++; }
      if (i < n) { out += "  "; i += 2; }
      continue;
    }
    if (c === '"' || c === "'") {
      const q = c; let j = i + 1;
      while (j < n && src[j] !== q && src[j] !== "\n") { if (src[j] === "\\") j++; j++; }
      out += src.slice(i, j + 1); i = j + 1; lastSig = q; continue;
    }
    if (c === "`") {
      let j = i + 1; let depth = 0;
      while (j < n) {
        if (src[j] === "\\") { j += 2; continue; }
        if (depth === 0 && src[j] === "`") break;
        if (src[j] === "$" && src[j + 1] === "{") { depth++; j += 2; continue; }
        if (depth > 0 && src[j] === "}") { depth--; j++; continue; }
        j++;
      }
      out += src.slice(i, j + 1); i = j + 1; lastSig = "`"; continue;
    }
    if (c === "/" && (lastSig === "" || REGEX_PREV.has(lastSig) || /\b(return|typeof|case|of|in)$/.test(out.slice(-8).trimEnd()))) {
      // regex literal
      let j = i + 1; let inClass = false;
      while (j < n && src[j] !== "\n") {
        if (src[j] === "\\") { j += 2; continue; }
        if (src[j] === "[") inClass = true; else if (src[j] === "]") inClass = false;
        else if (src[j] === "/" && !inClass) break;
        j++;
      }
      if (j < n && src[j] === "/") { out += src.slice(i, j + 1); i = j + 1; lastSig = "/"; while (/[a-z]/.test(src[i] || "")) { out += src[i]; i++; } continue; }
    }
    out += c; if (!/\s/.test(c)) lastSig = c; i++;
  }
  return out;
}

/** Index of the bracket matching the opener at `open` (one of ( [ {), skipping strings/templates. -1 when unbalanced. */
export function matchClose(text, open) {
  const pairs = { "(": ")", "[": "]", "{": "}" };
  const stack = [pairs[text[open]]];
  let i = open + 1;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '"' || c === "'") {
      let j = i + 1; while (j < n && text[j] !== c && text[j] !== "\n") { if (text[j] === "\\") j++; j++; }
      i = j + 1; continue;
    }
    if (c === "`") {
      let j = i + 1; let depth = 0;
      while (j < n) {
        if (text[j] === "\\") { j += 2; continue; }
        if (depth === 0 && text[j] === "`") break;
        if (text[j] === "$" && text[j + 1] === "{") { depth++; j += 2; continue; }
        if (depth > 0 && text[j] === "}") { depth--; j++; continue; }
        j++;
      }
      i = j + 1; continue;
    }
    if (c === "(" || c === "[" || c === "{") stack.push(pairs[c]);
    else if (c === ")" || c === "]" || c === "}") {
      if (c !== stack[stack.length - 1]) return -1;
      stack.pop();
      if (!stack.length) return i;
    }
    i++;
  }
  return -1;
}

/** Split `text` on commas at bracket depth 0. Returns [{text, start}] (start is the offset inside `text`). */
export function splitTopLevel(text, sep = ",") {
  const parts = [];
  let start = 0; let i = 0; const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '"' || c === "'") { let j = i + 1; while (j < n && text[j] !== c && text[j] !== "\n") { if (text[j] === "\\") j++; j++; } i = j + 1; continue; }
    if (c === "`") { const e = skipTemplate(text, i); i = e + 1; continue; }
    if (c === "(" || c === "[" || c === "{") { const e = matchClose(text, i); if (e < 0) { i++; continue; } i = e + 1; continue; }
    if (c === sep) { parts.push({ text: text.slice(start, i), start }); start = i + 1; }
    i++;
  }
  parts.push({ text: text.slice(start), start });
  return parts.filter((p) => p.text.trim() !== "");
}

function skipTemplate(text, i) {
  let j = i + 1; let depth = 0; const n = text.length;
  while (j < n) {
    if (text[j] === "\\") { j += 2; continue; }
    if (depth === 0 && text[j] === "`") break;
    if (text[j] === "$" && text[j + 1] === "{") { depth++; j += 2; continue; }
    if (depth > 0 && text[j] === "}") { depth--; j++; continue; }
    j++;
  }
  return j;
}

/** Split at a top-level binary operator token such as "||", "??" or "?". */
export function splitOperator(text, op) {
  const parts = []; let start = 0; let i = 0; const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '"' || c === "'") { let j = i + 1; while (j < n && text[j] !== c && text[j] !== "\n") { if (text[j] === "\\") j++; j++; } i = j + 1; continue; }
    if (c === "`") { i = skipTemplate(text, i) + 1; continue; }
    if (c === "(" || c === "[" || c === "{") { const e = matchClose(text, i); if (e < 0) { i++; continue; } i = e + 1; continue; }
    if (text.startsWith(op, i)) { parts.push(text.slice(start, i)); i += op.length; start = i; continue; }
    i++;
  }
  parts.push(text.slice(start));
  return parts;
}

export function makeLineIndex(src) {
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === "\n") starts.push(i + 1);
  return (idx) => {
    let lo = 0; let hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= idx) lo = mid; else hi = mid - 1; }
    return lo + 1;
  };
}

export function unquote(text) {
  const t = text.trim();
  const m = /^(["'`])((?:\\.|(?!\1)[^\\\n])*)\1$/s.exec(t);
  if (!m) return null;
  if (m[1] === "`" && m[2].includes("${")) return null;
  return m[2].replace(/\\(["'`\\])/g, "$1");
}

/** Read the initializer expression that starts at `from` (just after "="), up to the end of the statement. */
export function readStatementExpr(text, from) {
  let i = from; const n = text.length; let depth = 0;
  let lastSig = "=";
  while (i < n) {
    const c = text[i];
    if (c === '"' || c === "'") { let j = i + 1; while (j < n && text[j] !== c && text[j] !== "\n") { if (text[j] === "\\") j++; j++; } i = j + 1; lastSig = c; continue; }
    if (c === "`") { i = skipTemplate(text, i) + 1; lastSig = "`"; continue; }
    if (c === "(" || c === "[" || c === "{") { const e = matchClose(text, i); if (e < 0) return text.slice(from, i); i = e + 1; lastSig = text[e]; continue; }
    if (c === ";") break;
    if (c === "\n") {
      const rest = text.slice(i + 1, i + 40).trimStart();
      const contOps = /^(\|\||&&|\?\?|\?|:|\.|\+|-|\*|\/|,|=>|\)|\]|\})/;
      if (!/[=|&?:+\-*(,[{]$/.test(lastSig) && !contOps.test(rest)) break;
    }
    if (!/\s/.test(c)) lastSig = c;
    i++;
  }
  return text.slice(from, i);
}
