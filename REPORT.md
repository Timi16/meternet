# MeterNet: final report (Spark Program, week 6)

MeterNet is an open-source hotspot that sells Wi-Fi by the megabyte over
Fiber on CKB testnet. A device stays online only while small Fiber payments
keep arriving: access opens 2 MB at a time and closes within 15 s once
payment stops. The same meter runs a public web MVP that anyone can try
from a browser.

- Proposal (locked baseline): https://talk.nervos.org/t/spark-program-meternet-pay-per-mb-wi-fi-hotspots-metered-by-fiber-payments/11041
- Code: https://github.com/Timi16/meternet (tag `v0.1` for week 2)
- Public web MVP: https://162-35-37-143.sslip.io (the Board, with every session's payment hashes: `/dashboard.html`). It moved here on 23 Dec 2026, when the original server (https://162-35-126-18.sslip.io) went offline. The new server runs the same code with a new Fiber node, so its Board starts empty. Every log in `evidence/web-mvp/` comes from the original server.
- M3 demo video: https://drive.google.com/file/d/1ydGtpZFTZydXo-nkiecvQazVO1-2QDEO/view

## Reproduce every number

```sh
node meterd/bin/meternet.mjs verify evidence   # every preimage against its payment hash
node meterd/bin/meternet.mjs report evidence   # H1-H4, by source
cd meterd && npm ci && npm test                # 125 tests, against a mocked FNN RPC
```

Node 20+, no install for the first two. All logs are in `evidence/`,
published unedited (one MAC address masked; see `evidence/week-4-5/`).

## Results

From `meternet report evidence` (932 paid chunks, all verified):

| # | Hypothesis | Pass if | Result | |
|---|---|---|---|---|
| H1 | Fiber can meter a live session | ≥ 95% of 2 MB payments settle in < 5 s | **99.7% of 932** (median 322 ms, invoice created → meterd saw `Paid`) | **pass** |
| H2 | The meter enforces payment | 100% of unpaid sessions closed within 15 s, 6 scenarios × 3 runs | **200 of 200** cuts within 15 s (slowest 13.6 s); failure lab **18 of 18** runs | **pass** |
| H3 | No manual inbound liquidity | 14 days, ≥ 500 payments, ≤ 2 manual liquidity actions | Not run as specified. An accelerated stress test (one box, 5 scripted phones, 14 days of 30 minutes each, about 7 hours): **681 payments, 0 manual actions** | **not shown in field conditions** (see H3) |
| H4 | A per-user channel is worth opening | median user reuses one channel for ≥ 3 sessions | 4 browsers on the public MVP, median **1.5** paid sessions each (sessions: 1, 1, 2, 2) | not met |

### Where each number comes from

| Source | Kind | Payments | Cuts | Folder |
|---|---|---|---|---|
| Week 1: server payments and the keysend-vs-invoice trial | test runs | 3 | 0 | `evidence/week-1/` |
| Week 2: official fiber-js browser node over wss, metered gateway | test runs | 82 | 15 | `evidence/week-2/` |
| Week 3: hotspot box failure lab, 6 scenarios × 3 runs | test runs | 94 | 23 | `evidence/week-3/` |
| Weeks 4–5: 14-day accelerated stress test of the box | test runs | 681 | 154 | `evidence/week-4-5/` |
| Public web MVP, live server | users | 72 | 8 | `evidence/web-mvp/` |

Every payment is a real Fiber payment on CKB testnet through FNN v0.9.1,
unpatched. Test runs count for H1–H3; only the public MVP's devices count
toward H4.

## H1: Fiber can meter a live session

99.7% of 932 chunk payments were seen as `Paid` by meterd under 5 s after
the invoice was created (median 321 ms). On the box under load (5 phones),
681 of 681 were under 5 s, median 293 ms; the phones' own `send_payment` →
`Success` was a median 213 ms, max 502 ms. Three payments took 5 s or more,
all from browsers on the public MVP: one caught by a peer reconnect (90.2 s,
FIBER_NOTES F-005, with a draft upstream issue), and two of 7.1 s and 9.8 s
whose cause the logs don't show.

## H2: the meter enforces payment

- **Failure lab (week 3): 18 of 18 runs passed.** Tab closed, screen locked,
  uplink dropped, box rebooted, user stops paying, user channel empty, 3 runs
  each: every unpaid phone was cut 12.8–13.6 s after its paid data ran out.
  All 6 scenarios are also in `npm test` against the mocked FNN.
- **Stress test (weeks 4–5): 154 of 154 cuts** within 10.7–11.5 s, through
  2 box reboots and 2 uplink drops; 0 failed gate closes.
- **Public MVP: 23 of 23 cuts** within 12.0 s; the gateway sends no byte past
  the paid allowance.

## H3: no manual inbound liquidity

**Conclusion: H3 is not shown under the conditions it describes.** H3 asks
whether an independent provider can run a hotspot for 14 days with no manual
liquidity. That was not tested. There was no outside host, no 14 calendar
days, and no real users on the box.

**What was tested instead:** an accelerated stress test on the project's own
box. 5 scripted test phones, all funded from one test wallet, ran the 14-day
schedule with each day compressed to 30 minutes, about 7 hours in all. The
box took 681 payments with 0 manual liquidity actions, and the wallet needed
0 top-ups.

**What this shows:** the mechanism works under load. The box's inbound
liquidity comes from each payer's own one-way channel, so during the run its
operator never had to add any.

**What it does not show:**

- An independent operator running a hotspot on their own for 14 real days.
- Real usage: people joining at different times, wallets running low, people
  leaving and coming back. The scripted phones followed a fixed schedule.
