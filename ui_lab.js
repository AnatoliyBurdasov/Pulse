"use strict";
// Test helper: runs real components of a BUILT bundle without depending on minified names.
// A function is located by a stable text it contains; the definitions it uses are pulled
// from the same bundle. Only React, the network and the browser objects are replaced.
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");

const DIR = path.resolve(__dirname, process.env.PULSE_BUNDLE_DIR || "public");

function tokenize(code) {
  const out = [], n = code.length, templates = [];
  let i = 0, depth = 0;
  const push = (type, start, end) => out.push({ type, start, end, text: code.slice(start, end), depth });
  const regexAllowed = () => {
    const t = out[out.length - 1];
    if (!t) return true;
    if (t.type === "punct") return !/^[)\]}]$/.test(t.text);
    return t.type === "word" && /^(return|typeof|case|in|of|delete|void|throw|new|else|do)$/.test(t.text);
  };
  function template(start) {
    let j = start + 1;
    while (j < n && code[j] !== "`") {
      if (code[j] === "\\") j += 2;
      else if (code.startsWith("${", j)) return { end: j + 2, open: true };
      else j++;
    }
    return { end: j + 1, open: false };
  }
  while (i < n) {
    const c = code[i];
    if (/\s/.test(c)) { i++; continue; }
    if (code.startsWith("//", i)) { const e = code.indexOf("\n", i); i = e < 0 ? n : e; continue; }
    if (code.startsWith("/*", i)) { i = code.indexOf("*/", i + 2) + 2; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && code[j] !== c) j += code[j] === "\\" ? 2 : 1;
      push("string", i, j + 1); i = j + 1; continue;
    }
    if (c === "`" || (c === "}" && templates.length && templates[templates.length - 1] === depth)) {
      if (c === "}") templates.pop();
      const t = template(i);
      push("string", i, t.end);
      if (t.open) templates.push(depth);
      i = t.end; continue;
    }
    if (c === "/" && regexAllowed()) {
      let j = i + 1, set = false;
      while (j < n && code[j] !== "\n" && (set || code[j] !== "/")) {
        if (code[j] === "\\") j++; else if (code[j] === "[") set = true; else if (code[j] === "]") set = false;
        j++;
      }
      j++; while (/[a-z]/.test(code[j] || "")) j++;
      push("string", i, j); i = j; continue;
    }
    if (/[A-Za-z_$\u0080-\uffff]/.test(c)) {
      let j = i + 1;
      while (j < n && /[\w$\u0080-\uffff]/.test(code[j])) j++;
      push("word", i, j); i = j; continue;
    }
    if (/\d/.test(c)) { let j = i + 1; while (j < n && /[\w.]/.test(code[j])) j++; push("number", i, j); i = j; continue; }
    const three = code.substr(i, 3), two = code.substr(i, 2);
    const p = three === "..." || three === "===" || three === "!==" ? three : ["=>", "==", "!=", "<=", ">=", "&&", "||", "?.", "??"].includes(two) ? two : c;
    if (p === ")" || p === "]" || p === "}") depth--;
    push("punct", i, i + p.length);
    if (p === "(" || p === "[" || p === "{") depth++;
    i += p.length;
  }
  return out;
}

