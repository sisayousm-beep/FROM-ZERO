/**
 * Page-side handle to the virtual-computer worker. One machine exists per
 * page; it keeps running while the user visits other screens (like a real
 * computer left switched on), and the Memory Explorer can take snapshots of
 * it.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { DirListing, Frame, FromWorker, ReadyInfo, SnapshotData, ToWorker } from '../worker/protocol';

type FrameListener = (f: Frame) => void;
type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type Request = DistOmit<Extract<ToWorker, { id: number }>, 'id'>;

export interface VmUiState {
  started: boolean;
  ready: ReadyInfo | null;
  progress: string[];
  fatal: string | null;
  lastSaved: number | null;
  saveError: string | null;
  frame: Frame | null;
}

class VmClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private frameListeners = new Set<FrameListener>();
  private uiListeners = new Set<() => void>();
  private uiTimer = 0;
  state: VmUiState = { started: false, ready: null, progress: [], fatal: null, lastSaved: null, saveError: null, frame: null };
  /** Latest video memory (frames only carry it when it changed). */
  video: { text: Uint16Array; fb: Uint16Array } = { text: new Uint16Array(2000), fb: new Uint16Array(4000) };
  /** Called for every TONE the machine plays. */
  onTone: ((freq: number, ms: number) => void) | null = null;
  private autoPowered = false;

  /**
   * Switch the machine on the first time a screen that shows it is opened
   * (once per page load; after that the power switch is the user's).
   */
  autoPowerOn(powered: boolean): void {
    if (this.autoPowered || !this.state.ready) return;
    this.autoPowered = true;
    if (!powered) this.send({ type: 'power', on: true });
  }

  start(): void {
    if (this.worker) return;
    this.worker = new Worker(new URL('../worker/vm.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<FromWorker>) => this.receive(ev.data);
    this.worker.onerror = (ev) => {
      this.state = { ...this.state, fatal: ev.message || 'worker error' };
      this.emitUi();
    };
    this.state = { ...this.state, started: true };
    this.send({ type: 'init' });
    const flush = () => this.send({ type: 'flush' });
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush();
    });
    this.emitUi();
  }

  send(msg: ToWorker): void {
    this.worker?.postMessage(msg);
  }

  request<T>(msg: Request): Promise<T> {
    this.start();
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.worker!.postMessage({ ...msg, id });
    });
  }

  snapshot(): Promise<SnapshotData> {
    return this.request<SnapshotData>({ type: 'snapshot' });
  }
  listdir(path: string): Promise<DirListing[]> {
    return this.request<DirListing[]>({ type: 'listdir', path });
  }
  readfile(path: string): Promise<Uint16Array> {
    return this.request<Uint16Array>({ type: 'readfile', path });
  }
  install(files: { path: string; words?: number[]; text?: string }[], run?: string): Promise<void> {
    return this.request<void>({ type: 'install', files, run });
  }
  factory(): Promise<void> {
    return this.request<void>({ type: 'factory' });
  }
  /** 실행 중인 기계의 메모리 한 낱말을 바꾼다(ROM은 거절). */
  poke(addr: number, value: number): Promise<void> {
    return this.request<void>({ type: 'poke', addr, value });
  }

  private receive(msg: FromWorker): void {
    switch (msg.type) {
      case 'progress':
        this.state = { ...this.state, progress: [...this.state.progress, msg.msg] };
        this.emitUi();
        break;
      case 'ready': {
        const { type: _t, ...info } = msg;
        this.state = { ...this.state, ready: info };
        this.emitUi();
        break;
      }
      case 'frame':
        if (msg.text) this.video.text = msg.text;
        if (msg.fb) this.video.fb = msg.fb;
        this.state.frame = msg;
        for (const l of this.frameListeners) l(msg);
        this.emitUiThrottled();
        break;
      case 'tone':
        this.onTone?.(msg.freq, msg.ms);
        break;
      case 'saved':
        this.state = { ...this.state, lastSaved: msg.ok ? msg.at : this.state.lastSaved, saveError: msg.ok ? null : msg.error ?? 'save failed' };
        this.emitUi();
        break;
      case 'reply': {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.ok) p.resolve(msg.data);
        else p.reject(new Error(msg.error ?? 'failed'));
        break;
      }
      case 'fatal':
        this.state = { ...this.state, fatal: msg.message };
        this.emitUi();
        break;
    }
  }

  onFrame(l: FrameListener): () => void {
    this.frameListeners.add(l);
    return () => this.frameListeners.delete(l);
  }

  subscribe = (l: () => void): (() => void) => {
    this.uiListeners.add(l);
    return () => this.uiListeners.delete(l);
  };

  getState = (): VmUiState => this.state;

  private emitUi(): void {
    this.state = { ...this.state };
    for (const l of this.uiListeners) l();
  }

  /** Panels refresh ~8×/s; the screen itself listens to every frame. */
  private emitUiThrottled(): void {
    if (this.uiTimer) return;
    this.uiTimer = window.setTimeout(() => {
      this.uiTimer = 0;
      this.emitUi();
    }, 120);
  }
}

export const vm = new VmClient();

/** 셸에 입력할 실행 명령. 인자가 꼭 필요한 프로그램(edit)에는 예시 인자를 붙인다. */
export function programCommand(name: string): string {
  return name === 'edit' ? 'edit notes.txt' : name;
}

/** 셸이 입력을 기다릴 때 실행 명령을 키보드 장치에 넣고, 컴퓨터 화면으로 간다. */
export function launchProgram(name: string): void {
  vm.send({ type: 'type', text: programCommand(name) + '\n' });
  location.hash = '#/computer';
}

export function useVm(): VmUiState {
  return useSyncExternalStore(vm.subscribe, vm.getState, vm.getState);
}

/** Start the machine when a screen that needs it is shown. */
export function useVmStarted(): VmUiState {
  useEffect(() => vm.start(), []);
  return useVm();
}

/** A periodically refreshed full snapshot of the running machine. */
export function useVmSnapshot(intervalMs: number, enabled: boolean): SnapshotData | null {
  const [snap, setSnap] = useState<SnapshotData | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let timer = 0;
    const tick = async () => {
      try {
        const s = await vm.snapshot();
        if (alive) setSnap(s);
      } catch {
        /* not ready yet */
      }
      if (alive) timer = window.setTimeout(tick, intervalMs);
    };
    vm.start();
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [intervalMs, enabled]);
  return snap;
}
