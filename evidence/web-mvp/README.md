# Public web MVP: meterd's logs from the live server

```sh
node meterd/bin/meternet.mjs verify evidence/web-mvp
node meterd/bin/meternet.mjs report evidence            # every source together; H4 from this folder only
```

meterd's own web log from the public server (https://162-35-126-18.sslip.io),
copied unedited on 2026-12-11: every session, invoice, payment hash,
preimage, grace start and cut from 2026-11-10 to 2026-12-11, plus the Meter
page's feedback form.

| File | What it is |
|---|---|
| `web-YYYY-MM-DD.jsonl` | meterd's log for that day (UTC). Device IDs are salted hashes; no IP addresses are logged. |
| `feedback-2026-11-16.jsonl` | The feedback form's answers: one submission (clear 5/5, smooth 4/5, would use: yes, no comment), saved 6 times within a second by repeated taps. |

## What these logs are

- 153 paid chunks (all preimages match their hashes), 23 cuts, all within 15 s
  (slowest 12.0 s).
- `web-2026-11-10.jsonl` overlaps `evidence/week-2/gateway-e2e.jsonl`: the
  week-2 gateway test runs. `meternet report` counts lines found in a test
  folder as test runs, and any device seen in a test run as a test device, so
  the test script's browser is not counted as a user.
- The other 4 browsers (1, 1, 2 and 2 paid sessions) may include the
  project's own checks of the Meter page on a phone. The logs don't record
  which browser was whose, so they are not treated as an H4 result on their
  own.
