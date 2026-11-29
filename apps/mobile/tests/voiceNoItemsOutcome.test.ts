import { describe, expect, it } from 'vitest';
import { decideVoiceNoItemsOutcome } from '../src/store/voiceNoItemsOutcome';

const nothingAdded = {
  hadAudio: true,
  addedCount: 0,
  customerOrPaymentApplied: false,
  queuedOffline: false,
};

describe('decideVoiceNoItemsOutcome: a recording that puts nothing in the cart', () => {
  it('reports NOTHING_HEARD when there is no transcript', () => {
    expect(decideVoiceNoItemsOutcome({ ...nothingAdded })).toEqual({ outcome: 'NOTHING_HEARD' });
  });

  it('treats a blank transcript as nothing heard', () => {
    expect(decideVoiceNoItemsOutcome({ ...nothingAdded, transcript: '   ' })).toEqual({
      outcome: 'NOTHING_HEARD',
    });
  });

  it('reports NOT_UNDERSTOOD with the trimmed transcript when speech was heard', () => {
    expect(
      decideVoiceNoItemsOutcome({ ...nothingAdded, transcript: '  मौसम कैसा है  ' }),
    ).toEqual({ outcome: 'NOT_UNDERSTOOD', transcript: 'मौसम कैसा है' });
  });

  it('does not treat the offline dev stub transcript as something the shopkeeper said', () => {
    expect(
      decideVoiceNoItemsOutcome({
        ...nothingAdded,
        transcript: '[Offline dev mode: no Gemini key] ',
      }),
    ).toBeNull();
  });
});

describe('decideVoiceNoItemsOutcome: cases that are not "nothing understood"', () => {
  it('returns null when items were added', () => {
    expect(decideVoiceNoItemsOutcome({ ...nothingAdded, addedCount: 2 })).toBeNull();
  });

  it('returns null when a customer or payment mode was applied from the speech', () => {
    expect(
      decideVoiceNoItemsOutcome({ ...nothingAdded, customerOrPaymentApplied: true }),
    ).toBeNull();
  });

  it('returns null when the recording was queued offline', () => {
    expect(decideVoiceNoItemsOutcome({ ...nothingAdded, queuedOffline: true })).toBeNull();
  });

  it('returns null when the recording was not sent (offline demo shop, empty file)', () => {
    expect(decideVoiceNoItemsOutcome({ ...nothingAdded, notSent: true })).toBeNull();
  });

  it('returns null for a duplicate submit of the same recording', () => {
    expect(decideVoiceNoItemsOutcome({ ...nothingAdded, skipped: 'DUPLICATE' })).toBeNull();
  });

  it('returns null for typed-only calls, which never show the mic card', () => {
    expect(
      decideVoiceNoItemsOutcome({ ...nothingAdded, hadAudio: false, transcript: 'hello' }),
    ).toBeNull();
  });
});
