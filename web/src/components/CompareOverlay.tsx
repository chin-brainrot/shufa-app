import { useEffect, useRef, useState } from 'preact/hooks';

export type PhotoBlendMode = 'normal' | 'invert' | 'screen';

interface CompareState {
  tx: number;
  ty: number;
  scale: number;
  rotate: number;
  opacity: number;
  blend: PhotoBlendMode;
}

const DEFAULT_STATE: CompareState = {
  tx: 0,
  ty: 0,
  scale: 1,
  rotate: 0,
  opacity: 0.55,
  blend: 'normal',
};

interface CompareOverlayLayerProps {
  photoUrl: string;
  state: CompareState;
  onChange: (next: CompareState) => void;
}

/** 疊加在範字上方的使用者照片層（支援單指拖曳、雙指縮放與滾輪縮放） */
export function CompareOverlayLayer({ photoUrl, state, onChange }: CompareOverlayLayerProps) {
  const pointers = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gesture = useRef<{
    startDist: number;
    startScale: number;
    startTx: number;
    startTy: number;
    lastX: number;
    lastY: number;
  } | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  function dist(a: { x: number; y: number }, b: { x: number; y: number }) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function onPointerDown(e: PointerEvent) {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = Array.from(pointers.current.values());
    if (pts.length === 1) {
      gesture.current = {
        startDist: 0,
        startScale: stateRef.current.scale,
        startTx: stateRef.current.tx,
        startTy: stateRef.current.ty,
        lastX: pts[0].x,
        lastY: pts[0].y,
      };
    } else if (pts.length === 2) {
      gesture.current = {
        startDist: Math.max(10, dist(pts[0], pts[1])),
        startScale: stateRef.current.scale,
        startTx: stateRef.current.tx,
        startTy: stateRef.current.ty,
        lastX: (pts[0].x + pts[1].x) / 2,
        lastY: (pts[0].y + pts[1].y) / 2,
      };
    }
  }

  function onPointerMove(e: PointerEvent) {
    if (!pointers.current.has(e.pointerId) || !gesture.current) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = Array.from(pointers.current.values());
    const cur = stateRef.current;

    if (pts.length === 1) {
      const dx = pts[0].x - gesture.current.lastX;
      const dy = pts[0].y - gesture.current.lastY;
      gesture.current.lastX = pts[0].x;
      gesture.current.lastY = pts[0].y;
      onChange({ ...cur, tx: cur.tx + dx, ty: cur.ty + dy });
    } else if (pts.length >= 2) {
      const d = dist(pts[0], pts[1]);
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const nextScale = Math.min(3.5, Math.max(0.3, gesture.current.startScale * (d / gesture.current.startDist)));
      const dx = midX - gesture.current.lastX;
      const dy = midY - gesture.current.lastY;
      gesture.current.lastX = midX;
      gesture.current.lastY = midY;
      onChange({ ...cur, scale: nextScale, tx: cur.tx + dx, ty: cur.ty + dy });
    }
  }

  function onPointerUp(e: PointerEvent) {
    pointers.current.delete(e.pointerId);
    const pts = Array.from(pointers.current.values());
    if (pts.length === 1) {
      gesture.current = {
        startDist: 0,
        startScale: stateRef.current.scale,
        startTx: stateRef.current.tx,
        startTy: stateRef.current.ty,
        lastX: pts[0].x,
        lastY: pts[0].y,
      };
    } else if (pts.length === 0) {
      gesture.current = null;
    }
  }

  function onWheel(e: WheelEvent) {
    e.preventDefault();
    const cur = stateRef.current;
    const factor = e.deltaY < 0 ? 1.08 : 0.92;
    const nextScale = Math.min(3.5, Math.max(0.3, cur.scale * factor));
    onChange({ ...cur, scale: nextScale });
  }

  const filterStyle =
    state.blend === 'invert'
      ? 'invert(1) contrast(1.35) grayscale(1)'
      : state.blend === 'screen'
        ? 'grayscale(1) contrast(1.5)'
        : 'none';

  return (
    <div
      class="compare-layer"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onWheel={onWheel}
      style={{ mixBlendMode: state.blend === 'screen' ? 'screen' : 'normal' }}
    >
      <img
        src={photoUrl}
        alt="自己寫的字"
        draggable={false}
        style={{
          opacity: state.opacity,
          filter: filterStyle,
          transform: `translate(${state.tx}px, ${state.ty}px) scale(${state.scale}) rotate(${state.rotate}deg)`,
        }}
      />
    </div>
  );
}

