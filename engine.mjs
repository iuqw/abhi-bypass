// reimplementation of the layout subset used by abhi lol



function splitTop(str, sep) {
  const out = [];
  let depth = 0, start = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === sep && depth === 0) {
      out.push(str.slice(start, i));
      start = i + 1;
    }
  }
  out.push(str.slice(start));
  return out;
}

function splitWS(str) {
  const out = [];
  let depth = 0, cur = "";
  for (const c of str.trim()) {
    if (c === "(") depth++;
    else if (c === ")") depth--;
    if (/\s/.test(c) && depth === 0) {
      if (cur) out.push(cur);
      cur = "";
    } else cur += c;
  }
  if (cur) out.push(cur);
  return out;
}

const UNITS = { px: 1, in: 96, pc: 16, pt: 4 / 3, cm: 96 / 2.54, mm: 96 / 25.4, Q: 96 / 101.6 };

export function evalLen(str, vars = new Map(), percent = 0) {
  if (typeof str !== "string") return NaN;
  let i = 0;
  const s = str;
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  const fail = () => { throw NaN; };
  const num = () => {
    const m = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i.exec(s.slice(i));
    if (!m) fail();
    i += m[0].length;
    return +m[0];
  };
  function primary() {
    ws();
    if (s[i] === "(") {
      i++;
      const v = sum();
      ws();
      if (s[i] !== ")") fail();
      i++;
      return v;
    }
    const ch = s[i];
    if (ch === "+" || ch === "-" || ch === "." || (ch >= "0" && ch <= "9")) {
      const n = num();
      if (s[i] === "%") { i++; return (n * percent) / 100; }
      const m = /^[a-zA-Z]+/.exec(s.slice(i));
      if (m) {
        i += m[0].length;
        const f = UNITS[m[0]];
        if (f === undefined) fail();
        return n * f;
      }
      return n;
    }
    const m = /^[a-zA-Z-]+/.exec(s.slice(i));
    if (!m) fail();
    const fn = m[0];
    i += fn.length;
    ws();
    if (s[i] !== "(") fail();
    i++;
    if (fn === "var") {
      ws();
      const nm = /^--[A-Za-z0-9_-]+/.exec(s.slice(i));
      if (!nm) fail();
      i += nm[0].length;
      ws();
      let fallback;
      if (s[i] === ",") {
        i++;
        fallback = sum();
        ws();
      }
      if (s[i] !== ")") fail();
      i++;
      const raw = vars.get(nm[0]);
      if (raw !== undefined) {
        if (raw === "__evaluating__") return NaN;
        vars.set(nm[0], raw); // no-op, keep
        return evalLen(raw, vars, percent);
      }
      if (fallback === undefined) return NaN;
      return fallback;
    }
    const args = [];
    for (;;) {
      args.push(sum());
      ws();
      if (s[i] === ",") { i++; continue; }
      if (s[i] === ")") { i++; break; }
      fail();
    }
    if (fn === "calc" || fn === "") {
      if (args.length !== 1) fail();
      return args[0];
    }
    if (fn === "min") return Math.min(...args);
    if (fn === "max") return Math.max(...args);
    if (fn === "clamp") { if (args.length !== 3) fail(); return Math.max(args[0], Math.min(args[1], args[2])); }
    fail();
  }
  function unary() {
    ws();
    if (s[i] === "+") { i++; return unary(); }
    if (s[i] === "-") { i++; return -unary(); }
    return primary();
  }
  function product() {
    let v = unary();
    for (;;) {
      ws();
      if (s[i] === "*") { i++; v *= unary(); }
      else if (s[i] === "/") { i++; v /= unary(); }
      else return v;
    }
  }
  function sum() {
    let v = product();
    for (;;) {
      ws();
      if (s[i] === "+") { i++; v += product(); }
      else if (s[i] === "-") { i++; v -= product(); }
      else return v;
    }
  }
  try {
    const v = sum();
    ws();
    if (i !== s.length) return NaN;
    return Number.isFinite(v) ? v : NaN;
  } catch {
    return NaN;
  }
}

const LEN_PROPS = new Set([
  "width", "height", "min-width", "min-height", "max-width", "max-height",
  "left", "right", "top", "bottom",
  "margin-left", "margin-right", "margin-top", "margin-bottom",
  "padding-left", "padding-right", "padding-top", "padding-bottom", "flex-basis",
]);

