import { useEffect, useMemo, useState } from 'preact/hooks';
import { glyphImageUrl, isCjkChar, isLightPaperWork, loadImageForCanvas, searchChar } from '../lib/data';
import { computeInkOffset } from '../lib/inkCenter';
import { navigate } from '../lib/router';
import { glyphKey } from '../lib/storage';
import { useModalBehavior } from '../lib/useModal';
import { useToast } from '../lib/useToast';
import { SCRIPT_LABELS, type AppData, type CharGlyphEntry, type ScriptCode } from '../types';
import { CollectSheetPreview, type SheetCellItem } from './CollectSheetPreview';
import { PrintPracticeModal, type PrintableGlyphItem } from './PrintPracticeModal';

type Cand = CharGlyphEntry & { char: string };
type ScriptFilter = ScriptCode | 'all';

interface CollectViewProps {
  data: AppData;
  initialQuery?: string;
}

const EXAMPLES = ['海納百川 有容乃大', '靜以修身\n儉以養德', '一觴一詠\n亦足以暢敘幽情', '天增歲月人增壽\n春滿乾坤福滿門'];
const SPLIT_RE = /[\s，。；、！？,.;!?：:]+/;
const PICKER_PAGE_SIZE = 80;

interface Cell {
  key: string;
  char: string;
  defaultCand?: Cand;
  ambiguousSimp: boolean;
  cands: Cand[]; // 依目前篩選與優先順序排序
  allCands: Cand[]; // 所有書體之可替換選項（依優先順序排序）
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
  const [avoidRepeat, setAvoidRepeat] = useState(true);
  const [shuffleSeed, setShuffleSeed] = useState(0);

  const [candMap, setCandMap] = useState<Map<string, Cand[]>>(new Map());
  const [ambiguousSet, setAmbiguousSet] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [pickerKey, setPickerKey] = useState<string | null>(null);
  const [pickerScript, setPickerScript] = useState<ScriptFilter>('all');
  const [pickerAuthor, setPickerAuthor] = useState<string>('all');
  const [pickerLimit, setPickerLimit] = useState<number>(PICKER_PAGE_SIZE);
  const [showPrint, setShowPrint] = useState(false);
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

