/**
 * Ollama Provider (Local)
 * ========================
 * Uses native fetch() to talk to a local Ollama instance.
 * No external dependencies needed.
 */

import type { LLMProvider } from "./base.js";
import {
  ProviderConnectionError,
  ProviderModelError,
} from "../errors.js";

interface OllamaChatResponse {
  message?: { content?: string };
}

export class OllamaProvider implements LLMProvider {
  private model: string;
  private baseUrl: string;

  constructor(model: string = "codellama", baseUrl: string = "http://localhost:11434") {
    this.model = model;
    this.baseUrl = baseUrl;
  }

  validateConfig(): string | null {
    // We can't do a sync check here, so we'll validate on first call.
    // But we can at least check the URL format.
    try {
      new URL(this.baseUrl);
      return null;
    } catch {
      return `Invalid Ollama URL: ${this.baseUrl}`;
    }
  }

  async generate(
    systemPrompt: string,
    userMessage: string,
    maxTokens: number = 8192
  ): Promise<string> {
    // Pre-flight check: is Ollama running?
    try {
      await fetch(`${this.baseUrl}/api/tags`, { signal: AbortSignal.timeout(3000) });
    } catch {
      throw new ProviderConnectionError(
        `Ollama not running at ${this.baseUrl}.`,
        `Install: https://ollama.ai\n    ollama pull ${this.model}\n    ollama serve`
      );
    }

    // Make the chat request
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: this.model,
          stream: false,
          options: { num_predict: maxTokens },
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userMessage },
          ],
        }),
      });
    } catch {
      throw new ProviderConnectionError(
        "Lost connection to Ollama.",
        "Make sure Ollama is still running: ollama serve"
      );
    }

    if (response.status === 404) {
      throw new ProviderModelError(
        `Model '${this.model}' not found in Ollama.`,
        `Pull it first: ollama pull ${this.model}`
      );
    }

    if (!response.ok) {
      throw new ProviderConnectionError(
        `Ollama returned HTTP ${response.status}.`,
        "Make sure Ollama is running: ollama serve"
      );
    }

    const data = (await response.json()) as OllamaChatResponse;
    return data.message?.content ?? "";
  }
}
