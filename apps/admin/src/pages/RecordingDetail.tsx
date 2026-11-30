import { useEffect, useState } from 'react';
import { ApiError, get, getBlob, post } from '../api';
import { formatPercent, formatInr } from '../format';
import { lineDiff, type FinalLine, type LabelDiff, type LinePairKind, type ParsedLine } from '../lineDiff';
import { formatWhen, reviewStatus } from './Recordings';

export interface RecordingDetailData {
  id: string;
  shopId: string;
  createdAt: string;
  transcript: string;
  audio: { mimeType: string; bytes: number } | null;
  parsedLines: ParsedLine[];
  rawModelOutput?: unknown;
  label?: {
    invoiceNumber: string;
    finalLines: FinalLine[];
    diffs: LabelDiff[];
  } | null;
  lineAccuracy: number | null;
  review: { verdict: 'CORRECT' | 'FIXED' | 'DISCARDED'; pulledAt?: string; createdAt?: string } | null;
}

interface ExpectedLine {
  item: string;
  qty: number;
  unit: string;
  rate: number;
  total: number;
  action: 'ADD' | 'SET' | 'REMOVE';
}

interface EditLine {
  item: string;
  qty: number;
  unit: string;
  rate: number;
  action: 'ADD' | 'SET' | 'REMOVE';
}