function validLengthDecl(prop, val, vars) {
  if (val === "auto" || val === "none") return true;
  if (prop === "flex-basis" && val === "auto") return true;
  return Number.isFinite(evalLen(val, vars, 10));
}

function physicalProp(prop, wm, rtl) {
  const flow = writing(wm, rtl);
  if (prop.startsWith("max-")) {
    const rest = prop.slice(4);
    if (flow[rest]) return "max-" + flow[rest];
  }
  if (prop.startsWith("margin-")) {
    const rest = prop.slice(7);
    if (flow[rest]) return "margin-" + flow[rest];
  }
  if (flow[prop]) return flow[prop];
  return prop;
}

/** Parse one element's style attribute into cascaded props + inherited vars. */
function parseElement(css, parentVars, wm = 0, rtl = false) {
  const decls = [];
  for (const part of css.split(";")) {
    const p = part.trim();
    if (!p) continue;
    const c = p.indexOf(":");
    if (c < 0) continue;
    let prop = p.slice(0, c).trim();
    let val = p.slice(c + 1).trim();
    if (!prop.startsWith("--")) prop = prop.toLowerCase();
    let important = false;
    if (/!important\s*$/i.test(val)) {
      important = true;
      val = val.replace(/!important\s*$/i, "").trim();
    }
    decls.push({ prop, val, important });
  }
  const vars = new Map(parentVars);
  const custom = new Map();
  for (const d of decls) {
    if (!d.prop.startsWith("--")) continue;
    const prev = custom.get(d.prop);
    if (!prev || d.important || !prev.important) custom.set(d.prop, d);
  }
  for (const [k, d] of custom) vars.set(k, d.val);

  const props = new Map();
  for (const d of decls) {
    if (d.prop.startsWith("--")) continue;
    const prop = physicalProp(d.prop, wm, rtl);
    if (LEN_PROPS.has(prop) && !validLengthDecl(prop, d.val, vars)) continue;
    const prev = props.get(prop);
    if (prev && prev.important && !d.important) continue;
    props.set(prop, d);
  }
  return {
    props: new Map([...props].map(([k, d]) => [k, d.val])),
    vars,
  };
}

const kw = (el, name) => el.props.get(name);

function len(el, name, base = 0) {
  const raw = el.props.get(name);
  if (raw === undefined) return undefined;
  if (raw === "auto" || raw === "none") return undefined;
  const v = evalLen(raw, el.vars, base);
  return Number.isFinite(v) ? v : undefined;
}

function lenAuto(el, name, base = 0) {
  const raw = el.props.get(name);
  if (raw === undefined) return { kind: "absent" };
  if (raw === "auto") return { kind: "auto" };
  const v = evalLen(raw, el.vars, base);
  return Number.isFinite(v) ? { kind: "num", v } : { kind: "absent" };
}

const writing = (wm, rtl) => {
  const across = wm === 0 ? ["top", "bottom"] : wm === 1 ? ["right", "left"] : ["left", "right"];
  const along = wm === 0 ? ["left", "right"] : ["top", "bottom"];
  if (rtl) along.reverse();
  return {
    "inline-size": wm ? "height" : "width",
    "block-size": wm ? "width" : "height",
    "inline-start": along[0],
    "inline-end": along[1],
    "block-start": across[0],
    "block-end": across[1],
  };
};

function wmOf(el) {
  const v = kw(el, "writing-mode") || "horizontal-tb";
  return v === "vertical-rl" ? 1 : v === "vertical-lr" ? 2 : 0;
}

function parseAngle(str) {
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*(deg|turn|rad|grad)?\s*$/i.exec(str);
  if (!m) return NaN;
  const n = +m[1], u = (m[2] || "deg").toLowerCase();
  return u === "deg" ? (n * Math.PI) / 180 : u === "turn" ? n * 2 * Math.PI : u === "grad" ? (n * Math.PI) / 200 : n;
}

function parseNumber(str) {
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*$/i.exec(str);
  return m ? +m[1] : NaN;
}

