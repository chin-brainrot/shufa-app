import { useEffect, useState } from 'preact/hooks';
import type { Work } from '../types';
import { dataUrl, glyphImageUrl, loadWorkGlyphs, pageImageUrl } from './data';
import { readList, type SavedGlyph } from './storage';

const IMAGE_CACHE = 'shufa-images';
const JSON_CACHE = 'shufa-data-json';
const META_CACHE = 'shufa-data-meta';
const META_KEY = 'shufa.offline.works.v1';
const EVENT = 'shufa-offline';

export interface OfflineWorkRecord {
  workId: string;
  version: number;
  pageCount: number;
  glyphCount: number;
  cachedAt: number;
}

export interface CacheProgress {
  done: number;
  total: number;
  failed: number;
}

export interface StorageUsageInfo {
  supported: boolean;
  cachedImages: number;
  cachedJsons: number;
  usageBytes: number | null;
  quotaBytes: number | null;
}

export function isCacheSupported(): boolean {
  return typeof window !== 'undefined' && 'caches' in window;
}

export function readOfflineWorks(): Record<string, OfflineWorkRecord> {
  try {
    const raw = window.localStorage.getItem(META_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, OfflineWorkRecord>) : {};
  } catch {
    return {};
  }
}

function writeOfflineWorks(map: Record<string, OfflineWorkRecord>): void {
  try {
    window.localStorage.setItem(META_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event(EVENT));
}

export function useOfflineWorks(): Record<string, OfflineWorkRecord> {
  const [map, setMap] = useState<Record<string, OfflineWorkRecord>>(() => readOfflineWorks());
  useEffect(() => {
    const update = () => setMap(readOfflineWorks());
    window.addEventListener(EVENT, update);
    window.addEventListener('storage', update);
    update();
    return () => {
      window.removeEventListener(EVENT, update);
      window.removeEventListener('storage', update);
    };
  }, []);
  return map;
}

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);
  return online;
}

