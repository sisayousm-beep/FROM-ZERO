; ═══════════════════════════════════════════════════════════════════
;  FROM ZERO — Z16 부트 ROM (ZASM)
; ═══════════════════════════════════════════════════════════════════
;  전원이 켜지거나 리셋되면 CPU는 주소 0x0000에서 이 코드를 실행합니다.
;  ROM(0x0000–0x03FF)은 쓰기가 막혀 있어 지워지지 않습니다.
;
;    1. 화면을 글자 모드로 켜고 지웁니다
;    2. CPU 식별 번호를 읽고 ALU를 스스로 시험합니다
;    3. RAM 0x0400–0xDFFF를 모두 쓰고 다시 읽어 확인합니다 (끝나면 0으로)
;    4. 디스크 크기를 읽고 0번 블록(부트 블록)의 서명을 확인합니다
;    5. 커널을 디스크에서 0x0410으로 읽고 체크섬을 확인합니다
;    6. 커널의 진입점으로 점프합니다
;
;  화면에 찍히는 숫자는 모두 이 코드가 실제로 측정한 값입니다.
;  ROM은 RAM에 변수를 둘 수밖에 없으므로, 시험하지 않는 빈 공간
;  0xEFA0–0xEFFF(화면 메모리 사이의 틈)를 스택과 변수로 씁니다.
; ═══════════════════════════════════════════════════════════════════

SERIAL      = 0x00
DISK_BLOCK  = 0x18
DISK_CMD    = 0x19
DISK_DATA   = 0x1A
DISK_STATUS = 0x1B
DISK_SIZE   = 0x1D
DISP_MODE   = 0x20
DISP_CURSOR = 0x21
CPUID       = 0x3C

TEXT        = 0xF000        ; 80×25 글자 화면
CUR         = 0xEFA0        ; 변수: 커서 위치 (0..1999)
ATTR        = 0xEFA1        ; 변수: 현재 글자 속성
ERRS        = 0xEFA2        ; 변수: 메모리 오류 수
BOOTBLK     = 0xE000        ; 부트 블록을 잠시 읽어 둘 곳 (그림 화면 메모리)
STACK_TOP   = 0xF000        ; 스택: 0xEFFF부터 아래로

BOOT_MAGIC  = 0xB007
KERNEL_MIN  = 0x0410

.org 0x0000
.entry reset

reset:
    DI
    MOV  SP, STACK_TOP
    MOV  R0, 1
    OUT  DISP_MODE, R0          ; 글자 화면 켜기
    MOV  R0, 0x0F00
    ST   [ATTR], R0
    CALL cls

    MOV  R0, 0x0E00             ; 노란 글자
    ST   [ATTR], R0
    MOV  R1, msg_banner
    CALL puts
    MOV  R0, 0x0700
    ST   [ATTR], R0
    MOV  R1, msg_sub
    CALL puts

; ── CPU 식별과 ALU 자체 시험 ───────────────────────────────────────
    MOV  R1, msg_cpu
    CALL puts
    IN   R0, CPUID
    CALL puthex
    MOV  R1, msg_alu
    CALL puts
    MOV  R4, 0                  ; 통과한 검사 수
    MOV  R0, 0x1234
    ADD  R0, 0x4321
    CMP  R0, 0x5555             ; 덧셈
    JNZ  alu_bad
    ADD  R4, 1
    MOV  R0, 0xFFFF
    ADD  R0, 1                  ; 0이 되고 자리올림(C)이 생겨야 함
    JNZ  alu_bad
    JNC  alu_bad
    ADD  R4, 1
    MOV  R0, 100
    SUB  R0, 142                ; 100 - 142 = -42
    CMP  R0, -42
    JNZ  alu_bad
    CMP  R0, 0                  ; 부호 있는 비교: -42 < 0
    JGE  alu_bad
    CMP  R0, 0                  ; 부호 없는 비교: 0xFFD6 > 0
    JBE  alu_bad
    ADD  R4, 1
    MOV  R0, 0x8001
    SHR  R0, 15                 ; 논리 오른쪽 이동
    CMP  R0, 1
    JNZ  alu_bad
    MOV  R0, 0x8000
    SAR  R0, 15                 ; 산술 오른쪽 이동: 부호 비트 복사
    CMP  R0, 0xFFFF
    JNZ  alu_bad
    ADD  R4, 1
    MOV  R0, 0x0F0F
    XOR  R0, 0xFF00
    AND  R0, 0xF0F0
    OR   R0, 0x0001
    CMP  R0, 0xF001
    JNZ  alu_bad
    ADD  R4, 1
    MOV  R0, 6
    MUL  R0, 7
    CMP  R0, 42
    JNZ  alu_bad
    ADD  R4, 1
    MOV  R0, R4
    CALL putdec
    MOV  R1, msg_alu_ok
    CALL puts
    JMP  memtest

