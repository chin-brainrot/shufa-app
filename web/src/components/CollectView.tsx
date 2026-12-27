import { useEffect, useMemo, useState } from 'preact/hooks';
import { glyphImageUrl, isCjkChar, searchChar } from '../lib/data';
import { navigate } from '../lib/router';
import { SCRIPT_LABELS, type AppData, type CharGlyphEntry, type ScriptCode } from '../types';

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
  cands: Cand[]; // 已排序，第一個為預設
}

export function CollectView({ data, initialQuery = '' }: CollectViewProps) {
  const [text, setText] = useState(initialQuery);
  const [committed, setCommitted] = useState(initialQuery);
  const [scriptFilter, setScriptFilter] = useState<ScriptFilter>('all');
  const [authorPref, setAuthorPref] = useState<string>('auto');
  const [vertical, setVertical] = useState(false);
  const [candMap, setCandMap] = useState<Map<string, Cand[]>>(new Map());
  const [loading, setLoading] = useState(false);
  const [picks, setPicks] = useState<Record<string, number>>({});
  const [exporting, setExporting] = useState(false);
  const [toast, setToast] = useState('');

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

    const out: Cell[][] = lines.map((line, li) =>
      line.map((ch, ci) => {
        const sorted = filtered(candMap.get(ch) ?? [])
          .slice()
          .sort((a, b) => tier(a) - tier(b) || a.work.localeCompare(b.work) || a.seq - b.seq);
        return { key: `${li}-${ci}`, char: ch, cands: sorted };
      }),
    );
    return { cells: out, mainAuthor: main, preferredScript: pref as ScriptCode | null };
  }, [lines, candMap, scriptFilter, authorPref, data]);

  // 選項改變時重置手動挑選
  useEffect(() => {
    setPicks({});
  }, [committed, scriptFilter, authorPref]);

  function pickedGlyph(c: Cell): Cand | undefined {
    if (c.cands.length === 0) return undefined;
    return c.cands[(picks[c.key] ?? 0) % c.cands.length];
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

  function showToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2200);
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
              ctx.fillStyle = '#171513';
              ctx.fillRect(x, y, cell, cell);
              const img = await loadImg(glyphImageUrl(g.work, g.seq));
              if (!img) return;
              const box = cell * 0.9;
              const s = Math.min(box / img.width, box / img.height);
              const w = img.width * s;
              const h = img.height * s;
              ctx.drawImage(img, x + (cell - w) / 2, y + (cell - h) / 2, w, h);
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
        <div class="segmented" role="group" aria-label="排列方向">
          <button type="button" class={!vertical ? 'active' : ''} onClick={() => setVertical(false)}>
            橫排
          </button>
          <button type="button" class={vertical ? 'active' : ''} onClick={() => setVertical(true)}>
            直排
          </button>
        </div>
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

          <div class={`collect-board ${vertical ? 'vertical' : 'horizontal'}`}>
            {cells.map((line, li) => (
              <div key={li} class="collect-line">
                {line.map((c) => {
                  const g = pickedGlyph(c);
                  const idx = (picks[c.key] ?? 0) % Math.max(1, c.cands.length);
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
                  return (
                    <button
                      key={c.key}
                      type="button"
                      class={`collect-cell ${isFill ? 'fill' : ''}`}
                      title={`${author?.name ?? ''}《${work?.aliases[0] ?? work?.title ?? ''}》${SCRIPT_LABELS[g.script]}・點擊換字`}
                      onClick={() => setPicks({ ...picks, [c.key]: idx + 1 })}
                    >
                      <img src={glyphImageUrl(g.work, g.seq)} alt={c.char} draggable={false} />
                      <span class="collect-cell-tag">
                        {author?.name?.slice(0, 1)}
                        {c.cands.length > 1 ? ` ${idx + 1}/${c.cands.length}` : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          <p class="collect-hint">點擊單字換成另一個版本；紅框為補字（非主要書家）。</p>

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

      {toast && <div class="toast">{toast}</div>}
    </div>
  );
}
