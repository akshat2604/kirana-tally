import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_GEMINI_MODEL, GeminiService } from '../src/services/voice/client.js';

describe('GeminiService without options', () => {
  const saved = { key: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL };
  afterEach(() => {
    for (const [name, value] of [['GEMINI_API_KEY', saved.key], ['GEMINI_MODEL', saved.model]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('ignores GEMINI_API_KEY and GEMINI_MODEL in process.env', () => {
    process.env.GEMINI_API_KEY = 'env-key';
    process.env.GEMINI_MODEL = 'env-model';
    const service = new GeminiService();
    expect(service.isConfigured).toBe(false);
    expect((service as unknown as { model: string }).model).toBe(DEFAULT_GEMINI_MODEL);
  });
});
