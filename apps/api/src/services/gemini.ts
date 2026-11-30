export { GeminiService, parseVoiceOrder, parseBillImage } from './voice/client.js';
export { detectSpokenCorrection, consolidateLineActions } from './voice/corrections.js';
export { readGeminiExtraction } from './voice/rawExtraction.js';
export type { BillImageMode, GeminiServiceOptions, ShopCatalogContext, VoiceOrderInput, CartContextLine, VoiceLineAction, BillImageInput, PartyCandidateSummary, ParsedPartyResolution, ItemCandidateSummary, ParsedLineResolution, AiParseResult, RawExtractedLine, RawGeminiExtraction } from './voice/types.js';
export { estimateGeminiCostInr } from './voice/cost.js';
export type { GeminiUsage } from './voice/cost.js';
