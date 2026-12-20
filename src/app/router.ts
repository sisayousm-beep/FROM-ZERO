/** A tiny hash router: #/ide?file=x → { path: '/ide', query: { file: 'x' } }. */
import { useEffect, useState } from 'react';

export interface Route {
  path: string;
  parts: string[];
  query: Record<string, string>;
}

export function parseHash(hash = location.hash): Route {
  const h = hash.replace(/^#/, '') || '/';
  const [p, q = ''] = h.split('?');
  const path = p.startsWith('/') ? p : '/' + p;
  const query: Record<string, string> = {};
  for (const kv of q.split('&')) {
    if (!kv) continue;
    const [k, v = ''] = kv.split('=');
    query[decodeURIComponent(k)] = decodeURIComponent(v);
  }
  return { path, parts: path.split('/').filter(Boolean), query };
}

export function useRoute(): Route {
  const [route, setRoute] = useState(parseHash());
  useEffect(() => {
    const on = () => setRoute(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export function go(path: string): void {
  location.hash = '#' + path;
}
