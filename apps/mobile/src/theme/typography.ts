// Typography tokens for the Bill tab. At most four sizes on that screen: 13, 16, 18, 24.
// Weights are limited to 400 (regular) and 600 (semibold).
// Do NOT set allowFontScaling={false} anywhere: the phone's own font-size setting must keep applying.
export const typography = {
  small: 13, // labels, secondary text (grey / ink at ~65%)
  body: 16, // rows, body text
  title: 18, // shop name
  total: 24, // total amount
  weight: {
    regular: '400',
    semibold: '600',
  } as const,
} as const;
