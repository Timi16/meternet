// A narrated, one-session walk-through of the hotspot box, for the M3 demo
// video: one phone, real openNDS + meterd + FNN on CKB testnet. Runs inside
// the simulated phone's network namespace, so every request comes from the
// phone's own address on the hotspot, as in the failure lab.
//
//   sudo ip netns exec phone node box/sim/demo.mjs [--stop-at-mb 6]
//
// Needs what lab.mjs needs: phone-net.sh up, payer.sh start with a ready
// channel to the box, and the box container (mn-box) running.

import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";

const BOX = "http://10.42.0.1:8400";
const WALLET = "http://10.42.0.1:8237";
const OUTSIDE = "https://ash-speed.hetzner.com/100MB.bin";
const LOGS = "/var/lib/meternet-box/logs";
const i = process.argv.indexOf("--stop-at-mb");
const STOP_AT = (i < 0 ? 6 : Number(process.argv[i + 1])) * 1024 * 1024;

const c = { b: "\x1b[1m", dim: "\x1b[2m", g: "\x1b[32m", r: "\x1b[31m", y: "\x1b[33m", cy: "\x1b[36m", x: "\x1b[0m" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mb = (b) => `${(b / 1024 / 1024).toFixed(1)} MB`;
const sh = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
let n = 0;
async function step(title, why) {
  console.log(`\n${c.b}${c.cy}── ${++n}. ${title}${c.x}`);
  if (why) console.log(`${c.dim}   ${why}${c.x}`);
  await sleep(1200);
}
// A new page for the video: a pause to read, then a clear screen.
async function page() {
  await sleep(6000);
  process.stdout.write("\x1b[2J\x1b[H");
}
const ok = (s) => console.log(`   ${c.g}✔${c.x} ${s}`);
const bad = (s) => console.log(`   ${c.r}✘${c.x} ${s}`);
const info = (s) => console.log(`     ${s}`);

async function json(url, init) {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000), ...init });
  return r.json();
}
const box = (path, method = "GET") => json(BOX + path, { method });
let id = 1;
async function wallet(method, params) {
  const b = await json(WALLET, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: id++, method, params: [params] }),
  });
  if (b.error) throw new Error(b.error.message);
  return b.result;
}
async function online() {
  try {
    const r = await fetch(OUTSIDE, { headers: { range: "bytes=0-999" }, signal: AbortSignal.timeout(5000) });
    await r.arrayBuffer();
    return true;
  } catch {
    return false;
  }
}
async function pay(invoice) {
  const t0 = Date.now();
  const { payment_hash } = await wallet("send_payment", { invoice });
  while (Date.now() - t0 < 60_000) {
    const p = await wallet("get_payment", { payment_hash });
    if (p.status === "Success" || p.status === "Failed") return { hash: payment_hash, status: p.status, ms: Date.now() - t0 };
    await sleep(150);
  }
  return { hash: payment_hash, status: "Inflight", ms: Date.now() - t0 };
}
// openNDS takes one ndsctl command at a time and answers exit 4 ("busy") to
// an overlapping one, e.g. while meterd reads usage: retry, as meterd does.
async function nds() {
  for (let k = 0; ; k++) {
    try {
      return JSON.parse(sh("docker", ["exec", "mn-box", "ndsctl", "json"]));
    } catch (e) {
      if (e.status !== 4 || k >= 20) throw e;
      await sleep(150);
    }
  }
}

// --reset: before a recording, make sure the phone starts unpaid. If an
// earlier run left it with paid data, use that data up (full speed) until the
// box cuts it, as it would any phone.
if (process.argv.includes("--reset")) {
  const v = await box("/api/hotspot/status").catch(() => ({}));
  if (v.gate_open) {
    const d = spawn("curl", ["-s", "-o", "/dev/null", OUTSIDE], { stdio: "ignore" });
    for (let k = 0; k < 240; k++) {
      const w = await box("/api/hotspot/status").catch(() => ({}));
      if (!w.gate_open) break;
      await sleep(500);
    }
    d.kill();
  }
  console.log((await online()) ? "reset: phone still online" : "reset: phone unpaid and blocked");
  process.exit(0);
}

// ---------------------------------------------------------------------------

console.log(`${c.b}MeterNet hotspot box: one live session on CKB testnet${c.x}`);
console.log(`${c.dim}${new Date().toISOString()}  ·  the phone is a Linux network namespace on the box's hotspot interface${c.x}`);

await step("The box", "openNDS (captive portal + per-phone firewall), meterd (the meter) and the box's own Fiber node");
info(`container   ${sh("docker", ["ps", "--filter", "name=mn-box", "--format", "{{.Image}}  ({{.Status}})"])}`);
// opennds -v prints its version and exits 1.
info(`openNDS     ${sh("docker", ["exec", "mn-box", "sh", "-c", "opennds -v; true"]).replace("This is ", "")}`);
const node = await json("http://10.42.0.1:8400/api/hotspot/info");
info(`Fiber node  ${node.box_pubkey.slice(0, 20)}…  (FNN v0.9.1, testnet)`);
info(`price       ${Number(BigInt(node.price_shannons)) / 1e8} CKB per ${mb(node.chunk_bytes)}`);

await step("A phone joins the hotspot", "it gets its address from the box's DHCP, like any phone on Wi-Fi");
const myIp = sh("ip", ["-4", "-o", "addr", "show", "dev", "mn-phone"]).split(/\s+/)[3].split("/")[0];
info(`phone address  ${myIp}  (from the box)`);

await step("Before paying: no internet", `the phone tries to reach ${new URL(OUTSIDE).host}`);
if (await online()) bad("the phone is ONLINE before paying");
else ok("blocked by openNDS: no internet before the first payment");
const st0 = await box("/api/hotspot/info");
ok(`but it can reach the box's portal (price ${Number(BigInt(st0.price_shannons)) / 1e8} CKB per 2 MB)`);

