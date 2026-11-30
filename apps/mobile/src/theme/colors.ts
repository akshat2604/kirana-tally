// Wallet-style day palette (docs/design/wallet-style/Main.dc.html): off-white canvas, white cards,
// near-black hero and buttons, one money green for amounts, mic and icon circles only.
// The token NAMES below are the ones every screen already uses; only the values moved.

// Raw wallet tokens. Use these for new UI; `colors` below maps the old names onto them.
export const wallet = {
  bg: '#F4F5F2',
  card: '#FFFFFF',
  cardBorder: '#E4E7E2',
  hero: '#161616',
  heroLabel: '#A3A3A3',
  heroText: '#FFFFFF',
  heroDivider: '#2C2C2C',
  heroLink: '#D4D4D4',
  money: '#6BCB5E', // money, mic, icon circles only
  ink: '#111111',
  secondary: '#6B6F6B',
  inactive: '#8A8D88',
  chevron: '#9A9A9A',
  check: '#FFF8E6', // rows that need a check
  checkPill: '#FFEDB8',
  checkText: '#7A5B00',
  softGreen: '#EEF8EC',
  softGreenText: '#2F7A25',
  tabBorder: '#ECEEEA',
  danger: '#B42318',
  dangerSoft: '#FDECEA',
} as const;

export const colors = {
  primary: wallet.hero, // Active tab, primary buttons, chips
  primaryDark: '#000000',
  primaryLight: '#EFEFEF',
  primarySoft: wallet.bg,

  secondary: wallet.hero, // Make bill and other confirm actions
  secondaryDark: '#000000',
  secondaryLight: wallet.cardBorder,

  whatsapp: wallet.softGreenText, // WhatsApp / success green (text-safe)
  whatsappLight: wallet.softGreen,

  background: wallet.bg,
  surface: wallet.card,
  surfaceMuted: '#ECEEEA',

  textPrimary: wallet.ink,
  textSecondary: wallet.secondary,
  textMuted: wallet.inactive,
  textOnPrimary: wallet.heroText,

  border: wallet.cardBorder,
  borderLight: wallet.cardBorder,

  danger: wallet.danger,
  dangerLight: wallet.dangerSoft,

  warning: wallet.checkText,
  warningLight: wallet.checkPill,

  info: '#1D4ED8',
  infoLight: '#DBEAFE',

  readOnlyBannerBg: '#FFF5F5',
  readOnlyBannerBorder: '#F5C2C0',
  readOnlyBannerText: wallet.danger,
} as const;

// Spacing and radius live in ./spacing and ./radius; re-exported here so existing imports keep working.
export { spacing } from './spacing';
export { radius } from './radius';

// Bill tab "clean ledger" look (docs/superpowers/specs/2026-11-30-bill-tab-redesign.md).
// Kept apart from `colors` so the other tabs keep their look until they adopt it.
export const ledger = {
  teal: '#008069', // brand: title, make-bill button, mic
  tealDark: '#075E54',
  tealSoft: '#E7F5F1', // Add button, avatar
  ink: '#111B21',
  inkMuted: '#54656F',
  border: '#D1D7DB',
  divider: '#E9EDEF',
  panel: '#F0F2F5', // bottom bar, scan button
  white: '#FFFFFF',
  checkTint: '#FFFBEF', // rows that need a check
  checkPill: '#FFF4D6',
  checkText: '#7A4F00',
  danger: '#B3261E', // Not understood, udhaar
} as const;

// Round 2 status colours (docs/design/wallet-style/DECISIONS.md): pastel pills with meaning.
// mint = paid / ready, pink = udhaar / due, lavender = sent to Tally, amber = needs a check.
export const status = {
  paid: { bg: '#BFF0D4', fg: '#14532D' },
  udhaar: { bg: '#F9C9DA', fg: '#8A1F4A' },
  tally: { bg: '#DCE0FB', fg: '#2E3A8C' },
  check: { bg: '#FFEDB8', fg: '#7A5B00' },
} as const;