const DIFF_LABELS: Record<LinePairKind, string> = {
  KEPT: 'Kept',
  EDITED_QTY: 'Qty changed',
  EDITED_RATE: 'Rate changed',
  CHANGED_ITEM: 'Item changed',
  REMOVED: 'Removed',
  ADDED: 'Added by owner',
};

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: RecordingDetailData };

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Fields the parser kept beside its JSON output (see the voice parser's raw output). */
function rawField(raw: unknown, key: string): unknown {
  return raw && typeof raw === 'object' ? (raw as Record<string, unknown>)[key] : undefined;
}

function unreadTexts(raw: unknown): string[] {
  const value = rawField(raw, 'unreadText');
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function initialEditLines(data: RecordingDetailData): EditLine[] {
  if (data.label) {
    return data.label.finalLines.map((l) => ({ item: l.itemName, qty: l.qty, unit: l.unit, rate: l.rate, action: 'ADD' }));
  }
  return data.parsedLines.map((l) => ({
    item: l.itemText || l.matchedItemName || '',
    qty: l.qty ?? 0,
    unit: l.unit ?? '',
    rate: l.unitRate ?? 0,
    action: l.action ?? 'ADD',
  }));
}

/** The <audio> element cannot send the Bearer token, so the audio is fetched and played from an object URL. */
function RecordingAudio({ id }: { id: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let url: string | null = null;
    setSrc(null);
    setFailed(false);
    getBlob(`/api/admin/recordings/${encodeURIComponent(id)}/audio`)
      .then((blob) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setSrc(url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);

  if (failed) return <p className="muted">Audio not available</p>;
  if (src === null) return <p className="muted">Loading audio…</p>;
  return <audio controls preload="none" src={src} />;
}

export function RecordingDetail({ id }: { id: string }) {
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState<{ party: string; paymentMode: string; lines: EditLine[] } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    setState({ status: 'loading' });
    get<RecordingDetailData>(`/api/admin/recordings/${encodeURIComponent(id)}`)
      .then((data) => {
        if (alive) setState({ status: 'ready', data });
      })
      .catch((err: unknown) => {
        if (!alive) return;
        const messageText = err instanceof ApiError ? err.message : 'Could not load this recording.';
        setState({ status: 'error', message: messageText });
      });
    return () => {
      alive = false;
    };
  }, [id, version]);

  async function submit(body: unknown, doneText: string) {
    setSaving(true);
    setMessage(null);
    try {
      await post(`/api/admin/recordings/${encodeURIComponent(id)}/review`, body);
      setEditing(null);
      setMessage(doneText);
      setVersion((v) => v + 1);
    } catch (err: unknown) {
      setMessage(err instanceof ApiError ? err.message : 'Could not save the review.');
    } finally {
      setSaving(false);
    }
  }

  if (state.status === 'loading') return <p className="muted">Loading recording…</p>;
  if (state.status === 'error') return <p role="alert" className="error">{state.message}</p>;

  const { data } = state;
  const unread = unreadTexts(data.rawModelOutput);
  const pairs = data.label ? lineDiff(data.parsedLines, data.label.finalLines, data.label.diffs) : [];

  const startFix = () =>
    setEditing({
      party: String(rawField(data.rawModelOutput, 'partyText') ?? ''),
      paymentMode: String(rawField(data.rawModelOutput, 'paymentMode') ?? 'CASH'),
      lines: initialEditLines(data),
    });

  const discard = () => {
    if (!confirm('Discard this recording? It will never be used in replay tests.')) return;
    void submit({ verdict: 'DISCARDED' }, 'Recording discarded.');
  };

  // Skip saves nothing: it just goes back to the list, where the owner can pick the next recording.
  const skip = () => {
    window.location.hash = '#/recordings';
  };

  const saveFix = () => {
    if (!editing) return;
    const lines: ExpectedLine[] = editing.lines.map((l) => ({
      item: l.item.trim(),
      qty: l.qty,
      unit: l.unit.trim(),
      rate: l.rate,
      total: round2(l.qty * l.rate),
      action: l.action,
    }));
    void submit({ verdict: 'FIXED', expected: { party: editing.party.trim(), paymentMode: editing.paymentMode.trim(), lines } }, 'Fix saved.');
  };

  const updateLine = (index: number, patch: Partial<EditLine>) =>
    setEditing((cur) => (cur ? { ...cur, lines: cur.lines.map((l, i) => (i === index ? { ...l, ...patch } : l)) } : cur));

  return (
    <section>
      <p className="crumb"><a href="#/recordings">← All recordings</a></p>
      <h2>
        Recording <span className="muted">{formatWhen(data.createdAt)} · shop {data.shopId}</span>
      </h2>

      <div className="detail-meta">
        <span>Accuracy {formatPercent(data.lineAccuracy)}</span>
        <span>Approved bill: {data.label ? data.label.invoiceNumber : 'not labelled yet'}</span>
        <span>Review: {reviewStatus({ reviewed: data.review !== null, pulled: data.review?.pulledAt !== undefined, verdict: data.review?.verdict })}</span>
      </div>

      {data.review?.verdict === 'DISCARDED' ? (
        <p role="status" className="muted">This recording was discarded. It is not used in replay tests.</p>
      ) : null}

      {data.audio ? <RecordingAudio id={id} /> : <p className="muted">No audio was kept for this recording.</p>}

      <h3>Transcript</h3>
      <p className="transcript">{data.transcript}</p>

      <h3>Not understood</h3>
      {unread.length > 0 ? (
        <ul className="unread">
          {unread.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      ) : (
        <p className="muted">Nothing was left unread.</p>
      )}

      <h3>Understood vs approved</h3>
      {data.label ? (
        <div className="table-wrap">
          <table aria-label="Understood and approved lines">
            <thead>
              <tr>
                <th>Understood</th>
                <th>Approved</th>
                <th>Difference</th>
              </tr>
            </thead>
            <tbody>
              {pairs.map((pair, i) => (
                <tr key={i} className={pair.kind === 'KEPT' ? undefined : 'diff-row'}>
                  <td>
                    {pair.left ? `${pair.left.itemText ?? pair.left.matchedItemName ?? '?'} ${pair.left.qty ?? ''} ${pair.left.unit ?? ''}`.trim() : '—'}
                  </td>
                  <td>
                    {pair.right ? `${pair.right.itemName} ${pair.right.qty} ${pair.right.unit} @ ${formatInr(pair.right.rate)}` : '—'}
                  </td>
                  <td>{DIFF_LABELS[pair.kind]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">This recording has no approved bill yet, so there is nothing to compare with.</p>
      )}

      <div className="actions">
        <button
          type="button"
          disabled={!data.label || saving}
          onClick={() => void submit({ verdict: 'CORRECT' }, 'Marked correct.')}
        >
          Correct as approved
        </button>
        <button type="button" disabled={saving} onClick={startFix}>
          Fix
        </button>
        <button type="button" disabled={saving} onClick={discard}>
          Discard
        </button>
        <button type="button" disabled={saving} onClick={skip}>
          Skip
        </button>
      </div>
      {message ? <p role="status" className="muted">{message}</p> : null}

      {editing ? (
        <div className="editor">
          <h3>Fix the expected bill</h3>
          <div className="editor-head">
            <label>
              Party
              <input value={editing.party} onChange={(e) => setEditing({ ...editing, party: e.target.value })} />
            </label>
            <label>
              Payment
              <input value={editing.paymentMode} onChange={(e) => setEditing({ ...editing, paymentMode: e.target.value })} />
            </label>
          </div>
          <div className="table-wrap">
            <table aria-label="Edit lines">
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="num">Qty</th>
                  <th>Unit</th>
                  <th className="num">Rate</th>
                  <th className="num">Total</th>
                  <th>Action</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {editing.lines.map((line, i) => (
                  <tr key={i}>
                    <td>
                      <input aria-label={`Item for line ${i + 1}`} value={line.item} onChange={(e) => updateLine(i, { item: e.target.value })} />
                    </td>
                    <td>
                      <input
                        aria-label={`Qty for line ${i + 1}`}
                        className="num"
                        type="number"
                        step="any"
                        value={line.qty}
                        onChange={(e) => updateLine(i, { qty: Number(e.target.value) || 0 })}
                      />
                    </td>
                    <td>
                      <input aria-label={`Unit for line ${i + 1}`} value={line.unit} onChange={(e) => updateLine(i, { unit: e.target.value })} />
                    </td>
                    <td>
                      <input
                        aria-label={`Rate for line ${i + 1}`}
                        className="num"
                        type="number"
                        step="any"
                        value={line.rate}
                        onChange={(e) => updateLine(i, { rate: Number(e.target.value) || 0 })}
                      />
                    </td>
                    <td className="num">{formatInr(round2(line.qty * line.rate))}</td>
                    <td>
                      <select aria-label={`Action for line ${i + 1}`} value={line.action} onChange={(e) => updateLine(i, { action: e.target.value as EditLine['action'] })}>
                        <option value="ADD">ADD</option>
                        <option value="SET">SET</option>
                        <option value="REMOVE">REMOVE</option>
                      </select>
                    </td>
                    <td>
                      <button type="button" onClick={() => setEditing({ ...editing, lines: editing.lines.filter((_, j) => j !== i) })}>
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="actions">
            <button
              type="button"
              onClick={() => setEditing({ ...editing, lines: [...editing.lines, { item: '', qty: 1, unit: '', rate: 0, action: 'ADD' }] })}
            >
              Add line
            </button>
            <button type="button" disabled={saving} onClick={saveFix}>
              Save fix
            </button>
            <button type="button" disabled={saving} onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
