/**
 * CPU 관측실의 짧은 ZASM 프로그램들, 그리고 같은 프로그램을 두 실행 모드로 끝까지 돌려
 * 결과를 맞춰 보는 도구.
 *
 * 정밀 모드(MicroCPU)는 마이크로 연산을 한 클록씩 실행하고 계산은 NAND 게이트 ALU로 한다.
 * 고속 모드(FastCPU)는 명령 하나를 한 번에 산술식으로 처리한다. 둘은 같은 Machine 구조와
 * 같은 ISA를 쓰며, 끝난 뒤의 레지스터·메모리·클록 수가 같아야 한다.
 */
import { Machine } from '../../core/machine/machine';
import { FastCPU } from '../../core/cpu/fast';
import { MicroCPU } from '../../core/cpu/micro';
import { MEM } from '../../core/isa/isa';
import { ideCompile, type IdeBuild } from './ideBuild';
import type { IdeFile } from './ideFiles';
import { sharedGateAlu } from './bench';

export interface CpuProgram {
  id: string;
  title: string;
  goal: string;
  text: string;
}

export const CPU_PROGRAMS: CpuProgram[] = [
  {
    id: 'sum10',
    title: '1부터 10까지 더하기',
    goal: '반복문 하나가 클록 단위로 어떻게 흘러가는지 봅니다. CMP는 빼기를 하고 결과는 버린 채 플래그만 남기고, JNZ는 그 플래그를 보고 PC를 바꿉니다. 끝나면 R0 = 55.',
    text: `; 1 + 2 + … + 10 = 55 를 R0에 모읍니다.
.org 0x0410
.entry start

start:  MOV  R0, 0          ; R0 = 합
        MOV  R1, 1          ; R1 = 지금 더할 수
loop:   ADD  R0, R1         ; 합 += 수
        ADD  R1, 1          ; 수 += 1
        CMP  R1, 11         ; 11과 비교 (빼기, 결과는 버림)
        JNZ  loop           ; 같지 않으면 loop로
        HALT                ; R0 = 55
`,
  },
  {
    id: 'copy',
    title: '메모리 복사',
    goal: 'LD와 ST가 MAR(주소)과 MDR(값)을 거쳐 메모리에 닿는 모습을 봅니다. 다섯 낱말 3, 1, 4, 1, 5가 dst로 옮겨집니다.',
    text: `; 메모리의 다섯 낱말을 다른 곳으로 옮깁니다 (LD, ST).
.org 0x0410
.entry start

start:  MOV  R1, src        ; R1 = 읽을 주소
        MOV  R2, dst        ; R2 = 쓸 주소
        MOV  R3, 5          ; R3 = 남은 개수
copy:   LD   R0, [R1]       ; 메모리 → R0
        ST   [R2], R0       ; R0 → 메모리
        ADD  R1, 1
        ADD  R2, 1
        SUB  R3, 1          ; 0이 되면 Z 플래그가 켜짐
        JNZ  copy
        HALT

src:    .word 3, 1, 4, 1, 5
dst:    .word 0, 0, 0, 0, 0
`,
  },
  {
    id: 'call',
    title: '함수 호출과 곱셈',
    goal: 'CALL은 돌아올 주소를 스택에 넣고, RET은 그 주소를 꺼내 PC에 넣습니다. ALU에는 곱셈이 없어서, MUL 하나를 마이크로코드가 "더하기·밀기"를 16번 되풀이해 처리합니다. 끝나면 R0 = 144.',
    text: `; 12 × 12를 함수로 계산합니다 (CALL, RET, PUSH, POP, MUL).
.org 0x0410
.entry start

start:  MOV  R0, 12
        CALL square         ; 돌아올 주소를 스택에 넣고 square로
        HALT                ; R0 = 144

square: PUSH R1             ; R1을 스택에 보관
        MOV  R1, R0
        MUL  R0, R1         ; 곱셈: 마이크로코드가 더하기와 밀기를 16번
        POP  R1             ; R1을 되찾음
        RET                 ; 스택의 주소로 돌아감
`,
  },
  {
    id: 'out',
    title: '글자 내보내기',
    goal: 'OUT은 레지스터의 값을 입출력 포트로 보냅니다. 문자열을 0이 나올 때까지 한 글자씩 읽어 직렬 포트(포트 0)로 내보냅니다.',
    text: `; 문자열을 한 글자씩 직렬 포트로 내보냅니다 (LD, OUT).
SERIAL = 0x00
.org 0x0410
.entry start

start:  MOV  R1, msg        ; R1 = 글자 주소
next:   LD   R0, [R1]       ; 글자 하나 읽기
        CMP  R0, 0          ; 문자열 끝(0)인가?
        JZ   done
        OUT  SERIAL, R0     ; 포트로 내보내기
        ADD  R1, 1
        JMP  next
done:   HALT

msg:    .string "HI!"
`,
  },
];

