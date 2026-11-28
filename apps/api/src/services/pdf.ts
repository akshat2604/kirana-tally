import PDFDocument from 'pdfkit';
import {
  fromPaise,
  getStateNameFromCode,
  round2,
  toPaise,
  type DraftBill,
  type FinalizedInvoice,
  type KachaBillResult,
  type Shop,
} from '@kirana/shared';

type PdfDoc = InstanceType<typeof PDFDocument>;

// 80mm thermal paper width in PDF points (80 / 25.4 * 72 = 226.77pt)
const THERMAL_WIDTH_PT = 226.77;
const THERMAL_MARGIN_PT = 10;
const A4_MARGIN_PT = 36;

// ---------------------------------------------------------------------------
// Formatting & Indian Numbering Helpers
// ---------------------------------------------------------------------------

/**
 * Sanitizes text for built-in PDFKit standard fonts (WinAnsi encoding),
 * replacing `₹` (unsupported in Helvetica WinAnsi) with `Rs.` and normalizing dashes/quotes.
 */
function pdfSafeText(value: string): string {
  return value
    .replace(/₹/g, 'Rs.')
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '')
    .trim();
}

/**
 * Formats a number using the Indian grouping system (e.g. `123456.5` -> `"1,23,456.50"`).
 */
export function formatIndianNumber(amount: number, decimals = 2): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const negative = safe < 0;
  const fixed = Math.abs(safe).toFixed(decimals);
  const [intPart, fracPart] = fixed.split('.');

  let grouped = intPart;
  if (intPart.length > 3) {
    const lastThree = intPart.slice(-3);
    const rest = intPart.slice(0, -3);
    const restGrouped = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
    grouped = `${restGrouped},${lastThree}`;
  }

  const sign = negative ? '-' : '';
  return fracPart !== undefined ? `${sign}${grouped}.${fracPart}` : `${sign}${grouped}`;
}

export function formatIndianCurrency(amount: number): string {
  return `Rs. ${formatIndianNumber(amount, 2)}`;
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
] as const;

const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
] as const;

function twoDigitsToWords(n: number): string {
  if (n === 0) return '';
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10);
  const o = n % 10;
  return o > 0 ? `${TENS[t]} ${ONES[o]}` : TENS[t];
}

function threeDigitsToWords(n: number): string {
  if (n === 0) return '';
  const h = Math.floor(n / 100);
  const rem = n % 100;
  const parts: string[] = [];
  if (h > 0) parts.push(`${ONES[h]} Hundred`);
  if (rem > 0) parts.push(twoDigitsToWords(rem));
  return parts.join(' ');
}

function integerToIndianWords(n: number): string {
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  let rem = Math.floor(n);

  const crores = Math.floor(rem / 10_000_000);
  if (crores > 0) {
    // Recursively handle >= 100 crore cleanly
    parts.push(`${integerToIndianWords(crores)} Crore`);
    rem %= 10_000_000;
  }

  const lakhs = Math.floor(rem / 100_000);
  if (lakhs > 0) {
    parts.push(`${twoDigitsToWords(lakhs)} Lakh`);
    rem %= 100_000;
  }

  const thousands = Math.floor(rem / 1_000);
  if (thousands > 0) {
    parts.push(`${twoDigitsToWords(thousands)} Thousand`);
    rem %= 1_000;
  }

  if (rem > 0) {
    parts.push(threeDigitsToWords(rem));
  }

  return parts.join(' ');
}

/**
 * Converts a rupee amount to formal Indian English invoice words
 * (e.g. `1950` -> `"Rupees One Thousand Nine Hundred Fifty Only"`,
 * `452.50` -> `"Rupees Four Hundred Fifty Two and Fifty Paise Only"`).
 */
export function numberToIndianWords(amount: number): string {
  if (!Number.isFinite(amount)) {
    throw new RangeError(`Amount must be finite, received: ${amount}`);
  }
  const totalPaise = toPaise(amount);
  const negative = totalPaise < 0;
  const absPaise = Math.abs(totalPaise);
  const rupees = Math.floor(absPaise / 100);
  const paise = absPaise % 100;

  const prefix = negative ? 'Minus ' : '';
  const rupeeWords = integerToIndianWords(rupees);

  if (paise === 0) {
    return `${prefix}Rupees ${rupeeWords} Only`;
  }
  const paiseWords = twoDigitsToWords(paise);
  if (rupees === 0) {
    return `${prefix}${paiseWords} Paise Only`;
  }
  return `${prefix}Rupees ${rupeeWords} and ${paiseWords} Paise Only`;
}

function formatQtyDisplay(qty: number): string {
  if (Number.isInteger(qty)) return String(qty);
  return String(Number(qty.toFixed(3)));
}

function renderPdfToBuffer(doc: PdfDoc): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer | Uint8Array) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', (err: Error) => reject(err));
    doc.end();
  });
}

function drawDashedRule(doc: PdfDoc, x1: number, x2: number, y: number): void {
  doc
    .save()
    .lineWidth(0.5)
    .dash(2, { space: 2 })
    .moveTo(x1, y)
    .lineTo(x2, y)
    .stroke('#666666')
    .undash()
    .restore();
}

