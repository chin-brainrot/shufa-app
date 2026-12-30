/**
 * Convert any glyph image (dark-background rubbing or aged-paper/silk ink scroll)
 * into clean transparent ink suitable for compositing onto Xuan paper, dual-color
 * overlay comparison, or faint tracing sheets.
 */

export type InkTone = 'black' | 'red' | 'gold' | 'white' | 'trace-gray' | 'trace-red';

const TONE_RGB: Record<InkTone, [number, number, number]> = {
  black: [24, 21, 19],
  red: [179, 58, 43],
  gold: [212, 168, 56],
  white: [244, 239, 230],
  'trace-gray': [156, 150, 142],
  'trace-red': [210, 128, 118],
};

export interface InkRenderOptions {
  /** True when the source work is dark ink on paper/silk (墨跡 or white-paper print). */
  isLightPaper?: boolean;
  /** Output ink color tone (defaults to 'black'). */
  tone?: InkTone;
}

const inkUrlCache = new Map<string, string>();
const inkCanvasCache = new Map<string, HTMLCanvasElement>();

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function median(arr: number[]): number {
  if (arr.length === 0) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function buildCacheKey(cacheKey: string, opts?: InkRenderOptions): string {
  const pol = opts?.isLightPaper === undefined ? 'auto' : opts.isLightPaper ? 'L' : 'D';
  const tone = opts?.tone ?? 'black';
  return `${cacheKey}|${pol}|${tone}`;
}

export function renderTransparentInkCanvas(
  img: HTMLImageElement,
  cacheKey: string,
  opts?: InkRenderOptions,
): HTMLCanvasElement | null {
  const fullKey = buildCacheKey(cacheKey, opts);
  const cached = inkCanvasCache.get(fullKey);
  if (cached) return cached;

  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h) return null;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);

  let imageData: ImageData;
  try {
    imageData = ctx.getImageData(0, 0, w, h);
  } catch {
    return null;
  }

  const d = imageData.data;
  const total = w * h;

  // Estimate background luminance from border pixels
  const borderLums: number[] = [];
  for (let x = 0; x < w; x++) {
    const t = x * 4;
    const b = ((h - 1) * w + x) * 4;
    borderLums.push(0.299 * d[t] + 0.587 * d[t + 1] + 0.114 * d[t + 2]);
    borderLums.push(0.299 * d[b] + 0.587 * d[b + 1] + 0.114 * d[b + 2]);
  }
  for (let y = 1; y < h - 1; y++) {
    const l = y * w * 4;
    const r = (y * w + (w - 1)) * 4;
    borderLums.push(0.299 * d[l] + 0.587 * d[l + 1] + 0.114 * d[l + 2]);
    borderLums.push(0.299 * d[r] + 0.587 * d[r + 1] + 0.114 * d[r + 2]);
  }
  const bgLum = median(borderLums);
  // Honor work-level polarity so dark aged silk (bgLum ~105-124) is never inverted as a rubbing
  const isLightPaper = opts?.isLightPaper ?? bgLum >= 128;
  const [outR, outG, outB] = TONE_RGB[opts?.tone ?? 'black'];

  // Build luminance histogram to find adaptive ink/paper thresholds
  const hist = new Uint32Array(256);
  let validCount = 0;
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const r = d[p];
    const g = d[p + 1];
    const b = d[p + 2];
    if (isLightPaper && r > 105 && r - g > 26 && r - b > 26) continue;
    const lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    hist[lum]++;
    validCount++;
  }

  const percentile = (pct: number): number => {
    const target = validCount * pct;
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= target) return v;
    }
    return 128;
  };

  if (isLightPaper) {
    // Ink scroll / aged silk / printed black-on-white: background is brighter than strokes
    const p65 = percentile(0.65);
    const p03 = percentile(0.03);
    const dyn = Math.max(24, bgLum - p03);
    const paperCut = Math.max(40, Math.min(bgLum - Math.max(10, dyn * 0.24), p65 - 4));
    const inkFloor = Math.min(paperCut - 16, p03 + dyn * 0.12);
    const span = Math.max(16, paperCut - inkFloor);

    for (let i = 0; i < total; i++) {
      const p = i * 4;
      const r = d[p];
      const g = d[p + 1];
      const b = d[p + 2];
      // Suppress red collector seals so stray stamps don't clutter the sheet
      if (r > 105 && r - g > 26 && r - b > 26) {
        d[p + 3] = 0;
        continue;
      }
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const norm = clamp((paperCut - lum) / span, 0, 1);
      const alpha = norm <= 0.06 ? 0 : Math.pow(norm, 1.2);
      d[p] = outR;
      d[p + 1] = outG;
      d[p + 2] = outB;
      d[p + 3] = Math.round(alpha * 255);
    }
  } else {
    // Stone rubbing (dark or pale-grey stone): strokes are brighter than stone background
    const bgCut = Math.min(190, Math.max(bgLum + 16, percentile(0.55) + 14));
    const fgCeil = Math.max(bgCut + 28, percentile(0.97) - 6);
    const span = Math.max(24, fgCeil - bgCut);

    for (let i = 0; i < total; i++) {
      const p = i * 4;
      const lum = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
      const norm = clamp((lum - bgCut) / span, 0, 1);
      const alpha = norm <= 0.05 ? 0 : Math.pow(norm, 1.15);
      d[p] = outR;
      d[p + 1] = outG;
      d[p + 2] = outB;
      d[p + 3] = Math.round(alpha * 255);
    }
  }

  ctx.putImageData(imageData, 0, 0);
  inkCanvasCache.set(fullKey, canvas);
  return canvas;
}

export function getTransparentInkUrl(
  img: HTMLImageElement,
  cacheKey: string,
  opts?: InkRenderOptions,
): string | null {
  const fullKey = buildCacheKey(cacheKey, opts);
  const cached = inkUrlCache.get(fullKey);
  if (cached) return cached;
  const canvas = renderTransparentInkCanvas(img, cacheKey, opts);
  if (!canvas) return null;
  try {
    const url = canvas.toDataURL('image/png');
    inkUrlCache.set(fullKey, url);
    return url;
  } catch {
    return null;
  }
}
