import { useEffect, useState } from 'preact/hooks';
import { dataUrl, loadAppData } from './lib/data';
import { useOnlineStatus } from './lib/offline';
import { useAppUpdate } from './lib/pwaUpdate';
import { navigate, parseHash, type Route } from './lib/router';
import type { AppData } from './types';
import { CharSearchView } from './components/CharSearchView';
import { WorksView } from './components/WorksView';
import { ReaderView } from './components/ReaderView';
import { PracticeView } from './components/PracticeView';
import { MineView } from './components/MineView';
import { CollectView } from './components/CollectView';
import { CompareBenchBar, CompareBenchModal } from './components/CompareBenchModal';
import { ScrollTopButton } from './components/ScrollTopButton';

export function App() {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash));
  const [data, setData] = useState<AppData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [benchOpen, setBenchOpen] = useState<boolean>(false);
  const online = useOnlineStatus();
  const update = useAppUpdate(data?.meta.version);

  useEffect(() => {
    const onHash = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  function fetchData() {
    setError(null);
    loadAppData()
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }

  useEffect(() => {
    fetchData();
  }, []);

  const isCharTab = route.name === 'home' || route.name === 'char';
  const isWorksTab = route.name === 'works' || route.name === 'work';
  const isMineTab = route.name === 'mine' || route.name === 'practice';
  const isCollectTab = route.name === 'collect';
  const isReaderRoute = route.name === 'work';

  return (
    <div class={`app-shell ${isReaderRoute ? 'app-shell--reader' : ''}`}>
      <header class="topbar">
        <div class="topbar-inner">
          <button type="button" class="brand" onClick={() => navigate({ name: 'home' })}>
            <img class="brand-icon" src="./icons/icon-192.png" alt="" aria-hidden="true" />
            <span class="brand-title">西英書法助手</span>
          </button>

          <nav class="nav-tabs" aria-label="主要導覽">
            <button
              type="button"
              class={`nav-tab ${isCharTab ? 'active' : ''}`}
              onClick={() => navigate({ name: 'home' })}
            >
              查字
            </button>
            <button
              type="button"
              class={`nav-tab ${isWorksTab ? 'active' : ''}`}
              onClick={() => navigate({ name: 'works' })}
            >
              字帖
            </button>
            <button
              type="button"
              class={`nav-tab ${isCollectTab ? 'active' : ''}`}
              onClick={() => navigate({ name: 'collect' })}
            >
              集字
            </button>
            <button
              type="button"
              class={`nav-tab ${isMineTab ? 'active' : ''}`}
              onClick={() => navigate({ name: 'mine' })}
            >
              練字
            </button>
          </nav>
        </div>
      </header>
      {!online && (
        <div class="offline-banner" role="status">
          目前離線中，僅顯示已快取的字帖與單字
        </div>
      )}
      {update.hasUpdate && !update.dismissed && (
        <div class="update-banner" role="status" aria-live="polite">
          <span>
            {update.dataUpdateVersion
              ? `發現新版字帖資料（v${update.dataUpdateVersion}）`
              : '發現新版本程式與內容'}
          </span>
          <div class="update-banner-actions">
            <button type="button" class="update-banner-btn" onClick={update.applyUpdate}>
              立即更新
            </button>
            <button
              type="button"
              class="update-banner-close"
              aria-label="稍後提醒"
              onClick={update.dismiss}
            >
              ×
            </button>
          </div>
        </div>
      )}

      {error ? (
        <main class="main">
          <div class="state-box">
            <h3>資料載入失敗</h3>
            <p style={{ marginBottom: '14px' }}>{error}</p>
            <button type="button" class="btn-primary btn-seal" onClick={fetchData}>
              重新載入
            </button>
          </div>
        </main>
      ) : !data ? (
        <main class="main">
          <div class="state-box">
            <p>載入字帖資料中…</p>
          </div>
        </main>
      ) : route.name === 'practice' ? (
        <PracticeView
          data={data}
          workId={route.workId}
          seq={route.seq}
          src={route.src}
          searchCharQuery={route.char}
          searchAuthor={route.author}
          initialCompare={route.compare}
        />
      ) : route.name === 'work' ? (
        <>
          <ReaderView
            data={data}
            workId={route.workId}
            page={route.page}
            initialSeq={route.seq}
          />
          {benchOpen && <CompareBenchModal data={data} onClose={() => setBenchOpen(false)} />}
        </>
      ) : (
        <>
          <main class="main">
            {route.name === 'works' ? (
              <WorksView data={data} initialQuery={route.query} />
            ) : route.name === 'mine' ? (
              <MineView data={data} tab={route.tab ?? 'favorites'} />
            ) : route.name === 'collect' ? (
              <CollectView data={data} initialQuery={route.query} />
            ) : (
              <CharSearchView
                data={data}
                initialChar={route.name === 'char' ? route.char : ''}
              />
            )}
          </main>
          <CompareBenchBar data={data} onOpen={() => setBenchOpen(true)} />
          {benchOpen && <CompareBenchModal data={data} onClose={() => setBenchOpen(false)} />}
          <footer class="footer">
            資料版本 v{data.meta.version}・更新於 {data.meta.updated}・圖片來源：國立故宮博物院 Open Data（CC BY 4.0）與公有領域典藏（
            <a href={dataUrl('sources.json', false)} target="_blank" rel="noopener noreferrer">
              sources.json
            </a>
            ）
          </footer>
          <ScrollTopButton />
        </>
      )}
    </div>
  );
}
