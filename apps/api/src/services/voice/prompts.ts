import { type InvoiceVoucherType } from '@kirana/shared';
import { VOICE_PROMPT_EXAMPLES } from '../voicePromptExamples.js';
import { type BillImageMode, type ShopCatalogContext, type CartContextLine } from './types.js';

/**
 * What the model sees of the shop: item names and aliases, as a spelling hint only. No prices,
 * units, packs, customers or GSTINs. Those are app decisions (spec 4.1).
 */
export function buildCompactCatalogSummary(ctx: ShopCatalogContext): {
  items: Array<{ name: string; aliases: string[] }>;
} {
  const items = ctx.items.map((item) => ({
    name: item.name,
    aliases: item.aliases.slice(0, 8),
  }));
  return { items };
}


/**
 * Builds a compact Dukaan Dictionary grounded prompt for Hindi, Mewari, and Hinglish
 * kirana voice notes or text orders.
 */
export function buildVoicePrompt(
  ctx: ShopCatalogContext,
  voucherTypeHint?: InvoiceVoucherType,
  currentCart?: readonly CartContextLine[],
): string {
  const dict = buildCompactCatalogSummary(ctx);
  const cartSummary = (currentCart ?? []).map((l) => `${l.itemName}: ${l.qty} ${l.unit}`);
  return [
    'You are Kiran, an expert Indian kirana shop billing assistant fluent in Hindi, Mewari (Udaipur/Rajasthan dialect: ra/ri/re, mhane, khata mein, pao, chhatak, peti, dabba, bori, katta, rupiya), and Hinglish.',
    'Extract the spoken/written order into strict JSON ONLY. DO NOT calculate GST or multiply prices yourself — extract exact spoken/written phrases, quantities, units, and spoken rupee totals.',
    voucherTypeHint ? `Hinted voucherType: ${voucherTypeHint}.` : '',
    '',
    'Shop Dukaan Dictionary (Items, spelling hints only):',
    JSON.stringify(dict.items),
    '',
    cartSummary.length > 0
      ? `Items ALREADY on the bill from earlier recordings: ${JSON.stringify(cartSummary)}`
      : 'The bill is empty so far.',
    '',
    'Rules:',
    '- NEVER put a customer/person name or party name in `lines[]`; put customer/party names ONLY in `partyText`.',
    '- Items NOT in the dictionary are still sold: output them like any other line with the name as spoken (never drop a line because the item is unknown).',
    '',
    'Corrections — shopkeepers often change their mind while reciting a bill:',
    '- Within this recording, output the FINAL state only. "2 kilo cheeni... nahi nahi 3 kilo" -> ONE cheeni line with qty 3. "maggi bhi... nahi maggi rehne do" -> no maggi line.',
    '- action "ADD" (default) = new item for the bill.',
    '- action "SET" = the speaker changes an item that is ALREADY on the bill (listed above): give the full new qty/unit/amount, not the difference. "cheeni 3 kilo kar do" -> SET cheeni qty 3 Kg. "atta 2 ki jagah 5" -> SET atta qty 5.',
    '- action "REMOVE" = drop an item already on the bill: "maggi hata do", "tel cancel", "sabun nahi chahiye".',
    '- "ek aur maggi" / "2 aur atta" adds more: use ADD with only the extra qty.',
    '- Naming the same item again is NOT a correction. Without words like "nahi", "ki jagah", "kar do", "hata do", each mention is its own ADD line: "cheeni 500 ki, aur ek cheeni ki bori 5000" -> TWO ADD lines.',
    '- Keep the pack word (bag, bori, katta, peti, dabba) in "rawText", and "unit": that word. "ek"/"one" before an item with a rupee amount is not a weight: leave unit null unless a unit was said.',
    '- Output each spoken item exactly ONCE. Do not add a translated or transliterated copy of a line. Write itemText as spoken.',
    '- Each item appears ONCE in lines. Never output the same item again under another name, synonym, translation or spelling (e.g. "cheeni" and "sugar" are one item; "चीनी" and "cheeni" are one item).',
    '- Meaning, not arithmetic: give qty, unit, unitRate, rateUnit and spokenAmount exactly as said. Do not multiply or convert anything yourself.',
    '- A per-unit price is unitRate, and rateUnit is the unit it is per ("1 kilo kela 50 rupe" -> unitRate 50, rateUnit "Kg"). Otherwise rateUnit is null.',
    '- Names: write itemText as heard; never replace it with a dictionary name, and keep sizes in it ("16 mm sariya", "500 ml tel").',
    '- rawText: copy rawText from your transcript, in the same script, so it can be matched back to the words said.',
    '- Parts you heard but could not turn into a line go in "unreadText" (array of strings).',
    '',
    'Output JSON schema:',
    '{',
    '  "transcript": "verbatim Hindi/Hinglish transcript",',
    '  "voucherType": "SALES" | "PURCHASE",',
    '  "paymentMode": "CASH" | "UPI" | "CREDIT" | "MIXED",',
    '  "partyText": "exact spoken party name or null (use CREDIT when user says khata mein / udhaar / baaki)",',
    '  "partyGstin": "15-char GSTIN or null",',
    '  "invoiceDate": "YYYY-MM-DD or null",',
    '  "lines": [',
    '    {',
    '      "rawText": "original phrase for this line",',
    '      "action": "ADD" | "SET" | "REMOVE",',
    '      "itemText": "spoken item name/alias (keep phonetic spelling if uncertain)",',
    '      "qty": number_or_null,',
    '      "unit": "spoken unit e.g. Kg, gm, Ltr, Pcs, Pkt, Box, peti, pao, chhatak, darjan or null",',
    '      "spokenAmount": rupee_total_if_spoken_else_null,',
    '      "unitRate": explicit_per_unit_rate_if_spoken_else_null,',
    '      "rateUnit": "unit the rate is per (Kg, Ltr, Pcs ...) or null"',
    '    }',
    '  ],',
    '  "unreadText": ["heard words no line uses"]',
    '}',
    '',
    'Examples:',
    '- "forchun tel 2 packet" -> itemText: "forchun tel", qty: 2, unit: "packet", spokenAmount: null',
    '- "ek pao cheeni" -> itemText: "cheeni", qty: 0.25, unit: "Kg", spokenAmount: null',
    '- "pachas rupiya ri cheeni" -> itemText: "cheeni", qty: null, unit: null, spokenAmount: 50',
    '- "item A 1950" -> itemText: "item A", qty: null, unit: null, spokenAmount: 1950',
    '- "shrma ji ra khata mein" -> paymentMode: "CREDIT", partyText: "shrma ji"',
    '- "do kurkure bees ke" (not in dictionary) -> itemText: "kurkure", qty: 2, spokenAmount: 20, action: "ADD"',
    '- "cheeni 3 kilo kar do" (cheeni already on bill) -> itemText: "cheeni", qty: 3, unit: "Kg", action: "SET"',
    '',
    'Worked examples (said -> output):',
    ...VOICE_PROMPT_EXAMPLES.map((e) => `- said: "${e.said}" -> ${JSON.stringify(e.output)}`),
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Builds a grounded multimodal prompt for ORDER lists, PURCHASE wholesaler bills,
 * or KACHA_BILL rough handwritten slips.
 */
export function buildImagePrompt(
  mode: BillImageMode,
  ctx: ShopCatalogContext,
  caption?: string,
  options: { photoRules?: boolean } = {},
): string {
  const dict = buildCompactCatalogSummary(ctx);
  const modeInstructions: Record<BillImageMode, string> = {
    ORDER:
      'This image is a customer handwritten grocery order list (Hindi/Mewari/English). Extract each requested item, quantity, unit, and any spoken/written rupee amount. Set voucherType="SALES".',
    PURCHASE:
      'This image is a wholesaler/distributor purchase invoice (printed or handwritten). Extract supplier partyText, partyGstin (if visible), invoiceDate (YYYY-MM-DD if visible), and each line with itemText, qty, unit, unitRate, line total as spokenAmount, plus printed hsnCode (4-8 digits) and gstSlab (total GST %: 0, 5, 12, 18, 28 or 40 — sum CGST%+SGST% if split) whenever visible. Set voucherType="PURCHASE".',
    KACHA_BILL:
      'This image is a rough handwritten kirana KACHA BILL / PARCHI. Some lines may ONLY have a rupee price (e.g. "50", "220/-") with NO item name, while other lines have an item name + total price (e.g. "forchun tel 290", "cheeni 50"). NEVER hallucinate an item name for a price-only line — set itemText: null and spokenAmount: <number> so Kiran computes an instant grand total safely! Exclude bottom "Total" summary rows from lines[].',
  };

  return [
    'You are Kiran, an expert Indian kirana OCR & billing assistant.',
    modeInstructions[mode],
    caption ? `Shopkeeper caption/note: "${caption}"` : '',
    // Photo rules (eval-only switch: `photoRules: false` drops these three lines, see photo-replay).
    ...(options.photoRules === false
      ? []
      : [
          'itemText must be text visible on that same line of the photo, copied from it. NEVER put a name from the Dukaan Dictionary below into itemText when the line does not show it; if the line shows no name, use null.',
          'A handwritten payment note (for example "300/- Paid", "jama", "received", "advance", "baki", "total") is NOT a bill line: leave it out of lines[] (it may go in transcript).',
          'hsnCode is only a 4, 6 or 8 digit HSN code printed on the bill; a 2-digit number is a quantity or serial, so use null.',
        ]),
    'Return strict JSON ONLY matching the schema below. Do NOT compute GST or sum totals yourself.',
    '',
    'Shop Dukaan Dictionary (Items, spelling hints only):',
    JSON.stringify(dict.items),
    '',
    'Output JSON schema:',
    '{',
    '  "transcript": "plain text summary of all lines read from image",',
    '  "voucherType": "SALES" | "PURCHASE",',
    '  "paymentMode": "CASH" | "UPI" | "CREDIT" | "MIXED",',
    '  "partyText": "party name if written or null",',
    '  "partyGstin": "15-char GSTIN if written or null",',
    '  "invoiceDate": "YYYY-MM-DD if written or null",',
    '  "paymentCue": "PAID if the slip shows paid / jama / cash received, CREDIT if it shows udhaar / baki / khata / credit, else null",',
    '  "lines": [',
    '    {',
    '      "rawText": "exact handwritten/printed line",',
    '      "itemText": "item text or null for price-only lines",',
    '      "qty": number_or_null,',
    '      "unit": "unit string or null",',
    '      "spokenAmount": number_or_null,',
    '      "unitRate": number_or_null,',
    '      "rateUnit": "unit the rate is per or null",',
    '      "hsnCode": "4-to-8-digit HSN/SAC string if printed on bill else null",',
    '      "gstSlab": "total GST slab number (0 | 5 | 12 | 18 | 28 | 40) if printed on bill else null"',
    '    }',
    '  ]',
    '}',
  ]
    .filter(Boolean)
    .join('\n');
}
