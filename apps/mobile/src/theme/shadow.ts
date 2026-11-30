import { wallet } from './colors';

// Wallet style is flat: cards use a 1px border, not a shadow. `soft` is kept for modals and
// floating toasts; `sheetTop` for things that sit on the bottom edge.
// iOS uses shadow*, Android uses elevation.
export const shadow = {
  soft: {
    shadowColor: wallet.ink,
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  sheetTop: {
    shadowColor: wallet.ink,
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: -4 },
    elevation: 3,
  },
} as const;
