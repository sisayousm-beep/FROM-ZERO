# 시연 12단계 — 브라우저에서 실제로 실행한 기록

`npx vitest run --config vitest.e2e.config.ts e2e/demo.e2e.ts`가 2026-12-22 13:47 UTC에 만든 파일입니다.
환경: headless Chromium 158.0.8127.88 (Playwright), Node v22.23.5, Intel(R) Xeon(R) Processor @ 2.10GHz × 4, Linux 6.18.44-fc-v4990.

각 단계는 사람이 하듯이 화면을 누르고, 코드를 입력하고, 가상 컴퓨터의 키보드로 명령을 쳐서 진행했습니다.
아래 값은 모두 그 실행 중에 화면에서 읽은 값이며, 테스트가 이 파일 안에서 따로 계산한 기댓값과 맞춰 보았습니다.

## 1. NAND 게이트의 입력을 직접 변경한다

회로 실험실 `#/lab?ex=nand` (NAND 1개). 스위치 a, b를 눌러 네 경우를 차례로 만들고 램프 y를 읽었습니다.

- 램프 y: (0, 0) → 1, (0, 1) → 1, (1, 1) → 0, (1, 0) → 1 — 둘 다 1일 때만 꺼짐
- "진리표 만들기"가 시뮬레이터로 만든 표: 00→1, 01→1, 10→1, 11→0

## 2. 논리 게이트를 조합한 가산기의 동작을 관찰한다

회로 실험실 `#/lab?ex=adder4`: 전가산기 4개를 이은 4비트 덧셈기, 회로 전체가 NAND 60개. 입력 스위치를 눌러 바꾸고 램프와 16진 표시를 읽었습니다.

- 5 + 6 = 11 → 합 램프 s3..s0 = 1011, 올림 0, 16진 표시 B
- 5 + 7 = 12 → 합 램프 s3..s0 = 1100, 올림 0, 16진 표시 C
- 13 + 7 = 20 → 합 램프 s3..s0 = 0100, 올림 1, 16진 표시 4
- 전가산기 f0을 고르고 "속 보기": 그 안의 NAND 15개와 각 게이트의 지금 값이 그려짐

## 3. ALU에서 실제 산술 연산을 수행한다

ALU 작업대 `#/alu`: NAND 1,714개로 만든 16비트 ALU. 두 입력 칸에 수를 적고 연산 단추를 눌렀습니다. 결과는 게이트 시뮬레이션의 출력이고, 화면은 고속 CPU의 ALU 함수(aluPacked)와도 맞춰 봅니다.

- 1234 SUB 567: 결과 0x029B = 667, 플래그 Z=0 C=0 N=0 V=0, 회로가 안정되기까지 35 게이트 지연
- 300 ADD 45: 결과 0x0159 = 345, 플래그 Z=0 C=0 V=0, 회로가 안정되기까지 18 게이트 지연
- 0xFFFF ADD 1: 결과 0x0000 = 0, 플래그 Z=1 C=1, 회로가 안정되기까지 78 게이트 지연
- 0x7FFF ADD 1: 결과 0x8000 = 32768, 플래그 N=1 V=1, 회로가 안정되기까지 77 게이트 지연
- 0xABCD AND 0x00FF: 결과 0x00CD = 205, 플래그 Z=0, 회로가 안정되기까지 19 게이트 지연

## 4. CPU의 명령어 실행을 클럭 단위로 관찰한다

CPU 관측실 `#/cpu`, 프로그램 "1부터 10까지 더하기". "1 클록"을 8번 누르며 클록마다 정밀 CPU가 실행한 단계(F 가져오기, D 해독, E 실행 …)와 레지스터 전송을 읽었습니다.

