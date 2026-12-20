/**
 * SEED runtime support written in ZASM: software division (Z16 has no
 * divide instruction) and the start-up code (crt0) for each target.
 */

/** Shift-and-subtract division, 16 iterations, plus signed wrappers. */
export const RUNTIME_ASM = `; ─── SEED 런타임 (ZASM) ───────────────────────────────
; Z16에는 나눗셈 명령이 없으므로 '자리 이동 후 빼기'로 나눕니다.
.noloc
; __udiv: R0 ← R0 / R1, R2 ← R0 % R1 (부호 없음). R3를 사용합니다.
__udiv:
    TEST R1, R1
    JZ   __rt_divzero
    MOV  R2, 0
    MOV  R3, 16
@step:
    SHL  R0, 1          ; 피제수의 맨 위 비트를 C로 밀어내고
    ADC  R2, R2         ; 나머지 = 나머지*2 + C
    JC   @sub           ; 17비트가 되면 제수보다 확실히 큼
    CMP  R2, R1
    JB   @next          ; 나머지 < 제수 → 이번 몫 비트는 0
@sub:
    SUB  R2, R1
    OR   R0, 1          ; 이번 몫 비트는 1
@next:
    SUB  R3, 1
    JNZ  @step
    RET

; 스택 인자: [SP+1] = 피제수, [SP+2] = 제수. 결과는 R0.
__divu:
    LD   R0, [SP+1]
    LD   R1, [SP+2]
    JMP  __udiv
__modu:
    LD   R0, [SP+1]
    LD   R1, [SP+2]
    CALL __udiv
    MOV  R0, R2
    RET
__divs:
    LD   R0, [SP+1]
    LD   R1, [SP+2]
    MOV  R4, R0
    XOR  R4, R1         ; 몫의 부호 = 두 부호의 XOR
    TEST R0, R0
    JNN  @a
    NEG  R0
@a: TEST R1, R1
    JNN  @b
    NEG  R1
@b: CALL __udiv
    TEST R4, R4
    JNN  @c
    NEG  R0
@c: RET
__mods:
    LD   R0, [SP+1]
    LD   R1, [SP+2]
    MOV  R4, R0         ; 나머지의 부호 = 피제수의 부호
    TEST R0, R0
    JNN  @a
    NEG  R0
@a: TEST R1, R1
    JNN  @b
    NEG  R1
@b: CALL __udiv
    MOV  R0, R2
    TEST R4, R4
    JNN  @c
    NEG  R0
@c: RET
`;

export type Target = 'bare' | 'dawn' | 'kernel' | 'none';

export interface TargetInfo {
  origin: number;
  crt0: string;
  /** Extra runtime code (e.g. the divide-by-zero handler). */
  extra: string;
  description: string;
}

export const TARGETS: Record<Target, TargetInfo> = {
  bare: {
    origin: 0x0410,
    description: '맨 컴퓨터(bare metal): 운영체제 없이 커널 모드에서 직접 실행. 0x0410에 적재, 스택 꼭대기 0xE000.',
    crt0: `; ─── crt0 (bare) : 시작 코드 ──────────────────────────
.org 0x0410
.entry __start
.noloc
__start:
    MOV  SP, 0xE000     ; 스택은 화면 메모리 바로 아래에서 아래로 자랍니다
    MOV  R0, __end      ; BSS(0으로 시작하는 큰 전역 변수) 영역을 0으로 채웁니다
    MOV  R1, __bss_size
    MOV  R2, 0
@z: TEST R1, R1
    JZ   @go
    ST   [R0], R2
    ADD  R0, 1
    SUB  R1, 1
    JMP  @z
@go:
    MOV  FP, 0
    CALL main
    HALT                ; main이 끝나면 CPU를 멈춥니다 (R0 = main의 반환값)
`,
    extra: `__rt_divzero:
    MOV  R0, __rt_divmsg
@p: LD   R1, [R0]
    TEST R1, R1
    JZ   @h
    OUT  0, R1          ; 직렬 포트로 오류 메시지 출력
    ADD  R0, 1
    JMP  @p
@h: HALT
__rt_divmsg: .str "\\n*** runtime error: division by zero\\n"
`,
  },
  dawn: {
    origin: 0x6000,
    description: 'DAWN OS 사용자 프로그램: 사용자 모드로 0x6000에서 실행되고 시스템 호출(SYS)로 운영체제의 서비스를 받습니다.',
    crt0: `; ─── crt0 (DAWN 사용자 프로그램) ─────────────────────
.org 0x6000
.entry __start_code
.noloc
; 실행 파일 머리(4워드): 서명 'ZP', 이미지 크기, 진입점, BSS 크기
__header:
    .word 0x5A50, __end - 0x6000, __start_code, __bss_size
__start_code:
    MOV  FP, 0
    CALL main
    MOV  R1, R0         ; 종료 코드
    MOV  R0, 0          ; SYS 0 = exit
    SYS
`,
    extra: `__rt_divzero:
    MOV  R0, 3          ; SYS 3 = write
    MOV  R1, __rt_divmsg
    MOV  R2, -1         ; 길이 -1 = 0을 만날 때까지
    SYS
    MOV  R0, 0          ; exit
    MOV  R1, -2         ; 종료 코드 -2 = 0으로 나눔
    SYS
__rt_divmsg: .str "\\n*** division by zero\\n"
`,
  },
  kernel: {
    origin: 0x0410,
    description: 'DAWN 커널: 부트 ROM이 디스크에서 0x0410으로 읽어 들여 커널 모드로 실행합니다.',
    crt0: `; ─── crt0 (DAWN 커널) ───────────────────────────────
.org 0x0410
.entry __start
.noloc
__start:
    MOV  SP, 0x6000     ; 커널 스택: 0x6000 아래로 자랍니다
    MOV  R0, __end      ; BSS(0으로 시작하는 큰 전역 변수) 영역을 0으로 채웁니다
    MOV  R1, __bss_size
    MOV  R2, 0
@z: TEST R1, R1
    JZ   @go
    ST   [R0], R2
    ADD  R0, 1
    SUB  R1, 1
    JMP  @z
@go:
    MOV  FP, 0
    CALL main
@h: HALT
    JMP  @h
`,
    extra: '',
  },
  none: {
    origin: 0x0410,
    description: '시작 코드 없이 컴파일 결과만 만듭니다.',
    crt0: '.org 0x0410\n',
    extra: '__rt_divzero:\n    HALT\n',
  },
};
