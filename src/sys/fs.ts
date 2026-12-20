/**
 * DawnFS — the on-disk format of the DAWN operating system, implemented on
 * the host side (TypeScript). The kernel has its own implementation in SEED
 * (src/sys/kernel/fs.sd); both read and write the same format, and tests
 * check that each can read what the other wrote.
 *
 *   block 0        boot block: [0] 0xB007 [1] kernel start block [2] kernel words
 *                  [3] load address [4] entry [5] checksum [6..13] volume label
 *                  [14] superblock block
 *   blocks 1–63    kernel image
 *   block 64       superblock: [0] 0xDA75 [1] version [2] total blocks [3] FAT start
 *                  [4] FAT blocks [5] root directory block [6] first data block
 *   blocks 65–72   FAT: one word per block — 0 free, 0xFFFF end of chain,
 *                  0xFFFE reserved, otherwise the next block of the file
 *   blocks 73…     data (directories and files)
 *
 * A directory is a chain of blocks holding 16-word entries:
 *   [0..11] name (one character per word, 0-padded)   [12] type (0 free, 1 file, 2 dir)
 *   [13] size in words   [14] first block (0 = empty)   [15] change stamp
 * Text files store one character per word, like SEED strings.
 */
export const BLOCK = 256;
export const BOOT_MAGIC = 0xb007;
export const FS_MAGIC = 0xda75;
export const SUPER_BLOCK = 64;
export const FAT_START = 65;
export const KERNEL_START = 1;
export const KERNEL_MAX_BLOCKS = SUPER_BLOCK - KERNEL_START;
export const ENTRY_WORDS = 16;
export const NAME_LEN = 12;
export const FAT_FREE = 0;
export const FAT_END = 0xffff;
export const FAT_RESERVED = 0xfffe;
export const T_FILE = 1;
export const T_DIR = 2;

export interface DirEntry {
  name: string;
  type: number;
  size: number;
  first: number;
  stamp: number;
  /** Where the entry lives (for updates). */
  block: number;
  slot: number;
}

export class FsError extends Error {}

export class DawnFS {
  readonly blocks: number;
  readonly fatBlocks: number;
  readonly dataStart: number;
  readonly root: number;
  stamp = 1;

  constructor(readonly disk: Uint16Array) {
    this.blocks = disk.length / BLOCK;
    this.fatBlocks = Math.ceil(this.blocks / BLOCK);
    this.dataStart = FAT_START + this.fatBlocks;
    this.root = this.dataStart;
  }

  static format(blocks = 2048, label = 'FROMZERO'): DawnFS {
    const disk = new Uint16Array(blocks * BLOCK);
    const fs = new DawnFS(disk);
    const sb = SUPER_BLOCK * BLOCK;
    disk[sb] = FS_MAGIC;
    disk[sb + 1] = 1;
    disk[sb + 2] = blocks;
    disk[sb + 3] = FAT_START;
    disk[sb + 4] = fs.fatBlocks;
    disk[sb + 5] = fs.root;
    disk[sb + 6] = fs.dataStart;
    for (let b = 0; b < fs.dataStart; b++) fs.setFat(b, FAT_RESERVED);
    fs.setFat(fs.root, FAT_END);
    fs.writeEntry(fs.root, 0, { name: '.', type: T_DIR, size: 0, first: fs.root, stamp: 0 });
    fs.writeEntry(fs.root, 1, { name: '..', type: T_DIR, size: 0, first: fs.root, stamp: 0 });
    const boot = 0;
    disk[boot] = BOOT_MAGIC;
    disk[boot + 14] = SUPER_BLOCK;
    for (let i = 0; i < 8; i++) disk[boot + 6 + i] = (label.charCodeAt(i) || 32) & 0xffff;
    return fs;
  }

  // ── boot block / kernel ──
  installKernel(image: ArrayLike<number>, loadAddr: number, entry: number): void {
    if (image.length > KERNEL_MAX_BLOCKS * BLOCK) throw new FsError(`kernel too large: ${image.length} words`);
    let sum = 0;
    for (let i = 0; i < image.length; i++) {
      this.disk[KERNEL_START * BLOCK + i] = image[i];
      sum = (sum + image[i]) & 0xffff;
    }
    const d = this.disk;
    d[1] = KERNEL_START;
    d[2] = image.length;
    d[3] = loadAddr;
    d[4] = entry;
    d[5] = sum;
  }