function drawSolidRule(
  doc: PdfDoc,
  x1: number,
  x2: number,
  y: number,
  width = 0.6,
  color = '#222222',
): void {
  doc.save().lineWidth(width).moveTo(x1, y).lineTo(x2, y).stroke(color).restore();
}

function getInvoiceTitle(shop: Shop, invoice: FinalizedInvoice): string {
  if (invoice.voucherType === 'PURCHASE') {
    return 'PURCHASE VOUCHER';
  }
  return shop.gstMode === 'REGULAR' ? 'TAX INVOICE' : 'BILL OF SUPPLY';
}

// ---------------------------------------------------------------------------
// 1. Compact 80mm Thermal Receipt PDF (WhatsApp & Counter Print)
// ---------------------------------------------------------------------------

export async function generateThermalReceiptPdf(
  shop: Shop,
  invoice: FinalizedInvoice,
): Promise<Buffer> {
  const usableWidth = THERMAL_WIDTH_PT - THERMAL_MARGIN_PT * 2;
  const estimatedHeight = Math.max(
    360,
    240 +
      invoice.lines.length * 30 +
      invoice.gstSummary.length * 16 +
      (invoice.narration ? 24 : 0) +
      90,
  );

  const doc = new PDFDocument({
    size: [THERMAL_WIDTH_PT, estimatedHeight],
    margins: {
      top: THERMAL_MARGIN_PT,
      bottom: THERMAL_MARGIN_PT,
      left: THERMAL_MARGIN_PT,
      right: THERMAL_MARGIN_PT,
    },
    info: {
      Title: `${getInvoiceTitle(shop, invoice)} ${invoice.invoiceNumber}`,
      Author: pdfSafeText(shop.name),
      Creator: 'Kiran Billing & Tally Bridge',
    },
  });

  const left = THERMAL_MARGIN_PT;
  const right = THERMAL_WIDTH_PT - THERMAL_MARGIN_PT;

  // Shop header
  doc
    .font('Helvetica-Bold')
    .fontSize(11)
    .fillColor('#111111')
    .text(pdfSafeText(shop.name), left, doc.y, {
      width: usableWidth,
      align: 'center',
    });

  doc.font('Helvetica').fontSize(7.5).fillColor('#333333');
  if (shop.address) {
    doc.text(pdfSafeText(shop.address), left, doc.y + 1, {
      width: usableWidth,
      align: 'center',
    });
  }
  doc.text(`Ph: ${pdfSafeText(shop.phone)}`, left, doc.y + 1, {
    width: usableWidth,
    align: 'center',
  });
  if (shop.gstin) {
    doc.text(`GSTIN: ${pdfSafeText(shop.gstin)}`, left, doc.y + 1, {
      width: usableWidth,
      align: 'center',
    });
  }
  doc.text(
    `State: ${pdfSafeText(shop.stateName)} (${shop.stateCode})`,
    left,
    doc.y + 1,
    { width: usableWidth, align: 'center' },
  );

  doc.moveDown(0.35);
  doc
    .font('Helvetica-Bold')
    .fontSize(8.5)
    .fillColor('#111111')
    .text(getInvoiceTitle(shop, invoice), left, doc.y, {
      width: usableWidth,
      align: 'center',
    });

  if (shop.gstMode === 'COMPOSITION' && invoice.voucherType === 'SALES') {
    doc
      .font('Helvetica')
      .fontSize(6.5)
      .fillColor('#555555')
      .text('Composition Taxable Person', left, doc.y + 1, {
        width: usableWidth,
        align: 'center',
      });
  }

  let y = doc.y + 5;
  drawDashedRule(doc, left, right, y);
  y += 5;

  // Metadata
  doc.font('Helvetica').fontSize(7.5).fillColor('#111111');
  const writeMetaRow = (label: string, val: string) => {
    doc.font('Helvetica-Bold').text(label, left, y, { width: 52 });
    doc.font('Helvetica').text(pdfSafeText(val), left + 52, y, {
      width: usableWidth - 52,
      align: 'right',
    });
    y = Math.max(doc.y, y + 10);
  };

  writeMetaRow('Bill No:', invoice.invoiceNumber);
  writeMetaRow('Date:', invoice.invoiceDate);
  writeMetaRow('Party:', invoice.partyName);
  if (invoice.partyGstin) {
    writeMetaRow('Party GST:', invoice.partyGstin);
  }
  writeMetaRow('Payment:', invoice.paymentMode);

  y += 3;
  drawDashedRule(doc, left, right, y);
  y += 5;

  // Column header
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#111111');
  doc.text('Item / Qty x Rate', left, y, { width: usableWidth - 58 });
  doc.text('Amount', left + usableWidth - 58, y, { width: 58, align: 'right' });
  y = doc.y + 3;
  drawSolidRule(doc, left, right, y, 0.4, '#888888');
  y += 4;

  // Line items
  for (let i = 0; i < invoice.lines.length; i++) {
    const line = invoice.lines[i];
    const itemLabel = `${i + 1}. ${pdfSafeText(line.itemName)}`;
    doc
      .font('Helvetica-Bold')
      .fontSize(7.5)
      .fillColor('#111111')
      .text(itemLabel, left, y, { width: usableWidth });
    y = doc.y + 1;

    const packInfo =
      line.conversionFactor && line.conversionFactor !== 1 && line.baseQty && line.baseUnit
        ? ` (${formatQtyDisplay(line.baseQty)} ${pdfSafeText(line.baseUnit)})`
        : '';
    const detail = `   ${formatQtyDisplay(line.qty)} ${pdfSafeText(line.unit)}${packInfo} x ${formatIndianNumber(line.rate)}`;
    const taxTag =
      shop.gstMode === 'REGULAR' && line.gstSlab > 0 ? ` [${line.gstSlab}%]` : '';

    doc
      .font('Helvetica')
      .fontSize(7)
      .fillColor('#333333')
      .text(`${detail}${taxTag}`, left, y, { width: usableWidth - 62 });
    const afterLeftY = doc.y;

    doc
      .font('Helvetica-Bold')
      .fontSize(7.5)
      .fillColor('#111111')
      .text(formatIndianNumber(line.lineTotal), left + usableWidth - 62, y, {
        width: 62,
        align: 'right',
      });

    y = Math.max(afterLeftY, doc.y) + 4;
  }

  drawDashedRule(doc, left, right, y);
  y += 5;

  // Totals & GST Summary
  const writeSummaryRow = (label: string, val: string, bold = false, fontSize = 7.5) => {
    doc
      .font(bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(fontSize)
      .fillColor('#111111');
    doc.text(label, left, y, { width: usableWidth - 78 });
    doc.text(val, left + usableWidth - 78, y, { width: 78, align: 'right' });
    y = Math.max(doc.y, y + fontSize + 3);
  };

  const totalTax = round2(invoice.totalCgst + invoice.totalSgst + invoice.totalIgst);
  if (shop.gstMode === 'REGULAR' && totalTax > 0) {
    writeSummaryRow('Taxable Value', formatIndianCurrency(invoice.totalTaxableValue));
    if (invoice.totalIgst > 0) {
      writeSummaryRow('IGST', formatIndianCurrency(invoice.totalIgst));
    } else {
      writeSummaryRow('CGST', formatIndianCurrency(invoice.totalCgst));
      writeSummaryRow('SGST', formatIndianCurrency(invoice.totalSgst));
    }
  } else {
    writeSummaryRow('Subtotal', formatIndianCurrency(invoice.totalTaxableValue));
  }

  if (invoice.roundOff !== 0) {
    const sign = invoice.roundOff > 0 ? '+' : '';
    writeSummaryRow('Round Off', `${sign}${formatIndianNumber(invoice.roundOff)}`);
  }

  y += 2;
  drawSolidRule(doc, left, right, y, 0.8, '#111111');
  y += 5;
  writeSummaryRow('GRAND TOTAL', formatIndianCurrency(invoice.grandTotal), true, 9.5);
  y += 2;
  drawSolidRule(doc, left, right, y, 0.8, '#111111');
  y += 6;

  // GST Slab Compact Breakup (if Regular GST)
  if (shop.gstMode === 'REGULAR' && invoice.gstSummary.length > 0 && totalTax > 0) {
    doc
      .font('Helvetica-Bold')
      .fontSize(6.5)
      .fillColor('#444444')
      .text('GST Breakup:', left, y, { width: usableWidth });
    y = doc.y + 1;
    doc.font('Helvetica').fontSize(6.5).fillColor('#444444');
    for (const slab of invoice.gstSummary) {
      if (slab.gstSlab === 0) continue;
      const taxDetail =
        slab.igstAmount > 0
          ? `IGST ${slab.igstRate}%: ${formatIndianNumber(slab.igstAmount)}`
          : `CGST ${slab.cgstRate}%: ${formatIndianNumber(slab.cgstAmount)} | SGST ${slab.sgstRate}%: ${formatIndianNumber(slab.sgstAmount)}`;
      doc.text(
        `${slab.gstSlab}% on ${formatIndianNumber(slab.taxableValue)} -> ${taxDetail}`,
        left,
        y,
        { width: usableWidth },
      );
      y = doc.y + 1;
    }
    y += 4;
  }

  if (invoice.narration) {
    doc
      .font('Helvetica')
      .fontSize(6.5)
      .fillColor('#444444')
      .text(`Note: ${pdfSafeText(invoice.narration)}`, left, y, {
        width: usableWidth,
      });
    y = doc.y + 4;
  }

  drawDashedRule(doc, left, right, y);
  y += 6;

  doc
    .font('Helvetica')
    .fontSize(7)
    .fillColor('#333333')
    .text('Thank you! Visit again.', left, y, { width: usableWidth, align: 'center' });
  doc
    .font('Helvetica-Bold')
    .fontSize(7)
    .fillColor('#555555')
    .text('Powered by Kiran', left, doc.y + 2, { width: usableWidth, align: 'center' });

  return renderPdfToBuffer(doc);
}

// ---------------------------------------------------------------------------
// 2. Formal A4 Indian GST Tax Invoice / Bill of Supply PDF
// ---------------------------------------------------------------------------

export async function generateA4GstInvoicePdf(
  shop: Shop,
  invoice: FinalizedInvoice,
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: A4_MARGIN_PT,
    info: {
      Title: `${getInvoiceTitle(shop, invoice)} ${invoice.invoiceNumber}`,
      Author: pdfSafeText(shop.name),
      Creator: 'Kiran Billing & Tally Bridge',
    },
  });

  const pageWidth = doc.page.width; // 595.28
  const pageHeight = doc.page.height; // 841.89
  const left = A4_MARGIN_PT;
  const right = pageWidth - A4_MARGIN_PT;
  const usableWidth = right - left; // ~523.28

  const isRegularGst = shop.gstMode === 'REGULAR';
  const partyStateCode = invoice.partyStateCode ?? shop.stateCode;
  const partyStateName = getStateNameFromCode(partyStateCode) ?? shop.stateName;
  const isInterState =
    invoice.totalIgst > 0 || partyStateCode !== shop.stateCode;

  // Title Banner
  let y = A4_MARGIN_PT;
  doc
    .save()
    .rect(left, y, usableWidth, isRegularGst ? 26 : 36)
    .fill('#1B365D')
    .restore();

  doc
    .font('Helvetica-Bold')
    .fontSize(14)
    .fillColor('#FFFFFF')
    .text(getInvoiceTitle(shop, invoice), left, y + 6, {
      width: usableWidth,
      align: 'center',
    });

  if (!isRegularGst && invoice.voucherType === 'SALES') {
    const subtitle =
      shop.gstMode === 'COMPOSITION'
        ? 'Composition Taxable Person - Not eligible to collect tax on supplies'
        : 'Unregistered / Non-GST Dealer - Bill of Supply';
    doc
      .font('Helvetica')
      .fontSize(7.5)
      .fillColor('#E0E8F5')
      .text(subtitle, left, y + 23, { width: usableWidth, align: 'center' });
  }

  y += isRegularGst ? 30 : 40;

  // Two-column Seller & Invoice Details Box
  const splitX = left + usableWidth * 0.56;
  const headerBoxHeight = 76;
  doc
    .save()
    .lineWidth(0.7)
    .rect(left, y, usableWidth, headerBoxHeight)
    .stroke('#444444')
    .moveTo(splitX, y)
    .lineTo(splitX, y + headerBoxHeight)
    .stroke('#444444')
    .restore();

  // Seller (Left)
  doc
    .font('Helvetica-Bold')
    .fontSize(11)
    .fillColor('#111111')
    .text(pdfSafeText(shop.name), left + 8, y + 6, {
      width: splitX - left - 16,
    });

  doc.font('Helvetica').fontSize(8.5).fillColor('#222222');
  let leftY = doc.y + 2;
  if (shop.address) {
    doc.text(pdfSafeText(shop.address), left + 8, leftY, {
      width: splitX - left - 16,
    });
    leftY = doc.y + 1;
  }
  doc.text(`Phone: ${pdfSafeText(shop.phone)}`, left + 8, leftY, {
    width: splitX - left - 16,
  });
  leftY = doc.y + 1;
  doc.text(
    `GSTIN: ${shop.gstin ? pdfSafeText(shop.gstin) : 'Unregistered'}`,
    left + 8,
    leftY,
    { width: splitX - left - 16 },
  );
  leftY = doc.y + 1;
  doc.text(
    `State: ${pdfSafeText(shop.stateName)} (Code: ${shop.stateCode})`,
    left + 8,
    leftY,
    { width: splitX - left - 16 },
  );

  // Invoice Meta (Right)
  const rightColW = right - splitX - 16;
  let rightY = y + 7;
  const writeInvMeta = (label: string, val: string) => {
    doc
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .fillColor('#333333')
      .text(label, splitX + 8, rightY, { width: 82 });
    doc
      .font('Helvetica')
      .fontSize(8.5)
      .fillColor('#111111')
      .text(pdfSafeText(val), splitX + 90, rightY, {
        width: rightColW - 82,
        align: 'right',
      });
    rightY += 13;
  };
  writeInvMeta('Invoice No:', invoice.invoiceNumber);
  writeInvMeta('Invoice Date:', invoice.invoiceDate);
  writeInvMeta('Financial Year:', `FY ${invoice.financialYear}`);
  writeInvMeta('Payment Mode:', invoice.paymentMode);
  writeInvMeta(
    'Channel:',
    invoice.channel === 'WHATSAPP_BOT' ? 'WhatsApp Bot' : 'Counter App',
  );

  y += headerBoxHeight;

  // Buyer / Party Box
  const partyBoxHeight = 46;
  doc
    .save()
    .lineWidth(0.7)
    .rect(left, y, usableWidth, partyBoxHeight)
    .stroke('#444444')
    .restore();

  doc
    .font('Helvetica-Bold')
    .fontSize(8.5)
    .fillColor('#333333')
    .text(
      invoice.voucherType === 'PURCHASE' ? 'Supplier / Party:' : 'Bill To / Party:',
      left + 8,
      y + 6,
      { width: 90 },
    );
  doc
    .font('Helvetica-Bold')
    .fontSize(9.5)
    .fillColor('#111111')
    .text(pdfSafeText(invoice.partyName), left + 98, y + 6, {
      width: splitX - left - 104,
    });

  doc
    .font('Helvetica')
    .fontSize(8.5)
    .fillColor('#222222')
    .text(
      `GSTIN: ${invoice.partyGstin ? pdfSafeText(invoice.partyGstin) : 'Unregistered / Consumer'}`,
      left + 8,
      y + 23,
      { width: splitX - left - 16 },
    );

  doc
    .font('Helvetica')
    .fontSize(8.5)
    .fillColor('#222222')
    .text(
      `Place of Supply: ${pdfSafeText(partyStateName)} (${partyStateCode})`,
      splitX + 8,
      y + 8,
      { width: rightColW },
    );
  doc.text(
    `Supply Type: ${
      !isRegularGst
        ? 'Non-Taxable / Bill of Supply'
        : isInterState
          ? 'Inter-State (IGST)'
          : 'Intra-State (CGST + SGST)'
    }`,
    splitX + 8,
    y + 23,
    { width: rightColW },
  );

  y += partyBoxHeight + 10;

  // Itemized Table
  interface TableCol {
    label: string;
    width: number;
    align: 'left' | 'right' | 'center';
  }
  const cols: TableCol[] = [
    { label: '#', width: 20, align: 'center' },
    { label: 'Item Description', width: 153, align: 'left' },
    { label: 'HSN', width: 48, align: 'center' },
    { label: 'Qty', width: 36, align: 'right' },
    { label: 'Unit', width: 32, align: 'center' },
    { label: 'Rate', width: 48, align: 'right' },
    { label: 'Taxable', width: 54, align: 'right' },
    { label: 'GST%', width: 32, align: 'right' },
    { label: 'Tax', width: 46, align: 'right' },
    { label: 'Total', width: 54, align: 'right' },
  ];

  const drawItemTableHeader = (startY: number): number => {
    const headerH = 20;
    doc.save().rect(left, startY, usableWidth, headerH).fill('#EEF2F7').restore();
    doc
      .save()
      .lineWidth(0.6)
      .rect(left, startY, usableWidth, headerH)
      .stroke('#444444')
      .restore();

    let cx = left;
    doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#1B365D');
    for (const col of cols) {
      doc.text(col.label, cx + 2, startY + 6, {
        width: col.width - 4,
        align: col.align,
      });
      cx += col.width;
    }
    return startY + headerH;
  };

  y = drawItemTableHeader(y);

  for (let i = 0; i < invoice.lines.length; i++) {
    const line = invoice.lines[i];
    const packNote =
      line.conversionFactor && line.conversionFactor !== 1 && line.baseQty && line.baseUnit
        ? ` (${formatQtyDisplay(line.baseQty)} ${pdfSafeText(line.baseUnit)})`
        : '';
    const descText = `${pdfSafeText(line.itemName)}${packNote}`;
    doc.font('Helvetica').fontSize(8);
    const descHeight = doc.heightOfString(descText, { width: cols[1].width - 4 });
    const rowH = Math.max(18, descHeight + 8);

    if (y + rowH > pageHeight - 130) {
      doc.addPage();
      y = A4_MARGIN_PT;
      y = drawItemTableHeader(y);
    }

    doc
      .save()
      .lineWidth(0.4)
      .rect(left, y, usableWidth, rowH)
      .stroke('#CCCCCC')
      .restore();

    const lineTax = round2(line.cgstAmount + line.sgstAmount + line.igstAmount);
    const cells = [
      String(i + 1),
      descText,
      pdfSafeText(line.hsnCode ?? '-'),
      formatQtyDisplay(line.qty),
      pdfSafeText(line.unit),
      formatIndianNumber(line.rate),
      formatIndianNumber(line.taxableValue),
      `${line.gstSlab}%`,
      formatIndianNumber(lineTax),
      formatIndianNumber(line.lineTotal),
    ];

    let cx = left;
    doc.font('Helvetica').fontSize(8).fillColor('#111111');
    for (let c = 0; c < cols.length; c++) {
      doc.text(cells[c], cx + 2, y + 4, {
        width: cols[c].width - 4,
        align: cols[c].align,
      });
      cx += cols[c].width;
    }
    y += rowH;
  }

  y += 10;

  // Ensure space for totals + HSN + signature
  if (y > pageHeight - 230) {
    doc.addPage();
    y = A4_MARGIN_PT;
  }

  // Two-column Totals & Amount in Words Block
  const totalsSplitX = left + usableWidth * 0.57;
  const totalsStartY = y;

  // Left: Amount in words & narration
  const words = numberToIndianWords(invoice.grandTotal);
  doc
    .font('Helvetica-Bold')
    .fontSize(8)
    .fillColor('#333333')
    .text('Amount Chargeable (in words):', left + 6, y + 6, {
      width: totalsSplitX - left - 12,
    });
  doc
    .font('Helvetica-Bold')
    .fontSize(9)
    .fillColor('#111111')
    .text(words, left + 6, doc.y + 3, {
      width: totalsSplitX - left - 12,
    });
  if (invoice.narration) {
    doc
      .font('Helvetica')
      .fontSize(8)
      .fillColor('#444444')
      .text(`Narration: ${pdfSafeText(invoice.narration)}`, left + 6, doc.y + 6, {
        width: totalsSplitX - left - 12,
      });
  }
  const leftEndY = doc.y + 8;

  // Right: Totals summary
  let rY = totalsStartY + 6;
  const rightBoxW = right - totalsSplitX - 12;
  const writeTotalLine = (label: string, val: string, bold = false, size = 8.5) => {
    doc
      .font(bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(size)
      .fillColor('#111111');
    doc.text(label, totalsSplitX + 6, rY, { width: rightBoxW - 92 });
    doc.text(val, totalsSplitX + 6 + rightBoxW - 92, rY, {
      width: 92,
      align: 'right',
    });
    rY += size + 5;
  };

  writeTotalLine('Total Taxable Value', formatIndianCurrency(invoice.totalTaxableValue));
  if (isRegularGst) {
    if (isInterState) {
      writeTotalLine('IGST', formatIndianCurrency(invoice.totalIgst));
    } else {
      writeTotalLine('CGST', formatIndianCurrency(invoice.totalCgst));
      writeTotalLine('SGST', formatIndianCurrency(invoice.totalSgst));
    }
  }
  if (invoice.roundOff !== 0) {
    const sign = invoice.roundOff > 0 ? '+' : '';
    writeTotalLine('Round Off', `${sign}${formatIndianNumber(invoice.roundOff)}`);
  }
  drawSolidRule(doc, totalsSplitX + 4, right - 4, rY - 2, 0.6, '#333333');
  rY += 3;
  writeTotalLine('Grand Total', formatIndianCurrency(invoice.grandTotal), true, 10);

  const totalsBoxH = Math.max(leftEndY - totalsStartY, rY - totalsStartY + 4);
  doc
    .save()
    .lineWidth(0.7)
    .rect(left, totalsStartY, usableWidth, totalsBoxH)
    .stroke('#444444')
    .moveTo(totalsSplitX, totalsStartY)
    .lineTo(totalsSplitX, totalsStartY + totalsBoxH)
    .stroke('#444444')
    .restore();

  y = totalsStartY + totalsBoxH + 12;

  // HSN / SAC Summary Table
  if (invoice.hsnSummary.length > 0) {
    if (y + 50 + invoice.hsnSummary.length * 18 > pageHeight - 95) {
      doc.addPage();
      y = A4_MARGIN_PT;
    }

    doc
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .fillColor('#1B365D')
      .text('HSN / SAC Tax Summary', left, y);
    y = doc.y + 4;

    const hsnCols: TableCol[] = [
      { label: 'HSN/SAC', width: 64, align: 'left' },
      { label: 'Unit', width: 38, align: 'center' },
      { label: 'Qty', width: 42, align: 'right' },
      { label: 'Taxable Val', width: 68, align: 'right' },
      { label: 'GST%', width: 36, align: 'right' },
      { label: 'CGST', width: 52, align: 'right' },
      { label: 'SGST', width: 52, align: 'right' },
      { label: 'IGST', width: 52, align: 'right' },
      { label: 'Total Tax', width: 57, align: 'right' },
      { label: 'Total Val', width: 62, align: 'right' },
    ];

    doc.save().rect(left, y, usableWidth, 18).fill('#EEF2F7').restore();
    doc.save().lineWidth(0.6).rect(left, y, usableWidth, 18).stroke('#444444').restore();
    let hx = left;
    doc.font('Helvetica-Bold').fontSize(7.2).fillColor('#1B365D');
    for (const col of hsnCols) {
      doc.text(col.label, hx + 2, y + 5, { width: col.width - 4, align: col.align });
      hx += col.width;
    }
    y += 18;

    doc.font('Helvetica').fontSize(7.5).fillColor('#111111');
    for (const row of invoice.hsnSummary) {
      doc.save().lineWidth(0.4).rect(left, y, usableWidth, 17).stroke('#CCCCCC').restore();
      const cells = [
        pdfSafeText(row.hsnCode),
        pdfSafeText(row.unit),
        formatQtyDisplay(row.totalQty),
        formatIndianNumber(row.taxableValue),
        `${row.gstSlab}%`,
        formatIndianNumber(row.cgstAmount),
        formatIndianNumber(row.sgstAmount),
        formatIndianNumber(row.igstAmount),
        formatIndianNumber(row.totalTax),
        formatIndianNumber(row.totalValue),
      ];
      hx = left;
      for (let c = 0; c < hsnCols.length; c++) {
        doc.text(cells[c], hx + 2, y + 4, {
          width: hsnCols[c].width - 4,
          align: hsnCols[c].align,
        });
        hx += hsnCols[c].width;
      }
      y += 17;
    }
    y += 12;
  }

  // Declaration & Signatory Footer
  if (y + 72 > pageHeight - A4_MARGIN_PT) {
    doc.addPage();
    y = A4_MARGIN_PT;
  }

  const footerH = 62;
  doc
    .save()
    .lineWidth(0.7)
    .rect(left, y, usableWidth, footerH)
    .stroke('#444444')
    .moveTo(totalsSplitX, y)
    .lineTo(totalsSplitX, y + footerH)
    .stroke('#444444')
    .restore();

  doc
    .font('Helvetica-Bold')
    .fontSize(7.5)
    .fillColor('#333333')
    .text('Declaration:', left + 6, y + 6);
  doc
    .font('Helvetica')
    .fontSize(7)
    .fillColor('#444444')
    .text(
      'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct. Subject to local jurisdiction.',
      left + 6,
      doc.y + 2,
      { width: totalsSplitX - left - 14 },
    );

  doc
    .font('Helvetica-Bold')
    .fontSize(8)
    .fillColor('#111111')
    .text(`For ${pdfSafeText(shop.name)}`, totalsSplitX + 6, y + 6, {
      width: right - totalsSplitX - 12,
      align: 'right',
    });
  doc
    .font('Helvetica')
    .fontSize(7.5)
    .fillColor('#444444')
    .text('Authorized Signatory', totalsSplitX + 6, y + footerH - 16, {
      width: right - totalsSplitX - 12,
      align: 'right',
    });

  doc
    .font('Helvetica')
    .fontSize(7)
    .fillColor('#666666')
    .text(
      'Generated by Kiran - Kirana Billing & TallyPrime Bridge',
      left,
      y + footerH + 8,
      { width: usableWidth, align: 'center' },
    );

  return renderPdfToBuffer(doc);
}

