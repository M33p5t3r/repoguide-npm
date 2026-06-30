# RepoGuide (Node.js)

A CLI tool that scans any local codebase and generates a detailed onboarding document — the kind of walkthrough a senior dev would write for a new team member, produced automatically.

Works with **Anthropic (Claude)**, **OpenAI (GPT)**, or **Ollama (local models, no API key needed)**.

> This is the Node.js/TypeScript port of [repoguide-ai](https://pypi.org/project/repoguide-ai/) (Python). Same architecture, same output — different ecosystem.

---

## What This Demonstrates

**Business problem solved:** Onboarding to a new codebase is slow. Architecture lives in someone's head, entry points aren't obvious, and setup instructions are outdated or missing. RepoGuide reads the repo and produces a structured markdown guide covering architecture, tech stack, entry points, key patterns, setup instructions, and areas of complexity.

**Why this matters for AI engineering:** This is AI applied to a real developer workflow — not a chatbot demo. It demonstrates MCP tool orchestration, structured LLM output generation, a provider abstraction that makes the LLM swappable, and a two-pass analysis strategy that keeps token usage efficient by scanning first and reading selectively.

**Why both Python and Node:** Same tool, two ecosystems. The Python version proves the concept; the Node version proves it ports cleanly and works where JavaScript developers already live. `npx repoguide` just works — no Python install required.

---

## How It Works

RepoGuide uses a two-pass architecture:

**Pass 1 — Structural scan (no LLM, no tokens spent):**
An MCP server scans the directory tree, detects the tech stack from config files (package.json, requirements.txt, Cargo.toml, etc.), counts file types, and identifies likely entry points based on framework-specific knowledge.

**Pass 2 — Selective deep read (targeted, token-efficient):**
Based on what Pass 1 found, the agent reads only the files that matter — entry points, config files, READMEs. The LLM receives the full tree structure plus contents of key files, not the entire codebase.

**Generation:**
Everything gathered is sent to the configured LLM provider with a structured system prompt. The output is a comprehensive ONBOARDING.md written in a direct, specific tone with actual file names, function references, and code patterns.

---

## Quick Start

### 1. Install

**From npm:**
```bash
npm install -g repoguide
```

**Run without installing:**
```bash
npx repoguide
```

**From source:**
```bash
git clone https://github.com/M33p5t3r/repoguide-npm.git
cd repoguide-npm
npm install
npm run build
node bin/repoguide.js
```

### 2. Set your API key

**PowerShell:**
```powershell
$env:ANTHROPIC_API_KEY = "sk-ant-..."        # Anthropic (default)
$env:OPENAI_API_KEY = "sk-..."               # OpenAI
```

**CMD:**
```cmd
set ANTHROPIC_API_KEY=sk-ant-...
set OPENAI_API_KEY=sk-...
```

**Mac/Linux:**
```bash
export ANTHROPIC_API_KEY=sk-ant-...
export OPENAI_API_KEY=sk-...
```

### 3. Run RepoGuide

```bash
repoguide                                    # Anthropic (default)
repoguide --provider openai                  # OpenAI
repoguide --provider ollama                  # Local Ollama (no API key)
repoguide --provider ollama --model mistral  # Specific Ollama model
```

### 4. Follow the Prompts

You'll be asked for:
- **Repository path** — absolute path to any local repo
- **Ignore patterns** — optional comma-separated folder names to skip

RepoGuide scans the repo, shows what it detected, asks you to confirm, then generates and saves `ONBOARDING.md` in the target repo's root.

---

## Architecture

```
┌─────────────────────────────────────────────────────┐
│                  CLI (cli.ts)                        │
│                                                     │
│  1. Get repo path from user                         │
│  2. Connect to MCP server                           │
│  3. Call scan_repo → display detected stack          │
│  4. Confirm with user                               │
│  5. Call detect_entry_points → get reading list      │
│  6. Call read_file on each entry point               │
│  7. Send everything to LLM → generate markdown       │
│  8. Save ONBOARDING.md to the target repo            │
└────────────┬──────────────────────┬─────────────────┘
             │ MCP Protocol         │ LLM Call
             ▼                      ▼
┌────────────────────────┐  ┌──────────────────────────┐
│  MCP Server            │  │  Providers               │
│  (repo-server.ts)      │  │  (providers/*.ts)        │
│                        │  │                          │
│  scan_repo             │  │  AnthropicProvider       │
│  read_file             │  │  OpenAIProvider          │
│  detect_entry_points   │  │  OllamaProvider          │
└────────────────────────┘  └──────────────────────────┘
```

### File Map

```
repoguide-npm/
├── bin/
│   └── repoguide.js           ← shebang entry (#!/usr/bin/env node)
└── src/
    ├── cli.ts                  ← commander CLI, prompts, progress display
    ├── agent.ts                ← MCP client orchestration, two-pass pipeline
    ├── context.ts              ← prompt assembly, types
    ├── errors.ts               ← custom error hierarchy with user-friendly hints
    ├── output.ts               ← file writer
    ├── providers/
    │   ├── base.ts             ← LLMProvider interface
    │   ├── index.ts            ← registry + factory
    │   ├── anthropic.ts        ← @anthropic-ai/sdk
    │   ├── openai.ts           ← openai package
    │   └── ollama.ts           ← native fetch() to localhost
    └── server/
        └── repo-server.ts      ← MCP server with 3 tools
```

### MCP Server Tools

| Tool | Purpose | Token Cost |
|------|---------|-----------|
| `scan_repo` | Walk directory tree, detect stack from config files, count file types | Zero (pure Node) |
| `read_file` | Read a specific file with max line guard | Proportional to file size |
| `detect_entry_points` | Suggest key files based on detected frameworks | Zero (pure Node) |

### LLM Providers

| Provider | Command | API Key Required | Best For |
|----------|---------|-----------------|----------|
| Anthropic | `--provider anthropic` | Yes (`ANTHROPIC_API_KEY`) | Best output quality (default) |
| OpenAI | `--provider openai` | Yes (`OPENAI_API_KEY`) | Alternative cloud provider |
| Ollama | `--provider ollama` | No | Offline use, privacy, free |

Override the default model with `--model`:
```bash
repoguide --provider anthropic --model claude-opus-4-6
repoguide --provider openai --model gpt-4o-mini
repoguide --provider ollama --model codellama
```

### Supported Frameworks

The stack detection recognizes: Next.js, React, Vue, Nuxt, SvelteKit, Express, NestJS, FastAPI, Flask, Django, Streamlit, Astro, Remix, Gatsby, and generic Node/Python projects. Adding a new framework means adding entries to the detection maps — no logic changes needed.

---

## Adding a New Provider

1. Create a new file in `src/providers/` implementing the `LLMProvider` interface
2. Implement `generate(systemPrompt, userMessage, maxTokens): Promise<string>`
3. Implement `validateConfig(): string | null`
4. Add it to `PROVIDERS` in `src/providers/index.ts`

The MCP server, scanning logic, and output format are all provider-agnostic.

---

## Requirements

- Node.js >= 20.0.0
- An API key for Anthropic or OpenAI, **or** a local Ollama instance

---

## License

MIT