function parseTransform(el, w, h) {
  const raw = el.props.get("transform");
  if (!raw || raw === "none") return null;
  const fns = [];
  for (let i = 0; i < raw.length;) {
    while (i < raw.length && /\s/.test(raw[i])) i++;
    if (i >= raw.length) break;
    const m = /^[a-zA-Z]+/.exec(raw.slice(i));
    if (!m) return null;
    const name = m[0];
    i += name.length;
    while (i < raw.length && /\s/.test(raw[i])) i++;
    if (raw[i] !== "(") return null;
    let depth = 0, start = i + 1;
    for (; i < raw.length; i++) {
      if (raw[i] === "(") depth++;
      else if (raw[i] === ")") {
        depth--;
        if (depth === 0) break;
      }
    }
    if (raw[i] !== ")") return null;
    fns.push({ name: name.toLowerCase(), args: splitTop(raw.slice(start, i), ",") });
    i++;
  }
  // transform-origin
  let ox = w / 2, oy = h / 2;
  const org = el.props.get("transform-origin");
  if (org) {
    const parts = splitWS(org);
    if (parts.length >= 1) {
      const x = evalLen(parts[0], el.vars, w);
      if (Number.isFinite(x)) ox = x;
    }
    if (parts.length >= 2) {
      const y = evalLen(parts[1], el.vars, h);
      if (Number.isFinite(y)) oy = y;
    }
  }
  const steps = [];
  for (const f of fns) {
    if (f.name === "rotate") {
      const t = parseAngle(f.args[0] || "");
      if (!Number.isFinite(t)) return null;
      const c = Math.cos(t), s = Math.sin(t);
      steps.push(([x, y]) => [c * x - s * y, s * x + c * y]);
    } else if (f.name === "scale") {
      const a = parseNumber(f.args[0] || "");
      const b = f.args.length > 1 ? parseNumber(f.args[1]) : a;
      if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
      steps.push(([x, y]) => [a * x, b * y]);
    } else if (f.name === "translate") {
      const x = evalLen(f.args[0] || "0", el.vars, w);
      const y = f.args.length > 1 ? evalLen(f.args[1], el.vars, h) : 0;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      steps.push(([x0, y0]) => [x0 + x, y0 + y]);
    } else if (f.name === "matrix") {
      const a = f.args.map(parseNumber);
      if (a.length !== 6 || a.some((v) => !Number.isFinite(v))) return null;
      // matrix(a,b,c,d,e,f): x' = a*x + c*y + e, y' = b*x + d*y + f
      steps.push(([x, y]) => [a[0] * x + a[2] * y + a[4], a[1] * x + a[3] * y + a[5]]);
    } else return null;
  }
  steps.reverse(); 
  return ([x, y]) => {
    let px = x - ox, py = y - oy;
    for (const s of steps) [px, py] = s([px, py]);
    return [px + ox, py + oy];
  };
}

function solveAbsAxis(el, from, to, size, mFrom, mTo, full) {
  const L = lenAuto(el, from, full), R = lenAuto(el, to, full), W = lenAuto(el, size, full);
  const ML = lenAuto(el, mFrom, full), MR = lenAuto(el, mTo, full);
  const mlNum = ML.kind === "num" ? ML.v : 0, mrNum = MR.kind === "num" ? MR.v : 0;
  const l = L.kind === "num" ? L.v : null, r = R.kind === "num" ? R.v : null;
  let w, x;
  if (W.kind === "num") {
    w = W.v;
    if (l !== null && r !== null) {
      const free = full - l - r - w - mlNum - mrNum;
      if (ML.kind === "auto" && MR.kind === "auto") x = l + free / 2;
      else if (ML.kind === "auto") x = l + free;
      else if (MR.kind === "auto") x = l;
      else x = l;
    } else if (l !== null) {
      x = l + (ML.kind === "num" ? ML.v : 0);
    } else if (r !== null) {
      x = full - r - w - (MR.kind === "num" ? MR.v : 0);
    } else {
      x = mlNum;
    }
  } else {
    // width: auto
    if (l !== null && r !== null) {
      w = full - l - r - mlNum - mrNum;
      x = l + mlNum;
    } else {
      w = 0;
      x = l !== null ? l + mlNum : 0;
    }
  }
  return { pos: x, size: w };
}

export function measureTree(tree) {
  const boxes = [];
  const wrapper = parseElement(tree[0], new Map());
  const wrapW = len(wrapper, "width", 0) ?? 0;
  const wrapH = len(wrapper, "height", 0) ?? 0;
  const wrapperPlace = (x, y) => [x, y];
  for (const kid of tree[1]) {
    if (kid[0] !== undefined) layoutContainer(kid, { w: wrapW, h: wrapH, place: wrapperPlace }, wrapper.vars, boxes);
  }
  return boxes;
}

