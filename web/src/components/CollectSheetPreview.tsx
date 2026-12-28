import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  computeSheetLayout,
  defaultFontSizeForPaper,
  PAPER_PRESETS,
  type LayoutInputItem,
  type SizingMode,
} from '../lib/collectLayout';
import { glyphImageUrl } from '../lib/data';
import { computeInkOffset } from '../lib/inkCenter';
import { getTransparentInkUrl, renderTransparentInkCanvas } from '../lib/inkPaper';
import { SCRIPT_LABELS, type AppData, type CharGlyphEntry } from '../types';

export type CollectCand = CharGlyphEntry & { char: string };

export interface SheetCellItem {
  key: string;
  char: string;
  lineBreakBefore: boolean;
  glyph?: CollectCand;
  isFill: boolean;
  totalOpts: number;
}

interface CollectSheetPreviewProps {
  data: AppData;
  items: SheetCellItem[];
  committed: string;
  onPickCell: (key: string) => void;
  showToast: (msg: string) => void;
}

interface ProcessedGlyphInfo {
  inkUrl: string | null;
  tx: number;
  ty: number;
}

function SheetGlyphNode({
  item,
  xPct,
  yPct,
  wPct,
  hPct,
  overflow,
  showInkUnified,
  title,
  onClick,
}: {
  item: SheetCellItem;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  overflow: boolean;
  showInkUnified: boolean;
  title: string;
  onClick: () => void;
}) {
  const g = item.glyph;
  const src = g ? glyphImageUrl(g.work, g.seq) : '';
  const [info, setInfo] = useState<ProcessedGlyphInfo>({ inkUrl: null, tx: 0, ty: 0 });

  useEffect(() => {
    if (!src) {
      setInfo({ inkUrl: null, tx: 0, ty: 0 });
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      const offset = computeInkOffset(img, src);
      const inkUrl = showInkUnified ? getTransparentInkUrl(img, src) : null;
      setInfo({ inkUrl, tx: offset.tx, ty: offset.ty });
    };
    img.src = src;
    return () => {
      cancelled = true;
    };
  }, [src, showInkUnified]);

  const style = {
    left: `${xPct.toFixed(4)}%`,
    top: `${yPct.toFixed(4)}%`,
    width: `${wPct.toFixed(4)}%`,
    height: `${hPct.toFixed(4)}%`,
  };

  if (!g) {
    return (
      <div
        class={`sheet-glyph sheet-glyph-missing ${overflow ? 'overflow' : ''}`}
        style={style}
        title="目前字帖未收錄此字"
      >
        <span>{item.char}</span>
      </div>
    );
  }

  const displaySrc = showInkUnified && info.inkUrl ? info.inkUrl : src;

  return (
    <button
      type="button"
      class={`sheet-glyph ${item.isFill ? 'is-fill' : ''} ${overflow ? 'overflow' : ''}`}
      style={style}
      title={title}
      onClick={onClick}
    >
      <img
        src={displaySrc}
        alt={item.char}
        draggable={false}
        style={{
          transform: `translate(${info.tx}%, ${info.ty}%)`,
        }}
      />
    </button>
  );
}

