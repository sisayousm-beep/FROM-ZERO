Welcome to DAWN, the operating system of the FROM ZERO computer.

Everything here runs on the Z16, a 16-bit CPU built from NAND gates.
The boot ROM was written in assembly (ZASM). The kernel, this shell and
every program were written in SEED and compiled to Z16 machine code.
Nothing is pretend: when you type a command, the CPU executes the
shell's instructions one by one, and the shell asks the kernel for help
with system calls (the SYS instruction).

Things to try
  ls /bin            the programs you can run
  hello world        a first program and its arguments
  fib 60             Fibonacci numbers far beyond 16 bits
  fact 50            50! computed digit by digit
  primes 500         the sieve of Eratosthenes
  calc               a calculator (try: (13 + 7) * 3)
  edit notes.txt     the text editor (Ctrl+S save, Esc quit)
  serpent            a real-time game: arrow keys, P pause, Esc quit
  bricks             a graphics game: left/right, space to launch
  mem                where everything lives in memory
  sysinfo            facts about the machine
  peek 0410          try to read kernel memory: the CPU stops you
  cat /src/hello.sd  the source code of a program

Ctrl+C stops a running program. Up/Down recall previous commands.