function layoutContainer(node, containing, parentVars, boxes) {
  const el = parseElement(node[0], parentVars);
  const W = solveAbsAxis(el, "left", "right", "width", "margin-left", "margin-right", containing.w);
  const H = solveAbsAxis(el, "top", "bottom", "height", "margin-top", "margin-bottom", containing.h);
  const bw = W.size, bh = H.size;
  const x0 = W.pos, y0 = H.pos;

  const pad = {
    left: len(el, "padding-left", 0) ?? 0,
    top: len(el, "padding-top", 0) ?? 0,
    right: len(el, "padding-right", 0) ?? 0,
    bottom: len(el, "padding-bottom", 0) ?? 0,
  };
  const cw = bw - pad.left - pad.right;
  const ch = bh - pad.top - pad.bottom;
  const wm = wmOf(el);
  const rtl = kw(el, "direction") === "rtl";
  const flow = writing(wm, rtl);
  const [I, B] = wm ? [ch, cw] : [cw, ch];

  const transform = parseTransform(el, bw, bh);
  const toRoot = (x, y) => {
    if (transform) [x, y] = transform([x, y]);
    const p = containing.place(x0 + x, y0 + y);
    return p;
  };

  const point = (i, b) => {
    let x, y;
    if (wm === 0) { x = rtl ? cw - i : i; y = b; }
    else if (wm === 1) { x = cw - b; y = rtl ? ch - i : i; }
    else { x = b; y = rtl ? ch - i : i; }
    return [x + pad.left, y + pad.top];
  };

  const phys = (r) => {
    if (!r) return null;
    const [i, b, iw, bh2] = r;
    const [xa, ya] = point(i, b), [xb, yb] = point(i + iw, b + bh2);
    return { left: Math.min(xa, xb), top: Math.min(ya, yb), w: Math.abs(xb - xa), h: Math.abs(yb - ya) };
  };

  const push = (rect) => {
    if (!rect) return;
    const corners = [
      toRoot(rect.left, rect.top),
      toRoot(rect.left + rect.w, rect.top),
      toRoot(rect.left, rect.top + rect.h),
      toRoot(rect.left + rect.w, rect.top + rect.h),
    ];
    const xs = corners.map((p) => p[0]), ys = corners.map((p) => p[1]);
    const x = Math.min(...xs), y = Math.min(...ys);
    boxes.push(x, y, Math.max(...xs) - x, Math.max(...ys) - y);
  };

  const ctx = {
    el, node, containing, parentVars, boxes, bw, bh, cw, ch, pad, wm, rtl, flow, I, B,
    point, phys, push, x0, y0, toRoot,
    childCB: (rect, itemEl) => ({
      w: rect.w, h: rect.h,
      place: (x, y) => toRoot(rect.left + x, rect.top + y),
    }),
  };
  ctx.childVarBase = el.vars;

  const display = kw(el, "display");
  const kids = node[1];
  if (display === "flex") layoutFlex(ctx, kids);
  else if (display === "grid") layoutGrid(ctx, kids);
  else {
    const childEls = kids.map((k) => parseElement(k[0], el.vars, wm, rtl));
    if (childEls.some((c) => kw(c, "position") === "absolute")) layoutAbsolute(ctx, kids, childEls);
    else if (childEls.some((c) => kw(c, "display") === "inline-block")) layoutInline(ctx, kids, childEls);
    else if (childEls.some((c) => kw(c, "float") === "left" || kw(c, "float") === "right")) layoutFloat(ctx, kids, childEls);
    else layoutBlock(ctx, kids, childEls);
  }
}

function itemChildContainer(itemNode) {
  return itemNode[1] && itemNode[1].length ? itemNode[1][0] : null;
}

function emitItems(ctx, kids, rects, itemEls) {
  for (let idx = 0; idx < kids.length; idx++) {
    const rect = rects[idx];
    if (!rect) continue;
    ctx.push(rect);
    const nested = itemChildContainer(kids[idx]);
    if (nested) {
      const cb = ctx.childCB(rect, itemEls[idx]);
      layoutContainer(nested, cb, itemEls[idx].vars, ctx.boxes);
    }
  }
}