alu_bad:
    MOV  R0, R4
    CALL putdec
    MOV  R1, msg_alu_bad
    CALL puts
    JMP  stop

; ── 메모리 시험 ───────────────────────────────────────────────────
; 1차: 모든 워드에 (주소 XOR 0xA5A5)를 씁니다.
; 2차: 읽어서 비교하고 0을 씁니다. 1K 워드마다 진행 상황을 표시합니다.
memtest:
    MOV  R1, msg_mem
    CALL puts
    MOV  R2, 0x0400
@w: MOV  R3, R2
    XOR  R3, 0xA5A5
    ST   [R2], R3
    ADD  R2, 1
    CMP  R2, 0xE000
    JNZ  @w
    MOV  R0, 0
    ST   [ERRS], R0
    MOV  R2, 0x0400
@blk:
    MOV  R5, 1024               ; 한 블록 = 1K 워드
@v: LD   R3, [R2]
    MOV  R0, R2
    XOR  R0, 0xA5A5
    CMP  R3, R0
    JZ   @same
    LD   R0, [ERRS]
    ADD  R0, 1
    ST   [ERRS], R0
@same:
    MOV  R0, 0
    ST   [R2], R0
    ADD  R2, 1
    SUB  R5, 1
    JNZ  @v
    ; 진행 표시: 커서를 줄 처음 + 13칸으로 되돌려 지금까지의 K 수를 씁니다
    LD   R0, [CUR]
    PUSH R0
    MOV  R0, R2
    SUB  R0, 0x0400
    SHR  R0, 10
    CALL putdec
    MOV  R0, 'K'
    CALL putc
    POP  R0
    ST   [CUR], R0
    CMP  R2, 0xE000
    JNZ  @blk
    MOV  R0, R2                 ; 시험한 양 = (끝 - 시작) / 1024 K워드
    SUB  R0, 0x0400
    SHR  R0, 10
    CALL putdec
    MOV  R1, msg_mem_words
    CALL puts
    LD   R0, [ERRS]
    TEST R0, R0
    JNZ  @bad
    MOV  R1, msg_ok
    CALL puts
    JMP  disk
@bad:
    CALL putdec
    MOV  R1, msg_mem_bad
    CALL puts
    JMP  stop

; ── 디스크 ────────────────────────────────────────────────────────
disk:
    MOV  R1, msg_disk
    CALL puts
    IN   R0, DISK_SIZE
    TEST R0, R0
    JZ   nodisk
    CALL putdec
    MOV  R1, msg_blocks
    CALL puts
    MOV  R0, 0                  ; 0번 블록 = 부트 블록
    MOV  R1, BOOTBLK
    CALL read_block
    LD   R0, [BOOTBLK]
    CMP  R0, BOOT_MAGIC
    JNZ  nodisk
    MOV  R1, msg_label          ; 볼륨 이름 (부트 블록 6..13번 워드)
    CALL puts
    MOV  R2, BOOTBLK + 6
    MOV  R3, 8
@lbl:
    LD   R0, [R2]
    CALL putc
    ADD  R2, 1
    SUB  R3, 1
    JNZ  @lbl
    MOV  R0, 10
    CALL putc

