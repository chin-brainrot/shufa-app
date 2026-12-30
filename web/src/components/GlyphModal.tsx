import { useEffect, useRef, useState } from 'preact/hooks';
import { glyphImageUrl, isLightPaperWork } from '../lib/data';
import { useInkCenter } from '../lib/inkCenter';
import { useReports } from '../lib/reports';
import { navigate, type PracticeSource } from '../lib/router';
import { MAX_BENCH, toggleInBench, toggleInList, useBench, useList } from '../lib/storage';
import { useModalBehavior } from '../lib/useModal';
import { useToast } from '../lib/useToast';
import { SCRIPT_LABELS, type Author, type ScriptCode, type SourceRecord, type Work } from '../types';
import { GridOverlay, type GridMode } from './GridOverlay';
import { ReportSheet } from './ReportSheet';

export type { GridMode };

export interface GlyphNavEntry {
  char: string;
  work: string;
  script: ScriptCode;
  page: number;
  seq: number;
}

interface GlyphModalProps {
  char: string;
  queryChar?: string;
  work: Work;
  author?: Author;
  source?: SourceRecord;
  script: ScriptCode;
  page: number;
  seq: number;
  hidden?: boolean;
  practiceSrc?: PracticeSource;
  searchAuthorFilter?: string;
  navItems?: GlyphNavEntry[];
  navIndex?: number;
  onNavigate?: (nextIndex: number) => void;
  onClose: () => void;
}

