// Typography tokens. Poppins is loaded in App.tsx (useFonts); pass `fontFamily.*` to every Text.
// Sizes: 12 (labels), 14 (row text), 16 (body, section headers), 22 (titles), 24 (bill total), 32 (hero amount).
// Weights are carried by the font face: regular 400, medium 500, semibold 600.
// Do NOT set allowFontScaling={false} anywhere: the phone's own font-size setting must keep applying.
export const fontFamily = {
  regular: 'Poppins_400Regular',
  medium: 'Poppins_500Medium',
  semibold: 'Poppins_600SemiBold',
} as const;

export const typography = {
  small: 12, // labels, captions, secondary text
  text: 14, // rows, chips, button text
  body: 16, // body text, section headers
  title: 22, // screen and shop title
  total: 24, // bill total amount
  hero: 32, // hero amount (600, tabular numbers)
  family: fontFamily,
  weight: {
    regular: '400',
    semibold: '600',
  } as const,
} as const;
