/**
 * MCP Server — Codebase Onboarding Scanner
 * ==========================================
 * An MCP server that exposes tools for analyzing a local codebase.
 * The agent uses these tools in two passes:
 *
 *   Pass 1: scan_repo → get tree structure, detect stack, file stats
 *   Pass 2: read_file → selectively read important files the agent chooses
 *   Helper: detect_entry_points → suggest key files based on detected stack
 *
 * Built with @modelcontextprotocol/sdk (TS equivalent of Python FastMCP).
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve, extname, basename } from "node:path";
import { existsSync } from "node:fs";

// ──────────────────────────────────────────────
// DEFAULT IGNORE PATTERNS
// ──────────────────────────────────────────────

const DEFAULT_IGNORES = new Set([
  "node_modules", ".git", "__pycache__", ".next", ".nuxt",
  "dist", "build", ".cache", ".venv", "venv", "env",
  ".env", ".idea", ".vscode", ".DS_Store", "coverage",
  ".pytest_cache", ".mypy_cache", "target", "out",
  ".turbo", ".svelte-kit", "vendor", "bin", "obj",
]);

// ──────────────────────────────────────────────
// STACK DETECTION SIGNATURES
// ──────────────────────────────────────────────

const STACK_SIGNATURES: Record<string, string> = {
  "package.json": "node",
  "requirements.txt": "python",
  "pyproject.toml": "python",
  "Pipfile": "python",
  "setup.py": "python",
  "Cargo.toml": "rust",
  "go.mod": "go",
  "pom.xml": "java",
  "build.gradle": "java",
  "Gemfile": "ruby",
  "composer.json": "php",
  "pubspec.yaml": "dart",
  "Package.swift": "swift",
  "Dockerfile": "docker",
  "docker-compose.yml": "docker",
  "docker-compose.yaml": "docker",
};

// ──────────────────────────────────────────────
// FRAMEWORK DETECTION
// ──────────────────────────────────────────────

const NODE_FRAMEWORKS: Record<string, string> = {
  next: "Next.js",
  react: "React",
  vue: "Vue",
  nuxt: "Nuxt",
  svelte: "SvelteKit",
  express: "Express",
  fastify: "Fastify",
  angular: "Angular",
  astro: "Astro",
  remix: "Remix",
  gatsby: "Gatsby",
  nest: "NestJS",
};

const PYTHON_FRAMEWORKS: Record<string, string> = {
  fastapi: "FastAPI",
  flask: "Flask",
  django: "Django",
  streamlit: "Streamlit",
  gradio: "Gradio",
  tornado: "Tornado",
  starlette: "Starlette",
  anthropic: "Anthropic SDK",
  openai: "OpenAI SDK",
  langchain: "LangChain",
  mcp: "MCP (Model Context Protocol)",
};

// ──────────────────────────────────────────────
// ENTRY POINT MAPS
// ──────────────────────────────────────────────

const ENTRY_POINTS: Record<string, string[]> = {
  "Next.js": [
    "app/layout.tsx", "app/layout.jsx", "app/page.tsx", "app/page.jsx",
    "pages/_app.tsx", "pages/_app.jsx", "pages/index.tsx", "pages/index.jsx",
    "next.config.js", "next.config.mjs", "next.config.ts",
  ],
  "React": [
    "src/App.tsx", "src/App.jsx", "src/index.tsx", "src/index.jsx",
    "src/main.tsx", "src/main.jsx",
  ],
  "Vue": ["src/App.vue", "src/main.ts", "src/main.js"],
  "Nuxt": ["nuxt.config.ts", "nuxt.config.js", "app.vue", "pages/index.vue"],
  "Express": [
    "app.js", "app.ts", "server.js", "server.ts",
    "src/app.js", "src/app.ts", "src/server.js", "src/server.ts",
    "index.js", "index.ts", "src/index.js", "src/index.ts",
  ],
  "NestJS": ["src/main.ts", "src/app.module.ts", "src/app.controller.ts"],
  "FastAPI": ["main.py", "app.py", "app/main.py", "src/main.py"],
  "Flask": ["app.py", "wsgi.py", "application.py", "src/app.py"],
  "Django": ["manage.py", "urls.py", "settings.py", "config/urls.py", "config/settings.py"],
  "Streamlit": ["app.py", "main.py", "streamlit_app.py"],
  node_generic: [
    "index.js", "index.ts", "src/index.js", "src/index.ts",
    "app.js", "app.ts", "server.js", "server.ts",
  ],
  python_generic: ["main.py", "app.py", "run.py", "cli.py", "src/main.py", "src/app.py"],
};

// ──────────────────────────────────────────────
// BINARY EXTENSIONS
// ──────────────────────────────────────────────

const BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".ico", ".woff", ".woff2",
  ".ttf", ".eot", ".mp3", ".mp4", ".zip", ".tar", ".gz",
  ".pdf", ".exe", ".dll", ".so", ".pyc", ".class",
]);

// ──────────────────────────────────────────────
// HELPER FUNCTIONS
// ──────────────────────────────────────────────

interface TreeNode {
  name: string;
  type: string;
  size?: number;
  children?: TreeNode[];
}

function buildTree(rootPath: string, ignoreSet: Set<string>, maxDepth: number = 4): TreeNode {
  function walk(currentPath: string, depth: number): TreeNode {
    const name = basename(currentPath);
    const node: TreeNode = { name, type: "directory" };

    if (depth >= maxDepth) {
      node.children = [{ name: "...", type: "truncated" }];
      return node;
    }

    const children: TreeNode[] = [];
    try {
      const entries = readdirSync(currentPath).sort();
      for (const entry of entries) {
        if (ignoreSet.has(entry) || entry.startsWith(".")) continue;
        const fullPath = join(currentPath, entry);
        try {
          const stat = statSync(fullPath);
          if (stat.isDirectory()) {
            children.push(walk(fullPath, depth + 1));
          } else if (stat.isFile()) {
            children.push({ name: entry, type: "file", size: stat.size });
          }
        } catch {
          // Skip inaccessible entries
        }
      }
    } catch {
      children.push({ name: "ACCESS_DENIED", type: "error" });
    }

    node.children = children;
    return node;
  }

  return walk(rootPath, 0);
}

function countFileTypes(rootPath: string, ignoreSet: Set<string>): Record<string, number> {
  const counts: Record<string, number> = {};

  function walk(dir: string): void {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }

    for (const entry of entries) {
      if (ignoreSet.has(entry)) continue;
      const fullPath = join(dir, entry);
      try {
        const stat = statSync(fullPath);
        if (stat.isDirectory()) {
          walk(fullPath);
        } else if (stat.isFile()) {
          const ext = extname(entry).toLowerCase() || "(no extension)";
          counts[ext] = (counts[ext] ?? 0) + 1;
        }
      } catch {
        // Skip inaccessible
      }
    }
  }

  walk(rootPath);

  // Sort by count descending
  return Object.fromEntries(
    Object.entries(counts).sort(([, a], [, b]) => b - a)
  );
}

interface DetectedStack {
  languages: string[];
  frameworks: string[];
  tools: string[];
  raw_config: Record<string, string>;
}

function detectStack(rootPath: string): DetectedStack {
  const languages = new Set<string>();
  const frameworks: string[] = [];
  const tools: string[] = [];
  const rawConfig: Record<string, string> = {};

  for (const [filename, lang] of Object.entries(STACK_SIGNATURES)) {
    const filepath = join(rootPath, filename);
    if (!existsSync(filepath)) continue;

    if (lang === "docker") {
      tools.push("Docker");
    } else {
      languages.add(lang);
    }

    try {
      const content = readFileSync(filepath, "utf-8");
      rawConfig[filename] = content;
      const contentLower = content.toLowerCase();

      if (filename === "package.json") {
        for (const [key, framework] of Object.entries(NODE_FRAMEWORKS)) {
          if (contentLower.includes(`"${key}"`)) {
            frameworks.push(framework);
          }
        }
        if (contentLower.includes('"typescript"')) languages.add("typescript");
        if (contentLower.includes('"tailwindcss"')) tools.push("Tailwind CSS");
      } else if (["requirements.txt", "Pipfile", "pyproject.toml"].includes(filename)) {
        for (const [key, framework] of Object.entries(PYTHON_FRAMEWORKS)) {
          if (contentLower.includes(key)) {
            frameworks.push(framework);
          }
        }
      }
    } catch {
      rawConfig[filename] = "(could not read)";
    }
  }

  return {
    languages: [...languages].sort(),
    frameworks: [...new Set(frameworks)].sort(),
    tools: [...new Set(tools)].sort(),
    raw_config: rawConfig,
  };
}

/**
 * Read package.json and return declared entry files, using the manifest's own
 * truth instead of guessing filenames:
 *   - the "main" field
 *   - the script file referenced by scripts.start / scripts.dev
 *     (e.g. "node service/app.js" -> "service/app.js")
 * Returns repo-relative paths, de-duplicated, in priority order.
 */