export function GlyphModal({
  char,
  queryChar,
  work,
  author,
  source,
  script,
  page,
  seq,
  hidden,
  practiceSrc = 'work',
  searchAuthorFilter,
  navItems,
  navIndex,
  onNavigate,
  onClose,
}: GlyphModalProps) {
  const favorites = useList('favorites');
  const plan = useList('practice');
  const bench = useBench();
  const reports = useReports();
  const { toast, showToast } = useToast(1800);
  const inFav = favorites.some((x) => x.work === work.id && x.seq === seq);
  const inPlan = plan.some((x) => x.work === work.id && x.seq === seq);
  const inBench = bench.some((x) => x.work === work.id && x.seq === seq);
  const reported = reports.some((x) => x.work === work.id && x.seq === seq);
  const saved = { char, work: work.id, seq, page, script };
  const [grid, setGrid] = useState<GridMode>('mi');
  const [showReport, setShowReport] = useState(false);
  const lightPaper = isLightPaperWork(work);
  const imgUrl = glyphImageUrl(work.id, seq);
  const { imgRef, offset, onImageLoad } = useInkCenter(imgUrl, lightPaper);
  const touchStartX = useRef<number | null>(null);

  const canNav = Boolean(navItems && navItems.length > 1 && navIndex !== undefined && onNavigate);

  function stepNav(delta: -1 | 1) {
    if (!navItems || navItems.length < 2 || navIndex === undefined || !onNavigate) return;
    const next = (navIndex + delta + navItems.length) % navItems.length;
    onNavigate(next);
  }

  const stepRef = useRef(stepNav);
  stepRef.current = stepNav;

  useEffect(() => {
    if (!canNav || showReport) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepRef.current(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepRef.current(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canNav, showReport]);

  useModalBehavior(onClose, !showReport);

  return (
    <div
      class="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`「${char}」單字詳情`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div class="modal-card">
        <div class="modal-header">
          <div class="modal-char-heading">
            <span class="modal-char-big">{char}</span>
            <span class="script-badge">{SCRIPT_LABELS[script]}</span>
            {queryChar && queryChar !== char && (
              <span style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                （由「{queryChar}」通查）
              </span>
            )}
            {canNav && navItems && navIndex !== undefined && (
              <span class="modal-nav-counter">
                {navIndex + 1} / {navItems.length}
              </span>
            )}
          </div>
          <button class="modal-close" type="button" onClick={onClose} aria-label="關閉">
            ×
          </button>
        </div>

        <div
          class={`modal-stage ${lightPaper ? 'light-paper' : ''}`}
          onTouchStart={(e) => {
            if (!canNav) return;
            touchStartX.current = e.touches[0].clientX;
          }}
          onTouchEnd={(e) => {
            if (!canNav || touchStartX.current === null) return;
            const dx = e.changedTouches[0].clientX - touchStartX.current;
            touchStartX.current = null;
            if (Math.abs(dx) > 48) stepNav(dx < 0 ? 1 : -1);
          }}
        >
          {canNav && (
            <button
              type="button"
              class="modal-stage-nav prev"
              onClick={() => stepNav(-1)}
              aria-label="上一個字形"
              title="上一個（←）"
            >
              ‹
            </button>
          )}
          <div class="modal-stage-inner">
            <img
              key={`${work.id}-${seq}`}
              ref={imgRef}
              src={imgUrl}
              alt={`${work.title} ${char}`}
              onLoad={onImageLoad}
              style={{
                transform: `translate(${offset.tx}%, ${offset.ty}%)`,
              }}
            />
            <GridOverlay mode={grid} />
          </div>
          {canNav && (
            <button
              type="button"
              class="modal-stage-nav next"
              onClick={() => stepNav(1)}
              aria-label="下一個字形"
              title="下一個（→）"
            >
              ›
            </button>
          )}
        </div>

        <div class="modal-body">
          <div class="grid-toggle-row">
            <span style={{ fontSize: '13px', color: 'var(--ink-secondary)' }}>輔助格</span>
            <div class="segmented" role="group" aria-label="輔助格">
              <button type="button" class={grid === 'none' ? 'active' : ''} onClick={() => setGrid('none')}>
                無
              </button>
              <button type="button" class={grid === 'mi' ? 'active' : ''} onClick={() => setGrid('mi')}>
                米字格
              </button>
              <button type="button" class={grid === 'jiu' ? 'active' : ''} onClick={() => setGrid('jiu')}>
                九宮格
              </button>
            </div>
          </div>

          <div class="modal-details">
            <div>
              <strong>{work.title}</strong>
              {author ? `・${author.dynasty} ${author.name}` : ''}
            </div>
            <div>
              第 {page} 頁・第 {seq} 字・{work.edition}
            </div>
            {source && (
              <div class="modal-source-line">
                <span>
                  典藏授權：{source.holder ? `${source.holder}・` : ''}
                  {source.license}
                </span>
                {source.url && (
                  <a href={source.url} target="_blank" rel="noopener noreferrer">
                    原件連結 ↗
                  </a>
                )}
              </div>
            )}
            {hidden && (
              <div style={{ color: 'var(--seal)' }}>
                自動檢查標記：原拓殘缺、模糊或受遮蔽（不列入單字搜尋）
              </div>
            )}
            {reported && (
              <div style={{ color: 'var(--seal)' }}>
                你已回報此字，已在本機隱藏（可至「練字 → 報錯」匯出或取消）
              </div>
            )}
          </div>

          <div class="modal-actions modal-actions-save">
            <button
              type="button"
              class={`chip ${inFav ? 'active' : ''}`}
              onClick={() => toggleInList('favorites', saved)}
            >
              {inFav ? '♥ 已收藏' : '♡ 收藏'}
            </button>
            <button
              type="button"
              class={`chip ${inPlan ? 'active' : ''}`}
              onClick={() => toggleInList('practice', saved)}
            >
              {inPlan ? '✓ 練字清單' : '＋ 練字清單'}
            </button>
            <button
              type="button"
              class={`chip ${inBench ? 'active' : ''}`}
              onClick={() => {
                const res = toggleInBench(saved);
                if (res === 'full') {
                  showToast(`比字台最多同時放 ${MAX_BENCH} 字`);
                } else if (res === 'added') {
                  showToast(`已加入比字台（${bench.length + 1}/${MAX_BENCH}）`);
                } else {
                  showToast('已從比字台移除');
                }
              }}
            >
              {inBench ? '⚖ 已在比字台' : '⚖ 加入比對'}
            </button>
            {!hidden && (
              <button
                type="button"
                class="chip"
                onClick={() => {
                  onClose();
                  navigate({
                    name: 'practice',
                    workId: work.id,
                    seq,
                    src: practiceSrc,
                    char: practiceSrc === 'search' ? queryChar ?? char : undefined,
                    author:
                      practiceSrc === 'search' && searchAuthorFilter && searchAuthorFilter !== 'all'
                        ? searchAuthorFilter
                        : undefined,
                  });
                }}
              >
                ✎ 臨帖
              </button>
            )}
            {!hidden && (
              <button
                type="button"
                class="chip"
                onClick={() => {
                  onClose();
                  navigate({
                    name: 'practice',
                    workId: work.id,
                    seq,
                    src: practiceSrc,
                    char: practiceSrc === 'search' ? queryChar ?? char : undefined,
                    author:
                      practiceSrc === 'search' && searchAuthorFilter && searchAuthorFilter !== 'all'
                        ? searchAuthorFilter
                        : undefined,
                    compare: true,
                  });
                }}
              >
                拍照對比
              </button>
            )}
            <button
              type="button"
              class={`chip ${reported ? 'active' : ''}`}
              onClick={() => setShowReport(true)}
            >
              {reported ? '⚑ 已報錯' : '⚑ 報錯'}
            </button>
          </div>

          <div class="modal-actions">
            <button
              type="button"
              class="btn-outline"
              onClick={() => {
                onClose();
                navigate({ name: 'char', char });
              }}
            >
              查此字
            </button>
            <button
              type="button"
              class="btn-primary btn-seal"
              onClick={() => {
                onClose();
                navigate({ name: 'work', workId: work.id, page, seq });
              }}
            >
              在字帖中檢視
            </button>
          </div>
        </div>
      </div>
      {showReport && (
        <ReportSheet
          char={char}
          workId={work.id}
          workTitle={work.aliases[0] ?? work.title}
          seq={seq}
          page={page}
          script={script}
          alreadyReported={reported}
          onCancel={() => setShowReport(false)}
          onDone={() => setShowReport(false)}
        />
      )}
      {toast && <div class="toast">{toast}</div>}
    </div>
  );
}
