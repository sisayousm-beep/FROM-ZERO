# The course, walked from chapter 0 to chapter 8

Written by `npm run test:e2e` (e2e/journey.e2e.ts) on 2026-12-22, headless Chromium 158.0.8127.88, depth "깊이" (every exercise is shown).

- Chapters: 9 of 9, all 45 sections seen, all 44 exercises passed, 37.1 s
- Every exercise was first checked untouched: it failed and gave the reason in the table. Then five hints were opened one at a time.
- 7 exercises were done by hand (clicking, wiring, typing); the other 37 with the "해답 넣기" button. All were graded in the page on the real engines.
- Errors in the browser console: 0

This shows that the course works from start to end. It does not show that a beginner understands it: no beginner has tried it.

| Exercise | Title | Depth | What the first check said | Finished | Grading |
|---|---|---|---|---|---:|
| ch0.13 | 13을 비트로 | beginner | 켠 비트들이 나타내는 값 / 13 / 0 | by hand | 0.0 ms |
| ch0.42 | 42를 비트로 | beginner | 켠 비트들이 나타내는 값 / 42 / 0 | answer inserted | 0.0 ms |
| ch0.255 | 8비트로 가장 큰 수 | beginner | 켠 비트들이 나타내는 값 / 255 / 0 | answer inserted | 0.0 ms |
| ch0.pixels | 비트로 그림 그리기 | beginner | 1번째 줄 / 0011 1100 (60) / 0000 0000 (0) | by hand | 0.1 ms |
| ch0.ascii | 글자 Z | standard | 켠 비트들이 나타내는 값 / 90 (Z) / 0 (·) | answer inserted | 0.2 ms |
| ch0.neg | −3 (2의 보수) | advanced | 켠 비트들이 나타내는 값 / -3 / 0 | answer inserted | 0.1 ms |
| ch1.not | NAND로 NOT | beginner | a=0 / y=1 / y=0 | by hand | 0.3 ms |
| ch1.and | AND | beginner | a=1 b=1 / y=1 / y=0 | answer inserted | 0.4 ms |
| ch1.or | OR | beginner | a=0 b=1 / y=1 / y=0 | answer inserted | 0.7 ms |
| ch1.xor | XOR | standard | a=0 b=1 / y=1 / y=0 | answer inserted | 0.4 ms |
| ch1.xor4 | NAND 4개로 XOR | advanced | a=0 b=1 / y=1 / y=0 | answer inserted | 0.4 ms |
| ch2.ha | 반가산기 | beginner | a=0 b=1 / sum=1 carry=0 / sum=0 carry=0 | answer inserted | 0.3 ms |
| ch2.fa | 전가산기 | beginner | a=0 b=0 cin=1 / sum=1 cout=0 / sum=0 cout=0 | answer inserted | 0.6 ms |
| ch2.add2 | 덧셈기를 이어 두 자리 더하기 | beginner | a0=0 b0=0 a1=0 b1=1 / s0=0 s1=1 c2=0 / s0=0 s1=0 c2=0 | answer inserted | 0.9 ms |
| ch2.mux | 멀티플렉서 | standard | a=0 b=1 sel=1 / y=1 / y=0 | answer inserted | 0.3 ms |
| ch2.add4 | 4비트 덧셈기 | advanced | a0=0 a1=0 a2=0 a3=0 b0=0 b1=0 b2=0 b3=1 / s0=0 s1=0 s2=0 s3=1 c4=0 / s0=0 s1=0 s2=0 s3=0 c | answer inserted | 5.1 ms |
| ch3.sr | SR 래치 | beginner | 1. S̄=0 R̄=1 (설정) / Q=1 Q̄=0 / Q=0 Q̄=0 | answer inserted | 0.4 ms |
| ch3.reg2 | 두 비트 레지스터 | beginner | 2. CLK=1 (오르는 순간 두 비트를 함께 저장) / Q0=1 Q1=0 / Q0=0 Q1=0 | answer inserted | 0.3 ms |
| ch3.ram | 주소로 쓰고 읽기 | beginner | 2번 칸에 저장된 값 / 0110 / 0000 | by hand | 0.2 ms |
| ch3.dlatch | D 래치 | standard | 1. EN=1 D=1 (열림: 따라감) / Q=1 Q̄=0 / Q=0 Q̄=0 | answer inserted | 0.4 ms |
| ch3.cell | 두 칸짜리 메모리 만들기 | standard | 2. WE=1 (0번 칸에 1 쓰기) / Q=1 / Q=0 | answer inserted | 0.4 ms |
| ch3.reg | 레지스터 한 비트 | advanced | 2. CLK=1 (오르는 순간 저장) / Q=1 / Q=0 | answer inserted | 0.6 ms |
| ch4.add | ADD R0, R1을 실행하는 순서 | beginner | 제어 순서가 비어 있습니다. 카드를 골라 순서대로 넣으세요. | answer inserted | 5.9 ms |
| ch4.words | 명령을 워드로 직접 적기 | beginner | 실행하는 동안 ADD 명령이 나오지 않았습니다. | by hand | 1.8 ms |
| ch4.branch | 같으면 건너뛰기 | beginner | 실행하는 동안 점프 명령이 나오지 않았습니다. | answer inserted | 4.7 ms |
| ch4.ld | LD R2, [R1]: 메모리에서 읽기 | standard | 제어 순서가 비어 있습니다. 카드를 골라 순서대로 넣으세요. | answer inserted | 2.5 ms |
| ch4.push | PUSH R3: 스택에 넣기 | advanced | 제어 순서가 비어 있습니다. 카드를 골라 순서대로 넣으세요. | answer inserted | 6.5 ms |
| ch5.sum3 | 세 수의 합 | beginner | R1=3 R2=4 R3=5 / R0=12 / R0=0 (명령 1개) | by hand | 1.5 ms |
| ch5.max | 둘 중 큰 수 | beginner | R1=3 R2=9 / R0=9 / R0=3 (명령 2개) | answer inserted | 1.5 ms |
| ch5.store | 메모리에 저장하고 다시 읽기 | beginner | 이 실습에서는 ST 명령을 써야 합니다. | answer inserted | 1.8 ms |
| ch5.loop | 1부터 n까지 더하기 | standard | R1=1 / R0=1 / R0=0 (명령 2개) | answer inserted | 2.6 ms |
| ch5.call | 함수를 부르고 돌아오기 | standard | 이 실습에서는 CALL 명령을 써야 합니다. | answer inserted | 1.7 ms |
| ch5.mul | MUL 없이 곱하기 | advanced | R1=6 R2=7 / R0=42 / R0=0 (명령 1개) | answer inserted | 2.4 ms |
| ch6.max3 | 셋 중 가장 큰 수 | beginner | max3(1, 2, 3) / 3 / 1 | answer inserted | 12 ms |
| ch6.gcd | 최대공약수 | standard | gcd(12, 18) / 6 / 1 | answer inserted | 10 ms |
| ch6.prime | 소수 판별 | advanced | is_prime(2) / 1 / 0 | answer inserted | 15 ms |
| ch7.shell | 셸로 파일 만들기 | beginner | /home/lab 디렉터리 / 디렉터리가 있음 / 없음 | by hand | 1.2 ms |
| ch7.file | 시스템 호출로 파일 쓰기 | standard | /home/hello.txt / "hello, disk" / 파일이 없음 | answer inserted | 61 ms |
| ch7.fault | 커널을 지키는 벽 | advanced | CPU가 보호 위반을 일으킴 / 잘못 1번, 주소 < 6000 / 잘못 0번, FADDR=0000 | answer inserted | 103 ms |
| ch8.count | 1부터 10까지 | beginner | count의 출력 / 1 2 3 4 5 6 7 8 9 10 / (출력 없음) | answer inserted | 77 ms |
| ch8.calc | 계산기 만들기 | beginner | 5 - 9 / -4 / 0 | answer inserted | 123 ms |
| ch8.guess | 숫자 맞히기 게임 완성하기 | beginner | 답 37: 50, 20, 37 / DOWN UP CORRECT 3 / (UP, DOWN, CORRECT가 없음) | answer inserted | 83 ms |
| ch8.rev | 거꾸로 읽기 | standard | 입력 "hello world" / dlrow olleh / timer ticks since boot: 11 | answer inserted | 68 ms |
| ch8.diag | 그림 화면에 대각선 | advanced | 대각선의 점 (i, i) / 100개가 흰색 / 0개가 흰색 | answer inserted | 82 ms |
