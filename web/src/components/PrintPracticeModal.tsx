import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { glyphImageUrl, isLightPaperWork, loadImageForCanvas } from '../lib/data';
import { computeInkOffset } from '../lib/inkCenter';
import { renderTransparentInkCanvas, type InkTone } from '../lib/inkPaper';
import { useModalBehavior } from '../lib/useModal';
import { useToast } from '../lib/useToast';
import type { AppData, ScriptCode } from '../types';
import type { GridMode } from './GridOverlay';

export interface PrintableGlyphItem {
  char: string;
  work: string;
  seq: number;
  script: ScriptCode;
}

type SheetTemplate = 'copy' | 'trace' | 'full';
type CellDensity = 'large' | 'medium';

interface PrintPracticeModalProps {
  data: AppData;
  items: PrintableGlyphItem[];
  title: string;
  defaultTemplate?: SheetTemplate;
  onClose: () => void;
}

function drawPracticeGridCell(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  grid: GridMode,
) {
  ctx.save();
  ctx.strokeStyle = 'rgba(185, 68, 54, 0.72)';
  ctx.lineWidth = Math.max(1.2, size * 0.008);
  ctx.strokeRect(x, y, size, size);

  if (grid !== 'none') {
    ctx.strokeStyle = 'rgba(185, 68, 54, 0.36)';
    ctx.lineWidth = Math.max(0.8, size * 0.005);
    ctx.setLineDash([size * 0.035, size * 0.03]);
    ctx.beginPath();
    if (grid === 'mi') {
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

export function PrintPracticeModal({
  data,
  items,
  title,
  defaultTemplate = 'copy',
  onClose,
}: PrintPracticeModalProps) {
  const [template, setTemplate] = useState<SheetTemplate>(defaultTemplate);
  const [grid, setGrid] = useState<GridMode>('mi');
  const [density, setDensity] = useState<CellDensity>('large');
  const [traceTone, setTraceTone] = useState<'trace-gray' | 'trace-red'>('trace-gray');
  const [pageIdx, setPageIdx] = useState<number>(0);
  const [busy, setBusy] = useState<boolean>(false);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const { toast, showToast } = useToast(2200);

  useModalBehavior(onClose, true);

  // Grid dimensions on A4 portrait (210 x 297 mm)
  const spec = density === 'large' ? { cols: 4, rows: 6 } : { cols: 6, rows: 8 };

  const pages = useMemo(() => {
    if (items.length === 0) return [[] as PrintableGlyphItem[]];
    const perPage = template === 'full' ? spec.cols * spec.rows : spec.rows;
    const maxPages = 16;
    const capped = items.slice(0, perPage * maxPages);
    const out: PrintableGlyphItem[][] = [];
    for (let i = 0; i < capped.length; i += perPage) {
      out.push(capped.slice(i, i + perPage));
    }
    return out;
  }, [items, template, spec.cols, spec.rows]);

  useEffect(() => {
    if (pageIdx >= pages.length) setPageIdx(0);
  }, [pages.length, pageIdx]);

  async function renderA4Page(
    canvas: HTMLCanvasElement,
    pageItems: PrintableGlyphItem[],
    pNum: number,
    totalPages: number,
    targetWidth: number,
  ) {
    const W = targetWidth;
    const H = Math.round((targetWidth * 297) / 210);
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    const marginX = W * 0.075;
    const headerTop = H * 0.048;
    const gridTop = H * 0.088;
    const footerBottom = H * 0.955;
    const availW = W - marginX * 2;
    const availH = footerBottom - gridTop;

    const rowLabelH = template === 'full' ? W * 0.018 : 0;
    const cellByW = availW / spec.cols;
    const cellByH = (availH - rowLabelH * spec.rows) / spec.rows;
    const cell = Math.floor(Math.min(cellByW, cellByH));
    const totalGridW = cell * spec.cols;
    const startX = Math.round((W - totalGridW) / 2);
    const rowStep = cell + rowLabelH + Math.max(0, Math.floor((availH - (cell + rowLabelH) * spec.rows) / Math.max(1, spec.rows - 1)));

    // Header
    ctx.fillStyle = '#1c1917';
    ctx.font = `bold ${Math.round(W * 0.022)}px "Noto Serif TC", "Songti TC", serif`;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText(title, startX, headerTop + W * 0.016);

    ctx.fillStyle = '#8a8175';
    ctx.font = `${Math.round(W * 0.013)}px -apple-system, "PingFang TC", sans-serif`;
    ctx.textAlign = 'right';
    const modeLabel =
      template === 'copy' ? '對臨字帖' : template === 'trace' ? '描紅字帖' : '集字範帖';
    ctx.fillText(
      `西英書法助手・${modeLabel}（第 ${pNum} / ${totalPages} 頁）`,
      startX + totalGridW,
      headerTop + W * 0.015,
    );

    const drawGlyphInBox = async (
      g: PrintableGlyphItem,
      bx: number,
      by: number,
      size: number,
      tone: InkTone,
      alpha: number,
    ) => {
      const src = glyphImageUrl(g.work, g.seq);
      const work = data.workMap.get(g.work);
      const isLight = isLightPaperWork(work);
      const img = await loadImageForCanvas(src);
      if (!img) return;
      const off = computeInkOffset(img, src, isLight);
      const inkCanvas = renderTransparentInkCanvas(img, src, { isLightPaper: isLight, tone }) ?? img;
      const inner = size * 0.84;
      const sc = Math.min(inner / img.naturalWidth, inner / img.naturalHeight);
      const dw = img.naturalWidth * sc;
      const dh = img.naturalHeight * sc;
      const dx = (off.tx / 100) * inner;
      const dy = (off.ty / 100) * inner;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.rect(bx, by, size, size);
      ctx.clip();
      ctx.drawImage(inkCanvas, bx + (size - dw) / 2 + dx, by + (size - dh) / 2 + dy, dw, dh);
      ctx.restore();
    };

    if (template === 'full') {
      for (let r = 0; r < spec.rows; r++) {
        for (let c = 0; c < spec.cols; c++) {
          const idx = r * spec.cols + c;
          const bx = startX + c * cell;
          const by = gridTop + r * rowStep;
          drawPracticeGridCell(ctx, bx, by, cell, grid);
          const item = pageItems[idx];
          if (item) {
            await drawGlyphInBox(item, bx, by, cell, 'black', 0.96);
            const work = data.workMap.get(item.work);
            const author = work ? data.authorMap.get(work.author) : undefined;
            ctx.fillStyle = '#57534e';
            ctx.font = `${Math.round(W * 0.011)}px -apple-system, "PingFang TC", sans-serif`;
            ctx.textAlign = 'center';
            ctx.fillText(
              `${item.char}・${author?.name ?? ''}`,
              bx + cell / 2,
              by + cell + rowLabelH * 0.78,
            );
          }
        }
      }
    } else {
      for (let r = 0; r < spec.rows; r++) {
        const by = gridTop + r * rowStep;
        const item = pageItems[r];
        for (let c = 0; c < spec.cols; c++) {
          const bx = startX + c * cell;
          drawPracticeGridCell(ctx, bx, by, cell, grid);
          if (item) {
            if (c === 0) {
              await drawGlyphInBox(item, bx, by, cell, 'black', 0.96);
              const work = data.workMap.get(item.work);
              const author = work ? data.authorMap.get(work.author) : undefined;
              ctx.save();
              ctx.fillStyle = 'rgba(87, 83, 78, 0.78)';
              ctx.font = `${Math.round(cell * 0.082)}px -apple-system, "PingFang TC", sans-serif`;
              ctx.textAlign = 'left';
              ctx.fillText(
                `${item.char} ${author?.name ?? ''}`,
                bx + cell * 0.04,
                by + cell * 0.95,
              );
              ctx.restore();
            } else if (template === 'trace') {
              await drawGlyphInBox(item, bx, by, cell, traceTone, traceTone === 'trace-red' ? 0.36 : 0.34);
            }
          }
        }
      }
    }
  }

  // Render live preview canvas
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    const temp = document.createElement('canvas');
    renderA4Page(temp, pages[pageIdx] ?? [], pageIdx + 1, pages.length, 920).then(() => {
      if (cancelled || !previewCanvasRef.current) return;
      const dst = previewCanvasRef.current;
      dst.width = temp.width;
      dst.height = temp.height;
      const dctx = dst.getContext('2d');
      dctx?.drawImage(temp, 0, 0);
    });
    return () => {
      cancelled = true;
    };
  }, [pages, pageIdx, template, grid, density, traceTone]);

  async function downloadCurrentPagePng() {
    setBusy(true);
    try {
      const hi = document.createElement('canvas');
      await renderA4Page(hi, pages[pageIdx] ?? [], pageIdx + 1, pages.length, 2480);
      const blob: Blob | null = await new Promise((r) => hi.toBlob(r, 'image/png'));
      if (!blob) throw new Error('無法產生 A4 圖檔');
      const fileName = `${title}-A4字帖-p${pageIdx + 1}.png`;
      const file = new File([blob], fileName, { type: 'image/png' });
      const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
      if (nav.canShare?.({ files: [file] }) && /Mobi|Android|iPhone|iPad/.test(navigator.userAgent)) {
        try {
          await navigator.share({ files: [file], title });
          return;
        } catch (err) {
          if ((err as Error).name === 'AbortError') return;
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2500);
      showToast('已下載 300 DPI A4 字帖 PNG');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '匯出失敗');
    } finally {
      setBusy(false);
    }
  }

  async function printAllPagesPdf() {
    const win = window.open('', '_blank');
    if (!win) {
      showToast('彈出視窗被阻擋，請改用「下載本頁 A4 PNG」');
      return;
    }
    setBusy(true);
    try {
      win.document.write(
        '<!doctype html><html><head><meta charset="utf-8"><title>準備 A4 字帖列印中…</title></head><body style="font-family:sans-serif;padding:32px;color:#444;">正在產生高解析度 A4 字帖頁面，請稍候…</body></html>',
      );
      const dataUrls: string[] = [];
      for (let i = 0; i < pages.length; i++) {
        const hi = document.createElement('canvas');
        await renderA4Page(hi, pages[i], i + 1, pages.length, 2100);
        dataUrls.push(hi.toDataURL('image/png'));
      }
      const imgsHtml = dataUrls
        .map((u) => `<div class="page"><img src="${u}" alt="A4 page" /></div>`)
        .join('');
      win.document.open();
      win.document.write(`<!doctype html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8" />
  <title>${title} - A4 字帖</title>
  <style>
    @page { size: A4 portrait; margin: 0; }
    html, body { margin: 0; padding: 0; background: #e5e0d5; }
    .page {
      width: 210mm;
      height: 297mm;
      margin: 8mm auto;
      background: #fff;
      box-shadow: 0 2px 12px rgba(0,0,0,0.15);
      page-break-after: always;
      break-after: page;
    }
    .page:last-child { page-break-after: auto; break-after: auto; }
    .page img { width: 100%; height: 100%; display: block; object-fit: contain; }
    @media print {
      html, body { background: #fff; }
      .page { margin: 0; box-shadow: none; }
    }
  </style>
</head>
<body>${imgsHtml}</body>
</html>`);
      win.document.close();
      window.setTimeout(() => {
        win.focus();
        win.print();
      }, 350);
    } catch (err) {
      win.close();
      showToast(err instanceof Error ? err.message : '列印準備失敗');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      class="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="匯出 A4 臨摹／描紅字帖"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div class="modal-card print-modal-card">
        <div class="modal-header">
          <div class="modal-char-heading">
            <span style={{ fontFamily: 'var(--font-serif)', fontSize: '19px', fontWeight: 700 }}>
              A4 可列印字帖／描紅紙
            </span>
            <span style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
              共 {items.length} 字・{pages.length} 頁
            </span>
          </div>
          <button class="modal-close" type="button" onClick={onClose} aria-label="關閉">
            ×
          </button>
        </div>

        <div class="bench-toolbar">
          <div class="segmented" role="group" aria-label="字帖版型">
            <button
              type="button"
              class={template === 'copy' ? 'active' : ''}
              onClick={() => setTemplate('copy')}
            >
              對臨（左範右空）
            </button>
            <button
              type="button"
              class={template === 'trace' ? 'active' : ''}
              onClick={() => setTemplate('trace')}
            >
              描紅（淡墨底）
            </button>
            <button
              type="button"
              class={template === 'full' ? 'active' : ''}
              onClick={() => setTemplate('full')}
            >
              滿排範字
            </button>
          </div>

          <div class="segmented" role="group" aria-label="格線">
            <button type="button" class={grid === 'mi' ? 'active' : ''} onClick={() => setGrid('mi')}>
              米字格
            </button>
            <button type="button" class={grid === 'jiu' ? 'active' : ''} onClick={() => setGrid('jiu')}>
              九宮格
            </button>
            <button type="button" class={grid === 'none' ? 'active' : ''} onClick={() => setGrid('none')}>
              方格
            </button>
          </div>

          <div class="segmented" role="group" aria-label="字格大小">
            <button
              type="button"
              class={density === 'large' ? 'active' : ''}
              onClick={() => setDensity('large')}
            >
              大格 (4×6)
            </button>
            <button
              type="button"
              class={density === 'medium' ? 'active' : ''}
              onClick={() => setDensity('medium')}
            >
              中格 (6×8)
            </button>
          </div>

          {template === 'trace' && (
            <div class="segmented" role="group" aria-label="描紅墨色">
              <button
                type="button"
                class={traceTone === 'trace-gray' ? 'active' : ''}
                onClick={() => setTraceTone('trace-gray')}
              >
                淡灰墨
              </button>
              <button
                type="button"
                class={traceTone === 'trace-red' ? 'active' : ''}
                onClick={() => setTraceTone('trace-red')}
              >
                淡朱紅
              </button>
            </div>
          )}
        </div>

        <div class="print-preview-body">
          {pages.length > 1 && (
            <div class="print-page-switcher">
              <button
                type="button"
                class="reader-btn"
                disabled={pageIdx <= 0}
                onClick={() => setPageIdx((p) => Math.max(0, p - 1))}
              >
                ‹
              </button>
              <span>
                預覽第 <strong>{pageIdx + 1}</strong> / {pages.length} 頁
              </span>
              <button
                type="button"
                class="reader-btn"
                disabled={pageIdx >= pages.length - 1}
                onClick={() => setPageIdx((p) => Math.min(pages.length - 1, p + 1))}
              >
                ›
              </button>
            </div>
          )}
          <div class="print-canvas-wrap">
            <canvas ref={previewCanvasRef} class="print-preview-canvas" />
          </div>
        </div>

        <div class="bench-footer">
          <button
            type="button"
            class="btn-outline"
            disabled={busy || items.length === 0}
            onClick={downloadCurrentPagePng}
          >
            {busy ? '處理中…' : `下載本頁 A4 PNG`}
          </button>
          <button
            type="button"
            class="btn-primary btn-seal"
            disabled={busy || items.length === 0}
            onClick={printAllPagesPdf}
          >
            {busy ? '產生中…' : `列印／存成 PDF（共 ${pages.length} 頁）`}
          </button>
        </div>
      </div>
      {toast && <div class="toast">{toast}</div>}
    </div>
  );
}
