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

// ──── System Prompt ────

export const SYSTEM_PROMPT = `You are a senior developer writing an onboarding document for a codebase.
You will receive:
- A repository scan (tree structure, tech stack, file statistics)
- A list of detected entry points
- The contents of key files

From this, generate a comprehensive ONBOARDING.md document in markdown format.

Structure the document with these sections:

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
A quick-reference table of the most important files and what they do.

Write in a clear, direct tone. Be specific — reference actual file names,
function names, and code patterns you see in the provided file contents.
Do not invent or hallucinate details that aren't in the provided context.`;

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
