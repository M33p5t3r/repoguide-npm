/**
 * RepoGuide Error Types
 * =====================
 * Custom errors with user-friendly messages.
 * Each error knows how to explain itself to a non-technical user.
 */

export class RepoGuideError extends Error {
  hint?: string;

  constructor(message: string, hint?: string) {
    super(message);
    this.name = "RepoGuideError";
    this.hint = hint;
  }

  display(): string {
    const lines = [`  ✗ ${this.message}`];
    if (this.hint) {
      lines.push(`    → ${this.hint}`);
    }
    return lines.join("\n");
  }
}

// ──── Provider Errors ────

export class ProviderAuthError extends RepoGuideError {
  constructor(message: string, hint?: string) {
    super(message, hint);
    this.name = "ProviderAuthError";
  }
}

export class ProviderQuotaError extends RepoGuideError {
  constructor(message: string, hint?: string) {
    super(message, hint);
    this.name = "ProviderQuotaError";
  }
}

export class ProviderConnectionError extends RepoGuideError {
  constructor(message: string, hint?: string) {
    super(message, hint);
    this.name = "ProviderConnectionError";
  }
}

export class ProviderModelError extends RepoGuideError {
  constructor(message: string, hint?: string) {
    super(message, hint);
    this.name = "ProviderModelError";
  }
}

// ──── Scan Errors ────

export class ScanError extends RepoGuideError {
  constructor(message: string, hint?: string) {
    super(message, hint);
    this.name = "ScanError";
  }
}

export class InvalidPathError extends RepoGuideError {
  constructor(message: string, hint?: string) {
    super(message, hint);
    this.name = "InvalidPathError";
  }
}

// ──── MCP Errors ────

export class MCPConnectionError extends RepoGuideError {
  constructor(message: string, hint?: string) {
    super(message, hint);
    this.name = "MCPConnectionError";
  }
}

export class MCPToolError extends RepoGuideError {
  constructor(message: string, hint?: string) {
    super(message, hint);
    this.name = "MCPToolError";
  }
}

// ──── Output Errors ────

export class OutputWriteError extends RepoGuideError {
  constructor(message: string, hint?: string) {
    super(message, hint);
    this.name = "OutputWriteError";
  }
}