- 클록 1: F `MAR ← PC; IPC ← PC`
- 클록 2: F `MDR ← M[MAR]; PC ← PC + 1`
- 클록 3: D `IR ← MDR; decode`
- 클록 4: F `MAR ← PC`
- 클록 5: F `MDR ← M[MAR]; PC ← PC + 1   (operand word)`
- 클록 6: W `R0 ← MDR`
- 클록 7: F `MAR ← PC; IPC ← PC`
- 클록 8: F `MDR ← M[MAR]; PC ← PC + 1`
- "명령 1개": 명령 수 1 → 2
- "두 모드로 끝까지 실행": 정밀 CPU와 고속 CPU가 모두 236 클록, 43 명령으로 끝나고 레지스터·메모리 해시·출력이 같음, R0 = 0x0037 = 55

## 5. 어셈블리 프로그램을 작성하고 실행한다

IDE `#/ide`에서 "새 파일"(ZASM, letters.asm)을 만들고 편집기에 직접 입력했습니다:

```
; A부터 Z까지 직렬 포트로 내보냅니다
SERIAL = 0x00
.org 0x0410
.entry start
start:  MOV  R1, 'A'
loop:   OUT  SERIAL, R1
        ADD  R1, 1
        CMP  R1, 'Z'
        JLE  loop
        HALT
```

- 어셈블: ✓ 10워드
- ▶ 실행 → 직렬 포트 출력 `ABCDEFGHIJKLMNOPQRSTUVWXYZ` (프로그램에는 이 글자열이 없고, 반복문이 글자 코드를 1씩 늘려 만든 것)
- 실행 후 디버거 상태: HALT: 프로그램이 끝났습니다 · 멈춘 명령 · 0419 HALT

## 6. 고급 프로그래밍 언어로 프로그램을 작성한다

IDE에서 "새 파일"(SEED, squares.sd)을 만들고 입력했습니다:

```
// 1² + 2² + … + 10²
fn square(x: int) -> int {
    return x * x;
}

fn main() {
    let total = 0;
    for i in 1..=10 {
        total += square(i);
    }
    print("sum of squares = ");
    print_int(total);
    newline();
}
```

- 컴파일: ✓ 673워드 · 22.9 ms (라이브러리 포함)
- ▶ 실행 → 직렬 포트 출력 `sum of squares = 385`

## 7. 컴파일 과정과 기계어를 확인한다

6단계의 squares.sd를 연 채로 IDE 오른쪽의 단계 탭을 차례로 눌렀습니다. 탭마다 같은 빌드의 중간 결과가 나옵니다.

- 토큰 (어휘 분석): 57개
- 구문 트리 (구문 분석): "함수 square → 반환 → 이항 연산 * : int → 이름 x, 이름 x", "반복문 for i ..=" …
- 기호표 (의미 분석): square는 주소 0427, 매개변수 x는 [FP+2], total·i는 main의 지역 변수
- 어셈블리 (코드 생성): squares.asm 안에 `MUL`을 포함한 Z16 명령
- 기계어, 소스 3줄 `return x * x;`: 0429 | 3181 0002 | LD R0, [FP + 2]
- 기계어, 소스 3줄 `return x * x;`: 042B | 3381 0002 | LD R1, [FP + 2]
- 기계어, 소스 3줄 `return x * x;`: 042D | 104F | MUL R0, R1
- MUL 워드의 비트 구성 (화면 아래 상자): 042D MUL R0, R1 0001 ALU 000 R0 001 R1 001111 MUL (ALU 기능)
- 빌드: 어휘 분석 0.00 ms 57 토큰 구문 분석 6.20 ms 3 모듈 의미 분석 1.00 ms 52 함수 코드 생성 10.70 ms 483 줄 어셈블 4.90 ms 673 워드

## 8. 가상 컴퓨터를 부팅한다

가상 컴퓨터 `#/computer`를 열자 페이지가 부트 ROM·커널·프로그램을 소스에서 만들고, 전원을 넣은 CPU가 부트 ROM부터 실행했습니다. 셸 프롬프트까지 실제 시간 2.5초 (빌드 포함, 8 MHz).

부팅이 끝난 화면 (화면 글자 메모리를 그대로 옮긴 것):

