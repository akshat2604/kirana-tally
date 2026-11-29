import { describe, expect, it } from 'vitest';
import { loadGeminiPricing, DEFAULT_GEMINI_PRICING } from '../src/config.js';
import {
  GeminiService,
  estimateGeminiCostInr,
  type GeminiUsage,
} from '../src/services/gemini.js';

function mockGeminiFetch(usageMetadata?: Record<string, number>): typeof fetch {
  return (async () => {
    const body: Record<string, unknown> = {
      candidates: [{ content: { parts: [{ text: JSON.stringify({ transcript: 'ok', lines: [] }) }] } }],
    };
    if (usageMetadata) body['usageMetadata'] = usageMetadata;
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
}

// callGeminiJson is private; bracket access exercises the real code path without changing parsing.
async function callJson(service: GeminiService): Promise<{ transcript: string }> {
  const method = service['callGeminiJson'].bind(service) as (
    parts: Array<Record<string, unknown>>,
  ) => Promise<{ transcript: string }>;
  return method([{ text: 'hello' }]);
}

describe('Gemini usage logging', () => {
  it('calls onUsage with token counts and cost from usageMetadata', async () => {
    const seen: GeminiUsage[] = [];
    const service = new GeminiService({
      apiKey: 'test-key',
      model: 'gemini-test-model',
      fetchFn: mockGeminiFetch({
        promptTokenCount: 1000,
        candidatesTokenCount: 250,
        totalTokenCount: 1250,
      }),
      onUsage: (u) => seen.push(u),
    });

    const result = await callJson(service);

    expect(result.transcript).toBe('ok');
    expect(seen).toHaveLength(1);
    expect(seen[0]!.model).toBe('gemini-test-model');
    expect(seen[0]!.promptTokens).toBe(1000);
    expect(seen[0]!.outputTokens).toBe(250);
    expect(seen[0]!.totalTokens).toBe(1250);
    expect(seen[0]!.estimatedCostInr).toBeCloseTo(
      estimateGeminiCostInr('gemini-test-model', 1000, 250),
      10,
    );
  });

  it('falls back to prompt + output when totalTokenCount is missing', async () => {
    const seen: GeminiUsage[] = [];
    const service = new GeminiService({
      apiKey: 'test-key',
      fetchFn: mockGeminiFetch({ promptTokenCount: 40, candidatesTokenCount: 10 }),
      onUsage: (u) => seen.push(u),
    });
    await callJson(service);
    expect(seen[0]!.totalTokens).toBe(50);
  });

  it('does not call onUsage and does not throw when usageMetadata is missing', async () => {
    const seen: GeminiUsage[] = [];
    const service = new GeminiService({
      apiKey: 'test-key',
      fetchFn: mockGeminiFetch(),
      onUsage: (u) => seen.push(u),
    });
    const result = await callJson(service);
    expect(result.transcript).toBe('ok');
    expect(seen).toHaveLength(0);
  });

  it('does not break parsing when the onUsage hook throws', async () => {
    const service = new GeminiService({
      apiKey: 'test-key',
      fetchFn: mockGeminiFetch({ promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 }),
      onUsage: () => {
        throw new Error('logger down');
      },
    });
    const result = await callJson(service);
    expect(result.transcript).toBe('ok');
  });

  it('works without an onUsage hook', async () => {
    const service = new GeminiService({
      apiKey: 'test-key',
      fetchFn: mockGeminiFetch({ promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 }),
    });
    await expect(callJson(service)).resolves.toMatchObject({ transcript: 'ok' });
  });
});

describe('estimateGeminiCostInr', () => {
  const pricing = { inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.4, usdInr: 84 };

  it('computes per-million-token cost in INR', () => {
    // 1M input tokens at $0.10 + 0.5M output tokens at $0.40 = $0.30 -> Rs 25.20
    expect(estimateGeminiCostInr('m', 1_000_000, 500_000, pricing)).toBeCloseTo(25.2, 10);
  });

  it('returns 0 for zero tokens', () => {
    expect(estimateGeminiCostInr('m', 0, 0, pricing)).toBe(0);
  });

  it('uses the placeholder defaults when no env vars are set', () => {
    const cfg = loadGeminiPricing({});
    expect(cfg).toEqual(DEFAULT_GEMINI_PRICING);
    expect(cfg).toEqual({ inputPerMillionUsd: 0.1, outputPerMillionUsd: 0.4, usdInr: 84 });
    // 2000 prompt + 1000 output tokens: (2000*0.10 + 1000*0.40)/1e6 * 84 = 0.0006 * 84 = 0.0504
    expect(estimateGeminiCostInr('m', 2000, 1000, cfg)).toBeCloseTo(0.0504, 10);
  });

  it('reads price overrides from env and ignores invalid values', () => {
    const cfg = loadGeminiPricing({
      GEMINI_PRICE_INPUT_PER_M_USD: '0.30',
      GEMINI_PRICE_OUTPUT_PER_M_USD: '2.5',
      USD_INR: 'not-a-number',
    });
    expect(cfg.inputPerMillionUsd).toBe(0.3);
    expect(cfg.outputPerMillionUsd).toBe(2.5);
    expect(cfg.usdInr).toBe(84);
  });
});
