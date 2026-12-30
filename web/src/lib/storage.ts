import { useEffect, useState } from 'preact/hooks';
import type { ScriptCode } from '../types';
import { warmGlyphCache } from './offline';

/** 收藏 / 練字清單中的一個單字（以字帖 + 序號識別） */
export interface SavedGlyph {
  char: string;
  work: string;
  seq: number;
  page: number;
  script: ScriptCode;
  t: number;
}

export type ListName = 'favorites' | 'practice';

const KEYS: Record<ListName, string> = {
  favorites: 'shufa.favorites.v1',
  practice: 'shufa.practice.v1',
};

const RECENT_KEY = 'shufa.recent.v1';
const EVENT = 'shufa-storage';

export function glyphKey(g: { work: string; seq: number }): string {
  return `${g.work}:${g.seq}`;
}

export function readList(name: ListName): SavedGlyph[] {
  try {
    const raw = window.localStorage.getItem(KEYS[name]);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedGlyph[]) : [];
  } catch {
    return [];
  }
}

function writeList(name: ListName, list: SavedGlyph[]): void {
  try {
    window.localStorage.setItem(KEYS[name], JSON.stringify(list));
  } catch {
    /* 儲存空間不足或被停用時忽略 */
  }
  window.dispatchEvent(new Event(EVENT));
}

export function hasInList(name: ListName, g: { work: string; seq: number }): boolean {
  const k = glyphKey(g);
  return readList(name).some((x) => glyphKey(x) === k);
}

/** 加入或移除；回傳操作後是否在清單中 */
export function toggleInList(name: ListName, g: Omit<SavedGlyph, 't'>): boolean {
  const list = readList(name);
  const k = glyphKey(g);
  const idx = list.findIndex((x) => glyphKey(x) === k);
  if (idx >= 0) {
    list.splice(idx, 1);
    writeList(name, list);
    return false;
  }
  list.unshift({ ...g, t: Date.now() });
  writeList(name, list);
  // 靜默快取單字圖，讓收藏與練字清單支援離線瀏覽
  void warmGlyphCache(g.work, g.seq);
  return true;
}

export function removeFromList(name: ListName, g: { work: string; seq: number }): void {
  const k = glyphKey(g);
  writeList(
    name,
    readList(name).filter((x) => glyphKey(x) !== k),
  );
}

export function clearList(name: ListName): void {
  writeList(name, []);
}

/** 訂閱清單變化（同頁面與跨分頁） */
export function useList(name: ListName): SavedGlyph[] {
  const [list, setList] = useState<SavedGlyph[]>(() => readList(name));
  useEffect(() => {
    const update = () => setList(readList(name));
    window.addEventListener(EVENT, update);
    window.addEventListener('storage', update);
    update();
    return () => {
      window.removeEventListener(EVENT, update);
      window.removeEventListener('storage', update);
    };
  }, [name]);
  return list;
}

