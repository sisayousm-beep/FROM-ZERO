# Limitations

What this computer is not, and what was not done. Read this together with
[TESTING.md](TESTING.md#what-is-not-tested).

## Where the hardware stops being gates

- **Only the ALU is NAND gates while the CPU runs.** In precise mode every ALU
  operation is a simulation of the 1,714-gate ALU. The registers, the 64K-word
  memory, the control unit's sequencing (the microcode tables) and the devices
  are JavaScript variables and arrays that behave like the circuits they stand
  for. The gate-built versions of a register, the program counter and a small
  RAM exist in the chip library and the Circuit Lab, and tests compare them
  with register-transfer models, but the CPU does not use them. A memory of
  65,536 words built from NAND latches would need about 20 million gates
  ([HARDWARE.md](HARDWARE.md)); simulating that would make the machine far too
  slow to run an operating system.
- **The gate simulation is logical, not electrical.** Every NAND takes one
  time unit. There are no voltages, analogue effects, metastability or real
  propagation times. A feedback loop that never settles is stopped after a
  step limit and reported as oscillating.
- **The fast CPU is a second implementation.** It does not run on gates. Its
  agreement with the precise CPU is established by tests (1,200 random
  programs, the operating system, the CPU screen's programs), not by proof.
- **Devices are simple.** A disk command moves a whole 256-word block into or
  out of the controller's buffer at once; there is no seek time and no DMA.
  Device time advances only at instruction boundaries. Sound is a single tone
  generator.

## The instruction set

No divide instruction (division is a software routine), no floating point,
no 32-bit arithmetic, 16-bit addresses (64K words), no virtual memory. Memory
protection is a single boundary: in user mode, addresses below `6000` trap.
User programs can write to the screen memory directly.

## DAWN

- One program in memory at a time; no multitasking. A program can start
  another with `exec` (the caller is reloaded when it ends), at most 4 deep.
- No users, permissions or file ownership.
- File names have at most 12 characters. Text files use one word per
  character.
- The shell has no pipes, no scripts and no wildcards. `echo` can redirect
  to a file with `>` and `>>`.
- The disk lives in this browser's IndexedDB. It cannot be exported or
  imported, and it can be lost if the browser's storage is cleared. The
  Computer screen can reset it to the state it had when it was built.
- Only one tab keeps the stored disk. A second tab that opens the Computer
  runs a copy of it in memory: what is changed there is lost when that tab
  closes. (Each save writes the whole disk, so two saving tabs would erase
  each other's changes.)

## SEED

No floating point, no 32-bit integers, no closures, no generics, no
exceptions, no garbage collection (`malloc`/`free` manage a simple heap) and
no `switch` (see [LANGUAGE.md](LANGUAGE.md)). The compiler's messages are in
Korean. The optimizer is small: constant folding, strength reduction of
multiplication and division by constants, a peephole pass, and leaving out
functions that are never called.

## Speed

- Precise mode runs at about 22.2 kHz in the browser, about 360 times slower
  than the machine's nominal 8 MHz ([PERFORMANCE.md](PERFORMANCE.md)). It is
  for watching instructions, not for running programs.
- At the unpaced 최대 setting, a waiting machine skips to its next timer tick,
  so virtual time runs faster than real time and the games become too fast
  to play.

## The learning content (Journey)

- **No test with real beginners was done.** The chapters, hints and exercises
  were written and checked by their author and by automated tests (every
  reference solution passes its grader, typical wrong answers fail, and the
  whole course was walked in order in a browser). Whether a beginner can
  follow them, how long they really take, and where learners get stuck is not
  known. The time estimates per chapter are the author's estimates, not
  measurements.
- The content is in Korean, with English terms next to the Korean ones. There
  is no English version.
- Grading looks only at behaviour: it runs the learner's circuit or program
  on the engines and compares the results with the cases of that exercise. A
  solution that passes those cases is accepted even if it would fail
  untested inputs.
- Progress is stored in this browser (`localStorage`); there are no accounts.
  It moves to another browser through a file: exported and imported by hand,
  or, in desktop Chrome and Edge, written automatically to a file the learner
  picks once (after reopening the browser the learner may have to allow it
  again). IDE files and the virtual disk are not in that file.

## The app

- Tested in Chromium only (headless, through Playwright). Firefox, Safari and
  phones were not tested.
- The layout was checked down to a width of 760 pixels. Narrower windows and
  touch input are not supported.
- The machine's screen text is ASCII (English messages from DAWN); the app's
  own text is Korean.
- Accessibility was not audited. The virtual computer's screen is a canvas;
  a hidden text copy of it is kept for screen readers and tests. The machine
  itself takes input only from its keyboard (the buttons on the Computer
  screen type commands into it).
