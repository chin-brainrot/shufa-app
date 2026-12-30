import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { dataUrl, glyphImageUrl, isLightPaperWork, searchChar, splitChars } from '../lib/data';
import { useReports } from '../lib/reports';
import { navigate } from '../lib/router';
import {
  MAX_BENCH,
  clearRecentChars,
  glyphKey,
  readRecentChars,
  recordRecentChar,
  toggleInBench,
  useBench,
  useReadingHistory,
} from '../lib/storage';
import { useToast } from '../lib/useToast';
import { SCRIPT_ORDER, type AppData, type CharSearchResult, type ScriptCode, type Work } from '../types';
import { GlyphModal, type GlyphNavEntry } from './GlyphModal';
import { WorkCard } from './WorkCard';

const SAMPLE_CHARS = ['永', '九', '為', '山', '水', '書', '道', '之', '心', '風', '龍', '月'];
const INITIAL_GROUP_LIMIT = 60;
const LOAD_MORE_STEP = 80;

interface CharSearchViewProps {
  data: AppData;
  initialChar?: string;
}

/** Pick 8 diverse works across all available scripts (kai, xing, cao, li, zhuan, wei), rotating by batchSeed. */
function pickFeaturedWorks(works: Work[], batchSeed: number): Work[] {
  if (works.length <= 8) return works;
  const byScript = new Map<ScriptCode, Work[]>();
  for (const s of SCRIPT_ORDER) byScript.set(s, []);
  for (const w of works) {
    const primary = w.scripts[0] ?? 'kai';
    byScript.get(primary)?.push(w);
  }

  const picked: Work[] = [];
  const usedIds = new Set<string>();
  let round = 0;
  while (picked.length < 8 && round < 8) {
    for (const s of SCRIPT_ORDER) {
      if (picked.length >= 8) break;
      const bucket = byScript.get(s) ?? [];
      if (bucket.length === 0) continue;
      const idx = (batchSeed * 3 + round * 7 + s.charCodeAt(0)) % bucket.length;
      // Find next unused in bucket
      for (let off = 0; off < bucket.length; off++) {
        const cand = bucket[(idx + off) % bucket.length];
        if (!usedIds.has(cand.id)) {
          usedIds.add(cand.id);
          picked.push(cand);
          break;
        }
      }
    }
    round++;
  }
  return picked;
}

function AutoLoadSentinel({ onVisible }: { onVisible: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const cbRef = useRef(onVisible);
  cbRef.current = onVisible;

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          cbRef.current();
        }
      },
      { rootMargin: '280px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return <div ref={ref} style={{ height: '1px', width: '100%' }} aria-hidden="true" />;
}

