#!/usr/bin/env node
// meternet: rebuild the report's numbers from MeterNet's logs, and check them.
// Node 20+, no install.
//
//   meternet report <logs-dir> [--json]   H1-H4 and a per-day table
//   meternet verify <logs-dir>            every preimage against its payment hash
//
// <logs-dir> is searched for .jsonl files: meterd's own logs (web MVP or
// hotspot box; ARCHITECTURE.md, "Logging schema") and, if present, a
// simulated pilot's files (box/sim/pilot.mjs: pilot.json, host.jsonl). Lines
// found twice (e.g. a daily export next to the raw log) are counted once.
//
// The hypotheses (locked proposal):
//   H1  >= 95% of 2 MB payments settle in under 5 s
//   H2  100% of unpaid sessions closed within 15 s
//   H3  an outside host runs 14 days, >= 500 payments, <= 2 manual liquidity actions
//   H4  the median user reuses one channel for >= 3 sessions

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const [cmd, dir, ...rest] = process.argv.slice(2);
if (!["report", "verify"].includes(cmd) || !dir) {
  console.error("usage: meternet report <logs-dir> [--json]\n       meternet verify <logs-dir>");
  process.exit(2);
}

function jsonlFiles(d) {
  return readdirSync(d).flatMap((n) => {
    const p = join(d, n);
    return statSync(p).isDirectory() ? jsonlFiles(p) : n.endsWith(".jsonl") ? [p] : [];
  });
}
const seen = new Set();
const meter = []; // meterd log lines
const host = []; // simulated pilot: host events
const phoneRuns = []; // simulated pilot: one line per phone session
for (const f of jsonlFiles(dir)) {
  for (const raw of readFileSync(f, "utf8").split("\n")) {
    const l = raw.trim();
    if (!l || seen.has(l)) continue;
    seen.add(l);
    let d;
    try {
      d = JSON.parse(l);
    } catch {
      continue;
    }
    if (d.planned_mode) phoneRuns.push(d);
    else if (d.event && d.device_id !== undefined) meter.push(d);
    else if (d.event) host.push(d);
  }
}
meter.sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
const pilot = existsSync(join(dir, "pilot.json")) ? JSON.parse(readFileSync(join(dir, "pilot.json"), "utf8")) : null;

// --- verify ------------------------------------------------------------------

if (cmd === "verify") {
  let ok = 0;
  const bad = [];
  for (const l of meter.filter((x) => x.event === "invoice_paid")) {
    const h = l.preimage ? "0x" + createHash("sha256").update(Buffer.from(l.preimage.slice(2), "hex")).digest("hex") : null;
    if (l.hash_algorithm !== "sha256") bad.push(`${l.payment_hash}: hash_algorithm ${l.hash_algorithm}`);
    else if (h !== l.payment_hash) bad.push(`${l.payment_hash}: preimage does not hash to it`);
    else ok++;
  }
  for (const l of meter.filter((x) => x.event === "cut")) {
    if (typeof l.t_gate_closed_ms !== "number" || typeof l.t_exhausted_ms !== "number") bad.push(`cut ${l.session_id}: missing times`);
  }
  console.log(`${ok} preimages match their payment hashes`);
  for (const b of bad) console.log(`FAIL ${b}`);
  console.log(bad.length ? `${bad.length} problem(s)` : "all checks passed");
  process.exit(bad.length ? 1 : 0);
}

// --- report ------------------------------------------------------------------

const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : "n/a");
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const sec = (ms) => `${(ms / 1000).toFixed(1)} s`;

const paid = meter.filter((l) => l.event === "invoice_paid");
const settle = paid.filter((l) => l.t_paid_seen_ms && l.t_invoice_created_ms).map((l) => l.t_paid_seen_ms - l.t_invoice_created_ms);
const cuts = meter.filter((l) => l.event === "cut");
const cutoffs = cuts.map((l) => l.t_gate_closed_ms - l.t_exhausted_ms);
const closeFailed = meter.filter((l) => l.event === "gate_close_failed").length;

// Days: the pilot's simulated days, else calendar days (UTC).
const dayOf = (ts) => (pilot ? Math.floor((Date.parse(ts) - pilot.start_epoch_ms) / pilot.day_ms) + 1 : ts.slice(0, 10));
const days = [...new Set(meter.map((l) => dayOf(l.ts)))]
  .filter((d) => !pilot || (d >= 1 && d <= pilot.days))
  .sort((a, b) => (typeof a === "number" ? a - b : String(a).localeCompare(String(b))));

// H4: paid sessions per device (one device = one wallet = one channel on the
// web MVP; a hotspot device is a phone, keyed by its MAC).
const sessionsByDevice = new Map();
for (const l of paid) {
  if (!sessionsByDevice.has(l.device_id)) sessionsByDevice.set(l.device_id, new Set());
  sessionsByDevice.get(l.device_id).add(l.session_id);
}
const perDevice = [...sessionsByDevice.values()].map((s) => s.size);

const liquidity = host.filter((h) => h.event === "liquidity_action");
const providerActions = liquidity.filter((h) => h.actor === "provider");
const userActions = liquidity.filter((h) => h.actor !== "provider");

