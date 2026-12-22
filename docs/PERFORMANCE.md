# Performance

Every number in this document was measured. None is an estimate. The numbers
belong to the machine they were measured on, so each result file starts with
its environment. The summary below is from the runs of 2026-12-21 and 22. Rerunning
the commands rewrites the result files, which are the authoritative copies:

| Command | Measures | Result file |
|---|---|---|
| `npm run perf` | the engines: one bundled script (perf/bench.ts) run in plain Node and in headless Chromium | [results/performance.md](results/performance.md) |
| `npm run test:e2e` | the app: the Home screen's self-check and the virtual computer, in headless Chromium | [results/performance-browser.md](results/performance-browser.md) |
| `npm run soak -- 60` | loading, game frame rate, memory and a long run (60 = minutes), in headless Chromium | [results/soak.md](results/soak.md) |

**Machine for all runs:** a cloud container with an Intel Xeon processor
(2.1 GHz, 4 logical CPUs), 16 GiB RAM, Linux 6.18, no GPU. Node v22.23.5
(V8 12.4). Chromium 158 (headless). Each engine measurement is the median of
5 runs after one warm-up run. A desktop computer will give different numbers.

## The engines

| Measurement | Node | Chromium |
|---|---|---|
| Gate-level ALU (1,714 NAND gates), operations per second | 24.6 k | 21.2 k |
| … NAND gate evaluations per second (1,772 per operation, event-driven) | 43.7 M | 37.5 M |
| Precise CPU (microcode, every ALU step through the gates), cycles per second | 42.4 k | 33.9 k |
| Fast CPU, cycles per second (loop of ADD/XOR/SUB/JNZ) | 292 M | 270 M |
| Fast CPU, instructions per second (same loop, 5.5 cycles per instruction) | 53.1 M | 49.0 M |
| Compiled SEED `fib(20)` on the fast CPU, no OS (2.2 million cycles) | 6.6 ms | 7.0 ms |
| Build the whole system from source: boot ROM, kernel, 9 programs (6,308 lines) | 222 ms | 165 ms |
| Boot to the shell prompt (7.6 million cycles) | 32.7 ms | 27.6 ms |
| DAWN: `fact 300` from Enter to the next prompt (46.9 million busy cycles) | 167 ms | 155 ms |

What these numbers say:

- **Precise mode is about 7,000 times slower than fast mode** (42.4 k against
  292 M cycles per second in Node). Every cycle of precise mode goes through
  the microcode, and every ALU operation is a simulation of 1,714 NAND gates.
  For this reason the precise CPU is used where the user watches clock by
  clock (CPU screen, trace, debugger, the precise switch on the Computer
  screen), and the fast CPU runs the operating system. The tests check that
  both CPUs reach the same state.
- At the machine's nominal 8 MHz, the fast CPU needs well under one host core.
  Booting takes 0.95 s of the machine's own time at 8 MHz, and about 30 ms to
  compute.
- Building the whole system from source (assembling the boot ROM, compiling
  the kernel and every program) takes about 0.2 s. That is why the app can
  build it every time it starts instead of shipping machine code.

**A measuring pitfall found on the way.** The first measurements ran inside
the test runner (vitest). There, the same fast-CPU loop measured 34 M cycles
per second and the boot 191 ms on the same machine, about 8.6 and 5.8 times
slower. The gate-level ALU was about as fast as outside it (25.6 k operations
per second). The likely cause is the test runner's module transform, which
turns every imported name into a property lookup on a module object; the hot
loop of the fast CPU uses imported tables, and the gate simulator's mostly
does not. This was not investigated further. The test-runner numbers were
discarded, and `npm run perf` now runs a bundled script outside any test
runner.

## The app in the browser

Measured on the Computer screen. The worker that runs the machine measures
one-second windows of wall time, and only windows in which the machine was
busy the whole second (no `WAIT`) are counted. The program was `fact 300`.

| Setting | Clock (median of busy windows) | Instructions per second | Screen frames per second | Host CPU used |
|---|---|---|---|---|
| 8 MHz (fast CPU, paced) | **8.00 MHz** (4 windows, 8.00 M – 8.00 M) | 1.27 M | 56 | 5 % |
| 정밀 실행 (precise CPU) | **22.2 kHz** (21.7 k – 22.9 k) | 3.5 k | 44 | 81 % |

- The 8 MHz setting holds 8 MHz while a program computes. The browser test
  fails if it is off by more than 5 %.
- In the worker, the precise CPU runs at about 22.2 kHz, roughly 360 times
  slower than the real-time 8 MHz. Each instruction can be watched as it
  executes, but a program like `fact 300` would take more than half an hour
  this way. The machine state is shared, so the user can switch back to fast
  mode at any time.
- At 최대 (unpaced) the machine runs as fast as the fast CPU can. `fact 300`
  took 0.50–0.56 s of wall time from pressing Enter until the page showed the
  shell again. Inside the machine it takes about 0.16 s; the rest is the page:
  typing, frames and the 100 ms reading interval of the test. While the
  machine waits for input at this setting, it skips to its next timer tick, so
  virtual time runs faster than real time. That makes timer-paced programs,
  such as the games, too fast to play at 최대, and makes the virtual clock
  rate meaningless while idle. The Computer screen therefore shows both rates:
  virtual time (가상 시간 클록) and cycles actually executed (실행한 클록/초).

In the page itself, the Home screen's self-check measured: build the system
324 ms, boot to the prompt 56 ms, and 2,000 gate-ALU operations at about
17,575 per second.

## Loading, games, memory and a long run

`npm run soak -- 22` (`scripts/soak.mjs`) serves the build with gzip, loads it
with an empty cache, then keeps one virtual computer busy at the 8 MHz setting.
Every number is in [results/soak.md](results/soak.md). Other tests ran on the
same machine during the long run.

| What | Measured |
|---|---|
| Home screen, empty cache | first content after 164 ms, 680 KB transferred |
| Computer screen, empty cache | shell prompt after 2.0 s, including compiling the whole system |
| Computer screen on an emulated slow network (1.6 Mbit/s, 150 ms) with a 4 times slower main thread | shell prompt after 6.0 s |
| serpent | 59.0 screen updates per second, Z16 busy 4.9 % of the time |
| bricks | 58.0 screen updates per second, Z16 busy 9.9 % of the time |
| Memory of the browser's renderer process (page and worker) | 224 MiB at the start, 196 MiB after 22.2 minutes |
| Long run | 24 rounds in 22.2 minutes, all results correct, no errors in the console; 60.007 timer ticks per second (nominal 60). `uptime` was wrong after 18.2 minutes: a defect this run found, since fixed |

The 4 times slower main thread does not slow the worker that runs the virtual
computer, so that row does not predict the time on a slow PC.

## Not measured

- Loading over a real network: the slow-network loads above are Chromium's
  own emulation.
- Other browsers (Firefox, Safari), phones, and slower or faster computers.
- The time a user waits for each screen to appear, apart from the home screen
  and the Computer. The browser test only checks that every screen opens.