function layoutFlex(ctx, kids) {
  const { el, wm, rtl, I, B, cw, ch } = ctx;
  const dir = kw(el, "flex-direction") || "row";
  const column = dir.startsWith("column");
  const back = dir.endsWith("-reverse");
  const wrapCss = kw(el, "flex-wrap") || "nowrap";
  const wrap = wrapCss.startsWith("wrap");
  const up = wrapCss === "wrap-reverse";
  const M = column ? B : I;
  const C = column ? I : B;
  const flow = ctx.flow;

  const itemEls = kids.map((k) => parseElement(k[0], el.vars, wm, rtl));
  const items = itemEls.map((c, idx) => {
    let grow = 0, shrink = 1, basis;
    const flex = kw(c, "flex");
    if (flex !== undefined) {
      const s = flex.trim();
      let m = /^(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+([\s\S]+)$/.exec(s);
      if (m) {
        grow = +m[1]; shrink = +m[2];
        basis = evalLen(m[3], c.vars, M);
      } else basis = evalLen("0px", c.vars, M);
    } else {
      grow = +(kw(c, "flex-grow") ?? 0) || 0;
      shrink = kw(c, "flex-shrink") !== undefined ? (+kw(c, "flex-shrink") || 0) : 1;
      const b = kw(c, "flex-basis");
      basis = b !== undefined ? evalLen(b, c.vars, M) : undefined;
    }
    if (!Number.isFinite(basis)) basis = 0;
    const order = kw(c, "order") !== undefined ? (+kw(c, "order") || 0) : 0;

    // main-before margin
    let side;
    if (!column) side = back ? flow["inline-end"] : flow["inline-start"];
    else side = back ? flow["block-end"] : flow["block-start"];
    const before = len(c, `margin-${side}`, I) ?? 0;

    // max main size
    const maxSide = column ? flow["block-size"] : flow["inline-size"];
    const max = len(c, `max-${maxSide}`, M) ?? Infinity;

    // cross size
    const crossSide = column ? flow["inline-size"] : flow["block-size"];
    const cross = len(c, crossSide, C);

    // align-self
    const alignCss = kw(c, "align-self");
    const align = alignCss === "flex-start" ? 1 : alignCss === "center" ? 2 : alignCss === "flex-end" ? 3 : 0;
    return { idx, c, grow, shrink, base: basis, order, before, max, cross, align, size: basis };
  });

  const sorted = [...items].sort((a, b) => (a.order - b.order) || (a.idx - b.idx));
  const lines = [[]];
  let used = 0;
  for (const it of sorted) {
    const outer = it.base + it.before;
    if (wrap && used && used + outer > M) { lines.push([]); used = 0; }
    lines[lines.length - 1].push(it);
    used += outer;
  }

  const justifyCss = kw(el, "justify-content") || "normal";
  const justify = justifyCss === "center" ? 1 : /^(?:flex-end|end|right)$/.test(justifyCss) ? 2
    : justifyCss === "space-between" ? 3 : justifyCss === "space-around" ? 4
    : justifyCss === "space-evenly" ? 5 : 0;

  function resolve(line) {
    const room = M - line.reduce((s, it) => s + it.base + it.before, 0);
    const factor = (it) => (room > 0 ? it.grow : it.shrink * it.base);
    let open = [];
    for (const it of line) {
      it.size = it.base;
      if (factor(it)) open.push(it);
    }
    while (open.length) {
      const free = M - line.reduce((s, it) => s + it.before + (open.includes(it) ? it.base : it.size), 0);
      const sum = open.reduce((s, it) => s + factor(it), 0);
      let clamped = false;
      for (const it of open) {
        const size = it.base + (free * factor(it)) / sum;
        it.over = size > it.max || size < 0;
        it.size = Math.max(0, Math.min(size, it.max));
        clamped ||= it.over;
      }
      open = clamped ? open.filter((it) => !it.over) : [];
    }
  }

  let across = 0;
  for (const line of lines) {
    resolve(line);
    const height = wrap ? Math.max(...line.map((it) => it.cross ?? 0)) : C;
    const free = Math.max(0, M - line.reduce((s, it) => s + it.size + it.before, 0)), k = line.length;
    let [m, gap] = [[0, 0], [free / 2, 0], [free, 0], k > 1 ? [0, free / (k - 1)] : [0, 0], [free / k / 2, free / k], [free / (k + 1), free / (k + 1)]][justify];
    for (const it of line) {
      m += it.before;
      const c = (it.cross !== undefined ? it.cross : height);
      const shift = [0, 0, (height - c) / 2, height - c][it.align];
      const x = back ? M - m - it.size : m;
      const y = up ? C - across - shift - c : across + shift;
      it.r = column ? [y, x, c, it.size] : [x, y, it.size, c];
      m += it.size + gap;
    }
    across += height;
  }

  const rects = items.map((it) => (it.r ? ctx.phys(it.r) : null));
  emitItems(ctx, kids, rects, itemEls);
}

function parseTracks(listStr, vars, percent, kind) {
  // Returns [{fr} | {size}] in order.
  const toks = splitWS(listStr);
  return toks.map((tok) => {
    let m = /^minmax\(([\s\S]+)\)$/.exec(tok);
    if (m) {
      const args = splitTop(m[1], ",").map((s) => s.trim());
      const max = args[1] ?? args[0];
      const fm = /^([0-9.]+)fr$/.exec(max);
      if (fm) return { fr: +fm[1] };
      const v = evalLen(max, vars, percent);
      return { size: Number.isFinite(v) ? v : 0 };
    }
    const fm = /^([0-9.]+)fr$/.exec(tok);
    if (fm) return { fr: +fm[1] };
    const v = evalLen(tok, vars, percent);
    return { size: Number.isFinite(v) ? v : 0 };
  });
}

function layoutGrid(ctx, kids) {
  const { el, wm, rtl, I, B } = ctx;
  const flow = ctx.flow;
  const itemEls = kids.map((k) => parseElement(k[0], el.vars, wm, rtl));
  const colTpl = kw(el, "grid-template-columns") || "";
  const rowTpl = kw(el, "grid-template-rows") || "";
  const colTracks = parseTracks(colTpl, el.vars, I);
  const rowTracks = parseTracks(rowTpl, el.vars, B);
  const cols = colTracks.length, rows = rowTracks.length;
  const gapToks = splitWS(kw(el, "gap") || "0 0");
  const gapB = evalLen(gapToks[0] || "0", el.vars, B);
  const gapI = gapToks.length > 1 ? evalLen(gapToks[1], el.vars, I) : gapB;
  // resolve column track sizes
  const fixedSum = colTracks.reduce((s, t) => s + (t.size || 0), 0);
  const frTotal = colTracks.reduce((s, t) => s + (t.fr || 0), 0);
  const left = I - gapI * (cols - 1) - fixedSum;
  for (const t of colTracks) if (t.fr) t.size = (left * t.fr) / frTotal;
  const colSizes = colTracks.map((t) => t.size);
  const rowSizes = rowTracks.map((t) => t.size);
  const dense = /\bdense\b/.test(kw(el, "grid-auto-flow") || "");
  function lineInfo(raw, count) {
    // count = number of tracks
    const lines = count + 1;
    const toLine = (s) => {
      const n = parseInt(s, 10);
      if (Number.isNaN(n) || n === 0) return null;
      return n > 0 ? n : lines + 1 + n;
    };
    const parts = String(raw).split("/").map((s) => s.trim());
    let start = null, end = null;
    const first = parts[0];
    if (/^span\s+\d+$/i.test(first)) {
      // no definite start
    } else if (/^-?\d+$/.test(first)) {
      start = toLine(first);
      if (parts[1]) {
        const sm = /^span\s+(\d+)$/i.exec(parts[1]);
        if (sm) end = start + +sm[1];
        else end = toLine(parts[1]);
      } else end = start + 1;
    }
    return { start, end };
  }

  const placements = itemEls.map((c, idx) => {
    const order = kw(c, "order") !== undefined ? (+kw(c, "order") || 0) : 0;
    const rowRaw = kw(c, "grid-row");
    const colRaw = kw(c, "grid-column");
    const r = rowRaw !== undefined ? lineInfo(rowRaw, rows) : { start: null, end: null };
    const co = colRaw !== undefined ? lineInfo(colRaw, cols) : { start: null, end: null };
    const explicit = r.start !== null && co.start !== null;
    let rs = 1, cs = 1;
    if (r.start !== null && r.end !== null) rs = r.end - r.start;
    else { const sm = /^span\s+(\d+)$/i.exec(String(rowRaw || "")); if (sm) rs = +sm[1]; }
    if (co.start !== null && co.end !== null) cs = co.end - co.start;
    else { const sm = /^span\s+(\d+)$/i.exec(String(colRaw || "")); if (sm) cs = +sm[1]; }
    return { idx, c, order, explicit, r0: r.start !== null ? r.start - 1 : null, c0: co.start !== null ? co.start - 1 : null, rs, cs };
  });

  const taken = new Set();
  const free = (r, c, rs, cs) => {
    if (c + cs > cols || r + rs > rows) return false;
    for (let y = r; y < r + rs; y++) for (let x = c; x < c + cs; x++) if (taken.has(y * cols + x)) return false;
    return true;
  };
  const take = (p) => { for (let y = p.r0; y < p.r0 + p.rs; y++) for (let x = p.c0; x < p.c0 + p.cs; x++) taken.add(y * cols + x); };

  // 1. definite both axes
  for (const p of placements) if (p.explicit) { p.r0 = p.r0; p.c0 = p.c0; take(p); p.placed = true; }
  // 2. auto-placed items in order-modified document order
  const autos = placements.filter((p) => !p.explicit).sort((a, b) => (a.order - b.order) || (a.idx - b.idx));
  let r = 0, c = 0;
  for (const p of autos) {
    if (dense) r = c = 0;
    while (r < rows && !free(r, c, p.rs, p.cs)) { if (++c >= cols) { c = 0; r++; } }
    if (r >= rows) continue; // not placed; generator omits it from the tree
    p.r0 = r; p.c0 = c; take(p); p.placed = true;
  }

  const edge = (sizes, gap, from, span) => {
    let at = 0, size = -gap;
    for (let i = 0; i < from; i++) at += sizes[i] + gap;
    for (let i = from; i < from + span; i++) size += sizes[i] + gap;
    return [at, size];
  };

  const rects = new Array(kids.length).fill(null);
  for (const p of placements) {
    if (!p.placed) continue;
    const [i0, iw] = edge(colSizes, gapI, p.c0, p.cs);
    const [b0, bh] = edge(rowSizes, gapB, p.r0, p.rs);
    const cellW = iw, cellH = bh;
    // explicit sizes in logical axes -> physical props
    const inProp = flow["inline-size"], blProp = flow["block-size"];
    const inlineLen = len(p.c, inProp, cellW);
    const blockLen = len(p.c, blProp, cellH);
    let w, h, offI = 0, offB = 0;
    if (inlineLen !== undefined) {
      w = inlineLen;
      const js = kw(p.c, "justify-self") || "normal";
      const align = kw(p.c, "align-self") || "normal";
      if (js === "center") offI = (cellW - w) / 2;
      else if (js === "end" || js === "self-end" || js === "right") offI = cellW - w;
    } else {
      w = cellW;
    }
    if (blockLen !== undefined) {
      h = blockLen;
      const align = kw(p.c, "align-self") || "normal";
      if (align === "center") offB = (cellH - h) / 2;
      else if (align === "end" || align === "self-end" || align === "start") {
        // generator's how=0 uses align-self:end; how=2 uses align-self:start
        if (align === "end" || align === "self-end") offB = cellH - h;
      }
    } else {
      h = cellH;
    }

      const js = kw(p.c, "justify-self");
      if (js === "center") offI = (cellW - w) / 2;
      else if (js === "end") offI = cellW - w;
      else offI = 0;
      const al = kw(p.c, "align-self");
      if (al === "center") offB = (cellH - h) / 2;
      else if (al === "end") offB = cellH - h;
      else offB = 0; // start or default stretch
    }
    const rect = ctx.phys([i0 + offI, b0 + offB, w, h]);
    rects[p.idx] = rect;
  }
  emitItems(ctx, kids, rects, itemEls);
}


