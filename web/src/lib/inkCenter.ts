import { useEffect, useRef, useState } from 'preact/hooks';

export interface InkOffset {
  /** Horizontal shift in percent of the square <img> box */
  tx: number;
  /** Vertical shift in percent of the square <img> box */
  ty: number;
}

const ZERO_OFFSET: InkOffset = { tx: 0, ty: 0 };
const cache = new Map<string, InkOffset>();

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function luminance(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Compute the offset needed to shift an image's main ink region
 * to the center of a square container with `object-fit: contain`.
 */
export function computeInkOffset(
  img: HTMLImageElement,
  cacheKey?: string,
  isLightPaper?: boolean,
): InkOffset {
  const baseKey = cacheKey ?? img.currentSrc ?? img.src;
  const polTag = isLightPaper === undefined ? 'auto' : isLightPaper ? 'L' : 'D';
  const key = baseKey ? `${baseKey}|${polTag}` : '';
  if (key && cache.has(key)) return cache.get(key)!;

  const natW = img.naturalWidth;
  const natH = img.naturalHeight;
  if (!natW || !natH) return ZERO_OFFSET;

  const maxDim = 128;
  const scale = Math.min(1, maxDim / Math.max(natW, natH));
  const w = Math.max(1, Math.round(natW * scale));
  const h = Math.max(1, Math.round(natH * scale));

  let data: Uint8ClampedArray;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return ZERO_OFFSET;
    ctx.drawImage(img, 0, 0, w, h);
    data = ctx.getImageData(0, 0, w, h).data;
  } catch {
    return ZERO_OFFSET;
  }

  // Estimate background luminance robustly from border pixels
  const borderLums: number[] = [];
  for (let x = 0; x < w; x++) {
    const t = x * 4;
    const b = ((h - 1) * w + x) * 4;
    if (data[t + 3] > 128) borderLums.push(luminance(data[t], data[t + 1], data[t + 2]));
    if (data[b + 3] > 128) borderLums.push(luminance(data[b], data[b + 1], data[b + 2]));
  }
  for (let y = 1; y < h - 1; y++) {
    const l = y * w * 4;
    const r = (y * w + (w - 1)) * 4;
    if (data[l + 3] > 128) borderLums.push(luminance(data[l], data[l + 1], data[l + 2]));
    if (data[r + 3] > 128) borderLums.push(luminance(data[r], data[r + 1], data[r + 2]));
  }

  const bgLum = borderLums.length > 0 ? median(borderLums) : 255;
  // Honor work-level polarity when known so dark aged silk (bgLum ~105-124) centers on ink, not silk highlights
  const isLightBg = isLightPaper ?? bgLum >= 128;

  // Build contrast map and sample histogram to pick an adaptive threshold
  const contrast = new Float32Array(w * h);
  const hist = new Uint32Array(256);
  let sampleCount = 0;

  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    const a = data[p + 3];
    if (a < 128) continue;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];

    // Ignore red seal marks on paper/silk so they don't pull the grid off-center
    if (isLightBg && r > 105 && r - g > 26 && r - b > 26) continue;

    const lum = luminance(r, g, b);
    const diff = isLightBg ? bgLum - lum : lum - bgLum;
    if (diff > 0) {
      const clamped = diff > 255 ? 255 : diff;
      contrast[i] = clamped;
      hist[Math.round(clamped)]++;
      sampleCount++;
    }
  }

  if (sampleCount < 16) {
    if (key) cache.set(key, ZERO_OFFSET);
    return ZERO_OFFSET;
  }

  // Approximate 98th percentile contrast among foreground candidates
  let acc = 0;
  let p98 = 120;
  const target = sampleCount * 0.98;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= target) {
      p98 = v;
      break;
    }
  }

  const threshold = clamp(p98 * 0.38, 14, 80);

  // Project ink weight onto X and Y axes
  const colWeights = new Float64Array(w);
  const rowWeights = new Float64Array(h);
  let totalWeight = 0;

  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      const c = contrast[rowOff + x];
      if (c >= threshold) {
        colWeights[x] += c;
        rowWeights[y] += c;
        totalWeight += c;
      }
    }
  }

  if (totalWeight <= 0) {
    if (key) cache.set(key, ZERO_OFFSET);
    return ZERO_OFFSET;
  }

  // Trim 1.5% from each edge to ignore tiny specks or neighbor edge strokes
  const findTrimmedBounds = (weights: Float64Array, total: number): [number, number] => {
    const lowCut = total * 0.015;
    const highCut = total * 0.985;
    let sum = 0;
    let start = 0;
    let end = weights.length - 1;
    let foundStart = false;
    for (let i = 0; i < weights.length; i++) {
      sum += weights[i];
      if (!foundStart && sum >= lowCut) {
        start = i;
        foundStart = true;
      }
      if (sum >= highCut) {
        end = i;
        break;
      }
    }
    return [start, end];
  };

  const [x0, x1] = findTrimmedBounds(colWeights, totalWeight);
  const [y0, y1] = findTrimmedBounds(rowWeights, totalWeight);

  // Normalized ink bounding-box center in [0, 1]
  const cx = (x0 + x1 + 1) / (2 * w);
  const cy = (y0 + y1 + 1) / (2 * h);

  // Account for `object-fit: contain` inside a square box
  const fitX = Math.min(1, natW / natH);
  const fitY = Math.min(1, natH / natW);

  const dx = clamp(0.5 - cx, -0.25, 0.25);
  const dy = clamp(0.5 - cy, -0.25, 0.25);

  const result: InkOffset = {
    tx: Number((dx * fitX * 100).toFixed(2)),
    ty: Number((dy * fitY * 100).toFixed(2)),
  };

  if (key) cache.set(key, result);
  return result;
}

/**
 * Reset offset when `src` changes and return `onLoad` handler to compute
 * the auto-center transform for the current image.
 */
export function useInkCenter(
  src: string,
  isLightPaper?: boolean,
): {
  imgRef: { current: HTMLImageElement | null };
  offset: InkOffset;
  onImageLoad: (e: Event) => void;
} {
  const polTag = isLightPaper === undefined ? 'auto' : isLightPaper ? 'L' : 'D';
  const fullKey = `${src}|${polTag}`;
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [offset, setOffset] = useState<InkOffset>(() => cache.get(fullKey) ?? ZERO_OFFSET);

  useEffect(() => {
    const cached = cache.get(fullKey);
    if (cached) {
      setOffset(cached);
      return;
    }
    setOffset(ZERO_OFFSET);
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setOffset(computeInkOffset(img, src, isLightPaper));
    }
  }, [src, isLightPaper, fullKey]);

  const onImageLoad = (e: Event) => {
    const img = e.currentTarget as HTMLImageElement | null;
    if (!img) return;
    setOffset(computeInkOffset(img, src, isLightPaper));
  };

  return { imgRef, offset, onImageLoad };
}
