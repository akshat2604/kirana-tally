import { describe, expect, it } from 'vitest';
import {
  MIC_BUSY_RETRY_DELAY_MS,
  micStartFailureKind,
  micStartResultKey,
  startMicWithBusyRetry,
  type StartAttempt,
} from '../src/components/micStartFailure';

const SESSION_ERROR =
  'Calling the \'prepareToRecordAsync\' function has failed → Caused by: Audio recording error: Failed to configure audio session: Session activation failed';

describe('micStartFailureKind', () => {
  it('classifies the iPhone call error (session activation) as BUSY', () => {
    expect(micStartFailureKind('prepare', SESSION_ERROR)).toBe('BUSY');
  });

  it('matches busy markers case-insensitively', () => {
    expect(micStartFailureKind('prepare', 'failed to CONFIGURE AUDIO SESSION')).toBe('BUSY');
    expect(micStartFailureKind('prepare', 'recording was Interrupted by system')).toBe('BUSY');
    expect(micStartFailureKind('prepare', 'AVAudioSession error -50')).toBe('BUSY');
    expect(micStartFailureKind('prepare', 'microphone in use')).toBe('BUSY');
    expect(micStartFailureKind('prepare', 'Another app is using the mic')).toBe('BUSY');
  });

  it('classifies permission failures as DENIED', () => {
    expect(micStartFailureKind('permission', 'anything at all')).toBe('DENIED');
    expect(micStartFailureKind('record', 'Permission to record was refused')).toBe('DENIED');
  });

  it('classifies everything else as OTHER', () => {
    expect(micStartFailureKind('record', 'unknown native failure')).toBe('OTHER');
    expect(micStartFailureKind('audio mode', 'bad preset')).toBe('OTHER');
  });

  it('prefers BUSY over DENIED when both markers appear', () => {
    expect(micStartFailureKind('permission', 'Session activation failed')).toBe('BUSY');
  });
});

describe('micStartResultKey', () => {
  it('maps each start result to the message key shown to the shopkeeper', () => {
    expect(micStartResultKey('started')).toBeNull();
    expect(micStartResultKey('denied')).toBe('micPermissionDenied');
    expect(micStartResultKey('busy')).toBe('micStartBusy');
    expect(micStartResultKey('error')).toBe('micStartError');
  });
});

describe('startMicWithBusyRetry', () => {
  const ok: StartAttempt = { ok: true };
  const busy: StartAttempt = { ok: false, step: 'prepare', message: SESSION_ERROR };
  const other: StartAttempt = { ok: false, step: 'prepare', message: 'boom' };
  const denied: StartAttempt = { ok: false, step: 'permission', message: 'not granted' };

  function scripted(results: StartAttempt[]) {
    const calls: number[] = [];
    const waits: number[] = [];
    let i = 0;
    const attempt = async () => {
      calls.push(i);
      return results[i++];
    };
    const wait = async (ms: number) => {
      waits.push(ms);
    };
    return { attempt, wait, calls, waits };
  }

  it('returns started on the first success without waiting', async () => {
    const s = scripted([ok]);
    await expect(startMicWithBusyRetry(s.attempt, s.wait)).resolves.toEqual({ result: 'started' });
    expect(s.calls).toHaveLength(1);
    expect(s.waits).toEqual([]);
  });

  it('retries a BUSY failure once after the delay and starts if the second try works', async () => {
    const s = scripted([busy, ok]);
    await expect(startMicWithBusyRetry(s.attempt, s.wait)).resolves.toEqual({ result: 'started' });
    expect(s.calls).toHaveLength(2);
    expect(s.waits).toEqual([MIC_BUSY_RETRY_DELAY_MS]);
  });

  it('reports busy when the retry also fails, and never retries a second time', async () => {
    const s = scripted([busy, busy, ok]);
    const outcome = await startMicWithBusyRetry(s.attempt, s.wait);
    expect(outcome.result).toBe('busy');
    expect(outcome.message).toBe(SESSION_ERROR);
    expect(s.calls).toHaveLength(2);
  });

  it('does not retry OTHER failures and reports error', async () => {
    const s = scripted([other, ok]);
    await expect(startMicWithBusyRetry(s.attempt, s.wait)).resolves.toMatchObject({
      result: 'error',
      step: 'prepare',
    });
    expect(s.calls).toHaveLength(1);
    expect(s.waits).toEqual([]);
  });

  it('reports denied for permission failures without retrying', async () => {
    const s = scripted([denied, ok]);
    await expect(startMicWithBusyRetry(s.attempt, s.wait)).resolves.toMatchObject({
      result: 'denied',
    });
    expect(s.calls).toHaveLength(1);
  });
});
