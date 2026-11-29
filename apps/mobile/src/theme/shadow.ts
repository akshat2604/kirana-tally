import { colors } from './colors';

// Soft elevation tinted with the navy ink colour. iOS uses shadow*, Android uses elevation.
// `soft` for cards and modals; `sheetTop` for things that sit on the bottom edge (tab bar).
export const shadow = {
  soft: {
    shadowColor: colors.secondary,
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  sheetTop: {
    shadowColor: colors.secondary,
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: -4 },
    elevation: 3,
  },
} as const;