function layoutInline(ctx, kids, itemEls) {
  const { el, wm, I, B } = ctx;
  const flow = ctx.flow;
  const alignCss = kw(el, "text-align") || "start";
  const align = alignCss === "center" ? 1 : alignCss === "end" ? 2 : 0;
  const inProp = flow["inline-size"], blProp = flow["block-size"];
  const items = itemEls.map((c, idx) => {
    const w = len(c, inProp, I) ?? 0;
    const h = len(c, blProp, B) ?? 0;
    const before = len(c, `margin-${flow["inline-start"]}`, I) ?? 0;
    const low = kw(c, "vertical-align") === "bottom";
    return { idx, c, w, h, before, low, r: null };
  });
  const lines = [];
  let used = Infinity;
  for (const it of items) {
    if (used + it.before + it.w > I) { lines.push([]); used = 0; }
    lines[lines.length - 1].push(it);
    used += it.before + it.w;
  }
  let b = 0;
  for (const line of lines) {
    const height = Math.max(...line.map((it) => it.h));
    let i = ((I - line.reduce((s, it) => s + it.before + it.w, 0)) * align) / 2;
    for (const it of line) {
      i += it.before;
      const yoff = (it.low !== (wm === 2)) ? height - it.h : 0;
      it.r = [i, b + yoff, it.w, it.h];
      i += it.w;
    }
    b += height;
  }
  const rects = items.map((it) => ctx.phys(it.r));
  emitItems(ctx, kids, rects, itemEls);
}