  // ── FAT ──
  fat(b: number): number {
    return this.disk[FAT_START * BLOCK + b];
  }
  setFat(b: number, v: number): void {
    this.disk[FAT_START * BLOCK + b] = v;
  }
  freeBlocks(): number {
    let n = 0;
    for (let b = this.dataStart; b < this.blocks; b++) if (this.fat(b) === FAT_FREE) n++;
    return n;
  }
  alloc(): number {
    for (let b = this.dataStart; b < this.blocks; b++) {
      if (this.fat(b) === FAT_FREE) {
        this.setFat(b, FAT_END);
        this.disk.fill(0, b * BLOCK, (b + 1) * BLOCK);
        return b;
      }
    }
    throw new FsError('disk full');
  }
  freeChain(first: number): void {
    let b = first;
    let guard = 0;
    while (b && b !== FAT_END && guard++ < this.blocks) {
      const next = this.fat(b);
      this.setFat(b, FAT_FREE);
      b = next;
    }
  }
  chain(first: number): number[] {
    const out: number[] = [];
    let b = first;
    while (b && b !== FAT_END && out.length < this.blocks) {
      out.push(b);
      b = this.fat(b);
    }
    return out;
  }

  // ── directory entries ──
  readEntry(block: number, slot: number): DirEntry {
    const base = block * BLOCK + slot * ENTRY_WORDS;
    const d = this.disk;
    let name = '';
    for (let i = 0; i < NAME_LEN && d[base + i]; i++) name += String.fromCharCode(d[base + i]);
    return { name, type: d[base + 12], size: d[base + 13], first: d[base + 14], stamp: d[base + 15], block, slot };
  }
  writeEntry(block: number, slot: number, e: Omit<DirEntry, 'block' | 'slot'>): void {
    const base = block * BLOCK + slot * ENTRY_WORDS;
    const d = this.disk;
    for (let i = 0; i < NAME_LEN; i++) d[base + i] = i < e.name.length ? e.name.charCodeAt(i) & 0xffff : 0;
    d[base + 12] = e.type;
    d[base + 13] = e.size;
    d[base + 14] = e.first;
    d[base + 15] = e.stamp;
  }
  entries(dirFirst: number): DirEntry[] {
    const out: DirEntry[] = [];
    for (const b of this.chain(dirFirst))
      for (let s = 0; s < BLOCK / ENTRY_WORDS; s++) {
        const e = this.readEntry(b, s);
        if (e.type) out.push(e);
      }
    return out;
  }

  static checkName(name: string): void {
    if (!name || name.length > NAME_LEN) throw new FsError(`bad name '${name}' (1–${NAME_LEN} chars)`);
    if (name === '.' || name === '..' || /[\/\s]/.test(name)) throw new FsError(`bad name '${name}'`);
  }

  /** Resolve a path to its directory entry (root has a synthetic entry). */
  lookup(path: string): DirEntry | null {
    const parts = path.split('/').filter((p) => p && p !== '.');
    let cur: DirEntry = { name: '/', type: T_DIR, size: 0, first: this.root, stamp: 0, block: 0, slot: -1 };
    for (const p of parts) {
      if (cur.type !== T_DIR) return null;
      const e = this.entries(cur.first).find((x) => x.name === p);
      if (!e) return null;
      cur = e.name === '..' || e.name === '.' ? { ...e, name: p } : e;
    }
    return cur;
  }

  private parentAndName(path: string): [DirEntry, string] {
    const parts = path.split('/').filter((p) => p && p !== '.');
    const name = parts.pop();
    if (!name) throw new FsError('empty path');
    DawnFS.checkName(name);
    const parent = this.lookup('/' + parts.join('/'));
    if (!parent || parent.type !== T_DIR) throw new FsError(`no such directory for ${path}`);
    return [parent, name];
  }

  private freeSlot(dirFirst: number): [number, number] {
    const blocks = this.chain(dirFirst);
    for (const b of blocks)
      for (let s = 0; s < BLOCK / ENTRY_WORDS; s++) if (!this.disk[b * BLOCK + s * ENTRY_WORDS + 12]) return [b, s];
    const nb = this.alloc();
    this.setFat(blocks[blocks.length - 1], nb);
    return [nb, 0];
  }

