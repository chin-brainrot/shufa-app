import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  expandVariants,
  glyphImageUrl,
  isLightPaperWork,
  loadWorkGlyphs,
  pageImageUrl,
  splitChars,
} from '../lib/data';
import { cacheWorkOffline, useOfflineWorks, type CacheProgress } from '../lib/offline';
import { useReports } from '../lib/reports';
import { navigate } from '../lib/router';
import {
  MAX_BENCH,
  saveReadingProgress,
  toggleInBench,
  toggleInList,
  useBench,
  useList,
} from '../lib/storage';
import { useToast } from '../lib/useToast';
import { SCRIPT_LABELS, type AppData, type ReaderGlyph } from '../types';
import { ReportSheet } from './ReportSheet';

interface ReaderViewProps {
  data: AppData;
  workId: string;
  page: number;
  initialSeq?: number;
}

const ZOOM_STEPS = [0.6, 0.8, 1, 1.25, 1.5, 2, 2.5];
const MIN_ZOOM = ZOOM_STEPS[0];
const MAX_ZOOM = ZOOM_STEPS[ZOOM_STEPS.length - 1];

interface InWorkMatch {
  seq: number;
  page: number;
  char: string;
  snippet: string;
}

export function ReaderView({ data, workId, page, initialSeq }: ReaderViewProps) {
  const work = data.workMap.get(workId);
  const author = work ? data.authorMap.get(work.author) : undefined;
  const source = work ? data.sourceMap.get(work.id) : undefined;

  const [allGlyphs, setAllGlyphs] = useState<ReaderGlyph[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [showBoxes, setShowBoxes] = useState<boolean>(true);
  const [selectedSeq, setSelectedSeq] = useState<number | null>(initialSeq ?? null);
  const [showReport, setShowReport] = useState(false);
  const [showSearchBar, setShowSearchBar] = useState(false);
  const [showInfoBar, setShowInfoBar] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [cacheProgress, setCacheProgress] = useState<CacheProgress | null>(null);
  const { toast, showToast } = useToast(2200);
  const reports = useReports();
  const offlineWorks = useOfflineWorks();
  const favorites = useList('favorites');
  const practice = useList('practice');
  const bench = useBench();

  const reportedSeqSet = useMemo(() => {
    const set = new Set<number>();
    for (const r of reports) {
      if (r.work === workId) set.add(r.seq);
    }
    return set;
  }, [reports, workId]);

  const isCached = Boolean(work && offlineWorks[work.id]?.version === data.meta.version);

  const canvasRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const pinchRef = useRef<{ dist: number; startZoom: number } | null>(null);

  const totalPages = work?.pages.length ?? 0;
  const currentPage = Math.max(1, Math.min(page, totalPages || 1));
  const pageInfo = work?.pages[currentPage - 1];

  useEffect(() => {
    if (!work) return;
    let cancelled = false;
    setError(null);
    setAllGlyphs(null);
    loadWorkGlyphs(work.id)
      .then((file) => {
        if (!cancelled) setAllGlyphs(file.glyphs);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [work?.id]);

  useEffect(() => {
    if (initialSeq !== undefined) {
      setSelectedSeq(initialSeq);
    }
  }, [initialSeq]);

  // Persist reading progress automatically
  useEffect(() => {
    if (!work) return;
    saveReadingProgress(work.id, currentPage, selectedSeq ?? undefined);
  }, [work?.id, currentPage, selectedSeq]);

  const pageGlyphs = useMemo(
    () => (allGlyphs ? allGlyphs.filter((g) => g.page === currentPage) : []),
    [allGlyphs, currentPage],
  );

  const selectedGlyph = useMemo(
    () => (selectedSeq !== null ? pageGlyphs.find((g) => g.seq === selectedSeq) ?? null : null),
    [pageGlyphs, selectedSeq],
  );

  // Full-text variant-aware search across the entire work
  const searchMatches = useMemo<InWorkMatch[]>(() => {
    if (!allGlyphs) return [];
    const qChars = splitChars(searchQuery.trim());
    if (qChars.length === 0) return [];
    const valid = allGlyphs.filter((g) => g.char.trim().length > 0);
    const charSets = qChars.map((ch) => {
      const { variants } = expandVariants(ch, data.variantMap, data.s2tMap, true);
      return new Set(variants);
    });

    const matches: InWorkMatch[] = [];
    const k = charSets.length;
    for (let i = 0; i <= valid.length - k; i++) {
      let ok = true;
      for (let j = 0; j < k; j++) {
        if (!charSets[j].has(valid[i + j].char)) {
          ok = false;
          break;
        }
      }
      if (ok) {
        const g = valid[i];
        const ctxStart = Math.max(0, i - 2);
        const ctxEnd = Math.min(valid.length, i + k + 3);
        const snippet = valid
          .slice(ctxStart, ctxEnd)
          .map((x) => x.char)
          .join('');
        matches.push({ seq: g.seq, page: g.page, char: g.char, snippet });
      }
    }
    return matches;
  }, [allGlyphs, searchQuery, data.variantMap, data.s2tMap]);

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [searchQuery]);

  const inFav = Boolean(
    selectedGlyph && favorites.some((x) => x.work === workId && x.seq === selectedGlyph.seq),
  );
  const inPlan = Boolean(
    selectedGlyph && practice.some((x) => x.work === workId && x.seq === selectedGlyph.seq),
  );
  const inBench = Boolean(
    selectedGlyph && bench.some((x) => x.work === workId && x.seq === selectedGlyph.seq),
  );

  // Scroll canvas to top when changing page WITHOUT a selected glyph; otherwise center on selected bbox
  useEffect(() => {
    const container = canvasRef.current;
    if (!container) return;
    if (selectedSeq === null) {
      container.scrollTo({ top: 0, left: 0 });
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      const target = container.querySelector<HTMLElement>(`[data-seq="${selectedSeq}"]`);
      if (target) {
        target.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [currentPage, selectedSeq, pageGlyphs.length]);

  // Keyboard navigation: Left/Right for pages, Ctrl/Cmd+F for in-work search, Escape to close inspector
  useEffect(() => {
    if (!work || showReport) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowSearchBar(true);
        window.setTimeout(() => searchInputRef.current?.focus(), 20);
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowLeft' && currentPage > 1) {
        goToPage(currentPage - 1);
      } else if (e.key === 'ArrowRight' && currentPage < totalPages) {
        goToPage(currentPage + 1);
      } else if (e.key === 'Escape') {
        if (selectedSeq !== null) setSelectedSeq(null);
        else if (showSearchBar) setShowSearchBar(false);
        else if (showInfoBar) setShowInfoBar(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [work?.id, currentPage, totalPages, selectedSeq, showReport, showSearchBar, showInfoBar]);

  if (!work || !pageInfo) {
    return (
      <div class="main">
        <div class="state-box">
          <h3>找不到此字帖</h3>
          <p style={{ marginBottom: '14px' }}>代號：{workId}</p>
          <button type="button" class="btn-outline" onClick={() => navigate({ name: 'works' })}>
            返回字帖清單
          </button>
        </div>
      </div>
    );
  }

  function goToPage(p: number, nextSeq: number | null = null) {
    const clamped = Math.max(1, Math.min(p, totalPages));
    setSelectedSeq(nextSeq);
    navigate(
      { name: 'work', workId: work!.id, page: clamped, seq: nextSeq ?? undefined },
      true,
    );
  }

  function jumpToMatch(idx: number) {
    if (searchMatches.length === 0) return;
    const norm = (idx + searchMatches.length) % searchMatches.length;
    setActiveMatchIdx(norm);
    const m = searchMatches[norm];
    goToPage(m.page, m.seq);
  }

  function stepZoom(dir: -1 | 1) {
    if (dir === 1) {
      const next = ZOOM_STEPS.find((z) => z > zoom + 0.01);
      setZoom(next ?? MAX_ZOOM);
    } else {
      const prev = [...ZOOM_STEPS].reverse().find((z) => z < zoom - 0.01);
      setZoom(prev ?? MIN_ZOOM);
    }
  }

  function onWheel(e: WheelEvent) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    setZoom((prev) => Number(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, prev * factor)).toFixed(2)));
  }

  function onTouchStart(e: TouchEvent) {
    if (e.touches.length === 2) {
      const [a, b] = [e.touches[0], e.touches[1]];
      pinchRef.current = {
        dist: Math.max(10, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
        startZoom: zoom,
      };
    }
  }

  function onTouchMove(e: TouchEvent) {
    if (e.touches.length === 2 && pinchRef.current) {
      e.preventDefault();
      const [a, b] = [e.touches[0], e.touches[1]];
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, pinchRef.current.startZoom * (d / pinchRef.current.dist)));
      setZoom(Number(next.toFixed(2)));
    }
  }

  function onTouchEnd(e: TouchEvent) {
    if (e.touches.length < 2) {
      pinchRef.current = null;
    }
  }

  async function handleCacheWork() {
    if (!work || cacheProgress) return;
    try {
      const res = await cacheWorkOffline(work, data.meta.version, (p) => setCacheProgress(p));
      if (res.failed > 0) {
        showToast(`已離線快取（${res.failed} 張失敗）`);
      } else {
        showToast(`已將《${work.aliases[0] ?? work.title}》存到離線快取`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '快取失敗');
    } finally {
      setCacheProgress(null);
    }
  }

  const baseDisplayWidth = Math.min(pageInfo.w, 680);
  const frameWidth = Math.round(baseDisplayWidth * zoom);

  return (
    <div class="reader-shell">
      <div class="reader-toolbar">
        <div class="reader-title-group">
          <button
            type="button"
            class="reader-btn"
            onClick={() => navigate({ name: 'works' })}
            aria-label="返回字帖清單"
          >
            ←
          </button>
          <div style={{ minWidth: 0 }}>
            <div class="reader-title">{work.title}</div>
            {author && (
              <div style={{ fontSize: '11px', color: 'var(--ink-muted)' }}>
                {author.dynasty}・{author.name}
              </div>
            )}
          </div>
        </div>

        <div class="reader-controls">
          <button
            type="button"
            class="reader-btn"
            disabled={currentPage <= 1}
            onClick={() => goToPage(currentPage - 1)}
            aria-label="上一頁"
          >
            ‹
          </button>
          <select
            class="reader-page-select"
            value={currentPage}
            onChange={(e) => goToPage(Number((e.currentTarget as HTMLSelectElement).value))}
            aria-label="選擇頁碼"
          >
            {work.pages.map((p) => (
              <option key={p.n} value={p.n}>
                {p.n} / {totalPages}
              </option>
            ))}
          </select>
          <button
            type="button"
            class="reader-btn"
            disabled={currentPage >= totalPages}
            onClick={() => goToPage(currentPage + 1)}
            aria-label="下一頁"
          >
            ›
          </button>

          <button
            type="button"
            class={`reader-btn ${showSearchBar ? 'active' : ''}`}
            onClick={() => {
              setShowSearchBar((v) => {
                const next = !v;
                if (next) window.setTimeout(() => searchInputRef.current?.focus(), 20);
                return next;
              });
            }}
            title="帖內搜尋字句（Ctrl/Cmd+F）"
          >
            搜
          </button>

          <button
            type="button"
            class={`reader-btn ${showInfoBar ? 'active' : ''}`}
            onClick={() => setShowInfoBar((v) => !v)}
            title="版本與典藏來源資訊"
          >
            典藏
          </button>

          <button
            type="button"
            class={`reader-btn ${isCached ? 'active' : ''}`}
            disabled={Boolean(cacheProgress)}
            onClick={handleCacheWork}
            title={isCached ? '已離線快取此字帖' : '下載此字帖離線使用'}
          >
            {cacheProgress
              ? `${Math.round((cacheProgress.done / Math.max(1, cacheProgress.total)) * 100)}%`
              : isCached
                ? '已離線'
                : '離線'}
          </button>

          <button
            type="button"
            class={`reader-btn ${showBoxes ? 'active' : ''}`}
            onClick={() => setShowBoxes((v) => !v)}
            title="顯示／隱藏字框"
          >
            框
          </button>

          <button
            type="button"
            class="reader-btn"
            disabled={zoom <= MIN_ZOOM}
            onClick={() => stepZoom(-1)}
            aria-label="縮小"
          >
            −
          </button>
          <button
            type="button"
            class="reader-btn reader-zoom-label"
            onClick={() => setZoom(1)}
            title="重設縮放（亦可用 Ctrl+滾輪／雙指縮放）"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            class="reader-btn"
            disabled={zoom >= MAX_ZOOM}
            onClick={() => stepZoom(1)}
            aria-label="放大"
          >
            +
          </button>
        </div>
      </div>

      {showSearchBar && (
        <div class="reader-subbar" role="search" aria-label="帖內搜字">
          <input
            ref={searchInputRef}
            type="search"
            class="reader-search-input"
            placeholder="輸入單字或詞句搜此帖（如：永和、道）"
            value={searchQuery}
            onInput={(e) => setSearchQuery((e.currentTarget as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && searchMatches.length > 0) {
                e.preventDefault();
                jumpToMatch(e.shiftKey ? activeMatchIdx - 1 : activeMatchIdx);
              }
            }}
          />
          {searchQuery.trim() && (
            <>
              <span class="reader-search-count">
                {searchMatches.length > 0
                  ? `${activeMatchIdx + 1} / ${searchMatches.length} 處`
                  : '無相符'}
              </span>
              {searchMatches.length > 0 && (
                <>
                  <button
                    type="button"
                    class="reader-btn"
                    onClick={() => jumpToMatch(activeMatchIdx - 1)}
                    aria-label="上一處"
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    class="reader-btn"
                    onClick={() => jumpToMatch(activeMatchIdx + 1)}
                    aria-label="下一處"
                  >
                    ›
                  </button>
                  <div class="reader-match-chips">
                    {searchMatches.slice(0, 12).map((m, idx) => (
                      <button
                        key={m.seq}
                        type="button"
                        class={`chip ${idx === activeMatchIdx && selectedSeq === m.seq ? 'active' : ''}`}
                        style={{ fontSize: '12px', padding: '2px 8px', flexShrink: 0 }}
                        onClick={() => jumpToMatch(idx)}
                      >
                        p.{m.page}「{m.snippet}」
                      </button>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
          <button
            type="button"
            class="reader-btn"
            onClick={() => setShowSearchBar(false)}
            aria-label="關閉搜尋列"
          >
            ✕
          </button>
        </div>
      )}

      {showInfoBar && (
        <div class="reader-subbar reader-info-bar">
          <div class="reader-info-text">
            <strong>{work.title}</strong>
            {work.year ? `（${work.year} 年）` : ''}・{work.edition}
            {source && (
              <>
                {' '}
                ｜ 授權：{source.holder ? `${source.holder}・` : ''}
                {source.license}
                {source.url && (
                  <>
                    {' '}
                    ・{' '}
                    <a href={source.url} target="_blank" rel="noopener noreferrer">
                      查看典藏原件 ↗
                    </a>
                  </>
                )}
              </>
            )}
          </div>
          <button
            type="button"
            class="reader-btn"
            onClick={() => setShowInfoBar(false)}
            aria-label="關閉典藏資訊"
          >
            ✕
          </button>
        </div>
      )}

      <div class="reader-body">
        <div
          class="reader-canvas"
          ref={canvasRef}
          onWheel={onWheel}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          onTouchCancel={onTouchEnd}
        >
          {error ? (
            <div class="state-box" style={{ maxWidth: '400px', margin: '40px auto' }}>
              <h3>載入失敗</h3>
              <p>{error}</p>
            </div>
          ) : (
            <div
              class="reader-page-frame"
              style={{
                width: `${frameWidth}px`,
                aspectRatio: `${pageInfo.w} / ${pageInfo.h}`,
              }}
            >
              <img
                src={pageImageUrl(work.id, currentPage)}
                alt={`${work.title} 第 ${currentPage} 頁`}
                draggable={false}
              />
              {pageGlyphs.map((g) => {
                const [x, y, w, h] = g.bbox;
                const isSelected = g.seq === selectedSeq;
                const isReported = reportedSeqSet.has(g.seq);
                return (
                  <button
                    key={g.seq}
                    type="button"
                    data-seq={g.seq}
                    class={`glyph-bbox ${!showBoxes && !isSelected ? 'no-outline' : ''} ${
                      g.hidden ? 'hidden-glyph' : ''
                    } ${isReported ? 'reported-glyph' : ''} ${isSelected ? 'selected' : ''}`}
                    style={{
                      left: `${(x / pageInfo.w) * 100}%`,
                      top: `${(y / pageInfo.h) * 100}%`,
                      width: `${(w / pageInfo.w) * 100}%`,
                      height: `${(h / pageInfo.h) * 100}%`,
                    }}
                    title={`${g.char}（第 ${g.seq} 字）`}
                    aria-label={`${g.char}，第 ${g.seq} 字`}
                    onClick={() => setSelectedSeq(isSelected ? null : g.seq)}
                  />
                );
              })}
            </div>
          )}
        </div>

        {selectedGlyph && (
          <aside class="reader-inspector" aria-label="單字釋文">
            <div class="inspector-header-row">
              <div class={`inspector-thumb ${isLightPaperWork(work) ? 'light-paper' : ''}`}>
                <img
                  src={glyphImageUrl(work.id, selectedGlyph.seq)}
                  alt={`${work.title} ${selectedGlyph.char}`}
                />
              </div>
              <div class="inspector-head-meta">
                <div class="inspector-char-row">
                  <span class="inspector-char">{selectedGlyph.char}</span>
                  <span class="script-badge">{SCRIPT_LABELS[selectedGlyph.script]}</span>
                </div>
                <div class="inspector-sub">
                  第 {selectedGlyph.page} 頁・第 {selectedGlyph.seq} 字
                </div>
                {selectedGlyph.hidden && (
                  <div class="inspector-note">
                    原拓殘缺、模糊或受遮蔽（不列入單字搜尋）
                  </div>
                )}
                {reportedSeqSet.has(selectedGlyph.seq) && (
                  <div class="inspector-note">
                    你已回報此字（本機搜尋已隱藏）
                  </div>
                )}
              </div>
              <button
                type="button"
                class="inspector-close"
                onClick={() => setSelectedSeq(null)}
                aria-label="關閉釋文面板"
              >
                ×
              </button>
            </div>
            <div class="inspector-footer-actions">
              <div class="inspector-actions-save">
                <button
                  type="button"
                  class={`chip ${inFav ? 'active' : ''}`}
                  onClick={() => {
                    const added = toggleInList('favorites', {
                      char: selectedGlyph.char,
                      work: work.id,
                      seq: selectedGlyph.seq,
                      page: selectedGlyph.page,
                      script: selectedGlyph.script,
                    });
                    showToast(added ? '已加入收藏' : '已取消收藏');
                  }}
                >
                  {inFav ? '♥ 已收藏' : '♡ 收藏'}
                </button>
                <button
                  type="button"
                  class={`chip ${inPlan ? 'active' : ''}`}
                  onClick={() => {
                    const added = toggleInList('practice', {
                      char: selectedGlyph.char,
                      work: work.id,
                      seq: selectedGlyph.seq,
                      page: selectedGlyph.page,
                      script: selectedGlyph.script,
                    });
                    showToast(added ? '已加入練字清單' : '已移出練字清單');
                  }}
                >
                  {inPlan ? '✓ 練字' : '＋ 練字'}
                </button>
                {!selectedGlyph.hidden && (
                  <button
                    type="button"
                    class={`chip ${inBench ? 'active' : ''}`}
                    onClick={() => {
                      const res = toggleInBench({
                        char: selectedGlyph.char,
                        work: work.id,
                        seq: selectedGlyph.seq,
                        page: selectedGlyph.page,
                        script: selectedGlyph.script,
                      });
                      if (res === 'full') showToast(`比字台最多放 ${MAX_BENCH} 字`);
                      else showToast(res === 'added' ? '已加入比字台' : '已從比字台移除');
                    }}
                  >
                    {inBench ? '✓ 比對' : '⚖ 比對'}
                  </button>
                )}
                {!selectedGlyph.hidden && (
                  <button
                    type="button"
                    class="chip"
                    onClick={() =>
                      navigate({ name: 'practice', workId: work.id, seq: selectedGlyph.seq, src: 'work' })
                    }
                  >
                    ✎ 臨帖
                  </button>
                )}
              </div>
              <div class="inspector-actions">
                <button
                  type="button"
                  class="btn-primary btn-seal"
                  onClick={() => navigate({ name: 'char', char: selectedGlyph.char })}
                >
                  查此字
                </button>
                <button
                  type="button"
                  class="btn-outline"
                  onClick={() => setShowReport(true)}
                >
                  {reportedSeqSet.has(selectedGlyph.seq) ? '已報錯' : '⚑ 報錯'}
                </button>
              </div>
            </div>
          </aside>
        )}
      </div>

      {pageGlyphs.length > 0 && (
        <div class="reader-page-strip" aria-label="本頁釋文">
          <span style={{ fontSize: '12px', color: 'var(--ink-muted)', flexShrink: 0 }}>
            第 {currentPage} 頁釋文：
          </span>
          <div>
            {pageGlyphs.map((g) => (
              <button
                key={g.seq}
                type="button"
                class={`reader-strip-char ${g.hidden ? 'hidden-glyph' : ''} ${
                  reportedSeqSet.has(g.seq) ? 'reported-glyph' : ''
                } ${g.seq === selectedSeq ? 'selected' : ''}`}
                onClick={() => setSelectedSeq(g.seq)}
              >
                {g.char}
              </button>
            ))}
          </div>
        </div>
      )}
      {showReport && selectedGlyph && (
        <ReportSheet
          char={selectedGlyph.char}
          workId={work.id}
          workTitle={work.aliases[0] ?? work.title}
          seq={selectedGlyph.seq}
          page={selectedGlyph.page}
          script={selectedGlyph.script}
          alreadyReported={reportedSeqSet.has(selectedGlyph.seq)}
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
