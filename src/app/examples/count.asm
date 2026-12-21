; ZASM 어셈블리: 0부터 9까지 직렬 포트와 화면에 출력합니다.
; 기계어와 1:1로 대응하는 명령을 직접 씁니다.

SERIAL = 0x00
TEXT   = 0xF000

.org 0x0410
.entry start

start:  MOV  R0, 0              ; R0 = 세는 수
        MOV  R2, TEXT           ; R2 = 화면 메모리 주소
loop:   MOV  R1, R0
        ADD  R1, '0'            ; 숫자 → 글자 코드
        OUT  SERIAL, R1         ; 직렬 포트로 내보내기
        OR   R1, 0x0F00         ; 글자색 15 (흰색)
        ST   [R2], R1           ; 화면에 쓰기
        ADD  R2, 2
        ADD  R0, 1
        CMP  R0, 10
        JLT  loop               ; R0 < 10 이면 반복
        HALT
