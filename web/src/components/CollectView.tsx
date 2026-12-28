import { useEffect, useMemo, useState } from 'preact/hooks';
import { glyphImageUrl, isCjkChar, isLightPaperWork, searchChar } from '../lib/data';
import { computeInkOffset } from '../lib/inkCenter';
import { navigate } from '../lib/router';
import { glyphKey } from '../lib/storage';
import { useModalBehavior } from '../lib/useModal';
import { useToast } from '../lib/useToast';
import { SCRIPT_LABELS, type AppData, type CharGlyphEntry, type ScriptCode } from '../types';
import { CollectSheetPreview, type SheetCellItem } from './CollectSheetPreview';

type Cand = CharGlyphEntry & { char: string };
type ScriptFilter = ScriptCode | 'all';

interface CollectViewProps {
  data: AppData;
  initialQuery?: string;
}

const EXAMPLES = ['海納百川 有容乃大', '靜以修身\n儉以養德', '山高水長'];
const SPLIT_RE = /[\s，。；、！？,.;!?：:]+/;

interface Cell {
  key: string;
  char: string;
  cands: Cand[]; // 依目前篩選與優先順序排序，第一個為預設
  allCands: Cand[]; // 所有書體之可替換選項（依優先順序排序）
}

function isLightGlyphBackground(img: HTMLImageElement): boolean {
  try {
    const w = Math.min(32, img.naturalWidth);
    const h = Math.min(32, img.naturalHeight);
    if (!w || !h) return false;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    ctx.drawImage(img, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    let sum = 0;
    let cnt = 0;
    for (let x = 0; x < w; x++) {
      for (const y of [0, h - 1]) {
        const p = (y * w + x) * 4;
        sum += 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
        cnt++;
      }
    }
    return cnt > 0 && sum / cnt >= 128;
  } catch {
    return false;
  }
}

export function CollectView({ data, initialQuery = '' }: CollectViewProps) {
  const [text, setText] = useState(initialQuery);
  const [committed, setCommitted] = useState(initialQuery);
  const [scriptFilter, setScriptFilter] = useState<ScriptFilter>('all');
  const [authorPref, setAuthorPref] = useState<string>('auto');
  const [viewMode, setViewMode] = useState<'grid' | 'sheet'>('grid');
  const [vertical, setVertical] = useState(false);
  const [cellSize, setCellSize] = useState<'sm' | 'md' | 'lg'>('md');
  const [cleanMode, setCleanMode] = useState(false);
  const [candMap, setCandMap] = useState<Map<string, Cand[]>>(new Map());
  const [loading, setLoading] = useState(false);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [pickerKey, setPickerKey] = useState<string | null>(null);
  const [pickerScript, setPickerScript] = useState<ScriptFilter>('all');
  const [exporting, setExporting] = useState(false);
  const { toast, showToast } = useToast(2200);

  useModalBehavior(() => setPickerKey(null), Boolean(pickerKey));

  useEffect(() => {
    setText(initialQuery);
    setCommitted(initialQuery);
  }, [initialQuery]);

  const lines = useMemo(
    () =>
      committed
        .split(SPLIT_RE)
        .map((l) => Array.from(l).filter(isCjkChar))
        .filter((l) => l.length > 0),
    [committed],
  );

  // 載入所需單字
  useEffect(() => {
    const uniq = Array.from(new Set(lines.flat()));
    if (uniq.length === 0) {
      setCandMap(new Map());
      return;
    }
    let cancelled = false;
    setLoading(true);
    Promise.all(uniq.map((c) => searchChar(c, data))).then((results) => {
      if (cancelled) return;
      const m = new Map<string, Cand[]>();
      results.forEach((r, i) => m.set(uniq[i], r.groups.flatMap((g) => g.items)));
      setCandMap(m);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [lines, data]);

  const authorOf = (g: Cand) => data.workMap.get(g.work)?.author ?? '';

  // 有收錄的書家（供手動選擇）
  const authorOptions = useMemo(() => {
    const ids = new Set<string>();
    for (const w of data.works) ids.add(w.author);
    return Array.from(ids).map((id) => ({ id, name: data.authorMap.get(id)?.name ?? id }));
  }, [data]);

  const { cells, mainAuthor, preferredScript } = useMemo(() => {
    const filtered = (list: Cand[]) =>
      scriptFilter === 'all' ? list : list.filter((g) => g.script === scriptFilter);

    // 1. 決定主要書家：手動，或涵蓋字數最多者
    let main = authorPref;
    if (main === 'auto') {
      const cover = new Map<string, number>();
      for (const ch of new Set(lines.flat())) {
        const authors = new Set(filtered(candMap.get(ch) ?? []).map(authorOf));
        authors.forEach((a) => cover.set(a, (cover.get(a) ?? 0) + 1));
      }
      let best = 0;
      main = '';
      cover.forEach((n, a) => {
        if (n > best) {
          best = n;
          main = a;
        }
      });
    }

    // 2. 決定偏好書體：指定，或主要書家出現最多的書體
    let pref: ScriptCode | null = scriptFilter === 'all' ? null : scriptFilter;
    if (!pref && main) {
      const count = new Map<ScriptCode, number>();
      for (const list of candMap.values())
        for (const g of list) if (authorOf(g) === main) count.set(g.script, (count.get(g.script) ?? 0) + 1);
      let best = 0;
      count.forEach((n, s) => {
        if (n > best) {
          best = n;
          pref = s;
        }
      });
    }

    // 3. 排序：同書家同書體 → 其他書家同書體 → 同書家其他書體 → 其他
    const tier = (g: Cand) => {
      const sameAuthor = authorOf(g) === main;
      const sameScript = !pref || g.script === pref;
      if (sameAuthor && sameScript) return 0;
      if (sameScript) return 1;
      if (sameAuthor) return 2;
      return 3;
    };

    const sortFn = (a: Cand, b: Cand) => tier(a) - tier(b) || a.work.localeCompare(b.work) || a.seq - b.seq;

    const out: Cell[][] = lines.map((line, li) =>
      line.map((ch, ci) => {
        const raw = candMap.get(ch) ?? [];
        const allSorted = raw.slice().sort(sortFn);
        const sorted = filtered(allSorted);
        return { key: `${li}-${ci}`, char: ch, cands: sorted, allCands: allSorted };
      }),
    );
    return { cells: out, mainAuthor: main, preferredScript: pref as ScriptCode | null };
  }, [lines, candMap, scriptFilter, authorPref, data]);

  // 選項改變時重置手動挑選與彈窗
  useEffect(() => {
    setPicks({});
    setPickerKey(null);
  }, [committed, scriptFilter, authorPref]);

  function pickedGlyph(c: Cell): Cand | undefined {
    const pickedId = picks[c.key];
    if (pickedId) {
      const found = c.allCands.find((g) => glyphKey(g) === pickedId);
      if (found) return found;
    }
    return c.cands[0];
  }

  const all = cells.flat();
  const stats = useMemo(() => {
    let same = 0;
    let fill = 0;
    let missing = 0;
    for (const c of all) {
      const g = pickedGlyph(c);
      if (!g) missing++;
      else if (authorOf(g) === mainAuthor) same++;
      else fill++;
    }
    return { same, fill, missing };
  }, [all, picks, mainAuthor]);

  function submit(e?: Event) {
    e?.preventDefault();
    const q = text.trim();
    setCommitted(q);
    navigate({ name: 'collect', query: q || undefined }, true);
  }

  async function exportImage() {
    const rows = cells.filter((l) => l.length > 0);
    if (rows.length === 0) return;
    setExporting(true);
    try {
      const maxLen = Math.max(...rows.map((r) => r.length));
      const nLines = rows.length;
      const cols = vertical ? nLines : maxLen;
      const rowsN = vertical ? maxLen : nLines;
      const margin = 40;
      const gap = 6;
      const cell = Math.max(
        64,
        Math.min(256, Math.floor((4096 - margin * 2 - gap * (Math.max(cols, rowsN) - 1)) / Math.max(cols, rowsN))),
      );
      const W = margin * 2 + cols * cell + (cols - 1) * gap;
      const H = margin * 2 + rowsN * cell + (rowsN - 1) * gap;
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#f6f1e7';
      ctx.fillRect(0, 0, W, H);

      const loadImg = (src: string) =>
        new Promise<HTMLImageElement | null>((resolve) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => resolve(null);
          img.src = src;
        });

      const jobs: Array<Promise<void>> = [];
      rows.forEach((row, li) => {
        row.forEach((c, ci) => {
          // 橫排：行由上到下、字由左到右；直排：行由右到左、字由上到下
          const col = vertical ? nLines - 1 - li : ci;
          const rw = vertical ? ci : li;
          const x = margin + col * (cell + gap);
          const y = margin + rw * (cell + gap);
          const g = pickedGlyph(c);
          jobs.push(
            (async () => {
              if (!g) {
                ctx.fillStyle = '#efe7d8';
                ctx.fillRect(x, y, cell, cell);
                ctx.fillStyle = '#b5ab9a';
                ctx.font = `${cell * 0.6}px "Songti TC", "Noto Serif TC", serif`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(c.char, x + cell / 2, y + cell / 2);
                return;
              }
              const src = glyphImageUrl(g.work, g.seq);
              const img = await loadImg(src);
              const lightBg = img ? isLightGlyphBackground(img) : data.workMap.get(g.work)?.form === '墨跡';
              ctx.fillStyle = lightBg ? '#f6f1e7' : '#171513';
              ctx.fillRect(x, y, cell, cell);
              if (!img) return;
              const offset = computeInkOffset(img, src);
              const box = cell * 0.9;
              const s = Math.min(box / img.width, box / img.height);
              const w = img.width * s;
              const h = img.height * s;
              const dx = (offset.tx / 100) * box;
              const dy = (offset.ty / 100) * box;
              ctx.save();
              ctx.beginPath();
              ctx.rect(x, y, cell, cell);
              ctx.clip();
              ctx.drawImage(img, x + (cell - w) / 2 + dx, y + (cell - h) / 2 + dy, w, h);
              ctx.restore();
            })(),
          );
        });
      });
      await Promise.all(jobs);

      const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      if (!blob) throw new Error('無法產生圖片');
      const file = new File([blob], `集字-${committed.replace(/[^\u3400-\u9fff]/g, '').slice(0, 12)}.png`, {
        type: 'image/png',
      });
      const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
      if (nav.canShare?.({ files: [file] }) && /Mobi|Android|iPhone|iPad/.test(navigator.userAgent)) {
        try {
          await navigator.share({ files: [file], title: '集字' });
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
      showToast('已匯出圖片');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '匯出失敗');
    } finally {
      setExporting(false);
    }
  }

  const hasResult = lines.length > 0;
  const mainName = mainAuthor ? (data.authorMap.get(mainAuthor)?.name ?? mainAuthor) : '';

  return (
    <div>
      <form class="collect-form" onSubmit={submit}>
        <textarea
          class="collect-input"
          rows={3}
          placeholder="輸入一句話或對聯，例如：海納百川 有容乃大（可用空格、換行、逗號分開多行）"
          value={text}
          onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
        />
        <button type="submit" class="btn-primary btn-seal collect-submit">
          集字
        </button>
      </form>

      <div class="chip-row">
        <span class="chip-label">範例</span>
        {EXAMPLES.map((ex) => (
          <button
            key={ex}
            type="button"
            class="chip"
            onClick={() => {
              setText(ex);
              setCommitted(ex);
              navigate({ name: 'collect', query: ex }, true);
            }}
          >
            {ex.replace('\n', ' ')}
          </button>
        ))}
      </div>

      <div class="collect-options">
        <label>
          書體
          <select value={scriptFilter} onChange={(e) => setScriptFilter((e.target as HTMLSelectElement).value as ScriptFilter)}>
            <option value="all">自動</option>
            {data.works
              .flatMap((w) => w.scripts)
              .filter((s, i, a) => a.indexOf(s) === i)
              .map((s) => (
                <option key={s} value={s}>
                  {SCRIPT_LABELS[s]}
                </option>
              ))}
          </select>
        </label>
        <label>
          優先書家
          <select value={authorPref} onChange={(e) => setAuthorPref((e.target as HTMLSelectElement).value)}>
            <option value="auto">自動（涵蓋最多字）</option>
            {authorOptions.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <div class="segmented" role="group" aria-label="檢視模式">
          <button type="button" class={viewMode === 'grid' ? 'active' : ''} onClick={() => setViewMode('grid')}>
            格字選字
          </button>
          <button type="button" class={viewMode === 'sheet' ? 'active' : ''} onClick={() => setViewMode('sheet')}>
            幅面預覽
          </button>
        </div>
        {viewMode === 'grid' && (
          <>
            <div class="segmented" role="group" aria-label="排列方向">
              <button type="button" class={!vertical ? 'active' : ''} onClick={() => setVertical(false)}>
                橫排
              </button>
              <button type="button" class={vertical ? 'active' : ''} onClick={() => setVertical(true)}>
                直排
              </button>
            </div>
            <div class="segmented" role="group" aria-label="預覽字格大小">
              {(['sm', 'md', 'lg'] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  class={cellSize === sz ? 'active' : ''}
                  onClick={() => setCellSize(sz)}
                >
                  {sz === 'sm' ? '小' : sz === 'md' ? '中' : '大'}
                </button>
              ))}
            </div>
            <button
              type="button"
              class={`chip ${cleanMode ? 'active' : ''}`}
              onClick={() => setCleanMode((v) => !v)}
            >
              {cleanMode ? '✓ 已隱藏角標' : '隱藏角標'}
            </button>
          </>
        )}
      </div>

      {loading && (
        <div class="state-box">
          <p>集字中…</p>
        </div>
      )}

      {!loading && !hasResult && (
        <div class="state-box">
          <h3>輸入文字開始集字</h3>
          <p>
            會優先用同一位書法家的字；缺字時改用同書體其他名家補上。點選任何一個字可以換成另一個版本，完成後可匯出成圖片。
          </p>
        </div>
      )}

      {!loading && hasResult && (
        <>
          <div class="collect-stats">
            {mainName && (
              <span>
                主要書家：<strong>{mainName}</strong>
                {preferredScript ? `（${SCRIPT_LABELS[preferredScript]}）` : ''}
              </span>
            )}
            <span>
              同書家 <strong>{stats.same}</strong>
            </span>
            <span>
              補字 <strong>{stats.fill}</strong>
            </span>
            {stats.missing > 0 && (
              <span class="collect-missing-stat">
                缺字 <strong>{stats.missing}</strong>
              </span>
            )}
          </div>

          {viewMode === 'sheet' ? (
            <CollectSheetPreview
              data={data}
              committed={committed}
              items={cells.flatMap<SheetCellItem>((line, li) =>
                line.map((c, ci) => {
                  const g = pickedGlyph(c);
                  const work = g ? data.workMap.get(g.work) : undefined;
                  return {
                    key: c.key,
                    char: c.char,
                    lineBreakBefore: li > 0 && ci === 0,
                    glyph: g,
                    isFill: Boolean(g && (work?.author ?? '') !== mainAuthor),
                    totalOpts: c.allCands.length,
                  };
                }),
              )}
              onPickCell={(key) => {
                const cell = all.find((x) => x.key === key);
                if (!cell) return;
                setPickerScript(scriptFilter !== 'all' && cell.cands.length > 0 ? scriptFilter : 'all');
                setPickerKey(key);
              }}
              showToast={showToast}
            />
          ) : (
            <>
              <div class={`collect-board ${vertical ? 'vertical' : 'horizontal'} size-${cellSize} ${cleanMode ? 'clean' : ''}`}>
                {cells.map((line, li) => (
                  <div key={li} class="collect-line">
                    {line.map((c) => {
                      const g = pickedGlyph(c);
                      if (!g) {
                        return (
                          <div key={c.key} class="collect-cell missing" title="目前字帖未收錄此字">
                            <span>{c.char}</span>
                            <em>缺</em>
                          </div>
                        );
                      }
                      const work = data.workMap.get(g.work);
                      const author = data.authorMap.get(work?.author ?? '');
                      const isFill = (work?.author ?? '') !== mainAuthor;
                      const totalOpts = c.allCands.length;
                      return (
                        <button
                          key={c.key}
                          type="button"
                          class={`collect-cell ${isFill ? 'fill' : ''} ${isLightPaperWork(work) ? 'light-paper' : ''}`}
                          title={`${author?.name ?? ''}《${work?.aliases[0] ?? work?.title ?? ''}》${SCRIPT_LABELS[g.script]}・點擊選擇其他字體`}
                          onClick={() => {
                            setPickerScript(scriptFilter !== 'all' && c.cands.length > 0 ? scriptFilter : 'all');
                            setPickerKey(c.key);
                          }}
                        >
                          <img src={glyphImageUrl(g.work, g.seq)} alt={c.char} draggable={false} />
                          <span class="collect-cell-tag">
                            {author?.name?.slice(0, 1)}
                            {totalOpts > 1 ? ` ${totalOpts}選` : ''}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>

              <p class="collect-hint">點擊單字查看所有可更換的字體與版本；紅框為補字（非主要書家）。</p>

              <div class="collect-actions">
                <button
                  type="button"
                  class="btn-primary btn-seal"
                  style={{ height: '42px', padding: '0 20px' }}
                  onClick={exportImage}
                  disabled={exporting}
                >
                  {exporting ? '匯出中…' : '匯出圖片'}
                </button>
              </div>
            </>
          )}
        </>
      )}

      {(() => {
        if (!pickerKey) return null;
        const cell = all.find((x) => x.key === pickerKey);
        if (!cell) return null;
        const current = pickedGlyph(cell);
        const currentId = current ? glyphKey(current) : '';
        const availScripts = cell.allCands
          .map((g) => g.script)
          .filter((s, i, a) => a.indexOf(s) === i);
        const shown =
          pickerScript === 'all'
            ? cell.allCands
            : cell.allCands.filter((g) => g.script === pickerScript);

        return (
          <div
            class="modal-backdrop collect-picker-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={`選擇「${cell.char}」的字體`}
            onClick={(e) => {
              if (e.target === e.currentTarget) setPickerKey(null);
            }}
          >
            <div class="modal-card collect-picker-card">
              <div class="modal-header">
                <div class="modal-char-heading">
                  <span class="modal-char-big">{cell.char}</span>
                  <span style={{ fontSize: '13px', color: 'var(--ink-secondary)' }}>
                    可選 {cell.allCands.length} 個字形
                  </span>
                </div>
                <button
                  class="modal-close"
                  type="button"
                  onClick={() => setPickerKey(null)}
                  aria-label="關閉"
                >
                  ×
                </button>
              </div>

              {availScripts.length > 1 && (
                <div class="collect-picker-tabs">
                  <button
                    type="button"
                    class={`chip ${pickerScript === 'all' ? 'active' : ''}`}
                    onClick={() => setPickerScript('all')}
                  >
                    全部 {cell.allCands.length}
                  </button>
                  {availScripts.map((s) => {
                    const cnt = cell.allCands.filter((g) => g.script === s).length;
                    return (
                      <button
                        key={s}
                        type="button"
                        class={`chip ${pickerScript === s ? 'active' : ''}`}
                        onClick={() => setPickerScript(s)}
                      >
                        {SCRIPT_LABELS[s]} {cnt}
                      </button>
                    );
                  })}
                </div>
              )}

              <div class="collect-picker-body">
                <div class="glyph-grid collect-picker-grid">
                  {shown.map((g) => {
                    const id = glyphKey(g);
                    const selected = id === currentId;
                    const work = data.workMap.get(g.work);
                    const author = data.authorMap.get(work?.author ?? '');
                    return (
                      <button
                        key={id}
                        type="button"
                        class={`glyph-card collect-picker-item ${selected ? 'selected' : ''}`}
                        onClick={() => {
                          setPicks((prev) => ({ ...prev, [cell.key]: id }));
                          setPickerKey(null);
                        }}
                      >
                        <div class={`glyph-thumb ${isLightPaperWork(work) ? 'light-paper' : ''}`}>
                          <img src={glyphImageUrl(g.work, g.seq)} alt={cell.char} loading="lazy" />
                          {selected && <span class="collect-picker-badge">目前</span>}
                          {g.char !== cell.char && (
                            <span class="glyph-variant-tag">{g.char}</span>
                          )}
                          {pickerScript === 'all' && (
                            <span class="collect-picker-script">{SCRIPT_LABELS[g.script]}</span>
                          )}
                        </div>
                        <div class="glyph-meta">
                          <span class="glyph-author">{author?.name ?? work?.author ?? ''}</span>
                          <span class="glyph-work">{work?.aliases[0] ?? work?.title ?? g.work}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {toast && <div class="toast">{toast}</div>}
    </div>
  );
}
