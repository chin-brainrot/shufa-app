import { useState } from 'preact/hooks';
import {
  REPORT_REASON_LABELS,
  reportGlyph,
  unreportGlyph,
  type ReportReason,
} from '../lib/reports';
import { useModalBehavior } from '../lib/useModal';
import type { ScriptCode } from '../types';

interface ReportSheetProps {
  char: string;
  workId: string;
  workTitle: string;
  seq: number;
  page: number;
  script: ScriptCode;
  alreadyReported: boolean;
  onDone: (action: 'reported' | 'unreported') => void;
  onCancel: () => void;
}

const REASONS: ReportReason[] = ['wrong_char', 'bad_crop', 'blurry', 'other'];

export function ReportSheet({
  char,
  workId,
  workTitle,
  seq,
  page,
  script,
  alreadyReported,
  onDone,
  onCancel,
}: ReportSheetProps) {
  const [reason, setReason] = useState<ReportReason>('wrong_char');
  const [note, setNote] = useState('');

  useModalBehavior(onCancel, true);

  function handleSubmit(e: Event) {
    e.preventDefault();
    reportGlyph({ work: workId, seq, char, page, script, reason, note });
    onDone('reported');
  }

  return (
    <div
      class="modal-backdrop report-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`報錯「${char}」`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <form class="modal-card report-card" onSubmit={handleSubmit}>
        <div class="modal-header">
          <div class="modal-char-heading">
            <span class="modal-char-big">{char}</span>
            <span style={{ fontSize: '14px', fontWeight: 600 }}>回報錯字</span>
          </div>
          <button type="button" class="modal-close" onClick={onCancel} aria-label="取消">
            ×
          </button>
        </div>

        <div class="modal-body">
          <div class="report-meta">
            {workTitle}・第 {page} 頁・第 {seq} 字
            <br />
            <span>送出後會立即在本機隱藏此字（不影響字帖閱讀器原圖）。</span>
          </div>

          <div class="report-reasons" role="radiogroup" aria-label="錯誤類型">
            {REASONS.map((r) => (
              <button
                key={r}
                type="button"
                class={`chip ${reason === r ? 'active' : ''}`}
                onClick={() => setReason(r)}
              >
                {REPORT_REASON_LABELS[r]}
              </button>
            ))}
          </div>

          <input
            type="text"
            class="report-note-input"
            placeholder="補充說明（選填，例如：應為「之」或切到右鄰字）"
            value={note}
            onInput={(e) => setNote((e.currentTarget as HTMLInputElement).value)}
            maxLength={80}
          />

          <div class="modal-actions" style={{ marginTop: '12px' }}>
            {alreadyReported ? (
              <button
                type="button"
                class="btn-outline"
                onClick={() => {
                  unreportGlyph({ work: workId, seq });
                  onDone('unreported');
                }}
              >
                取消報錯（恢復顯示）
              </button>
            ) : (
              <button type="button" class="btn-outline" onClick={onCancel}>
                取消
              </button>
            )}
            <button type="submit" class="btn-primary btn-seal">
              {alreadyReported ? '更新報錯' : '回報並隱藏'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
