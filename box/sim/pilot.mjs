// A simulated, time-compressed field pilot on the real box (openNDS + meterd +
// FNN on CKB testnet) with simulated phones (box/sim/phone-net.sh up N). It is
// a soak test of the hotspot, not a substitute for real users: every output
// says "simulated".
//
//   sudo node box/sim/pilot.mjs <out-dir> [--days 14] [--day-min 30] [--phones 4] [--seed 1]
//
// Each simulated day lasts --day-min real minutes. Every day, every phone has
// 1-3 sessions at random times: it joins, pays while browsing 2-10 MB, then
// the user stops paying (most often), closes the tab, or locks the screen;
// the box must cut it within 15 s of its paid data running out. On set days
// the box is rebooted and the uplink drops for 20 s, whoever is online.
//
// Liquidity: the phones share one wallet (box/sim/payer.sh). When its
// channels to the box run low, the watcher opens a new one and logs it as a
// *user* top-up. The box operator takes no liquidity action at all; any that
// were needed would be logged with actor "provider" (H3 counts those).
//
// Writes to <out-dir>: pilot.json (settings, start, end), sessions.jsonl (one
// line per phone session), host.jsonl (reboots, uplink drops, liquidity
// actions, day boundaries), daily/day-NN.jsonl (the box's own log lines for
// each simulated day: the daily log export). Read it with meternet report.