const cache = new Map();
function load(name) {
  if (cache.has(name)) return cache.get(name);
  const raw = fs.readFileSync(path.join(DIR, name + ".js"), "utf8").split("/*! Bundled license information")[0];
  const code = raw.replace(/\\u([0-9a-fA-F]{4})|\\x([0-9a-fA-F]{2})/g, (m, u, x) => {
    const v = parseInt(u || x, 16);
    return v >= 0x80 ? String.fromCharCode(v) : m;
  });
  const t = tokenize(code);
  const closer = (i) => { let j = i + 1; while (t[j] && !(t[j].depth === t[i].depth && /^[)\]}]$/.test(t[j].text))) j++; return j; };
  const functions = [], arrows = new Map(), declared = new Map();
  for (let i = 0; i < t.length; i++) {
    if (t[i].text === "function" && t[i + 1] && t[i + 1].type === "word") {
      const params = i + 2, body = closer(params) + 1, end = closer(body);
      const asyncStart = t[i - 1] && t[i - 1].text === "async" ? t[i - 1].start : t[i].start;
      const fn = { name: t[i + 1].text, start: asyncStart, end: t[end].end, depth: t[i].depth };
      functions.push(fn);
      const old = declared.get(fn.name);
      if (!old || fn.depth < old.depth) declared.set(fn.name, fn);
    } else if (t[i].type === "word" && t[i + 1] && t[i + 1].text === "=" && t[i - 1] && t[i - 1].text !== ".") {
      let k = i + 2;
      if (t[k] && t[k].text === "async") k++;
      const arrow = (t[k] && t[k].text === "(" && t[closer(k) + 1] && t[closer(k) + 1].text === "=>") || (t[k + 1] && t[k + 1].text === "=>");
      if (!arrow) continue;
      let j = i + 2;
      while (t[j] && !((t[j].depth <= t[i].depth && /^[,;]$/.test(t[j].text)) || (t[j].depth < t[i].depth && /^[)\]}]$/.test(t[j].text)))) j++;
      if (!arrows.has(t[i].text)) arrows.set(t[i].text, { start: t[i + 2].start, end: t[j - 1].end, depth: t[i].depth });
    }
  }
  const bundle = { name, code, tokens: t, functions, arrows, declared };
  cache.set(name, bundle);
  return bundle;
}

// Outermost component function (below the bundle wrappers) that contains the marker.
function find(bundle, marker) {
  const at = bundle.code.indexOf(marker);
  if (at < 0) throw Error(`В ${bundle.name}.js нет текста: ${marker}`);
  const inside = bundle.functions.filter((f) => f.start <= at && f.end > at);
  if (!inside.length) throw Error(`Текст вне функции: ${marker}`);
  return inside.sort((a, b) => a.depth - b.depth || b.start - a.start)[0];
}

// Minimal hooks runtime: enough to render a component or a hook repeatedly.
function makeReact() {
  const slots = [], pending = [];
  let index = 0, dirty = false;
  const changed = (a, b) => !a || !b || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));
  const React = {
    Fragment: "fragment",
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState(initial) {
      const i = index++;
      if (!(i in slots)) slots[i] = { value: typeof initial === "function" ? initial() : initial };
      return [slots[i].value, (v) => { slots[i].value = typeof v === "function" ? v(slots[i].value) : v; dirty = true; }];
    },
    useMemo(fn, deps) { const i = index++; const slot = slots[i] || (slots[i] = {}); if (changed(slot.deps, deps)) { slot.value=fn(); slot.deps=deps; } return slot.value; },
    useRef(value) { const i = index++; if (!(i in slots)) slots[i] = { current: value }; return slots[i]; },
    useEffect(fn, deps) {
      const i = index++;
      const slot = slots[i] || (slots[i] = {});
      if (!slot.ran || !deps || changed(slot.deps, deps)) pending.push(() => {
        if (slot.cleanup) slot.cleanup();
        slot.ran = true; slot.deps = deps;
        const c = fn();
        slot.cleanup = typeof c === "function" ? c : null;
      });
    },
  };
  return {
    React,
    render(fn) { index = 0; dirty = false; const result = fn(); pending.splice(0).forEach((f) => f()); return result; },
    get dirty() { return dirty; },
    unmount() { slots.forEach((s) => s && s.cleanup && s.cleanup()); },
  };
}

