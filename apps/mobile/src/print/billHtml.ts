import type { FinalizedInvoice, Shop } from '@kirana/shared';
import { translate, type TranslationKey } from '../i18n';
import { timeLabel } from '../store/billHistory';
import type { Language } from '../types';

/**
 * Pure HTML renderer for a finalized bill. Used by expo-print on the phone, so a bill can be
 * printed or shared as PDF with no server round trip (online or offline).
 *
 * Totals are read from the invoice as computed by the server/shared engine; GST is never
 * recomputed here. Keep this file free of React Native / expo imports so it stays testable.
 */

export type BillPrintFormat = 'thermal' | 'a4';

export interface BillHtmlOptions {
  format: BillPrintFormat;
  language: Language;
}

/** Page size in points (1pt = 1/72 inch). Thermal 58mm roll ≈ 164pt wide. */
export function printPageSize(format: BillPrintFormat): { width: number; height: number } {
  return format === 'thermal' ? { width: 164, height: 1400 } : { width: 595, height: 842 };
}

const FONT_STACK =
  "'Noto Sans Devanagari', 'Kohinoor Devanagari', 'Devanagari Sangam MN', 'Nirmala UI', Mangal, 'Helvetica Neue', Arial, sans-serif";
const MONO_STACK = `'Courier New', ${FONT_STACK}`;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Indian digit grouping with exactly two decimals: 1234.5 -> "1,234.50", 123456 -> "1,23,456.00". */
export function formatMoney(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const sign = safe < 0 && Math.abs(safe) >= 0.005 ? '-' : '';
  const [intPart, decPart] = Math.abs(safe).toFixed(2).split('.');
  let grouped = intPart;
  if (intPart.length > 3) {
    const last3 = intPart.slice(-3);
    const rest = intPart.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    grouped = `${rest},${last3}`;
  }
  return `${sign}${grouped}.${decPart}`;
}

function rupees(amount: number): string {
  return `₹${formatMoney(amount)}`;
}

function formatQty(qty: number): string {
  return String(Number(qty.toFixed(3)));
}

function paymentLabel(invoice: FinalizedInvoice, t: (key: TranslationKey) => string): string {
  switch (invoice.paymentMode) {
    case 'CASH':
      return t('payCash');
    case 'UPI':
      return t('payUpi');
    case 'CREDIT':
      return t('payUdhaar');
    default:
      return invoice.paymentMode;
  }
}

const BASE_CSS = `
  * { box-sizing: border-box; }
  body { margin: 0; color: #000; background: #fff; font-family: ${FONT_STACK}; }
  .num { white-space: nowrap; text-align: right; }
  .muted { color: #444; }
  .bold { font-weight: 700; }
  .center { text-align: center; }
`;

const THERMAL_CSS = `
  @page { size: 58mm auto; margin: 0; }
  body { width: 48mm; margin: 0 auto; padding: 2mm 0; font-family: ${MONO_STACK}; font-size: 9.5pt; line-height: 1.25; }
  .shop { font-size: 12pt; font-weight: 700; }
  .small { font-size: 8pt; }
  .total { font-size: 12pt; font-weight: 700; }
  hr { border: 0; border-top: 1px dashed #000; margin: 3px 0; }
  .row { display: flex; justify-content: space-between; gap: 4px; }
  .item { word-break: break-word; }
`;

const A4_CSS = `
  @page { size: A4; margin: 12mm; }
  body { font-size: 10pt; line-height: 1.35; }
  h1 { font-size: 16pt; margin: 0; }
  .title { font-size: 13pt; font-weight: 700; letter-spacing: 0.5px; border-top: 1px solid #000; border-bottom: 1px solid #000; padding: 4px 0; margin: 10px 0; }
  .meta { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
  .meta td { vertical-align: top; padding: 2px 0; }
  table.items { width: 100%; border-collapse: collapse; }
  table.items th, table.items td { border: 1px solid #999; padding: 4px 5px; text-align: left; vertical-align: top; }
  table.items th { background: #f0f0f0; font-size: 9pt; }
  table.items td.num, table.items th.num { text-align: right; }
  .totals { width: 45%; margin-left: auto; margin-top: 10px; border-collapse: collapse; }
  .totals td { padding: 3px 5px; }
  .totals .grand td { font-size: 12pt; font-weight: 700; border-top: 1px solid #000; }
  .slabs { margin-top: 12px; }
  .footer { margin-top: 18px; text-align: center; font-size: 9pt; }
`;

