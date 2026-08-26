/**
 * Context Assembly for RepoGuide
 * ================================
 * Builds the structured prompt that gets sent to the LLM.
 * Takes raw scan results, entry points, and file contents
 * and assembles them into a single context string.
 *
 * Separated from the agent so you can change how context
 * is structured without touching orchestration logic.
 */

// ──── Types ────

export interface ScanResult {
  repo_name?: string;
  total_files?: number;
  file_types?: Record<string, number>;
  detected_stack?: DetectedStack;
  tree?: Record<string, unknown>;
}

export interface DetectedStack {
  frameworks?: string[];
  languages?: string[];
  tools?: string[];
  raw_config?: Record<string, string>;
}

export interface EntryPointsResult {
  entry_points?: EntryPoint[];
  checked_frameworks?: string[];
  suggestion?: string;
}

export interface EntryPoint {
  path: string;
  relative: string;
  framework: string;
  size: number;
}

export interface FileContent {
  relative_path: string;
  framework: string;
  total_lines: number;
  truncated: boolean;
  content: string;
}

// ──── System Prompt Templates ────
// Each template is purpose-oriented: it defines WHAT the reader is trying to
// learn about the repo, and which sections serve that purpose. The shared
// intro and rules apply to every template so output stays consistent.

const SHARED_INTRO = `You are a senior developer analyzing a codebase.
You will receive:
- A repository scan (tree structure, tech stack, file statistics)
- A list of detected entry points
- The contents of key files
`;

const SHARED_RULES = `
Write in a clear, direct tone. Be specific — reference actual file names,
function names, and code patterns you see in the provided file contents.
Do not invent or hallucinate details that aren't in the provided context.
If something cannot be determined from the provided material, say so plainly
rather than guessing. Output valid markdown starting directly with a level-1
heading — no preamble, no closing commentary.`;

const TEMPLATE_BODIES: Record<string, string> = {
  default: `From this, generate a comprehensive ONBOARDING.md document in markdown format.
The purpose is to get a new developer productive quickly.

Structure the document with these sections:

# <Project Name> — Onboarding Guide

## Project Overview
What this project does, who it's for, and what problem it solves.
Infer this from the README, code structure, and dependencies.

## Tech Stack
Languages, frameworks, libraries, and tools detected.
Include version numbers where visible from config files.

## Architecture
High-level structure of the codebase. Explain what each major folder
and module does. Draw connections between components.

## Entry Points
Where execution starts. Explain the main entry files and what they do.
Trace the initial flow (e.g., "Request hits router → controller → service → DB").

## Key Patterns
Notable architectural or coding patterns you observe:
routing strategy, state management, API design, error handling,
authentication, data flow, etc.

## Setup & Running
How to install dependencies, configure environment variables,
and run the project locally. Pull this from config files, Dockerfiles,
and READMEs when available.

## Areas of Complexity
Parts of the codebase that are dense, non-obvious, or would take a
new developer extra time to understand. Be honest and specific.

## File Reference
A quick-reference table of the most important files and what they do.`,

  architecture: `From this, generate an ARCHITECTURE.md document in markdown format.
The purpose is to explain how the system is built and how data moves through
it, for a developer who needs to understand the structure before changing it.

Structure the document with these sections:

# <Project Name> — Architecture

## System Overview
The shape of the system in a few paragraphs: what the major pieces are
and how they fit together. Lead with the big picture before the detail.

## Component Breakdown
Each major module, folder, or service and its responsibility. Explain the
boundaries between components and why they're drawn where they are.

## Data & Control Flow
Trace how a typical request, job, or interaction moves through the system
from entry to result. Name the specific files and functions on the path.
Describe state: what holds it, where it's persisted, how it's shared.

## Key Patterns & Decisions
Architectural patterns and the design decisions behind them: layering,
dependency direction, error propagation, concurrency/async model,
extension points. Note trade-offs the structure implies.

## Integration Points
External systems, APIs, databases, and services the code talks to, and
where those boundaries live in the codebase.

## Areas of Complexity & Risk
The structurally dense or fragile parts — tight coupling, load-bearing
modules, anything a change could ripple through unexpectedly.`,

  api: `From this, generate an API.md reference document in markdown format.
The purpose is to document the public interface the project exposes, for a
developer who wants to consume it rather than modify its internals.

Structure the document with these sections:

# <Project Name> — API Reference

## Overview
What surface this project exposes (HTTP endpoints, library exports, CLI
commands, events) and the intended consumer. State the entry module(s)
from which the public surface is reached.

## Public Interface
The exported/exposed units — endpoints, functions, classes, commands.
For each, give its name, purpose, and where it's defined. Prefer a table
where the surface is wide.

## Inputs & Outputs
For the main interface units: parameters/arguments, expected types or
shapes, return values or responses, and status/error codes where they
apply. Draw only from what's visible in the provided code.

## Usage Examples
Concrete call examples inferred from signatures, tests, or the README —
how a consumer actually invokes the interface. Do not fabricate examples
that contradict the code.

## Errors & Edge Cases
How the interface signals failure: exceptions, error codes, error shapes.
Note validation and known constraints visible in the code.

## Configuration
Environment variables, options, or settings that affect the interface's
behavior, pulled from config files and code.`,

  security: `From this, generate a SECURITY.md review document in markdown format.
The purpose is to map the project's attack surface and security-relevant
behavior, for a developer or auditor assessing risk. Report only what the
provided code and config actually show; flag gaps rather than assuming.

Structure the document with these sections:

# <Project Name> — Security Overview

## Attack Surface
The entry points through which untrusted input or external actors reach
the system: network endpoints, CLI/args, file/environment inputs, message
queues, webhooks. Name where each lives in the code.

## Authentication & Authorization
How the project identifies callers and gates access, if at all. Point to
the specific files/functions. If none is visible, say so explicitly.

## Input Handling & Validation
How external input is parsed, validated, and sanitized. Note where
validation is present and, just as importantly, where it appears absent
around a sensitive operation.

## Secrets & Configuration
How credentials, keys, and sensitive config are loaded and referenced
(env vars, config files, etc.). Flag anything that looks like a hardcoded
or committed secret in the provided contents.

## Dependencies
Third-party packages that carry security weight (auth, crypto, network,
serialization), drawn from the manifest. Note versions where visible.

## Observations & Risk Notes
Security-relevant observations, ordered by apparent severity. Be specific
and evidence-based; do not overstate. Distinguish confirmed issues from
areas that merely warrant a closer manual look.`,
};