; ── 커널 읽기 ─────────────────────────────────────────────────────
; 부트 블록: [1] 시작 블록 [2] 크기(워드) [3] 적재 주소 [4] 진입점 [5] 체크섬
    MOV  R1, msg_kernel
    CALL puts
    LD   R3, [BOOTBLK + 3]      ; 적재 주소
    CMP  R3, KERNEL_MIN
    JB   badkernel              ; ROM이나 벡터 표 위에는 적재할 수 없음
    LD   R4, [BOOTBLK + 2]      ; 크기
    TEST R4, R4
    JZ   badkernel
    LD   R5, [BOOTBLK + 1]      ; 시작 블록
@load:
    MOV  R0, R5
    MOV  R1, R3
    PUSH R3
    PUSH R4
    PUSH R5
    CALL read_block
    POP  R5
    POP  R4
    POP  R3
    MOV  R0, R5                 ; 4블록(1024워드)마다 점 하나
    AND  R0, 3
    CMP  R0, 1
    JNZ  @nodot
    MOV  R0, '.'
    CALL putc
@nodot:
    ADD  R5, 1
    ADD  R3, 256
    CMP  R4, 256
    JBE  @loaded
    SUB  R4, 256
    JMP  @load
@loaded:
    ; 체크섬: 적재한 모든 워드의 합 (16비트)
    LD   R2, [BOOTBLK + 3]
    LD   R4, [BOOTBLK + 2]
    MOV  R5, 0
@sum:
    LD   R0, [R2]
    ADD  R5, R0
    ADD  R2, 1
    SUB  R4, 1
    JNZ  @sum
    MOV  R0, 32
    CALL putc
    LD   R0, [BOOTBLK + 2]
    CALL putdec
    MOV  R1, msg_words_at
    CALL puts
    LD   R0, [BOOTBLK + 3]
    CALL puthex
    MOV  R1, msg_sum
    CALL puts
    MOV  R0, R5
    CALL puthex
    LD   R0, [BOOTBLK + 5]
    CMP  R0, R5
    JNZ  badsum
    MOV  R1, msg_sum_ok
    CALL puts
    MOV  R1, msg_jump
    CALL puts
    LD   R0, [BOOTBLK + 4]
    CALL puthex
    MOV  R0, 10
    CALL putc
    ; 부트 블록 사본을 지웁니다 (그림 화면 메모리에 빌려 썼으므로)
    LD   R5, [BOOTBLK + 4]      ; 진입점은 레지스터에 남겨 둡니다
    MOV  R2, BOOTBLK
    MOV  R3, 256
    MOV  R0, 0
@clr:
    ST   [R2], R0
    ADD  R2, 1
    SUB  R3, 1
    JNZ  @clr
    MOV  SP, 0x6000             ; 커널 스택
    JMP  R5                     ; ─── 커널로! ───

badsum:
    MOV  R1, msg_sum_bad
    CALL puts
    JMP  stop
badkernel:
    MOV  R1, msg_kernel_bad
    CALL puts
    JMP  stop
nodisk:
    MOV  R1, msg_nodisk
    CALL puts
stop:
    MOV  R1, msg_halt
    CALL puts
@h: HALT
    JMP  @h

; ── 서브루틴 ──────────────────────────────────────────────────────

; read_block: R0 = 블록 번호, R1 = 넣을 주소. 256워드를 읽습니다. R0–R3 사용.
read_block:
    OUT  DISK_BLOCK, R0
    MOV  R0, 1
    OUT  DISK_CMD, R0           ; 읽기 명령 (데이터 위치는 0으로)
    MOV  R3, 256
@r: IN   R2, DISK_DATA          ; 자동으로 다음 워드로 넘어감
    ST   [R1], R2
    ADD  R1, 1
    SUB  R3, 1
    JNZ  @r
    RET

; cls: 화면 전체를 현재 속성의 빈칸으로 채우고 커서를 처음으로
cls:
    MOV  R2, TEXT
    LD   R0, [ATTR]
    OR   R0, 32
    MOV  R3, 2000
@c: ST   [R2], R0
    ADD  R2, 1
    SUB  R3, 1
    JNZ  @c
    MOV  R0, 0
    ST   [CUR], R0
    OUT  DISP_CURSOR, R0
    RET

