import { useState } from 'react';
import { ApiError, getBlob } from '../api';

// Downloads one shop's JSONL export (GET /api/admin/export) for a date range. The file is fetched
// with the admin token as a blob, then saved through an object URL, like recording audio.

interface ExportShop {
  id: string;
  name: string;
}

/** Today's date (UTC, YYYY-MM-DD), matching the API's UTC day bounds. */
function utcDay(offsetDays = 0): string {
  return new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
}

export function ExportPanel({ shops }: { shops: ExportShop[] }) {
  const [shopId, setShopId] = useState(shops[0]?.id ?? '');
  const [from, setFrom] = useState(utcDay(-6));
  const [to, setTo] = useState(utcDay());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const invalidRange = from === '' || to === '' || from > to;
  const canDownload = shopId !== '' && !invalidRange && !busy;

  async function download() {
    setBusy(true);
    setMessage(null);
    const params = new URLSearchParams({ shopId, from, to });
    try {
      const blob = await getBlob(`/api/admin/export?${params.toString()}`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `kiran-export-${shopId.replace(/[^A-Za-z0-9_-]/g, '_')}.jsonl`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      // Give the browser a moment to start the save before the URL is released.
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage('Export downloaded.');
    } catch (err) {
      setMessage(err instanceof ApiError ? err.message : 'Could not download the export.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="export-heading" className="export-panel">
      <h3 id="export-heading">Download export</h3>
      <p className="muted">
        Corrections, labelled photo and voice pairs, items, customers and bills for one shop and date
        range (UTC days, both included). Names are not masked.
      </p>
      <div className="export-form">
        <label>
          Shop
          <select value={shopId} onChange={(e) => setShopId(e.target.value)}>
            {shops.map((shop) => (
              <option key={shop.id} value={shop.id}>
                {shop.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          From
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          To
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <button type="button" onClick={download} disabled={!canDownload}>
          {busy ? 'Preparing…' : 'Download export'}
        </button>
      </div>
      {invalidRange ? <p role="alert" className="error">“From” must be on or before “To”.</p> : null}
      {message ? <p role="status">{message}</p> : null}
    </section>
  );
}