export function programFile(p: CpuProgram): IdeFile {
  return { id: 'cpu:' + p.id, name: p.id + '.asm', group: 'CPU 관측실', lang: 'zasm', target: 'asm', original: p.text, title: p.title };
}

export function buildProgram(p: CpuProgram, text = p.text): IdeBuild {
  return ideCompile(programFile(p), text);
}

/** IDE의 Bench.loadProgram과 같은 방식으로 프로그램을 새 기계에 싣는다. */
export function loadMachine(b: IdeBuild): Machine {
  const a = b.asm!;
  const m = new Machine(16);
  m.reset();
  for (const [addr, w] of a.memory) {
    if (addr < MEM.ROM_END) m.rom[addr] = w;
    m.mem[addr] = w;
  }
  m.pc = a.entry ?? a.symbols.get('start') ?? a.origin;
  m.r[7] = MEM.USER_STACK_TOP;
  return m;
}

export interface ModeRun {
  mode: 'fast' | 'precise';
  state: string;
  cycles: number;
  instret: number;
  regs: number[];
  pc: number;
  flags: number;
  /** 메모리 64K 낱말 전체의 FNV-1a 해시. */
  memHash: number;
  out: string;
  ms: number;
}

/** 프로그램을 처음부터 HALT까지(또는 클록 한도까지) 한 가지 모드로 실행한다. */
export function runToEnd(b: IdeBuild, mode: 'fast' | 'precise', maxCycles = 5_000_000): ModeRun {
  const m = loadMachine(b);
  const t0 = performance.now();
  if (mode === 'fast') {
    const cpu = new FastCPU(m);
    while (m.state === 'running' && m.cycles < maxCycles) cpu.step(maxCycles);
  } else {
    const cpu = new MicroCPU(m, sharedGateAlu());
    cpu.recording = false;
    cpu.aluTracing = false;
    while (m.state === 'running' && m.cycles < maxCycles) cpu.step();
  }
  const ms = performance.now() - t0;
  let h = 0x811c9dc5;
  for (let i = 0; i < m.mem.length; i++) {
    h ^= m.mem[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return {
    mode,
    state: m.state,
    cycles: m.cycles,
    instret: m.instret,
    regs: Array.from(m.r.slice(0, 8)),
    pc: m.pc,
    flags: m.flags,
    memHash: h,
    out: String.fromCharCode(...m.dev.serialOut),
    ms,
  };
}

export interface ModeCompare {
  fast: ModeRun;
  precise: ModeRun;
  same: { regs: boolean; pc: boolean; flags: boolean; mem: boolean; cycles: boolean; instret: boolean; out: boolean };
  all: boolean;
}

/** Precise-mode budget when the fast run did not halt (about 3 s at gate level). */
const PRECISE_FALLBACK = 200_000;

export function compareModes(b: IdeBuild): ModeCompare {
  const fast = runToEnd(b, 'fast');
  // 정밀 CPU는 같은 프로그램을 정확히 같은 클록 수로 끝내야 한다(차등 테스트가 확인한다).
  // 그래서 고속 CPU가 멈춘 클록 수(+여유)까지만 돌린다: 정상이면 결과가 같고, 어긋나면
  // 수백만 클록을 게이트 수준으로 돌며 화면을 멈추지 않고 곧바로 차이로 드러난다.
  const precise = runToEnd(b, 'precise', fast.state === 'halted' ? fast.cycles + 64 : PRECISE_FALLBACK);
  const same = {
    regs: fast.regs.every((v, i) => v === precise.regs[i]),
    pc: fast.pc === precise.pc,
    flags: fast.flags === precise.flags,
    mem: fast.memHash === precise.memHash,
    cycles: fast.cycles === precise.cycles,
    instret: fast.instret === precise.instret,
    out: fast.out === precise.out,
  };
  return { fast, precise, same, all: Object.values(same).every(Boolean) };
}
