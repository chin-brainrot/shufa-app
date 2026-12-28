import { useEffect, useRef, useState } from 'preact/hooks';
import { glyphImageUrl, isLightPaperWork } from '../lib/data';
import {
  cacheSavedListsOffline,
  cacheWorkOffline,
  clearAllOfflineCache,
  estimateOfflineUsage,
  formatBytes,
  isCacheSupported,
  removeWorkOffline,
  useOfflineWorks,
  useOnlineStatus,
  type CacheProgress,
  type StorageUsageInfo,
} from '../lib/offline';
import { checkForAppUpdate } from '../lib/pwaUpdate';
import {
  REPORT_REASON_LABELS,
  buildReportsExport,
  clearReports,
  unreportGlyph,
  useReports,
} from '../lib/reports';
import { navigate } from '../lib/router';
import { clearList, removeFromList, useList, type ListName, type SavedGlyph } from '../lib/storage';
import { useToast } from '../lib/useToast';
import { SCRIPT_LABELS, type AppData, type Work } from '../types';
import { GlyphModal } from './GlyphModal';

export type MineTab = ListName | 'offline' | 'reports';

interface MineViewProps {
  data: AppData;
  tab: MineTab;
}

const TAB_LABEL: Record<MineTab, string> = {
  favorites: '收藏的字',
  practice: '練字清單',
  offline: '離線快取',
  reports: '錯字報錯',
};

const EMPTY_HINT: Record<ListName, string> = {
  favorites: '在單字詳情按「♡ 收藏」，喜歡的字就會放在這裡。',
  practice: '在單字詳情按「＋ 練字清單」，把想練的字集中起來，再逐個進入臨帖模式。',
};

export function MineView({ data, tab }: MineViewProps) {
  const reports = useReports();
  const offlineWorks = useOfflineWorks();

  const cachedCount = Object.keys(offlineWorks).length;

  return (
    <div>
      <div class="chip-row">
        {(['favorites', 'practice', 'offline', 'reports'] as MineTab[]).map((t) => (
          <button
            key={t}
            type="button"
            class={`chip ${tab === t ? 'active' : ''}`}
            onClick={() => navigate({ name: 'mine', tab: t })}
          >
            {t === 'favorites'
              ? '收藏'
              : t === 'practice'
                ? '練字清單'
                : t === 'offline'
                  ? `離線${cachedCount > 0 ? ` (${cachedCount})` : ''}`
                  : `報錯${reports.length > 0 ? ` (${reports.length})` : ''}`}
          </button>
        ))}
      </div>

      {tab === 'offline' ? (
        <OfflinePanel data={data} />
      ) : tab === 'reports' ? (
        <ReportsPanel data={data} />
      ) : (
        <GlyphListPanel data={data} tab={tab} />
      )}
    </div>
  );
}