await step("The phone asks for its first 2 MB", "meterd calls new_invoice on the box's Fiber node");
let s = await box("/api/hotspot/chunk", "POST");
info(`session   ${s.session_id}`);
info(`invoice   ${s.invoice.slice(0, 48)}…`);
info(`hash      ${s.payment_hash}`);

await step("The phone's wallet pays it over Fiber", "send_payment over its private one-way channel to the box");
const paid = new Set();
let p = await pay(s.invoice);
paid.add(s.invoice);
ok(`${p.status} in ${p.ms} ms   ${p.hash.slice(0, 18)}…`);

await step("meterd sees Paid and opens the gate", "it polls get_invoice until Paid, then runs ndsctl auth for this phone");
for (let k = 0; k < 40 && !(s = await box("/api/hotspot/status")).gate_open; k++) await sleep(250);
ok(`gate open, ${mb(s.allowance_bytes)} paid`);
const me = Object.values((await nds()).clients).find((x) => x.ip === myIp);
info(`openNDS: ${me ? `${me.ip} is ${me.state}` : "phone not listed yet"}`);
if (await online()) ok("the phone is online");
else bad("the phone is still blocked");

await page();
await step("Browsing, paying as it goes", "a download at a phone's pace (256 KiB/s); the page pays for each next 2 MB before the last runs out");
const dl = spawn("curl", ["-s", "-o", "/dev/null", "--limit-rate", "256k", OUTSIDE], { stdio: "ignore" });
let paying = true;
let payments = 1;
const payer = (async () => {
  while (paying) {
    const v = await box("/api/hotspot/chunk", "POST").catch(() => ({}));
    if (paying && v.invoice && !paid.has(v.invoice)) {
      paid.add(v.invoice);
      const q = await pay(v.invoice).catch((e) => ({ status: "Failed", ms: 0, hash: String(e.message) }));
      if (q.status === "Success") {
        payments++;
        console.log(`     ${c.g}paid${c.x} chunk ${payments} in ${q.ms} ms   ${q.hash.slice(0, 18)}…`);
      } else console.log(`     ${c.r}${q.status}${c.x} ${q.hash.slice(0, 60)}`);
    }
    await sleep(300);
  }
})();
const t0 = Date.now();
const line = (v, note = "") =>
  console.log(
    `   ${String(Math.round((Date.now() - t0) / 1000)).padStart(3)}s  ${v.state.padEnd(6)} used ${mb(v.used_bytes).padStart(7)} of ${mb(v.allowance_bytes).padStart(7)} paid${note}`,
  );
for (;;) {
  s = await box("/api/hotspot/status");
  line(s);
  if (s.used_bytes >= STOP_AT) break;
  await sleep(2000);
}

await step("The user stops paying", "no more payments; the phone keeps downloading");
paying = false; // the payment loop sees this and stops; no need to wait for it
const stoppedAt = Date.now();
for (;;) {
  s = await box("/api/hotspot/status");
  const due = s.cut_due_in_ms == null ? "" : `   ${c.y}cut in ${Math.ceil(s.cut_due_in_ms / 1000)} s unless a payment lands${c.x}`;
  line(s, due);
  if (s.state === "cut") break;
  await sleep(2000);
}
dl.kill();

await step("Cut", "the paid data ran out, the 12 s grace passed, meterd ran ndsctl deauth");
await sleep(800);
const day = new Date().toISOString().slice(0, 10);
const lines = readdirSync(LOGS)
  .filter((f) => f.startsWith(`box-${day}`))
  .flatMap((f) => readFileSync(`${LOGS}/${f}`, "utf8").trim().split("\n"))
  .map((l) => JSON.parse(l))
  .filter((l) => l.session_id === s.session_id);
const cut = lines.find((l) => l.event === "cut");
const ms = cut.t_gate_closed_ms - cut.t_exhausted_ms;
(ms <= 15000 ? ok : bad)(`${c.b}gate closed ${(ms / 1000).toFixed(1)} s after the paid data ran out${c.x} (limit 15 s)`);
info(`stopped paying ${((cut.t_gate_closed_ms - stoppedAt) / 1000).toFixed(1)} s before the cut; the phone first used the data it had already paid for`);
if (await online()) bad("the phone is still online");
else ok("the phone is blocked again");

await page();
await step("The proof: the box's own log", "append-only JSON lines; every payment hash with its preimage, and the cut");
for (const l of lines.filter((l) => ["invoice_paid", "grace_started", "cut"].includes(l.event))) {
  if (l.event === "invoice_paid") {
    const h = "0x" + createHash("sha256").update(Buffer.from(l.preimage.slice(2), "hex")).digest("hex");
    console.log(`   ${l.ts.slice(11, 23)}  paid   ${l.payment_hash.slice(0, 22)}…  sha256(preimage) ${h === l.payment_hash ? `${c.g}matches${c.x}` : `${c.r}DOES NOT MATCH${c.x}`}`);
  } else if (l.event === "grace_started") {
    console.log(`   ${l.ts.slice(11, 23)}  grace  paid data used up (${mb(l.bytes_used)} of ${mb(l.allowance_bytes)})`);
  } else {
    console.log(`   ${l.ts.slice(11, 23)}  cut    ${l.cutoff_reason}, gate closed ${l.t_gate_closed_ms - l.t_exhausted_ms} ms after t_exhausted`);
  }
}
info(`device_id ${lines[0].device_id.slice(0, 16)}… (a salted hash of the MAC; the MAC is never logged)`);
console.log(`\n${c.b}Done:${c.x} ${payments} payments, cut in ${(ms / 1000).toFixed(1)} s.`);
process.exit(0);
