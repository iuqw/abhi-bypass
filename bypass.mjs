import { createHash, createHmac, scryptSync } from "node:crypto";
import { measureTree } from "./engine.mjs";

const args = process.argv.slice(2);
const opt = { timeout: 15000, quiet: false };
let target = "http://localhost:8787/";
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--ua") opt.ua = args[++i];
  else if (a === "--timeout") opt.timeout = +args[++i];
  else if (a === "--quiet") opt.quiet = true;
  else if (a === "-h" || a === "--help") {
    console.log("usage: node bypass.mjs [url] [--ua UA] [--timeout ms] [--quiet]");
    process.exit(0);
  } else if (!a.startsWith("--")) target = a;
}
const url = new URL(target);
const ORIGIN = url.origin;
const UA = opt.ua || "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const log = (...a) => { if (!opt.quiet) console.error(...a); };

const b64u = (bytes) => Buffer.from(bytes).toString("base64url");
const unb64u = (s) => new Uint8Array(Buffer.from(s, "base64url"));
const sha256 = (bytes) => new Uint8Array(createHash("sha256").update(bytes).digest());

// same keystream
function maskSignals(bytes, seed) {
  const out = new Uint8Array(bytes.length);
  const blk = new Uint8Array(seed.length + 12);
  blk.set(seed, 0);
  blk.set([0x61, 0x62, 0x68, 0x69, 0x2d, 0x73, 0x69, 0x67], seed.length); // abhi sig
  for (let o = 0, ctr = 0; o < bytes.length; o += 32, ctr++) {
    const e = blk.length;
    blk[e - 4] = ctr >>> 24; blk[e - 3] = ctr >>> 16; blk[e - 2] = ctr >>> 8; blk[e - 1] = ctr;
    const ks = sha256(blk);
    for (let i = 0; i < 32 && o + i < bytes.length; i++) out[o + i] = bytes[o + i] ^ ks[i];
  }
  return out;
}

function powInput(seed, index, nonce) {
  const p = new Uint8Array(seed.length + 5);
  p.set(seed);
  const s = seed.length;
  p[s] = index & 0xff;
  p[s + 1] = nonce & 0xff; p[s + 2] = (nonce >>> 8) & 0xff; p[s + 3] = (nonce >>> 16) & 0xff; p[s + 4] = (nonce >>> 24) & 0xff;
  return p;
}
function leadingZeroBits(h) {
  let n = 0;
  for (const b of h) { if (b === 0) { n += 8; continue; } return n + Math.clz32(b) - 24; }
  return n;
}

async function fetchWithTimeout(u, init = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), opt.timeout);
  try { return await fetch(u, { ...init, signal: ac.signal }); }
  finally { clearTimeout(timer); }
}

function pageHeaders(extra = {}) {
  return {
    "user-agent": UA,
    accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
    "accept-language": "en-US,en;q=0.9",
    "accept-encoding": "gzip, deflate, br",
    "sec-ch-ua": '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"Windows"',
    "sec-fetch-site": "none",
    "sec-fetch-mode": "navigate",
    "sec-fetch-user": "?1",
    "sec-fetch-dest": "document",
    "upgrade-insecure-requests": "1",
    ...extra,
  };
}

function apiHeaders(referer, extra = {}) {
  return {
    "user-agent": UA,
    accept: "*/*",
    "accept-language": "en-US,en;q=0.9",
    "accept-encoding": "gzip, deflate, br",
    "sec-ch-ua": '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"Windows"',
    "sec-fetch-site": "same-origin",
    "sec-fetch-mode": "cors",
    "sec-fetch-dest": "empty",
    origin: ORIGIN,
    referer,
    "content-type": "application/json",
    ...extra,
  };
}

function browserReport(ch, boxes) {
  const ua = UA;
  const gl = ["Google Inc. (NVIDIA)", "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)"];
  const sig = {
    ua,
    pl: "Win32",
    ven: "Google Inc.",
    lang: ["en-US", "en"],
    tz: "America/New_York",
    hc: 8,
    dm: 8,
    mtp: 0,
    wd: false,
    sc: true,
    uad: { b: ["Google Chrome/131", "Chromium/131", "Not_A Brand/24"], m: false, p: "Windows" },
    scr: [1920, 1080, 1920, 1040, 1920, 1040, 1920, 960, 1, 24],
    plg: 5,
    mime: 4,
    gl,
    glp: gl,
    auto: [],
    cdp: false,
    perm: false,
    csp: false,
    tamp: [],
    nat: true,
    rlm: [],
    rwd: false,
    chr: true,
    all: true,
    box: boxes,
    eng: "blink",
    fr: false,
    ptr: [true, true, false],
    rtt: 50,
    foc: true,
    hl: 2,
    ref: true,
    ev: 0,
    wua: ua,
    wpl: "Win32",
    whc: 8,
    wlang: "en-US,en",
    wgl: gl,
  };
  return sig;
}