function entryPointsFromPackageJson(rootPath: string): string[] {
  const pkgPath = join(rootPath, "package.json");
  if (!existsSync(pkgPath)) return [];

  let data: { main?: unknown; scripts?: Record<string, unknown> };
  try {
    data = JSON.parse(readFileSync(pkgPath, "utf-8"));
  } catch {
    return [];
  }

  const candidates: string[] = [];

  if (typeof data.main === "string" && data.main.trim()) {
    candidates.push(data.main.trim());
  }

  const scripts = data.scripts;
  if (scripts && typeof scripts === "object") {
    for (const scriptName of ["start", "dev"]) {
      const cmd = scripts[scriptName];
      if (typeof cmd !== "string") continue;
      // Pull the first token ending in a JS-ish extension out of the command.
      for (const token of cmd.split(/\s+/)) {
        if (/\.(js|ts|mjs|cjs)$/.test(token)) {
          candidates.push(token);
          break;
        }
      }
    }
  }

  // De-duplicate while preserving order.
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const c of candidates) {
    const norm = c.replace(/^\.\//, "");
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      ordered.push(norm);
    }
  }
  return ordered;
}

// ──────────────────────────────────────────────
// MCP SERVER SETUP
// ──────────────────────────────────────────────

const server = new Server(
  { name: "repo_scanner", version: "0.1.0" },
  { capabilities: { tools: {} } }
);