async function cacheUrlsWithPool(
  cacheName: string,
  urls: string[],
  concurrency: number,
  onProgress?: (p: CacheProgress) => void,
  signal?: AbortSignal,
): Promise<CacheProgress> {
  const cache = await caches.open(cacheName);
  const progress: CacheProgress = { done: 0, total: urls.length, failed: 0 };
  if (urls.length === 0) {
    onProgress?.(progress);
    return progress;
  }

  let cursor = 0;
  const worker = async () => {
    while (cursor < urls.length) {
      if (signal?.aborted) return;
      const url = urls[cursor++];
      try {
        const hit = await cache.match(url);
        if (!hit) {
          const res = await fetch(url, { signal });
          if (res.ok) {
            await cache.put(url, res);
          } else {
            progress.failed++;
          }
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        progress.failed++;
      }
      progress.done++;
      onProgress?.({ ...progress });
    }
  };

  const workers = Array.from({ length: Math.min(concurrency, urls.length) }, () => worker());
  await Promise.all(workers);
  return progress;
}

/** 將單一字帖的 JSON、整頁圖與單字圖寫入離線快取 */
export async function cacheWorkOffline(
  work: Work,
  dataVersion: number,
  onProgress?: (p: CacheProgress) => void,
  signal?: AbortSignal,
): Promise<CacheProgress> {
  if (!isCacheSupported()) {
    throw new Error('此瀏覽器環境不支援離線快取（Cache Storage）');
  }

  const glyphsFile = await loadWorkGlyphs(work.id);
  const jsonCache = await caches.open(JSON_CACHE);
  const glyphsJsonUrl = dataUrl(`works/${work.id}/glyphs.json`);
  try {
    const res = await fetch(glyphsJsonUrl, { signal });
    if (res.ok) await jsonCache.put(glyphsJsonUrl, res);
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
  }

  const pageUrls = work.pages.map((p) => pageImageUrl(work.id, p.n));
  const glyphUrls = glyphsFile.glyphs.map((g) => glyphImageUrl(work.id, g.seq));
  const allUrls = [...pageUrls, ...glyphUrls];

  const result = await cacheUrlsWithPool(IMAGE_CACHE, allUrls, 6, onProgress, signal);

  if (!signal?.aborted) {
    const map = readOfflineWorks();
    map[work.id] = {
      workId: work.id,
      version: dataVersion,
      pageCount: pageUrls.length,
      glyphCount: glyphUrls.length,
      cachedAt: Date.now(),
    };
    writeOfflineWorks(map);
  }
  return result;
}

/** 移除單一字帖的離線快取圖片 */
export async function removeWorkOffline(workId: string): Promise<void> {
  if (isCacheSupported()) {
    const imgCache = await caches.open(IMAGE_CACHE);
    const keys = await imgCache.keys();
    const pagePrefix = `/data/works/${workId}/`;
    const glyphPrefix = `/data/glyphs/${workId}/`;
    await Promise.all(
      keys
        .filter((req) => req.url.includes(pagePrefix) || req.url.includes(glyphPrefix))
        .map((req) => imgCache.delete(req)),
    );

    const jsonCache = await caches.open(JSON_CACHE);
    const jsonKeys = await jsonCache.keys();
    await Promise.all(
      jsonKeys
        .filter((req) => req.url.includes(`/data/works/${workId}/`))
        .map((req) => jsonCache.delete(req)),
    );
  }
  const map = readOfflineWorks();
  delete map[workId];
  writeOfflineWorks(map);
}

/** 靜默快取單一單字圖片（供收藏／加入練字清單時自動呼叫） */
export async function warmGlyphCache(workId: string, seq: number): Promise<void> {
  if (!isCacheSupported()) return;
  try {
    const cache = await caches.open(IMAGE_CACHE);
    const url = glyphImageUrl(workId, seq);
    const hit = await cache.match(url);
    if (hit) return;
    const res = await fetch(url);
    if (res.ok) await cache.put(url, res);
  } catch {
    /* 離線或網路錯誤時靜默忽略 */
  }
}

/** 批次快取收藏夾與練字清單中所有單字圖片 */
export async function cacheSavedListsOffline(
  onProgress?: (p: CacheProgress) => void,
  signal?: AbortSignal,
): Promise<CacheProgress> {
  if (!isCacheSupported()) {
    throw new Error('此瀏覽器環境不支援離線快取（Cache Storage）');
  }
  const favs: SavedGlyph[] = readList('favorites');
  const plan: SavedGlyph[] = readList('practice');
  const uniq = new Set<string>();
  for (const g of [...favs, ...plan]) {
    uniq.add(glyphImageUrl(g.work, g.seq));
  }
  return cacheUrlsWithPool(IMAGE_CACHE, Array.from(uniq), 6, onProgress, signal);
}

/** 清除所有離線圖片與字帖索引紀錄 */
export async function clearAllOfflineCache(): Promise<void> {
  if (isCacheSupported()) {
    await caches.delete(IMAGE_CACHE);
    await caches.delete(JSON_CACHE);
    await caches.delete(META_CACHE);
  }
  writeOfflineWorks({});
}

export async function estimateOfflineUsage(): Promise<StorageUsageInfo> {
  if (!isCacheSupported()) {
    return {
      supported: false,
      cachedImages: 0,
      cachedJsons: 0,
      usageBytes: null,
      quotaBytes: null,
    };
  }
  const [imgCache, jsonCache] = await Promise.all([
    caches.open(IMAGE_CACHE),
    caches.open(JSON_CACHE),
  ]);
  const [imgKeys, jsonKeys] = await Promise.all([imgCache.keys(), jsonCache.keys()]);

  let usageBytes: number | null = null;
  let quotaBytes: number | null = null;
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      usageBytes = typeof est.usage === 'number' ? est.usage : null;
      quotaBytes = typeof est.quota === 'number' ? est.quota : null;
    }
  } catch {
    /* ignore */
  }

  return {
    supported: true,
    cachedImages: imgKeys.length,
    cachedJsons: jsonKeys.length,
    usageBytes,
    quotaBytes,
  };
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
