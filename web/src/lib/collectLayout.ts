export interface PaperPreset {
  id: string;
  label: string;
  shortLabel: string;
  widthCm: number;
  heightCm: number;
}

export const PAPER_PRESETS: PaperPreset[] = [
  { id: 'vertical-4chi', label: '四尺直幅 (69×138 cm)', shortLabel: '直幅', widthCm: 69, heightCm: 138 },
  { id: 'strip-4chi', label: '四尺條幅 (34×138 cm)', shortLabel: '條幅', widthCm: 34, heightCm: 138 },
  { id: 'square-4chi', label: '四尺斗方 (69×69 cm)', shortLabel: '斗方', widthCm: 69, heightCm: 69 },
  { id: 'horizontal-4chi', label: '四尺橫幅 (138×69 cm)', shortLabel: '橫幅', widthCm: 138, heightCm: 69 },
  { id: 'banner-4chi', label: '橫披 (138×34 cm)', shortLabel: '橫披', widthCm: 138, heightCm: 34 },
];

export type SizingMode = 'natural' | 'uniform';

export interface SheetLayoutConfig {
  widthCm: number;
  heightCm: number;
  fontSizeCm: number;
  marginTopCm: number;
  marginBottomCm: number;
  marginXCm: number;
  charGapRatio: number;
  colGapRatio: number;
  sizingMode: SizingMode;
  /** 0 = uniform box, 1 = full original-calligraphy size variation */
  naturalStrength: number;
  /** True = force new column on input line breaks / punctuation */
  respectBreaks: boolean;
}

export interface LayoutInputItem {
  key: string;
  char: string;
  rw?: number;
  rh?: number;
  lineBreakBefore?: boolean;
}

export interface PlacedGlyph {
  key: string;
  char: string;
  colIndex: number;
  rowIndex: number;
  /** Top-left position & size in cm on the paper */
  x: number;
  y: number;
  w: number;
  h: number;
  overflow: boolean;
}

export interface LayoutColumn {
  index: number;
  left: number;
  right: number;
  width: number;
  centerX: number;
  usedHeight: number;
  overflow: boolean;
  items: PlacedGlyph[];
}

