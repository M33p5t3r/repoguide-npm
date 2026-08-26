/**
 * Anthropic Provider (Claude)
 * ============================
 * Uses @anthropic-ai/sdk for LLM calls.
 */

import type { LLMProvider } from "./base.js";
import {
  ProviderAuthError,
  ProviderQuotaError,
  ProviderConnectionError,
  ProviderModelError,
} from "../errors.js";

export class AnthropicProvider implements LLMProvider {
  private model: string;

  constructor(model: string = "claude-sonnet-4-6") {
    this.model = model;
  }

  validateConfig(): string | null {
    if (!process.env.ANTHROPIC_API_KEY) {
      return (
        "ANTHROPIC_API_KEY not set.\n" +
        "  Get your key at: https://console.anthropic.com/\n" +
        "    PowerShell: $env:ANTHROPIC_API_KEY=\"sk-ant-...\"\n" +
        "    CMD:        set ANTHROPIC_API_KEY=sk-ant-...\n" +
        "    Mac/Linux:  export ANTHROPIC_API_KEY=sk-ant-..."
      );
    }
    return null;
  }

  async generate(
    systemPrompt: string,
    userMessage: string,
    maxTokens: number = 8192
  ): Promise<string> {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const client = new Anthropic();

    try {
      const response = await client.messages.create({
        model: this.model,
        max_tokens: maxTokens,
        system: systemPrompt,
        messages: [{ role: "user", content: userMessage }],
      });

      return response.content
        .filter((block) => block.type === "text")
        .map((block) => "text" in block ? block.text : "")
        .join("\n");
    } catch (err: unknown) {
      const errorStr = String(err).toLowerCase();

      if (errorStr.includes("authentication") || errorStr.includes("api_key") || errorStr.includes("401")) {
        throw new ProviderAuthError(
          "Anthropic API key is invalid.",
          "Check your key at https://console.anthropic.com/"
        );
      }
      if (errorStr.includes("rate_limit") || errorStr.includes("429")) {
        throw new ProviderQuotaError(
          "Anthropic rate limit reached.",
          "Wait a moment and try again, or check your plan limits."
        );
      }
      if (errorStr.includes("insufficient") || errorStr.includes("billing") || errorStr.includes("quota")) {
        throw new ProviderQuotaError(
          "Anthropic quota exceeded.",
          "Check your billing at https://console.anthropic.com/"
        );
      }
      if (errorStr.includes("not_found") || (errorStr.includes("model") && errorStr.includes("404"))) {
        throw new ProviderModelError(
          `Model '${this.model}' not found.`,
          "Try: claude-sonnet-4-6, claude-haiku-4-5-20251001"
        );
      }
      if (errorStr.includes("connection") || errorStr.includes("timeout")) {
        throw new ProviderConnectionError(
          "Cannot reach the Anthropic API.",
          "Check your internet connection."
        );
      }

      throw new ProviderConnectionError(
        `Anthropic API error: ${err}`,
        "Check https://status.anthropic.com/ for outages."
      );
    }
  }
}
