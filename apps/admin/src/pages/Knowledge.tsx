import { useEffect, useState, type ReactNode } from 'react';
import { ApiError, get, post } from '../api';
import { formatInr } from '../format';

export type KnowledgeKind = 'ALIAS' | 'PAKKA_FLAG' | 'USUAL_RATE' | 'USUAL_GST' | 'PAKKA_CATEGORY';

export interface KnowledgeChange {
  id: string;
  /** null = global (cross-shop) knowledge. */
  shopId: string | null;
  kind: KnowledgeKind;
  itemId?: string;
  before: unknown;
  after: unknown;
  evidence: unknown;
  status: 'APPLIED' | 'PENDING_APPROVAL' | 'UNDONE' | 'REJECTED';
  at: string;
  decidedAt?: string;
}

export interface GlobalKnowledgeRow {
  canonicalKey: string;
  itemName: string;
  baseUnit: string;
  shopCount: number;
  sampleCount: number;
  medianRatePaise?: number;
  p10RatePaise?: number;
  p90RatePaise?: number;
  usualGstSlab?: number;
  confidence: string;
  updatedAt: string;
}

interface ShopSummary {
  id: string;
  name: string;
}

const KINDS: KnowledgeKind[] = ['ALIAS', 'PAKKA_FLAG', 'USUAL_RATE', 'USUAL_GST', 'PAKKA_CATEGORY'];

type AsyncState<T> = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: T };

/** Loads a GET path whenever `path` or `reloadKey` changes. Superseded responses are ignored. */
function useLoad<T>(path: string, reloadKey: number): AsyncState<T> {
  const [state, setState] = useState<AsyncState<T>>({ status: 'loading' });
  useEffect(() => {
    let alive = true;
    setState({ status: 'loading' });
    get<T>(path)
      .then((data) => {
        if (alive) setState({ status: 'ready', data });
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setState({ status: 'error', message: err instanceof ApiError ? err.message : 'Could not load this page.' });
      });
    return () => {
      alive = false;
    };
  }, [path, reloadKey]);
  return state;
}

/** JSON for a stored value; null or undefined shows an em dash. */
function formatValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  return JSON.stringify(value);
}