```
FROM ZERO  Z16 BOOT ROM 1.0
From a single bit to an entire world.

CPU    Z16, ID 5A16
ALU    SELF-TEST 6/6 OK
MEMORY 55K WORDS (0400-DFFF) OK
DISK   2048 BLOCKS x 256 WORDS
VOLUME FROMZERO
KERNEL ............ 12091 WORDS AT 0410
       CHECKSUM 58A8 OK
JUMP   0410

DAWN kernel 1.0  (written in SEED, running on the Z16 CPU)
 ok memory: kernel 0410-334A, data 334B-440A, heap to 5400, stack 5400-5FFF
 ok interrupt vector table at 0400: 16 vectors (syscall 5, timer 8, keyboard 9)
 ok timer: 60 Hz (period 8333 x 16 cycles)
 ok keyboard: interrupt driven, 64-key buffer, Ctrl+C stops a program
 ok disk: 2048 blocks, DawnFS mounted, 1292 blocks free
 ok system calls: 38 (user programs run in user mode at 6000-DFFF)

DAWN OS 1.0
From a single bit to an entire world. Type 'help' for commands.
Your files are in /home; programs are in /bin; sources are in /src.
/home>
```

- 그때의 측정값: 실행한 명령 1,292,195, 클록 8,388,000, 실행한 프로그램 1, 실행 중인 프로그램 /bin/sh

## 9. 자체 운영체제에서 파일을 생성하고 저장한다

DAWN 셸에서 `edit memo.txt`로 편집기(SEED로 만든 /bin/edit)를 열고 두 줄을 쳐서 Ctrl+S로 저장한 뒤 Esc로 나왔습니다. 편집기는 시스템 호출 open/write/close로 DawnFS에 씁니다.

저장 직후 편집기 화면의 위·아래 줄:

```
 edit  memo.txt   line 2, col 31   45 chars
saved 45 characters
```

`ls`와 `cat memo.txt`:

```
/home> ls
  notes.txt          197
  readme.txt        1257
  memo.txt            45
  3 entries, 1499 words in files
/home> cat memo.txt
FROM ZERO memo
written in edit, saved by DAWN
/home>
```

- 디스크 패널: "모든 변경 저장됨 · 마지막 저장 오후 1:47:06" — 바뀐 디스크 블록이 IndexedDB에 저장됨
- 페이지를 새로 고친 뒤 다시 부팅: "disk restored from IndexedDB (saved 2026. 12. 22. 오후 1:47:06)", `cat memo.txt`가 같은 두 줄을 출력

## 10. 자체 운영체제에서 게임을 실행하고 플레이한다

셸에서 `serpent`를 쳐서 게임(SEED로 만든 /bin/serpent)을 실행하고, 화살표 키로 뱀을 움직였습니다. 키는 가상 키보드 장치의 버퍼와 포트 0x12로 들어가고, 게임은 시스템 호출 keys·poll_key로 읽습니다.

- 처음: 머리 '>'가 글자 화면의 열 24, 행 13(0부터 셈)에서 스스로 오른쪽으로 움직임
- ↓ 키: 머리가 'v'로 바뀌고 행 14부터 아래로 내려감
- → 키: 머리가 다시 '>'로 바뀌고 행 16에서 오른쪽으로 감

그때의 화면:

```

           SERPENT   score 0      level 1   length 4     best 0
          ############################################################
          #                                                          #
          #                                                          #
          #                                                          #
          #                                                          #
          #                                                          #
          #                                                          #
          #                                                          #
          #                                                          #
          #                                                          #
          #                                                          #
          #                                                          #
          #                                                          #
          #                                                          #
          #              ooo>                                        #
          #     *                                                    #
          #                                                          #
          #                                                          #
          #                                                          #
          #                                                          #
          #                                                          #
          ############################################################
```

## 11. 게임 실행 중 CPU와 메모리 상태를 관찰한다

게임이 도는 동안 가상 컴퓨터 화면 오른쪽 패널을 읽었습니다.

