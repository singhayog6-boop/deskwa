// Current provider models (verified against official docs on 2026-12-29):
// - Gemini 2.0 Flash shut down 2026-06-01 -> gemini-3.8-flash
// - Groq llama-3.3-70b-versatile shut down 2026-08-16 -> openai/gpt-oss-120b
// - OpenRouter openrouter/free is the current free-model router
export const DEFAULT_AI_MODELS: Record<string, string> = {
  gemini: 'gemini-3.8-flash',
  groq: 'openai/gpt-oss-120b',
  openrouter: 'openrouter/free',
};

export function getDefaultAiModel(provider: string): string {
  return DEFAULT_AI_MODELS[String(provider || '').toLowerCase()] || DEFAULT_AI_MODELS.gemini;
}