// ---------------------------------------------------------------------------
// 3. Kacha Parchi / Rough Slip Estimate PDF
// ---------------------------------------------------------------------------

export async function generateKachaSlipPdf(
  shop: Shop,
  draft: DraftBill,
  kachaResult?: KachaBillResult,
): Promise<Buffer> {
  const usableWidth = THERMAL_WIDTH_PT - THERMAL_MARGIN_PT * 2;
  const lineCount = kachaResult ? kachaResult.lines.length : draft.lines.length;
  const estimatedHeight = Math.max(340, 230 + lineCount * 32 + 95);

  const doc = new PDFDocument({
    size: [THERMAL_WIDTH_PT, estimatedHeight],
    margins: {
      top: THERMAL_MARGIN_PT,
      bottom: THERMAL_MARGIN_PT,
      left: THERMAL_MARGIN_PT,
      right: THERMAL_MARGIN_PT,
    },
    info: {
      Title: `Kacha Parchi Estimate ${draft.id}`,
      Author: pdfSafeText(shop.name),
      Creator: 'Kiran Billing & Tally Bridge',
    },
  });

  const left = THERMAL_MARGIN_PT;
  const right = THERMAL_WIDTH_PT - THERMAL_MARGIN_PT;

  // Prominent Kacha Parchi Warning Banner
  doc
    .save()
    .rect(left, THERMAL_MARGIN_PT, usableWidth, 28)
    .fill('#FFF3CD')
    .restore();
  doc
    .save()
    .lineWidth(0.6)
    .rect(left, THERMAL_MARGIN_PT, usableWidth, 28)
    .stroke('#B8860B')
    .restore();

  doc
    .font('Helvetica-Bold')
    .fontSize(8.5)
    .fillColor('#664D03')
    .text('KACHA PARCHI / ESTIMATE', left, THERMAL_MARGIN_PT + 4, {
      width: usableWidth,
      align: 'center',
    });
  doc
    .font('Helvetica-Bold')
    .fontSize(7)
    .fillColor('#664D03')
    .text('(NOT A TAX INVOICE)', left, THERMAL_MARGIN_PT + 16, {
      width: usableWidth,
      align: 'center',
    });

  let y = THERMAL_MARGIN_PT + 34;

  // Shop info
  doc
    .font('Helvetica-Bold')
    .fontSize(10)
    .fillColor('#111111')
    .text(pdfSafeText(shop.name), left, y, { width: usableWidth, align: 'center' });
  doc
    .font('Helvetica')
    .fontSize(7.5)
    .fillColor('#444444')
    .text(`Ph: ${pdfSafeText(shop.phone)}`, left, doc.y + 1, {
      width: usableWidth,
      align: 'center',
    });

  y = doc.y + 5;
  drawDashedRule(doc, left, right, y);
  y += 5;

  // Draft metadata
  doc.font('Helvetica').fontSize(7.5).fillColor('#111111');
  doc.text(`Ref: ${pdfSafeText(draft.id.slice(0, 14))}`, left, y, {
    width: usableWidth / 2,
  });
  doc.text(`Date: ${draft.invoiceDate}`, left + usableWidth / 2, y, {
    width: usableWidth / 2,
    align: 'right',
  });
  y = doc.y + 2;
  doc.text(
    `Party: ${pdfSafeText(draft.partyName ?? 'Cash / Walk-in')}`,
    left,
    y,
    { width: usableWidth },
  );
  y = doc.y + 5;
  drawDashedRule(doc, left, right, y);
  y += 5;

  // Header
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#111111');
  doc.text('Line / Details', left, y, { width: usableWidth - 60 });
  doc.text('Amount', left + usableWidth - 60, y, { width: 60, align: 'right' });
  y = doc.y + 3;
  drawSolidRule(doc, left, right, y, 0.4, '#888888');
  y += 4;

  let grandTotal = 0;

  if (kachaResult) {
    grandTotal = kachaResult.instantGrandTotal;
    for (let i = 0; i < kachaResult.lines.length; i++) {
      const line = kachaResult.lines[i];
      let title = '';
      let subline = '';

      if (line.status === 'AUTO_RESOLVED') {
        title = `${i + 1}. ${pdfSafeText(line.matchedItemName ?? line.itemText ?? 'Item')}`;
        const rateStr =
          line.effectiveRate !== undefined
            ? ` @ Rs.${formatIndianNumber(line.effectiveRate)}`
            : '';
        subline = `   ${formatQtyDisplay(line.qty ?? 1)} ${pdfSafeText(line.unit ?? '')}${rateStr}`;
      } else if (line.status === 'PRICE_ONLY') {
        title = `${i + 1}. Price-Only Line`;
        const hint = line.priceHints[0];
        subline = hint
          ? `   [Hint: ${formatQtyDisplay(hint.qty)} ${pdfSafeText(hint.unit)} ${pdfSafeText(hint.itemName)}]`
          : '   [Unassigned - Tap to tag item]';
      } else if (line.status === 'NEEDS_CLARIFICATION') {
        title = `${i + 1}. ${pdfSafeText(line.itemText ?? line.rawText ?? 'Item')} [Clarify]`;
        subline = '   [Needs confirmation for Pakka Bill]';
      } else {
        title = `${i + 1}. ${pdfSafeText(line.itemText ?? line.rawText ?? 'Unknown')} [Unknown]`;
        subline = '   [Not in catalog - included in total]';
      }

      doc
        .font('Helvetica-Bold')
        .fontSize(7.5)
        .fillColor('#111111')
        .text(title, left, y, { width: usableWidth - 58 });
      const titleEndY = doc.y;
      doc.text(formatIndianNumber(line.amount), left + usableWidth - 58, y, {
        width: 58,
        align: 'right',
      });
      y = Math.max(titleEndY, doc.y) + 1;

      if (subline) {
        doc
          .font('Helvetica')
          .fontSize(6.5)
          .fillColor('#555555')
          .text(subline, left, y, { width: usableWidth });
        y = doc.y + 3;
      }
    }
  } else {
    let totalPaise = 0;
    for (let i = 0; i < draft.lines.length; i++) {
      const line = draft.lines[i];
      const lineAmt =
        line.overrideLineTotal !== undefined
          ? line.overrideLineTotal
          : round2(line.qty * line.rate);
      totalPaise += toPaise(lineAmt);

      doc
        .font('Helvetica-Bold')
        .fontSize(7.5)
        .fillColor('#111111')
        .text(`${i + 1}. ${pdfSafeText(line.itemName)}`, left, y, {
          width: usableWidth - 58,
        });
      const titleEndY = doc.y;
      doc.text(formatIndianNumber(lineAmt), left + usableWidth - 58, y, {
        width: 58,
        align: 'right',
      });
      y = Math.max(titleEndY, doc.y) + 1;
      doc
        .font('Helvetica')
        .fontSize(6.5)
        .fillColor('#555555')
        .text(
          `   ${formatQtyDisplay(line.qty)} ${pdfSafeText(line.unit)} x Rs.${formatIndianNumber(line.rate)}`,
          left,
          y,
          { width: usableWidth },
        );
      y = doc.y + 3;
    }
    grandTotal = fromPaise(totalPaise);
  }

  y += 2;
  drawSolidRule(doc, left, right, y, 0.8, '#111111');
  y += 5;

  doc.font('Helvetica-Bold').fontSize(9.5).fillColor('#111111');
  doc.text('INSTANT TOTAL', left, y, { width: usableWidth - 82 });
  doc.text(formatIndianCurrency(grandTotal), left + usableWidth - 82, y, {
    width: 82,
    align: 'right',
  });
  y = doc.y + 4;
  drawSolidRule(doc, left, right, y, 0.8, '#111111');
  y += 6;

  if (kachaResult) {
    doc
      .font('Helvetica')
      .fontSize(6.5)
      .fillColor('#444444')
      .text(
        `Lines: ${kachaResult.lineCount} | Matched: ${kachaResult.resolvedCount} | Price-Only: ${kachaResult.priceOnlyCount} | GST Ready: ${kachaResult.isGstReady ? 'Yes' : 'No'}`,
        left,
        y,
        { width: usableWidth, align: 'center' },
      );
    y = doc.y + 4;
  }

  drawDashedRule(doc, left, right, y);
  y += 5;

  doc
    .font('Helvetica')
    .fontSize(6.5)
    .fillColor('#555555')
    .text(
      'Rough estimate slip only. Confirm in Kiran as Pakka Bill for a GST Tax Invoice.',
      left,
      y,
      { width: usableWidth, align: 'center' },
    );
  doc
    .font('Helvetica-Bold')
    .fontSize(7)
    .fillColor('#555555')
    .text('Powered by Kiran', left, doc.y + 3, {
      width: usableWidth,
      align: 'center',
    });

  return renderPdfToBuffer(doc);
}
