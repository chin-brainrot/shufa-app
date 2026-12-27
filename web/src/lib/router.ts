export type Route =
  | { name: 'home' }
  | { name: 'works'; query?: string }
  | { name: 'char'; char: string }
  | { name: 'work'; workId: string; page: number; seq?: number };

export function parseHash(hash: string): Route {
  const raw = hash.replace(/^#\/?/, '');
  if (!raw) return { name: 'home' };

  const [pathPart, queryPart] = raw.split('?');
  const params = new URLSearchParams(queryPart ?? '');
  const segments = pathPart.split('/').filter(Boolean);

  if (segments[0] === 'works') {
    return { name: 'works', query: params.get('q') ?? undefined };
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