export function readRecentChars(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function recordRecentChar(ch: string, max = 12): string[] {
  const trimmed = ch.trim();
  if (!trimmed) return readRecentChars();
  const next = [trimmed, ...readRecentChars().filter((x) => x !== trimmed)].slice(0, max);
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  return next;
}

export function clearRecentChars(): void {
  try {
    window.localStorage.removeItem(RECENT_KEY);
  } catch {
    /* ignore */
  }
}

/* ---------------- 閱讀進度記憶 (shufa.reading.v1) ---------------- */

export interface ReadingRecord {
  workId: string;
  page: number;
  seq?: number;
  t: number;
}

const READING_KEY = 'shufa.reading.v1';
const READING_EVENT = 'shufa-reading';

export function readReadingMap(): Record<string, ReadingRecord> {
  try {
    const raw = window.localStorage.getItem(READING_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, ReadingRecord>) : {};
  } catch {
    return {};
  }
}

function writeReadingMap(map: Record<string, ReadingRecord>): void {
  try {
    window.localStorage.setItem(READING_KEY, JSON.stringify(map));
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event(READING_EVENT));
}

export function getReadingProgress(workId: string): ReadingRecord | undefined {
  return readReadingMap()[workId];
}

export function saveReadingProgress(workId: string, page: number, seq?: number): void {
  if (!workId || page < 1) return;
  const map = readReadingMap();
  map[workId] = { workId, page, seq, t: Date.now() };
  // Keep at most 40 recent works
  const entries = Object.values(map).sort((a, b) => b.t - a.t).slice(0, 40);
  const trimmed: Record<string, ReadingRecord> = {};
  for (const e of entries) trimmed[e.workId] = e;
  writeReadingMap(trimmed);
}

export function useReadingHistory(): ReadingRecord[] {
  const [list, setList] = useState<ReadingRecord[]>(() =>
    Object.values(readReadingMap()).sort((a, b) => b.t - a.t),
  );
  useEffect(() => {
    const update = () => setList(Object.values(readReadingMap()).sort((a, b) => b.t - a.t));
    window.addEventListener(READING_EVENT, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(READING_EVENT, update);
      window.removeEventListener('storage', update);
    };
  }, []);
  return list;
}

/* ---------------- 多字比字台暫存 (shufa.bench.v1) ---------------- */

export interface BenchGlyph {
  char: string;
  work: string;
  seq: number;
  page: number;
  script: ScriptCode;
}

export const MAX_BENCH = 4;
const BENCH_KEY = 'shufa.bench.v1';
const BENCH_EVENT = 'shufa-bench';

export function readBench(): BenchGlyph[] {
  try {
    const raw = window.localStorage.getItem(BENCH_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as BenchGlyph[]).slice(0, MAX_BENCH) : [];
  } catch {
    return [];
  }
}

function writeBench(list: BenchGlyph[]): void {
  try {
    window.localStorage.setItem(BENCH_KEY, JSON.stringify(list.slice(0, MAX_BENCH)));
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event(BENCH_EVENT));
}

export function hasInBench(g: { work: string; seq: number }): boolean {
  const k = glyphKey(g);
  return readBench().some((x) => glyphKey(x) === k);
}

export function toggleInBench(g: BenchGlyph): 'added' | 'removed' | 'full' {
  const list = readBench();
  const k = glyphKey(g);
  const idx = list.findIndex((x) => glyphKey(x) === k);
  if (idx >= 0) {
    list.splice(idx, 1);
    writeBench(list);
    return 'removed';
  }
  if (list.length >= MAX_BENCH) {
    return 'full';
  }
  list.push(g);
  writeBench(list);
  return 'added';
}

export function removeFromBench(g: { work: string; seq: number }): void {
  const k = glyphKey(g);
  writeBench(readBench().filter((x) => glyphKey(x) !== k));
}

export function clearBench(): void {
  writeBench([]);
}

export function useBench(): BenchGlyph[] {
  const [list, setList] = useState<BenchGlyph[]>(() => readBench());
  useEffect(() => {
    const update = () => setList(readBench());
    window.addEventListener(BENCH_EVENT, update);
    window.addEventListener('storage', update);
    return () => {
      window.removeEventListener(BENCH_EVENT, update);
      window.removeEventListener('storage', update);
    };
  }, []);
  return list;
}

/* ---------------- 個人資料備份與還原 ---------------- */

const REPORT_KEY = 'shufa.reports.v1';
const REPORT_EVENT = 'shufa-reports';
const PRACTICE_PREF_KEY = 'shufa.practice.prefs.v1';

export interface PersonalBackupPayload {
  schema: 'shufa-personal-backup-v1';
  exportedAt: string;
  dataVersion?: number;
  favorites: SavedGlyph[];
  practice: SavedGlyph[];
  reports: unknown[];
  recentChars: string[];
  readingProgress: Record<string, ReadingRecord>;
  practicePrefs?: unknown;
}

export function buildPersonalBackup(dataVersion?: number): PersonalBackupPayload {
  let reports: unknown[] = [];
  let practicePrefs: unknown = undefined;
  try {
    const rr = window.localStorage.getItem(REPORT_KEY);
    if (rr) {
      const p = JSON.parse(rr);
      if (Array.isArray(p)) reports = p;
    }
    const pp = window.localStorage.getItem(PRACTICE_PREF_KEY);
    if (pp) practicePrefs = JSON.parse(pp);
  } catch {
    /* ignore */
  }

  return {
    schema: 'shufa-personal-backup-v1',
    exportedAt: new Date().toISOString(),
    dataVersion,
    favorites: readList('favorites'),
    practice: readList('practice'),
    reports,
    recentChars: readRecentChars(),
    readingProgress: readReadingMap(),
    practicePrefs,
  };
}

export interface BackupImportSummary {
  favorites: number;
  practice: number;
  reports: number;
  reading: number;
}

export function importPersonalBackup(
  rawJson: string,
  mode: 'merge' | 'replace' = 'merge',
): BackupImportSummary {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('JSON 格式錯誤，無法解析備份檔');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('無效的備份檔內容');
  }
  if (
    parsed.schema !== 'shufa-personal-backup-v1' &&
    !Array.isArray(parsed.favorites) &&
    !Array.isArray(parsed.practice) &&
    !Array.isArray(parsed.reports)
  ) {
    throw new Error('此檔案不是西英書法助手的個人備份檔');
  }

  const mergeByGlyphKey = <T extends { work: string; seq: number; t?: number }>(
    incoming: unknown,
    existing: T[],
  ): T[] => {
    const inc = Array.isArray(incoming)
      ? (incoming.filter(
          (x): x is T =>
            Boolean(x && typeof x === 'object' && typeof (x as T).work === 'string' && typeof (x as T).seq === 'number'),
        ) as T[])
      : [];
    if (mode === 'replace') return inc;
    const map = new Map<string, T>();
    for (const item of existing) map.set(glyphKey(item), item);
    for (const item of inc) {
      const k = glyphKey(item);
      const prev = map.get(k);
      if (!prev || (item.t ?? 0) >= (prev.t ?? 0)) {
        map.set(k, item);
      }
    }
    return Array.from(map.values()).sort((a, b) => (b.t ?? 0) - (a.t ?? 0));
  };

  const nextFav = mergeByGlyphKey<SavedGlyph>(parsed.favorites, readList('favorites'));
  const nextPrac = mergeByGlyphKey<SavedGlyph>(parsed.practice, readList('practice'));
  writeList('favorites', nextFav);
  writeList('practice', nextPrac);

  // Reports
  let existingReports: Array<{ work: string; seq: number; t?: number }> = [];
  try {
    const rr = window.localStorage.getItem(REPORT_KEY);
    if (rr) {
      const pr = JSON.parse(rr);
      if (Array.isArray(pr)) existingReports = pr;
    }
  } catch {
    /* ignore */
  }
  const nextReports = mergeByGlyphKey(parsed.reports, existingReports);
  try {
    window.localStorage.setItem(REPORT_KEY, JSON.stringify(nextReports));
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event(REPORT_EVENT));

  // Recent chars
  if (Array.isArray(parsed.recentChars)) {
    const incChars = parsed.recentChars.filter((c): c is string => typeof c === 'string' && c.trim().length > 0);
    const mergedChars =
      mode === 'replace'
        ? incChars.slice(0, 12)
        : Array.from(new Set([...incChars, ...readRecentChars()])).slice(0, 12);
    try {
      window.localStorage.setItem(RECENT_KEY, JSON.stringify(mergedChars));
    } catch {
      /* ignore */
    }
  }

  // Reading progress
  const existingReading = mode === 'replace' ? {} : readReadingMap();
  const nextReading: Record<string, ReadingRecord> = { ...existingReading };
  if (parsed.readingProgress && typeof parsed.readingProgress === 'object') {
    for (const rec of Object.values(parsed.readingProgress as Record<string, ReadingRecord>)) {
      if (rec && typeof rec.workId === 'string' && typeof rec.page === 'number') {
        const prev = nextReading[rec.workId];
        if (!prev || (rec.t ?? 0) >= (prev.t ?? 0)) {
          nextReading[rec.workId] = rec;
        }
      }
    }
  }
  writeReadingMap(nextReading);

  if (parsed.practicePrefs && typeof parsed.practicePrefs === 'object' && mode === 'replace') {
    try {
      window.localStorage.setItem(PRACTICE_PREF_KEY, JSON.stringify(parsed.practicePrefs));
    } catch {
      /* ignore */
    }
  }

  return {
    favorites: nextFav.length,
    practice: nextPrac.length,
    reports: nextReports.length,
    reading: Object.keys(nextReading).length,
  };
}
