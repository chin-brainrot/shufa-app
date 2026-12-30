import { getReportedKeySet } from './reports';
import {
  SCRIPT_LABELS,
  SCRIPT_ORDER,
  type AppData,
  type Author,
  type CharFile,
  type CharSearchResult,
  type Meta,
  type ScriptCode,
  type SourceRecord,
  type VariantsData,
  type Work,
  type WorkGlyphsFile,
} from '../types';

const envDataBase = (import.meta.env.VITE_DATA_BASE_URL as string | undefined)?.trim();
export const DATA_BASE = envDataBase
  ? `${envDataBase.replace(/\/+$/, '')}/`
  : `${import.meta.env.BASE_URL}data/`;

export const IS_EXTERNAL_DATA = Boolean(envDataBase && /^https?:\/\//i.test(envDataBase));

/** Load an image safely for `<canvas>` pixel inspection / export (handles cross-origin CDN/R2). */
export function loadImageForCanvas(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (/^https?:\/\//i.test(src) || IS_EXTERNAL_DATA) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

let activeDataVersion: number | null = null;

export function getDataVersion(): number | null {
  return activeDataVersion;
}

export function setDataVersion(version: number): void {
  activeDataVersion = version;
}

export function dataUrl(relativePath: string, versioned = true): string {
  const clean = relativePath.replace(/^\/+/, '');
  const base = `${DATA_BASE}${clean}`;
  if (!versioned || activeDataVersion === null || clean === 'meta.json' || clean.includes('?')) {
    return base;
  }
  return `${base}?v=${activeDataVersion}`;
}

export function glyphImageUrl(workId: string, seq: number): string {
  const padded = String(seq).padStart(4, '0');
  return dataUrl(`glyphs/${workId}/${padded}.webp`);
}

export function pageImageUrl(workId: string, pageNum: number): string {
  const padded = String(pageNum).padStart(3, '0');
  return dataUrl(`works/${workId}/pages/p${padded}.webp`);
}

/** 判斷字帖單字圖是否為紙絹底黑字（墨跡或白底印本），用於切換背景底色、水墨透底與臨帖反白邏輯 */
export function isLightPaperWork(work?: { id: string; form: string } | null): boolean {
  if (!work) return false;
  return work.form === '墨跡' || work.id === 'yanta-shengjiaoxu';
}

const DYNASTY_RANK: Record<string, number> = {
  先秦: 1,
  秦: 2,
  西漢: 3,
  東漢: 4,
  漢: 5,
  三國魏: 6,
  三國: 7,
  西晉: 8,
  東晉: 9,
  晉: 10,
  南北朝: 11,
  北魏: 12,
  隋: 13,
  唐: 14,
  五代: 15,
  '五代／北宋': 16,
  北宋: 17,
  南宋: 18,
  宋: 19,
  元: 20,
  明: 21,
  清: 22,
};

export function compareDynasty(a: string, b: string): number {
  const ra = DYNASTY_RANK[a] ?? 99;
  const rb = DYNASTY_RANK[b] ?? 99;
  return ra - rb || a.localeCompare(b, 'zh-Hant');
}

export function charToCode(ch: string): string {
  const cp = ch.codePointAt(0);
  if (cp === undefined) return '';
  return cp.toString(16).toUpperCase();
}

async function fetchJson<T>(relativePath: string, versioned = true): Promise<T> {
  const res = await fetch(dataUrl(relativePath, versioned));
  if (!res.ok) {
    throw new Error(`無法載入 ${relativePath} (${res.status})`);
  }
  return res.json() as Promise<T>;
}

/** 向伺服器即時檢查最新 meta.json（略過瀏覽器 HTTP 快取） */
export async function fetchLatestMeta(): Promise<Meta> {
  const res = await fetch(`${DATA_BASE}meta.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`無法檢查更新 (${res.status})`);
  }
  return res.json() as Promise<Meta>;
}

let appDataPromise: Promise<AppData> | null = null;

export function loadAppData(): Promise<AppData> {
  if (!appDataPromise) {
    appDataPromise = fetchJson<Meta>('meta.json', false)
      .then((meta) => {
        setDataVersion(meta.version);
        return Promise.all([
          Promise.resolve(meta),
          fetchJson<Author[]>('authors.json'),
          fetchJson<Work[]>('works.json'),
          fetchJson<VariantsData>('variants.json'),
          fetchJson<SourceRecord[]>('sources.json').catch(() => [] as SourceRecord[]),
        ]);
      })
      .then(([meta, authors, works, variants, sources]) => {
        const authorMap = new Map<string, Author>();
        for (const a of authors) authorMap.set(a.id, a);

        const workMap = new Map<string, Work>();
        for (const w of works) workMap.set(w.id, w);

        const variantMap = new Map<string, string[]>();
        for (const group of variants.groups) {
          for (const ch of group) {
            const existing = variantMap.get(ch);
            if (existing) {
              const merged = new Set([...existing, ...group]);
              const arr = Array.from(merged);
              for (const m of arr) variantMap.set(m, arr);
            } else {
              variantMap.set(ch, group);
            }
          }
        }

        const s2tMap = new Map<string, string[]>();
        if (variants.s2t && typeof variants.s2t === 'object') {
          for (const [sc, targets] of Object.entries(variants.s2t)) {
            if (Array.isArray(targets) && targets.length > 0) {
              s2tMap.set(sc, targets);
            }
          }
        }

        const sourceMap = new Map<string, SourceRecord>();
        for (const s of sources) {
          if (s.work && !sourceMap.has(s.work)) {
            sourceMap.set(s.work, s);
          }
        }

        return { meta, authors, authorMap, works, workMap, variantMap, s2tMap, sourceMap };
      })
      .catch((err) => {
        appDataPromise = null;
        throw err;
      });
  }
  return appDataPromise;
}

const charFileCache = new Map<string, Promise<CharFile | null>>();

export function loadCharFile(ch: string): Promise<CharFile | null> {
  const code = charToCode(ch);
  if (!code) return Promise.resolve(null);
  let cached = charFileCache.get(code);
  if (!cached) {
    cached = fetch(dataUrl(`chars/${code}.json`))
      .then((res) => {
        if (!res.ok) return null;
        return res.json() as Promise<CharFile>;
      })
      .catch(() => null);
    charFileCache.set(code, cached);
  }
  return cached;
}

export function expandVariants(
  queryChar: string,
  variantMap: Map<string, string[]>,
  s2tMap?: Map<string, string[]>,
  includeS2T = true,
): { variants: string[]; s2tVariants: string[] } {
  const group = variantMap.get(queryChar);
  const strict = group ? [queryChar, ...group.filter((c) => c !== queryChar)] : [queryChar];
  const s2tExtra = includeS2T
    ? (s2tMap?.get(queryChar) ?? []).filter((c) => c !== queryChar && !strict.includes(c))
    : [];
  return {
    variants: [...strict, ...s2tExtra],
    s2tVariants: s2tExtra,
  };
}

export async function searchChar(
  rawChar: string,
  data: AppData,
  opts?: { includeS2T?: boolean },
): Promise<CharSearchResult> {
  const chars = Array.from(rawChar.trim());
  const query = chars[0] ?? '';
  if (!query) {
    return { query: '', variants: [], s2tVariants: [], groups: [], total: 0 };
  }

  const includeS2T = opts?.includeS2T ?? true;
  const { variants, s2tVariants } = expandVariants(query, data.variantMap, data.s2tMap, includeS2T);
  const s2tSet = new Set(s2tVariants);
  const files = await Promise.all(variants.map((v) => loadCharFile(v)));

  const seen = new Set<string>();
  const reported = getReportedKeySet();
  const byScript = new Map<ScriptCode, Array<CharFile['glyphs'][number] & { char: string }>>();

  files.forEach((file) => {
    if (!file) return;
    for (const g of file.glyphs) {
      if (seen.has(g.id)) continue;
      if (reported.has(`${g.work}:${g.seq}`)) continue;
      seen.add(g.id);
      const list = byScript.get(g.script) ?? [];
      list.push({ ...g, char: file.char });
      byScript.set(g.script, list);
    }
  });

  const groups: CharSearchResult['groups'] = [];
  let total = 0;

  const charRank = (ch: string): number => {
    if (ch === query) return 0;
    if (!s2tSet.has(ch)) return 1;
    return 2;
  };

  for (const script of SCRIPT_ORDER) {
    const items = byScript.get(script);
    if (items && items.length > 0) {
      items.sort(
        (a, b) =>
          charRank(a.char) - charRank(b.char) ||
          a.work.localeCompare(b.work) ||
          a.seq - b.seq,
      );
      groups.push({ script, label: SCRIPT_LABELS[script], items });
      total += items.length;
    }
  }

  return { query, variants, s2tVariants, groups, total };
}

export function searchWorks(
  works: Work[],
  authorMap: Map<string, Author>,
  query: string,
  scriptFilter: ScriptCode | 'all',
): Work[] {
  const q = query.trim().toLowerCase();
  return works.filter((w) => {
    if (scriptFilter !== 'all' && !w.scripts.includes(scriptFilter)) {
      return false;
    }
    if (!q) return true;
    const author = authorMap.get(w.author);
    const haystacks = [
      w.title,
      ...w.aliases,
      w.edition,
      w.form,
      author?.name ?? '',
      author?.dynasty ?? '',
      ...(author?.aliases ?? []),
      ...w.scripts.map((s) => SCRIPT_LABELS[s]),
    ];
    return haystacks.some((h) => h.toLowerCase().includes(q));
  });
}

const workGlyphsCache = new Map<string, Promise<WorkGlyphsFile>>();

export function loadWorkGlyphs(workId: string): Promise<WorkGlyphsFile> {
  let cached = workGlyphsCache.get(workId);
  if (!cached) {
    cached = fetchJson<WorkGlyphsFile>(`works/${workId}/glyphs.json`);
    workGlyphsCache.set(workId, cached);
  }
  return cached;
}

/**
 * Split a string into individual Unicode characters (handling CJK Extension B+ surrogate pairs).
 */
export function splitChars(str: string): string[] {
  return Array.from(str).filter((c) => !/\s/.test(c));
}

export function isCjkChar(ch: string): boolean {
  const cp = ch.codePointAt(0);
  if (cp === undefined) return false;
  return (
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x20000 && cp <= 0x2ffff)
  );
}