const h1 = settle.filter((ms) => ms < 5000).length;
const h2 = cutoffs.filter((ms) => ms <= 15_000).length;
const nDays = pilot ? pilot.days : days.length;
const results = {
  simulated: Boolean(pilot?.simulated),
  window: meter.length ? { from: meter[0].ts, to: meter.at(-1).ts } : null,
  H1: { payments: settle.length, under_5s: h1, share: settle.length ? h1 / settle.length : null, median_ms: median(settle), pass: settle.length > 0 && h1 / settle.length >= 0.95 },
  H2: { unpaid_sessions_cut: cuts.length, within_15s: h2, max_ms: cutoffs.length ? Math.max(...cutoffs) : null, gate_close_failures: closeFailed, pass: cuts.length > 0 && h2 === cuts.length },
  H3: { days: nDays, payments: paid.length, provider_liquidity_actions: providerActions.length, user_topups: userActions.length, pass: nDays >= 14 && paid.length >= 500 && providerActions.length <= 2 },
  H4: { devices: perDevice.length, median_paid_sessions_per_device: median(perDevice), pass: perDevice.length > 0 && median(perDevice) >= 3 },
  per_day: days.map((d) => {
    const inDay = (l) => dayOf(l.ts) === d;
    const c = cuts.filter(inDay).map((l) => l.t_gate_closed_ms - l.t_exhausted_ms);
    return {
      day: d,
      paid_sessions: new Set(paid.filter(inDay).map((l) => l.session_id)).size,
      payments: paid.filter(inDay).length,
      cuts: c.length,
      cuts_within_15s: c.filter((ms) => ms <= 15_000).length,
      max_cutoff_ms: c.length ? Math.max(...c) : null,
      reboots: host.filter((h) => h.event === "box_rebooted" && h.day === d).length,
      uplink_drops: host.filter((h) => h.event === "uplink_dropped" && h.day === d).length,
    };
  }),
};

if (rest.includes("--json")) {
  console.log(JSON.stringify(results, null, 2));
  process.exit(0);
}

const yes = (b) => (b ? "**pass**" : "not met");
const L = [];
L.push(`# MeterNet report: ${dir}`);
L.push("");
if (results.simulated) {
  L.push(`> **Simulated pilot.** ${pilot.phones} simulated phones on the real box (openNDS + meterd + FNN, CKB testnet), ${pilot.days} days compressed to ${pilot.day_ms / 60_000} min each. A soak test of the hotspot: it measures the system (H1, H2, the box's liquidity for H3), not user behaviour (H4).`);
  L.push("");
}
if (results.window) L.push(`Logs from ${results.window.from} to ${results.window.to}: ${meter.length} meter log lines.`);
L.push("");
L.push("| # | Hypothesis | Pass if | Result | |");
L.push("|---|---|---|---|---|");
const r = results;
L.push(`| H1 | Fiber can meter a live session | ≥ 95% of 2 MB payments settle in under 5 s | ${pct(r.H1.under_5s, r.H1.payments)} of ${r.H1.payments} (median ${r.H1.median_ms ?? "–"} ms, invoice created → box saw Paid) | ${yes(r.H1.pass)} |`);
L.push(`| H2 | The meter enforces payment | 100% of unpaid sessions closed within 15 s | ${r.H2.within_15s} of ${r.H2.unpaid_sessions_cut} (${pct(r.H2.within_15s, r.H2.unpaid_sessions_cut)}), slowest ${r.H2.max_ms === null ? "–" : sec(r.H2.max_ms)}; ${r.H2.gate_close_failures} failed close attempts | ${yes(r.H2.pass)} |`);
L.push(`| H3 | No manual inbound liquidity | 14 days, ≥ 500 payments, ≤ 2 manual liquidity actions | ${r.H3.days} days, ${r.H3.payments} payments, ${r.H3.provider_liquidity_actions} provider actions (${r.H3.user_topups} user wallet top-ups) | ${yes(r.H3.pass)} |`);
L.push(`| H4 | A per-user channel is worth opening | median user reuses one channel for ≥ 3 sessions | median ${r.H4.median_paid_sessions_per_device ?? "–"} paid sessions over ${r.H4.devices} devices${results.simulated ? " (simulated phones: not evidence for H4)" : ""} | ${results.simulated ? "n/a" : yes(r.H4.pass)} |`);
L.push("");
L.push(`| Day | Paid sessions | Payments | Cuts | Within 15 s | Slowest cut | Box reboots | Uplink drops |`);
L.push(`|---|---|---|---|---|---|---|---|`);
for (const d of r.per_day) {
  L.push(`| ${d.day} | ${d.paid_sessions} | ${d.payments} | ${d.cuts} | ${d.cuts_within_15s} | ${d.max_cutoff_ms === null ? "–" : sec(d.max_cutoff_ms)} | ${d.reboots} | ${d.uplink_drops} |`);
}
if (phoneRuns.length) {
  const blockedEnd = phoneRuns.filter((p) => p.blocked_at_end).length;
  const blockedStart = phoneRuns.filter((p) => p.blocked_before_paying).length;
  L.push("");
  L.push(`Phone side (${phoneRuns.length} sessions): blocked before paying in ${blockedStart}, blocked at the end in ${blockedEnd}.`);
}
console.log(L.join("\n"));