  // 載入所需單字（優先嚴格雙向異體，僅當該簡體字本身無收錄且屬一簡多繁時才退回擴展並標示提醒）
  useEffect(() => {
    const uniq = Array.from(new Set(lines.flat()));
    if (uniq.length === 0) {
      setCandMap(new Map());
      setAmbiguousSet(new Set());
      return;
    }
    let cancelled = false;
    setLoading(true);
    Promise.all(
      uniq.map(async (c) => {
        const strictRes = await searchChar(c, data, { includeS2T: false });
        if (strictRes.total > 0 || !data.s2tMap.has(c)) {
          return { ch: c, items: strictRes.groups.flatMap((g) => g.items), ambig: false };
        }
        const fallbackRes = await searchChar(c, data, { includeS2T: true });
        return {
          ch: c,
          items: fallbackRes.groups.flatMap((g) => g.items),
          ambig: fallbackRes.total > 0 && fallbackRes.s2tVariants.length > 1,
        };
      }),
    ).then((results) => {
      if (cancelled) return;
      const m = new Map<string, Cand[]>();
      const amb = new Set<string>();
      for (const r of results) {
        m.set(r.ch, r.items);
        if (r.ambig) amb.add(r.ch);
      }
      setCandMap(m);
      setAmbiguousSet(amb);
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
      for (const list of candMap.values()) {
        for (const g of list) {
          if (authorOf(g) === main) count.set(g.script, (count.get(g.script) ?? 0) + 1);
        }
      }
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

    const sortFn = (a: Cand, b: Cand) =>
      tier(a) - tier(b) || a.work.localeCompare(b.work) || a.seq - b.seq;

    // 4. 同字求變（avoidRepeat）與隨機換批（shuffleSeed）：於最佳 tier 候選池內輪替不同字形
    const occCounter = new Map<string, number>();
    const usedIds = new Set<string>();

    const out: Cell[][] = lines.map((line, li) =>
      line.map((ch, ci) => {
        const raw = candMap.get(ch) ?? [];
        const allSorted = raw.slice().sort(sortFn);
        const sorted = filtered(allSorted);
        const occ = occCounter.get(ch) ?? 0;
        occCounter.set(ch, occ + 1);

        let defaultCand: Cand | undefined = sorted[0];
        if (sorted.length > 1 && (avoidRepeat || shuffleSeed > 0)) {
          const bestTier = tier(sorted[0]);
          const topPool = sorted.filter((g) => tier(g) === bestTier);
          if (topPool.length > 1) {
            const startIdx = ((avoidRepeat ? occ : 0) + shuffleSeed * 3) % topPool.length;
            let chosen = topPool[startIdx];
            if (avoidRepeat) {
              for (let off = 0; off < topPool.length; off++) {
                const cand = topPool[(startIdx + off) % topPool.length];
                if (!usedIds.has(glyphKey(cand))) {
                  chosen = cand;
                  break;
                }
              }
            }
            defaultCand = chosen;
          }
        }
        if (defaultCand) usedIds.add(glyphKey(defaultCand));

        return {
          key: `${li}-${ci}`,
          char: ch,
          defaultCand,
          ambiguousSimp: ambiguousSet.has(ch),
          cands: sorted,
          allCands: allSorted,
        };
      }),
    );
    return { cells: out, mainAuthor: main, preferredScript: pref as ScriptCode | null };
  }, [lines, candMap, ambiguousSet, scriptFilter, authorPref, avoidRepeat, shuffleSeed, data]);

  // 選項改變時重置手動挑選與彈窗
  useEffect(() => {
    setPicks({});
    setPickerKey(null);
  }, [committed, scriptFilter, authorPref]);

  function openPickerForCell(cell: Cell) {
    setPickerScript(scriptFilter !== 'all' && cell.cands.length > 0 ? scriptFilter : 'all');
    setPickerAuthor('all');
    setPickerLimit(PICKER_PAGE_SIZE);
    setPickerKey(cell.key);
  }

  function pickedGlyph(c: Cell): Cand | undefined {
    const pickedId = picks[c.key];
    if (pickedId) {
      const found = c.allCands.find((g) => glyphKey(g) === pickedId);
      if (found) return found;
    }
    return c.defaultCand ?? c.cands[0];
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

  const printableItems = useMemo<PrintableGlyphItem[]>(() => {
    const list: PrintableGlyphItem[] = [];
    for (const c of all) {
      const g = pickedGlyph(c);
      if (g) {
        list.push({ char: g.char, work: g.work, seq: g.seq, script: g.script });
      }
    }
    return list;
  }, [all, picks]);

  function submit(e?: Event) {
    e?.preventDefault();
    const q = text.trim();
    setCommitted(q);
    setShuffleSeed(0);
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
        Math.min(
          256,
          Math.floor((4096 - margin * 2 - gap * (Math.max(cols, rowsN) - 1)) / Math.max(cols, rowsN)),
        ),
      );
      const W = margin * 2 + cols * cell + (cols - 1) * gap;
      const H = margin * 2 + rowsN * cell + (rowsN - 1) * gap;
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#f6f1e7';
      ctx.fillRect(0, 0, W, H);

      const jobs: Array<Promise<void>> = [];
      rows.forEach((row, li) => {
        row.forEach((c, ci) => {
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
              const work = data.workMap.get(g.work);
              const lightBg = isLightPaperWork(work);
              const src = glyphImageUrl(g.work, g.seq);
              const img = await loadImageForCanvas(src);
              ctx.fillStyle = lightBg ? '#f3ece0' : '#171513';
              ctx.fillRect(x, y, cell, cell);
              if (!img) return;
              const offset = computeInkOffset(img, src, lightBg);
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
      const file = new File(
        [blob],
        `集字-${committed.replace(/[^\u3400-\u9fff]/g, '').slice(0, 12)}.png`,
        { type: 'image/png' },
      );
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
          placeholder="輸入詩句或對聯，例如：靜以修身 儉以養德（可用空格、換行、逗號分開上下聯或多行）"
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
              setShuffleSeed(0);
              navigate({ name: 'collect', query: ex }, true);
            }}
          >
            {ex.replace(/\n/g, ' ')}
          </button>
        ))}
      </div>

      <div class="collect-options">
        <label>
          書體
          <select
            value={scriptFilter}
            onChange={(e) => setScriptFilter((e.target as HTMLSelectElement).value as ScriptFilter)}
          >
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
          <select
            value={authorPref}
            onChange={(e) => setAuthorPref((e.target as HTMLSelectElement).value)}
          >
            <option value="auto">自動（涵蓋最多字）</option>
            {authorOptions.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
        <div class="segmented" role="group" aria-label="檢視模式">
          <button
            type="button"
            class={viewMode === 'grid' ? 'active' : ''}
            onClick={() => setViewMode('grid')}
          >
            格字選字
          </button>
          <button
            type="button"
            class={viewMode === 'sheet' ? 'active' : ''}
            onClick={() => setViewMode('sheet')}
          >
            宣紙／對聯幅面
          </button>
        </div>

        <button
          type="button"
          class={`chip ${avoidRepeat ? 'active' : ''}`}
          title="同一句中重複出現的字自動選用同書家的不同字形（同字求變）"
          onClick={() => setAvoidRepeat((v) => !v)}
        >
          {avoidRepeat ? '✓ 同字避重' : '同字避重'}
        </button>

        {hasResult && (
          <button
            type="button"
            class="chip"
            title="在優先書家與書體範圍內輪換另一組字形"
            onClick={() => {
              setShuffleSeed((s) => s + 1);
              setPicks({});
              showToast('已換一批字形組合');
            }}
          >
            ↻ 換一批字形
          </button>
        )}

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
            優先選用同一位書法家的字並自動對重複字做異形變化；切換至「宣紙／對聯幅面」可預覽白宣、春聯紅宣、落款與朱白文印章章法。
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
            {Object.keys(picks).length > 0 && (
              <button
                type="button"
                class="chip"
                style={{ fontSize: '12px', padding: '2px 8px' }}
                onClick={() => setPicks({})}
              >
                重設手動選字
              </button>
            )}
          </div>

          {viewMode === 'sheet' ? (
            <CollectSheetPreview
              data={data}
              committed={committed}
              lines={cells.map((line, li) =>
                line.map<SheetCellItem>((c, ci) => {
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
                if (cell) openPickerForCell(cell);
              }}
              onOpenPrint={() => setShowPrint(true)}
              showToast={showToast}
            />
          ) : (
            <>
              <div
                class={`collect-board ${vertical ? 'vertical' : 'horizontal'} size-${cellSize} ${
                  cleanMode ? 'clean' : ''
                }`}
              >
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
                          class={`collect-cell ${isFill ? 'fill' : ''} ${
                            isLightPaperWork(work) ? 'light-paper' : ''
                          }`}
                          title={`${author?.name ?? ''}《${work?.aliases[0] ?? work?.title ?? ''}》${
                            SCRIPT_LABELS[g.script]
                          }${c.ambiguousSimp ? '（一簡多繁，請點選確認正體字義）' : ''}・點擊更換字形`}
                          onClick={() => openPickerForCell(c)}
                        >
                          <img src={glyphImageUrl(g.work, g.seq)} alt={c.char} draggable={false} />
                          {c.ambiguousSimp && (
                            <span class="glyph-variant-tag" style={{ background: '#b33a2b' }}>
                              {g.char}
                            </span>
                          )}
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

              <p class="collect-hint">
                點擊單字查看所有可更換的字形；紅框為補字（非主要書家）。重複字已自動挑選不同字形。
              </p>

              <div class="collect-actions">
                <button
                  type="button"
                  class="btn-primary btn-seal"
                  style={{ height: '42px', padding: '0 20px' }}
                  onClick={exportImage}
                  disabled={exporting}
                >
                  {exporting ? '匯出中…' : '匯出格字圖片'}
                </button>
                {printableItems.length > 0 && (
                  <button
                    type="button"
                    class="btn-outline"
                    style={{ height: '42px', padding: '0 16px' }}
                    onClick={() => setShowPrint(true)}
                  >
                    A4 臨摹／描紅字帖
                  </button>
                )}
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

        const byScript =
          pickerScript === 'all'
            ? cell.allCands
            : cell.allCands.filter((g) => g.script === pickerScript);

        const authorMapCounts = new Map<string, number>();
        for (const g of byScript) {
          const aid = authorOf(g);
          authorMapCounts.set(aid, (authorMapCounts.get(aid) ?? 0) + 1);
        }
        const pickerAuthors = Array.from(authorMapCounts.entries())
          .map(([id, count]) => ({ id, name: data.authorMap.get(id)?.name ?? id, count }))
          .sort((a, b) => b.count - a.count);

        const filteredShown =
          pickerAuthor === 'all'
            ? byScript
            : byScript.filter((g) => authorOf(g) === pickerAuthor);

        const visibleShown = filteredShown.slice(0, pickerLimit);
        const remaining = filteredShown.length - visibleShown.length;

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
                    可選 {filteredShown.length} / {cell.allCands.length} 個字形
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
                    onClick={() => {
                      setPickerScript('all');
                      setPickerAuthor('all');
                      setPickerLimit(PICKER_PAGE_SIZE);
                    }}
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
                        onClick={() => {
                          setPickerScript(s);
                          setPickerAuthor('all');
                          setPickerLimit(PICKER_PAGE_SIZE);
                        }}
                      >
                        {SCRIPT_LABELS[s]} {cnt}
                      </button>
                    );
                  })}
                </div>
              )}

              {pickerAuthors.length > 1 && (
                <div class="collect-picker-tabs chip-row-scroll" style={{ paddingTop: '6px' }}>
                  <button
                    type="button"
                    class={`chip ${pickerAuthor === 'all' ? 'active' : ''}`}
                    onClick={() => {
                      setPickerAuthor('all');
                      setPickerLimit(PICKER_PAGE_SIZE);
                    }}
                  >
                    全部書家
                  </button>
                  {pickerAuthors.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      class={`chip ${pickerAuthor === a.id ? 'active' : ''}`}
                      onClick={() => {
                        setPickerAuthor(a.id);
                        setPickerLimit(PICKER_PAGE_SIZE);
                      }}
                    >
                      {a.name} {a.count}
                    </button>
                  ))}
                </div>
              )}

              <div class="collect-picker-body">
                <div class="glyph-grid collect-picker-grid">
                  {visibleShown.map((g) => {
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
                {remaining > 0 && (
                  <div class="group-load-more" style={{ marginTop: '12px' }}>
                    <button
                      type="button"
                      class="btn-outline"
                      onClick={() => setPickerLimit((l) => l + PICKER_PAGE_SIZE)}
                    >
                      再顯示 {Math.min(PICKER_PAGE_SIZE, remaining)} 字（剩餘 {remaining} 字）
                    </button>
                    {remaining > PICKER_PAGE_SIZE && (
                      <button
                        type="button"
                        class="chip"
                        onClick={() => setPickerLimit(filteredShown.length)}
                      >
                        展開全部 {filteredShown.length} 字
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {showPrint && printableItems.length > 0 && (
        <PrintPracticeModal
          data={data}
          items={printableItems}
          title={`集字練習・${committed.replace(/\s+/g, ' ').slice(0, 14)}`}
          defaultTemplate="copy"
          onClose={() => setShowPrint(false)}
        />
      )}

      {toast && <div class="toast">{toast}</div>}
    </div>
  );
}
