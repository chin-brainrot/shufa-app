import { useEffect, useMemo, useState } from 'preact/hooks';
import {
  computeSheetLayout,
  defaultFontSizeForPaper,
  PAPER_PRESETS,
  type LayoutInputItem,
  type SizingMode,
} from '../lib/collectLayout';
import { glyphImageUrl, isLightPaperWork, loadImageForCanvas } from '../lib/data';
import { computeInkOffset } from '../lib/inkCenter';
import { getTransparentInkUrl, renderTransparentInkCanvas, type InkTone } from '../lib/inkPaper';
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

type PaperTheme = 'white-black' | 'antique-black' | 'red-black' | 'red-gold';
type SealStyle = 'baiwen' | 'zhuwen';
type ColophonMode = 'inline' | 'side';

const PAPER_THEMES: Record<PaperTheme, { label: string; bg: string; ink: InkTone; guide: string }> = {
  'white-black': {
    label: '白宣黑墨',
    bg: '#fcfaf5',
    ink: 'black',
    guide: 'rgba(160, 145, 125, 0.3)',
  },
  'antique-black': {
    label: '仿古宣紙',
    bg: '#ede1cb',
    ink: 'black',
    guide: 'rgba(130, 110, 84, 0.32)',
  },
  'red-black': {
    label: '紅宣黑墨',
    bg: '#b92b22',
    ink: 'black',
    guide: 'rgba(255, 224, 150, 0.32)',
  },
  'red-gold': {
    label: '紅宣金墨',
    bg: '#a52019',
    ink: 'gold',
    guide: 'rgba(255, 224, 150, 0.32)',
  },
};

interface CollectSheetPreviewProps {
  data: AppData;
  lines: SheetCellItem[][];
  committed: string;
  onPickCell: (key: string) => void;
  onOpenPrint: () => void;
  showToast: (msg: string) => void;
}

interface ProcessedGlyphInfo {
  inkUrl: string | null;
  tx: number;
  ty: number;
}