/** Evidence as "key: value" pairs. Strings are shown as they are, everything else as JSON. */
function Evidence({ evidence }: { evidence: unknown }) {
  if (evidence === null || typeof evidence !== 'object') return <span>{formatValue(evidence)}</span>;
  return (
    <dl className="evidence">
      {Object.entries(evidence as Record<string, unknown>).map(([key, value]) => (
        <div key={key}>
          <dt>{key}</dt>
          <dd>{typeof value === 'string' ? value : formatValue(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

const TABS = [
  { id: 'pending', label: 'Needs approval' },
  { id: 'applied', label: 'Applied' },
  { id: 'global', label: 'Global' },
] as const;
type TabId = (typeof TABS)[number]['id'];

export function Knowledge() {
  const [tab, setTab] = useState<TabId>('pending');
  const shops = useLoad<ShopSummary[]>('/api/admin/shops', 0);

  if (shops.status === 'loading') return <p className="muted">Loading knowledge…</p>;
  if (shops.status === 'error') return <p role="alert" className="error">{shops.message}</p>;

  const shopNames = new Map(shops.data.map((shop) => [shop.id, shop.name]));
  const shopName = (shopId: string | null) => (shopId === null ? 'Global' : shopNames.get(shopId) ?? shopId);

  return (
    <section>
      <h2>Knowledge</h2>
      <div className="tabs" role="tablist" aria-label="Knowledge views">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={tab === item.id ? 'tab active' : 'tab'}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {tab === 'pending' ? <PendingTab shopName={shopName} /> : null}
      {tab === 'applied' ? <AppliedTab shops={shopNames} shopName={shopName} /> : null}
      {tab === 'global' ? <GlobalTab /> : null}
    </section>
  );
}

function PendingTab({ shopName }: { shopName: (shopId: string | null) => string }) {
  const [reloadKey, setReloadKey] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const state = useLoad<KnowledgeChange[]>('/api/admin/knowledge/changes?status=PENDING_APPROVAL', reloadKey);

  async function decide(id: string, decision: 'APPROVE' | 'REJECT') {
    setBusyId(id);
    setActionError(null);
    try {
      await post(`/api/admin/knowledge/changes/${encodeURIComponent(id)}/decide`, { decision });
      setReloadKey((key) => key + 1);
    } catch (err: unknown) {
      if (err instanceof ApiError && err.code === 'CHANGED_SINCE') {
        setActionError('Changed since — nothing was applied. Reload to see the current value.');
      } else {
        setActionError(err instanceof ApiError ? err.message : 'Could not save the decision.');
      }
    } finally {
      setBusyId(null);
    }
  }

  if (state.status === 'loading') return <p className="muted">Loading changes…</p>;
  if (state.status === 'error') return <p role="alert" className="error">{state.message}</p>;
  if (state.data.length === 0) return <p className="muted">Nothing waiting for approval.</p>;

  return (
    <>
      {actionError ? <p role="alert" className="error">{actionError}</p> : null}
      <div className="table-wrap">
        <table aria-label="Pending changes">
          <thead>
            <tr>
              <th>Shop</th>
              <th>Kind</th>
              <th>Item</th>
              <th>Before → after</th>
              <th>Evidence</th>
              <th>Proposed</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {state.data.map((change) => (
              <tr key={change.id}>
                <td>{shopName(change.shopId)}</td>
                <td>{change.kind}</td>
                <td>{change.itemId ?? '—'}</td>
                <td>
                  <code>{formatValue(change.before)}</code> → <code>{formatValue(change.after)}</code>
                </td>
                <td>
                  <Evidence evidence={change.evidence} />
                </td>
                <td>{change.at.slice(0, 10)}</td>
                <td>
                  <button type="button" disabled={busyId === change.id} onClick={() => decide(change.id, 'APPROVE')}>
                    Approve
                  </button>{' '}
                  <button
                    type="button"
                    className="linklike"
                    disabled={busyId === change.id}
                    onClick={() => decide(change.id, 'REJECT')}
                  >
                    Reject
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function AppliedTab({
  shops,
  shopName,
}: {
  shops: Map<string, string>;
  shopName: (shopId: string | null) => string;
}) {
  const [shopId, setShopId] = useState('');
  const [kind, setKind] = useState('');
  const [since, setSince] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const params = new URLSearchParams({ status: 'APPLIED' });
  if (shopId) params.set('shopId', shopId);
  if (kind) params.set('kind', kind);
  const state = useLoad<KnowledgeChange[]>(`/api/admin/knowledge/changes?${params.toString()}`, reloadKey);

  async function undo(id: string) {
    setBusyId(id);
    setActionError(null);
    try {
      await post(`/api/admin/knowledge/changes/${encodeURIComponent(id)}/undo`);
      setReloadKey((key) => key + 1);
    } catch (err: unknown) {
      if (err instanceof ApiError && err.code === 'CHANGED_SINCE') {
        setActionError('Changed since — nothing was undone. The value has moved on since this was applied.');
      } else {
        setActionError(err instanceof ApiError ? err.message : 'Could not undo this change.');
      }
    } finally {
      setBusyId(null);
    }
  }

  const filters = (
    <div className="filters">
      <label>
        <span>Shop</span>
        <select aria-label="Shop" value={shopId} onChange={(e) => setShopId(e.target.value)}>
          <option value="">All shops</option>
          {[...shops.entries()].map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>Kind</span>
        <select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">All kinds</option>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>Since</span>
        <input type="date" aria-label="Since" value={since} onChange={(e) => setSince(e.target.value)} />
      </label>
    </div>
  );

  let body: ReactNode;
  if (state.status === 'loading') {
    body = <p className="muted">Loading changes…</p>;
  } else if (state.status === 'error') {
    body = <p role="alert" className="error">{state.message}</p>;
  } else {
    const rows = since ? state.data.filter((change) => change.at.slice(0, 10) >= since) : state.data;
    body =
      rows.length === 0 ? (
        <p className="muted">No applied changes match these filters.</p>
      ) : (
        <div className="table-wrap">
          <table aria-label="Applied changes">
            <thead>
              <tr>
                <th>Shop</th>
                <th>Kind</th>
                <th>Item</th>
                <th>Before → after</th>
                <th>Evidence</th>
                <th>Applied</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((change) => (
                <tr key={change.id}>
                  <td>{shopName(change.shopId)}</td>
                  <td>{change.kind}</td>
                  <td>{change.itemId ?? '—'}</td>
                  <td>
                    <code>{formatValue(change.before)}</code> → <code>{formatValue(change.after)}</code>
                  </td>
                  <td>
                    <Evidence evidence={change.evidence} />
                  </td>
                  <td>{(change.decidedAt ?? change.at).slice(0, 10)}</td>
                  <td>
                    <button
                      type="button"
                      className="linklike"
                      disabled={busyId === change.id}
                      onClick={() => undo(change.id)}
                    >
                      Undo
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }

  return (
    <>
      {filters}
      {actionError ? <p role="alert" className="error">{actionError}</p> : null}
      {body}
    </>
  );
}

function GlobalTab() {
  const state = useLoad<GlobalKnowledgeRow[]>('/api/admin/knowledge/global', 0);

  if (state.status === 'loading') return <p className="muted">Loading global knowledge…</p>;
  if (state.status === 'error') return <p role="alert" className="error">{state.message}</p>;
  if (state.data.length === 0) return <p className="muted">No global knowledge yet.</p>;

  return (
    <div className="table-wrap">
      <table aria-label="Global knowledge">
        <thead>
          <tr>
            <th>Item</th>
            <th>Base unit</th>
            <th className="num">Shops</th>
            <th className="num">Samples</th>
            <th className="num">Median rate</th>
            <th className="num">Usual GST</th>
            <th>Confidence</th>
          </tr>
        </thead>
        <tbody>
          {state.data.map((row) => (
            <tr key={row.canonicalKey}>
              <td>{row.itemName}</td>
              <td>{row.baseUnit}</td>
              <td className="num">{row.shopCount}</td>
              <td className="num">{row.sampleCount}</td>
              <td className="num">
                {row.medianRatePaise === undefined ? '—' : formatInr(row.medianRatePaise / 100)}
              </td>
              <td className="num">{row.usualGstSlab === undefined ? '—' : `${row.usualGstSlab}%`}</td>
              <td>{row.confidence}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
