import { useEffect, useState } from 'preact/hooks';
import type { ScriptCode } from '../types';
import { glyphKey } from './storage';

export type ReportReason = 'wrong_char' | 'bad_crop' | 'blurry' | 'other';

export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  wrong_char: '釋文不符',
  bad_crop: '切字錯位',
  blurry: '殘缺模糊',
  other: '其他問題',
};

export interface ReportedGlyph {
  work: string;
  seq: number;
  char: string;
  page: number;
  script: ScriptCode;
  reason: ReportReason;
  note?: string;
  t: number;
}

const REPORT_KEY = 'shufa.reports.v1';
const EVENT = 'shufa-reports';

export function readReports(): ReportedGlyph[] {
  try {
    const raw = window.localStorage.getItem(REPORT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ReportedGlyph[]) : [];
  } catch {
    return [];
  }
}

function writeReports(list: ReportedGlyph[]): void {
  try {
    window.localStorage.setItem(REPORT_KEY, JSON.stringify(list));
  } catch {
    /* 儲存空間不足或被停用時忽略 */
  }
  window.dispatchEvent(new Event(EVENT));
}

export function getReportedKeySet(): Set<string> {
  return new Set(readReports().map(glyphKey));
}

export function isReported(g: { work: string; seq: number }): boolean {
  const k = glyphKey(g);
  return readReports().some((x) => glyphKey(x) === k);
}

export function reportGlyph(
  g: Omit<ReportedGlyph, 't'>,
): ReportedGlyph[] {
  const list = readReports();
  const k = glyphKey(g);
  const idx = list.findIndex((x) => glyphKey(x) === k);
  const entry: ReportedGlyph = { ...g, note: g.note?.trim() || undefined, t: Date.now() };
  if (idx >= 0) {
    list[idx] = entry;
  } else {
    list.unshift(entry);
  }
  writeReports(list);
  return list;
}

export function unreportGlyph(g: { work: string; seq: number }): void {
  const k = glyphKey(g);
  writeReports(readReports().filter((x) => glyphKey(x) !== k));
}

export function clearReports(): void {
  writeReports([]);
}

export function useReports(): ReportedGlyph[] {
  const [list, setList] = useState<ReportedGlyph[]>(() => readReports());
  useEffect(() => {
    const update = () => setList(readReports());
    window.addEventListener(EVENT, update);
    window.addEventListener('storage', update);
    update();
    return () => {
      window.removeEventListener(EVENT, update);
      window.removeEventListener('storage', update);
    };
  }, []);
  return list;
}

/** 產出與 pipeline/work/{workId}/review.json 相容的報錯匯出內容 */
export function buildReportsExport(dataVersion: number) {
  const reports = readReports();
  const byWork: Record<string, { hidden: number[]; notes: Record<string, string> }> = {};

  for (const r of reports) {
    if (!byWork[r.work]) {
      byWork[r.work] = { hidden: [], notes: {} };
    }
    if (!byWork[r.work].hidden.includes(r.seq)) {
      byWork[r.work].hidden.push(r.seq);
    }
    const label = REPORT_REASON_LABELS[r.reason];
    byWork[r.work].notes[String(r.seq)] = r.note
      ? `${r.char}：${label}（${r.note}）`
      : `${r.char}：${label}`;
  }

  for (const w of Object.values(byWork)) {
    w.hidden.sort((a, b) => a - b);
  }

  return {
    exportedAt: new Date().toISOString(),
    dataVersion,
    total: reports.length,
    byWork,
    reports,
  };
}
