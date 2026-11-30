import { useEffect, useState } from 'react';
import { ApiError, get } from '../api';
import { formatInr } from '../format';
import { ExportPanel } from './ExportPanel';

// Read-only views of a shop's data (spec 4.4 page 4). Field names match the API shapes in
// apps/api/src/routes/admin.ts and packages/shared/src/schemas.ts.

interface ShopSummary {
  id: string;
  name: string;
  phone: string;
  gstin?: string;
  stateName: string;
  gstMode: string;
}

interface StockItemRow {
  id: string;
  name: string;
  tallyName: string;
  gstSlab: number;
  baseUnit: string;
  sellingPrice: number;
}

interface PartyRow {
  id: string;
  name: string;
  role: string;
  phone?: string;
  openingBalance: number;
}

interface InvoiceRow {
  id: string;
  invoiceDate: string;
  invoiceNumber: string;
  partyName: string;
  paymentMode: string;
  grandTotal: number;
}

interface DraftRow {
  id: string;
  invoiceDate: string;
  partyName?: string;
  status: string;
  lines: unknown[];
  updatedAt: string;
}

type AsyncState<T> = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: T };

/** Loads a GET path whenever `path` changes. Unmounted or superseded responses are ignored. */
function useLoad<T>(path: string): AsyncState<T> {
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
  }, [path]);
  return state;
}

function Status({ state }: { state: AsyncState<unknown> }) {
  if (state.status === 'loading') return <p className="muted">Loading…</p>;
  if (state.status === 'error') return <p role="alert" className="error">{state.message}</p>;
  return null;
}

export function Shops() {
  const state = useLoad<ShopSummary[]>('/api/admin/shops');
  return (
    <section>
      <h2>Shops</h2>
      <Status state={state} />
      {state.status === 'ready' && state.data.length > 0 ? <ExportPanel shops={state.data} /> : null}
      {state.status === 'ready' ? (
        <div className="table-wrap">
          <table aria-label="Shop list">
            <thead>
              <tr>
                <th>Shop</th>
                <th>Phone</th>
                <th>GSTIN</th>
                <th>State</th>
                <th>GST mode</th>
              </tr>
            </thead>
            <tbody>
              {state.data.map((shop) => (
                <tr key={shop.id}>
                  <td>
                    <a href={`#/shops/${encodeURIComponent(shop.id)}`}>{shop.name}</a>
                  </td>
                  <td>{shop.phone}</td>
                  <td>{shop.gstin ?? '—'}</td>
                  <td>{shop.stateName}</td>
                  <td>{shop.gstMode}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

type Tab = 'items' | 'parties' | 'bills' | 'drafts';
const TABS: { id: Tab; label: string }[] = [
  { id: 'items', label: 'Items' },
  { id: 'parties', label: 'Customers & suppliers' },
  { id: 'bills', label: 'Bills' },
  { id: 'drafts', label: 'Drafts' },
];

export function ShopDetail({ shopId }: { shopId: string }) {
  const [tab, setTab] = useState<Tab>('items');
  const base = `/api/admin/shops/${encodeURIComponent(shopId)}`;
  return (
    <section>
      <p className="crumb"><a href="#/shops">Shops</a> / {shopId}</p>
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? 'tab active' : 'tab'}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'items' ? <ItemsTable path={`${base}/items`} /> : null}
      {tab === 'parties' ? <PartiesTable path={`${base}/parties`} /> : null}
      {tab === 'bills' ? <BillsTable path={`${base}/invoices`} /> : null}
      {tab === 'drafts' ? <DraftsTable path={`${base}/drafts`} /> : null}
    </section>
  );
}

function ItemsTable({ path }: { path: string }) {
  const state = useLoad<StockItemRow[]>(path);
  return (
    <>
      <Status state={state} />
      {state.status === 'ready' ? (
        <div className="table-wrap">
          <table aria-label="Items">
            <thead>
              <tr>
                <th>Item</th>
                <th>Tally name</th>
                <th className="num">GST %</th>
                <th>Unit</th>
                <th className="num">Price</th>
              </tr>
            </thead>
            <tbody>
              {state.data.map((item) => (
                <tr key={item.id}>
                  <td>{item.name}</td>
                  <td>{item.tallyName}</td>
                  <td className="num">{item.gstSlab}</td>
                  <td>{item.baseUnit}</td>
                  <td className="num">{formatInr(item.sellingPrice)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}

function PartiesTable({ path }: { path: string }) {
  const state = useLoad<PartyRow[]>(path);
  return (
    <>
      <Status state={state} />
      {state.status === 'ready' ? (
        <div className="table-wrap">
          <table aria-label="Parties">
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Phone</th>
                <th className="num">Opening balance</th>
              </tr>
            </thead>
            <tbody>
              {state.data.map((party) => (
                <tr key={party.id}>
                  <td>{party.name}</td>
                  <td>{party.role}</td>
                  <td>{party.phone ?? '—'}</td>
                  <td className="num">{formatInr(party.openingBalance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}

function BillsTable({ path }: { path: string }) {
  const state = useLoad<InvoiceRow[]>(path);
  return (
    <>
      <Status state={state} />
      {state.status === 'ready' ? (
        <div className="table-wrap">
          <table aria-label="Bills">
            <thead>
              <tr>
                <th>Date</th>
                <th>Number</th>
                <th>Customer</th>
                <th>Payment</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {state.data.map((bill) => (
                <tr key={bill.id}>
                  <td>{bill.invoiceDate}</td>
                  <td>{bill.invoiceNumber}</td>
                  <td>{bill.partyName}</td>
                  <td>{bill.paymentMode}</td>
                  <td className="num">{formatInr(bill.grandTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}

function DraftsTable({ path }: { path: string }) {
  const state = useLoad<DraftRow[]>(path);
  return (
    <>
      <Status state={state} />
      {state.status === 'ready' ? (
        <div className="table-wrap">
          <table aria-label="Drafts">
            <thead>
              <tr>
                <th>Date</th>
                <th>Customer</th>
                <th>Status</th>
                <th className="num">Lines</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {state.data.map((draft) => (
                <tr key={draft.id}>
                  <td>{draft.invoiceDate}</td>
                  <td>{draft.partyName ?? '—'}</td>
                  <td>{draft.status}</td>
                  <td className="num">{draft.lines.length}</td>
                  <td>{draft.updatedAt}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}
