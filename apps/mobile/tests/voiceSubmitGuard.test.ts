import { describe, expect, it } from 'vitest';
import { createVoiceSubmitGuard } from '../src/store/voiceSubmitGuard';

describe('voice submit guard: one recording is applied at most once', () => {
  it('refuses a second submit of the same recording while the first is in flight', () => {
    const guard = createVoiceSubmitGuard();
    expect(guard.tryBegin('file:///rec1.m4a')).toBe(true);
    expect(guard.isInFlight('file:///rec1.m4a')).toBe(true);
    expect(guard.tryBegin('file:///rec1.m4a')).toBe(false);
  });

  it('refuses the same recording again after it was applied or queued', () => {
    const guard = createVoiceSubmitGuard();
    guard.tryBegin('file:///rec1.m4a');
    guard.finish('file:///rec1.m4a', true);
    expect(guard.isInFlight('file:///rec1.m4a')).toBe(false);
    expect(guard.wasSent('file:///rec1.m4a')).toBe(true);
    expect(guard.tryBegin('file:///rec1.m4a')).toBe(false);
  });

  it('lets a recording be tried again when it never reached the server', () => {
    const guard = createVoiceSubmitGuard();
    guard.tryBegin('file:///empty.m4a');
    guard.finish('file:///empty.m4a', false);
    expect(guard.wasSent('file:///empty.m4a')).toBe(false);
    expect(guard.tryBegin('file:///empty.m4a')).toBe(true);
  });

  it('treats different recordings independently', () => {
    const guard = createVoiceSubmitGuard();
    expect(guard.tryBegin('file:///a.m4a')).toBe(true);
    expect(guard.tryBegin('file:///b.m4a')).toBe(true);
  });

  it('always allows typed text (no recording URI)', () => {
    const guard = createVoiceSubmitGuard();
    expect(guard.tryBegin(undefined)).toBe(true);
    expect(guard.tryBegin(undefined)).toBe(true);
    guard.finish(undefined, true);
    expect(guard.wasSent(undefined)).toBe(false);
  });
});
