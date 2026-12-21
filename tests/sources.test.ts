// 소스 화면의 자료(src/app/lib/sources.ts): 개요 파싱, 기호 ↔ 소스 연결, 이미지 구성.
// 시스템을 실제로 빌드해 얻은 기호 표로 확인한다.
import { describe, expect, test } from 'vitest';
import { buildSystem, KERNEL_ORIGIN, USER_ORIGIN } from '../src/sys/build';
import {
  composition,
  fileOutline,
  isPublicSymbol,
  itemAtLine,
  makeImage,
  outline,
  placements,
  sourceByPath,
  SOURCE_FILES,
  sourceTotals,
  symbolSource,
  symbolSize,
  type ImageInfo,
} from '../src/app/lib/sources';

const sys = buildSystem();
const pub = (m: Map<string, number>) => [...m].filter(([n]) => !n.includes('@'));
const images = new Map<string, ImageInfo>();
images.set('rom', makeImage('rom', 'ROM', 0, sys.romAsm.size, pub(sys.romAsm.symbols).filter(([n]) => sys.romAsm.labels.has(n)), sys.romAsm.size));
images.set('kernel', makeImage('kernel', 'kernel', KERNEL_ORIGIN, sys.kernelImage.length, pub(sys.kernel.asmResult!.symbols)));
for (const [name, p] of sys.programs) images.set(name, makeImage(name, name, USER_ORIGIN, p.image.length, pub(p.build.asmResult!.symbols)));

describe('source list', () => {
  test('every system source and the compiler runtime is listed once', () => {
    const paths = SOURCE_FILES.map((f) => f.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const p of ['boot/bootrom.asm', 'kernel/kernel.sd', 'kernel/console.sd', 'kernel/fs.sd', 'lib/std.sd', 'lib/gfx.sd', 'bin/sh.sd', 'bin/serpent.sd', 'bin/bricks.sd', 'runtime/div.asm', 'runtime/crt0_dawn.asm'])
      expect(paths).toContain(p);
    const t = sourceTotals();
    expect(t.lines).toBe(t.seed + t.zasm);
    expect(t.lines).toBeGreaterThan(5000);
  });

  test('outline reads SEED and ZASM declarations with their line ranges', () => {
    const o = outline('import gfx;\nconst W = 58; // width\nlet grid: [int; 1160];\nlet n: int = 0;\n\nfn f(a: int) -> int {\n    return a;\n}\ninterrupt fn tick() {\n}\n', 'seed');
    expect(o.map((i) => `${i.kind}:${i.name}:${i.line}-${i.end}`)).toEqual([
      'import:gfx:1-1',
      'const:W:2-2',
      'let:grid:3-3',
      'let:n:4-4',
      'fn:f:6-8',
      'fn:tick:9-10',
    ]);
    expect(o[1].detail).toBe('58');
    expect(o[2].detail).toBe('[int; 1160]');
    expect(o[3].detail).toBe('int = 0');
    expect(o[4].detail).toBe('(a: int) -> int');
    expect(o[5].detail).toBe('interrupt ()');
    expect(itemAtLine(o, 7)?.name).toBe('f');

    const a = outline('PORT = 0x18 ; disk\n.org 0\nstart:\n    MOV R0, 1 ; one\n@l: JMP @l\n\nmsg: .str "a;b"\n', 'zasm');
    expect(a.map((i) => `${i.kind}:${i.name}:${i.line}-${i.end}`)).toEqual(['equ:PORT:1-1', 'label:start:3-5', 'label:msg:7-7']);
    expect(a[2].detail).toBe('.str "a;b"');
  });
});

describe('symbols ↔ sources', () => {
  test('every public symbol of every image is defined in a listed source (string constants aside)', () => {
    for (const [id, img] of images) {
      const owned = new Set<string>();
      for (const f of SOURCE_FILES) if (f.images.includes(id)) for (const it of fileOutline(f)) owned.add(it.name);
      const orphans = img.sorted.map(([n]) => n).filter((n) => !owned.has(n) && !owned.has(n.replace(/^_/, '')) && !/^__str\d+$/.test(n));
      expect(orphans, id).toEqual([]);
    }
  });

  test('composition covers each image exactly: code + data = image words, then BSS', () => {
    for (const [id, img] of images) {
      const segs = composition(img);
      let code = 0;
      let data = 0;
      let bss = 0;
      let at = img.origin;
      for (const s of segs) {
        expect(s.from, id).toBe(at); // 빈틈도 겹침도 없다
        at = s.to;
        if (s.kind === 'code') code += s.to - s.from;
        else if (s.kind === 'bss') bss += s.to - s.from;
        else data += s.to - s.from;
        expect(s.key, id).not.toBe('other');
      }
      expect(at, id).toBe(img.end);
      expect(code + data, id).toBe(img.words);
      expect(bss, id).toBe(img.end - img.origin - img.words);
    }
  });

  test('a function’s address and size agree with the assembler', () => {
    const serpent = sourceByPath('bin/serpent.sd')!;
    const main = fileOutline(serpent).find((i) => i.name === 'main')!;
    const [p] = placements(main, serpent, images);
    const asm = sys.programs.get('serpent')!.build.asmResult!;
    expect(p.addr).toBe(asm.symbols.get('main'));
    expect(p.words).toBe(symbolSize(images.get('serpent')!, 'main'));
    // main의 마지막 명령(RET)은 크기 안쪽, 다음 기호는 크기 바로 뒤에서 시작한다
    const after = images.get('serpent')!.sorted.find(([, a]) => a > p.addr)!;
    expect(after[1]).toBe(p.addr + p.words);

    // 라이브러리 함수는 쓰는 이미지에만 들어간다 (쓰지 않는 함수는 컴파일러가 뺀다)
    const std = sourceByPath('lib/std.sd')!;
    const strlen = fileOutline(std).find((i) => i.name === 'strlen')!;
    const where = placements(strlen, std, images).map((x) => x.image);
    expect(where).toContain('sh');
    for (const w of where) expect(images.get(w)!.bySym.has('strlen')).toBe(true);
    for (const [id, img] of images) if (std.images.includes(id) && !where.includes(id)) expect(img.bySym.has('strlen')).toBe(false);
  });

  test('memory-explorer links resolve: image + symbol → file and item', () => {
    expect(symbolSource('kernel', 'irq_kbd')?.file.path).toBe('kernel/console.sd');
    expect(symbolSource('kernel', 'main')?.file.path).toBe('kernel/kernel.sd');
    expect(symbolSource('kernel', '__sys_entry')?.item.kind).toBe('label');
    expect(symbolSource('kernel', '__udiv')?.file.path).toBe('runtime/div.asm');
    expect(symbolSource('serpent', '__start_code')?.file.path).toBe('runtime/crt0_dawn.asm');
    expect(symbolSource('serpent', 'put_cell')?.file.path).toBe('lib/gfx.sd');
    expect(symbolSource('rom', 'memtest')?.file.path).toBe('boot/bootrom.asm');
    expect(symbolSource('kernel', 'serpent_only_name')).toBeNull();
    expect(isPublicSymbol('__end')).toBe(false);
    expect(isPublicSymbol('main@loop')).toBe(false);
  });
});
