import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { glyphImageUrl, isLightPaperWork, loadWorkGlyphs, searchChar } from '../lib/data';
import { useInkCenter } from '../lib/inkCenter';
import { useReports } from '../lib/reports';
import { navigate, type PracticeSource } from '../lib/router';
import { toggleInList, useList, type SavedGlyph } from '../lib/storage';
import { useToast } from '../lib/useToast';
import { SCRIPT_LABELS, type AppData } from '../types';
import { CompareControls, CompareOverlayLayer, useComparePhoto } from './CompareOverlay';
import { GridOverlay, type GridMode } from './GridOverlay';
import { ReportSheet } from './ReportSheet';

interface PracticeViewProps {
  data: AppData;
  workId: string;
  seq: number;
  src: PracticeSource;
  searchCharQuery?: string;
  searchAuthor?: string;
  initialCompare?: boolean;
}

type Item = Omit<SavedGlyph, 't'>;

const PREF_KEY = 'shufa.practice.prefs.v1';

function loadPrefs(): { grid: GridMode; light: boolean; size: number } {
  try {
    const p = JSON.parse(window.localStorage.getItem(PREF_KEY) ?? '{}');
    return {
      grid: p.grid === 'none' || p.grid === 'jiu' ? p.grid : 'mi',
      light: !!p.light,
      size: typeof p.size === 'number' ? Math.min(100, Math.max(50, p.size)) : 88,
    };
  } catch {
    return { grid: 'mi', light: false, size: 88 };
  }
}

