# Performance measurements

Measured by `npm run perf` (scripts/perf.mjs, perf/bench.ts) on 2026-12-21 15:03 UTC.
Machine: Intel(R) Xeon(R) Processor @ 2.10GHz × 4 logical CPUs, 16 GiB RAM, Linux 6.18.44-fc-v3140. This is a cloud container without a GPU; on another computer the numbers will differ.

The same bundled script ran in each environment, on one thread:

- **Node**: Node v22.23.5 (V8 12.4.254.21-node.57), plain script outside any test runner
- **Chromium**: Chromium 158.0.8127.88 headless (Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.8127.88 Safari/537.36), main thread of a blank page

Each cell is the median of 5 runs after one warm-up run, with the fastest and slowest run in brackets.
Rates are per second of wall time; times are in milliseconds.

| Measurement | Unit | Node | Chromium | Notes |
|---|---|---|---|---|
| Gate-level ALU: operations per second | ops/s | **24.6 k** (24.0 k – 25.4 k) | **21.2 k** (19.9 k – 21.7 k) | 1,714 NAND gates; random operands; ADD SUB AND OR XOR SHL SHR |
| Gate-level ALU: NAND evaluations per second | evals/s | **43.65 M** (42.48 M – 44.99 M) | **37.52 M** (35.32 M – 38.48 M) | same runs; 1,772 gate evaluations per operation (event-driven: only gates whose inputs changed) |
| Precise CPU (microcode + gate ALU): clock cycles per second | cycles/s | **42.4 k** (42.4 k – 42.8 k) | **33.9 k** (32.5 k – 34.9 k) | loop of ADD/XOR/SUB/JNZ, 100,000 cycles |
| Precise CPU: instructions per second | instr/s | **7.7 k** (7.7 k – 7.8 k) | **6.2 k** (5.9 k – 6.3 k) | same runs; 5.50 cycles per instruction in this loop |
| Fast CPU: clock cycles per second | cycles/s | **292.18 M** (273.68 M – 292.39 M) | **269.72 M** (210.33 M – 274.20 M) | same loop, 60,000 × 50 = 3,000,000 iterations (66 million cycles) |
| Fast CPU: instructions per second | instr/s | **53.12 M** (49.76 M – 53.16 M) | **49.04 M** (38.24 M – 49.86 M) | same runs; 5.50 cycles per instruction |
| Compiled SEED fib(20) on the fast CPU (no OS) | ms | **6.6** (6.6 – 7.1) | **7.0** (6.6 – 8.0) | 2,211,059 cycles, 328,376 instructions (0.28 s at the nominal 8 MHz); R0 = 6765 checked |
| Build the whole system from source (boot ROM, kernel, all programs) | ms | **222** (198 – 234) | **165** (154 – 240) | assemble + compile; 9 programs; 20 source files, 6,308 lines (5,727 SEED, 581 assembly) |
| Boot to the shell prompt (fast CPU) | ms | **32.7** (28.2 – 39.6) | **27.6** (24.3 – 31.7) | 7,600,075 cycles: boot ROM self-tests and RAM test, kernel load from disk, shell start (0.95 s at 8 MHz) |
| DAWN: `fact 300` from Enter to the next prompt (fast CPU) | ms | **167** (166 – 174) | **155** (149 – 180) | 300! (615 digits) as base-100 digits: MUL and software division; 46,857,137 busy cycles, 7,427,772 instructions (5.86 s at 8 MHz) |