- Anything that only happens over days or weeks: channels kept open for a
  long time, channel closes, fee changes, and node restarts spread over
  calendar time. Compressed days cannot test these.
- Many separate users' wallets. One test wallet funded all 5 phones.

`meternet report` still prints "pass" for H3, because the numbers clear the
thresholds. The conclusion above is the one this report stands by. See
"Changes from the proposal".

## H4: is a per-user channel worth opening?

**Not met.** On the public MVP, one browser is one wallet and one channel.
Four browsers that were never used in a test run paid for data between
2026-11-16 and 2026-12-11, in 1, 1, 2 and 2 sessions: a median of 1.5, against
the target of 3. (`meternet report` leaves out every device that appears in a
test run, so the week-2 test browser's sessions are not counted.)

The sample is small, and the logs can't tell a visitor's browser from the
author's own checks of the Meter page. Both browsers with 2 sessions came back
with the same wallet for a second session. Whether real users come back often
enough to make a per-user channel worth opening is still open.

## User feedback summary

Five people answered the exit survey (`evidence/feedback/`): **2 tried
MeterNet** on the public MVP and **3 watched** a demo or video. Each was asked
the questions in person, one to one, so these five conversations are also the
five short interviews of the proposal. The Meter page's own feedback form adds
one anonymous answer.

| | Tried (2) | Watched (3) | All (5) |
|---|---|---|---|
| How clear it was (1–5) | 5, 4 | 4, 3, 4 | median 4 |
| How smooth it was (1–5) | 4, 4 | – | – |
| Would pay for Wi-Fi this way | 2 yes | 1 yes, 2 maybe | 3 yes, 2 maybe, 0 no |

**What people liked: paying only for what they use.** 4 of 5 named it in some
form: "paying only for the data I actually use", no fixed subscription, being
charged "based on actual usage". The fifth liked being able to "control how
much I spend". One person who watched saw it as "useful for people who only
need internet occasionally".

**What to change: make the meter easier to read.** All 5 asked for clearer
information:
- how MB usage is counted and what it costs (A, E)
- how payments work and how sessions end (C)
- clearer connection and usage updates while connected (D)
- the remaining data balance shown more prominently (B)

One person also asked for other payment options (E).

**What this means for MeterNet:** people understood and liked the
pay-per-use model. The main gap is showing the meter itself: what is left,
what it costs, and why a session ended. The people who tried it said yes to
paying this way; those who only watched were less sure (1 yes, 2 maybe),
which fits the finding that the payment flow needs explaining before people
see it work.

## What was built

| Week | Deliverable | Evidence |
|---|---|---|
| 1 | FNN v0.9.1 + meterd on the public server; meterd tested against a mocked FNN; real testnet payment end to end; keysend vs invoice decided (invoices) | `evidence/week-1/`, `FIBER_NOTES.md` |
| 2 | Public web MVP: official fiber-js browser node over wss, metered gateway (test files + HLS video), live Board; tag `v0.1` | `evidence/week-2/`, https://162-35-37-143.sslip.io (originally https://162-35-126-18.sslip.io) |
| 3 | Hotspot box: openNDS v11 with FAS, walled garden, `docker compose up`; failure lab 6 × 3 | `box/`, `evidence/week-3/`, M3 video |
| 4–5 | 14-day accelerated stress test, daily log export, liquidity log; `meternet report` / `meternet verify`; cutoffs prioritised under load | `evidence/week-4-5/` |
| 6 | This report; all logs published | `evidence/`, `REPORT.md` |

## Changes from the proposal

- **The pilot.** The proposal has a 14-day field pilot on 2 hotspots (one at
  an outside host) with at least 10 outside users. The hardware budget was not
  funded, so the box ran on the project's test server, and weeks 4–5 were an
  accelerated stress test with scripted phones. Real users came through the
  public web MVP instead; their results are H4 and the feedback section.
- **Users and feedback.** The plan was at least 10 outside users with an exit
  survey from each. 4 browsers paid on the public MVP, and 5 people answered
  the survey in person (2 who tried it, 3 who watched a demo or video); those
  five conversations are the five short interviews.
- **The box's grace window is 10 s** (the web MVP keeps 12 s), so openNDS's
  ~1–2 s gate close under load still lands well inside 15 s
  (ARCHITECTURE.md, "Cutoff budget").

## Use of funds

The committee approved a final total of $600. $408 (348,420 CKB) was paid
in two installments, and the last $192 (about 163,962 CKB) was approved on
24 Dec 2026.

| Item | Amount |
|---|---|
| Public MVP server: InterServer KVM VPS, 1 slice, Nov 2026 (invoice 51713827) | $3.00 |
| Week-1 server on AWS (EC2) | $0.00 (free plan credits) |
| Server since 23 Dec 2026: a VPS the developer already ran for another project | $0.00 |
| Software (FNN, fiber-js, openNDS, Caddy) and testnet CKB | $0.00 (open source, faucet) |
| Developer time: design, build, testing, the failure lab, the report tools and this report, about 6 weeks | $597.00 |
| **Total** | **$600.00** |

No hardware was bought. The grant did not include a hardware budget, so the
hotspot box ran in Docker on the project's test server (see "Changes from
the proposal").

## Known limits

- **Data during grace on the box:** openNDS counts usage after the fact, so
  data keeps flowing during the grace window: a median 2.7 MB past the paid
  allowance at a cut, up to 28.5 MB on a fast line. The web MVP's gateway
  stops exactly at the allowance.
- **FNN / fiber-js issues** found along the way, with workarounds and draft
  upstream issues: FIBER_NOTES F-001 to F-007.
- Testnet only, by design: no mainnet, no real money.