import { spawn, execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const BOX_LOGS = "/var/lib/meternet-box/logs";
const PAYER = "http://10.42.0.1:8237";
const BOX_PUBKEY = process.env.BOX_PUBKEY ?? "03186544ca086b08f08970bdc77a8f894769a1599213c3c73cc070a03bd7b24cc5";
const BOX_P2P = process.env.BOX_P2P ?? "/ip4/127.0.0.1/tcp/8228/p2p/QmSzv8g9Q62HQv8CuyoygtS7K5vHCKxHjrL4iLWkBtzfNq";
const TOPUP_CKB = 200;
const LOW_CKB = 10;

const argv = process.argv.slice(2);
const out = argv[0];
const opt = (name, d) => {
  const i = argv.indexOf(name);
  return i < 0 ? d : Number(argv[i + 1]);
};
if (!out) {
  console.error("usage: sudo node box/sim/pilot.mjs <out-dir> [--days 14] [--day-min 30] [--phones 4] [--seed 1]");
  process.exit(2);
}
const DAYS = opt("--days", 14);
const DAY_MS = opt("--day-min", 30) * 60_000;
const PHONES = opt("--phones", 4);
const SEED = opt("--seed", 1);
const REBOOT_DAYS = [4, 9];
const UPLINK_DAYS = [6, 12];

// A small seeded generator, so a run's schedule can be reproduced.
let s = SEED >>> 0;
const rand = () => {
  s = (s + 0x6d2b79f5) >>> 0;
  let t = s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (a, b) => a + Math.floor(rand() * (b - a + 1));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now();
const say = (m) => console.log(`[pilot ${new Date().toISOString().slice(5, 19)}] ${m}`);
const sh = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const host = (e) => appendFileSync(join(out, "host.jsonl"), JSON.stringify({ ts: new Date().toISOString(), ...e }) + "\n");
const ns = (i) => (i === 1 ? "phone" : `phone${i}`);

mkdirSync(join(out, "daily"), { recursive: true });
const T0 = now() + 5000;
const dayOf = (t) => Math.floor((t - T0) / DAY_MS) + 1;
writeFileSync(
  join(out, "pilot.json"),
  JSON.stringify({ simulated: true, days: DAYS, day_ms: DAY_MS, phones: PHONES, seed: SEED, start_epoch_ms: T0, reboot_days: REBOOT_DAYS, uplink_days: UPLINK_DAYS }, null, 2) + "\n",
);

// --- the schedule, drawn up front -------------------------------------------

const plan = [];
for (let d = 1; d <= DAYS; d++) {
  for (let p = 1; p <= PHONES; p++) {
    const k = between(1, 3);
    const starts = Array.from({ length: k }, () => between(0, Math.max(1, DAY_MS - 4 * 60_000))).sort((a, b) => a - b);
    for (const off of starts) {
      const r = rand();
      const mode = r < 0.6 ? "stop" : r < 0.85 ? "tab-closed" : "lock";
      plan.push({ day: d, phone: p, at: T0 + (d - 1) * DAY_MS + off, mode, mb: between(2, 10) });
    }
  }
}
writeFileSync(join(out, "plan.json"), JSON.stringify(plan, null, 2) + "\n");
say(`${DAYS} simulated days of ${DAY_MS / 60_000} min, ${PHONES} phones, ${plan.length} sessions planned (seed ${SEED})`);

// --- the payer wallet's liquidity --------------------------------------------

async function rpc(method, params) {
  const r = await fetch(PAYER, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params === undefined ? [] : [params] }),
    signal: AbortSignal.timeout(20_000),
  }).then((x) => x.json());
  if (r.error) throw new Error(`${method}: ${r.error.message}`);
  return r.result;
}
async function walletCkb() {
  const ready = (await rpc("list_channels", {})).channels.filter((c) => c.state.state_name === "ChannelReady");
  return ready.reduce((sum, c) => sum + Number(BigInt(c.local_balance)) / 1e8, 0);
}
let topping = false;
async function topUp() {
  topping = true;
  const started = now();
  try {
    await rpc("connect_peer", { address: BOX_P2P }).catch(() => undefined);
    let opened;
    for (let k = 0; k < 30; k++) {
      try {
        opened = await rpc("open_channel", {
          pubkey: BOX_PUBKEY,
          funding_amount: "0x" + (BigInt(TOPUP_CKB) * 100_000_000n).toString(16),
          public: false,
          one_way: true,
        });
        break;
      } catch (e) {
        if (!/Init message/.test(e.message)) throw e;
        await sleep(1000);
      }
    }
    for (let k = 0; k < 120 && (await walletCkb()) < LOW_CKB; k++) await sleep(10_000);
    host({ event: "liquidity_action", actor: "user", what: `phone wallet opened a ${TOPUP_CKB} CKB channel to the box`, temporary_channel_id: opened?.temporary_channel_id, t_start_ms: started, t_ready_ms: now(), day: dayOf(started) });
    say(`user top-up: new ${TOPUP_CKB} CKB channel ready after ${Math.round((now() - started) / 1000)} s`);
  } catch (e) {
    host({ event: "liquidity_action_failed", actor: "user", error: e.message, t_start_ms: started, day: dayOf(started) });
  } finally {
    topping = false;
  }
}

// --- loops ----------------------------------------------------------------------

const END = T0 + DAYS * DAY_MS;
let finished = false;

async function phoneLoop(p) {
  for (const job of plan.filter((j) => j.phone === p)) {
    if (job.at > now()) await sleep(job.at - now());
    const args = ["netns", "exec", ns(p), "node", join(HERE, "phone.mjs"), job.mode, "--mb", String(job.mb)];
    if (job.mode === "lock") args.push("--lock-s", "40");
    const started = now();
    const res = await new Promise((resolve) => {
      let stdout = "";
      const c = spawn("ip", args, { stdio: ["ignore", "pipe", "ignore"] });
      c.stdout.on("data", (d) => (stdout += d));
      c.on("close", () => {
        try {
          resolve(JSON.parse(stdout.trim().split("\n").at(-1)));
        } catch {
          resolve({ error: "phone run gave no result" });
        }
      });
    });
    appendFileSync(join(out, "sessions.jsonl"), JSON.stringify({ day: job.day, phone: p, planned_mode: job.mode, planned_mb: job.mb, started_epoch_ms: started, ...res }) + "\n");
    const ok = (res.payments ?? []).filter((x) => x.status === "Success").length;
    say(`day ${job.day} ${ns(p)} ${job.mode} ${job.mb} MB: ${ok} payments, ${res.blocked_at_end ? "cut" : "NOT blocked at end"}`);
  }
}