export interface SheetLayoutResult {
  widthCm: number;
  heightCm: number;
  innerW: number;
  innerH: number;
  columns: LayoutColumn[];
  glyphs: PlacedGlyph[];
  colCount: number;
  colCharCounts: number[];
  /** 0..1 vertical position of the bottom of the last glyph within printable height */
  lastColFillRatio: number;
  /** Remaining printable height below the last glyph in cm */
  lastColRemainingCm: number;
  overflowCols: number;
  overflowChars: number;
  usedWidthCm: number;
  remainingLeftCm: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function defaultFontSizeForPaper(widthCm: number, heightCm: number, charCount: number): number {
  const usableW = Math.max(10, widthCm - 10);
  const usableH = Math.max(10, heightCm - 12);
  if (charCount <= 0) return 8;
  // Estimate a comfortable font size that fills ~65% of the paper area
  const cellArea = (usableW * usableH * 0.65) / charCount;
  const est = Math.sqrt(cellArea) / 1.25;
  const rounded = Math.round(est * 2) / 2;
  return clamp(rounded, 3, 18);
}

export function computeSheetLayout(
  items: LayoutInputItem[],
  cfg: SheetLayoutConfig,
): SheetLayoutResult {
  const widthCm = Math.max(15, cfg.widthCm);
  const heightCm = Math.max(15, cfg.heightCm);
  const marginXCm = clamp(cfg.marginXCm, 1, widthCm * 0.35);
  const marginTopCm = clamp(cfg.marginTopCm, 1, heightCm * 0.35);
  const marginBottomCm = clamp(cfg.marginBottomCm, 1, heightCm * 0.35);
  const innerW = Math.max(4, widthCm - marginXCm * 2);
  const innerH = Math.max(4, heightCm - marginTopCm - marginBottomCm);

  const baseSize = clamp(cfg.fontSizeCm, 1.5, Math.min(innerW, innerH));
  const charGap = baseSize * cfg.charGapRatio;
  const colGap = baseSize * cfg.colGapRatio;
  const strength = clamp(cfg.naturalStrength, 0, 1);

  interface RawCol {
    items: Array<{ item: LayoutInputItem; w: number; h: number; yRel: number }>;
    maxW: number;
    usedH: number;
  }

  const rawCols: RawCol[] = [];
  let cur: RawCol = { items: [], maxW: 0, usedH: 0 };

  for (const item of items) {
    let w = baseSize;
    let h = baseSize;
    if (cfg.sizingMode === 'natural') {
      const rw = clamp(item.rw ?? 0.92, 0.38, 1.42);
      const rh = clamp(item.rh ?? 0.92, 0.28, 1.48);
      w = baseSize * (1 + (rw - 1) * strength);
      h = baseSize * (1 + (rh - 1) * strength);
    }
    // Never let a single glyph exceed printable height
    if (h > innerH) {
      const s = innerH / h;
      w *= s;
      h = innerH;
    }

    const forceBreak = Boolean(cfg.respectBreaks && item.lineBreakBefore && cur.items.length > 0);
    const nextY = cur.items.length === 0 ? 0 : cur.usedH + charGap;
    const fitsVertically = cur.items.length === 0 || nextY + h <= innerH + 0.01;

    if (forceBreak || !fitsVertically) {
      rawCols.push(cur);
      cur = { items: [], maxW: 0, usedH: 0 };
    }

    const yRel = cur.items.length === 0 ? 0 : cur.usedH + charGap;
    cur.items.push({ item, w, h, yRel });
    cur.maxW = Math.max(cur.maxW, w);
    cur.usedH = yRel + h;
  }

  if (cur.items.length > 0) {
    rawCols.push(cur);
  }

  // Place columns from right to left; each column gets its own width in natural mode
  const minColW = cfg.sizingMode === 'natural' ? baseSize * 0.72 : baseSize;
  const columns: LayoutColumn[] = [];
  const glyphs: PlacedGlyph[] = [];
  let curRight = widthCm - marginXCm;

  rawCols.forEach((rc, colIndex) => {
    const colW = cfg.sizingMode === 'natural' ? Math.max(minColW, rc.maxW) : baseSize;
    const right = curRight;
    const left = right - colW;
    const centerX = left + colW / 2;
    const overflow = left < marginXCm - 0.05;

    const placedItems: PlacedGlyph[] = rc.items.map((entry, rowIndex) => {
      const g: PlacedGlyph = {
        key: entry.item.key,
        char: entry.item.char,
        colIndex,
        rowIndex,
        x: centerX - entry.w / 2,
        y: marginTopCm + entry.yRel,
        w: entry.w,
        h: entry.h,
        overflow,
      };
      glyphs.push(g);
      return g;
    });

    columns.push({
      index: colIndex,
      left,
      right,
      width: colW,
      centerX,
      usedHeight: rc.usedH,
      overflow,
      items: placedItems,
    });

    curRight = left - colGap;
  });

  const lastCol = columns[columns.length - 1];
  const lastColFillRatio = lastCol ? clamp(lastCol.usedHeight / innerH, 0, 1) : 0;
  const lastColRemainingCm = lastCol ? Math.max(0, innerH - lastCol.usedHeight) : innerH;
  const overflowCols = columns.filter((c) => c.overflow).length;
  const overflowChars = glyphs.filter((g) => g.overflow).length;
  const leftmost = lastCol ? lastCol.left : widthCm - marginXCm;
  const usedWidthCm = columns.length > 0 ? Math.max(0, widthCm - marginXCm - leftmost) : 0;
  const remainingLeftCm = leftmost - marginXCm;

  return {
    widthCm,
    heightCm,
    innerW,
    innerH,
    columns,
    glyphs,
    colCount: columns.length,
    colCharCounts: columns.map((c) => c.items.length),
    lastColFillRatio,
    lastColRemainingCm,
    overflowCols,
    overflowChars,
    usedWidthCm,
    remainingLeftCm,
  };
}
