import { useEffect, useState } from 'preact/hooks';
import { registerSW } from 'virtual:pwa-register';
import { fetchLatestMeta } from './data';

export type UpdateCheckResult = 'sw-update' | 'data-update' | 'up-to-date' | 'offline';

interface UpdateState {
  swNeedRefresh: boolean;
  dataUpdateVersion: number | null;
  checking: boolean;
}

const state: UpdateState = {
  swNeedRefresh: false,
  dataUpdateVersion: null,
  checking: false,
};

const listeners = new Set<() => void>();
let initialized = false;
let updateSWFn: ((reloadPage?: boolean) => Promise<void>) | null = null;
let swRegistration: ServiceWorkerRegistration | null = null;
let lastAutoCheckAt = 0;

function notify() {
  for (const fn of listeners) fn();
}

export function initPwaUpdate(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  try {
    const hadController = Boolean(navigator.serviceWorker?.controller);
    navigator.serviceWorker?.addEventListener('controllerchange', () => {
      if (!hadController) return;
      state.swNeedRefresh = true;
      notify();
    });
    updateSWFn = registerSW({
      immediate: true,
      onNeedRefresh() {
        state.swNeedRefresh = true;
        notify();
      },
      onRegisteredSW(_swUrl, registration) {
        swRegistration = registration ?? null;
      },
    });
  } catch {
    /* dev or unsupported environment */
  }
}

export async function checkForAppUpdate(currentDataVersion?: number): Promise<UpdateCheckResult> {
  initPwaUpdate();
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return 'offline';
  }
  if (state.checking) {
    if (state.swNeedRefresh) return 'sw-update';
    if (state.dataUpdateVersion !== null) return 'data-update';
    return 'up-to-date';
  }

  state.checking = true;
  notify();

  try {
    if (swRegistration) {
      await swRegistration.update().catch(() => undefined);
      if (swRegistration.waiting || swRegistration.installing) {
        state.swNeedRefresh = true;
      }
    }

    if (currentDataVersion !== undefined) {
      try {
        const remote = await fetchLatestMeta();
        if (remote.version > currentDataVersion) {
          state.dataUpdateVersion = remote.version;
        }
      } catch {
        /* ignore network errors during background check */
      }
    }

    if (state.swNeedRefresh) return 'sw-update';
    if (state.dataUpdateVersion !== null) return 'data-update';
    return 'up-to-date';
  } finally {
    state.checking = false;
    notify();
  }
}

export async function applyAppUpdate(): Promise<void> {
  if (state.swNeedRefresh && updateSWFn) {
    try {
      await updateSWFn(true);
    } catch {
      /* fallback to hard reload */
    }
  }
  window.location.reload();
}

export function useAppUpdate(currentDataVersion?: number) {
  const [, setTick] = useState(0);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    initPwaUpdate();
    const onChange = () => {
      setDismissed(false);
      setTick((t) => t + 1);
    };
    listeners.add(onChange);
    return () => {
      listeners.delete(onChange);
    };
  }, []);

  useEffect(() => {
    if (currentDataVersion === undefined) return;
    const maybeCheck = () => {
      if (document.visibilityState !== 'visible') return;
      if (!navigator.onLine) return;
      const now = Date.now();
      if (now - lastAutoCheckAt < 5 * 60 * 1000) return;
      lastAutoCheckAt = now;
      void checkForAppUpdate(currentDataVersion);
    };
    const onOnline = () => {
      lastAutoCheckAt = 0;
      maybeCheck();
    };
    document.addEventListener('visibilitychange', maybeCheck);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', maybeCheck);
      window.removeEventListener('online', onOnline);
    };
  }, [currentDataVersion]);

  const hasUpdate = state.swNeedRefresh || state.dataUpdateVersion !== null;

  return {
    hasUpdate,
    swNeedRefresh: state.swNeedRefresh,
    dataUpdateVersion: state.dataUpdateVersion,
    checking: state.checking,
    dismissed,
    dismiss: () => setDismissed(true),
    applyUpdate: applyAppUpdate,
    checkForUpdate: () => checkForAppUpdate(currentDataVersion),
  };
}
