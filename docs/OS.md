# DAWN — the operating system

DAWN is the operating system of this computer. Its kernel, shell and programs
are SEED source files in `src/sys` that the SEED compiler builds into a disk
image; the machine boots that disk the way a real computer does. Nothing in
DAWN is JavaScript: the browser only supplies the screen, keyboard, speaker
and the storage under the virtual disk.

## Boot

Power-on or reset starts the CPU at `0000` in the boot ROM
(`src/sys/boot/bootrom.asm`, hand-written assembly). It:

1. switches the display to text mode and clears it;
2. reads the CPU identification and runs an ALU self-test (6 checks);
3. writes and reads back every RAM word from `0400` to `DFFF`;
4. reads the disk size and checks the boot block's signature `B007`;
5. reads the kernel from disk blocks 1… into `0410` and checks its checksum;
6. jumps to the kernel's entry point.

Every number the ROM prints is one it measured. A failed check stops the
boot with a message. While it works, the ROM keeps its stack and variables in
the unused gap `EFA0`–`EFFF` between the two screen memories, and reads the
boot block into picture memory (`E000`), because it is testing the RAM it
would otherwise use.

The kernel (`src/sys/kernel/kernel.sd`, `console.sd`, `fs.sd`) then prints
what it sets up: the memory layout, the interrupt vector table (system call 5,
timer 8, keyboard 9), the 60 Hz timer, the interrupt-driven keyboard with a
64-key buffer, the mounted file system and the system-call table, and starts
`/bin/sh`.

## Kernel mode and user mode

The kernel runs in kernel mode. User programs run in user mode at
`6000`–`DFFF` (code, data, heap growing up, stack growing down from `E000`).
In user mode the CPU itself refuses the privileged instructions (`IN`,
`OUT`, `HALT`, `WAIT`, `EI`, `DI`, `IRET`, `MTSR`, and `MFSR` of anything but
`FLAGS`) and any fetch, load, store or stack access below `6000`. Both trap
into the kernel (vectors 2 and 3), which prints what happened and where, ends
only that program and goes back to the shell. A fault inside the kernel
itself stops the machine with a panic message. Programs may write the
picture and text screen memory (`E000`–`FFFF`) directly; the games do, for
speed.

A program asks the kernel for everything else with `SYS`: `R0` = call
number, `R1`–`R3` = arguments, result in `R0`. The kernel checks every
pointer it is given against the user range (`user_ok`) and copies strings in
and out itself (`copy_in_str`, `copy_out_str`), so a bad pointer gets an
error code instead of reaching kernel memory.

## System calls (generated)

<!-- gen:os-syscalls -->
| No. | Name | Does |
|---|---|---|
| 0 | SYS_EXIT | end the program with an exit code |
| 1 | SYS_PUTC | print one character |
| 2 | SYS_GETC | read one character (waits) |
| 3 | SYS_WRITE | print n characters from a buffer |
| 4 | SYS_POLL_KEY | next character, or −1 if none (does not wait) |
| 5 | SYS_KEYS | bit set of the keys held down |
| 6 | SYS_TICKS | timer ticks since boot (60 per second); R1 = 1 returns the upper 16 bits of the 32-bit count |
| 7 | SYS_OPEN | open a file (read / write / append) |
| 8 | SYS_CLOSE | close a file |
| 9 | SYS_READ | read words from a file |
| 10 | SYS_FWRITE | write words to a file |
| 11 | SYS_UNLINK | delete a file or an empty directory |
| 12 | SYS_MKDIR | make a directory |
| 13 | SYS_CHDIR | change the working directory |
| 14 | SYS_GETCWD | copy the working directory path |
| 15 | SYS_READDIR | the n-th entry of a directory |
| 16 | SYS_EXEC | run another program (the caller waits, up to 4 deep) |
| 17 | SYS_SYSINFO | machine and kernel counters |
| 18 | SYS_SBRK | grow the heap |
| 19 | SYS_DISPLAY | set the display mode (text / picture / both) |
| 20 | SYS_CLEAR | clear the text screen |
| 21 | SYS_COLOR | set text colours |
| 22 | SYS_GOTO | move the text cursor |
| 23 | SYS_RAND | a random number |
| 24 | SYS_SLEEP | wait n ticks |
| 25 | SYS_WAIT_TICK | wait for the next timer tick (frame pacing for games) |
| 26 | SYS_REBOOT | restart or power off |
| 27 | SYS_STAT | type, size and first block of a path |
| 28 | SYS_PALETTE | set a palette colour |
| 29 | SYS_BEEP | play a tone |
| 30 | SYS_GET_ARGS | copy the command-line arguments |
| 31 | SYS_RENAME | rename or move a file |
| 32 | SYS_LAST_EXIT | exit code of the last finished child program |
| 33 | SYS_KBHIT | number of characters waiting |
| 34 | SYS_HIST | shell command history kept by the kernel |
| 35 | SYS_GET_XY | text cursor position |
| 36 | SYS_CYCLES | machine clock cycles (low 16 bits) |
| 37 | SYS_SEEK | set the position in an open file |
<!-- /gen:os-syscalls -->

## Running programs

An executable file starts with a 4-word header (magic `5A50` "ZP", image
size, entry point, BSS size) followed by the code. The kernel checks the
header (the size must match the file, the entry must lie inside the image,
image + BSS must fit under `D000`), loads the file at `6000`, clears the BSS,
puts `FLAGS = U | IE` and the entry point on its stack, sets the user stack
pointer to `E000` and enters user mode with `IRET`. When the program exits,
faults or is stopped with Ctrl+C, the kernel closes its open files, puts the
screen back in text mode and resets the colours and the speaker.

