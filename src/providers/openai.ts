/**
 * OpenAI Provider (GPT)
 * =======================
 * Uses the openai package for LLM calls.
 */

import type { LLMProvider } from "./base.js";
import {
  ProviderAuthError,
  ProviderQuotaError,
  ProviderConnectionError,
  ProviderModelError,
} from "../errors.js";

export class OpenAIProvider implements LLMProvider {
  private model: string;

  constructor(model: string = "gpt-4o") {
    this.model = model;
  }

  validateConfig(): string | null {
    if (!process.env.OPENAI_API_KEY) {
      return (
        "OPENAI_API_KEY not set.\n" +
        "  Get your key at: https://platform.openai.com/api-keys\n" +
        "    PowerShell: $env:OPENAI_API_KEY=\"sk-...\"\n" +
        "    CMD:        set OPENAI_API_KEY=sk-...\n" +
        "    Mac/Linux:  export OPENAI_API_KEY=sk-..."
      );
    }
    return null;
  }

  async generate(
    systemPrompt: string,
    userMessage: string,
    maxTokens: number = 8192
  ): Promise<string> {
    const { default: OpenAI } = await import("openai");
    const client = new OpenAI();

    try {
      const response = await client.chat.completions.create({
        model: this.model,
        max_tokens: maxTokens,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userMessage },
        ],
      });

      return response.choices[0]?.message?.content ?? "";
    } catch (err: unknown) {
      const errorStr = String(err).toLowerCase();

      if (errorStr.includes("authentication") || errorStr.includes("api_key") || errorStr.includes("401")) {
        throw new ProviderAuthError(
          "OpenAI API key is invalid.",
          "Check your key at https://platform.openai.com/api-keys"
        );
      }
      if (errorStr.includes("rate_limit") || errorStr.includes("429")) {
        throw new ProviderQuotaError(
          "OpenAI rate limit reached.",
          "Wait a moment and try again."
        );
      }
      if (errorStr.includes("insufficient_quota") || errorStr.includes("billing") || errorStr.includes("quota")) {
        throw new ProviderQuotaError(
          "OpenAI quota exceeded — insufficient funds.",
          "Add credits at https://platform.openai.com/account/billing"
        );
      }
      if (errorStr.includes("model_not_found") || (errorStr.includes("model") && errorStr.includes("404"))) {
        throw new ProviderModelError(
          `Model '${this.model}' not found.`,
          "Try: gpt-4o, gpt-4o-mini, gpt-4-turbo"
        );
      }
      if (errorStr.includes("connection") || errorStr.includes("timeout")) {
        throw new ProviderConnectionError(
          "Cannot reach the OpenAI API.",
          "Check your internet connection."
        );
      }

      throw new ProviderConnectionError(
        `OpenAI API error: ${err}`,
        "Check https://status.openai.com/ for outages."
      );
    }
  }
}
