# Weeks 4–5 evidence: a simulated 14-day pilot of the hotspot box

```sh
node meterd/bin/meternet.mjs verify evidence/week-4-5   # every preimage against its payment hash
node meterd/bin/meternet.mjs report evidence/week-4-5   # H1-H4 and the per-day table (report.md)
```

**This is a simulation, not a field pilot with real users.** The hotspot box
is real (openNDS 11.0.0 + meterd + its own FNN v0.9.1, CKB testnet, every
payment a real Fiber payment); the phones are simulated (Linux network
namespaces on the box's hotspot bridge, paying from one shared FNN wallet).
The 14 days are compressed to 30 minutes each. It measures the system
(H1, H2, and the box's liquidity for H3), not how people use it: it is no
evidence for H4, and it holds no user feedback.

## Result

| # | Hypothesis | Pass if | Simulated pilot |
|---|---|---|---|
| H1 | Fiber can meter a live session | ≥ 95% of 2 MB payments settle in under 5 s | **100% of 681** (median 293 ms, invoice created → box saw `Paid`); on the phone side, `send_payment` → `Success` median 213 ms, max 502 ms, 0 failed |
| H2 | The meter enforces payment | 100% of unpaid sessions closed within 15 s | **154 of 154** cuts, 10.7–11.5 s (median 10.9 s); 0 failed close attempts |
| H3 | No manual inbound liquidity | 14 days, ≥ 500 payments, ≤ 2 manual liquidity actions | **14 days, 681 payments, 0 provider liquidity actions** (and 0 user wallet top-ups) |
| H4 | A per-user channel is worth opening | median user reuses one channel for ≥ 3 sessions | n/a: simulated phones |

Every one of the 135 phone sessions was blocked before paying, online after
its first payment, and blocked again at the end. The per-day table, with the
box reboots and uplink drops, is in `report.md`.

## What ran

- **Phones:** 5, each with its own MAC and an address from the box's DHCP
  (`box/sim/phone-net.sh up 5`).
- **Schedule** (`box/sim/pilot.mjs`, seed 14, `plan.json`): every simulated
  day, every phone has 1–3 sessions at random times. In each, the phone joins,
  pays while browsing 2–10 MB, then the user stops paying (78 sessions),
  closes the tab (38) or locks the screen for 40 s (19).
- **Box-side events:** the box rebooted on days 4 and 9 (back in 11–12 s),
  and its uplink dropped for 20 s on days 6 and 12.
- **Liquidity watcher:** checked the phones' wallet every minute, ready to
  top it up and log a user action. It never needed to; the box operator took
  no liquidity action at all.
- **The box's grace window was 10 s** (`GRACE_MS`; the web MVP uses 12 s).
  Smoke tests at 12 s with 4 phones put the slowest cut at 14.1 s, too close
  to 15 s, because openNDS takes up to ~2 s to close a gate with several
  phones online. See ARCHITECTURE.md, "Cutoff budget".

## Files

| File | What it is |
|---|---|
| `daily/day-NN.jsonl` | The daily log export: the box's own log lines (invoices, payment hashes, preimages, grace starts, cuts) for each simulated day, unedited. Device IDs are salted hashes of the MAC. |
| `sessions.jsonl` | One line per phone session, from the phone's side: every payment's hash and settle time, and whether it was blocked before, online after, and blocked at the end. |
| `host.jsonl` | Day boundaries, the reboots and uplink drops with their times, and any liquidity actions (none). |
| `plan.json`, `pilot.json` | The schedule and the run's settings. |
| `report.md` | `meternet report` output. |

## Limits, stated up front

- **Simulated phones and compressed days.** No radio, no phone browser, no
  people. The wallet is a native FNN shared by the 5 phones, so a "device" here
  is not a user, and the 30-minute days don't reproduce real usage patterns.
- **Few sessions were caught by the box-side events.** The schedule was
  random: 1 session was in progress during the day-4 reboot, and none during
  the uplink drops or the day-9 reboot. Those failures were tested on purpose
  in the week-3 failure lab (`evidence/week-3/`).
- **One failed gate open.** 1 s after the day-4 reboot, `ndsctl auth` for a
  phone with restored credit failed while openNDS was still starting. meterd
  logged it (`gate_open_failed`) and retried; that session ended normally,
  with a cut. ndsctl's error text named the phone's MAC address (a virtual
  test interface); it is replaced with `<mac>` in `daily/day-04.jsonl`, and
  meterd now masks MACs in every logged error.
- **Unpaid data at the cut.** During the grace window data keeps flowing, so
  each cut came after some data past the paid allowance: median 2.7 MB, but up
  to 28.5 MB when a phone's download caught up at the test server's full line
  speed. This is grace × link speed, a property of the hotspot design (openNDS
  counts usage after the fact); the web MVP's gateway, which stops at the
  allowance, sends none. H2 measures cut time and passes.
- One box, not two: the second (outside) hotspot of the proposal was not
  simulated separately.

## How it was run (2026-12-08, UTC)

1. `sudo box/sim/phone-net.sh up 5`; the box image built from this repo
   (`box/linux/Dockerfile`) running with host networking on `mn-gw`; the
   phones' wallet (`box/sim/payer.sh`) with a 200 CKB channel to the box.
2. `sudo node box/sim/pilot.mjs /var/lib/meternet-pilot/run1 --days 14 --day-min 30 --phones 5 --seed 14`
   (14:25–21:26 UTC).
3. The output folder copied here unchanged; `report.md` generated with
   `meternet report`.