async function hostLoop() {
  const events = [
    ...REBOOT_DAYS.map((d) => ({ d, kind: "reboot" })),
    ...UPLINK_DAYS.map((d) => ({ d, kind: "uplink" })),
  ].filter((e) => e.d <= DAYS).map((e) => ({ ...e, at: T0 + (e.d - 1) * DAY_MS + DAY_MS / 2 })).sort((a, b) => a.at - b.at);
  for (const e of events) {
    if (e.at > now()) await sleep(e.at - now());
    if (e.kind === "reboot") {
      const t = now();
      sh("docker", ["restart", "mn-box"]);
      for (let k = 0; k < 60; k++) {
        try {
          if ((await fetch("http://10.42.0.1:8400/api/health", { signal: AbortSignal.timeout(2000) })).ok) break;
        } catch {}
        await sleep(1000);
      }
      host({ event: "box_rebooted", day: e.d, t_start_ms: t, t_back_ms: now() });
      say(`day ${e.d}: box rebooted, back in ${Math.round((now() - t) / 1000)} s`);
    } else {
      const t = now();
      sh(join(HERE, "phone-net.sh"), ["uplink", "down"]);
      await sleep(20_000);
      sh(join(HERE, "phone-net.sh"), ["uplink", "up"]);
      host({ event: "uplink_dropped", day: e.d, t_down_ms: t, t_up_ms: now() });
      say(`day ${e.d}: uplink dropped for 20 s`);
    }
  }
}

async function upkeep() {
  let day = 0;
  while (!finished) {
    // Keep the simulated network from tearing itself down mid-run.
    try {
      sh(join(HERE, "phone-net.sh"), ["renew"]);
    } catch {}
    const d = Math.min(dayOf(now()), DAYS);
    while (day < d - 1) exportDay(++day);
    if (!topping) {
      const ckb = await walletCkb().catch(() => null);
      if (ckb !== null && ckb < LOW_CKB) void topUp();
    }
    await sleep(60_000);
  }
}

// The daily log export: the box's own log lines for one simulated day.
function exportDay(d) {
  const from = T0 + (d - 1) * DAY_MS;
  const to = from + DAY_MS;
  const lines = [];
  for (const f of readdirSync(BOX_LOGS).filter((n) => /^box-.*\.jsonl$/.test(n)).sort()) {
    for (const l of readFileSync(join(BOX_LOGS, f), "utf8").split("\n")) {
      if (!l) continue;
      const t = Date.parse(JSON.parse(l).ts);
      if (t >= from && t < to) lines.push(l);
    }
  }
  writeFileSync(join(out, "daily", `day-${String(d).padStart(2, "0")}.jsonl`), lines.join("\n") + (lines.length ? "\n" : ""));
  host({ event: "day_exported", day: d, lines: lines.length });
  say(`day ${d} exported: ${lines.length} box log lines`);
}

host({ event: "pilot_started", simulated: true, days: DAYS, day_ms: DAY_MS, phones: PHONES, seed: SEED, t_ms: T0 });
const up = upkeep();
await Promise.all([...Array.from({ length: PHONES }, (_, i) => phoneLoop(i + 1)), hostLoop()]);
if (END > now()) await sleep(END - now());
await sleep(20_000); // the last cuts and log lines
finished = true;
await up;
for (let d = 1; d <= DAYS; d++) exportDay(d); // complete and final
host({ event: "pilot_ended", t_ms: now() });
const meta = JSON.parse(readFileSync(join(out, "pilot.json"), "utf8"));
writeFileSync(join(out, "pilot.json"), JSON.stringify({ ...meta, end_epoch_ms: now() }, null, 2) + "\n");
say("done");
process.exit(0);
