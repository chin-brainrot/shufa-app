import { useEffect, useMemo, useState } from 'preact/hooks';
import { searchWorks } from '../lib/data';
import { SCRIPT_LABELS, SCRIPT_ORDER, type AppData, type ScriptCode } from '../types';
import { WorkCard } from './WorkCard';

interface WorksViewProps {
  data: AppData;
  initialQuery?: string;
}

export function WorksView({ data, initialQuery = '' }: WorksViewProps) {
  const [query, setQuery] = useState(initialQuery);
  const [scriptFilter, setScriptFilter] = useState<ScriptCode | 'all'>('all');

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

  const filtered = useMemo(
    () => searchWorks(data.works, data.authorMap, query, scriptFilter),
    [data.works, data.authorMap, query, scriptFilter],
  );

  return (
    <div>
      <div class="search-box">
        <div class="search-input-wrap">
          <input
            class="search-input"
            type="search"
            value={query}
            placeholder="搜尋書法家、別名或字帖名（如：歐陽詢、歐體、九成宮）"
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

      {availableScripts.length > 1 && (
        <div class="chip-row">
          <button
            type="button"
            class={`chip ${scriptFilter === 'all' ? 'active' : ''}`}
            onClick={() => setScriptFilter('all')}
          >
            全部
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

      <div class="section-header" style={{ marginTop: '8px' }}>
        <h2 class="section-title">字帖清單</h2>
        <span class="section-count">共 {filtered.length} 本</span>
      </div>

      {filtered.length === 0 ? (
        <div class="state-box">
          <h3>找不到符合「{query}」的字帖</h3>
          <p>請試試書法家本名、字號或字帖簡稱。</p>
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
