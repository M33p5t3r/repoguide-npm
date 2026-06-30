/**
 * Provider Registry
 * ==================
 * Central registry and factory for all LLM providers.
 */

export type { LLMProvider } from "./base.js";
export { AnthropicProvider } from "./anthropic.js";
export { OpenAIProvider } from "./openai.js";
export { OllamaProvider } from "./ollama.js";

import type { LLMProvider } from "./base.js";
import { AnthropicProvider } from "./anthropic.js";
import { OpenAIProvider } from "./openai.js";
import { OllamaProvider } from "./ollama.js";

type ProviderFactory = (model?: string) => LLMProvider;

export const PROVIDERS: Record<string, ProviderFactory> = {
  anthropic: (model) => new AnthropicProvider(model),
  openai: (model) => new OpenAIProvider(model),
  ollama: (model) => new OllamaProvider(model),
};

export const DEFAULT_PROVIDER = "anthropic";

export function getProvider(name: string, model?: string): LLMProvider {
  const factory = PROVIDERS[name];
  if (!factory) {
    const available = Object.keys(PROVIDERS).join(", ");
    throw new Error(`Unknown provider '${name}'. Available: ${available}`);
  }
  return factory(model);
}