  mkdir(path: string): DirEntry {
    const existing = this.lookup(path);
    if (existing) {
      if (existing.type === T_DIR) return existing;
      throw new FsError(`${path} exists`);
    }
    const [parent, name] = this.parentAndName(path);
    const b = this.alloc();
    this.writeEntry(b, 0, { name: '.', type: T_DIR, size: 0, first: b, stamp: 0 });
    this.writeEntry(b, 1, { name: '..', type: T_DIR, size: 0, first: parent.first, stamp: 0 });
    const [eb, es] = this.freeSlot(parent.first);
    const e = { name, type: T_DIR, size: 0, first: b, stamp: this.stamp++ };
    this.writeEntry(eb, es, e);
    return { ...e, block: eb, slot: es };
  }

  writeFile(path: string, data: ArrayLike<number> | string): DirEntry {
    const words = typeof data === 'string' ? Uint16Array.from(data, (c) => c.charCodeAt(0) & 0xffff) : Uint16Array.from(data);
    if (words.length > 0xffff) throw new FsError('file too large');
    let e = this.lookup(path);
    if (e && e.type === T_DIR) throw new FsError(`${path} is a directory`);
    if (e) {
      this.freeChain(e.first);
    } else {
      const [parent, name] = this.parentAndName(path);
      const [eb, es] = this.freeSlot(parent.first);
      e = { name, type: T_FILE, size: 0, first: 0, stamp: 0, block: eb, slot: es };
    }
    let first = 0;
    let prev = 0;
    for (let off = 0; off < words.length; off += BLOCK) {
      const b = this.alloc();
      if (prev) this.setFat(prev, b);
      else first = b;
      this.disk.set(words.subarray(off, Math.min(words.length, off + BLOCK)), b * BLOCK);
      prev = b;
    }
    const ne = { name: e.name, type: T_FILE, size: words.length, first, stamp: this.stamp++ };
    this.writeEntry(e.block, e.slot, ne);
    return { ...ne, block: e.block, slot: e.slot };
  }

  readFile(path: string): Uint16Array | null {
    const e = this.lookup(path);
    if (!e || e.type !== T_FILE) return null;
    const out = new Uint16Array(e.size);
    let off = 0;
    for (const b of this.chain(e.first)) {
      const n = Math.min(BLOCK, e.size - off);
      if (n <= 0) break;
      out.set(this.disk.subarray(b * BLOCK, b * BLOCK + n), off);
      off += n;
    }
    return out;
  }

  readText(path: string): string | null {
    const w = this.readFile(path);
    return w ? String.fromCharCode(...w) : null;
  }

  list(path: string): DirEntry[] {
    const d = this.lookup(path);
    if (!d || d.type !== T_DIR) throw new FsError(`${path}: not a directory`);
    return this.entries(d.first).filter((e) => e.name !== '.' && e.name !== '..');
  }

  remove(path: string): void {
    const e = this.lookup(path);
    if (!e || e.slot < 0) throw new FsError(`${path}: not found`);
    if (e.type === T_DIR && this.list(path).length) throw new FsError(`${path}: directory not empty`);
    this.freeChain(e.first);
    this.disk.fill(0, e.block * BLOCK + e.slot * ENTRY_WORDS, e.block * BLOCK + (e.slot + 1) * ENTRY_WORDS);
  }

  /** Consistency check: every chain is well-formed and no block is used twice. */
  check(): string[] {
    const problems: string[] = [];
    const owner = new Map<number, string>();
    const walk = (dirFirst: number, path: string, depth: number) => {
      if (depth > 16) return;
      for (const b of this.chain(dirFirst)) {
        if (owner.has(b) && owner.get(b) !== path) problems.push(`block ${b} used by ${owner.get(b)} and ${path}`);
        owner.set(b, path);
      }
      for (const e of this.entries(dirFirst)) {
        if (e.name === '.' || e.name === '..') continue;
        const p = `${path === '/' ? '' : path}/${e.name}`;
        if (e.type === T_DIR) walk(e.first, p, depth + 1);
        else {
          const c = this.chain(e.first);
          if (c.length !== Math.ceil(e.size / BLOCK)) problems.push(`${p}: size ${e.size} but ${c.length} blocks`);
          for (const b of c) {
            if (owner.has(b)) problems.push(`block ${b} used by ${owner.get(b)} and ${p}`);
            owner.set(b, p);
          }
        }
      }
    };
    walk(this.root, '/', 0);
    for (let b = this.dataStart; b < this.blocks; b++) {
      const used = this.fat(b) !== FAT_FREE;
      if (used && !owner.has(b)) problems.push(`block ${b} allocated but unreachable`);
      if (!used && owner.has(b)) problems.push(`block ${b} in use by ${owner.get(b)} but marked free`);
    }
    return problems;
  }
}