function SheetGlyphNode({
  data,
  item,
  xPct,
  yPct,
  wPct,
  hPct,
  overflow,
  showInkUnified,
  inkTone,
  title,
  onClick,
}: {
  data: AppData;
  item: SheetCellItem;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  overflow: boolean;
  showInkUnified: boolean;
  inkTone: InkTone;
  title: string;
  onClick: () => void;
}) {
  const g = item.glyph;
  const src = g ? glyphImageUrl(g.work, g.seq) : '';
  const isLight = isLightPaperWork(g ? data.workMap.get(g.work) : undefined);
  const [info, setInfo] = useState<ProcessedGlyphInfo>({ inkUrl: null, tx: 0, ty: 0 });

  useEffect(() => {
    if (!src) {
      setInfo({ inkUrl: null, tx: 0, ty: 0 });
      return;
    }
    let cancelled = false;
    loadImageForCanvas(src).then((img) => {
      if (cancelled || !img) return;
      const offset = computeInkOffset(img, src, isLight);
      const inkUrl = showInkUnified
        ? getTransparentInkUrl(img, src, { isLightPaper: isLight, tone: inkTone })
        : null;
      setInfo({ inkUrl, tx: offset.tx, ty: offset.ty });
    });
    return () => {
      cancelled = true;
    };
  }, [src, isLight, showInkUnified, inkTone]);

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

function drawSealOnCanvas(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  sizePx: number,
  text: string,
  style: SealStyle,
  onRedPaper: boolean,
) {
  const chars = Array.from(text.trim()).slice(0, 4);
  if (chars.length === 0) return;
  const sealRed = onRedPaper ? '#7a110c' : '#b33a2b';
  const paperLight = onRedPaper ? '#f4d99b' : '#fcfaf5';

  ctx.save();
  const r = Math.max(2, sizePx * 0.06);
  ctx.beginPath();
  ctx.roundRect(x, y, sizePx, sizePx, r);
  if (style === 'baiwen') {
    ctx.fillStyle = sealRed;
    ctx.fill();
  } else {
    ctx.fillStyle = paperLight;
    ctx.fill();
    ctx.lineWidth = Math.max(2, sizePx * 0.07);
    ctx.strokeStyle = sealRed;
    ctx.stroke();
  }

  ctx.fillStyle = style === 'baiwen' ? paperLight : sealRed;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (chars.length === 1) {
    ctx.font = `bold ${Math.round(sizePx * 0.64)}px "Noto Serif TC", "Songti TC", serif`;
    ctx.fillText(chars[0], x + sizePx / 2, y + sizePx / 2);
  } else if (chars.length === 2) {
    ctx.font = `bold ${Math.round(sizePx * 0.4)}px "Noto Serif TC", "Songti TC", serif`;
    ctx.fillText(chars[0], x + sizePx / 2, y + sizePx * 0.3);
    ctx.fillText(chars[1], x + sizePx / 2, y + sizePx * 0.72);
  } else {
    // Traditional seal order: right-top (0), right-bottom (1), left-top (2), left-bottom (3)
    ctx.font = `bold ${Math.round(sizePx * 0.38)}px "Noto Serif TC", "Songti TC", serif`;
    const pos: Array<[number, number]> = [
      [0.72, 0.3],
      [0.72, 0.72],
      [0.28, 0.3],
      [0.28, 0.72],
    ];
    chars.forEach((ch, idx) => {
      const [fx, fy] = pos[idx];
      ctx.fillText(ch, x + sizePx * fx, y + sizePx * fy);
    });
  }
  ctx.restore();
}

export function CollectSheetPreview({
  data,
  lines,
  committed,
  onPickCell,
  onOpenPrint,
  showToast,
}: CollectSheetPreviewProps) {
  const items = useMemo(() => lines.flat(), [lines]);

  const [presetId, setPresetId] = useState<string>(() =>
    lines.length === 2 && lines[0].length === lines[1].length && lines[0].length >= 4 && lines[0].length <= 11
      ? 'couplet'
      : 'vertical-4chi',
  );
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
  const [paperTheme, setPaperTheme] = useState<PaperTheme>('white-black');

  // 對聯橫批設定
  const [showCoupletBanner, setShowCoupletBanner] = useState<boolean>(false);
  const [bannerText, setBannerText] = useState<string>('吉祥如意');

  // 落款與印章模擬設定
  const [showColophon, setShowColophon] = useState<boolean>(true);
  const [colophonMode, setColophonMode] = useState<ColophonMode>('inline');
  const [colophonText, setColophonText] = useState<string>('丙午冬月書');
  const [sealText1, setSealText1] = useState<string>('書法');
  const [sealStyle1, setSealStyle1] = useState<SealStyle>('baiwen');
  const [sealText2, setSealText2] = useState<string>('');
  const [sealStyle2, setSealStyle2] = useState<SealStyle>('zhuwen');
  const [sealSizeCm, setSealSizeCm] = useState<number>(3.2);
  const [showLeadSeal, setShowLeadSeal] = useState<boolean>(false);
  const [leadSealText, setLeadSealText] = useState<string>('清賞');

  const [exporting, setExporting] = useState<boolean>(false);

  const isCouplet = presetId === 'couplet';
  const theme = PAPER_THEMES[paperTheme];
  const isRedPaper = paperTheme === 'red-black' || paperTheme === 'red-gold';

  useEffect(() => {
    if (!isCouplet) {
      setFontSizeCm(defaultFontSizeForPaper(widthCm, heightCm, Math.max(1, items.length)));
    }
  }, [committed]);

  const itemMap = useMemo(() => {
    const m = new Map<string, SheetCellItem>();
    for (const it of items) m.set(it.key, it);
    return m;
  }, [items]);

  // Split lines into 上聯 (right), 下聯 (left), and optional 3rd-line 橫批 for couplet mode
  const coupletParts = useMemo(() => {
    if (lines.length >= 2) {
      return {
        upper: lines[0],
        lower: lines[1],
        extraBanner: lines.length >= 3 && lines[2].length <= 5 ? lines[2] : null,
      };
    }
    const flat = lines[0] ?? [];
    const half = Math.ceil(flat.length / 2);
    return {
      upper: flat.slice(0, half),
      lower: flat.slice(half),
      extraBanner: null,
    };
  }, [lines]);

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

  // Compute signature & seal positions in cm on the Xuan paper
  const colophonPlacement = useMemo(() => {
    if (!showColophon || isCouplet || layout.columns.length === 0) return null;
    const chars = Array.from(colophonText.trim()).filter((c) => !/\s/.test(c));
    const sigCharCm = Math.max(1.4, fontSizeCm * 0.44);
    const sigStepCm = sigCharCm * 1.12;
    const sigHeightCm = chars.length * sigStepCm;
    const s1 = sealText1.trim() ? sealSizeCm : 0;
    const s2 = sealText2.trim() ? sealSizeCm : 0;
    const sealsHeightCm = (s1 > 0 ? s1 + 0.8 : 0) + (s2 > 0 ? s2 + 0.7 : 0);
    const neededBelow = sigHeightCm + sealsHeightCm + 1.2;

    const lastCol = layout.columns[layout.columns.length - 1];
    const useInline =
      colophonMode === 'inline' && layout.lastColRemainingCm >= Math.min(neededBelow, sigCharCm * 2 + sealSizeCm);

    let centerX: number;
    let startY: number;
    if (useInline) {
      centerX = lastCol.centerX;
      startY = marginTopCm + lastCol.usedHeight + Math.max(1.0, fontSizeCm * 0.25);
    } else {
      centerX = Math.max(marginXCm * 0.55 + sealSizeCm / 2, lastCol.left - fontSizeCm * colGapRatio - Math.max(sigCharCm, sealSizeCm) / 2);
      startY = marginTopCm + Math.min(layout.innerH * 0.32, Math.max(fontSizeCm * 0.8, layout.innerH - neededBelow - 1.5));
    }

    const sealStartY = startY + (chars.length > 0 ? sigHeightCm + 0.8 : 0);
    const firstCol = layout.columns[0];
    const leadPos =
      showLeadSeal && leadSealText.trim() && firstCol
        ? {
            x: Math.min(layout.widthCm - sealSizeCm * 0.85 - 0.8, firstCol.right + 0.4),
            y: marginTopCm + fontSizeCm * 0.15,
            size: sealSizeCm * 0.82,
          }
        : null;

    return {
      chars,
      sigCharCm,
      sigStepCm,
      centerX,
      startY,
      sealStartY,
      leadPos,
    };
  }, [
    showColophon,
    isCouplet,
    colophonMode,
    colophonText,
    sealText1,
    sealText2,
    sealSizeCm,
    showLeadSeal,
    leadSealText,
    fontSizeCm,
    colGapRatio,
    marginTopCm,
    marginXCm,
    layout,
  ]);

  function selectPreset(id: string) {
    setPresetId(id);
    if (id === 'couplet') {
      if (paperTheme === 'white-black') setPaperTheme('red-black');
      return;
    }
    if (paperTheme === 'red-black' || paperTheme === 'red-gold') {
      setPaperTheme('white-black');
    }
    const p = PAPER_PRESETS.find((x) => x.id === id);
    if (p) {
      setWidthCm(p.widthCm);
      setHeightCm(p.heightCm);
      setFontSizeCm(defaultFontSizeForPaper(p.widthCm, p.heightCm, Math.max(1, items.length)));
    }
  }

  function autoFitFontSize() {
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

  async function exportCoupletPng() {
    const stripW = 24;
    const stripH = 138;
    const hasBanner = Boolean(showCoupletBanner && (coupletParts.extraBanner || bannerText.trim()));
    const bannerH = hasBanner ? 22 : 0;
    const canvasW = 2200;
    const pxPerCm = 15;
    const sW = stripW * pxPerCm;
    const sH = stripH * pxPerCm;
    const topOffset = hasBanner ? (bannerH + 8) * pxPerCm : 80;
    const canvasH = topOffset + sH + 90;

    const canvas = document.createElement('canvas');
    canvas.width = canvasW;
    canvas.height = canvasH;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#f3ece0';
    ctx.fillRect(0, 0, canvasW, canvasH);

    const drawPaperStrip = (x: number, y: number, w: number, h: number) => {
      ctx.save();
      ctx.shadowColor = 'rgba(28, 25, 23, 0.16)';
      ctx.shadowBlur = 24;
      ctx.shadowOffsetY = 6;
      ctx.fillStyle = theme.bg;
      ctx.fillRect(x, y, w, h);
      ctx.restore();
      if (isRedPaper) {
        ctx.strokeStyle = 'rgba(232, 194, 98, 0.45)';
        ctx.lineWidth = 3;
        ctx.strokeRect(x + 12, y + 12, w - 24, h - 24);
      }
    };

    const drawCellGlyph = async (cell: SheetCellItem, cx: number, cy: number, box: number) => {
      if (!cell.glyph) {
        ctx.save();
        ctx.fillStyle = theme.ink === 'gold' ? '#e5be57' : '#1c1917';
        ctx.font = `bold ${Math.round(box * 0.76)}px "Noto Serif TC", "Songti TC", serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(cell.char, cx, cy);
        ctx.restore();
        return;
      }
      const src = glyphImageUrl(cell.glyph.work, cell.glyph.seq);
      const isLight = isLightPaperWork(data.workMap.get(cell.glyph.work));
      const img = await loadImageForCanvas(src);
      if (!img) return;
      const off = computeInkOffset(img, src, isLight);
      const source =
        showInkUnified
          ? (renderTransparentInkCanvas(img, src, { isLightPaper: isLight, tone: theme.ink }) ?? img)
          : img;
      const scale = Math.min(box / img.naturalWidth, box / img.naturalHeight);
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      const dx = (off.tx / 100) * box;
      const dy = (off.ty / 100) * box;
      ctx.drawImage(source, cx - dw / 2 + dx, cy - dh / 2 + dy, dw, dh);
    };

    // Draw optional horizontal 橫批 (right-to-left)
    if (hasBanner) {
      const bW = Math.round(76 * pxPerCm);
      const bH = Math.round(bannerH * pxPerCm);
      const bx = Math.round((canvasW - bW) / 2);
      const by = 48;
      drawPaperStrip(bx, by, bW, bH);

      if (coupletParts.extraBanner) {
        const bItems = coupletParts.extraBanner;
        const step = (bW - 140) / Math.max(1, bItems.length);
        const box = Math.min(bH * 0.72, step * 0.85);
        for (let i = 0; i < bItems.length; i++) {
          // Right-to-left traditional horizontal plaque
          const cx = bx + bW - 70 - step * (i + 0.5);
          await drawCellGlyph(bItems[i], cx, by + bH / 2, box);
        }
      } else {
        const bChars = Array.from(bannerText.trim()).filter((c) => !/\s/.test(c));
        const step = (bW - 140) / Math.max(1, bChars.length);
        const fSize = Math.min(bH * 0.58, step * 0.76);
        ctx.fillStyle = theme.ink === 'gold' ? '#e5be57' : '#181513';
        ctx.font = `bold ${Math.round(fSize)}px "Noto Serif TC", "Songti TC", serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        bChars.forEach((ch, i) => {
          const cx = bx + bW - 70 - step * (i + 0.5);
          ctx.fillText(ch, cx, by + bH / 2);
        });
      }
    }

    // Right scroll = 上聯, Left scroll = 下聯
    const gapBetween = 320;
    const leftX = Math.round((canvasW - sW * 2 - gapBetween) / 2);
    const rightX = leftX + sW + gapBetween;

    const renderScroll = async (scrollX: number, list: SheetCellItem[]) => {
      drawPaperStrip(scrollX, topOffset, sW, sH);
      if (list.length === 0) return;
      const padY = sH * 0.065;
      const usableH = sH - padY * 2;
      const stepY = usableH / list.length;
      const box = Math.min(sW * 0.76, stepY * 0.88);
      for (let i = 0; i < list.length; i++) {
        const cy = topOffset + padY + stepY * (i + 0.5);
        await drawCellGlyph(list[i], scrollX + sW / 2, cy, box);
      }
    };

    await renderScroll(rightX, coupletParts.upper);
    await renderScroll(leftX, coupletParts.lower);

    return canvas;
  }

  async function exportSheetImage() {
    if (items.length === 0) return;
    setExporting(true);
    try {
      let canvas: HTMLCanvasElement;
      if (isCouplet) {
        canvas = await exportCoupletPng();
      } else {
        const maxEdge = 3000;
        const pxPerCm = maxEdge / Math.max(layout.widthCm, layout.heightCm);
        const W = Math.round(layout.widthCm * pxPerCm);
        const H = Math.round(layout.heightCm * pxPerCm);

        canvas = document.createElement('canvas');
        canvas.width = W;
        canvas.height = H;
        const ctx = canvas.getContext('2d')!;

        ctx.fillStyle = theme.bg;
        ctx.fillRect(0, 0, W, H);

        if (showGuides) {
          ctx.save();
          ctx.strokeStyle = theme.guide;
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
              ctx.fillStyle = theme.ink === 'gold' ? '#e5be57' : '#b5ab9a';
              ctx.font = `${Math.min(w, h) * 0.72}px "Songti TC", "Noto Serif TC", serif`;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(pg.char, x + w / 2, y + h / 2);
              ctx.restore();
              return;
            }

            const src = glyphImageUrl(it.glyph.work, it.glyph.seq);
            const isLight = isLightPaperWork(data.workMap.get(it.glyph.work));
            const img = await loadImageForCanvas(src);
            if (!img) return;

            const offset = computeInkOffset(img, src, isLight);
            const drawSource: CanvasImageSource = showInkUnified
              ? (renderTransparentInkCanvas(img, src, { isLightPaper: isLight, tone: theme.ink }) ?? img)
              : img;

            const scale = Math.min(w / img.naturalWidth, h / img.naturalHeight);
            const dw = img.naturalWidth * scale;
            const dh = img.naturalHeight * scale;
            const dx = (offset.tx / 100) * w;
            const dy = (offset.ty / 100) * h;

            ctx.drawImage(drawSource, x + (w - dw) / 2 + dx, y + (h - dh) / 2 + dy, dw, dh);
          }),
        );

        // Draw signature (落款) and cinnabar seals (印章)
        if (colophonPlacement) {
          const cp = colophonPlacement;
          ctx.save();
          ctx.fillStyle = theme.ink === 'gold' ? '#e5be57' : '#201c19';
          ctx.font = `${Math.round(cp.sigCharCm * pxPerCm * 0.86)}px "Noto Serif TC", "Songti TC", serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          cp.chars.forEach((ch, idx) => {
            ctx.fillText(ch, cp.centerX * pxPerCm, (cp.startY + idx * cp.sigStepCm) * pxPerCm);
          });
          ctx.restore();

          const sealPx = sealSizeCm * pxPerCm;
          let curSealY = cp.sealStartY * pxPerCm;
          if (sealText1.trim()) {
            drawSealOnCanvas(
              ctx,
              cp.centerX * pxPerCm - sealPx / 2,
              curSealY,
              sealPx,
              sealText1,
              sealStyle1,
              isRedPaper,
            );
            curSealY += sealPx + 0.65 * pxPerCm;
          }
          if (sealText2.trim()) {
            drawSealOnCanvas(
              ctx,
              cp.centerX * pxPerCm - sealPx / 2,
              curSealY,
              sealPx,
              sealText2,
              sealStyle2,
              isRedPaper,
            );
          }
          if (cp.leadPos) {
            drawSealOnCanvas(
              ctx,
              cp.leadPos.x * pxPerCm,
              cp.leadPos.y * pxPerCm,
              cp.leadPos.size * pxPerCm,
              leadSealText,
              'zhuwen',
              isRedPaper,
            );
          }
        }
      }

      const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      if (!blob) throw new Error('無法產生宣紙預覽圖');
      const prefix = isCouplet ? '對聯幅面' : '集字幅面';
      const file = new File(
        [blob],
        `${prefix}-${committed.replace(/[^\u3400-\u9fff]/g, '').slice(0, 12)}.png`,
        { type: 'image/png' },
      );
      const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
      if (nav.canShare?.({ files: [file] }) && /Mobi|Android|iPhone|iPad/.test(navigator.userAgent)) {
        try {
          await navigator.share({ files: [file], title: prefix });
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
      showToast(`已匯出${prefix}圖`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '匯出失敗');
    } finally {
      setExporting(false);
    }
  }

  const lastCol = layout.columns[layout.columns.length - 1];
  const lastFillPct = Math.round(layout.lastColFillRatio * 100);
  const lastRemCm = layout.lastColRemainingCm.toFixed(1);
  const isWidePaper = !isCouplet && widthCm > heightCm;

  return (
    <div class="sheet-wrap">
      <div class="sheet-controls">
        <div class="sheet-control-row">
          <span class="sheet-control-label">紙張幅面</span>
          <div class="chip-row-scroll" role="group" aria-label="紙張幅面預設">
            <button
              type="button"
              class={`chip ${presetId === 'couplet' ? 'active' : ''}`}
              onClick={() => selectPreset('couplet')}
            >
              對聯雙幅（春聯／楹聯）
            </button>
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

        <div class="sheet-control-row">
          <span class="sheet-control-label">紙色墨色</span>
          <div class="chip-row-scroll" role="group" aria-label="宣紙與墨色">
            {(Object.keys(PAPER_THEMES) as PaperTheme[]).map((k) => (
              <button
                key={k}
                type="button"
                class={`chip ${paperTheme === k ? 'active' : ''}`}
                onClick={() => {
                  setPaperTheme(k);
                  setShowInkUnified(true);
                }}
              >
                {PAPER_THEMES[k].label}
              </button>
            ))}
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

        {isCouplet ? (
          <div class="sheet-colophon-box">
            <div class="sheet-toggles" style={{ marginTop: 0 }}>
              <button
                type="button"
                class={`chip ${showCoupletBanner ? 'active' : ''}`}
                onClick={() => setShowCoupletBanner((v) => !v)}
              >
                {showCoupletBanner ? '✓ 顯示橫批' : '＋ 加上橫批'}
              </button>
              {showCoupletBanner && !coupletParts.extraBanner && (
                <input
                  type="text"
                  class="mine-filter"
                  style={{ maxWidth: '150px' }}
                  placeholder="橫批（如：萬事如意）"
                  maxLength={6}
                  value={bannerText}
                  onInput={(e) => setBannerText((e.currentTarget as HTMLInputElement).value)}
                />
              )}
              <button
                type="button"
                class={`chip ${showInkUnified ? 'active' : ''}`}
                onClick={() => setShowInkUnified((v) => !v)}
              >
                {showInkUnified ? '✓ 透底水墨' : '保留原底'}
              </button>
              <span style={{ fontSize: '12px', color: 'var(--ink-muted)' }}>
                提示：輸入框第 1 行排為右幅（上聯）、第 2 行排為左幅（下聯），若輸入第 3 短行則自動用集字排為橫批。
              </span>
            </div>
          </div>
        ) : (
          <>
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
                class={`chip ${showColophon ? 'active' : ''}`}
                onClick={() => setShowColophon((v) => !v)}
              >
                {showColophon ? '✓ 落款與印章' : '＋ 落款與印章'}
              </button>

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
                {showInkUnified ? '✓ 透底水墨' : '保留原底'}
              </button>

              <button type="button" class="chip" onClick={autoFitFontSize}>
                自動適配字徑
              </button>
            </div>

            {showColophon && (
              <div class="sheet-colophon-box">
                <div class="sheet-colophon-grid">
                  <label>
                    落款文字
                    <input
                      type="text"
                      value={colophonText}
                      placeholder="如：丙午冬月書"
                      maxLength={24}
                      onInput={(e) => setColophonText((e.currentTarget as HTMLInputElement).value)}
                    />
                  </label>
                  <label>
                    落款位置
                    <select
                      value={colophonMode}
                      onChange={(e) =>
                        setColophonMode((e.currentTarget as HTMLSelectElement).value as ColophonMode)
                      }
                    >
                      <option value="inline">接末行下方（空間不足自動換欄）</option>
                      <option value="side">左側獨立落款欄</option>
                    </select>
                  </label>
                  <label>
                    印章一（1–4 字）
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <input
                        type="text"
                        value={sealText1}
                        placeholder="如：書法"
                        maxLength={4}
                        onInput={(e) => setSealText1((e.currentTarget as HTMLInputElement).value)}
                      />
                      <select
                        value={sealStyle1}
                        onChange={(e) =>
                          setSealStyle1((e.currentTarget as HTMLSelectElement).value as SealStyle)
                        }
                      >
                        <option value="baiwen">白文</option>
                        <option value="zhuwen">朱文</option>
                      </select>
                    </div>
                  </label>
                  <label>
                    印章二（選填）
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <input
                        type="text"
                        value={sealText2}
                        placeholder="第二枚名章"
                        maxLength={4}
                        onInput={(e) => setSealText2((e.currentTarget as HTMLInputElement).value)}
                      />
                      <select
                        value={sealStyle2}
                        onChange={(e) =>
                          setSealStyle2((e.currentTarget as HTMLSelectElement).value as SealStyle)
                        }
                      >
                        <option value="zhuwen">朱文</option>
                        <option value="baiwen">白文</option>
                      </select>
                    </div>
                  </label>
                  <label>
                    印章方寸（{sealSizeCm.toFixed(1)} cm）
                    <input
                      type="range"
                      min={1.8}
                      max={6.0}
                      step={0.2}
                      value={sealSizeCm}
                      onInput={(e) => setSealSizeCm(Number((e.currentTarget as HTMLInputElement).value))}
                    />
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', paddingTop: '16px' }}>
                    <input
                      type="checkbox"
                      checked={showLeadSeal}
                      onChange={(e) => setShowLeadSeal((e.currentTarget as HTMLInputElement).checked)}
                    />
                    <span>引首章</span>
                    {showLeadSeal && (
                      <input
                        type="text"
                        value={leadSealText}
                        maxLength={4}
                        style={{ width: '68px' }}
                        onInput={(e) => setLeadSealText((e.currentTarget as HTMLInputElement).value)}
                      />
                    )}
                  </label>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {!isCouplet && (
        <div class={`sheet-metrics ${layout.overflowChars > 0 ? 'has-overflow' : ''}`}>
          <div class="sheet-metric">
            <span class="sheet-metric-label">行數</span>
            <strong>共 {layout.colCount} 行</strong>
            {layout.colCount > 0 && (
              <span class="sheet-metric-sub">各行：{layout.colCharCounts.join(' / ')} 字</span>
            )}
          </div>
          <div class="sheet-metric">
            <span class="sheet-metric-label">末字落點</span>
            <strong>
              第 {layout.colCount} 行・約 {lastFillPct}%
            </strong>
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
      )}

      {isCouplet ? (
        <div class="couplet-stage">
          {showCoupletBanner && (coupletParts.extraBanner || bannerText.trim()) && (
            <div
              class={`couplet-banner ${isRedPaper ? 'is-red' : ''}`}
              style={{ background: theme.bg }}
            >
              {coupletParts.extraBanner
                ? coupletParts.extraBanner
                    .slice()
                    .reverse()
                    .map((it) => (
                      <div key={it.key} class="couplet-banner-cell">
                        <SheetGlyphNode
                          data={data}
                          item={it}
                          xPct={0}
                          yPct={0}
                          wPct={100}
                          hPct={100}
                          overflow={false}
                          showInkUnified={showInkUnified}
                          inkTone={theme.ink}
                          title={`${it.char}（點擊換字）`}
                          onClick={() => onPickCell(it.key)}
                        />
                      </div>
                    ))
                : Array.from(bannerText.trim())
                    .filter((c) => !/\s/.test(c))
                    .reverse()
                    .map((ch, idx) => (
                      <span
                        key={idx}
                        class="couplet-banner-char"
                        style={{ color: theme.ink === 'gold' ? '#e5be57' : '#181513' }}
                      >
                        {ch}
                      </span>
                    ))}
            </div>
          )}

          <div class="couplet-pair">
            {/* 下聯在左、上聯在右 */}
            {[
              { label: '下聯（左幅）', list: coupletParts.lower },
              { label: '上聯（右幅）', list: coupletParts.upper },
            ].map((side, sIdx) => {
              const n = Math.max(1, side.list.length);
              const padPct = 5.5;
              const stepPct = (100 - padPct * 2) / n;
              return (
                <div key={sIdx} class="couplet-scroll-col">
                  <span class="couplet-scroll-label">{side.label}</span>
                  <div
                    class={`couplet-scroll ${isRedPaper ? 'is-red' : ''}`}
                    style={{ background: theme.bg }}
                  >
                    {side.list.map((it, idx) => {
                      const work = it.glyph ? data.workMap.get(it.glyph.work) : undefined;
                      const author = data.authorMap.get(work?.author ?? '');
                      const title = it.glyph
                        ? `${author?.name ?? ''}《${work?.aliases[0] ?? work?.title ?? ''}》${
                            SCRIPT_LABELS[it.glyph.script]
                          }（點擊換字）`
                        : `${it.char}（未收錄）`;
                      const hPct = Math.min(stepPct * 0.88, 22);
                      const yPct = padPct + stepPct * (idx + 0.5) - hPct / 2;
                      return (
                        <SheetGlyphNode
                          key={it.key}
                          data={data}
                          item={it}
                          xPct={11}
                          yPct={yPct}
                          wPct={78}
                          hPct={hPct}
                          overflow={false}
                          showInkUnified={showInkUnified}
                          inkTone={theme.ink}
                          title={title}
                          onClick={() => onPickCell(it.key)}
                        />
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div class={`sheet-stage ${isWidePaper ? 'is-wide' : 'is-tall'}`}>
          <div
            class={`sheet-paper ${isRedPaper ? 'is-red' : ''}`}
            style={{
              aspectRatio: `${layout.widthCm} / ${layout.heightCm}`,
              background: theme.bg,
            }}
          >
            <span class="sheet-dim-badge">
              {layout.widthCm} × {layout.heightCm} cm
            </span>

            {showGuides && (
              <>
                <div
                  class="sheet-guide-box"
                  style={{
                    left: `${(marginXCm / layout.widthCm) * 100}%`,
                    top: `${(marginTopCm / layout.heightCm) * 100}%`,
                    width: `${(layout.innerW / layout.widthCm) * 100}%`,
                    height: `${(layout.innerH / layout.heightCm) * 100}%`,
                    borderColor: theme.guide,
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

            {layout.glyphs.map((pg) => {
              const it = itemMap.get(pg.key);
              if (!it) return null;
              const work = it.glyph ? data.workMap.get(it.glyph.work) : undefined;
              const author = data.authorMap.get(work?.author ?? '');
              const title = it.glyph
                ? `${author?.name ?? ''}《${work?.aliases[0] ?? work?.title ?? ''}》${
                    SCRIPT_LABELS[it.glyph.script]
                  }・第 ${pg.colIndex + 1} 行第 ${pg.rowIndex + 1} 字（點擊換字）`
                : `${it.char}（未收錄）`;
              return (
                <SheetGlyphNode
                  key={pg.key}
                  data={data}
                  item={it}
                  xPct={(pg.x / layout.widthCm) * 100}
                  yPct={(pg.y / layout.heightCm) * 100}
                  wPct={(pg.w / layout.widthCm) * 100}
                  hPct={(pg.h / layout.heightCm) * 100}
                  overflow={pg.overflow}
                  showInkUnified={showInkUnified}
                  inkTone={theme.ink}
                  title={title}
                  onClick={() => onPickCell(pg.key)}
                />
              );
            })}

            {/* 落款與印章即時預覽層 */}
            {colophonPlacement && (
              <>
                {colophonPlacement.chars.map((ch, idx) => (
                  <span
                    key={`sig-${idx}`}
                    class="sheet-colophon-char"
                    style={{
                      left: `${((colophonPlacement.centerX - colophonPlacement.sigCharCm / 2) / layout.widthCm) * 100}%`,
                      top: `${((colophonPlacement.startY + idx * colophonPlacement.sigStepCm) / layout.heightCm) * 100}%`,
                      width: `${(colophonPlacement.sigCharCm / layout.widthCm) * 100}%`,
                      height: `${(colophonPlacement.sigCharCm / layout.heightCm) * 100}%`,
                      color: theme.ink === 'gold' ? '#e5be57' : '#201c19',
                    }}
                  >
                    {ch}
                  </span>
                ))}
                {sealText1.trim() && (
                  <div
                    class={`sheet-seal ${sealStyle1} ${isRedPaper ? 'on-red' : ''}`}
                    style={{
                      left: `${((colophonPlacement.centerX - sealSizeCm / 2) / layout.widthCm) * 100}%`,
                      top: `${(colophonPlacement.sealStartY / layout.heightCm) * 100}%`,
                      width: `${(sealSizeCm / layout.widthCm) * 100}%`,
                      height: `${(sealSizeCm / layout.heightCm) * 100}%`,
                    }}
                    title={`印章一：${sealText1}（${sealSizeCm.toFixed(1)} cm）`}
                  >
                    <span>{sealText1.trim().slice(0, 4)}</span>
                  </div>
                )}
                {sealText2.trim() && (
                  <div
                    class={`sheet-seal ${sealStyle2} ${isRedPaper ? 'on-red' : ''}`}
                    style={{
                      left: `${((colophonPlacement.centerX - sealSizeCm / 2) / layout.widthCm) * 100}%`,
                      top: `${
                        ((colophonPlacement.sealStartY + (sealText1.trim() ? sealSizeCm + 0.65 : 0)) /
                          layout.heightCm) *
                        100
                      }%`,
                      width: `${(sealSizeCm / layout.widthCm) * 100}%`,
                      height: `${(sealSizeCm / layout.heightCm) * 100}%`,
                    }}
                    title={`印章二：${sealText2}（${sealSizeCm.toFixed(1)} cm）`}
                  >
                    <span>{sealText2.trim().slice(0, 4)}</span>
                  </div>
                )}
                {colophonPlacement.leadPos && (
                  <div
                    class={`sheet-seal zhuwen ${isRedPaper ? 'on-red' : ''}`}
                    style={{
                      left: `${(colophonPlacement.leadPos.x / layout.widthCm) * 100}%`,
                      top: `${(colophonPlacement.leadPos.y / layout.heightCm) * 100}%`,
                      width: `${(colophonPlacement.leadPos.size / layout.widthCm) * 100}%`,
                      height: `${(colophonPlacement.leadPos.size / layout.heightCm) * 100}%`,
                    }}
                    title={`引首章：${leadSealText}`}
                  >
                    <span>{leadSealText.trim().slice(0, 4)}</span>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <p class="collect-hint">
        {isCouplet
          ? '右為上聯、左為下聯；點擊聯上任何一字可立即更換其他名家字形。'
          : '由右至左直排書寫；點擊紙上任何一字可立即更換字形並重算行氣、落款與印章比例。'}
      </p>

      <div class="collect-actions">
        <button
          type="button"
          class="btn-primary btn-seal"
          style={{ height: '42px', padding: '0 20px' }}
          onClick={exportSheetImage}
          disabled={exporting}
        >
          {exporting ? '匯出中…' : isCouplet ? '匯出對聯幅面圖' : '匯出宣紙幅面圖'}
        </button>
        <button
          type="button"
          class="btn-outline"
          style={{ height: '42px', padding: '0 16px' }}
          onClick={onOpenPrint}
        >
          A4 臨摹／描紅字帖
        </button>
      </div>
    </div>
  );
}
