// Money, line maths and WhatsApp/bill text formatting.
// Moved verbatim from store/billingLogic.ts (Phase 4 refactor).
import { round2 } from '@kirana/shared';
import type { FinalizedInvoice, Shop } from '@kirana/shared';
import type { CartLine, Language } from '../../types';
import { round3 } from './ids';
import { unitWord } from './units';
import { cartLineAmount } from './cartLines';

/** Indian digit grouping for whole rupees: 1000 -> 1,000; 100000 -> 1,00,000. */
function groupIndianDigits(intPart: string): string {
  if (intPart.length <= 3) return intPart;
  const head = intPart.slice(0, -3);
  const tail = intPart.slice(-3);
  return `${head.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${tail}`;
}

/** `₹10,000`, `₹1,00,000`, `₹49.5` -> `₹49.50`. Two decimals only when there are paise. */
export function formatInrAmount(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(round2(safe));
  const whole = Math.floor(abs);
  const paise = Math.round((abs - whole) * 100);
  const wholeText = groupIndianDigits(String(whole));
  const paiseText = paise === 0 ? '' : `.${String(paise).padStart(2, '0')}`;
  return `${sign}₹${wholeText}${paiseText}`;
}

/**
 * The line's sum in one row, e.g. `2 kg × ₹5,000/kg = ₹10,000`. Quantity keeps up to three
 * decimals; the amount is the line's own amount (so a loose rupee line shows its typed total).
 */
export function lineMathText(line: CartLine, lang: Language = 'en'): string {
  const unit = unitWord(line.unit, lang);
  const qty = String(round3(line.qty));
  const rate = formatInrAmount(line.rate);
  const amount = formatInrAmount(cartLineAmount(line));
  return `${qty} ${unit} × ${rate}/${unit} = ${amount}`;
}

export function formatWhatsAppBillText(
  shop: Shop,
  invoice: FinalizedInvoice,
  language: Language,
): string {
  const header =
    language === 'hi'
      ? `*${shop.name}*\nबिल नं.: ${invoice.invoiceNumber} | दिनांक: ${invoice.invoiceDate}`
      : `*${shop.name}*\nBill No: ${invoice.invoiceNumber} | Date: ${invoice.invoiceDate}`;

  const gstLine = shop.gstin ? `GSTIN: ${shop.gstin}` : '';
  const partyLine =
    language === 'hi'
      ? `ग्राहक: ${invoice.partyName} (${invoice.paymentMode})`
      : `Customer: ${invoice.partyName} (${invoice.paymentMode})`;

  const itemLines = invoice.lines
    .map(
      (l, idx) =>
        `${idx + 1}. ${l.itemName} — ${l.qty} ${l.unit} × ₹${l.rate} = ₹${l.lineTotal.toFixed(2)}`,
    )
    .join('\n');

  const taxSummary =
    invoice.totalIgst > 0
      ? `IGST: ₹${invoice.totalIgst.toFixed(2)}`
      : invoice.totalCgst + invoice.totalSgst > 0
        ? `CGST: ₹${invoice.totalCgst.toFixed(2)} | SGST: ₹${invoice.totalSgst.toFixed(2)}`
        : '';

  const totalLine =
    language === 'hi'
      ? `*कुल राशि: ₹${invoice.grandTotal.toFixed(2)}*`
      : `*Grand Total: ₹${invoice.grandTotal.toFixed(2)}*`;

  return [header, gstLine, partyLine, '---', itemLines, '---', taxSummary, totalLine, '_Powered by Kiran_']
    .filter(Boolean)
    .join('\n');
}

/** "0:07" style timer for the recording banner. */
export function formatRecordingTime(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