export function CollectSheetPreview({
  data,
  items,
  committed,
  onPickCell,
  showToast,
}: CollectSheetPreviewProps) {
  const [presetId, setPresetId] = useState<string>('vertical-4chi');
  const [widthCm, setWidthCm] = useState<number>(69);
  const [heightCm, setHeightCm] = useState<number>(138);
  const [fontSizeCm, setFontSizeCm] = useState<number>(() =>
    defaultFontSizeForPaper(69, 138, Math.max(1, items.length)),
  );
  const [marginCm, setMarginCm] = useState<number>(6);
  const [charGapRatio, setCharGapRatio] = useState<number>(0.14);
  const [colGapRatio, setColGapRatio] = useState<number>(0.36);
  const [sizingMode, setSizingMode] = useState<SizingMode>('natural');
  const [naturalStrength, setNaturalStrength] = useState<number>(0.85);
  const [respectBreaks, setRespectBreaks] = useState<boolean>(false);
  const [showGuides, setShowGuides] = useState<boolean>(true);
  const [showInkUnified, setShowInkUnified] = useState<boolean>(true);
  const [exporting, setExporting] = useState<boolean>(false);

  // Re-fit default font size gently when text length changes dramatically
  useEffect(() => {
    setFontSizeCm(defaultFontSizeForPaper(widthCm, heightCm, Math.max(1, items.length)));
  }, [committed]);

  const itemMap = useMemo(() => {
    const m = new Map<string, SheetCellItem>();
    for (const it of items) m.set(it.key, it);
    return m;
  }, [items]);

  const layoutInputs: LayoutInputItem[] = useMemo(
    () =>
      items.map((it) => ({
        key: it.key,
        char: it.char,
        rw: it.glyph?.rw,
        rh: it.glyph?.rh,
        lineBreakBefore: it.lineBreakBefore,
      })),
    [items],
  );

  const marginTopCm = Math.min(heightCm * 0.25, Math.round(marginCm * 1.25 * 10) / 10);
  const marginBottomCm = Math.min(heightCm * 0.25, Math.round(marginCm * 1.15 * 10) / 10);
  const marginXCm = Math.min(widthCm * 0.25, marginCm);

  const layout = useMemo(
    () =>
      computeSheetLayout(layoutInputs, {
        widthCm,
        heightCm,
        fontSizeCm,
        marginTopCm,
        marginBottomCm,
        marginXCm,
        charGapRatio,
        colGapRatio,
        sizingMode,
        naturalStrength,
        respectBreaks,
      }),
    [
      layoutInputs,
      widthCm,
      heightCm,
      fontSizeCm,
      marginTopCm,
      marginBottomCm,
      marginXCm,
      charGapRatio,
      colGapRatio,
      sizingMode,
      naturalStrength,
      respectBreaks,
    ],
  );

  function selectPreset(id: string) {
    setPresetId(id);
    const p = PAPER_PRESETS.find((x) => x.id === id);
    if (p) {
      setWidthCm(p.widthCm);
      setHeightCm(p.heightCm);
      setFontSizeCm(defaultFontSizeForPaper(p.widthCm, p.heightCm, Math.max(1, items.length)));
    }
  }

  function autoFitFontSize() {
    // Binary search largest fontSizeCm (step 0.5) with zero overflow
    let best = 2.5;
    for (let s = 22; s >= 2.5; s -= 0.5) {
      const test = computeSheetLayout(layoutInputs, {
        widthCm,
        heightCm,
        fontSizeCm: s,
        marginTopCm,
        marginBottomCm,
        marginXCm,
        charGapRatio,
        colGapRatio,
        sizingMode,
        naturalStrength,
        respectBreaks,
      });
      if (test.overflowChars === 0) {
        best = s;
        break;
      }
    }
    setFontSizeCm(best);
    showToast(`已自動適配基準字徑：${best} cm`);
  }

  async function exportSheetImage() {
    if (layout.glyphs.length === 0) return;
    setExporting(true);
    try {
      const maxEdge = 3000;
      const pxPerCm = maxEdge / Math.max(layout.widthCm, layout.heightCm);
      const W = Math.round(layout.widthCm * pxPerCm);
      const H = Math.round(layout.heightCm * pxPerCm);

      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d')!;

      // White Xuan paper background
      ctx.fillStyle = '#fcfaf5';
      ctx.fillRect(0, 0, W, H);

      // Subtle paper border & optional guides
      if (showGuides) {
        ctx.save();
        ctx.strokeStyle = 'rgba(160, 145, 125, 0.28)';
        ctx.lineWidth = Math.max(1, pxPerCm * 0.08);
        ctx.strokeRect(
          marginXCm * pxPerCm,
          marginTopCm * pxPerCm,
          layout.innerW * pxPerCm,
          layout.innerH * pxPerCm,
        );
        ctx.setLineDash([pxPerCm * 0.4, pxPerCm * 0.4]);
        for (const col of layout.columns) {
          if (col.overflow) continue;
          const cx = col.centerX * pxPerCm;
          ctx.beginPath();
          ctx.moveTo(cx, marginTopCm * pxPerCm);
          ctx.lineTo(cx, (layout.heightCm - marginBottomCm) * pxPerCm);
          ctx.stroke();
        }
        ctx.restore();
      }

      const loadImg = (src: string) =>
        new Promise<HTMLImageElement | null>((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => resolve(img);
          img.onerror = () => resolve(null);
          img.src = src;
        });

      await Promise.all(
        layout.glyphs.map(async (pg) => {
          if (pg.overflow) return;
          const it = itemMap.get(pg.key);
          const x = pg.x * pxPerCm;
          const y = pg.y * pxPerCm;
          const w = pg.w * pxPerCm;
          const h = pg.h * pxPerCm;

          if (!it?.glyph) {
            ctx.save();
            ctx.fillStyle = '#b5ab9a';
            ctx.font = `${Math.min(w, h) * 0.72}px "Songti TC", "Noto Serif TC", serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(pg.char, x + w / 2, y + h / 2);
            ctx.restore();
            return;
          }

          const src = glyphImageUrl(it.glyph.work, it.glyph.seq);
          const img = await loadImg(src);
          if (!img) return;

          const offset = computeInkOffset(img, src);
          const drawSource: CanvasImageSource =
            showInkUnified ? (renderTransparentInkCanvas(img, src) ?? img) : img;

          const scale = Math.min(w / img.naturalWidth, h / img.naturalHeight);
          const dw = img.naturalWidth * scale;
          const dh = img.naturalHeight * scale;
          const dx = (offset.tx / 100) * w;
          const dy = (offset.ty / 100) * h;

          ctx.drawImage(drawSource, x + (w - dw) / 2 + dx, y + (h - dh) / 2 + dy, dw, dh);
        }),
      );

      const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      if (!blob) throw new Error('無法產生宣紙預覽圖');
      const file = new File(
        [blob],
        `集字幅面-${committed.replace(/[^\u3400-\u9fff]/g, '').slice(0, 12)}.png`,
        { type: 'image/png' },
      );
      const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
      if (nav.canShare?.({ files: [file] }) && /Mobi|Android|iPhone|iPad/.test(navigator.userAgent)) {
        try {
          await navigator.share({ files: [file], title: '集字幅面' });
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
      showToast('已匯出宣紙幅面圖');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '匯出失敗');
    } finally {
      setExporting(false);
    }
  }

  const lastCol = layout.columns[layout.columns.length - 1];
  const lastFillPct = Math.round(layout.lastColFillRatio * 100);
  const lastRemCm = layout.lastColRemainingCm.toFixed(1);
  const isWidePaper = widthCm > heightCm;

  return (
    <div class="sheet-wrap">
      {/* 幅面預設與模式控制 */}
      <div class="sheet-controls">
        <div class="sheet-control-row">
          <span class="sheet-control-label">紙張幅面</span>
          <div class="chip-row-scroll" role="group" aria-label="紙張幅面預設">
            {PAPER_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                class={`chip ${presetId === p.id ? 'active' : ''}`}
                onClick={() => selectPreset(p.id)}
              >
                {p.shortLabel} {p.widthCm}×{p.heightCm}
              </button>
            ))}
            <button
              type="button"
              class={`chip ${presetId === 'custom' ? 'active' : ''}`}
              onClick={() => setPresetId('custom')}
            >
              自訂尺寸
            </button>
          </div>
        </div>

        {presetId === 'custom' && (
          <div class="sheet-custom-size">
            <label>
              寬（cm）
              <input
                type="number"
                min={20}
                max={300}
                step={1}
                value={widthCm}
                onInput={(e) => {
                  const v = Number((e.target as HTMLInputElement).value);
                  if (v >= 20 && v <= 300) setWidthCm(v);
                }}
              />
            </label>
            <span>×</span>
            <label>
              高（cm）
              <input
                type="number"
                min={20}
                max={300}
                step={1}
                value={heightCm}
                onInput={(e) => {
                  const v = Number((e.target as HTMLInputElement).value);
                  if (v >= 20 && v <= 300) setHeightCm(v);
                }}
              />
            </label>
          </div>
        )}

        <div class="sheet-sliders">
          <label class="sheet-slider">
            <div class="sheet-slider-head">
              <span>基準字徑</span>
              <strong>{fontSizeCm.toFixed(1)} cm</strong>
            </div>
            <input
              type="range"
              min={2.5}
              max={22}
              step={0.5}
              value={fontSizeCm}
              onInput={(e) => setFontSizeCm(Number((e.target as HTMLInputElement).value))}
            />
          </label>

          <label class="sheet-slider">
            <div class="sheet-slider-head">
              <span>字距</span>
              <strong>{Math.round(charGapRatio * 100)}%</strong>
            </div>
            <input
              type="range"
              min={-0.05}
              max={0.5}
              step={0.02}
              value={charGapRatio}
              onInput={(e) => setCharGapRatio(Number((e.target as HTMLInputElement).value))}
            />
          </label>

          <label class="sheet-slider">
            <div class="sheet-slider-head">
              <span>行距</span>
              <strong>{Math.round(colGapRatio * 100)}%</strong>
            </div>
            <input
              type="range"
              min={0.1}
              max={1.0}
              step={0.04}
              value={colGapRatio}
              onInput={(e) => setColGapRatio(Number((e.target as HTMLInputElement).value))}
            />
          </label>

          <label class="sheet-slider">
            <div class="sheet-slider-head">
              <span>留白邊距</span>
              <strong>{marginCm} cm</strong>
            </div>
            <input
              type="range"
              min={2}
              max={16}
              step={1}
              value={marginCm}
              onInput={(e) => setMarginCm(Number((e.target as HTMLInputElement).value))}
            />
          </label>

          {sizingMode === 'natural' && (
            <label class="sheet-slider">
              <div class="sheet-slider-head">
                <span>大小錯落度</span>
                <strong>{Math.round(naturalStrength * 100)}%</strong>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={naturalStrength}
                onInput={(e) => setNaturalStrength(Number((e.target as HTMLInputElement).value))}
              />
            </label>
          )}
        </div>

        <div class="sheet-toggles">
          <div class="segmented" role="group" aria-label="字形大小排布">
            <button
              type="button"
              class={sizingMode === 'natural' ? 'active' : ''}
              onClick={() => setSizingMode('natural')}
            >
              自然大小
            </button>
            <button
              type="button"
              class={sizingMode === 'uniform' ? 'active' : ''}
              onClick={() => setSizingMode('uniform')}
            >
              等格齊整
            </button>
          </div>

          <div class="segmented" role="group" aria-label="換行方式">
            <button
              type="button"
              class={!respectBreaks ? 'active' : ''}
              onClick={() => setRespectBreaks(false)}
            >
              連續流排
            </button>
            <button
              type="button"
              class={respectBreaks ? 'active' : ''}
              onClick={() => setRespectBreaks(true)}
            >
              依換行分欄
            </button>
          </div>

          <button
            type="button"
            class={`chip ${showGuides ? 'active' : ''}`}
            onClick={() => setShowGuides((v) => !v)}
          >
            {showGuides ? '✓ 參考線' : '參考線'}
          </button>

          <button
            type="button"
            class={`chip ${showInkUnified ? 'active' : ''}`}
            onClick={() => setShowInkUnified((v) => !v)}
          >
            {showInkUnified ? '✓ 白紙黑墨' : '保留原底'}
          </button>

          <button type="button" class="chip" onClick={autoFitFontSize}>
            自動適配字徑
          </button>
        </div>
      </div>

      {/* 即時章法量度條 */}
      <div class={`sheet-metrics ${layout.overflowChars > 0 ? 'has-overflow' : ''}`}>
        <div class="sheet-metric">
          <span class="sheet-metric-label">行數</span>
          <strong>共 {layout.colCount} 行</strong>
          {layout.colCount > 0 && (
            <span class="sheet-metric-sub">
              各行：{layout.colCharCounts.join(' / ')} 字
            </span>
          )}
        </div>
        <div class="sheet-metric">
          <span class="sheet-metric-label">末字落點</span>
          <strong>第 {layout.colCount} 行・約 {lastFillPct}%</strong>
          <span class="sheet-metric-sub">下方餘 {lastRemCm} cm（可落款）</span>
        </div>
        <div class="sheet-metric">
          <span class="sheet-metric-label">左方餘寬</span>
          <strong>
            {layout.overflowChars > 0
              ? `超出 ${layout.overflowChars} 字`
              : `餘 ${Math.max(0, layout.remainingLeftCm).toFixed(1)} cm`}
          </strong>
          {layout.overflowChars > 0 && (
            <span class="sheet-metric-sub sheet-overflow-warn">
              請調小字徑或點「自動適配字徑」
            </span>
          )}
        </div>
      </div>

      {/* 宣紙畫布預覽 */}
      <div class={`sheet-stage ${isWidePaper ? 'is-wide' : 'is-tall'}`}>
        <div
          class="sheet-paper"
          style={{
            aspectRatio: `${layout.widthCm} / ${layout.heightCm}`,
          }}
        >
          {/* 宣紙尺寸角標 */}
          <span class="sheet-dim-badge">
            {layout.widthCm} × {layout.heightCm} cm
          </span>

          {/* 參考邊距框與每行中軸線 */}
          {showGuides && (
            <>
              <div
                class="sheet-guide-box"
                style={{
                  left: `${(marginXCm / layout.widthCm) * 100}%`,
                  top: `${(marginTopCm / layout.heightCm) * 100}%`,
                  width: `${(layout.innerW / layout.widthCm) * 100}%`,
                  height: `${(layout.innerH / layout.heightCm) * 100}%`,
                }}
              />
              {layout.columns.map((col) => (
                <div
                  key={`col-guide-${col.index}`}
                  class={`sheet-col-guide ${col.overflow ? 'overflow' : ''}`}
                  style={{
                    left: `${(col.left / layout.widthCm) * 100}%`,
                    top: `${(marginTopCm / layout.heightCm) * 100}%`,
                    width: `${(col.width / layout.widthCm) * 100}%`,
                    height: `${(layout.innerH / layout.heightCm) * 100}%`,
                  }}
                >
                  <span class="sheet-col-num">{col.index + 1}</span>
                </div>
              ))}
              {lastCol && !lastCol.overflow && (
                <div
                  class="sheet-last-marker"
                  style={{
                    left: `${(lastCol.left / layout.widthCm) * 100}%`,
                    top: `${((marginTopCm + lastCol.usedHeight) / layout.heightCm) * 100}%`,
                    width: `${(lastCol.width / layout.widthCm) * 100}%`,
                  }}
                  title={`末字落於約 ${lastFillPct}%，下方餘 ${lastRemCm} cm`}
                >
                  <span>{lastFillPct}%</span>
                </div>
              )}
            </>
          )}

          {/* 每個字形（點擊可換字） */}
          {layout.glyphs.map((pg) => {
            const it = itemMap.get(pg.key);
            if (!it) return null;
            const work = it.glyph ? data.workMap.get(it.glyph.work) : undefined;
            const author = data.authorMap.get(work?.author ?? '');
            const title = it.glyph
              ? `${author?.name ?? ''}《${work?.aliases[0] ?? work?.title ?? ''}》${SCRIPT_LABELS[it.glyph.script]}・第 ${pg.colIndex + 1} 行第 ${pg.rowIndex + 1} 字（點擊換字）`
              : `${it.char}（未收錄）`;
            return (
              <SheetGlyphNode
                key={pg.key}
                item={it}
                xPct={(pg.x / layout.widthCm) * 100}
                yPct={(pg.y / layout.heightCm) * 100}
                wPct={(pg.w / layout.widthCm) * 100}
                hPct={(pg.h / layout.heightCm) * 100}
                overflow={pg.overflow}
                showInkUnified={showInkUnified}
                title={title}
                onClick={() => onPickCell(pg.key)}
              />
            );
          })}
        </div>
      </div>

      <p class="collect-hint">
        由右至左直排書寫；點擊紙上任何一字可立即更換字形並重算行氣與落點。
      </p>

      <div class="collect-actions">
        <button
          type="button"
          class="btn-primary btn-seal"
          style={{ height: '42px', padding: '0 20px' }}
          onClick={exportSheetImage}
          disabled={exporting}
        >
          {exporting ? '匯出中…' : '匯出宣紙幅面圖'}
        </button>
      </div>
    </div>
  );
}