; putc: R0 = 글자. 화면과 직렬 포트에 씁니다. R0만 바뀝니다.
putc:
    PUSH R1
    PUSH R2
    OUT  SERIAL, R0
    LD   R1, [CUR]
    CMP  R0, 10                 ; 줄바꿈
    JNZ  @plain
    ; 다음 줄의 처음: CUR = (CUR / 80 + 1) * 80
    MOV  R2, 0
@div:
    CMP  R1, 80
    JB   @divd
    SUB  R1, 80
    ADD  R2, 1
    JMP  @div
@divd:
    ADD  R2, 1
    MUL  R2, 80
    MOV  R1, R2
    JMP  @store
@plain:
    LD   R2, [ATTR]
    OR   R2, R0
    ST   [R1 + TEXT], R2
    ADD  R1, 1
@store:
    CMP  R1, 2000
    JB   @fits
    MOV  R1, 1920               ; 화면 끝: 마지막 줄에서 계속 (부트 ROM은 25줄을 넘지 않음)
@fits:
    ST   [CUR], R1
    OUT  DISP_CURSOR, R1
    POP  R2
    POP  R1
    RET

; puts: R1 = 0으로 끝나는 문자열의 주소
puts:
    PUSH R0
@p: LD   R0, [R1]
    TEST R0, R0
    JZ   @e
    CALL putc
    ADD  R1, 1
    JMP  @p
@e: POP  R0
    RET

; puthex: R0를 16진수 네 자리로
puthex:
    PUSH R1
    PUSH R2
    PUSH R3
    MOV  R2, R0
    MOV  R3, 4
@h: MOV  R0, R2
    SHR  R0, 12
    LD   R0, [R0 + hexdigits]
    CALL putc
    SHL  R2, 4
    SUB  R3, 1
    JNZ  @h
    POP  R3
    POP  R2
    POP  R1
    RET

; putdec: R0를 부호 없는 10진수로 (앞의 0은 생략)
putdec:
    PUSH R1
    PUSH R2
    PUSH R3
    PUSH R4
    MOV  R2, R0
    MOV  R3, powers
    MOV  R4, 0                  ; 0이 아닌 숫자를 찍었는가
@digit:
    LD   R1, [R3]
    TEST R1, R1
    JZ   @done
    MOV  R0, '0'
@sub:
    CMP  R2, R1
    JB   @emit
    SUB  R2, R1
    ADD  R0, 1
    JMP  @sub
@emit:
    CMP  R1, 1
    JZ   @force
    CMP  R0, '0'
    JNZ  @force
    TEST R4, R4
    JZ   @skip
@force:
    MOV  R4, 1
    CALL putc
@skip:
    ADD  R3, 1
    JMP  @digit
@done:
    POP  R4
    POP  R3
    POP  R2
    POP  R1
    RET

powers:    .word 10000, 1000, 100, 10, 1, 0
hexdigits: .ascii "0123456789ABCDEF"

msg_banner:     .str "FROM ZERO  Z16 BOOT ROM 1.0\n"
msg_sub:        .str "From a single bit to an entire world.\n\n"
msg_cpu:        .str "CPU    Z16, ID "
msg_alu:        .str "\nALU    SELF-TEST "
msg_alu_ok:     .str "/6 OK\n"
msg_alu_bad:    .str "/6 FAILED\n"
msg_mem:        .str "MEMORY "
msg_mem_words:  .str "K WORDS (0400-DFFF) "
msg_mem_bad:    .str " ERRORS\n"
msg_ok:         .str "OK\n"
msg_disk:       .str "DISK   "
msg_blocks:     .str " BLOCKS x 256 WORDS\n"
msg_label:      .str "VOLUME "
msg_kernel:     .str "KERNEL "
msg_words_at:   .str " WORDS AT "
msg_sum:        .str "\n       CHECKSUM "
msg_sum_ok:     .str " OK\n"
msg_jump:       .str "JUMP   "
msg_sum_bad:    .str " MISMATCH\n"
msg_kernel_bad: .str "BAD BOOT BLOCK\n"
msg_nodisk:     .str "NO BOOTABLE DISK\n"
msg_halt:       .str "SYSTEM HALTED\n"
