import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

const CLI = join(__dirname, "..", "bin", "meternet.mjs");

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "meternet-cli-"));
});

// One paid chunk, as meterd logs it.
function paid(device: string, session: string, ts: string) {
  const pre = randomBytes(32);
  return {
    ts,
    event: "invoice_paid",
    device_id: device,
    session_id: session,
    hash_algorithm: "sha256",
    preimage: "0x" + pre.toString("hex"),
    payment_hash: "0x" + createHash("sha256").update(pre).digest("hex"),
    t_invoice_created_ms: 1_000,
    t_paid_seen_ms: 1_300,
  };
}
function write(dir: string, file: string, lines: object[]) {
  mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, dir, file), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
}
function marker(dir: string, source: object) {
  mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, dir, "source.json"), JSON.stringify(source));
}
function report(dir = root) {
  return JSON.parse(execFileSync("node", [CLI, "report", dir, "--json"], { encoding: "utf8" }));
}
// n paid sessions for one device, one chunk each, on day 2026-11-0<day>.
function sessions(device: string, n: number, day = 1) {
  return Array.from({ length: n }, (_, i) => paid(device, `${device}-s${i}`, `2026-11-0${day}T10:0${i}:00.000Z`));
}

describe("meternet report", () => {
  it("counts only real users' devices for H4, never test runs", () => {
    marker("lab", { kind: "test", label: "failure lab" });
    write("lab", "lab.jsonl", sessions("robot", 20));
    write("mvp", "web.jsonl", [...sessions("alice", 3), ...sessions("bob", 1)]);

    const r = report();
    expect(r.H4).toMatchObject({ devices: 2, median_paid_sessions_per_device: 2, pass: false });
    // H1 still counts every real payment, test runs included.
    expect(r.H1.payments).toBe(24);
  });

  it("treats a line found in both a test folder and a user folder as test", () => {
    const run = sessions("script", 5);
    marker("week-2", { kind: "test" });
    write("week-2", "gateway.jsonl", run);
    write("web", "web.jsonl", [...run, ...sessions("carol", 4)]);

    expect(report().H4).toMatchObject({ devices: 1, median_paid_sessions_per_device: 4, pass: true });
  });

  it("treats a device seen in any test run as a test device, in every session", () => {
    marker("week-2", { kind: "test" });
    write("week-2", "gateway.jsonl", sessions("script", 2));
    write("web", "web.jsonl", [...sessions("script", 5, 3), ...sessions("erin", 1)]);

    expect(report().H4).toMatchObject({ devices: 1, median_paid_sessions_per_device: 1 });
  });

  it("says H4 is not measured when there are only test runs", () => {
    marker("lab", { kind: "test" });
    write("lab", "lab.jsonl", sessions("robot", 9));
    const r = report();
    expect(r.H4).toMatchObject({ devices: 0, median_paid_sessions_per_device: null, pass: false });
  });

  it("takes H3's days from a pilot folder, not from calendar days across folders", () => {
    mkdirSync(join(root, "pilot"), { recursive: true });
    writeFileSync(
      join(root, "pilot", "pilot.json"),
      JSON.stringify({ simulated: true, days: 14, day_ms: 60_000, start_epoch_ms: Date.parse("2026-11-01T10:00:00.000Z"), phones: 1 }),
    );
    write("pilot", "day.jsonl", sessions("phone", 3));
    write("other", "web.jsonl", sessions("dave", 2, 5));

    const r = report();
    expect(r.H3).toMatchObject({ days: 14, payments: 3 });
  });
});
