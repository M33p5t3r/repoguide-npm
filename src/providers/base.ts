/**
 * LLM Provider Interface
 * =======================
 * Base interface for all LLM providers.
 */

export interface LLMProvider {
  generate(
    systemPrompt: string,
    userMessage: string,
    maxTokens?: number
  ): Promise<string>;

  validateConfig(): string | null;
}