function GlyphListPanel({ data, tab }: { data: AppData; tab: ListName }) {
  const list = useList(tab);
  const [selected, setSelected] = useState<SavedGlyph | null>(null);
  const [filter, setFilter] = useState('');

  const shown = filter.trim() ? list.filter((g) => filter.includes(g.char)) : list;
  const selWork = selected ? data.workMap.get(selected.work) : undefined;

  if (list.length === 0) {
    return (
      <div class="state-box">
        <h3>{TAB_LABEL[tab]}還是空的</h3>
        <p>{EMPTY_HINT[tab]}</p>
        <button
          type="button"
          class="btn-primary btn-seal"
          style={{ marginTop: '12px', padding: '0 18px', height: '40px' }}
          onClick={() => navigate({ name: 'home' })}
        >
          去查字
        </button>
      </div>
    );
  }

  return (
    <>
      <div class="mine-toolbar">
        <span class="section-count">共 {list.length} 字</span>
        <input
          class="mine-filter"
          type="text"
          placeholder="篩選（輸入字）"
          value={filter}
          onInput={(e) => setFilter((e.target as HTMLInputElement).value)}
        />
        <button
          type="button"
          class="btn-primary btn-seal"
          style={{ height: '36px', padding: '0 14px' }}
          disabled={shown.length === 0}
          onClick={() =>
            navigate({ name: 'practice', workId: shown[0].work, seq: shown[0].seq, src: tab })
          }
        >
          ✎ 開始臨帖
        </button>
        <button
          type="button"
          class="btn-outline"
          style={{ height: '36px', padding: '0 12px' }}
          onClick={() => {
            if (window.confirm(`確定清空「${TAB_LABEL[tab]}」？`)) clearList(tab);
          }}
        >
          清空
        </button>
      </div>

      <div class="glyph-grid">
        {shown.map((g) => {
          const work = data.workMap.get(g.work);
          const author = work ? data.authorMap.get(work.author) : undefined;
          return (
            <div key={`${g.work}:${g.seq}`} class="glyph-card mine-card">
              <button type="button" class="mine-card-main" onClick={() => setSelected(g)}>
                <div class={`glyph-thumb ${isLightPaperWork(work) ? 'light-paper' : ''}`}>
                  <img src={glyphImageUrl(g.work, g.seq)} alt={g.char} loading="lazy" />
                  <span class="glyph-variant-tag">{g.char}</span>
                </div>
                <div class="glyph-meta">
                  <div class="glyph-author">
                    {author?.name ?? g.work}・{SCRIPT_LABELS[g.script]}
                  </div>
                  <div class="glyph-work">{work?.aliases[0] ?? work?.title ?? g.work}</div>
                </div>
              </button>
              <button
                type="button"
                class="mine-remove"
                aria-label="移除"
                onClick={() => removeFromList(tab, g)}
              >
                ×
              </button>
            </div>
          );
        })}
      </div>

      {selected && selWork && (
        <GlyphModal
          char={selected.char}
          work={selWork}
          author={data.authorMap.get(selWork.author)}
          script={selected.script}
          page={selected.page}
          seq={selected.seq}
          practiceSrc={tab}
          onClose={() => setSelected(null)}
        />
      )}
    </>
  );
}

