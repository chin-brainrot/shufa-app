export type MineTabRoute = 'favorites' | 'practice' | 'flashcard' | 'offline' | 'reports';
export type PracticeSource = 'favorites' | 'practice' | 'work' | 'search';

export type Route =
  | { name: 'home' }
  | { name: 'works'; query?: string }
  | { name: 'char'; char: string }
  | { name: 'work'; workId: string; page: number; seq?: number }
  | { name: 'mine'; tab?: MineTabRoute }
  | { name: 'collect'; query?: string }
  | {
      name: 'practice';
      workId: string;
      seq: number;
      src: PracticeSource;
      char?: string;
      author?: string;
      compare?: boolean;
    };

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '');
  if (!raw) return { name: 'home' };

  const [pathPart, queryPart] = raw.split('?');
  const params = new URLSearchParams(queryPart ?? '');
  const segments = pathPart.split('/').filter(Boolean);

  if (segments[0] === 'works') {
    return { name: 'works', query: params.get('q') ?? undefined };
  }

  if (segments[0] === 'mine') {
    const t = params.get('tab');
    const tab: MineTabRoute =
      t === 'practice' || t === 'flashcard' || t === 'offline' || t === 'reports'
        ? t
        : 'favorites';
    return { name: 'mine', tab };
  }

  if (segments[0] === 'collect') {
    return { name: 'collect', query: params.get('q') ?? undefined };
  }

  if (segments[0] === 'practice' && segments[1] && segments[2]) {
    const seq = Number.parseInt(segments[2], 10);
    const srcParam = params.get('src');
    const src: PracticeSource =
      srcParam === 'favorites' || srcParam === 'practice' || srcParam === 'search'
        ? srcParam
        : 'work';
    if (Number.isFinite(seq) && seq >= 1) {
      return {
        name: 'practice',
        workId: decodeURIComponent(segments[1]),
        seq,
        src,
        char: params.get('char') ?? undefined,
        author: params.get('author') ?? undefined,
        compare: params.get('compare') === '1',
      };
    }
  }

  if (segments[0] === 'char' && segments[1]) {
    try {
      return { name: 'char', char: decodeURIComponent(segments[1]) };
    } catch {
      return { name: 'char', char: segments[1] };
    }
  }

  if (segments[0] === 'work' && segments[1]) {
    const pageNum = Number.parseInt(params.get('page') ?? '1', 10);
    const seqNum = params.get('seq') ? Number.parseInt(params.get('seq')!, 10) : undefined;
    return {
      name: 'work',
      workId: decodeURIComponent(segments[1]),
      page: Number.isFinite(pageNum) && pageNum >= 1 ? pageNum : 1,
      seq: seqNum && Number.isFinite(seqNum) && seqNum >= 1 ? seqNum : undefined,
    };
  }

  return { name: 'home' };
}

export function buildHash(route: Route): string {
  switch (route.name) {
    case 'home':
      return '#/';
    case 'works':
      return route.query ? `#/works?q=${encodeURIComponent(route.query)}` : '#/works';
    case 'mine':
      return route.tab && route.tab !== 'favorites' ? `#/mine?tab=${route.tab}` : '#/mine';
    case 'collect':
      return route.query ? `#/collect?q=${encodeURIComponent(route.query)}` : '#/collect';
    case 'practice': {
      const p = new URLSearchParams();
      p.set('src', route.src);
      if (route.char) p.set('char', route.char);
      if (route.author && route.author !== 'all') p.set('author', route.author);
      if (route.compare) p.set('compare', '1');
      return `#/practice/${encodeURIComponent(route.workId)}/${route.seq}?${p.toString()}`;
    }
    case 'char':
      return `#/char/${encodeURIComponent(route.char)}`;
    case 'work': {
      const p = new URLSearchParams();
      if (route.page > 1) p.set('page', String(route.page));
      if (route.seq) p.set('seq', String(route.seq));
      const qs = p.toString();
      return `#/work/${encodeURIComponent(route.workId)}${qs ? `?${qs}` : ''}`;
    }
  }
}

export function navigate(route: Route, replace = false): void {
  const hash = buildHash(route);
  if (replace) {
    window.history.replaceState(null, '', hash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    window.location.hash = hash;
  }
}
