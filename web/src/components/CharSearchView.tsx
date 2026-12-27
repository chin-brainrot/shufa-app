import { useEffect, useState } from 'preact/hooks';
import { glyphImageUrl, searchChar, splitChars } from '../lib/data';
import { navigate } from '../lib/router';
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

  const inputChars = splitChars(input);

  useEffect(() => {
    setInput(initialChar);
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
  }, [initialChar, data]);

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
            <h2 class="section-title">已收錄字帖</h2>
            <button
              type="button"
              class="btn-outline"
              style={{ height: '30px', padding: '0 10px', fontSize: '12px' }}
              onClick={() => navigate({ name: 'works' })}
            >
              瀏覽全部
            </button>
          </div>
          <div class="works-grid">
            {data.works.map((w) => (
              <WorkCard key={w.id} work={w} author={data.authorMap.get(w.author)} />
            ))}
          </div>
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
              <div style={{ fontSize: '13px', color: 'var(--ink-secondary)', marginBottom: '8px' }}>
                共找到 <strong>{result.total}</strong> 個「{result.query}」字
              </div>

              {result.groups.map((group) => (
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
                          <div class="glyph-thumb">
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