- 실행 중인 프로그램 /bin/serpent, CPU 모드 커널 (kernel), 다음 명령 `153B  DI`
- 1.2초 사이: 시스템 호출 259 → 520, 타이머 틱 119 → 206, 실행한 명령 1,648,745 → 1,732,155
- Z16 사용률 (WAIT 제외) 4.5%: 게임은 대부분의 시간을 다음 타이머 틱을 기다리며(WAIT) 보냄. 실행한 클록/초 357.7 kHz, 명령/초 54.1 k
- 메모리 창을 뱀 머리가 있는 줄의 글자 화면 메모리 F500에 맞춤: 머리 '>'는 워드 2E3E (배경색·글자색·문자 코드 0x3E), 방금 쓰인 워드 F519=0720, F51C=0A6F, F51D=2E3E
- "프로그램 6000": 0x6000의 첫 워드 5A50 = 실행 파일 머리말의 마법 수 (커널이 /bin/serpent를 여기에 적재함)
- 프로그램 메모리 6,913 / 32,768워드 (21.1%): 코드·데이터 3,416, 전역 변수 3,480 (배열 grid·body_x·body_y 3 × 1,160워드 포함), 힙 0, 스택 17워드
- 레지스터 패널: R0 00C4 196 · R1 00C4 196 · R2 0000 0 · R3 0000 0 · R4 0015 21 · R5 0000 0 · FP 5FDB 24539 · SP 5FDB 24539 · PC 153B kernel FLAGS Z C N V IE U USP DFEF · KSP 5FDB · 사용 중인 SP는 CPU 모드에 따라 바뀝니다
- 키보드 패널: KBD_KEYS 0000 · 최근 입력 코드: o(111) .(46) t(116) x(120) t(116) ENTER(10) s(115) e(101) r(114) p(112) e(101) n(110) t(116) ENTER(10) DOWN(129) RIGHT(131)
- Esc → 게임이 끝나고 `serpent: final score 0, best 0`, 셸 프롬프트로 돌아옴

## 12. 고급 언어의 연산이 논리 회로까지 이어지는 과정을 추적한다

추적 화면 `#/trace`에서 두 수를 100과 55로 바꾸고 "컴파일하고 다시 실행"을 눌렀습니다. 페이지가 SEED 프로그램을 새로 컴파일하고 정밀 CPU로 실행하며 기록한 12개 정거장:

- 02 토큰: 글자 22개가 토큰 7개
- 05 어셈블리: MOV R0, 100 / ADD R0, 55 / ST [FP-1], R0
- 06 기계어: 042B MOV R0, 100 = 2000 0064 / 042D ADD R0, 55 = 2001 0037 / 042F ST [FP - 1], R0 = 4181 FFFF
- 07 인출·해독, ADD 명령의 클록들: 75 F 인출 MAR ← PC; IPC ← PC / 76 F 인출 MDR ← M[MAR]; PC ← PC + 1 / 77 D 해독 IR ← MDR; decode / 78 F 인출 MAR ← PC / 79 F 인출 MDR ← M[MAR]; PC ← PC + 1   (operand word) / 80 E 실행 R0 ← R0 + MDR; flags
- 08 ALU: 플래그: Z(0인가)=0 · C(16비트 밖으로 올림)=0 · N(음수인가)=0 · V(부호 넘침)=0 — 연산 ADD, 입력 올림 0
- 09 덧셈기: 전가산기 16개의 자리마다 a + b + 올림 = 합이 100, 55, 155의 비트와 일치; 이 덧셈 하나에 ALU 안의 게이트가 839번 계산되었고, 입력을 넣은 뒤 20 게이트 지연 만에 회로 전체가 안정되었습니다.
- 10 되쓰기: R0 ← 009B
- 11 메모리: 주소 계산: FP DFFE + FFFF (= −1) = DFFD — 16비트 밖으로 넘친 올림(C=1)은 버려집니다; 그 주소에 009B (result = 155)
- 12 그다음: 출력 `100 + 55 = 155`

