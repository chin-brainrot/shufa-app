import { useEffect, useMemo, useState } from 'preact/hooks';
import { compareDynasty, searchWorks } from '../lib/data';
import { SCRIPT_LABELS, SCRIPT_ORDER, type AppData, type ScriptCode, type Work } from '../types';
import { WorkCard } from './WorkCard';

interface WorksViewProps {
  data: AppData;
  initialQuery?: string;
}

type FormFilter = 'all' | 'ink' | 'stele';
type SortMode = 'default' | 'year' | 'glyphs';

function parseYearNum(w: Work): number {
  return typeof w.year === 'number' ? w.year : 9999;
}

export function WorksView({ data, initialQuery = '' }: WorksViewProps) {
  const [query, setQuery] = useState(initialQuery);
  const [scriptFilter, setScriptFilter] = useState<ScriptCode | 'all'>('all');
  const [dynastyFilter, setDynastyFilter] = useState<string>('all');
  const [authorFilter, setAuthorFilter] = useState<string>('all');
  const [formFilter, setFormFilter] = useState<FormFilter>('all');
  const [sortBy, setSortBy] = useState<SortMode>('default');

  useEffect(() => {
    setQuery(initialQuery);
  }, [initialQuery]);

  const availableScripts = useMemo(() => {
    const set = new Set<ScriptCode>();
    for (const w of data.works) {
      for (const s of w.scripts) set.add(s);
    }
    return SCRIPT_ORDER.filter((s) => set.has(s));
  }, [data.works]);

  const dynastyOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const w of data.works) {
      const d = data.authorMap.get(w.author)?.dynasty;
      if (d) counts.set(d, (counts.get(d) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([dynasty, count]) => ({ dynasty, count }))
      .sort((a, b) => compareDynasty(a.dynasty, b.dynasty));
  }, [data.works, data.authorMap]);

  // Reset authorFilter if user switches to a dynasty that doesn't include that author
  useEffect(() => {
    if (dynastyFilter === 'all' || authorFilter === 'all') return;
    const d = data.authorMap.get(authorFilter)?.dynasty;
    if (d !== dynastyFilter) setAuthorFilter('all');
  }, [dynastyFilter, authorFilter, data.authorMap]);

  const authorOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const w of data.works) {
      if (dynastyFilter !== 'all') {
        const d = data.authorMap.get(w.author)?.dynasty;
        if (d !== dynastyFilter) continue;
      }
      counts.set(w.author, (counts.get(w.author) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([id, count]) => ({
        id,
        name: data.authorMap.get(id)?.name ?? id,
        count,
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-Hant'));
  }, [data.works, data.authorMap, dynastyFilter]);

  const filtered = useMemo(() => {
    let list = searchWorks(data.works, data.authorMap, query, scriptFilter);
    if (dynastyFilter !== 'all') {
      list = list.filter((w) => data.authorMap.get(w.author)?.dynasty === dynastyFilter);
    }
    if (authorFilter !== 'all') {
      list = list.filter((w) => w.author === authorFilter);
    }
    if (formFilter === 'ink') {
      list = list.filter((w) => w.form === '墨跡');
    } else if (formFilter === 'stele') {
      list = list.filter((w) => w.form !== '墨跡');
    }
    if (sortBy === 'year') {
      list = list.slice().sort((a, b) => parseYearNum(a) - parseYearNum(b));
    } else if (sortBy === 'glyphs') {
      list = list.slice().sort((a, b) => b.glyphCount - a.glyphCount);
    }
    return list;
  }, [data.works, data.authorMap, query, scriptFilter, dynastyFilter, authorFilter, formFilter, sortBy]);

  const hasActiveFilters =
    Boolean(query.trim()) ||
    scriptFilter !== 'all' ||
    dynastyFilter !== 'all' ||
    authorFilter !== 'all' ||
    formFilter !== 'all';

  return (
    <div>
      <div class="search-box">
        <div class="search-input-wrap">
          <input
            class="search-input"
            type="search"
            value={query}
            placeholder="搜尋書法家、朝代、別名或字帖名（如：歐陽詢、魏碑、書譜）"
            onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
            aria-label="搜尋字帖"
            autoComplete="off"
          />
          {query && (
            <button
              type="button"
              class="search-clear"
              aria-label="清除"
              onClick={() => setQuery('')}
            >
              ×
            </button>
          )}
        </div>
      </div>

      <div class="works-filter-bar">
        {availableScripts.length > 1 && (
          <div class="works-filter-group">
            <button
              type="button"
              class={`chip ${scriptFilter === 'all' ? 'active' : ''}`}
              onClick={() => setScriptFilter('all')}
            >
              全部書體
            </button>
            {availableScripts.map((s) => (
              <button
                key={s}
                type="button"
                class={`chip ${scriptFilter === s ? 'active' : ''}`}
                onClick={() => setScriptFilter(s)}
              >
                {SCRIPT_LABELS[s]}
              </button>
            ))}
          </div>
        )}

        <div class="works-filter-controls">
          <div class="segmented" role="group" aria-label="形制篩選">
            <button
              type="button"
              class={formFilter === 'all' ? 'active' : ''}
              onClick={() => setFormFilter('all')}
            >
              全部
            </button>
            <button
              type="button"
              class={formFilter === 'ink' ? 'active' : ''}
              onClick={() => setFormFilter('ink')}
            >
              墨跡
            </button>
            <button
              type="button"
              class={formFilter === 'stele' ? 'active' : ''}
              onClick={() => setFormFilter('stele')}
            >
              碑帖
            </button>
          </div>

          <label class="works-sort">
            <span>排序</span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy((e.currentTarget as HTMLSelectElement).value as SortMode)}
              aria-label="字帖排序方式"
            >
              <option value="default">預設</option>
              <option value="year">年代先後</option>
              <option value="glyphs">字數多寡</option>
            </select>
          </label>
        </div>
      </div>

      {dynastyOptions.length > 1 && (
        <div class="chip-row chip-row-scroll" style={{ marginBottom: '10px' }} aria-label="朝代篩選">
          <span class="chip-label">朝代：</span>
          <button
            type="button"
            class={`chip ${dynastyFilter === 'all' ? 'active' : ''}`}
            onClick={() => setDynastyFilter('all')}
          >
            全部
          </button>
          {dynastyOptions.map((d) => (
            <button
              key={d.dynasty}
              type="button"
              class={`chip ${dynastyFilter === d.dynasty ? 'active' : ''}`}
              onClick={() => setDynastyFilter(d.dynasty)}
            >
              {d.dynasty} {d.count}
            </button>
          ))}
        </div>
      )}

      {authorOptions.length > 1 && (
        <div class="chip-row chip-row-scroll" aria-label="書家篩選">
          <span class="chip-label">書家：</span>
          <button
            type="button"
            class={`chip ${authorFilter === 'all' ? 'active' : ''}`}
            onClick={() => setAuthorFilter('all')}
          >
            全部 {authorOptions.reduce((s, a) => s + a.count, 0)}
          </button>
          {authorOptions.map((a) => (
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

      <div class="section-header" style={{ marginTop: '8px' }}>
        <h2 class="section-title">字帖清單</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          {hasActiveFilters && (
            <button
              type="button"
              class="chip"
              style={{ fontSize: '12px', padding: '3px 9px' }}
              onClick={() => {
                setQuery('');
                setScriptFilter('all');
                setDynastyFilter('all');
                setAuthorFilter('all');
                setFormFilter('all');
              }}
            >
              重設篩選
            </button>
          )}
          <span class="section-count">共 {filtered.length} 本</span>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div class="state-box">
          <h3>找不到符合條件的字帖</h3>
          <p>請調整朝代、書家、書體或形制篩選條件，或清除搜尋關鍵字。</p>
          {hasActiveFilters && (
            <button
              type="button"
              class="btn-outline"
              style={{ marginTop: '12px', height: '36px', padding: '0 14px' }}
              onClick={() => {
                setQuery('');
                setScriptFilter('all');
                setDynastyFilter('all');
                setAuthorFilter('all');
                setFormFilter('all');
              }}
            >
              重設篩選
            </button>
          )}
        </div>
      ) : (
        <div class="works-grid">
          {filtered.map((w) => (
            <WorkCard key={w.id} work={w} author={data.authorMap.get(w.author)} />
          ))}
        </div>
      )}
    </div>
  );
}
