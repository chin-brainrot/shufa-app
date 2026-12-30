import { useEffect, useState } from 'preact/hooks';
import { glyphImageUrl, isLightPaperWork, loadImageForCanvas } from '../lib/data';
import { computeInkOffset, type InkOffset } from '../lib/inkCenter';
import { getTransparentInkUrl, renderTransparentInkCanvas, type InkTone } from '../lib/inkPaper';
import { navigate } from '../lib/router';
import { clearBench, glyphKey, removeFromBench, useBench, type BenchGlyph } from '../lib/storage';
import { useModalBehavior } from '../lib/useModal';
import { useToast } from '../lib/useToast';
import { SCRIPT_LABELS, type AppData } from '../types';
import { GridOverlay, type GridMode } from './GridOverlay';

type BenchViewMode = 'side' | 'overlay';
type PaperStyle = 'paper' | 'rubbing' | 'raw';

interface ProcessedBenchGlyph {
  offset: InkOffset;
  blackUrl: string | null;
  whiteUrl: string | null;
  redUrl: string | null;
}

export function CompareBenchBar({ data, onOpen }: { data: AppData; onOpen: () => void }) {
  const bench = useBench();
  if (bench.length === 0) return null;

  return (
    <div class="bench-dock" role="region" aria-label="比字台已選單字">
      <div class="bench-dock-thumbs">
        {bench.map((g) => {
          const work = data.workMap.get(g.work);
          const author = work ? data.authorMap.get(work.author) : undefined;
          return (
            <div
              key={glyphKey(g)}
              class={`bench-dock-item ${isLightPaperWork(work) ? 'light-paper' : ''}`}
              title={`${g.char}・${author?.name ?? ''}《${work?.aliases[0] ?? work?.title ?? g.work}》`}
            >
              <img src={glyphImageUrl(g.work, g.seq)} alt={g.char} />
              <button
                type="button"
                class="bench-dock-remove"
                aria-label={`移除 ${g.char}`}
                onClick={() => removeFromBench(g)}
              >
                ×
              </button>
            </div>
          );
        })}
      </div>
      <div class="bench-dock-actions">
        <span class="bench-dock-count">比字台 {bench.length}/4</span>
        <button type="button" class="btn-primary btn-seal bench-dock-open" onClick={onOpen}>
          並排比對
        </button>
        <button
          type="button"
          class="bench-dock-clear"
          onClick={clearBench}
          aria-label="清空比字台"
          title="清空比字台"
        >
          清空
        </button>
      </div>
    </div>
  );
}

function drawGridOnCanvas(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  mode: GridMode,
  strokeColor: string,
) {
  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = Math.max(1.5, size * 0.004);
  ctx.strokeRect(x, y, size, size);
  if (mode !== 'none') {
    ctx.setLineDash([size * 0.02, size * 0.02]);
    ctx.beginPath();
    if (mode === 'mi') {
      ctx.moveTo(x + size / 2, y);
      ctx.lineTo(x + size / 2, y + size);
      ctx.moveTo(x, y + size / 2);
      ctx.lineTo(x + size, y + size / 2);
      ctx.moveTo(x, y);
      ctx.lineTo(x + size, y + size);
      ctx.moveTo(x + size, y);
      ctx.lineTo(x, y + size);
    } else {
      for (const f of [1 / 3, 2 / 3]) {
        ctx.moveTo(x + size * f, y);
        ctx.lineTo(x + size * f, y + size);
        ctx.moveTo(x, y + size * f);
        ctx.lineTo(x + size, y + size * f);
      }
    }
    ctx.stroke();
  }
  ctx.restore();
}