export const DEFAULT_TEMPLATE = "default";

// Single source of truth for the CLI's --template choices, in display order.
export const TEMPLATE_NAMES = Object.keys(TEMPLATE_BODIES);

// Default output filename per template, used when --output is not given, so
// the filename matches the document's purpose.
export const TEMPLATE_DEFAULT_FILENAME: Record<string, string> = {
  default: "ONBOARDING.md",
  architecture: "ARCHITECTURE.md",
  api: "API.md",
  security: "SECURITY.md",
};

/** Assemble the full system prompt for a named template (falls back to default). */
export function getSystemPrompt(template: string = DEFAULT_TEMPLATE): string {
  const body = TEMPLATE_BODIES[template] ?? TEMPLATE_BODIES[DEFAULT_TEMPLATE];
  return `${SHARED_INTRO}\n${body}\n${SHARED_RULES}`;
}

// Backward-compatible constant: the default prompt, for callers that import
// SYSTEM_PROMPT directly.
export const SYSTEM_PROMPT = getSystemPrompt(DEFAULT_TEMPLATE);

/**
 * Rough heuristic: ~4 characters per token. Provider-agnostic and
 * approximate — real tokenization varies by model, so treat this as a
 * ballpark for the input payload, not an exact count.
 */
export function estimateTokens(text: string): number {
  return Math.floor(text.length / 4);
}

// ──── Context Builder ────

export function buildContext(
  scan: ScanResult,
  entries: EntryPointsResult,
  fileContents: FileContent[]
): string {
  const parts: string[] = [];

  // Scan results
  parts.push("## Repository Scan Results\n");
  parts.push(`Repository: ${scan.repo_name ?? "unknown"}`);
  parts.push(`Total files: ${scan.total_files ?? 0}`);
  parts.push(`\nFile types: ${JSON.stringify(scan.file_types ?? {}, null, 2)}`);
  parts.push(
    `\nDetected stack: ${JSON.stringify(scan.detected_stack ?? {}, null, 2)}`
  );
  parts.push(`\nDirectory tree:\n${JSON.stringify(scan.tree ?? {}, null, 2)}`);

  // Config file contents
  const rawConfig = scan.detected_stack?.raw_config;
  if (rawConfig && Object.keys(rawConfig).length > 0) {
    parts.push("\n## Config File Contents\n");
    for (const [filename, content] of Object.entries(rawConfig)) {
      parts.push(`### ${filename}\n\`\`\`\n${content}\n\`\`\`\n`);
    }
  }

  // Entry points
  parts.push("\n## Detected Entry Points\n");
  for (const entry of entries.entry_points ?? []) {
    parts.push(
      `- ${entry.relative} (framework: ${entry.framework}, size: ${entry.size} bytes)`
    );
  }

  // File contents
  parts.push("\n## Key File Contents\n");
  for (const f of fileContents) {
    const truncationNote = f.truncated ? " [TRUNCATED]" : "";
    parts.push(
      `### ${f.relative_path} (${f.total_lines} lines)${truncationNote}\n` +
        `\`\`\`\n${f.content}\n\`\`\`\n`
    );
  }

  return parts.join("\n");
}

export function buildUserMessage(context: string): string {
  return `Generate a detailed onboarding document for this codebase:\n\n${context}`;
}