function solvePow(ch) {
  const seed = unb64u(ch.s);
  const nonces = new Array(ch.c);
  const maxmem = 256 * ch.n * ch.r + 1024 * 1024;
  for (let i = 0; i < ch.c; i++) {
    let nonce = 0;
    for (;;) {
      const hash = scryptSync(powInput(seed, i, nonce), seed, 32, { N: ch.n, r: ch.r, p: 1, maxmem });
      if (leadingZeroBits(hash) >= ch.b) { nonces[i] = nonce; break; }
      nonce = (nonce + 1) >>> 0;
      if (nonce === 0) throw new Error("exhausted nonce space");
    }
    log(`  puzzle ${i + 1}/${ch.c} solved at nonce ${nonces[i]}`);
  }
  return nonces;
}

//pull the challenge json
function extractChallenge(html) {
  const m = /id="abhi-d">([\s\S]*?)<\/script>/.exec(html);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}

log(`[*] target ${ORIGIN}${url.pathname}${url.search}`);
log(`[*] UA: ${UA}`);

let currentUrl = url.href;
let res = await fetchWithTimeout(currentUrl, { headers: pageHeaders(), redirect: "manual" });
log(`[*] GET ${new URL(currentUrl).pathname} -> ${res.status} x-abhi=${res.headers.get("x-abhi") || "-"}`);
for (let hops = 0; res.status >= 300 && res.status < 400 && res.headers.get("location") && hops < 5; hops++) {
  currentUrl = new URL(res.headers.get("location"), currentUrl).href;
  log(`[*] following redirect -> ${currentUrl}`);
  res = await fetchWithTimeout(currentUrl, { headers: pageHeaders(), redirect: "manual" });
}

let cookieName = "abhi_pass";

if (res.headers.get("x-abhi") === "challenge" || res.status === 403) {
  let html = await res.text();
  let ch = extractChallenge(html);
  if (!ch) {
    log("[!] no challenge in response; body starts:", html.slice(0, 120).replace(/\s+/g, " "));
    process.exit(2);
  }
  const pageUrl = res.url || currentUrl;
  let attempt = 0;
  let solved = false;
  while (!solved && attempt < 4) {
    attempt++;
    const boxes = measureTree(ch.d);
    log(`[*] layout probe: computed ${boxes.length / 4} boxes with the CSS engine`);
    const t0 = Date.now();
    const n = solvePow(ch);
    const ms = Date.now() - t0;
    const sig = browserReport(ch, boxes);
    const g = b64u(maskSignals(new TextEncoder().encode(JSON.stringify(sig)), unb64u(ch.s)));
    const prefix = (ch.p || "/.abhi").replace(/\/+$/, "");
    const body = JSON.stringify({ t: ch.t, n, g, m: ms });
    const verifyUrl = `${ORIGIN}${prefix}/verify`;
    log(`[*] POST ${prefix}/verify (${body.length} bytes)`);
    const vr = await fetchWithTimeout(verifyUrl, {
      method: "POST", headers: apiHeaders(pageUrl), body, redirect: "manual",
    });
    const setCookie = vr.headers.get("set-cookie");
    let data = {};
    try { data = await vr.json(); } catch {}
    log(`[*] verify -> ${vr.status} ${JSON.stringify(data).slice(0, 160)}`);
    if (data.ok) {
      const raw = data.cookie || setCookie || "";
      const kv = raw.split(";")[0].trim();
      if (!kv || !kv.includes("=")) { log("[!] ok but no cookie in response"); process.exit(3); }
      cookieName = kv;
      solved = true;
      break;
    }
    if (data.retry) {
      log(`[*] step-up: harder puzzle (tier ${data.retry.b}-bit), solving again`);
      ch = data.retry;
      continue;
    }
    if (data.to || data.r === "blocked" || data.r === "banned") {
      log(`[!] refused: ${data.r || data.to}`);
      process.exit(4);
    }
    if (data.r === "expired" && data.retry) { ch = data.retry; continue; }
    log("[!] verify failed:", JSON.stringify(data));
    process.exit(4);
  }
  if (!solved) { log("[!] never got a pass"); process.exit(4); }
} else if (res.status === 200) {
  log("[*] page loaded without a challenge; nothing to bypass");
  if (opt.quiet) console.log(await res.text());
  process.exit(0);
} else {
  log(`[!] unexpected status ${res.status}`);
  process.exit(5);
}
const finalRes = await fetchWithTimeout(currentUrl, {
  headers: pageHeaders({ cookie: cookieName }),
  redirect: "manual",
});
const finalBody = await finalRes.text();
log(`[*] GET ${url.pathname} with pass -> ${finalRes.status} x-abhi=${finalRes.headers.get("x-abhi") || "-"} (${finalBody.length} bytes)`);
console.log(JSON.stringify({
  ok: finalRes.status === 200,
  status: finalRes.status,
  cookie: cookieName,
  bytes: finalBody.length,
  preview: finalBody.slice(0, 300).replace(/\s+/g, " "),
}, null, 2));
process.exit(finalRes.status === 200 ? 0 : 6);