function OfflinePanel({ data }: { data: AppData }) {
  const online = useOnlineStatus();
  const offlineWorks = useOfflineWorks();
  const favorites = useList('favorites');
  const practice = useList('practice');
  const [usage, setUsage] = useState<StorageUsageInfo | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [progress, setProgress] = useState<CacheProgress | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const { toast, showToast } = useToast(2400);
  const abortRef = useRef<AbortController | null>(null);

  const supported = isCacheSupported();

  async function refreshUsage() {
    const info = await estimateOfflineUsage();
    setUsage(info);
  }

  useEffect(() => {
    refreshUsage();
    return () => {
      abortRef.current?.abort();
    };
  }, [offlineWorks]);

  async function handleCacheWork(work: Work) {
    if (activeId) return;
    const ac = new AbortController();
    abortRef.current = ac;
    setActiveId(work.id);
    setProgress({ done: 0, total: work.pages.length + work.glyphCount, failed: 0 });
    try {
      const res = await cacheWorkOffline(work, data.meta.version, setProgress, ac.signal);
      if (ac.signal.aborted) {
        showToast('已取消快取');
      } else if (res.failed > 0) {
        showToast(`快取完成（${res.failed} 張失敗）`);
      } else {
        showToast(`已離線快取《${work.aliases[0] ?? work.title}》`);
      }
      refreshUsage();
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        showToast(err instanceof Error ? err.message : '快取失敗');
      }
    } finally {
      setActiveId(null);
      setProgress(null);
      abortRef.current = null;
    }
  }

  async function handleCacheSaved() {
    if (activeId) return;
    const ac = new AbortController();
    abortRef.current = ac;
    setActiveId('__saved__');
    try {
      const res = await cacheSavedListsOffline(setProgress, ac.signal);
      if (res.total === 0) {
        showToast('收藏與練字清單目前是空的');
      } else if (res.failed > 0) {
        showToast(`已快取 ${res.done - res.failed}/${res.total} 張`);
      } else {
        showToast(`已快取全部 ${res.total} 個收藏／練字單字`);
      }
      refreshUsage();
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        showToast(err instanceof Error ? err.message : '快取失敗');
      }
    } finally {
      setActiveId(null);
      setProgress(null);
      abortRef.current = null;
    }
  }

  async function handleRemoveWork(work: Work) {
    await removeWorkOffline(work.id);
    showToast(`已移除《${work.aliases[0] ?? work.title}》的離線快取`);
    refreshUsage();
  }

  async function handleClearAll() {
    if (!window.confirm('確定清空所有已快取的離線字帖與單字圖片？（不會刪除收藏與報錯）')) return;
    await clearAllOfflineCache();
    showToast('已清空離線快取');
    refreshUsage();
  }

  async function handleCheckUpdate() {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      const result = await checkForAppUpdate(data.meta.version);
      if (result === 'offline') {
        showToast('目前離線，無法檢查更新');
      } else if (result === 'sw-update' || result === 'data-update') {
        showToast('發現新版本，請點上方「立即更新」');
      } else {
        showToast(`已是最新版本（v${data.meta.version}）`);
      }
    } finally {
      setCheckingUpdate(false);
    }
  }

  const savedCount = new Set([...favorites, ...practice].map((g) => `${g.work}:${g.seq}`)).size;

  return (
    <div class="offline-panel">
      <div class="offline-summary">
        <div class="offline-stat-row">
          <span class={`status-dot ${online ? 'online' : 'offline'}`} />
          <strong>{online ? '目前在線' : '目前離線'}</strong>
          <span class="section-count">
            資料版本 v{data.meta.version}
          </span>
        </div>
        {!supported ? (
          <p class="offline-desc">此環境不支援 Cache Storage（請使用 HTTPS 或 localhost 開啟）。</p>
        ) : (
          <p class="offline-desc">
            已快取 <strong>{usage?.cachedImages ?? '—'}</strong> 張圖片、
            <strong>{usage?.cachedJsons ?? '—'}</strong> 份索引
            {usage?.usageBytes !== null && usage?.usageBytes !== undefined && (
              <>
                ・佔用約 <strong>{formatBytes(usage.usageBytes)}</strong>
                {usage.quotaBytes ? ` / ${formatBytes(usage.quotaBytes)}` : ''}
              </>
            )}
          </p>
        )}
        <div class="offline-summary-actions">
          <button
            type="button"
            class="btn-primary btn-seal"
            disabled={!supported || Boolean(activeId) || savedCount === 0}
            onClick={handleCacheSaved}
          >
            {activeId === '__saved__' && progress
              ? `快取中 ${progress.done}/${progress.total}`
              : `快取收藏與練字清單（${savedCount} 字）`}
          </button>
          {activeId ? (
            <button type="button" class="btn-outline" onClick={() => abortRef.current?.abort()}>
              取消
            </button>
          ) : (
            <>
              <button
                type="button"
                class="btn-outline"
                disabled={!online || checkingUpdate}
                onClick={handleCheckUpdate}
              >
                {checkingUpdate ? '檢查中…' : '檢查更新'}
              </button>
              <button
                type="button"
                class="btn-outline"
                disabled={!supported || (usage?.cachedImages ?? 0) === 0}
                onClick={handleClearAll}
              >
                清空全部快取
              </button>
            </>
          )}
        </div>
      </div>

      <div class="section-header">
        <h2 class="section-title">離線字帖</h2>
        <span class="section-count">下載後無網路也可閱讀整本字帖</span>
      </div>

      <div class="offline-work-list">
        {data.works.map((w) => {
          const author = data.authorMap.get(w.author);
          const rec = offlineWorks[w.id];
          const isCurrent = rec && rec.version === data.meta.version;
          const hasUpdate = rec && rec.version < data.meta.version;
          const isBusy = activeId === w.id;
          const pct =
            isBusy && progress && progress.total > 0
              ? Math.round((progress.done / progress.total) * 100)
              : 0;

          return (
            <div key={w.id} class="offline-work-row">
              <div class="offline-work-info">
                <div class="offline-work-title">
                  <strong>{w.title}</strong>
                  {isCurrent && <span class="offline-badge ok">已離線</span>}
                  {hasUpdate && <span class="offline-badge update">有更新</span>}
                </div>
                <div class="offline-work-meta">
                  {author?.name ?? w.author}・{w.pages.length} 頁・{w.glyphCount} 字
                  {rec ? `・快取於 ${new Date(rec.cachedAt).toLocaleDateString('zh-Hant')}` : ''}
                </div>
                {isBusy && progress && (
                  <div class="offline-progress-wrap">
                    <div class="offline-progress-bar" style={{ width: `${pct}%` }} />
                  </div>
                )}
              </div>
              <div class="offline-work-actions">
                {rec && !isBusy && (
                  <button
                    type="button"
                    class="btn-outline"
                    onClick={() => handleRemoveWork(w)}
                  >
                    移除
                  </button>
                )}
                <button
                  type="button"
                  class={`btn-outline ${!isCurrent ? 'btn-download' : ''}`}
                  disabled={!supported || Boolean(activeId)}
                  onClick={() => handleCacheWork(w)}
                >
                  {isBusy ? `${pct}%` : hasUpdate ? '更新' : isCurrent ? '重新檢查' : '下載'}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {toast && <div class="toast">{toast}</div>}
    </div>
  );
}

function ReportsPanel({ data }: { data: AppData }) {
  const reports = useReports();
  const { toast, showToast } = useToast(2200);

  function exportJson() {
    const payload = buildReportsExport(data.meta.version);
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const dateStr = new Date().toISOString().slice(0, 10);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shufa-reports-${dateStr}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    showToast('已匯出錯字清單 JSON');
  }

  async function copyJson() {
    const payload = buildReportsExport(data.meta.version);
    const json = JSON.stringify(payload, null, 2);
    try {
      await navigator.clipboard.writeText(json);
      showToast('已複製錯字清單，可貼給 agent 修正');
    } catch {
      showToast('無法複製，請改用「匯出 JSON」');
    }
  }

  if (reports.length === 0) {
    return (
      <div class="state-box">
        <h3>目前沒有錯字報錯紀錄</h3>
        <p>在單字詳情、閱讀器或臨帖模式按「⚑ 報錯」，即可立即在本機隱藏錯字，並於此處匯出清單交給 agent 修正。</p>
      </div>
    );
  }

  return (
    <div>
      <div class="mine-toolbar">
        <span class="section-count">共 {reports.length} 筆（本機已隱藏）</span>
        <button
          type="button"
          class="btn-primary btn-seal"
          style={{ height: '36px', padding: '0 14px' }}
          onClick={exportJson}
        >
          匯出 JSON
        </button>
        <button
          type="button"
          class="btn-outline"
          style={{ height: '36px', padding: '0 12px' }}
          onClick={copyJson}
        >
          複製清單
        </button>
        <button
          type="button"
          class="btn-outline"
          style={{ height: '36px', padding: '0 12px' }}
          onClick={() => {
            if (window.confirm('確定清空所有報錯紀錄？（這些字會恢復出現在搜尋結果中）')) {
              clearReports();
            }
          }}
        >
          清空
        </button>
      </div>

      <div class="report-list">
        {reports.map((r) => {
          const work = data.workMap.get(r.work);
          return (
            <div key={`${r.work}:${r.seq}`} class="report-row">
              <button
                type="button"
                class={`report-thumb ${isLightPaperWork(work) ? 'light-paper' : ''}`}
                onClick={() => navigate({ name: 'work', workId: r.work, page: r.page, seq: r.seq })}
                title="在字帖中檢視"
              >
                <img src={glyphImageUrl(r.work, r.seq)} alt={r.char} loading="lazy" />
              </button>
              <div class="report-info">
                <div class="report-title-line">
                  <strong class="report-char">{r.char}</strong>
                  <span class="script-badge">{REPORT_REASON_LABELS[r.reason]}</span>
                </div>
                <div class="report-sub">
                  {work?.aliases[0] ?? work?.title ?? r.work}・第 {r.page} 頁・第 {r.seq} 字
                </div>
                {r.note && <div class="report-note-text">備註：{r.note}</div>}
              </div>
              <button
                type="button"
                class="btn-outline"
                style={{ height: '32px', padding: '0 10px', fontSize: '12px', flexShrink: 0 }}
                onClick={() => {
                  unreportGlyph(r);
                  showToast(`已恢復顯示「${r.char}」`);
                }}
              >
                恢復顯示
              </button>
            </div>
          );
        })}
      </div>

      {toast && <div class="toast">{toast}</div>}
    </div>
  );
}
