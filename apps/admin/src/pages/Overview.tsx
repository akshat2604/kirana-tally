import { useEffect, useState } from 'react';
import { ApiError, get } from '../api';
import { formatInr, formatPercent } from '../format';

export interface OverviewShop {
  shopId: string;
  name: string;
  billsToday: number;
  bills7d: number;
  recordings7d: number;
  lineAccuracy: number | null;
  aiCostInr: number;
  costPerApprovedBillInr: number | null;
  spendWithoutBillInr: number;
  pendingApprovals: number;
}

export interface OverviewTotals {
  billsToday: number;
  bills7d: number;
  recordings7d: number;
  lineAccuracy: number | null;
  aiCostInr: number;
  costPerApprovedBillInr: number | null;
  spendWithoutBillInr: number;
  pendingApprovals: number;
}

export interface OverviewResponse {
  days: number;
  shops: OverviewShop[];
  totals: OverviewTotals;
  daily: { date: string; lineAccuracy: number | null; aiCostInr: number }[];
}

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: OverviewResponse };

export function Overview() {
  const [state, setState] = useState<LoadState>({ status: 'loading' });

  useEffect(() => {
    let alive = true;
    get<OverviewResponse>('/api/admin/overview?days=7')
      .then((data) => {
        if (alive) setState({ status: 'ready', data });
      })
      .catch((err: unknown) => {
        if (!alive) return;
        const message = err instanceof ApiError ? err.message : 'Could not load the overview.';
        setState({ status: 'error', message });
      });
    return () => {
      alive = false;
    };
  }, []);

  if (state.status === 'loading') return <p className="muted">Loading overview…</p>;
  if (state.status === 'error') return <p role="alert" className="error">{state.message}</p>;

  const { data } = state;
  return (
    <section>
      <h2>Overview <span className="muted">last {data.days} days</span></h2>

      <div className="cards">
        <Card label="Bills today" value={String(data.totals.billsToday)} />
        <Card label={`Bills (${data.days}d)`} value={String(data.totals.bills7d)} />
        <Card label="Recordings" value={String(data.totals.recordings7d)} />
        <Card label="Line accuracy" value={formatPercent(data.totals.lineAccuracy)} />
        <Card label="AI cost" value={formatInr(data.totals.aiCostInr)} note="Estimated: Gemini prices not yet confirmed" />
        <Card label="AI cost per approved bill" value={formatInr(data.totals.costPerApprovedBillInr)} />
        <Card label="AI spend without a bill" value={formatInr(data.totals.spendWithoutBillInr)} />
        <Card label="Pending approvals" value={String(data.totals.pendingApprovals)} />
      </div>

      <div className="table-wrap">
        <table aria-label="Shops">
          <thead>
            <tr>
              <th>Shop</th>
              <th className="num">Bills today</th>
              <th className="num">Bills {data.days}d</th>
              <th className="num">Recordings</th>
              <th className="num">Line accuracy</th>
              <th className="num">AI cost</th>
              <th className="num">AI / approved bill</th>
              <th className="num">AI spend without bill</th>
              <th className="num">Pending approvals</th>
            </tr>
          </thead>
          <tbody>
            {data.shops.map((shop) => (
              <tr key={shop.shopId}>
                <td>
                  <a href={`#/shops/${encodeURIComponent(shop.shopId)}`}>{shop.name}</a>
                </td>
                <td className="num">{shop.billsToday}</td>
                <td className="num">{shop.bills7d}</td>
                <td className="num">{shop.recordings7d}</td>
                <td className="num">{formatPercent(shop.lineAccuracy)}</td>
                <td className="num">{formatInr(shop.aiCostInr)}</td>
                <td className="num">{formatInr(shop.costPerApprovedBillInr)}</td>
                <td className="num">{formatInr(shop.spendWithoutBillInr)}</td>
                <td className="num">{shop.pendingApprovals}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th>All shops</th>
              <th className="num">{data.totals.billsToday}</th>
              <th className="num">{data.totals.bills7d}</th>
              <th className="num">{data.totals.recordings7d}</th>
              <th className="num">{formatPercent(data.totals.lineAccuracy)}</th>
              <th className="num">{formatInr(data.totals.aiCostInr)}</th>
              <th className="num">{formatInr(data.totals.costPerApprovedBillInr)}</th>
              <th className="num">{formatInr(data.totals.spendWithoutBillInr)}</th>
              <th className="num">{data.totals.pendingApprovals}</th>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="charts">
        <TrendChart
          title="Line accuracy per day"
          points={data.daily.map((d) => ({ label: d.date, value: d.lineAccuracy }))}
          format={formatPercent}
          max={1}
        />
        <TrendChart
          title="AI cost per day (₹, estimated)"
          points={data.daily.map((d) => ({ label: d.date, value: d.aiCostInr }))}
          format={formatInr}
        />
      </div>
    </section>
  );
}

function Card({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="card">
      <div className="card-label">{label}</div>
      <div className="card-value">{value}</div>
      {note ? <div className="card-note">{note}</div> : null}
    </div>
  );
}

interface TrendPoint {
  label: string;
  value: number | null;
}

/** A small inline SVG line chart. Days without a value leave a gap. */
function TrendChart({
  title,
  points,
  format,
  max,
}: {
  title: string;
  points: TrendPoint[];
  format: (v: number | null) => string;
  max?: number;
}) {
  const width = 480;
  const height = 140;
  const pad = 20;
  const values = points.map((p) => p.value).filter((v): v is number => v !== null);
  const top = max ?? Math.max(1, ...values);
  const stepX = points.length > 1 ? (width - 2 * pad) / (points.length - 1) : 0;
  const yOf = (v: number) => height - pad - (Math.min(v, top) / top) * (height - 2 * pad);
  const coords = points.map((p, i) => (p.value === null ? null : { x: pad + i * stepX, y: yOf(p.value), p }));
  const drawn = coords.filter((c): c is NonNullable<typeof c> => c !== null);
  const line = drawn.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');

  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      {drawn.length === 0 ? (
        <p className="muted">No data in this period.</p>
      ) : (
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title} preserveAspectRatio="none">
          <line x1={pad} y1={height - pad} x2={width - pad} y2={height - pad} className="axis" />
          {drawn.length > 1 ? <polyline points={line} className="series" fill="none" /> : null}
          {drawn.map((c) => (
            <circle key={c.p.label} cx={c.x} cy={c.y} r={3} className="dot">
              <title>{`${c.p.label}: ${format(c.p.value)}`}</title>
            </circle>
          ))}
        </svg>
      )}
      <div className="chart-labels">
        <span>{points[0]?.label ?? ''}</span>
        <span>{points.at(-1)?.label ?? ''}</span>
      </div>
    </figure>
  );
}