function layoutFloat(ctx, kids, itemEls) {
  const { I, B } = ctx;
  const flow = ctx.flow;
  const inProp = flow["inline-size"], blProp = flow["block-size"];
  const placed = [];
  let top = 0;
  const rects = new Array(kids.length).fill(null);
  for (let idx = 0; idx < itemEls.length; idx++) {
    const c = itemEls[idx];
    const right = kw(c, "float") === "right";
    const clearCss = kw(c, "clear") || "none";
    const clear = clearCss === "left" ? 1 : clearCss === "right" ? 2 : clearCss === "both" ? 3 : 0;
    let w = len(c, inProp, I) ?? 0;
    let h = len(c, blProp, B) ?? 0;
    let y0 = top;
    for (const p of placed) if (clear & (p.right ? 2 : 1)) y0 = Math.max(y0, p.y + p.h);
    let x, y = y0;
    for (;;) {
      const near = placed.filter((p) => p.y + p.h > y);
      const from = Math.max(0, ...near.filter((p) => !p.right).map((p) => p.x + p.w));
      const to = Math.min(I, ...near.filter((p) => p.right).map((p) => p.x));
      if (w <= to - from) { x = right ? to - w : from; break; }
      if (!near.length) { x = right ? I - w : 0; break; }
      y = Math.min(...near.map((p) => p.y + p.h));
    }
    top = y;
    placed.push({ right, x, y, w, h });
    const r = [ctx.rtl ? I - x - w : x, y, w, h];
    rects[idx] = ctx.phys(r);
  }
  emitItems(ctx, kids, rects, itemEls);
}


