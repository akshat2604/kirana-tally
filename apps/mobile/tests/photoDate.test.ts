import { describe, expect, it } from 'vitest';
import { photoTakenAt } from '../src/store/photoDate';

describe('photoTakenAt', () => {
  it('reads the EXIF date the photo was taken (local time)', () => {
    const iso = photoTakenAt({ DateTimeOriginal: '2026:11:30 14:22:01' });
    expect(iso).toBe(new Date(2026, 10, 30, 14, 22, 1).toISOString());
  });
  it('falls back to the digitized or plain date', () => {
    expect(photoTakenAt({ DateTime: '2026:11:28 09:00:00' })).toBe(new Date(2026, 10, 28, 9, 0, 0).toISOString());
  });
  it('gives undefined when the photo has no usable date', () => {
    expect(photoTakenAt(undefined)).toBeUndefined();
    expect(photoTakenAt({})).toBeUndefined();
    expect(photoTakenAt({ DateTimeOriginal: 'garbage' })).toBeUndefined();
    expect(photoTakenAt({ DateTimeOriginal: '0000:00:00 00:00:00' })).toBeUndefined();
  });
});