interface Labels {
  t: (key: TranslationKey) => string;
  isGst: boolean;
  interstate: boolean;
}

function header(shop: Shop, invoice: FinalizedInvoice, labels: Labels, a4: boolean): string {
  const { t, isGst } = labels;
  const gstin = isGst && shop.gstin ? `${t('printGstinLabel')}: ${escapeHtml(shop.gstin)}` : '';
  const address = shop.address ? escapeHtml(shop.address) : '';
  const phone = shop.phone ? escapeHtml(shop.phone) : '';
  if (!a4) {
    return [
      `<div class="center shop">${escapeHtml(shop.name)}</div>`,
      address ? `<div class="center small">${address}</div>` : '',
      phone ? `<div class="center small">${phone}</div>` : '',
      gstin ? `<div class="center small">${gstin}</div>` : '',
    ].join('');
  }
  return [
    `<h1>${escapeHtml(shop.name)}</h1>`,
    address ? `<div class="muted">${address}</div>` : '',
    phone ? `<div class="muted">${phone}</div>` : '',
    gstin ? `<div>${gstin}</div>` : '',
    `<div class="title center">${escapeHtml(
      isGst ? t('printTaxInvoiceTitle') : t('printBillOfSupplyTitle'),
    )}</div>`,
  ].join('');
}

function thermalBody(shop: Shop, invoice: FinalizedInvoice, labels: Labels, language: Language): string {
  const { t, isGst, interstate } = labels;
  const locale = language === 'hi' ? 'hi-IN' : 'en-IN';
  const time = timeLabel(invoice.createdAt, locale);
  const parts: string[] = [header(shop, invoice, labels, false), '<hr/>'];

  parts.push(
    `<div class="row"><span>${escapeHtml(t('printBillNoLabel'))} ${escapeHtml(invoice.invoiceNumber)}</span></div>`,
    `<div class="row"><span>${escapeHtml(t('printDateLabel'))}: ${escapeHtml(invoice.invoiceDate)}${
      time ? ` ${escapeHtml(time)}` : ''
    }</span></div>`,
    `<div class="item">${escapeHtml(t('printBilledToLabel'))}: ${escapeHtml(invoice.partyName)}</div>`,
    '<hr/>',
  );

  for (const line of invoice.lines) {
    parts.push(
      `<div class="item">${escapeHtml(line.itemName)}</div>`,
      `<div class="row"><span>${formatQty(line.qty)} ${escapeHtml(line.unit)} x ${formatMoney(line.rate)}</span>` +
        `<span class="num">${formatMoney(line.lineTotal)}</span></div>`,
    );
  }
  parts.push('<hr/>');

  if (isGst) {
    parts.push(row(t('taxableValueLabel'), invoice.totalTaxableValue));
    if (interstate) {
      parts.push(row(t('igstLabel'), invoice.totalIgst));
    } else {
      parts.push(row(t('cgstLabel'), invoice.totalCgst), row(t('sgstLabel'), invoice.totalSgst));
    }
    for (const slab of invoice.gstSummary) {
      parts.push(
        `<div class="small muted">${slab.gstSlab}% · ${escapeHtml(t('taxableValueLabel'))} ${formatMoney(
          slab.taxableValue,
        )}</div>`,
      );
      if (interstate) {
        parts.push(
          `<div class="row small"><span>${escapeHtml(t('igstLabel'))} ${slab.igstRate}%</span><span class="num">${formatMoney(
            slab.igstAmount,
          )}</span></div>`,
        );
      } else {
        parts.push(
          `<div class="row small"><span>${escapeHtml(t('cgstLabel'))} ${slab.cgstRate}%</span><span class="num">${formatMoney(
            slab.cgstAmount,
          )}</span></div>`,
          `<div class="row small"><span>${escapeHtml(t('sgstLabel'))} ${slab.sgstRate}%</span><span class="num">${formatMoney(
            slab.sgstAmount,
          )}</span></div>`,
        );
      }
    }
    parts.push('<hr/>');
  }

  if (invoice.roundOff !== 0) {
    parts.push(row(t('roundOffLabel'), invoice.roundOff));
  }
  parts.push(
    `<div class="row total"><span>${escapeHtml(t('grandTotalLabel'))}</span><span class="num">${rupees(
      invoice.grandTotal,
    )}</span></div>`,
    `<div class="row"><span>${escapeHtml(t('printPaymentLabel'))}</span><span>${escapeHtml(
      paymentLabel(invoice, t),
    )}</span></div>`,
  );

  if (shop.gstMode === 'COMPOSITION') {
    parts.push(`<div class="small center muted">${escapeHtml(t('printCompositionNote'))}</div>`);
  }
  parts.push(`<hr/><div class="center">${escapeHtml(t('printThankYou'))}</div>`);
  return parts.join('');

  function row(label: string, value: number): string {
    return `<div class="row"><span>${escapeHtml(label)}</span><span class="num">${formatMoney(value)}</span></div>`;
  }
}