export function CompareBenchModal({ data, onClose }: { data: AppData; onClose: () => void }) {
  const bench = useBench();
  const [viewMode, setViewMode] = useState<BenchViewMode>('side');
  const [paperStyle, setPaperStyle] = useState<PaperStyle>('paper');
  const [grid, setGrid] = useState<GridMode>('mi');
  const [centerInk, setCenterInk] = useState<boolean>(true);
  const [overlayA, setOverlayA] = useState<number>(0);
  const [overlayB, setOverlayB] = useState<number>(1);
  const [redOpacity, setRedOpacity] = useState<number>(0.72);
  const [processed, setProcessed] = useState<Record<string, ProcessedBenchGlyph>>({});
  const [exporting, setExporting] = useState(false);
  const { toast, showToast } = useToast(2200);

  useModalBehavior(onClose, true);

  useEffect(() => {
    if (bench.length < 2 && viewMode === 'overlay') {
      setViewMode('side');
    }
    if (overlayA >= bench.length) setOverlayA(0);
    if (overlayB >= bench.length) setOverlayB(Math.min(1, Math.max(0, bench.length - 1)));
  }, [bench.length, viewMode, overlayA, overlayB]);

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      bench.map(async (g) => {
        const k = glyphKey(g);
        const src = glyphImageUrl(g.work, g.seq);
        const isLight = isLightPaperWork(data.workMap.get(g.work));
        const img = await loadImageForCanvas(src);
        if (!img) {
          return [k, { offset: { tx: 0, ty: 0 }, blackUrl: null, whiteUrl: null, redUrl: null }] as const;
        }
        const offset = computeInkOffset(img, src, isLight);
        const blackUrl = getTransparentInkUrl(img, src, { isLightPaper: isLight, tone: 'black' });
        const whiteUrl = getTransparentInkUrl(img, src, { isLightPaper: isLight, tone: 'white' });
        const redUrl = getTransparentInkUrl(img, src, { isLightPaper: isLight, tone: 'red' });
        return [k, { offset, blackUrl, whiteUrl, redUrl }] as const;
      }),
    ).then((entries) => {
      if (cancelled) return;
      const next: Record<string, ProcessedBenchGlyph> = {};
      for (const [k, val] of entries) next[k] = val;
      setProcessed(next);
    });
    return () => {
      cancelled = true;
    };
  }, [bench, data.workMap]);

  function labelFor(g: BenchGlyph): { authorName: string; workName: string } {
    const work = data.workMap.get(g.work);
    const author = work ? data.authorMap.get(work.author) : undefined;
    return {
      authorName: author ? `${author.dynasty}・${author.name}` : g.work,
      workName: `${work?.aliases[0] ?? work?.title ?? g.work}（${SCRIPT_LABELS[g.script]}）`,
    };
  }

  async function exportComparisonPng() {
    if (bench.length === 0) return;
    setExporting(true);
    try {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d')!;

      if (viewMode === 'overlay' && bench.length >= 2) {
        const gA = bench[overlayA] ?? bench[0];
        const gB = bench[overlayB] ?? bench[1];
        const W = 1200;
        const H = 1360;
        canvas.width = W;
        canvas.height = H;
        ctx.fillStyle = '#fcf9f2';
        ctx.fillRect(0, 0, W, H);

        const pad = 80;
        const box = W - pad * 2;
        ctx.fillStyle = '#f6f1e7';
        ctx.fillRect(pad, pad, box, box);
        drawGridOnCanvas(ctx, pad, pad, box, grid, 'rgba(179, 58, 43, 0.42)');

        const drawOverlayItem = async (g: BenchGlyph, tone: InkTone, alpha: number) => {
          const src = glyphImageUrl(g.work, g.seq);
          const isLight = isLightPaperWork(data.workMap.get(g.work));
          const img = await loadImageForCanvas(src);
          if (!img) return;
          const off = centerInk ? computeInkOffset(img, src, isLight) : { tx: 0, ty: 0 };
          const inkCanvas = renderTransparentInkCanvas(img, src, { isLightPaper: isLight, tone }) ?? img;
          const inner = box * 0.88;
          const sc = Math.min(inner / img.naturalWidth, inner / img.naturalHeight);
          const dw = img.naturalWidth * sc;
          const dh = img.naturalHeight * sc;
          const dx = (off.tx / 100) * inner;
          const dy = (off.ty / 100) * inner;
          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.drawImage(inkCanvas, pad + (box - dw) / 2 + dx, pad + (box - dh) / 2 + dy, dw, dh);
          ctx.restore();
        };

        await drawOverlayItem(gA, 'black', 0.92);
        await drawOverlayItem(gB, 'red', redOpacity);

        const lA = labelFor(gA);
        const lB = labelFor(gB);
        ctx.font = 'bold 30px "Noto Serif TC", "Songti TC", serif';
        ctx.fillStyle = '#1c1917';
        ctx.fillText(`■ 濃墨：${gA.char} — ${lA.authorName}《${lA.workName}》`, pad, pad + box + 64);
        ctx.fillStyle = '#b33a2b';
        ctx.fillText(`■ 朱墨：${gB.char} — ${lB.authorName}《${lB.workName}》`, pad, pad + box + 114);
      } else {
        const cols = bench.length <= 2 ? bench.length : 2;
        const rows = Math.ceil(bench.length / cols);
        const cell = 560;
        const capH = 96;
        const gap = 36;
        const pad = 56;
        const W = pad * 2 + cols * cell + (cols - 1) * gap;
        const H = pad * 2 + rows * (cell + capH) + (rows - 1) * gap;
        canvas.width = W;
        canvas.height = H;
        ctx.fillStyle = '#f6f1e7';
        ctx.fillRect(0, 0, W, H);

        for (let idx = 0; idx < bench.length; idx++) {
          const g = bench[idx];
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          const x = pad + col * (cell + gap);
          const y = pad + row * (cell + capH + gap);
          const work = data.workMap.get(g.work);
          const isLight = isLightPaperWork(work);

          const isDarkCell = paperStyle === 'rubbing' || (paperStyle === 'raw' && !isLight);
          ctx.fillStyle = isDarkCell ? '#171513' : '#fcf9f2';
          ctx.fillRect(x, y, cell, cell);

          const src = glyphImageUrl(g.work, g.seq);
          const img = await loadImageForCanvas(src);
          if (img) {
            const off = centerInk ? computeInkOffset(img, src, isLight) : { tx: 0, ty: 0 };
            let source: CanvasImageSource = img;
            if (paperStyle === 'paper') {
              source = renderTransparentInkCanvas(img, src, { isLightPaper: isLight, tone: 'black' }) ?? img;
            } else if (paperStyle === 'rubbing') {
              source = renderTransparentInkCanvas(img, src, { isLightPaper: isLight, tone: 'white' }) ?? img;
            }
            const inner = cell * 0.88;
            const sc = Math.min(inner / img.naturalWidth, inner / img.naturalHeight);
            const dw = img.naturalWidth * sc;
            const dh = img.naturalHeight * sc;
            const dx = (off.tx / 100) * inner;
            const dy = (off.ty / 100) * inner;
            ctx.save();
            ctx.beginPath();
            ctx.rect(x, y, cell, cell);
            ctx.clip();
            ctx.drawImage(source, x + (cell - dw) / 2 + dx, y + (cell - dh) / 2 + dy, dw, dh);
            ctx.restore();
          }

          drawGridOnCanvas(
            ctx,
            x,
            y,
            cell,
            grid,
            isDarkCell ? 'rgba(215, 95, 78, 0.55)' : 'rgba(179, 58, 43, 0.45)',
          );

          const lbl = labelFor(g);
          ctx.fillStyle = '#1c1917';
          ctx.font = 'bold 26px "Noto Serif TC", "Songti TC", serif';
          ctx.fillText(`${g.char}・${lbl.authorName}`, x + 4, y + cell + 38);
          ctx.fillStyle = '#57534e';
          ctx.font = '22px -apple-system, "PingFang TC", sans-serif';
          ctx.fillText(lbl.workName, x + 4, y + cell + 72);
        }
      }

      const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      if (!blob) throw new Error('無法匯出比對圖');
      const chars = Array.from(new Set(bench.map((b) => b.char))).join('');
      const file = new File([blob], `比字台-${chars || '對照'}.png`, { type: 'image/png' });
      const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
      if (nav.canShare?.({ files: [file] }) && /Mobi|Android|iPhone|iPad/.test(navigator.userAgent)) {
        try {
          await navigator.share({ files: [file], title: '書法比字對照' });
          return;
        } catch (err) {
          if ((err as Error).name === 'AbortError') return;
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      showToast('已匯出比字對照圖');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '匯出失敗');
    } finally {
      setExporting(false);
    }
  }

  return (
    <div
      class="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="多字比字台"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div class="modal-card bench-modal-card">
        <div class="modal-header">
          <div class="modal-char-heading">
            <span style={{ fontFamily: 'var(--font-serif)', fontSize: '20px', fontWeight: 700 }}>
              比字台
            </span>
            <span style={{ fontSize: '13px', color: 'var(--ink-muted)' }}>
              已選 {bench.length} / 4 字
            </span>
          </div>
          <button class="modal-close" type="button" onClick={onClose} aria-label="關閉">
            ×
          </button>
        </div>

        <div class="bench-toolbar">
          {bench.length >= 2 && (
            <div class="segmented" role="group" aria-label="比對模式">
              <button
                type="button"
                class={viewMode === 'side' ? 'active' : ''}
                onClick={() => setViewMode('side')}
              >
                並排對照
              </button>
              <button
                type="button"
                class={viewMode === 'overlay' ? 'active' : ''}
                onClick={() => setViewMode('overlay')}
              >
                雙色疊影
              </button>
            </div>
          )}

          {viewMode === 'side' && (
            <div class="segmented" role="group" aria-label="底色統一">
              <button
                type="button"
                class={paperStyle === 'paper' ? 'active' : ''}
                onClick={() => setPaperStyle('paper')}
              >
                白紙黑墨
              </button>
              <button
                type="button"
                class={paperStyle === 'rubbing' ? 'active' : ''}
                onClick={() => setPaperStyle('rubbing')}
              >
                統一拓本
              </button>
              <button
                type="button"
                class={paperStyle === 'raw' ? 'active' : ''}
                onClick={() => setPaperStyle('raw')}
              >
                原帖底色
              </button>
            </div>
          )}

          <div class="segmented" role="group" aria-label="輔助格">
            <button type="button" class={grid === 'mi' ? 'active' : ''} onClick={() => setGrid('mi')}>
              米字格
            </button>
            <button type="button" class={grid === 'jiu' ? 'active' : ''} onClick={() => setGrid('jiu')}>
              九宮格
            </button>
            <button type="button" class={grid === 'none' ? 'active' : ''} onClick={() => setGrid('none')}>
              無格
            </button>
          </div>

          <button
            type="button"
            class={`chip ${centerInk ? 'active' : ''}`}
            onClick={() => setCenterInk((v) => !v)}
          >
            {centerInk ? '✓ 重心對齊' : '重心對齊'}
          </button>
        </div>

        <div class="bench-body">
          {bench.length === 0 ? (
            <div class="state-box">
              <h3>比字台目前是空的</h3>
              <p>在查字結果卡片右上角點「⚖」或在單字詳情點「加入比對」，即可將 2～4 個字並排或雙色疊影比較。</p>
            </div>
          ) : viewMode === 'overlay' && bench.length >= 2 ? (
            <div class="bench-overlay-wrap">
              <div class="bench-overlay-pickers">
                <label>
                  <span class="bench-dot black" /> 濃墨底字
                  <select
                    value={overlayA}
                    onChange={(e) => setOverlayA(Number((e.currentTarget as HTMLSelectElement).value))}
                  >
                    {bench.map((g, idx) => {
                      const l = labelFor(g);
                      return (
                        <option key={glyphKey(g)} value={idx}>
                          {g.char} — {l.authorName}《{data.workMap.get(g.work)?.aliases[0] ?? g.work}》
                        </option>
                      );
                    })}
                  </select>
                </label>
                <label>
                  <span class="bench-dot red" /> 朱墨疊字
                  <select
                    value={overlayB}
                    onChange={(e) => setOverlayB(Number((e.currentTarget as HTMLSelectElement).value))}
                  >
                    {bench.map((g, idx) => {
                      const l = labelFor(g);
                      return (
                        <option key={glyphKey(g)} value={idx}>
                          {g.char} — {l.authorName}《{data.workMap.get(g.work)?.aliases[0] ?? g.work}》
                        </option>
                      );
                    })}
                  </select>
                </label>
                <label class="bench-opacity-slider">
                  <span>朱墨透明度 {Math.round(redOpacity * 100)}%</span>
                  <input
                    type="range"
                    min={15}
                    max={100}
                    value={Math.round(redOpacity * 100)}
                    onInput={(e) =>
                      setRedOpacity(Number((e.currentTarget as HTMLInputElement).value) / 100)
                    }
                  />
                </label>
              </div>

              {(() => {
                const gA = bench[overlayA] ?? bench[0];
                const gB = bench[overlayB] ?? bench[1];
                const pA = processed[glyphKey(gA)];
                const pB = processed[glyphKey(gB)];
                const offA = centerInk && pA ? pA.offset : { tx: 0, ty: 0 };
                const offB = centerInk && pB ? pB.offset : { tx: 0, ty: 0 };
                return (
                  <div class="bench-overlay-stage">
                    {pA?.blackUrl && (
                      <img
                        src={pA.blackUrl}
                        alt={gA.char}
                        style={{
                          opacity: 0.92,
                          transform: `translate(${offA.tx}%, ${offA.ty}%)`,
                        }}
                      />
                    )}
                    {pB?.redUrl && (
                      <img
                        src={pB.redUrl}
                        alt={gB.char}
                        style={{
                          opacity: redOpacity,
                          transform: `translate(${offB.tx}%, ${offB.ty}%)`,
                        }}
                      />
                    )}
                    <GridOverlay mode={grid} inset="4%" />
                  </div>
                );
              })()}
            </div>
          ) : (
            <div class={`bench-grid count-${bench.length}`}>
              {bench.map((g) => {
                const k = glyphKey(g);
                const work = data.workMap.get(g.work);
                const isLight = isLightPaperWork(work);
                const p = processed[k];
                const off = centerInk && p ? p.offset : { tx: 0, ty: 0 };
                const rawUrl = glyphImageUrl(g.work, g.seq);
                const displayUrl =
                  paperStyle === 'paper'
                    ? p?.blackUrl ?? rawUrl
                    : paperStyle === 'rubbing'
                      ? p?.whiteUrl ?? rawUrl
                      : rawUrl;
                const darkCell = paperStyle === 'rubbing' || (paperStyle === 'raw' && !isLight);
                const lbl = labelFor(g);

                return (
                  <div key={k} class="bench-cell">
                    <div class={`bench-cell-stage ${darkCell ? 'dark' : 'light'}`}>
                      <img
                        src={displayUrl}
                        alt={g.char}
                        style={{
                          transform: `translate(${off.tx}%, ${off.ty}%)`,
                        }}
                      />
                      <GridOverlay mode={grid} inset="5%" />
                      <button
                        type="button"
                        class="bench-cell-remove"
                        aria-label="從比字台移除"
                        onClick={() => removeFromBench(g)}
                      >
                        ×
                      </button>
                    </div>
                    <div class="bench-cell-caption">
                      <div>
                        <strong>{g.char}</strong>・{lbl.authorName}
                      </div>
                      <div class="bench-cell-work">
                        <span>{lbl.workName}</span>
                        <button
                          type="button"
                          class="bench-jump-link"
                          onClick={() => {
                            onClose();
                            navigate({ name: 'work', workId: g.work, page: g.page, seq: g.seq });
                          }}
                        >
                          原帖 ↗
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {bench.length > 0 && (
          <div class="bench-footer">
            <button type="button" class="btn-outline" onClick={clearBench}>
              清空全部
            </button>
            <button
              type="button"
              class="btn-primary btn-seal"
              disabled={exporting}
              onClick={exportComparisonPng}
            >
              {exporting ? '匯出中…' : '匯出對照圖 PNG'}
            </button>
          </div>
        )}
      </div>
      {toast && <div class="toast">{toast}</div>}
    </div>
  );
}
