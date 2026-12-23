import { useEffect, useSyncExternalStore } from 'react';
import { connectFile, disconnectFile, getAutosave, onAutosave, resumeAutosave, startAutosave } from './autosave';

const useAutosave = () => useSyncExternalStore(onAutosave, getAutosave, getAutosave);

/** 저장이 멈춰 있을 때만 화면 위에 알립니다. 앱이 켜질 때 자동 저장을 시작하는 곳이기도 합니다. */
export default function AutosaveBanner() {
  const a = useAutosave();
  useEffect(() => void startAutosave(), []);
  if (a.status !== 'paused' && a.status !== 'error') return null;
  return (
    <div className="autosave-banner small kr" role="alert">
      <span>{a.status === 'paused' ? `"${a.name}" 자동 저장이 멈춰 있습니다.` : a.message}</span>
      <button className="btn small" onClick={() => void resumeAutosave()}>
        {a.status === 'paused' ? '다시 켜기' : '다시 시도'}
      </button>
    </div>
  );
}

export function AutosaveControls() {
  const a = useAutosave();
  if (a.status === 'unsupported') return <p className="small kr muted">이 브라우저에서는 파일 자동 저장을 쓸 수 없습니다. PC의 Chrome이나 Edge에서 됩니다.</p>;
  return (
    <div className="autosave">
      <p className="prose kr">
        <strong>파일 자동 저장:</strong> 파일을 한 번 고르면 바뀔 때마다 기록합니다. 동기화 폴더(Google Drive 등)에 두면 다른 PC에서는 "있는 파일에 연결"로 이어 할 수 있습니다.
      </p>
      <p className="small">
        {a.status === 'off' ? (
          <>
            <button className="btn small primary" onClick={() => void connectFile('new')}>
              새 파일에 자동 저장
            </button>{' '}
            <button className="btn small" onClick={() => void connectFile('existing')}>
              있는 파일에 연결
            </button>
          </>
        ) : (
          <>
            <span className="kr autosave-status" role="status">
              {a.status === 'on' && `"${a.name}"에 자동 저장 중 · 마지막 저장 ${new Date(a.savedAt!).toLocaleTimeString('ko-KR')}`}
              {a.status === 'paused' && `"${a.name}" 저장이 멈춰 있습니다.`}
              {a.status === 'error' && a.message}
            </span>{' '}
            <button className="btn small ghost" onClick={() => void disconnectFile()}>
              자동 저장 끄기
            </button>
          </>
        )}
      </p>
    </div>
  );
}
