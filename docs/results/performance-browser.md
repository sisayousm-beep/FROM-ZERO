# Performance — the app in a browser (headless Chromium)

Measured by `npm run test:e2e` (e2e/speed.e2e.ts) on 2026-12-22 13:53 UTC, against the production build served locally.
Browser: Chromium 158.0.8127.88 (headless), Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.8127.88 Safari/537.36; navigator.hardwareConcurrency = 4.
Host: Intel(R) Xeon(R) Processor @ 2.10GHz × 4, 16 GiB RAM, Linux 6.18.44-fc-v4990.
This is a cloud container without a GPU, not a typical desktop; on another computer the numbers will differ.
The speed of the engines themselves, measured by one script in Node and in Chromium, is in [performance.md](performance.md).

## Self-check on the home screen

Each check runs the engines in the page; the times are measured there with `performance.now()`.

| Check | Result | What it measured | Time |
|---|---|---|---|
| L1 NAND 게이트의 진리표 | 통과 | 00→1 · 01→1 · 10→1 · 11→0 | 1.1 ms |
| L2 게이트 ALU와 빠른 ALU의 답 비교 (임의 연산 2,000개) | 통과 | 2,000개 모두 같음 · 게이트 ALU 17,575회/초, 빠른 ALU 54,054,054회/초 · 난수 씨앗 503769117 | 147 ms |
| L4 정밀 CPU와 빠른 CPU의 실행 결과 비교 | 통과 | 프로그램 4개: 레지스터, 플래그, PC, 메모리 64K 전체, 출력, 클록 수가 모두 같음 (정밀 672 클록) | 32 ms |
| L6 SEED 컴파일 후 실행: 13 + 7 | 통과 | 토큰 19개 → 기계어 169낱말 → 명령 20개 실행 → R0 = 20 | 30 ms |
| L7 운영체제 전체를 소스에서 빌드 | 통과 | 부트 ROM 931낱말, 커널 12,113낱말, 프로그램 9개를 디스크 이미지에 기록 | 324 ms |
| L7 부팅: 부트 ROM → 커널 → 셸 | 통과 | "DAWN kernel 1.0  (written in SEED, running on the Z16 CPU)" … 셸 프롬프트까지 명령 1,296,923개, 클록 7,600,081 | 56 ms |

## The virtual computer (Computer screen)

The worker that runs the machine measures one-second windows of wall time. Only windows in which the Z16 was busy
for the whole second (no `WAIT`) while `fact 300` was computing are counted; 300! has 615 digits and takes
46.9 million busy cycles.

| Setting | Windows | Clock (median) | Range | Instructions/s (median) | Screen frames/s | Host CPU |
|---|---|---|---|---|---|---|
| 8 MHz (fast executor, paced) | 4 | **8.00 MHz** | 8.00 M – 8.00 M | 1.27 M | 56 | 5 % |
| 정밀 실행 (microcode + NAND-gate ALU) | 3 | **22.2 kHz** | 21.7 k – 22.9 k | 3.5 k | 44 | 81 % |

Wall time for `fact 300`, from pressing Enter until the page shows the shell running again (the page is read every
100 ms, so these are accurate to about 0.1 s): 6.2 s at 8 MHz (46.9 million cycles take 5.86 s at exactly 8 MHz); 0.52 s, 0.56 s, 0.50 s at 최대. Inside the machine, from Enter to the prompt takes about
0.16 s on the same engine (performance.md); the rest of the time at 최대 is the page: typing the keys, the worker’s
frames and the 100 ms reading interval.

At 최대 the clock is not paced, so while the machine waits (`WAIT`) it skips straight to its next timer tick: virtual
time then runs far faster than real time, and programs that pace themselves by the 60 Hz timer (the two games) run
too fast to play. The Computer screen therefore shows two rates: virtual time (가상 시간 클록) and cycles actually
executed (실행한 클록/초).