function a4Body(shop: Shop, invoice: FinalizedInvoice, labels: Labels, language: Language): string {
  const { t, isGst, interstate } = labels;
  const locale = language === 'hi' ? 'hi-IN' : 'en-IN';
  const time = timeLabel(invoice.createdAt, locale);
  const parts: string[] = [header(shop, invoice, labels, true)];

  const buyerGstin =
    isGst && invoice.partyGstin ? `<div>${escapeHtml(t('printGstinLabel'))}: ${escapeHtml(invoice.partyGstin)}</div>` : '';
  parts.push(
    `<table class="meta"><tr>` +
      `<td><div class="bold">${escapeHtml(t('printBilledToLabel'))}</div><div>${escapeHtml(invoice.partyName)}</div>${buyerGstin}</td>` +
      `<td class="num"><div>${escapeHtml(t('printBillNoLabel'))}: <b>${escapeHtml(invoice.invoiceNumber)}</b></div>` +
      `<div>${escapeHtml(t('printDateLabel'))}: ${escapeHtml(invoice.invoiceDate)}${time ? ` ${escapeHtml(time)}` : ''}</div>` +
      `<div>${escapeHtml(t('printPaymentLabel'))}: ${escapeHtml(paymentLabel(invoice, t))}</div></td>` +
      `</tr></table>`,
  );

  const head = isGst
    ? [
        `<th>#</th>`,
        `<th>${escapeHtml(t('printItemLabel'))}</th>`,
        `<th>${escapeHtml(t('printHsnLabel'))}</th>`,
        `<th class="num">${escapeHtml(t('printQtyLabel'))}</th>`,
        `<th class="num">${escapeHtml(t('printRateLabel'))}</th>`,
        `<th class="num">${escapeHtml(t('taxableValueLabel'))}</th>`,
        `<th class="num">${escapeHtml(t('printGstPctLabel'))}</th>`,
        `<th class="num">${escapeHtml(t('printTaxLabel'))}</th>`,
        `<th class="num">${escapeHtml(t('printAmountLabel'))}</th>`,
      ]
    : [
        `<th>#</th>`,
        `<th>${escapeHtml(t('printItemLabel'))}</th>`,
        `<th class="num">${escapeHtml(t('printQtyLabel'))}</th>`,
        `<th class="num">${escapeHtml(t('printRateLabel'))}</th>`,
        `<th class="num">${escapeHtml(t('printAmountLabel'))}</th>`,
      ];

  const bodyRows = invoice.lines.map((line, idx) => {
    const cells = isGst
      ? [
          `<td>${idx + 1}</td>`,
          `<td>${escapeHtml(line.itemName)}</td>`,
          `<td>${escapeHtml(line.hsnCode ?? '')}</td>`,
          `<td class="num">${formatQty(line.qty)} ${escapeHtml(line.unit)}</td>`,
          `<td class="num">${formatMoney(line.rate)}</td>`,
          `<td class="num">${formatMoney(line.taxableValue)}</td>`,
          `<td class="num">${line.gstSlab}%</td>`,
          `<td class="num">${formatMoney(line.cgstAmount + line.sgstAmount + line.igstAmount)}</td>`,
          `<td class="num">${formatMoney(line.lineTotal)}</td>`,
        ]
      : [
          `<td>${idx + 1}</td>`,
          `<td>${escapeHtml(line.itemName)}</td>`,
          `<td class="num">${formatQty(line.qty)} ${escapeHtml(line.unit)}</td>`,
          `<td class="num">${formatMoney(line.rate)}</td>`,
          `<td class="num">${formatMoney(line.lineTotal)}</td>`,
        ];
    return `<tr>${cells.join('')}</tr>`;
  });

  parts.push(
    `<table class="items"><thead><tr>${head.join('')}</tr></thead><tbody>${bodyRows.join('')}</tbody></table>`,
  );

  const totalRow = (label: string, value: number) =>
    `<tr><td>${escapeHtml(label)}</td><td class="num">${formatMoney(value)}</td></tr>`;
  const totals: string[] = [];
  if (isGst) {
    totals.push(totalRow(t('taxableValueLabel'), invoice.totalTaxableValue));
    if (interstate) {
      totals.push(totalRow(t('igstLabel'), invoice.totalIgst));
    } else {
      totals.push(totalRow(t('cgstLabel'), invoice.totalCgst), totalRow(t('sgstLabel'), invoice.totalSgst));
    }
  }
  if (invoice.roundOff !== 0) totals.push(totalRow(t('roundOffLabel'), invoice.roundOff));
  totals.push(
    `<tr class="grand"><td>${escapeHtml(t('grandTotalLabel'))}</td><td class="num">${rupees(invoice.grandTotal)}</td></tr>`,
  );
  parts.push(`<table class="totals">${totals.join('')}</table>`);

  if (isGst && invoice.gstSummary.length > 0) {
    const slabHead = interstate
      ? `<th class="num">${escapeHtml(t('igstLabel'))}</th>`
      : `<th class="num">${escapeHtml(t('cgstLabel'))}</th><th class="num">${escapeHtml(t('sgstLabel'))}</th>`;
    const slabRows = invoice.gstSummary
      .map((s) => {
        const tax = interstate
          ? `<td class="num">${formatMoney(s.igstAmount)}</td>`
          : `<td class="num">${formatMoney(s.cgstAmount)}</td><td class="num">${formatMoney(s.sgstAmount)}</td>`;
        return `<tr><td>${s.gstSlab}%</td><td class="num">${formatMoney(s.taxableValue)}</td>${tax}<td class="num">${formatMoney(
          s.totalTax,
        )}</td></tr>`;
      })
      .join('');
    parts.push(
      `<div class="slabs"><div class="bold">${escapeHtml(t('printTaxSummaryLabel'))}</div>` +
        `<table class="items"><thead><tr><th>${escapeHtml(t('printGstPctLabel'))}</th>` +
        `<th class="num">${escapeHtml(t('taxableValueLabel'))}</th>${slabHead}` +
        `<th class="num">${escapeHtml(t('printTaxLabel'))}</th></tr></thead><tbody>${slabRows}</tbody></table></div>`,
    );
  }

  if (shop.gstMode === 'COMPOSITION') {
    parts.push(`<div class="muted">${escapeHtml(t('printCompositionNote'))}</div>`);
  }
  parts.push(`<div class="footer">${escapeHtml(t('printThankYou'))}</div>`);
  return parts.join('');
}

/** Full standalone HTML document for one finalized bill. */
export function billHtml(shop: Shop, invoice: FinalizedInvoice, options: BillHtmlOptions): string {
  const { format, language } = options;
  const t = (key: TranslationKey) => translate(language, key);
  const labels: Labels = {
    t,
    isGst: shop.gstMode === 'REGULAR',
    interstate: invoice.totalIgst > 0,
  };
  const body =
    format === 'thermal'
      ? thermalBody(shop, invoice, labels, language)
      : a4Body(shop, invoice, labels, language);
  const css = format === 'thermal' ? THERMAL_CSS : A4_CSS;
  const title = escapeHtml(`${shop.name} ${invoice.invoiceNumber}`);
  return `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${BASE_CSS}${css}</style>
</head>
<body class="${format}">
${body}
</body>
</html>`;
}