export function PracticeView({
  data,
  workId,
  seq,
  src,
  searchCharQuery,
  searchAuthor,
  initialCompare = false,
}: PracticeViewProps) {
  const favorites = useList('favorites');
  const practice = useList('practice');
  const reports = useReports();
  const [workItems, setWorkItems] = useState<Item[]>([]);
  const [searchItems, setSearchItems] = useState<Item[]>([]);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [wakeState, setWakeState] = useState<'on' | 'off' | 'unsupported'>('off');
  const [compareMode, setCompareMode] = useState(initialCompare);
  const [showReport, setShowReport] = useState(false);
  const { toast, showToast } = useToast(2000);
  const compare = useComparePhoto();
  const touchX = useRef<number | null>(null);

  const work = data.workMap.get(workId);
  const author = work ? data.authorMap.get(work.author) : undefined;
  const imgUrl = glyphImageUrl(workId, seq);
  const { imgRef, offset, onImageLoad } = useInkCenter(imgUrl, isLightPaperWork(work));

  useEffect(() => {
    try {
      window.localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
    } catch {
      /* 儲存空間不足或隱私模式停用時忽略 */
    }
  }, [prefs]);

  useEffect(() => {
    if (src !== 'work') return;
    let cancelled = false;
    loadWorkGlyphs(workId).then((f) => {
      if (cancelled) return;
      setWorkItems(
        f.glyphs
          .filter((g) => !g.hidden && g.char.trim())
          .map((g) => ({ char: g.char, work: workId, seq: g.seq, page: g.page, script: g.script })),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [src, workId]);

  useEffect(() => {
    if (src !== 'search' || !searchCharQuery) return;
    let cancelled = false;
    searchChar(searchCharQuery, data).then((res) => {
      if (cancelled) return;
      let flat = res.groups.flatMap((g) =>
        g.items.map((it) => ({
          char: it.char,
          work: it.work,
          seq: it.seq,
          page: it.page,
          script: it.script,
        })),
      );
      if (searchAuthor && searchAuthor !== 'all') {
        flat = flat.filter((it) => (data.workMap.get(it.work)?.author ?? it.work) === searchAuthor);
      }
      setSearchItems(flat);
    });
    return () => {
      cancelled = true;
    };
  }, [src, searchCharQuery, searchAuthor, data, reports]);

  const items: Item[] =
    src === 'favorites'
      ? favorites
      : src === 'practice'
        ? practice
        : src === 'search'
          ? searchItems
          : workItems;
  const index = items.findIndex((x) => x.work === workId && x.seq === seq);
  const current: Item | undefined = index >= 0 ? items[index] : undefined;

  // 螢幕不自動鎖上
  useEffect(() => {
    const nav = navigator as Navigator & {
      wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (!nav.wakeLock) {
      setWakeState('unsupported');
      return;
    }
    let sentinel: { release: () => Promise<void> } | null = null;
    let disposed = false;
    const acquire = async () => {
      try {
        const s = await nav.wakeLock!.request('screen');
        if (disposed) {
          s.release();
          return;
        }
        sentinel = s;
        setWakeState('on');
      } catch {
        setWakeState('off');
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') acquire();
    };
    acquire();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisible);
      sentinel?.release().catch(() => undefined);
    };
  }, []);

  function go(delta: number) {
    if (items.length === 0) return;
    const base = index >= 0 ? index : 0;
    const next = items[(base + delta + items.length) % items.length];
    navigate(
      {
        name: 'practice',
        workId: next.work,
        seq: next.seq,
        src,
        char: src === 'search' ? searchCharQuery : undefined,
        author: src === 'search' ? searchAuthor : undefined,
      },
      true,
    );
  }

  function close() {
    if (src === 'work') navigate({ name: 'work', workId, page: current?.page ?? 1, seq });
    else if (src === 'search') {
      if (searchCharQuery) navigate({ name: 'char', char: searchCharQuery });
      else navigate({ name: 'home' });
    } else navigate({ name: 'mine', tab: src });
  }

  const goRef = useRef(go);
  goRef.current = go;
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    if (showReport) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') goRef.current(1);
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') goRef.current(-1);
      else if (e.key === 'Escape') closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showReport]);

  const inFav = useMemo(
    () => favorites.some((x) => x.work === workId && x.seq === seq),
    [favorites, workId, seq],
  );
  const inPlan = useMemo(
    () => practice.some((x) => x.work === workId && x.seq === seq),
    [practice, workId, seq],
  );
  const isReported = useMemo(
    () => reports.some((x) => x.work === workId && x.seq === seq),
    [reports, workId, seq],
  );

  // 預載相鄰單字
  useEffect(() => {
    if (index < 0 || items.length < 2) return;
    for (const d of [1, -1]) {
      const n = items[(index + d + items.length) % items.length];
      new Image().src = glyphImageUrl(n.work, n.seq);
    }
  }, [index, items.length]);

  const lastRef = useRef<Item | undefined>(undefined);
  if (current) lastRef.current = current;
  const last = lastRef.current;
  const cur: Item | undefined =
    current ?? (last && last.work === workId && last.seq === seq ? last : undefined);

  return (
    <div
      class={`practice-shell ${prefs.light ? 'light' : ''}`}
      onTouchStart={(e) => {
        if (compareMode && compare.photoUrl) return;
        touchX.current = e.touches[0].clientX;
      }}
      onTouchEnd={(e) => {
        if (compareMode && compare.photoUrl) return;
        if (touchX.current === null) return;
        const dx = e.changedTouches[0].clientX - touchX.current;
        touchX.current = null;
        if (Math.abs(dx) > 60) go(dx < 0 ? 1 : -1);
      }}
    >
      <div class="practice-top">
        <button type="button" class="practice-btn" onClick={close} aria-label="離開臨帖模式">
          ✕
        </button>
        <div class="practice-title">
          <strong>{cur?.char || '—'}</strong>
          <span>
            {work?.aliases[0] ?? work?.title ?? workId}
            {author ? `・${author.name}` : ''}
            {cur ? `・${SCRIPT_LABELS[cur.script]}` : ''}
          </span>
        </div>
        <div class="practice-count">
          {index >= 0 ? `${index + 1} / ${items.length}` : ''}
          <span class="practice-wake" title={wakeState === 'on' ? '螢幕保持開啟' : '無法保持螢幕開啟'}>
            {wakeState === 'on' ? '☀' : wakeState === 'unsupported' ? '' : '☾'}
          </span>
        </div>
      </div>

      <div class="practice-stage-wrap">
        <button type="button" class="practice-nav prev" onClick={() => go(-1)} aria-label="上一字">
          ‹
        </button>
        <div class="practice-stage">
          {cur ? (
            <>
              <img
                key={`${workId}-${seq}`}
                ref={imgRef}
                src={imgUrl}
                alt={`${cur.char}`}
                class={prefs.light !== isLightPaperWork(work) ? 'needs-invert' : ''}
                onLoad={onImageLoad}
                style={{
                  width: `${prefs.size}%`,
                  height: `${prefs.size}%`,
                  transform: `translate(${offset.tx}%, ${offset.ty}%)`,
                }}
                draggable={false}
              />
              {compareMode && compare.photoUrl && (
                <CompareOverlayLayer
                  photoUrl={compare.photoUrl}
                  state={compare.state}
                  onChange={compare.setState}
                />
              )}
              <GridOverlay mode={prefs.grid} inset={`${(100 - prefs.size) / 2}%`} />
            </>
          ) : (
            <div class="practice-empty">載入中…</div>
          )}
        </div>
        <button type="button" class="practice-nav next" onClick={() => go(1)} aria-label="下一字">
          ›
        </button>
      </div>

      {items.length === 0 && src !== 'work' && (
        <div class="practice-note">清單已空，請先加入單字。</div>
      )}

      {compareMode ? (
        <CompareControls
          photoUrl={compare.photoUrl}
          state={compare.state}
          onChange={compare.setState}
          onPickFile={compare.pickFile}
          onClearPhoto={compare.clearPhoto}
          onExit={() => setCompareMode(false)}
        />
      ) : (
        <div class="practice-controls">
          <div class="segmented" role="group" aria-label="輔助格">
            {(['none', 'mi', 'jiu'] as GridMode[]).map((m) => (
              <button
                key={m}
                type="button"
                class={prefs.grid === m ? 'active' : ''}
                onClick={() => setPrefs({ ...prefs, grid: m })}
              >
                {m === 'none' ? '無格' : m === 'mi' ? '米字格' : '九宮格'}
              </button>
            ))}
          </div>
          <div class="segmented" role="group" aria-label="底色">
            <button type="button" class={!prefs.light ? 'active' : ''} onClick={() => setPrefs({ ...prefs, light: false })}>
              拓本
            </button>
            <button type="button" class={prefs.light ? 'active' : ''} onClick={() => setPrefs({ ...prefs, light: true })}>
              黑字
            </button>
          </div>
          <label class="practice-size">
            大小
            <input
              type="range"
              min="50"
              max="100"
              value={prefs.size}
              onInput={(e) => setPrefs({ ...prefs, size: Number((e.target as HTMLInputElement).value) })}
            />
          </label>
          {cur && cur.char && (
            <div class="practice-actions">
              <button
                type="button"
                class="chip"
                onClick={() => setCompareMode(true)}
              >
                拍照對比
              </button>
              <button
                type="button"
                class={`chip ${inFav ? 'active' : ''}`}
                onClick={() => toggleInList('favorites', cur)}
              >
                {inFav ? '♥ 已收藏' : '♡ 收藏'}
              </button>
              <button
                type="button"
                class={`chip ${inPlan ? 'active' : ''}`}
                onClick={() => toggleInList('practice', cur)}
              >
                {inPlan ? '✓ 練字清單' : '＋ 練字清單'}
              </button>
              <button
                type="button"
                class={`chip ${isReported ? 'active' : ''}`}
                onClick={() => setShowReport(true)}
              >
                {isReported ? '⚑ 已報錯' : '⚑ 報錯'}
              </button>
            </div>
          )}
        </div>
      )}

      {showReport && cur && (
        <ReportSheet
          char={cur.char}
          workId={workId}
          workTitle={work?.aliases[0] ?? work?.title ?? workId}
          seq={seq}
          page={cur.page}
          script={cur.script}
          alreadyReported={isReported}
          onCancel={() => setShowReport(false)}
          onDone={(action) => {
            setShowReport(false);
            showToast(action === 'reported' ? '已報錯並於本機隱藏' : '已取消報錯');
          }}
        />
      )}

      {toast && <div class="toast">{toast}</div>}
    </div>
  );
}
