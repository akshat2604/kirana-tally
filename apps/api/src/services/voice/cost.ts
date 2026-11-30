import { type GeminiPricingConfig, loadGeminiPricing } from '../../config.js';

/** Token usage reported by Gemini for one generateContent call. */
export interface GeminiUsage {
  /** Shop whose parse made the call, when the caller passed a shop context. */
  shopId?: string;
  model: string;
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  /** Estimated cost in INR from the placeholder/configured price env vars. */
  estimatedCostInr: number;
}

/**
 * Estimates the INR cost of one call from token counts. Prices come from
 * GEMINI_PRICE_INPUT_PER_M_USD, GEMINI_PRICE_OUTPUT_PER_M_USD and USD_INR.
 * The defaults (0.10 / 0.40 USD per million tokens, 84 INR per USD) are
 * PLACEHOLDERS, not verified Google prices. The rate is currently flat across
 * models; `model` is kept so per-model pricing can be added without a signature change.
 */
export function estimateGeminiCostInr(
  model: string,
  promptTokens: number,
  outputTokens: number,
  pricing: GeminiPricingConfig = loadGeminiPricing(),
): number {
  void model;
  const usd =
    (promptTokens / 1_000_000) * pricing.inputPerMillionUsd +
    (outputTokens / 1_000_000) * pricing.outputPerMillionUsd;
  return usd * pricing.usdInr;
}
