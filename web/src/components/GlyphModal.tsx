import { useState } from 'preact/hooks';
import { glyphImageUrl } from '../lib/data';
import { navigate } from '../lib/router';
import { SCRIPT_LABELS, type Author, type ScriptCode, type Work } from '../types';

export type GridMode = 'none' | 'mi' | 'jiu';

interface GlyphModalProps {
  char: string;
  queryChar?: string;
  work: Work;
  author?: Author;
  script: ScriptCode;
  page: number;
  seq: number;
  hidden?: boolean;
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
  onClose,
}: GlyphModalProps) {
  const [grid, setGrid] = useState<GridMode>('mi');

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

        <div class="modal-stage">
          <img src={glyphImageUrl(work.id, seq)} alt={`${work.title} ${char}`} />
          {grid !== 'none' && (
            <div class="grid-overlay" aria-hidden="true">
              <svg viewBox="0 0 100 100" preserveAspectRatio="none">
                {grid === 'mi' && (
                  <>
                    <line x1="50" y1="0" x2="50" y2="100" stroke="rgba(179,58,43,0.45)" stroke-width="0.6" stroke-dasharray="2 2" />
                    <line x1="0" y1="50" x2="100" y2="50" stroke="rgba(179,58,43,0.45)" stroke-width="0.6" stroke-dasharray="2 2" />
                    <line x1="0" y1="0" x2="100" y2="100" stroke="rgba(179,58,43,0.35)" stroke-width="0.5" stroke-dasharray="2 2" />
                    <line x1="100" y1="0" x2="0" y2="100" stroke="rgba(179,58,43,0.35)" stroke-width="0.5" stroke-dasharray="2 2" />
                  </>
                )}
                {grid === 'jiu' && (
                  <>
                    <line x1="33.33" y1="0" x2="33.33" y2="100" stroke="rgba(179,58,43,0.45)" stroke-width="0.6" stroke-dasharray="2 2" />
                    <line x1="66.66" y1="0" x2="66.66" y2="100" stroke="rgba(179,58,43,0.45)" stroke-width="0.6" stroke-dasharray="2 2" />
                    <line x1="0" y1="33.33" x2="100" y2="33.33" stroke="rgba(179,58,43,0.45)" stroke-width="0.6" stroke-dasharray="2 2" />
                    <line x1="0" y1="66.66" x2="100" y2="66.66" stroke="rgba(179,58,43,0.45)" stroke-width="0.6" stroke-dasharray="2 2" />
                  </>
                )}
              </svg>
            </div>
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
            {hidden && (
              <div style={{ color: 'var(--seal)' }}>
                自動檢查標記：原拓殘缺、模糊或受遮蔽（不列入單字搜尋）
              </div>
            )}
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
    </div>
  );
}
