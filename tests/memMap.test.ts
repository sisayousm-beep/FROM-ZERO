import { describe, expect, it } from 'vitest';
import { DawnVM, system } from './os-helpers';
import { SymbolIndex, memoryRegions, parseAddress, parseValue, regionAt, searchMemory } from '../src/app/lib/memMap';
import { MEM } from '../src/core/isa/isa';

describe('memory map of the running DAWN system', () => {
  const sys = system();
  const vm = new DawnVM();
  vm.boot();
  const m = vm.m;
  const kernelSyms = new Map([...sys.kernel.asmResult!.symbols]);
  const sh = sys.programs.get('sh')!;
  const progSyms = new Map([...sh.build.asmResult!.symbols]);
  const regions = memoryRegions({ mem: m.mem, usp: m.regs().usp, ksp: m.regs().ksp, kernelSyms, progSyms, progName: '/bin/sh' });

  it('regions cover all 65,536 words without gaps or overlaps', () => {
    let at = 0;
    for (const r of regions) {
      expect(r.start, r.name).toBe(at);
      expect(r.end).toBeGreaterThan(r.start);
      at = r.end;
    }
    expect(at).toBe(0x10000);
    console.log(regions.map((r) => `${r.start.toString(16).padStart(4, '0')}-${(r.end - 1).toString(16).padStart(4, '0')} ${r.name}`).join('\n'));
  });

  it('live boundaries come from the machine: kernel heap, user program, stacks', () => {
    const kernel = regionAt(regions, sys.kernel.asmResult!.symbols.get('main')!)!;
    expect(kernel.kind).toBe('code');
    const ustack = regions.find((r) => r.name === '사용자 스택 (쓰는 중)')!;
    expect(ustack.end).toBe(MEM.USER_STACK_TOP);
    expect(ustack.start).toBe(m.regs().usp);
    const prog = regions.find((r) => r.name.startsWith('사용자 프로그램'))!;
    expect(prog.start).toBe(MEM.USER_START);
    expect(prog.end).toBe(sh.build.asmResult!.symbols.get('__end'));
    // 사용자 힙의 끝은 커널 변수 user_brk의 값
    const heap = regions.find((r) => r.name === '사용자 힙 (쓰는 중)');
    const ubrk = m.mem[kernelSyms.get('user_brk')!];
    if (heap) expect(heap.end).toBe(ubrk);
    expect(regionAt(regions, 0xf000)!.name).toBe('글자 화면');
  });

  it('symbols resolve exact and nearby addresses', () => {
    const idx = new SymbolIndex([
      { syms: [...sys.romAsm.symbols].filter(([n]) => sys.romAsm.labels.has(n)), lo: 0, hi: MEM.ROM_END },
      { syms: [...kernelSyms], lo: MEM.KERNEL_START, hi: MEM.USER_START },
      { syms: [...progSyms], lo: MEM.USER_START, hi: MEM.USER_STACK_TOP },
    ]);
    const kmain = kernelSyms.get('main')!;
    expect(idx.at(kmain)).toBe('main');
    expect(idx.near(kmain + 3)).toEqual({ name: 'main', off: 3 });
    expect(parseAddress('main', idx)).toBe(kmain);
    expect(parseAddress('0xF000')).toBe(0xf000);
    expect(parseAddress('F000')).toBe(0xf000);
    expect(parseAddress('-1')).toBe(0xffff);
    // 벡터 표(0400–040F)는 어느 이미지에도 속하지 않는다: 부트 ROM의 마지막 기호를 끌어오지 않는다
    expect(idx.near(0x0405)).toBeNull();
    // 컴파일러가 만든 이름은 남기고, 크기·경계를 적은 기호는 뺀다
    expect(idx.at(MEM.USER_START)).toBe('__header');
    expect(idx.byName.has('__end')).toBe(false);
    // 값 입력: 숫자만 있으면 10진, 글자는 위 8비트를 지킨다
    expect(parseValue('1234')).toBe(1234);
    expect(parseValue('0x1F41')).toBe(0x1f41);
    expect(parseValue('0b101')).toBe(5);
    expect(parseValue("'Z'", 0x0f44)).toBe(0x0f5a);
    expect(parseValue('-1')).toBe(0xffff);
    expect(parseValue('nonsense!')).toBeNull();
  });

  it('search finds the shell prompt text on the screen and a word value', () => {
    // 글자 화면에서 낱말의 아래 8비트가 글자
    const r = searchMemory(m.mem, '"DAWN"');
    expect(r!.hits.length).toBeGreaterThan(0);
    const v = searchMemory(m.mem, '0x' + m.mem[0x0410].toString(16));
    expect(v!.hits).toContain(0x0410);
  });
});
