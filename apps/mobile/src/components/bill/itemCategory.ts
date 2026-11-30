// Pure product-category tag for item search rows. No schema field: derived from the item name.
// Keywords match whole normalised words (multi-word keywords match a run of words); first table entry wins.

export type CategoryKey =
  | 'oil'
  | 'flour'
  | 'pulses'
  | 'spices'
  | 'rice'
  | 'sugar_salt'
  | 'tea_coffee'
  | 'dairy'
  | 'snacks'
  | 'soap_care';

export interface ItemCategory {
  key: CategoryKey;
  emoji: string;
  labelEn: string;
  labelHi: string;
}

interface CategoryRule extends ItemCategory {
  keywords: readonly string[];
}

// Order matters: first match wins. Ghee is listed under Dairy only (not Oil).
const RULES: readonly CategoryRule[] = [
  { key: 'dairy', emoji: '🥛', labelEn: 'Dairy', labelHi: 'डेयरी', keywords: ['milk', 'doodh', 'ghee', 'paneer', 'dahi', 'butter'] },
  { key: 'oil', emoji: '🛢️', labelEn: 'Oil', labelHi: 'तेल', keywords: ['oil', 'tel'] },
  { key: 'flour', emoji: '🌾', labelEn: 'Flour', labelHi: 'आटा', keywords: ['atta', 'maida', 'besan', 'suji', 'rava'] },
  { key: 'pulses', emoji: '🫘', labelEn: 'Pulses', labelHi: 'दालें', keywords: ['dal', 'moong', 'toor', 'chana', 'urad', 'masoor'] },
  { key: 'spices', emoji: '🌶️', labelEn: 'Spices', labelHi: 'मसाले', keywords: ['masala', 'haldi', 'mirch', 'jeera', 'dhaniya', 'garam'] },
  { key: 'rice', emoji: '🍚', labelEn: 'Rice', labelHi: 'चावल', keywords: ['rice', 'chawal', 'basmati', 'sona masoori'] },
  { key: 'sugar_salt', emoji: '🧂', labelEn: 'Sugar & salt', labelHi: 'चीनी व नमक', keywords: ['sugar', 'cheeni', 'shakkar', 'namak', 'salt'] },
  { key: 'tea_coffee', emoji: '🍵', labelEn: 'Tea & coffee', labelHi: 'चाय व कॉफ़ी', keywords: ['tea', 'chai', 'coffee'] },
  { key: 'snacks', emoji: '🍪', labelEn: 'Snacks', labelHi: 'बिस्कुट व नमकीन', keywords: ['biscuit', 'parle', 'chips', 'namkeen', 'kurkure', 'maggi'] },
  { key: 'soap_care', emoji: '🧼', labelEn: 'Soap & care', labelHi: 'साबुन व देखभाल', keywords: ['soap', 'sabun', 'shampoo', 'surf', 'detergent', 'toothpaste', 'colgate'] },
];

function normaliseWords(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Category tag for an item name, or undefined when no keyword matches (show no tag). */
export function itemCategoryFor(name: string): ItemCategory | undefined {
  const padded = ` ${normaliseWords(name)} `;
  if (padded.trim() === '') return undefined;
  for (const rule of RULES) {
    if (rule.keywords.some((k) => padded.includes(` ${k} `))) {
      return { key: rule.key, emoji: rule.emoji, labelEn: rule.labelEn, labelHi: rule.labelHi };
    }
  }
  return undefined;
}