// ──── List Tools ────

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "scan_repo",
      description:
        "Scan a local repository and return its structure, tech stack, and file statistics.",
      inputSchema: {
        type: "object" as const,
        properties: {
          path: {
            type: "string",
            description: "Absolute path to the local repository to scan.",
          },
          ignore_patterns: {
            type: "array",
            items: { type: "string" },
            description: "Additional folder/file names to ignore during scan.",
          },
        },
        required: ["path"],
      },
    },
    {
      name: "read_file",
      description:
        "Read the contents of a specific file, with a line limit for safety.",
      inputSchema: {
        type: "object" as const,
        properties: {
          path: {
            type: "string",
            description: "Absolute path to the file to read.",
          },
          max_lines: {
            type: "number",
            description: "Maximum number of lines to return (default 500).",
          },
        },
        required: ["path"],
      },
    },
    {
      name: "detect_entry_points",
      description:
        "Given the detected stack, return a list of likely entry point files.",
      inputSchema: {
        type: "object" as const,
        properties: {
          repo_path: {
            type: "string",
            description: "Absolute path to the repository root.",
          },
          detected_stack: {
            type: "array",
            items: { type: "string" },
            description:
              "List of detected frameworks/languages from scan_repo results.",
          },
        },
        required: ["repo_path", "detected_stack"],
      },
    },
  ],
}));

// ──── Call Tool ────

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  switch (name) {
    case "scan_repo":
      return handleScanRepo(args as { path: string; ignore_patterns?: string[] });
    case "read_file":
      return handleReadFile(args as { path: string; max_lines?: number });
    case "detect_entry_points":
      return handleDetectEntryPoints(
        args as { repo_path: string; detected_stack: string[] }
      );
    default:
      return {
        content: [{ type: "text" as const, text: JSON.stringify({ error: `Unknown tool: ${name}` }) }],
      };
  }
});

// ──── Tool Handlers ────

function handleScanRepo(args: { path: string; ignore_patterns?: string[] }) {
  const repoPath = resolve(args.path);

  if (!existsSync(repoPath)) {
    return textResult({ error: `Path does not exist: ${args.path}` });
  }

  try {
    const stat = statSync(repoPath);
    if (!stat.isDirectory()) {
      return textResult({ error: `Path is not a directory: ${args.path}` });
    }
  } catch {
    return textResult({ error: `Cannot access path: ${args.path}` });
  }

  const ignoreSet = new Set(DEFAULT_IGNORES);
  if (args.ignore_patterns) {
    for (const p of args.ignore_patterns) ignoreSet.add(p);
  }

  const tree = buildTree(repoPath, ignoreSet);
  const fileTypes = countFileTypes(repoPath, ignoreSet);
  const stack = detectStack(repoPath);
  const totalFiles = Object.values(fileTypes).reduce((sum, n) => sum + n, 0);

  return textResult({
    repo_name: basename(repoPath),
    repo_path: repoPath,
    total_files: totalFiles,
    file_types: fileTypes,
    detected_stack: stack,
    tree,
  });
}