Only one program is in memory at a time. `exec` replaces the running
program; the caller's path goes onto a small stack (at most 4 deep) and the
caller is loaded again from disk when the child ends, with the child's exit
code available through `last_exit`. The shell starts programs this way.
Because the shell itself is reloaded after every program, the kernel keeps
the shell's command history (16 lines) for it (`hist`).

## The file system: DawnFS

The disk has 2,048 blocks of 256 words:

| Blocks | Contents |
|---|---|
| 0 | boot block: signature `B007`, where the kernel is, its size, load address, entry, checksum, volume label |
| 1–63 | the kernel image |
| 64 | superblock: signature `DA75`, version, sizes, where the FAT and root directory are |
| 65–72 | file allocation table: one word per block (free, end of chain, reserved, or the next block) |
| 73… | directories and files |

A directory is a chain of blocks of 16-word entries (12-character name, type,
size, first block, change stamp). Text files hold one character per word. The
kernel keeps the allocation table in memory. The same format is implemented
on the host side in `src/sys/fs.ts`, which builds the disk image;
`tests/os.test.ts` checks that the kernel and the host each read what the
other wrote. In the browser the disk is stored in IndexedDB, so files survive
a page reload. Only one tab at a time keeps the stored disk; a second tab
that opens the Computer runs a copy in memory and says so.

## The shell (generated list of built-in commands)

<!-- gen:os-shell -->
`help` / `?` · `clear` / `cls` · `ls` / `dir` · `cd` · `pwd` · `mkdir` · `rm` / `del` · `cat` / `type` · `echo` · `cp` · `mv` · `dump` · `peek` · `mem` · `sysinfo` · `uptime` · `history` · `color` · `ver` · `reboot` · `poweroff` / `shutdown` · `exit` · `run`
<!-- /gen:os-shell -->

Any other word is a program: `/bin/<word>`, or a file of that name in the
working directory, or a path such as `/home/a.out`; the rest of the line is
its arguments. `run PROGRAM ARGS` does the same explicitly.
`echo` writes to a file with `>` (replace) or `>>` (append); the up and down
arrow keys walk through the history.

## Programs in /bin (generated)

<!-- gen:os-programs -->
| Program | Kind | What it is | Source lines |
|---|---|---|---|
| /bin/sh | system | 셸: 명령을 읽고 실행합니다 | 829 |
| /bin/hello | app | 첫 프로그램: 인사와 인자 출력 | 25 |
| /bin/calc | app | 계산기: 식을 읽어 계산 (재귀 하향 파서) | 331 |
| /bin/fib | app | 피보나치 수 (큰 수 덧셈) | 120 |
| /bin/fact | app | 계승 n! (큰 수 곱셈) | 89 |
| /bin/primes | app | 소수 (에라토스테네스의 체) | 83 |
| /bin/edit | app | 글 편집기: 입력, 수정, 저장, 불러오기 | 381 |
| /bin/serpent | game | 서펀트: 실시간 뱀 장르 게임 | 365 |
| /bin/bricks | game | 브릭스: 벽돌 깨기 장르 게임 (그림 화면) | 323 |
<!-- /gen:os-programs -->

The sources of all of them, of the kernel, the libraries and the boot ROM
are also on the disk in `/src` (`cat /src/fib.sd`). The IDE holds the same
sources: a DAWN program edited there is compiled in the browser and
installed into `/bin` (its source into `/src`) on the virtual computer, and
an edited kernel or boot ROM can be booted in the debugger.

## The two games

Both are SEED programs that run on the CPU under DAWN like any other program;
there is no JavaScript game code.

- **serpent** (real-time, text screen): wakes on every 60 Hz timer tick
  with the `wait_tick` system call, reads the held keys with `keys` (the
  keyboard device's key bits) and moves the serpent one cell every few
  ticks, faster at each level. It draws straight into text memory.
- **bricks** (real-time, picture screen): display mode 3, the 160 × 100
  picture with the text layer on top for the score. The ball moves in fixed
  point (1/16 pixel) and only the changed parts of the picture are redrawn,
  because redrawing all 4,000 words every frame would be too slow.

`tests/os.test.ts` plays both: the serpent moves in real time, turns with the
keys and ends at a wall; bricks draws on the picture screen and the ball
breaks bricks.

## How DAWN is tested

`tests/os.test.ts` builds the real disk image, powers the machine on and
types into its keyboard; it checks only what appears on the screen and in
memory:

- the boot goes from the ROM through the disk and the kernel to the shell
  prompt, and a wrong kernel checksum stops it with a message;
- the file commands work, the kernel's file-system errors are reported, files
  survive a reboot, and the kernel and the host-side `fs.ts` read each other's
  writes;
- the history survives shell reloads; programs get their arguments and
  return to the shell; `calc` evaluates and reports errors; the editor
  creates, edits and saves a file;
- a user program that reads kernel memory is trapped by the CPU and stopped
  by the kernel; Ctrl+C stops a program waiting in the kernel and one that is
  computing; the timer ticks every 133,328 cycles (60 Hz at 8 MHz);
- both games are played by pressing keys;
- after running the shell, the precise (microcoded, gate-level ALU) and fast
  CPUs agree on every register, memory word and device.
