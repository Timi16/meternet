# MeterNet report: evidence/week-4-5

> **Simulated pilot.** 5 simulated phones on the real box (openNDS + meterd + FNN, CKB testnet), 14 days compressed to 30 min each. A soak test of the hotspot: it measures the system (H1, H2, the box's liquidity for H3), not user behaviour (H4).

Logs from 2026-12-08T14:36:52.627Z to 2026-12-08T21:19:07.310Z: 2009 meter log lines.

| # | Hypothesis | Pass if | Result | |
|---|---|---|---|---|
| H1 | Fiber can meter a live session | ≥ 95% of 2 MB payments settle in under 5 s | 100.0% of 681 (median 293 ms, invoice created → box saw Paid) | **pass** |
| H2 | The meter enforces payment | 100% of unpaid sessions closed within 15 s | 154 of 154 (100.0%), slowest 11.5 s; 0 failed close attempts | **pass** |
| H3 | No manual inbound liquidity | 14 days, ≥ 500 payments, ≤ 2 manual liquidity actions | 14 days, 681 payments, 0 provider actions (0 user wallet top-ups) | **pass** |
| H4 | A per-user channel is worth opening | median user reuses one channel for ≥ 3 sessions | median 31 paid sessions over 5 devices (simulated phones: not evidence for H4) | n/a |

| Day | Paid sessions | Payments | Cuts | Within 15 s | Slowest cut | Box reboots | Uplink drops |
|---|---|---|---|---|---|---|---|
| 1 | 10 | 37 | 10 | 10 | 11.1 s | 0 | 0 |
| 2 | 7 | 30 | 7 | 7 | 11.2 s | 0 | 0 |
| 3 | 13 | 62 | 13 | 13 | 11.2 s | 0 | 0 |
| 4 | 13 | 50 | 13 | 13 | 11.4 s | 1 | 0 |
| 5 | 16 | 66 | 16 | 16 | 11.4 s | 0 | 0 |
| 6 | 11 | 49 | 11 | 11 | 11.2 s | 0 | 1 |
| 7 | 8 | 38 | 8 | 8 | 11.3 s | 0 | 0 |
| 8 | 11 | 58 | 11 | 11 | 11.3 s | 0 | 0 |
| 9 | 13 | 54 | 13 | 13 | 11.1 s | 1 | 0 |
| 10 | 10 | 50 | 10 | 10 | 11.5 s | 0 | 0 |
| 11 | 13 | 59 | 13 | 13 | 11.1 s | 0 | 0 |
| 12 | 10 | 43 | 10 | 10 | 11.3 s | 0 | 1 |
| 13 | 9 | 36 | 9 | 9 | 11.4 s | 0 | 0 |
| 14 | 10 | 49 | 10 | 10 | 11.0 s | 0 | 0 |

Phone side (135 sessions): blocked before paying in 135, blocked at the end in 135.