function handleReadFile(args: { path: string; max_lines?: number }) {
  const filePath = resolve(args.path);
  const maxLines = args.max_lines ?? 500;

  if (!existsSync(filePath)) {
    return textResult({ error: `File does not exist: ${args.path}` });
  }

  try {
    const stat = statSync(filePath);
    if (!stat.isFile()) {
      return textResult({ error: `Path is not a file: ${args.path}` });
    }
  } catch {
    return textResult({ error: `Cannot access: ${args.path}` });
  }

  const ext = extname(filePath).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) {
    return textResult({
      error: `Binary file, cannot read as text: ${basename(filePath)}`,
      file_type: ext,
    });
  }

  try {
    const content = readFileSync(filePath, "utf-8");
    const allLines = content.split("\n");
    const totalLines = allLines.length;
    const truncated = totalLines > maxLines;
    const lines = truncated ? allLines.slice(0, maxLines) : allLines;

    return textResult({
      file: basename(filePath),
      path: filePath,
      total_lines: totalLines,
      returned_lines: lines.length,
      truncated,
      content: lines.join("\n"),
    });
  } catch (err) {
    return textResult({ error: `Failed to read file: ${err}` });
  }
}

function handleDetectEntryPoints(args: { repo_path: string; detected_stack: string[] }) {
  const rootPath = resolve(args.repo_path);

  if (!existsSync(rootPath)) {
    return textResult({ error: `Path does not exist: ${args.repo_path}` });
  }

  const foundEntries: Array<{
    path: string;
    relative: string;
    framework: string;
    size: number;
  }> = [];
  const checkedFrameworks: string[] = [];

  for (const framework of args.detected_stack) {
    const candidates = ENTRY_POINTS[framework] ?? [];
    checkedFrameworks.push(framework);

    for (const candidate of candidates) {
      const fullPath = join(rootPath, candidate);
      if (existsSync(fullPath)) {
        try {
          const stat = statSync(fullPath);
          foundEntries.push({
            path: fullPath,
            relative: candidate,
            framework,
            size: stat.size,
          });
        } catch {
          // Skip inaccessible
        }
      }
    }
  }

  // Manifest-declared entries: trust package.json over filename guessing.
  if (foundEntries.length === 0) {
    for (const declared of entryPointsFromPackageJson(rootPath)) {
      const fullPath = join(rootPath, declared);
      if (existsSync(fullPath)) {
        try {
          const stat = statSync(fullPath);
          if (stat.isFile()) {
            foundEntries.push({
              path: fullPath,
              relative: declared,
              framework: "node (package.json)",
              size: stat.size,
            });
          }
        } catch {
          // Skip inaccessible
        }
      }
    }
  }

  // Fallback to generic entry points
  if (foundEntries.length === 0) {
    const stackLower = args.detected_stack.map((s) => s.toLowerCase());
    let fallbackKey: string | null = null;

    if (stackLower.some((l) => ["node", "typescript", "javascript"].includes(l))) {
      fallbackKey = "node_generic";
    } else if (stackLower.some((l) => l === "python")) {
      fallbackKey = "python_generic";
    }

    if (fallbackKey) {
      for (const candidate of ENTRY_POINTS[fallbackKey] ?? []) {
        const fullPath = join(rootPath, candidate);
        if (existsSync(fullPath)) {
          try {
            foundEntries.push({
              path: fullPath,
              relative: candidate,
              framework: "generic",
              size: statSync(fullPath).size,
            });
          } catch {
            // Skip
          }
        }
      }
    }
  }

  // Always check for README
  for (const readmeName of ["README.md", "readme.md", "README.rst", "README.txt", "README"]) {
    const readmePath = join(rootPath, readmeName);
    if (existsSync(readmePath)) {
      try {
        foundEntries.push({
          path: readmePath,
          relative: readmeName,
          framework: "documentation",
          size: statSync(readmePath).size,
        });
      } catch {
        // Skip
      }
      break;
    }
  }

  return textResult({
    checked_frameworks: checkedFrameworks,
    entry_points: foundEntries,
    suggestion:
      "Read these files first to understand the project architecture. " +
      "Start with the entry points, then follow imports.",
  });
}

function textResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

// ──────────────────────────────────────────────
// RUN THE SERVER
// ──────────────────────────────────────────────

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Server failed to start:", err);
  process.exit(1);
});
