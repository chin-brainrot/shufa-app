/**
 * Convert any glyph image (dark-background rubbing or aged-paper ink scroll)
 * into clean transparent black ink suitable for compositing onto white Xuan paper.
 */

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

export function renderTransparentInkCanvas(
  img: HTMLImageElement,
  cacheKey: string,
): HTMLCanvasElement | null {
  const cached = inkCanvasCache.get(cacheKey);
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
  const isLightPaper = bgLum >= 128;

  // Build luminance histogram to find adaptive ink/paper thresholds
  const hist = new Uint32Array(256);
  let validCount = 0;
  for (let i = 0; i < total; i++) {
    const p = i * 4;
    const r = d[p];
    const g = d[p + 1];
    const b = d[p + 2];
    if (isLightPaper && r > 105 && r - g > 28 && r - b > 28) continue;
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
    // Ink scroll / printed black-on-white: paper is bright, strokes are dark
    const paperCut = Math.max(120, Math.min(bgLum - 8, percentile(0.75) - 6));
    const inkFloor = Math.min(paperCut - 35, percentile(0.03) + 12);
    const span = Math.max(32, paperCut - inkFloor);

    for (let i = 0; i < total; i++) {
      const p = i * 4;
      const r = d[p];
      const g = d[p + 1];
      const b = d[p + 2];
      // Suppress red collector seals so stray stamps don't clutter the white sheet
      if (r > 105 && r - g > 26 && r - b > 26) {
        d[p + 3] = 0;
        continue;
      }
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const norm = clamp((paperCut - lum) / span, 0, 1);
      const alpha = norm <= 0.04 ? 0 : Math.pow(norm, 1.15);
      d[p] = 24;
      d[p + 1] = 21;
      d[p + 2] = 19;
      d[p + 3] = Math.round(alpha * 255);
    }
  } else {
    // Dark stone rubbing: background is dark, strokes are bright
    const bgCut = Math.min(145, Math.max(bgLum + 18, percentile(0.55) + 16));
    const fgCeil = Math.max(bgCut + 35, percentile(0.97) - 8);
    const span = Math.max(32, fgCeil - bgCut);

    for (let i = 0; i < total; i++) {
      const p = i * 4;
      const lum = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
      const norm = clamp((lum - bgCut) / span, 0, 1);
      const alpha = norm <= 0.04 ? 0 : Math.pow(norm, 1.15);
      d[p] = 24;
      d[p + 1] = 21;
      d[p + 2] = 19;
      d[p + 3] = Math.round(alpha * 255);
    }
  }

  ctx.putImageData(imageData, 0, 0);
  inkCanvasCache.set(cacheKey, canvas);
  return canvas;
}

export function getTransparentInkUrl(img: HTMLImageElement, cacheKey: string): string | null {
  const cached = inkUrlCache.get(cacheKey);
  if (cached) return cached;
  const canvas = renderTransparentInkCanvas(img, cacheKey);
  if (!canvas) return null;
  try {
    const url = canvas.toDataURL('image/png');
    inkUrlCache.set(cacheKey, url);
    return url;
  } catch {
    return null;
  }
}
