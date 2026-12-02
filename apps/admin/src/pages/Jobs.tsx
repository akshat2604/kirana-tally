import { useCallback, useEffect, useState } from 'react';
import { ApiError, get, post } from '../api';

// Background jobs: counts by kind and status for the last 24 hours, and the jobs that gave up
// (DEAD) with their last error and a Retry button. Routes: apps/api/src/routes/admin.ts.

interface StatRow {
  kind: string;
  status: string;
  count: number;
}

interface DeadJob {
  id: string;
  kind: string;
  shopId: string | null;
  attempts: number;
  lastError: string | null;
  finishedAt: string | null;
}

interface JobsResponse {
  stats: StatRow[];
  dead: DeadJob[];
}

const STATUSES = ['QUEUED', 'RUNNING', 'DONE', 'FAILED', 'DEAD'];

function errorText(err: unknown): string {
  return err instanceof ApiError ? err.message : 'Something went wrong. Try again.';
}

export function Jobs() {
  const [data, setData] = useState<JobsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await get<JobsResponse>('/api/admin/jobs?hours=24'));
      setError(null);
    } catch (err: unknown) {
      setError(errorText(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function retry(id: string) {
    setBusyId(id);
    setNote(null);
    try {
      const res = await post<{ retried: boolean }>(`/api/admin/jobs/${encodeURIComponent(id)}/retry`);
      if (!res.retried) setNote('Already retried.');
      await load();
    } catch (err: unknown) {
      setError(errorText(err));
    } finally {
      setBusyId(null);
    }
  }

  const kinds = data ? [...new Set(data.stats.map((s) => s.kind))].sort() : [];
  const count = (kind: string, status: string) =>
    data?.stats.find((s) => s.kind === kind && s.status === status)?.count ?? 0;

  return (
    <section>
      <h1>Jobs</h1>
      <p className="muted">Background jobs in the last 24 hours.</p>
      {error ? <p role="alert" className="error">{error}</p> : null}
      {note ? <p className="muted" role="status">{note}</p> : null}
      {data === null && !error ? <p className="muted">Loading…</p> : null}
      {data ? (
        <>
          {kinds.length > 0 ? (
            <div className="table-wrap">
              <table aria-label="Job counts">
                <thead>
                  <tr>
                    <th>Kind</th>
                    {STATUSES.map((s) => (
                      <th key={s}>{s}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {kinds.map((kind) => (
                    <tr key={kind}>
                      <td>{kind}</td>
                      {STATUSES.map((s) => (
                        <td key={s}>{count(kind, s)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No jobs yet.</p>
          )}
          <h2>Dead jobs</h2>
          {data.dead.length > 0 ? (
            <div className="table-wrap">
              <table aria-label="Dead jobs">
                <thead>
                  <tr>
                    <th>Kind</th>
                    <th>Shop</th>
                    <th>Attempts</th>
                    <th>Last error</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.dead.map((job) => (
                    <tr key={job.id}>
                      <td>{job.kind}</td>
                      <td>{job.shopId ?? '-'}</td>
                      <td>{job.attempts}</td>
                      <td>{job.lastError ?? '-'}</td>
                      <td>
                        <button type="button" disabled={busyId === job.id} onClick={() => void retry(job.id)}>
                          Retry
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No dead jobs.</p>
          )}
        </>
      ) : null}
    </section>
  );
}