interface CompareControlsProps {
  photoUrl: string | null;
  state: CompareState;
  onChange: (next: CompareState) => void;
  onPickFile: (file: File) => void;
  onClearPhoto: () => void;
  onExit: () => void;
}

export function CompareControls({
  photoUrl,
  state,
  onChange,
  onPickFile,
  onClearPhoto,
  onExit,
}: CompareControlsProps) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const albumRef = useRef<HTMLInputElement>(null);

  const handleFile = (e: Event) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) onPickFile(file);
  };

  return (
    <div class="compare-panel">
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        style={{ display: 'none' }}
        onChange={handleFile}
      />
      <input
        ref={albumRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handleFile}
      />

      {!photoUrl ? (
        <div class="compare-pick-row">
          <button
            type="button"
            class="btn-primary btn-seal compare-btn"
            onClick={() => cameraRef.current?.click()}
          >
            拍照對比
          </button>
          <button
            type="button"
            class="btn-outline compare-btn"
            onClick={() => albumRef.current?.click()}
          >
            從相簿選擇
          </button>
          <button type="button" class="chip" onClick={onExit}>
            返回臨帖
          </button>
        </div>
      ) : (
        <>
          <div class="compare-sliders">
            <label class="compare-slider">
              <span>透明度 {Math.round(state.opacity * 100)}%</span>
              <input
                type="range"
                min="0"
                max="100"
                value={Math.round(state.opacity * 100)}
                onInput={(e) =>
                  onChange({ ...state, opacity: Number((e.target as HTMLInputElement).value) / 100 })
                }
              />
            </label>
            <label class="compare-slider">
              <span>縮放 {Math.round(state.scale * 100)}%</span>
              <input
                type="range"
                min="30"
                max="350"
                value={Math.round(state.scale * 100)}
                onInput={(e) =>
                  onChange({ ...state, scale: Number((e.target as HTMLInputElement).value) / 100 })
                }
              />
            </label>
          </div>
          <div class="compare-actions">
            <div class="segmented" role="group" aria-label="疊加效果">
              {(
                [
                  ['normal', '原圖'],
                  ['invert', '反白'],
                  ['screen', '濾色'],
                ] as Array<[PhotoBlendMode, string]>
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  class={state.blend === mode ? 'active' : ''}
                  onClick={() => onChange({ ...state, blend: mode })}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              class="chip"
              onClick={() => onChange({ ...state, rotate: (state.rotate + 90) % 360 })}
            >
              旋轉
            </button>
            <button
              type="button"
              class="chip"
              onClick={() => onChange({ ...DEFAULT_STATE, opacity: state.opacity, blend: state.blend })}
            >
              重設
            </button>
            <button type="button" class="chip" onClick={() => cameraRef.current?.click()}>
              重拍
            </button>
            <button type="button" class="chip" onClick={() => albumRef.current?.click()}>
              換圖
            </button>
            <button type="button" class="chip" onClick={onClearPhoto}>
              清除
            </button>
            <button type="button" class="chip" onClick={onExit}>
              結束對比
            </button>
          </div>
          <div class="compare-hint">拖曳照片移動位置・雙指或滾輪縮放</div>
        </>
      )}
    </div>
  );
}

/** 管理比較照片 Object URL 與變形狀態的 hook */
export function useComparePhoto() {
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [state, setState] = useState<CompareState>(DEFAULT_STATE);

  useEffect(() => {
    return () => {
      if (photoUrl) URL.revokeObjectURL(photoUrl);
    };
  }, [photoUrl]);

  function pickFile(file: File) {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    const url = URL.createObjectURL(file);
    setPhotoUrl(url);
    setState(DEFAULT_STATE);
  }

  function clearPhoto() {
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    setPhotoUrl(null);
    setState(DEFAULT_STATE);
  }

  return { photoUrl, state, setState, pickFile, clearPhoto };
}