export function CharSearchView({ data, initialChar = '' }: CharSearchViewProps) {
  const [input, setInput] = useState(initialChar);
  const [result, setResult] = useState<CharSearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<GlyphNavEntry | null>(null);
  const [authorFilter, setAuthorFilter] = useState<string>('all');
  const [visibleLimits, setVisibleLimits] = useState<Record<string, number>>({});
  const [recentChars, setRecentChars] = useState<string[]>(() => readRecentChars());
  const [featuredSeed, setFeaturedSeed] = useState<number>(() => {
    const now = new Date();
    return now.getFullYear() * 366 + now.getMonth() * 31 + now.getDate();
  });
  const reports = useReports();
  const bench = useBench();
  const readingHistory = useReadingHistory();
  const { toast, showToast } = useToast(1800);

  const benchKeySet = useMemo(() => new Set(bench.map(glyphKey)), [bench]);
  const featuredWorks = useMemo(
    () => pickFeaturedWorks(data.works, featuredSeed),
    [data.works, featuredSeed],
  );
  const recentReading = useMemo(
    () =>
      readingHistory
        .filter((r) => data.workMap.has(r.workId))
        .slice(0, 4),
    [readingHistory, data.workMap],
  );

  const inputChars = splitChars(input);

  // Sync input when initialChar changes externally, but keep multi-char input when clicking its chips
  useEffect(() => {
    if (!initialChar) {
      setInput('');
      setResult(null);
      setAuthorFilter('all');
      setVisibleLimits({});
      return;
    }
    setInput((prev) => {
      const prevChars = splitChars(prev);
      if (prevChars.length > 1 && prevChars.includes(initialChar)) {
        return prev;
      }
      return initialChar;
    });
    setAuthorFilter('all');
    setVisibleLimits({});
    setRecentChars(recordRecentChar(initialChar));
  }, [initialChar]);

  // Re-run search when initialChar, data, or local reports change
  useEffect(() => {
    if (!initialChar) {
      setResult(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    searchChar(initialChar, data)
      .then((res) => {
        if (!cancelled) setResult(res);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialChar, data, reports]);

  // Compute available authors in current result for secondary filtering
  const authorCounts = useMemo(() => {
    if (!result) return [];
    const counts = new Map<string, number>();
    for (const group of result.groups) {
      for (const item of group.items) {
        const authorId = data.workMap.get(item.work)?.author ?? item.work;
        counts.set(authorId, (counts.get(authorId) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .map(([id, count]) => ({
        id,
        name: data.authorMap.get(id)?.name ?? id,
        count,
      }))
      .sort((a, b) => b.count - a.count);
  }, [result, data]);

  const filteredGroups = useMemo(() => {
    if (!result) return [];
    if (authorFilter === 'all') return result.groups;
    return result.groups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => {
          const authorId = data.workMap.get(item.work)?.author ?? item.work;
          return authorId === authorFilter;
        }),
      }))
      .filter((group) => group.items.length > 0);
  }, [result, authorFilter, data]);

  const filteredTotal = useMemo(
    () => filteredGroups.reduce((sum, g) => sum + g.items.length, 0),
    [filteredGroups],
  );

  const flatNavItems = useMemo<GlyphNavEntry[]>(
    () =>
      filteredGroups.flatMap((g) =>
        g.items.map((it) => ({
          char: it.char,
          work: it.work,
          script: it.script,
          page: it.page,
          seq: it.seq,
        })),
      ),
    [filteredGroups],
  );

  const selectedNavIndex = useMemo(() => {
    if (!selected) return -1;
    return flatNavItems.findIndex((x) => x.work === selected.work && x.seq === selected.seq);
  }, [selected, flatNavItems]);

  const s2tSet = useMemo(() => new Set(result?.s2tVariants ?? []), [result]);

  function handleSubmit(e: Event) {
    e.preventDefault();
    const first = splitChars(input)[0];
    if (!first) return;
    navigate({ name: 'char', char: first });
  }

  function expandGroup(script: ScriptCode, total: number, all = false) {
    setVisibleLimits((prev) => {
      const cur = prev[script] ?? INITIAL_GROUP_LIMIT;
      const next = all ? total : Math.min(total, cur + LOAD_MORE_STEP);
      if (next === cur) return prev;
      return { ...prev, [script]: next };
    });
  }

  return (
    <div>
      <form class="search-box" onSubmit={handleSubmit}>
        <div class="search-input-wrap">
          <input
            class="search-input"
            type="search"
            value={input}
            placeholder="輸入單字或多字查詢（支援繁簡異體，如：為 / 为 / 發 / 发）"
            onInput={(e) => setInput((e.currentTarget as HTMLInputElement).value)}
            aria-label="搜尋單字"
            autoComplete="off"
          />
          {input && (
            <button
              type="button"
              class="search-clear"
              aria-label="清除"
              onClick={() => {
                setInput('');
                navigate({ name: 'home' });
              }}
            >
              ×
            </button>
          )}
        </div>
        <button type="submit" class="btn-primary btn-seal">
          查字
        </button>
      </form>

      {inputChars.length > 1 && (
        <div class="chip-row">
          <span class="chip-label">點選要查的字：</span>
          {Array.from(new Set(inputChars)).map((ch) => (
            <button
              key={ch}
              type="button"
              class={`chip char-chip ${result?.query === ch ? 'active' : ''}`}
              onClick={() => navigate({ name: 'char', char: ch })}
            >
              {ch}
            </button>
          ))}
        </div>
      )}

      {!initialChar && (
        <>
          <div class="hero-intro">
            <h1>西英書法助手</h1>
            <p>
              輸入漢字，按楷、行、草、隸、篆、魏碑列出歷代名家真蹟與名碑單字。支援繁簡與碑刻異體通查、多字並排比對、宣紙章法集字與原拓縮放點讀。
            </p>
            {recentChars.length > 0 && (
              <div class="chip-row" style={{ marginBottom: '10px' }}>
                <span class="chip-label">最近查詢：</span>
                {recentChars.map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    class="chip char-chip"
                    onClick={() => navigate({ name: 'char', char: ch })}
                  >
                    {ch}
                  </button>
                ))}
                <button
                  type="button"
                  class="chip"
                  style={{ fontSize: '12px', padding: '3px 9px' }}
                  onClick={() => {
                    clearRecentChars();
                    setRecentChars([]);
                  }}
                >
                  清除
                </button>
              </div>
            )}
            <div class="chip-row" style={{ marginBottom: 0 }}>
              <span class="chip-label">試試看：</span>
              {SAMPLE_CHARS.map((ch) => (
                <button
                  key={ch}
                  type="button"
                  class="chip char-chip"
                  onClick={() => navigate({ name: 'char', char: ch })}
                >
                  {ch}
                </button>
              ))}
            </div>
            <div class="stats-row">
              <span>
                <strong>{data.meta.works}</strong>本字帖
              </span>
              <span>
                <strong>{data.authors.length}</strong>位書家
              </span>
              <span>
                <strong>{data.meta.glyphs.toLocaleString()}</strong>個單字
              </span>
              <span>
                <strong>{data.meta.chars.toLocaleString()}</strong>個不重複字
              </span>
            </div>
            <div class="hero-quick-tools">
              <button
                type="button"
                class="chip"
                onClick={() => navigate({ name: 'mine', tab: 'flashcard' })}
              >
                草／篆識字閃卡挑戰 →
              </button>
              <button
                type="button"
                class="chip"
                onClick={() => navigate({ name: 'collect' })}
              >
                對聯與宣紙章法集字 →
              </button>
            </div>
          </div>

          {recentReading.length > 0 && (
            <>
              <div class="section-header">
                <h2 class="section-title">繼續閱讀</h2>
                <span class="section-count">自動記憶上次閱讀頁碼</span>
              </div>
              <div class="recent-reading-grid">
                {recentReading.map((rec) => {
                  const w = data.workMap.get(rec.workId)!;
                  const a = data.authorMap.get(w.author);
                  return (
                    <button
                      key={w.id}
                      type="button"
                      class="recent-reading-card"
                      onClick={() =>
                        navigate({ name: 'work', workId: w.id, page: rec.page, seq: rec.seq })
                      }
                    >
                      <div class={`recent-reading-thumb ${isLightPaperWork(w) ? 'light-paper' : ''}`}>
                        <img src={dataUrl(w.cover)} alt={w.title} loading="lazy" />
                      </div>
                      <div class="recent-reading-meta">
                        <strong>{w.aliases[0] ?? w.title}</strong>
                        <span>
                          {a ? `${a.dynasty}・${a.name}` : w.author}
                        </span>
                        <em>
                          讀至第 {rec.page} / {w.pages.length} 頁 →
                        </em>
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          <div class="section-header">
            <h2 class="section-title">各體名帖精選</h2>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <button
                type="button"
                class="btn-outline"
                style={{ height: '30px', padding: '0 10px', fontSize: '12px' }}
                onClick={() => setFeaturedSeed((s) => s + 1)}
              >
                ↻ 換一批
              </button>
              <button
                type="button"
                class="btn-outline"
                style={{ height: '30px', padding: '0 10px', fontSize: '12px' }}
                onClick={() => navigate({ name: 'works' })}
              >
                全部 {data.works.length} 本 →
              </button>
            </div>
          </div>
          <div class="works-grid">
            {featuredWorks.map((w) => (
              <WorkCard key={w.id} work={w} author={data.authorMap.get(w.author)} />
            ))}
          </div>
          {data.works.length > 8 && (
            <div class="home-more-works">
              <button
                type="button"
                class="btn-outline"
                onClick={() => navigate({ name: 'works' })}
              >
                查看全部 {data.works.length} 本字帖 →
              </button>
            </div>
          )}
        </>
      )}

      {initialChar && loading && (
        <div class="state-box">
          <p>搜尋「{initialChar}」中…</p>
        </div>
      )}

      {initialChar && !loading && result && (
        <>
          {result.variants.length > 1 && (
            <div class="variant-bar">
              <span>{result.s2tVariants.length > 0 ? '異體／簡繁通查：' : '繁簡異體通查：'}</span>
              {result.variants.map((v) => (
                <span
                  key={v}
                  class={`variant-char ${v === result.query ? 'query' : ''} ${
                    s2tSet.has(v) ? 's2t-alt' : ''
                  }`}
                  title={s2tSet.has(v) ? '一簡多繁擴展查詢' : undefined}
                >
                  {v}
                </span>
              ))}
            </div>
          )}

          {result.total === 0 ? (
            <div class="state-box">
              <h3>暫未收錄「{result.query}」</h3>
              <p>目前收錄 {data.meta.works} 本字帖，之後階段會陸續加入更多名家作品。</p>
            </div>
          ) : (
            <>
              {authorCounts.length > 1 && (
                <div class="chip-row chip-row-scroll" aria-label="書家篩選">
                  <span class="chip-label">書家：</span>
                  <button
                    type="button"
                    class={`chip ${authorFilter === 'all' ? 'active' : ''}`}
                    onClick={() => setAuthorFilter('all')}
                  >
                    全部 {result.total}
                  </button>
                  {authorCounts.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      class={`chip ${authorFilter === a.id ? 'active' : ''}`}
                      onClick={() => setAuthorFilter(a.id)}
                    >
                      {a.name} {a.count}
                    </button>
                  ))}
                </div>
              )}

              <div class="search-summary-bar">
                <div style={{ fontSize: '13px', color: 'var(--ink-secondary)' }}>
                  {authorFilter === 'all' ? (
                    <>
                      共找到 <strong>{result.total}</strong> 個「{result.query}」字（點卡片右上「⚖」可並排比對）
                    </>
                  ) : (
                    <>
                      篩選顯示 <strong>{filteredTotal}</strong> / {result.total} 個「{result.query}」字
                    </>
                  )}
                </div>
                {flatNavItems.length > 0 && (
                  <button
                    type="button"
                    class="chip"
                    style={{ fontSize: '12px', padding: '4px 10px' }}
                    onClick={() =>
                      navigate({
                        name: 'practice',
                        workId: flatNavItems[0].work,
                        seq: flatNavItems[0].seq,
                        src: 'search',
                        char: result.query,
                        author: authorFilter !== 'all' ? authorFilter : undefined,
                      })
                    }
                  >
                    ✎ 連續臨摹此字（{flatNavItems.length}）
                  </button>
                )}
              </div>

              {filteredGroups.map((group) => {
                const limit = visibleLimits[group.script] ?? INITIAL_GROUP_LIMIT;
                const visibleItems = group.items.slice(0, limit);
                const remaining = group.items.length - visibleItems.length;

                return (
                  <section key={group.script}>
                    <div class="section-header">
                      <h2 class="section-title">
                        <span class="script-badge">{group.label}</span>
                      </h2>
                      <span class="section-count">{group.items.length} 字</span>
                    </div>

                    <div class="glyph-grid">
                      {visibleItems.map((item) => {
                        const work = data.workMap.get(item.work);
                        const author = work ? data.authorMap.get(work.author) : undefined;
                        const k = glyphKey(item);
                        const inBench = benchKeySet.has(k);
                        return (
                          <div key={item.id} class={`glyph-card glyph-card-wrap ${inBench ? 'in-bench' : ''}`}>
                            <button
                              type="button"
                              class="glyph-card-main"
                              onClick={() =>
                                setSelected({
                                  char: item.char,
                                  work: item.work,
                                  script: item.script,
                                  page: item.page,
                                  seq: item.seq,
                                })
                              }
                            >
                              <div class={`glyph-thumb ${isLightPaperWork(work) ? 'light-paper' : ''}`}>
                                <img
                                  src={glyphImageUrl(item.work, item.seq)}
                                  alt={`${item.char} - ${work?.title ?? item.work}`}
                                  loading="lazy"
                                />
                                {item.char !== result.query && (
                                  <span class="glyph-variant-tag">{item.char}</span>
                                )}
                              </div>
                              <div class="glyph-meta">
                                <div class="glyph-author">{author?.name ?? work?.author ?? item.work}</div>
                                <div class="glyph-work">{work?.aliases[0] ?? work?.title ?? item.work}</div>
                              </div>
                            </button>
                            <button
                              type="button"
                              class={`glyph-bench-toggle ${inBench ? 'active' : ''}`}
                              title={inBench ? '從比字台移除' : '加入比字台並排比對'}
                              aria-label={inBench ? '從比字台移除' : '加入比字台'}
                              onClick={(e) => {
                                e.stopPropagation();
                                const res = toggleInBench({
                                  char: item.char,
                                  work: item.work,
                                  seq: item.seq,
                                  page: item.page,
                                  script: item.script,
                                });
                                if (res === 'full') {
                                  showToast(`比字台最多同時放 ${MAX_BENCH} 字`);
                                }
                              }}
                            >
                              {inBench ? '✓比' : '⚖'}
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    {remaining > 0 && (
                      <>
                        <AutoLoadSentinel onVisible={() => expandGroup(group.script, group.items.length)} />
                        <div class="group-load-more">
                          <button
                            type="button"
                            class="btn-outline"
                            onClick={() => expandGroup(group.script, group.items.length)}
                          >
                            再顯示 {Math.min(LOAD_MORE_STEP, remaining)} 字（剩餘 {remaining} 字）
                          </button>
                          {remaining > LOAD_MORE_STEP && (
                            <button
                              type="button"
                              class="chip"
                              onClick={() => expandGroup(group.script, group.items.length, true)}
                            >
                              展開全部 {group.items.length} 字
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </section>
                );
              })}
            </>
          )}
        </>
      )}

      {selected && data.workMap.get(selected.work) && (
        <GlyphModal
          char={selected.char}
          queryChar={result?.query}
          work={data.workMap.get(selected.work)!}
          author={data.authorMap.get(data.workMap.get(selected.work)!.author)}
          source={data.sourceMap.get(selected.work)}
          script={selected.script}
          page={selected.page}
          seq={selected.seq}
          practiceSrc="search"
          searchAuthorFilter={authorFilter}
          navItems={flatNavItems}
          navIndex={selectedNavIndex >= 0 ? selectedNavIndex : undefined}
          onNavigate={(idx) => {
            const target = flatNavItems[idx];
            if (target) setSelected(target);
          }}
          onClose={() => setSelected(null)}
        />
      )}

      {toast && <div class="toast">{toast}</div>}
    </div>
  );
}