function layoutBlock(ctx, kids, itemEls) {
  const { I, B } = ctx;
  const flow = ctx.flow;
  const inProp = flow["inline-size"], blProp = flow["block-size"];
  const rects = new Array(kids.length).fill(null);
  let b = 0, more = 0, less = 0;
  for (let idx = 0; idx < itemEls.length; idx++) {
    const c = itemEls[idx];
    const before = len(c, `margin-${flow["block-start"]}`, I) ?? 0;
    const after = len(c, `margin-${flow["block-end"]}`, I) ?? 0;
    more = Math.max(more, before); less = Math.min(less, before);
    const blockRaw = c.props.get(blProp);
    const empty = blockRaw === undefined;
    if (!empty) {
      const h = len(c, blProp, B) ?? 0;
      // inline-axis size and margins
      const inRaw = c.props.get(inProp);
      const msRaw = c.props.get(`margin-${flow["inline-start"]}`);
      const meRaw = c.props.get(`margin-${flow["inline-end"]}`);
      const msAuto = msRaw === "auto", meAuto = meRaw === "auto";
      const msLen = len(c, `margin-${flow["inline-start"]}`, I);
      const meLen = len(c, `margin-${flow["inline-end"]}`, I);
      let w, x;
      const inlineSize = inRaw !== undefined ? len(c, inProp, I) : undefined;
      if (inlineSize === undefined) {
        const ms = msLen ?? 0, me = meLen ?? 0;
        w = Math.max(0, I - ms - me);
        x = ms;
      } else {
        w = inlineSize;
        const free = I - w - (msAuto ? 0 : (msLen ?? 0)) - (meAuto ? 0 : (meLen ?? 0));
        let ms = msAuto ? (meAuto ? free / 2 : free) : (msLen ?? 0);
        let me = meAuto ? (msAuto ? free / 2 : 0) : (meLen ?? 0);
        // one auto takes all remaining space
        if (msAuto && meAuto) { ms = free / 2; me = free / 2; }
        else if (msAuto) ms = free;
        else if (meAuto) me = free;
        x = ms;
      }
      const y = b + more + less;
      rects[idx] = ctx.phys([x, y, w, h]);
      b += more + less + h;
      more = 0; less = 0;
    }
    more = Math.max(more, after); less = Math.min(less, after);
  }
  emitItems(ctx, kids, rects, itemEls);
}

function layoutAbsolute(ctx, kids, itemEls) {
  const { bw, bh } = ctx;
  const rects = new Array(kids.length).fill(null);
  for (let idx = 0; idx < itemEls.length; idx++) {
    const c = itemEls[idx];
    const X = solveAbsAxis(c, "left", "right", "width", "margin-left", "margin-right", bw);
    const Y = solveAbsAxis(c, "top", "bottom", "height", "margin-top", "margin-bottom", bh);
    rects[idx] = { left: X.pos, top: Y.pos, w: X.size, h: Y.size };
  }
  emitItems(ctx, kids, rects, itemEls);
}
