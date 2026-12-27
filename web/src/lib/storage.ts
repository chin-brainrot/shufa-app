import { useEffect, useState } from 'preact/hooks';
import type { ScriptCode } from '../types';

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
  if (typeof window !== 'undefined' && 'caches' in window) {
    const padded = String(g.seq).padStart(4, '0');
    const url = `${import.meta.env.BASE_URL}data/glyphs/${g.work}/${padded}.webp`;
    caches
      .open('shufa-images')
      .then((cache) =>
        cache.match(url).then((hit) => {
          if (hit) return;
          return fetch(url).then((res) => (res.ok ? cache.put(url, res) : undefined));
        }),
      )
      .catch(() => undefined);
  }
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
