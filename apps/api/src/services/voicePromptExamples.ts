/**
 * Worked examples for the voice prompt, kept as data so the replay set can point at them by id.
 * Each `output` is the JSON the model should return for `said` (lines only, the rest omitted).
 */
export interface VoicePromptExample {
  id: string;
  said: string;
  output: Record<string, unknown>;
}

export const VOICE_PROMPT_EXAMPLES: readonly VoicePromptExample[] = [
  {
    id: 'village-rate',
    said: '3 kilo kele, 1 kilo kela 50 rupe',
    output: {
      lines: [
        {
          rawText: '3 kilo kele, 1 kilo kela 50 rupe',
          action: 'ADD',
          itemText: 'kele',
          qty: 3,
          unit: 'Kg',
          spokenAmount: null,
          unitRate: 50,
          rateUnit: 'Kg',
        },
      ],
    },
  },
  {
    id: 'char-char-sau',
    said: 'do vimal do tansen char char sau rupaye',
    output: {
      lines: [
        {
          rawText: 'do vimal',
          action: 'ADD',
          itemText: 'vimal',
          qty: 2,
          unit: null,
          spokenAmount: 400,
          unitRate: null,
          rateUnit: null,
        },
        {
          rawText: 'do tansen',
          action: 'ADD',
          itemText: 'tansen',
          qty: 2,
          unit: null,
          spokenAmount: 400,
          unitRate: null,
          rateUnit: null,
        },
      ],
    },
  },
];
