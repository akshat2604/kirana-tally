import { useEffect, useState } from 'react';
import { ApiError, get } from '../api';
import { formatPercent } from '../format';

export interface RecordingRow {
  id: string;
  shopId: string;
  createdAt: string;
  transcript: string;
  lineAccuracy: number | null;
  reviewed: boolean;
  pulled: boolean;
  verdict?: 'CORRECT' | 'FIXED' | 'DISCARDED' | null;
}

interface Filters {
  shopId: string;
  unreviewed: boolean;
  from: string;
  to: string;
}

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; rows: RecordingRow[] };

function buildQuery(filters: Filters): string {
  const params = new URLSearchParams();
  if (filters.shopId.trim()) params.set('shopId', filters.shopId.trim());
  if (filters.unreviewed) params.set('unreviewed', 'true');
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  const query = params.toString();
  return query ? `/api/admin/recordings?${query}` : '/api/admin/recordings';
}

export function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
}

export function reviewStatus(row: { reviewed: boolean; pulled: boolean; verdict?: string | null }): string {
  if (!row.reviewed) return 'Not reviewed';
  if (row.verdict === 'DISCARDED') return 'Discarded (not in replay)';
  return row.pulled ? 'Reviewed, in replay' : 'Reviewed, not pulled yet';
}

export function Recordings() {
  const [filters, setFilters] = useState<Filters>({ shopId: '', unreviewed: false, from: '', to: '' });
  const [state, setState] = useState<LoadState>({ status: 'loading' });

  useEffect(() => {
    let alive = true;
    setState({ status: 'loading' });
    get<RecordingRow[]>(buildQuery(filters))
      .then((rows) => {
        if (alive) setState({ status: 'ready', rows });
      })
      .catch((err: unknown) => {
        if (!alive) return;
        const message = err instanceof ApiError ? err.message : 'Could not load recordings.';
        setState({ status: 'error', message });
      });
    return () => {
      alive = false;
    };
  }, [filters]);

  return (
    <section>
      <h2>Parser review <span className="muted">worst accuracy first</span></h2>

      <form className="filters" aria-label="Recording filters" onSubmit={(e) => e.preventDefault()}>
        <label>
          Shop ID
          <input value={filters.shopId} onChange={(e) => setFilters({ ...filters, shopId: e.target.value })} />
        </label>
        <label>
          From
          <input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
        </label>
        <label>
          To
          <input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={filters.unreviewed}
            onChange={(e) => setFilters({ ...filters, unreviewed: e.target.checked })}
          />
          Unreviewed only
        </label>
      </form>

      {state.status === 'loading' ? <p className="muted">Loading recordings…</p> : null}
      {state.status === 'error' ? <p role="alert" className="error">{state.message}</p> : null}
      {state.status === 'ready' && state.rows.length === 0 ? <p className="muted">No recordings match.</p> : null}

      {state.status === 'ready' && state.rows.length > 0 ? (
        <div className="table-wrap">
          <table aria-label="Recordings">
            <thead>
              <tr>
                <th>When (IST)</th>
                <th>Shop</th>
                <th>Transcript</th>
                <th className="num">Accuracy</th>
                <th>Review</th>
              </tr>
            </thead>
            <tbody>
              {state.rows.map((row) => (
                <tr key={row.id}>
                  <td>{formatWhen(row.createdAt)}</td>
                  <td>{row.shopId}</td>
                  <td>
                    <a href={`#/recordings/${encodeURIComponent(row.id)}`}>
                      {row.transcript.length > 90 ? `${row.transcript.slice(0, 90)}…` : row.transcript}
                    </a>
                  </td>
                  <td className="num">{formatPercent(row.lineAccuracy)}</td>
                  <td>{reviewStatus(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
