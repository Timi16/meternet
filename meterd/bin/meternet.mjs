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
// A folder holding a source.json with {"kind": "test"}, or a pilot.json,
// holds test runs: scripts and test phones, not people. Their payments and
// cuts count for H1 and H2, but their devices never count as users for H4.
// A line found in a test folder is a test line wherever else it appears, and
// a device seen in a test run is never counted as a user.
// Logs in folders without a marker are from real deployments.
//
// The hypotheses (locked proposal):
//   H1  >= 95% of 2 MB payments settle in under 5 s
//   H2  100% of unpaid sessions closed within 15 s
//   H3  an outside host runs 14 days, >= 500 payments, <= 2 manual liquidity actions
//   H4  the median user reuses one channel for >= 3 sessions

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const [cmd, dir, ...rest] = process.argv.slice(2);
if (!["report", "verify"].includes(cmd) || !dir) {
  console.error("usage: meternet report <logs-dir> [--json]\n       meternet verify <logs-dir>");
  process.exit(2);
}

// Every .jsonl file under d, with the source marker nearest above it.
function jsonlFiles(d, source = { kind: "users", label: null, pilot: null, dir: d }) {
  const at = (n) => join(d, n);
  if (existsSync(at("pilot.json"))) {
    const pilot = JSON.parse(readFileSync(at("pilot.json"), "utf8"));
    source = { kind: "test", label: pilot.simulated ? "simulated pilot" : "pilot", pilot, dir: d };
  } else if (existsSync(at("source.json"))) {
    const m = JSON.parse(readFileSync(at("source.json"), "utf8"));
    source = { kind: m.kind === "test" ? "test" : "users", label: m.label ?? null, pilot: null, dir: d };
  }
  return readdirSync(d)
    .sort()
    .flatMap((n) => (statSync(at(n)).isDirectory() ? jsonlFiles(at(n), source) : n.endsWith(".jsonl") ? [{ file: at(n), source }] : []));
}
const byLine = new Map(); // raw line -> { d, source }
for (const { file, source } of jsonlFiles(dir)) {
  for (const raw of readFileSync(file, "utf8").split("\n")) {
    const l = raw.trim();
    if (!l) continue;
    const prev = byLine.get(l);
    if (prev) {
      if (source.kind === "test" && prev.source.kind !== "test") prev.source = source;
      continue;
    }
    let d;
    try {
      d = JSON.parse(l);
    } catch {
      continue;
    }
    byLine.set(l, { d, source });
  }
}
const meter = []; // meterd log lines
const host = []; // simulated pilot: host events
const phoneRuns = []; // simulated pilot: one line per phone session
const sourceOf = new Map(); // parsed line -> its source
for (const { d, source } of byLine.values()) {
  sourceOf.set(d, source);
  if (d.planned_mode) phoneRuns.push(d);
  else if (d.event && d.device_id !== undefined) meter.push(d);
  else if (d.event) host.push(d);
}
meter.sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
const sources = [...new Set(sourceOf.values())];
// The pilot, if any: H3's days come from it. The per-day table uses its days
// only when the report covers the pilot alone.
const pilotSource = sources.find((x) => x.pilot) ?? null;
const pilot = pilotSource?.pilot ?? null;
const pilotOnly = pilotSource !== null && sources.length === 1;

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
const dayOf = (ts) => (pilotOnly ? Math.floor((Date.parse(ts) - pilot.start_epoch_ms) / pilot.day_ms) + 1 : ts.slice(0, 10));
const days = [...new Set(meter.map((l) => dayOf(l.ts)))]
  .filter((d) => !pilotOnly || (d >= 1 && d <= pilot.days))
  .sort((a, b) => (typeof a === "number" ? a - b : String(a).localeCompare(String(b))));

// H4: paid sessions per device (one device = one wallet = one channel on the
// web MVP; a hotspot device is a phone, keyed by its MAC).
// Test runs' devices are not users: a device (one wallet) seen in any test
// run is a test device in every session it has.
const testDevices = new Set(meter.filter((x) => sourceOf.get(x).kind === "test").map((x) => x.device_id));
const sessionsByDevice = new Map();
for (const l of paid.filter((x) => !testDevices.has(x.device_id))) {
  if (!sessionsByDevice.has(l.device_id)) sessionsByDevice.set(l.device_id, new Set());
  sessionsByDevice.get(l.device_id).add(l.session_id);
}
const perDevice = [...sessionsByDevice.values()].map((s) => s.size);

const liquidity = host.filter((h) => h.event === "liquidity_action");
const providerActions = liquidity.filter((h) => h.actor === "provider");
const userActions = liquidity.filter((h) => h.actor !== "provider");

const h1 = settle.filter((ms) => ms < 5000).length;
const h2 = cutoffs.filter((ms) => ms <= 15_000).length;
// H3: the pilot's own days and payments when there is a pilot, else the
// calendar days the logs cover.
const h3Paid = pilotSource ? paid.filter((l) => sourceOf.get(l) === pilotSource) : paid;
const nDays = pilot ? pilot.days : days.length;
const results = {
  simulated: pilotOnly && Boolean(pilot.simulated),
  window: meter.length ? { from: meter[0].ts, to: meter.at(-1).ts } : null,
  H1: { payments: settle.length, under_5s: h1, share: settle.length ? h1 / settle.length : null, median_ms: median(settle), pass: settle.length > 0 && h1 / settle.length >= 0.95 },
  H2: { unpaid_sessions_cut: cuts.length, within_15s: h2, max_ms: cutoffs.length ? Math.max(...cutoffs) : null, gate_close_failures: closeFailed, pass: cuts.length > 0 && h2 === cuts.length },
  H3: { days: nDays, payments: h3Paid.length, provider_liquidity_actions: providerActions.length, user_topups: userActions.length, pass: nDays >= 14 && h3Paid.length >= 500 && providerActions.length <= 2 },
  H4: { devices: perDevice.length, median_paid_sessions_per_device: median(perDevice), pass: perDevice.length > 0 && median(perDevice) >= 3 },
  sources: sources.map((x) => {
    const mine = (l) => sourceOf.get(l) === x;
    return {
      dir: relative(dir, x.dir) || ".",
      kind: x.kind,
      label: x.label,
      payments: paid.filter(mine).length,
      cuts: cuts.filter(mine).length,
      devices: new Set(paid.filter(mine).map((l) => l.device_id)).size,
    };
  }),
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
const h4 = r.H4.devices
  ? `median ${r.H4.median_paid_sessions_per_device} paid sessions over ${r.H4.devices} user devices (test runs excluded)`
  : "no user devices in these logs (test runs excluded)";
L.push(`| H4 | A per-user channel is worth opening | median user reuses one channel for ≥ 3 sessions | ${h4} | ${r.H4.devices ? yes(r.H4.pass) : "n/a"} |`);
if (pilotSource && !pilotOnly) {
  L.push("");
  L.push(`H3 is counted over the pilot in \`${relative(dir, pilotSource.dir)}\` only (${pilot.days} days).`);
}
if (r.sources.length > 1) {
  L.push("");
  L.push(`| Source | Kind | Payments | Cuts | Devices |`);
  L.push(`|---|---|---|---|---|`);
  for (const x of r.sources) L.push(`| ${x.dir}${x.label ? ` (${x.label})` : ""} | ${x.kind === "test" ? "test runs" : "users"} | ${x.payments} | ${x.cuts} | ${x.devices} |`);
}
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
