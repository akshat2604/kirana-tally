// Bahi-khata (ledger book) day palette: cream paper, navy ink, khata maroon.
// Navy = confirm / make bill. Maroon = brand / voice. Green = WhatsApp & success.
export const colors = {
  primary: '#9F1239', // Khata maroon: brand, active tab, header bar
  primaryDark: '#7F0F2E',
  primaryLight: '#FCE7EC',
  primarySoft: '#FFF1F3',

  secondary: '#1E2A44', // Navy ink: confirm / make bill actions
  secondaryDark: '#141C30',
  secondaryLight: '#DDE3F0',

  whatsapp: '#15803D', // WhatsApp / success green
  whatsappLight: '#DCFCE7',

  background: '#FFF8E7', // Cream paper
  surface: '#FFFDF7',
  surfaceMuted: '#F3E6C8',

  textPrimary: '#1E2A44', // Navy ink
  textSecondary: '#3F4A63',
  textMuted: '#5E574D',
  textOnPrimary: '#FFF8E7',

  border: '#E2D2AE',
  borderLight: '#EADCBC',

  danger: '#B91C1C',
  dangerLight: '#FEE2E2',

  warning: '#B45309',
  warningLight: '#FDE68A',

  info: '#1D4ED8',
  infoLight: '#DBEAFE',

  readOnlyBannerBg: '#FEF2F2',
  readOnlyBannerBorder: '#FCA5A5',
  readOnlyBannerText: '#991B1B',
} as const;

// Spacing and radius live in ./spacing and ./radius; re-exported here so existing imports keep working.
export { spacing } from './spacing';
export { radius } from './radius';
