export const colors = {
  // High-contrast Indian Kirana Counter Palette (legible under bright shop tube-lights)
  primary: '#D97706', // Warm Saffron / Haldi Gold
  primaryDark: '#B45309',
  primaryLight: '#FEF3C7',
  primarySoft: '#FFFBEB',

  secondary: '#0F766E', // Deep Teal for Confirm / Success actions
  secondaryDark: '#115E59',
  secondaryLight: '#CCFBF1',

  whatsapp: '#16A34A', // WhatsApp Green for share / bot badges
  whatsappLight: '#DCFCE7',

  background: '#F8FAFC',
  surface: '#FFFFFF',
  surfaceMuted: '#F1F5F9',

  textPrimary: '#0F172A', // High-contrast Slate-900
  textSecondary: '#475569',
  textMuted: '#64748B',
  textOnPrimary: '#FFFFFF',

  border: '#CBD5E1',
  borderLight: '#E2E8F0',

  danger: '#DC2626',
  dangerLight: '#FEE2E2',

  warning: '#EA580C',
  warningLight: '#FFEDD5',

  info: '#1D4ED8',
  infoLight: '#DBEAFE',

  readOnlyBannerBg: '#FEF2F2',
  readOnlyBannerBorder: '#FCA5A5',
  readOnlyBannerText: '#991B1B',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
} as const;

export const radius = {
  sm: 6,
  md: 10,
  lg: 14,
  pill: 999,
} as const;
