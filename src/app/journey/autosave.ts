/**
 * 진행 상황 자동 저장: 학습자가 한 번 고른 파일에, 바뀔 때마다 기록합니다 (File System Access API,
 * PC의 Chrome·Edge). 파일이 다른 곳에서 바뀌었으면(동기화 폴더) 먼저 합친 뒤에 씁니다.
 */
import { exportJourney, getJourney, mergeJourney, parseJourney, subscribe, update } from './progress';

export interface AutosaveState {
  status: 'unsupported' | 'off' | 'on' | 'paused' | 'error';
  name?: string;
  savedAt?: number;
  message?: string;
}

// lib.dom에 아직 없는 부분
type Handle = FileSystemFileHandle & {
  queryPermission(o: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(o: { mode: 'readwrite' }): Promise<PermissionState>;
};
type PickerWindow = Window & {
  showSaveFilePicker?: (o: unknown) => Promise<Handle>;
  showOpenFilePicker?: (o: unknown) => Promise<Handle[]>;
};
const picker = window as PickerWindow;
const supported = !!(picker.showSaveFilePicker && picker.showOpenFilePicker);
const TYPES = [{ description: 'FROM ZERO 진행 상황', accept: { 'application/json': ['.json'] } }];

let state: AutosaveState = { status: supported ? 'off' : 'unsupported' };
let handle: Handle | null = null;
/** 이 탭이 마지막으로 쓴 내용. 파일이 이것과 다르면 다른 곳에서 바뀐 것. */
let lastWritten = '';
let timer = 0;
const listeners = new Set<() => void>();

export const getAutosave = () => state;
export function onAutosave(l: () => void): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}
function set(next: AutosaveState): void {
  state = next;
  for (const l of listeners) l();
}

// ── 고른 파일 기억하기 (IndexedDB) ───────────────────────────────

function store<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('fz.autosave', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('h');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('h', mode);
      const req = run(tx.objectStore('h'));
      tx.oncomplete = () => {
        open.result.close();
        resolve(req.result);
      };
      tx.onerror = () => reject(tx.error);
    };
  });
}

// ── 저장 ─────────────────────────────────────────────────────────

async function write(connecting: boolean): Promise<void> {
  const h = handle;
  if (!h) return;
  if ((await h.queryPermission({ mode: 'readwrite' })) !== 'granted') return set({ status: 'paused', name: h.name });
  const text = await (await h.getFile()).text();
  if (text.trim() && text !== lastWritten) {
    const theirs = parseJourney(text);
    if (!theirs) return set({ status: 'error', name: h.name, message: '파일의 내용이 진행 상황이 아니어서 덮어쓰지 않았습니다.' });
    const merged = mergeJourney(getJourney(), theirs, !connecting);
    if (JSON.stringify(merged) !== JSON.stringify(getJourney())) update(() => merged);
  }
  const out = exportJourney();
  if (out !== text) {
    const w = await h.createWritable();
    await w.write(out);
    await w.close();
  }
  lastWritten = out;
  set({ status: 'on', name: h.name, savedAt: Date.now() });
}

let queue: Promise<void> = Promise.resolve();
/** 한 번에 하나씩 (탭끼리도) 저장한다. */
function save(connecting = false): Promise<void> {
  queue = queue.then(async () => {
    try {
      if (navigator.locks) await navigator.locks.request('fz.autosave', () => write(connecting));
      else await write(connecting);
    } catch (e) {
      set({ status: 'error', name: handle?.name, message: `저장하지 못했습니다 (${e instanceof Error ? e.name : String(e)}).` });
    }
  });
  return queue;
}

let started: Promise<void> | null = null;
/** 앱이 켜질 때 한 번. */
export function startAutosave(): Promise<void> {
  return (started ??= (async () => {
    if (!supported) return;
    subscribe(() => {
      if (!handle) return;
      clearTimeout(timer);
      timer = window.setTimeout(() => void save(), 500);
    });
    try {
      handle = (await store<Handle | undefined>('readonly', (s) => s.get('file'))) ?? null;
    } catch {
      handle = null;
    }
    await save();
  })());
}

/** 저장할 파일을 고른다. 'new'는 새 파일, 'existing'은 전에 만든 파일(내용을 합침). */
export async function connectFile(kind: 'new' | 'existing'): Promise<void> {
  let h: Handle;
  try {
    h =
      kind === 'new'
        ? await picker.showSaveFilePicker!({ suggestedName: 'from-zero-progress.json', types: TYPES })
        : (await picker.showOpenFilePicker!({ types: TYPES }))[0];
    if (kind === 'existing' && (await h.requestPermission({ mode: 'readwrite' })) !== 'granted') return;
  } catch {
    return; // 고르기를 취소함
  }
  handle = h;
  lastWritten = '';
  await store('readwrite', (s) => s.put(h, 'file')).catch(() => undefined);
  await save(true);
}

/** 브라우저를 다시 연 뒤: 권한을 다시 받는다 (버튼을 눌러야 함). */
export async function resumeAutosave(): Promise<void> {
  if (!handle) return;
  if ((await handle.requestPermission({ mode: 'readwrite' })) === 'granted') await save();
}

export async function disconnectFile(): Promise<void> {
  handle = null;
  lastWritten = '';
  await store('readwrite', (s) => s.delete('file')).catch(() => undefined);
  set({ status: 'off' });
}
