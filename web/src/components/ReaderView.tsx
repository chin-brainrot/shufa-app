import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { glyphImageUrl, loadWorkGlyphs, pageImageUrl } from '../lib/data';
import { cacheWorkOffline, useOfflineWorks, type CacheProgress } from '../lib/offline';
import { useReports } from '../lib/reports';
import { navigate } from '../lib/router';
import { SCRIPT_LABELS, type AppData, type ReaderGlyph } from '../types';
import { ReportSheet } from './ReportSheet';

interface ReaderViewProps {
  data: AppData;
  workId: string;
  page: number;
  initialSeq?: number;
}

const ZOOM_STEPS = [0.6, 0.8, 1, 1.25, 1.5, 2, 2.5];

export function ReaderView({ data, workId, page, initialSeq }: ReaderViewProps) {
  const work = data.workMap.get(workId);
  const author = work ? data.authorMap.get(work.author) : undefined;

  const [allGlyphs, setAllGlyphs] = useState<ReaderGlyph[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [showBoxes, setShowBoxes] = useState<boolean>(true);
  const [selectedSeq, setSelectedSeq] = useState<number | null>(initialSeq ?? null);
  const [showReport, setShowReport] = useState(false);
  const [cacheProgress, setCacheProgress] = useState<CacheProgress | null>(null);
  const [toast, setToast] = useState('');
  const reports = useReports();
  const offlineWorks = useOfflineWorks();

  const reportedSeqSet = useMemo(() => {
    const set = new Set<number>();
    for (const r of reports) {
      if (r.work === workId) set.add(r.seq);
    }
    return set;
  }, [reports, workId]);

  const isCached = Boolean(work && offlineWorks[work.id]?.version === data.meta.version);

  function showToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2200);
  }

  const canvasRef = useRef<HTMLDivElement>(null);

  const totalPages = work?.pages.length ?? 0;
  const currentPage = Math.max(1, Math.min(page, totalPages || 1));
  const pageInfo = work?.pages[currentPage - 1];

  useEffect(() => {
    if (!work) return;
    let cancelled = false;
    setError(null);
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

  const pageGlyphs = useMemo(
    () => (allGlyphs ? allGlyphs.filter((g) => g.page === currentPage) : []),
    [allGlyphs, currentPage],
  );

  const selectedGlyph = useMemo(
    () => (selectedSeq !== null ? pageGlyphs.find((g) => g.seq === selectedSeq) ?? null : null),
    [pageGlyphs, selectedSeq],
  );

  // Scroll canvas to top when changing page
  useEffect(() => {
    if (canvasRef.current) {
      canvasRef.current.scrollTo({ top: 0, left: 0 });
    }
  }, [currentPage]);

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

  function goToPage(p: number) {
    const clamped = Math.max(1, Math.min(p, totalPages));
    setSelectedSeq(null);
    navigate({ name: 'work', workId: work!.id, page: clamped }, true);
  }

  function stepZoom(dir: -1 | 1) {
    if (dir === 1) {
      const next = ZOOM_STEPS.find((z) => z > zoom + 0.01);
      setZoom(next ?? ZOOM_STEPS[ZOOM_STEPS.length - 1]);
    } else {
      const prev = [...ZOOM_STEPS].reverse().find((z) => z < zoom - 0.01);
      setZoom(prev ?? ZOOM_STEPS[0]);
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
            disabled={zoom <= ZOOM_STEPS[0]}
            onClick={() => stepZoom(-1)}
            aria-label="縮小"
          >
            −
          </button>
          <button
            type="button"
            class="reader-btn reader-zoom-label"
            onClick={() => setZoom(1)}
            title="重設縮放"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            class="reader-btn"
            disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
            onClick={() => stepZoom(1)}
            aria-label="放大"
          >
            +
          </button>
        </div>
      </div>

      <div class="reader-body">
        <div class="reader-canvas" ref={canvasRef}>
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
            <div class="inspector-thumb">
              <img
                src={glyphImageUrl(work.id, selectedGlyph.seq)}
                alt={`${work.title} ${selectedGlyph.char}`}
              />
            </div>
            <div class="inspector-info">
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
                <button
                  type="button"
                  class="btn-outline"
                  onClick={() => setSelectedSeq(null)}
                >
                  關閉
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
