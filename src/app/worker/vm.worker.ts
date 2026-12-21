/// <reference lib="webworker" />
/**
 * The virtual computer, running in a Web Worker so the page stays responsive.
 *
 *  - builds the whole system from source (boot ROM, kernel, programs),
 *  - restores the disk from IndexedDB (or migrates /home onto a new build),
 *  - runs the Z16 paced to a target clock (8 MHz by default) with the fast
 *    executor, or cycle by cycle with the precise executor (gate-level ALU),
 *  - posts the video memory, registers and measured statistics ~60×/s,
 *  - writes changed disks back to IndexedDB, at a moment when the CPU is
 *    waiting (WAIT) so that no file-system update is half done.
 */
import { buildSystem, type SystemImage } from '../../sys/build';
import { DawnFS, T_DIR } from '../../sys/fs';
import { Machine } from '../../core/machine/machine';
import { FastCPU } from '../../core/cpu/fast';
import { MicroCPU } from '../../core/cpu/micro';
import { MEM } from '../../core/isa/isa';
import type { Frame, FromWorker, KernelView, ToWorker, VmStats, DirListing, SnapshotData } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

const post = (msg: FromWorker, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

// ─────────────────────────── IndexedDB ───────────────────────────
const DB_NAME = 'from-zero';
const STORE = 'kv';
const DISK_KEY = 'disk-v1';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function dbGet<T>(key: string): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const r = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
    r.onsuccess = () => resolve(r.result as T | undefined);
    r.onerror = () => reject(r.error);
  });
}
async function dbPut(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

interface StoredDisk {
  buildId: string;
  blocks: number;
  disk: ArrayBuffer;
  savedAt: number;
}

// ─────────────────────────── state ───────────────────────────
let sys: SystemImage | null = null;
let buildId = '';
let m: Machine | null = null;
let fast: FastCPU | null = null;
let micro: MicroCPU | null = null;
let powered = false;
let paused = false;
let precise = false;
let hz = 8_000_000;
let framesOn = true;
let watch: { addr: number; count: number; follow: 'pc' | 'sp' | null } = { addr: 0x6000, count: 64, follow: null };
let typeQueue: number[] = [];
let persist = true;
let needSave = false;
let lastSave = 0;
let saving = false;
/** Blocks the save in progress is writing (they have left dirtyBlocks already). */
let savingBlocks = 0;
/** When the oldest unsaved change was made (0 = nothing unsaved). */
let dirtySince = 0;
let ksym: Map<string, number> = new Map();

// statistics (measured, not estimated)
let credit = 0;
let lastT = 0;
let busyMs = 0;
let statT0 = 0;
let statCycles0 = 0;
let statInstr0 = 0;
let statIdle0 = 0;
let statFrames = 0;
const stats: VmStats = {
  window: 0, cycles: 0, instret: 0, cyclesPerSec: 0, execPerSec: 0, instrPerSec: 0, framesPerSec: 0, load: 0, busy: 0,
  diskReads: 0, diskWrites: 0, keyEvents: 0, kbdBuffered: 0, tones: 0, timerTicks: 0,
};
let frameSeq = 0;
let lastFrame = 0;
let forceVideo = true;

function hashWords(h: number, words: ArrayLike<number>): number {
  for (let i = 0; i < words.length; i++) {
    h ^= words[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

function readStr(addr: number | undefined, max = 64): string {
  if (!m || addr === undefined) return '';
  let s = '';
  for (let i = 0; i < max; i++) {
    const c = m.mem[(addr + i) & 0xffff] & 0xff;
    if (!c) break;
    s += String.fromCharCode(c);
  }
  return s;
}

function kernelView(): KernelView {
  const rd = (name: string) => {
    const a = ksym.get(name);
    return a === undefined || !m ? 0 : m.mem[a];
  };
  // The kernel is only in memory once the boot ROM has loaded it.
  const loaded = !!m && m.pc >= MEM.ROM_END;
  let userMem: KernelView['userMem'] = null;
  if (m && loaded && rd('user_running') !== 0 && m.mem[MEM.USER_START] === 0x5a50) {
    // the executable header the kernel loaded with the program: 'ZP', size, entry, BSS size
    const image = m.mem[MEM.USER_START + 1];
    const bss = m.mem[MEM.USER_START + 3];
    const end = MEM.USER_START + image + bss;
    const brk = rd('user_brk');
    const usp = m.usp;
    userMem = {
      image,
      bss,
      heap: brk >= end && brk < MEM.USER_STACK_TOP ? brk - end : 0,
      stack: usp > MEM.USER_START && usp <= MEM.USER_STACK_TOP ? MEM.USER_STACK_TOP - usp : 0,
    };
  }
  return {
    userMem,
    prog: loaded ? readStr(ksym.get('prog_path')) : '',
    userRunning: loaded && rd('user_running') !== 0,
    syscalls: loaded ? rd('syscall_count') : 0,
    programsRun: loaded ? rd('programs_run') : 0,
    faults: loaded ? rd('fault_count') : 0,
    depth: loaded ? rd('stack_depth') : 0,
    ticks: m ? m.dev.ticks : 0,
  };
}

// ─────────────────────────── disk ───────────────────────────
function copyTree(from: DawnFS, to: DawnFS, path: string, onlyMissing: boolean, log: string[]): void {
  for (const e of from.list(path)) {
    const p = (path === '/' ? '' : path) + '/' + e.name;
    const exists = to.lookup(p);
    if (e.type === T_DIR) {
      if (!exists) to.mkdir(p);
      copyTree(from, to, p, onlyMissing, log);
    } else {
      if (exists && onlyMissing) continue;
      const data = from.readFile(p);
      if (data) {
        to.writeFile(p, data);
        log.push(p);
      }
    }
  }
}

type LoadedDisk = { disk: Uint16Array; mode: 'fresh' | 'restored' | 'migrated' | 'memory'; note: string };

/**
 * Every save writes the whole disk under one key, so two tabs saving in turn
 * would each erase what the other had changed. The tab whose worker holds this
 * lock keeps the stored disk until it closes; another tab gets a copy that
 * lives in memory only. The wait covers a reload, where the old page's worker
 * may not have ended yet when the new one asks.
 */
const DISK_LOCK = 'from-zero-disk';
function takeDiskLock(waitMs: number): Promise<boolean> {
  const locks = (self.navigator as WorkerNavigator & { locks?: LockManager }).locks;
  if (!locks) return Promise.resolve(true);
  return new Promise((resolve) => {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), waitMs);
    locks
      .request(DISK_LOCK, { signal: ac.signal }, () => {
        clearTimeout(timer);
        resolve(true);
        return new Promise<never>(() => {}); // held until this worker ends
      })
      .catch(() => resolve(false));
  });
}

async function loadDisk(): Promise<LoadedDisk> {
  const owner = await takeDiskLock(2500);
  const d = await readStoredDisk();
  if (owner || d.mode === 'memory') return d;
  persist = false;
  needSave = false;
  return { disk: d.disk, mode: 'memory', note: `${d.note}; another tab is running this computer, so changes made here are not saved` };
}

async function readStoredDisk(): Promise<LoadedDisk> {
  const fresh = sys!.disk.slice();
  let stored: StoredDisk | undefined;
  try {
    stored = await dbGet<StoredDisk>(DISK_KEY);
  } catch (e) {
    persist = false;
    return { disk: fresh, mode: 'memory', note: `IndexedDB unavailable (${String(e)}); the disk lives in memory only` };
  }
  if (!stored || stored.blocks !== sys!.fs.blocks) return { disk: fresh, mode: 'fresh', note: 'new disk image written from the build' };
  const old = new Uint16Array(stored.disk);
  if (stored.buildId === buildId) return { disk: old, mode: 'restored', note: `disk restored from IndexedDB (saved ${new Date(stored.savedAt).toLocaleString()})` };
  // The system was rebuilt (new programs or kernel): start from the new image
  // and carry over everything the user made.
  try {
    const src = new DawnFS(old);
    const dst = new DawnFS(fresh);
    const log: string[] = [];
    if (src.lookup('/home')) copyTree(src, dst, '/home', false, log);
    for (const e of src.list('/')) {
      if (e.name === 'home' || e.name === 'src') continue;
      const p = '/' + e.name;
      if (e.type === T_DIR) {
        if (!dst.lookup(p)) dst.mkdir(p);
        copyTree(src, dst, p, true, log);
      } else if (!dst.lookup(p)) {
        const d = src.readFile(p);
        if (d) {
          dst.writeFile(p, d);
          log.push(p);
        }
      }
    }
    needSave = true;
    return { disk: fresh, mode: 'migrated', note: `system rebuilt; ${log.length} user file(s) carried over to the new disk` };
  } catch (e) {
    needSave = true;
    return { disk: fresh, mode: 'fresh', note: `stored disk could not be read (${String(e)}); a new disk was written` };
  }
}

async function saveDisk(): Promise<void> {
  if (!m || !persist) return;
  if (saving) {
    // the save running now started before the latest writes: save again when it ends
    needSave = true;
    return;
  }
  saving = true;
  needSave = false;
  savingBlocks = Math.max(1, m.dev.dirtyBlocks.size);
  dirtySince = 0;
  m.dev.dirtyBlocks.clear();
  const copy = m.dev.disk.slice();
  try {
    await dbPut(DISK_KEY, { buildId, blocks: m.dev.diskBlocks, disk: copy.buffer, savedAt: Date.now() } satisfies StoredDisk);
    post({ type: 'saved', at: Date.now(), ok: true });
  } catch (e) {
    post({ type: 'saved', at: Date.now(), ok: false, error: String(e) });
  } finally {
    lastSave = performance.now();
    saving = false;
    savingBlocks = 0;
  }
}

/** Disk blocks not in IndexedDB yet (for the screen). */
const diskUnsaved = (): number => (m && persist ? m.dev.dirtyBlocks.size + savingBlocks + (needSave && !saving ? 1 : 0) : 0);

/**
 * Save the disk when there are unsaved changes and the machine is at a quiet
 * point: the CPU waits for an interrupt (the kernel only does that between
 * system calls, never in the middle of a file-system update) or is stopped.
 * A machine that keeps computing is saved after 3 s anyway; the next save
 * then completes anything that was half written.
 */
function maybeSave(now: number): void {
  if (!m || !persist || saving) return;
  const dirty = m.dev.dirtyBlocks.size > 0 || needSave;
  if (!dirty) return;
  if (!dirtySince) dirtySince = now;
  const quiet = !powered || paused || m.state !== 'running';
  if (now - lastSave > 250 && (quiet || now - dirtySince > 3000)) void saveDisk();
}

// ─────────────────────────── machine ───────────────────────────
function makeMachine(disk: Uint16Array): void {
  m = new Machine(sys!.fs.blocks, disk);
  m.loadROM(sys!.rom);
  m.dev.rngSeed = (Date.now() & 0xffff) | 1;
  m.dev.hooks.tone = (freq, ms) => post({ type: 'tone', freq, ms });
  m.onReset = () => {
    micro?.sync();
    forceVideo = true;
    statCycles0 = statInstr0 = statIdle0 = 0;
  };
  fast = new FastCPU(m);
  micro = null;
}

function powerOn(): void {
  if (!m) return;
  m.reset();
  micro?.sync();
  powered = true;
  paused = false;
  credit = 0;
  forceVideo = true;
  statCycles0 = statInstr0 = statIdle0 = 0;
}

function getMicro(): MicroCPU {
  if (!micro) {
    micro = new MicroCPU(m!);
    micro.recording = false;
  }
  return micro;
}

function setPrecise(on: boolean): void {
  if (!m || on === precise) return;
  if (on) {
    getMicro().sync(); // the fast executor always stops at an instruction boundary
  } else if (micro) {
    // finish the instruction in progress so the fast executor starts cleanly
    let guard = 0;
    while (!micro.atBoundary && guard++ < 1000 && m.state === 'running') micro.step();
  }
  precise = on;
  credit = 0;
}

const alive = () => !!m && powered && !paused && (m.state === 'running' || m.state === 'waiting');

function runSlice(now: number): void {
  if (!alive()) return;
  const mm = m!;
  const t0 = performance.now();
  if (precise) {
    // One clock at a time through the gate-level ALU: far below any target
    // clock, so it simply runs as fast as it can.
    const mc = getMicro();
    let budget = hz > 0 ? (credit = Math.min(credit + ((now - lastT) * hz) / 1000, hz / 20)) : Infinity;
    outer: do {
      for (let i = 0; i < 500 && budget > 0; i++, budget--) {
        if (mm.state === 'waiting' && mm.dev.nextTick === Infinity && !(mm.dev.pending & mm.dev.mask)) break outer;
        mc.step(); // returns null when recording is off; the state tells us if it stopped
        if (mm.state !== 'running' && mm.state !== 'waiting') break outer;
      }
    } while (budget > 0 && performance.now() - t0 < 12);
    credit = budget === Infinity ? 0 : Math.max(0, budget);
  } else if (hz > 0) {
    credit = Math.min(credit + ((now - lastT) * hz) / 1000, hz / 20);
    while (credit > 0 && performance.now() - t0 < 14) {
      const r = fast!.run(Math.min(credit, 250_000));
      credit -= r.cycles;
      if (r.stop === 'waiting') {
        credit = 0;
        break;
      }
      if (r.stop === 'halted' || r.cycles === 0) break;
    }
  } else {
    do {
      const r = fast!.run(400_000);
      if (r.stop === 'waiting' || r.stop === 'halted' || r.cycles === 0) break;
    } while (performance.now() - t0 < 14);
  }
  busyMs += performance.now() - t0;
  if (mm.state === 'poweroff') powered = false;
}

function shellIdle(): boolean {
  if (!m || m.state !== 'waiting' || m.dev.kbdBuf.length) return false;
  const k = kernelView();
  return k.userRunning && k.prog === '/bin/sh';
}

function frame(now: number): void {
  if (!m) return;
  // statistics window: one second of wall time
  if (now - statT0 >= 1000) {
    const dt = (now - statT0) / 1000;
    stats.window++;
    stats.cyclesPerSec = (m.cycles - statCycles0) / dt;
    stats.instrPerSec = (m.instret - statInstr0) / dt;
    stats.framesPerSec = statFrames / dt;
    stats.load = busyMs / (now - statT0);
    const dc = m.cycles - statCycles0;
    const idle = m.idleCycles - statIdle0;
    stats.busy = dc > 0 ? Math.max(0, 1 - idle / dc) : 0;
    stats.execPerSec = Math.max(0, dc - idle) / dt;
    statIdle0 = m.idleCycles;
    statT0 = now;
    statCycles0 = m.cycles;
    statInstr0 = m.instret;
    statFrames = 0;
    busyMs = 0;
  }
  stats.cycles = m.cycles;
  stats.instret = m.instret;
  stats.diskReads = m.dev.diskReads;
  stats.diskWrites = m.dev.diskWrites;
  stats.keyEvents = m.dev.keyEvents;
  stats.kbdBuffered = m.dev.kbdBuf.length;
  stats.tones = m.dev.tones;
  stats.timerTicks = m.dev.ticks;
  if (!framesOn) return;
  const f: Frame = {
    type: 'frame',
    seq: ++frameSeq,
    powered,
    paused,
    precise,
    hz,
    state: m.state,
    haltReason: m.haltReason,
    mode: m.dev.dispMode,
    cursor: m.dev.cursor,
    border: m.dev.border,
    palette: Array.from(m.dev.palette),
    keys: m.dev.kbdKeys,
    regs: m.regs(),
    next: [m.mem[m.pc], m.mem[(m.pc + 1) & 0xffff]],
    stats: { ...stats },
    kernel: kernelView(),
    diskUnsaved: diskUnsaved(),
  };
  const transfer: Transferable[] = [];
  if (m.vramDirty || forceVideo) {
    f.text = m.mem.slice(MEM.TEXT_START, MEM.TEXT_START + MEM.TEXT_WORDS);
    f.fb = m.mem.slice(MEM.FB_START, MEM.FB_START + MEM.FB_WORDS);
    transfer.push(f.text.buffer, f.fb.buffer);
    m.vramDirty = false;
    forceVideo = false;
  }
  if (watch.count > 0) {
    let a = watch.addr & 0xffff;
    if (watch.follow === 'pc') a = Math.max(0, (m.pc & ~7) - 16);
    else if (watch.follow === 'sp') a = Math.max(0, Math.min(0x10000 - watch.count, (m.r[7] & ~7) - 8));
    const n = Math.min(watch.count, 0x10000 - a);
    f.watch = { addr: a, words: m.mem.slice(a, a + n), stamps: m.writeStamp.slice(a, a + n) };
    transfer.push(f.watch.words.buffer, f.watch.stamps.buffer);
  }
  statFrames++;
  post(f, transfer);
}

let scheduled = false;
function schedule(delay: number): void {
  if (scheduled) return;
  scheduled = true;
  setTimeout(() => {
    scheduled = false;
    loop();
  }, delay);
}

function loop(): void {
  const now = performance.now();
  if (lastT === 0) lastT = now;
  runSlice(now);
  lastT = now;
  if (typeQueue.length && shellIdle()) {
    for (const c of typeQueue.splice(0, 60)) m!.dev.typeKey(c);
  }
  if (now - lastFrame >= 1000 / 60 - 1) {
    lastFrame = now;
    frame(now);
  }
  maybeSave(now);
  // Busy machines get the next slice right away; idle ones are polled gently.
  schedule(alive() && (precise || hz === 0 || m!.state === 'running') ? 0 : 8);
}

// ─────────────────────────── host-side file access ───────────────────────────
function hostFs(): DawnFS {
  return new DawnFS(m!.dev.disk);
}

function reply(id: number, ok: boolean, data?: unknown, error?: string, transfer: Transferable[] = []): void {
  post({ type: 'reply', id, ok, data, error }, transfer);
}

async function init(): Promise<void> {
  if (sys) return;
  try {
    sys = buildSystem(2048, (msg) => post({ type: 'progress', msg }));
  } catch (e) {
    post({ type: 'fatal', message: 'system build failed: ' + String((e as Error).message ?? e) });
    for (const msg of deferred.splice(0)) if ('id' in msg) reply(msg.id, false, undefined, 'system build failed');
    return;
  }
  let h = 0x811c9dc5;
  h = hashWords(h, sys.rom);
  h = hashWords(h, sys.disk);
  buildId = h.toString(16);
  ksym = sys.kernel.asmResult!.symbols;
  post({ type: 'progress', msg: 'OPENING DISK         IndexedDB' });
  const d = await loadDisk();
  post({ type: 'progress', msg: '  -> ' + d.note.toUpperCase() });
  makeMachine(d.disk);
  const pub = (syms: Map<string, number>) => [...syms].filter(([n]) => !n.startsWith('@') && !n.includes('@'));
  const programSymbols: Record<string, [string, number][]> = {};
  for (const [name, p] of sys.programs) programSymbols[name] = pub(p.build.asmResult!.symbols);
  post({
    type: 'ready',
    buildMs: sys.buildMs,
    disk: d.mode,
    diskNote: d.note,
    kernelWords: sys.kernelImage.length,
    programs: [...sys.programs].map(([name, p]) => ({ name, words: p.image.length, title: p.spec.title, kind: p.spec.kind })),
    kernelSymbols: pub(ksym),
    programSymbols,
    romWords: sys.romAsm.size,
    // 부트 ROM은 손으로 쓴 어셈블리라 포트 번호 같은 .equ 상수가 섞여 있다: 주소인 레이블만 보낸다.
    bootRomSymbols: pub(sys.romAsm.symbols).filter(([n]) => sys!.romAsm.labels.has(n)),
  });
  statT0 = performance.now();
  schedule(0);
  for (const msg of deferred.splice(0)) handle(msg);
}

/** Requests that arrived before the machine was built; answered once it is. */
const deferred: ToWorker[] = [];

self.onmessage = (ev: MessageEvent<ToWorker>) => handle(ev.data);

function handle(msg: ToWorker): void {
  if (!m && 'id' in msg) {
    deferred.push(msg);
    return;
  }
  switch (msg.type) {
    case 'init':
      void init();
      return;
    case 'power':
      if (!m) return;
      if (msg.on) powerOn();
      else {
        powered = false;
        m.state = 'poweroff';
        m.haltReason = 'power switch';
        forceVideo = true;
      }
      break;
    case 'reset':
      if (m) powerOn();
      break;
    case 'pause':
      paused = msg.paused;
      break;
    case 'speed':
      hz = Math.max(0, msg.hz);
      credit = 0;
      break;
    case 'precise':
      setPrecise(msg.on);
      break;
    case 'key':
      if (m && powered) m.dev.typeKey(msg.code);
      break;
    case 'keys':
      m?.dev.setKeys(msg.bits);
      break;
    case 'type':
      for (const ch of msg.text) typeQueue.push(ch === '\n' ? 10 : ch.charCodeAt(0) & 0x7f);
      break;
    case 'watch':
      watch = { addr: msg.addr & 0xffff, count: Math.max(0, Math.min(1024, msg.count)), follow: msg.follow ?? null };
      break;
    case 'frames':
      framesOn = msg.on;
      forceVideo = true;
      break;
    case 'snapshot': {
      if (!m) return reply(msg.id, false, undefined, 'not ready');
      const data: SnapshotData = {
        mem: m.mem.slice(),
        stamps: m.writeStamp.slice(),
        regs: m.regs(),
        instret: m.instret,
        kernel: kernelView(),
        powered,
        palette: Array.from(m.dev.palette),
      };
      reply(msg.id, true, data, undefined, [data.mem.buffer, data.stamps.buffer]);
      return;
    }
    case 'install': {
      if (!m) return reply(msg.id, false, undefined, 'not ready');
      try {
        const fs = hostFs();
        for (const f of msg.files) {
          const parts = f.path.split('/').filter(Boolean);
          for (let i = 1; i < parts.length; i++) {
            const dir = '/' + parts.slice(0, i).join('/');
            if (!fs.lookup(dir)) fs.mkdir(dir);
          }
          if (f.words) fs.writeFile(f.path, f.words);
          else fs.writeFile(f.path, (f.text ?? '').replace(/\r\n/g, '\n').replace(/[^\n\t\x20-\x7e]/g, '?'));
        }
        const problems = fs.check();
        if (problems.length) throw new Error('file system check: ' + problems.join('; '));
        needSave = true;
        // The kernel caches the allocation table in memory, so a disk changed
        // from outside is only safe after a restart (like swapping a floppy).
        powerOn();
        typeQueue = [];
        if (msg.run) for (const ch of msg.run + '\n') typeQueue.push(ch === '\n' ? 10 : ch.charCodeAt(0) & 0x7f);
        reply(msg.id, true);
      } catch (e) {
        reply(msg.id, false, undefined, String((e as Error).message ?? e));
      }
      break;
    }
    case 'poke': {
      if (!m) return reply(msg.id, false, undefined, 'not ready');
      const a = msg.addr & 0xffff;
      if (a < MEM.ROM_END) return reply(msg.id, false, undefined, 'ROM is read-only');
      m.store(a, msg.value & 0xffff);
      forceVideo = true;
      reply(msg.id, true);
      return;
    }
    case 'readfile': {
      if (!m) return reply(msg.id, false, undefined, 'not ready');
      try {
        const fs = hostFs();
        const e = fs.lookup(msg.path);
        if (!e) return reply(msg.id, false, undefined, 'no such file');
        if (e.type === T_DIR) return reply(msg.id, false, undefined, 'is a directory');
        const data = fs.readFile(msg.path)!;
        reply(msg.id, true, data, undefined, [data.buffer]);
      } catch (e) {
        reply(msg.id, false, undefined, String(e));
      }
      return;
    }
    case 'listdir': {
      if (!m) return reply(msg.id, false, undefined, 'not ready');
      try {
        const list: DirListing[] = hostFs()
          .list(msg.path)
          .map((e) => ({ name: e.name, type: e.type, size: e.size, stamp: e.stamp }));
        reply(msg.id, true, list);
      } catch (e) {
        reply(msg.id, false, undefined, String(e));
      }
      return;
    }
    case 'factory': {
      if (!sys) return reply(msg.id, false, undefined, 'not ready');
      makeMachine(sys.disk.slice());
      needSave = true;
      powerOn();
      reply(msg.id, true);
      break;
    }
    case 'flush':
      void saveDisk();
      return;
  }
  schedule(0);
}
