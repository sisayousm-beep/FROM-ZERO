# Load time, games, memory and a long run

Written by `npm run soak -- 22` (scripts/soak.mjs) on 2026-12-22. The build measured is commit f6efcbb.

Machine: Intel(R) Xeon(R) Processor @ 2.10GHz × 4, 16 GiB RAM, Linux 6.18.44-fc-v4990, headless Chromium 158.0.8127.88, window 1440 × 900.
Conditions: the project's unit tests, builds and other browser tests ran on the same machine during the long run

## First load

Each load uses a new browser context (empty cache). Files come from a local server with gzip. "Ready" is the heading on the home screen, and the shell prompt on the Computer screen: by then the page has compiled the boot ROM, the kernel and every program from source and booted them. Medians.

| Screen | First paint with content | Load event | Ready | Transferred / files | Loads |
|---|---:|---:|---:|---:|---:|
| Home | 164 ms | 48 ms | 186 ms | 680 KB / 51 | 5 |
| Computer, up to the shell prompt | 88 ms | 44 ms | 1,954 ms | 695 KB / 44 | 5 |
| Home, slow (emulated) | 1,714 ms | 1,391 ms | 1,710 ms | 195 KB / 6 | 3 |
| Computer, slow (emulated) | 1,512 ms | 1,384 ms | 5,984 ms | 695 KB / 44 | 3 |

Slow means Chromium's own emulation: 1.6 Mbit/s down, 150 ms latency, and the main thread 4 times slower. The slowdown does not reach the worker that runs the virtual computer, so the last row is not a prediction for a slow PC.

## Games at the 8 MHz setting

Statistics windows of one second, measured by the worker while the game ran and keys were being pressed. "Screen updates" are the frames the virtual computer sent to the page; "page frames" is how often the browser drew.

| Game | Screen updates/s (median) | Lowest window | Page frames/s | Virtual clock | Z16 busy | Host CPU of the worker | Windows |
|---|---:|---:|---:|---:|---:|---:|---:|
| serpent | 59.0 | 55.0 | 59.9 | 8.00 MHz | 4.9 % | 0.0 % | 680 |
| bricks | 58.0 | 49.0 | 59.9 | 8.00 MHz | 9.9 % | 1.0 % | 432 |

## Long run

One page, one virtual computer, 22.2 minutes without a restart. Each round computes 100! and compares every digit, writes a file and reads it back, plays serpent for 30 s and bricks for 20 s, and quits to the shell.

- Rounds: 24, passed: 24
- Errors in the browser console: 0
- Timer: 80,073 ticks in 1,334.4 s of wall time = 60.007 per second (nominal 60)
- `uptime` at the end: up 3 min 55 s (14137 timer ticks at 60 Hz). **This was wrong**; see below.

**What this run found.** The kernel counted timer ticks in 16 bits, so `uptime` started again from 0 after 65,536 ticks
(18.2 minutes). The kernel now keeps a 32-bit count. `tests/os.test.ts` checks `uptime` after 70,000 and 140,000 ticks of
virtual time; the 22 minutes of real time were not run again after the fix.

**Corrected by hand in this file.** The script subtracted two readings of the timer's 16-bit register and printed "14,537
ticks … = 10.894 per second". The register went around once during the run, so 65,536 is added above. The script now adds
up the turns itself. It also printed the commit that was current when it ended (fb7255c), not the one it had built.

| After round | Minutes | JavaScript heap of the page | Renderer process (page + worker), RSS |
|---:|---:|---:|---:|
| start | 0.0 | 3.1 MiB | 224 MiB |
| 1 | 0.9 | 3.7 MiB | 192 MiB |
| 4 | 3.7 | 3.8 MiB | 194 MiB |
| 7 | 6.5 | 3.8 MiB | 197 MiB |
| 10 | 9.3 | 3.9 MiB | 195 MiB |
| 13 | 12.0 | 3.9 MiB | 197 MiB |
| 16 | 14.8 | 3.9 MiB | 197 MiB |
| 19 | 17.6 | 3.9 MiB | 195 MiB |
| 22 | 20.4 | 3.9 MiB | 196 MiB |
| 24 | 22.2 | 4.0 MiB | 196 MiB |