// Assemble the component found by marker plus everything it uses, then expose it.
// options.api: regular expression whose first group is the bundle's name for the API helper.
function component(bundleName, marker, { globals = {}, api, apiStub, stubs = {} } = {}) {
  const bundle = load(bundleName);
  const root = find(bundle, marker);
  const react = makeReact();
  const context = { console, JSON, Math, Date, Number, String, Object, Array, Set, Map, Intl, Error, Promise, RegExp, ...globals };
  const provided = new Set(Object.keys(context));
  if (api) {
    const m = bundle.code.slice(root.start, root.end).match(api) || bundle.code.match(api);
    if (!m) throw Error("Не найден вызов API: " + api);
    context[m[1]] = apiStub; provided.add(m[1]);
  }
  for (const [k, v] of Object.entries(stubs)) { context[k] = v; provided.add(k); }
  const parts = new Map();
  const reactNames = new Set();
  function add(name, start, end, isArrow) {
    const source = bundle.code.slice(start, end);
    parts.set(name, isArrow ? `var ${name}=${source};` : source);
    for (const m of source.matchAll(/(?:\(0,\s*)?([\w$]+)(?:\.default)?\.(?:createElement|useState|useEffect|useMemo|useRef|Fragment)\b/g))
      if (m[1] !== "document") reactNames.add(m[1]);
    const local = bundle.tokens.filter((x) => x.start >= start && x.end <= end);
    for (let i = 0; i < local.length; i++) {
      const t = local[i], prev = local[i - 1], next = local[i + 1];
      if (t.type !== "word" || parts.has(t.text) || provided.has(t.text)) continue;
      if (prev && (prev.text === "." || prev.text === "?.")) continue;
      if (next && next.text === ":" && prev && (prev.text === "{" || prev.text === ",")) continue;
      // Template literals are single tokens, so identifiers inside ${} are scanned separately below.
      resolve(t.text);
    }
    for (const m of source.matchAll(/\$\{\s*([A-Za-z_$][\w$]*)/g)) resolve(m[1]);
  }
  function resolve(name) {
    if (parts.has(name) || provided.has(name)) return;
    const fn = bundle.declared.get(name), arrow = bundle.arrows.get(name);
    // Minifiers reuse short names inside functions: only module-level definitions are shared.
    if (fn && fn.depth <= root.depth) add(name, fn.start, fn.end, false);
    else if (arrow && arrow.depth <= root.depth + 2) add(name, arrow.start, arrow.end, true);
  }
  add(root.name, root.start, root.end, false);
  for (const n of reactNames) {
    if (provided.has(n)) continue;
    parts.delete(n);
    context[n] = { ...react.React, default: react.React };
  }
  vm.createContext(context);
  const script = [...parts.values()].join("\n") + `\n;globalThis.__component=${root.name};`;
  try { vm.runInContext(script, context); } catch (e) {
    for (const [n, src] of parts) { try { new vm.Script(src); } catch (x) { e.message += ` | определение ${n}: ${src.slice(0, 120)} … ${src.slice(-120)}`; break; } }
    throw e;
  }
  // Icons and other bundle constants that are not needed for behaviour resolve to undefined.
  const call = (fn) => {
    for (let tries = 0; tries < 80; tries++) {
      try { return fn(); } catch (e) {
        const m = e && e.name === "ReferenceError" && e.message.match(/^([\w$]+) is not defined/);
        if (!m) throw e;
        context[m[1]] = undefined;
      }
    }
  };
  return {
    bundle, context, react,
    render: (...args) => call(() => react.render(() => context.__component(...args))),
    unmount: () => react.unmount(),
  };
}

const json = (v) => JSON.parse(JSON.stringify(v));
function walk(node, visit) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, visit));
  if (node === null || node === undefined || node === false) return;
  visit(node);
  if (typeof node === "object") walk(node.children, visit);
}
const all = (tree, predicate) => { const out = []; walk(tree, (n) => { if (typeof n === "object" && predicate(n)) out.push(n); }); return out; };
const text = (tree) => { let s = ""; walk(tree, (n) => { if (typeof n !== "object") s += n; }); return s; };
const tick = () => new Promise((r) => setImmediate(r));

module.exports = { DIR, load, find, component, all, text, json, tick };
