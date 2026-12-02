import { useEffect, useState, type ReactNode } from 'react';
import { clearToken, getToken, onUnauthorized } from './api';
import { Login } from './pages/Login';
import { Overview } from './pages/Overview';
import { Knowledge } from './pages/Knowledge';
import { Shops, ShopDetail } from './pages/Shops';
import { Placeholder } from './pages/Placeholder';
import { Recordings } from './pages/Recordings';
import { RecordingDetail } from './pages/RecordingDetail';
import { Logins } from './pages/Logins';
import { Jobs } from './pages/Jobs';

export type Route =
  | { page: 'overview' }
  | { page: 'recordings' }
  | { page: 'recording'; id: string }
  | { page: 'knowledge' }
  | { page: 'shops' }
  | { page: 'shop'; shopId: string }
  | { page: 'logins' }
  | { page: 'jobs' };

/** Hash routes: #/overview, #/recordings, #/recordings/:id, #/knowledge, #/shops, #/shops/:shopId, #/logins. */
export function parseRoute(hash: string): Route {
  const parts = hash
    .replace(/^#\/?/, '')
    .split('/')
    .filter((p) => p.length > 0)
    .map((p) => decodeURIComponent(p));
  const [head, id] = parts;
  switch (head) {
    case 'recordings':
      return id ? { page: 'recording', id } : { page: 'recordings' };
    case 'knowledge':
      return { page: 'knowledge' };
    case 'logins':
      return { page: 'logins' };
    case 'jobs':
      return { page: 'jobs' };
    case 'shops':
      return id ? { page: 'shop', shopId: id } : { page: 'shops' };
    case 'overview':
    case undefined:
      return { page: 'overview' };
    default:
      return { page: 'overview' };
  }
}

function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return hash;
}

const NAV: { page: Route['page']; href: string; label: string }[] = [
  { page: 'overview', href: '#/overview', label: 'Overview' },
  { page: 'recordings', href: '#/recordings', label: 'Recordings' },
  { page: 'knowledge', href: '#/knowledge', label: 'Knowledge' },
  { page: 'shops', href: '#/shops', label: 'Shops' },
  { page: 'logins', href: '#/logins', label: 'Logins' },
  { page: 'jobs', href: '#/jobs', label: 'Jobs' },
];

export function App() {
  const [signedIn, setSignedIn] = useState(() => getToken() !== null);
  const hash = useHash();
  const route = parseRoute(hash);

  useEffect(() => onUnauthorized(() => setSignedIn(false)), []);

  if (!signedIn) {
    return <Login onSignedIn={() => setSignedIn(true)} />;
  }

  const activePage = route.page === 'recording' ? 'recordings' : route.page === 'shop' ? 'shops' : route.page;

  let content: ReactNode;
  switch (route.page) {
    case 'overview':
      content = <Overview />;
      break;
    case 'shops':
      content = <Shops />;
      break;
    case 'shop':
      content = <ShopDetail shopId={route.shopId} />;
      break;
    case 'recordings':
      content = <Recordings />;
      break;
    case 'recording':
      content = <RecordingDetail id={route.id} />;
      break;
    case 'knowledge':
      content = <Knowledge />;
      break;
    case 'logins':
      content = <Logins />;
      break;
    case 'jobs':
      content = <Jobs />;
      break;
  }

  return (
    <div className="shell">
      <header className="topbar">
        <strong className="brand">Kiran Admin</strong>
        <nav aria-label="Main">
          {NAV.map((item) => (
            <a
              key={item.page}
              href={item.href}
              className={item.page === activePage ? 'active' : undefined}
              aria-current={item.page === activePage ? 'page' : undefined}
            >
              {item.label}
            </a>
          ))}
        </nav>
        <button
          type="button"
          className="linklike"
          onClick={() => {
            clearToken();
            setSignedIn(false);
          }}
        >
          Sign out
        </button>
      </header>
      <main className="content">{content}</main>
    </div>
  );
}
