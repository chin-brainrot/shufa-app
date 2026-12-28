import { useEffect, useMemo, useState } from 'preact/hooks';
import { glyphImageUrl, isLightPaperWork, searchChar, splitChars } from '../lib/data';
import { useReports } from '../lib/reports';
import { navigate } from '../lib/router';
import { clearRecentChars, readRecentChars, recordRecentChar } from '../lib/storage';
import type { AppData, CharSearchResult, ScriptCode } from '../types';
import { GlyphModal } from './GlyphModal';
import { WorkCard } from './WorkCard';

const SAMPLE_CHARS = ['九', '成', '為', '为', '山', '水', '淵', '参', '之', '心', '王', '月'];

interface CharSearchViewProps {
  data: AppData;
  initialChar?: string;
}

interface SelectedItem {
  char: string;
  work: string;
  script: ScriptCode;
  page: number;
  seq: number;
}

export function CharSearchView({ data, initialChar = '' }: CharSearchViewProps) {
  const [input, setInput] = useState(initialChar);
  const [result, setResult] = useState<CharSearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<SelectedItem | null>(null);
  const [authorFilter, setAuthorFilter] = useState<string>('all');
  const [recentChars, setRecentChars] = useState<string[]>(() => readRecentChars());
  const reports = useReports();

  const inputChars = splitChars(input);

  // Sync input when initialChar changes externally, but keep multi-char input when clicking its chips
  useEffect(() => {
    if (!initialChar) {
      setInput('');
      setResult(null);
      setAuthorFilter('all');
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

  function handleSubmit(e: Event) {
    e.preventDefault();
    const first = splitChars(input)[0];
    if (!first) return;
    navigate({ name: 'char', char: first });
  }

  return (
    <div>
      <form class="search-box" onSubmit={handleSubmit}>
        <div class="search-input-wrap">
          <input
            class="search-input"
            type="search"
            value={input}
            placeholder="輸入單字查詢（支援繁簡異體，如：為 / 为 / 参）"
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
            <h1>書法字帖檢索</h1>
            <p>
              輸入一個漢字，按書體列出歷代名家字帖中的單字。支援繁簡與碑刻異體字通查，點擊字帖即可縮放閱讀原拓並點字查釋文。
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
                <strong>{data.meta.glyphs.toLocaleString()}</strong>個單字
              </span>
              <span>
                <strong>{data.meta.chars.toLocaleString()}</strong>個不重複字
              </span>
            </div>
          </div>

          <div class="section-header">
            <h2 class="section-title">精選字帖</h2>
            <button
              type="button"
              class="btn-outline"
              style={{ height: '30px', padding: '0 10px', fontSize: '12px' }}
              onClick={() => navigate({ name: 'works' })}
            >
              全部 {data.works.length} 本 →
            </button>
          </div>
          <div class="works-grid">
            {data.works.slice(0, 8).map((w) => (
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
              <span>繁簡異體通查：</span>
              {result.variants.map((v) => (
                <span key={v} class={`variant-char ${v === result.query ? 'query' : ''}`}>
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

              <div style={{ fontSize: '13px', color: 'var(--ink-secondary)', marginBottom: '8px' }}>
                {authorFilter === 'all' ? (
                  <>
                    共找到 <strong>{result.total}</strong> 個「{result.query}」字
                  </>
                ) : (
                  <>
                    篩選顯示 <strong>{filteredTotal}</strong> / {result.total} 個「{result.query}」字
                  </>
                )}
              </div>

              {filteredGroups.map((group) => (
                <section key={group.script}>
                  <div class="section-header">
                    <h2 class="section-title">
                      <span class="script-badge">{group.label}</span>
                    </h2>
                    <span class="section-count">{group.items.length} 字</span>
                  </div>

                  <div class="glyph-grid">
                    {group.items.map((item) => {
                      const work = data.workMap.get(item.work);
                      const author = work ? data.authorMap.get(work.author) : undefined;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          class="glyph-card"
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
                      );
                    })}
                  </div>
                </section>
              ))}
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
          script={selected.script}
          page={selected.page}
          seq={selected.seq}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
