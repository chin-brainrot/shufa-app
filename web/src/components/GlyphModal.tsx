import { useState } from 'preact/hooks';
import { glyphImageUrl, isLightPaperWork } from '../lib/data';
import { useInkCenter } from '../lib/inkCenter';
import { useReports } from '../lib/reports';
import { navigate } from '../lib/router';
import { toggleInList, useList } from '../lib/storage';
import { useModalBehavior } from '../lib/useModal';
import { SCRIPT_LABELS, type Author, type ScriptCode, type Work } from '../types';
import { GridOverlay, type GridMode } from './GridOverlay';
import { ReportSheet } from './ReportSheet';

export type { GridMode };

interface GlyphModalProps {
  char: string;
  queryChar?: string;
  work: Work;
  author?: Author;
  script: ScriptCode;
  page: number;
  seq: number;
  hidden?: boolean;
  practiceSrc?: 'favorites' | 'practice' | 'work';
  onClose: () => void;
}

export function GlyphModal({
  char,
  queryChar,
  work,
  author,
  script,
  page,
  seq,
  hidden,
  practiceSrc = 'work',
  onClose,
}: GlyphModalProps) {
  const favorites = useList('favorites');
  const plan = useList('practice');
  const reports = useReports();
  const inFav = favorites.some((x) => x.work === work.id && x.seq === seq);
  const inPlan = plan.some((x) => x.work === work.id && x.seq === seq);
  const reported = reports.some((x) => x.work === work.id && x.seq === seq);
  const saved = { char, work: work.id, seq, page, script };
  const [grid, setGrid] = useState<GridMode>('mi');
  const [showReport, setShowReport] = useState(false);
  const imgUrl = glyphImageUrl(work.id, seq);
  const { imgRef, offset, onImageLoad } = useInkCenter(imgUrl);
  const lightPaper = isLightPaperWork(work);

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
                （由「{queryChar}」異體通查）
              </span>
            )}
          </div>
          <button class="modal-close" type="button" onClick={onClose} aria-label="關閉">
            ×
          </button>
        </div>

        <div class={`modal-stage ${lightPaper ? 'light-paper' : ''}`}>
          <div class="modal-stage-inner">
            <img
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
            {!hidden && (
              <button
                type="button"
                class="chip"
                onClick={() => {
                  onClose();
                  navigate({ name: 'practice', workId: work.id, seq, src: practiceSrc });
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
                  navigate({ name: 'practice', workId: work.id, seq, src: practiceSrc, compare: true });
                }}
              >
                對比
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
    </div>
  );
}
