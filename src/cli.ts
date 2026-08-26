/**
 * RepoGuide CLI
 * ==============
 * Handles all user interaction: argument parsing, prompts, progress
 * display, and clean error output. Calls the agent for orchestration.
 */

import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { resolve, dirname, join } from "node:path";
import { existsSync, statSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Command, Option } from "commander";
import { OnboardingAgent } from "./agent.js";
import { getProvider, PROVIDERS, DEFAULT_PROVIDER } from "./providers/index.js";
import { RepoGuideError } from "./errors.js";
import {
  TEMPLATE_NAMES,
  DEFAULT_TEMPLATE,
  TEMPLATE_DEFAULT_FILENAME,
  getSystemPrompt,
  buildContext,
  buildUserMessage,
  estimateTokens,
} from "./context.js";
import type { ScanResult, EntryPointsResult, FileContent } from "./context.js";

// Single source of truth for the version: read it from package.json at runtime
// so it never drifts from the published package version.
const VERSION = (
  JSON.parse(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../package.json"), "utf8")
  ) as { version: string }
).version;

// ──── Readline Helper ────

function createRL() {
  return createInterface({ input: stdin, output: stdout });
}

async function prompt(rl: ReturnType<typeof createRL>, question: string): Promise<string> {
  const answer = await rl.question(question);
  return answer.trim();
}

// ──── Banner ────

function printBanner(providerName: string, model?: string): void {
  console.log("\n╔═══════════════════════════════════╗");
  console.log("║           RepoGuide               ║");
  console.log("║   Codebase Onboarding Generator   ║");
  console.log("╚═══════════════════════════════════╝");
  console.log(`  Provider: ${providerName}${model ? ` (${model})` : ""}`);
}

// ──── User Input ────

async function getRepoPath(rl: ReturnType<typeof createRL>): Promise<string> {
  const repoPath = await prompt(rl, "\n  Enter the path to the repository: ");

  if (!repoPath) {
    console.log("  No path provided. Exiting.");
    process.exit(0);
  }

  return validateRepoPath(repoPath);
}

function validateRepoPath(repoPath: string): string {
  const resolved = resolve(repoPath);

  if (!existsSync(resolved)) {
    console.log(`  ✗ Path does not exist: ${repoPath}`);
    process.exit(1);
  }

  try {
    if (!statSync(resolved).isDirectory()) {
      console.log(`  ✗ Path is not a directory: ${repoPath}`);
      process.exit(1);
    }
  } catch {
    console.log(`  ✗ Cannot access path: ${repoPath}`);
    process.exit(1);
  }

  return resolved;
}

async function getIgnorePatterns(rl: ReturnType<typeof createRL>): Promise<string[] | undefined> {
  const extra = await prompt(rl, "  Folders to ignore (comma-separated, or Enter to skip): ");
  if (extra) {
    return extra.split(",").map((p) => p.trim()).filter(Boolean);
  }
  return undefined;
}

async function confirmDetection(
  rl: ReturnType<typeof createRL>,
  scan: ScanResult,
  assumeYes = false
): Promise<boolean> {
  const detectedStack = scan.detected_stack ?? {};

  const allDetected = [
    ...(detectedStack.frameworks ?? []),
    ...(detectedStack.languages ?? []),
    ...(detectedStack.tools ?? []),
  ];

  const summary = allDetected.length > 0
    ? allDetected.join(", ")
    : "No specific stack detected";

  console.log(`\n  Detected: ${summary}`);

  if (assumeYes) {
    console.log("  Auto-accepted (non-interactive).");
    return true;
  }

  const confirm = (await prompt(rl, "  Is this correct? [Y/n]: ")).toLowerCase();

  if (confirm === "n" || confirm === "no") {
    console.log("\n  What would you like to do?");
    console.log("    1. Add frameworks (comma-separated)");
    console.log("    2. Remove frameworks (comma-separated)");
    console.log("    3. Abort");

    const choice = await prompt(rl, "  Choice [1/2/3]: ");

    if (choice === "1") {
      const additions = await prompt(rl, "  Frameworks to add: ");
      if (additions) {
        const newFrameworks = additions.split(",").map((f) => f.trim()).filter(Boolean);
        detectedStack.frameworks = [...(detectedStack.frameworks ?? []), ...newFrameworks];
        const updated = [
          ...(detectedStack.frameworks ?? []),
          ...(detectedStack.languages ?? []),
          ...(detectedStack.tools ?? []),
        ].join(", ");
        console.log(`  Updated: ${updated}`);
      }
      return true;
    }

    if (choice === "2") {
      const removals = await prompt(rl, "  Frameworks to remove: ");
      if (removals) {
        const toRemove = new Set(removals.split(",").map((f) => f.trim().toLowerCase()));
        detectedStack.frameworks = (detectedStack.frameworks ?? [])
          .filter((f) => !toRemove.has(f.toLowerCase()));
        detectedStack.languages = (detectedStack.languages ?? [])
          .filter((l) => !toRemove.has(l.toLowerCase()));
        detectedStack.tools = (detectedStack.tools ?? [])
          .filter((t) => !toRemove.has(t.toLowerCase()));
        const updated = [
          ...(detectedStack.frameworks ?? []),
          ...(detectedStack.languages ?? []),
          ...(detectedStack.tools ?? []),
        ].join(", ");
        console.log(`  Updated: ${updated}`);
      }
      return true;
    }

    console.log("  Exiting.");
    return false;
  }

  return true;
}

// ──── Display Helpers ────

function printScanSummary(scan: ScanResult): void {
  const stack = scan.detected_stack ?? {};
  console.log(`  ✓ Scanned ${scan.total_files ?? 0} files`);
  if (stack.languages?.length) console.log(`  ✓ Languages: ${stack.languages.join(", ")}`);
  if (stack.frameworks?.length) console.log(`  ✓ Frameworks: ${stack.frameworks.join(", ")}`);
  if (stack.tools?.length) console.log(`  ✓ Tools: ${stack.tools.join(", ")}`);
}

function printEntries(entries: EntryPointsResult): void {
  const entryPoints = entries.entry_points ?? [];
  console.log(`  ✓ Found ${entryPoints.length} entry points:`);
  for (const entry of entryPoints) {
    console.log(`    → ${entry.relative} (${entry.framework})`);
  }
}

function printFileResults(fileContents: FileContent[], skipped: string[]): void {
  for (const f of fileContents) {
    const status = f.truncated ? " (truncated)" : "";
    console.log(`    ✓ ${f.relative_path} — ${f.total_lines} lines${status}`);
  }
  for (const s of skipped) {
    console.log(`    ✗ ${s} — could not read`);
  }
}

// ──── Main ────

async function main(): Promise<void> {
  const program = new Command()
    .name("repoguide")
    .description("RepoGuide — Generate onboarding docs for any codebase")
    .version(VERSION, "--version", "output the version number")
    .option(
      "--provider <name>",
      `LLM provider to use (${Object.keys(PROVIDERS).join(", ")})`,
      DEFAULT_PROVIDER
    )
    .option("--model <name>", "Override the default model for the chosen provider")
    .option("--path <dir>", "Path to the repository (skips the interactive prompt)")
    .option(
      "--output <file>",
      "Output filename written into the repo (default: derived from template, e.g. ONBOARDING.md)"
    )
    .option("--ignore <patterns>", "Comma-separated folders to ignore (skips the prompt)")
    .addOption(
      new Option(
        "--template <name>",
        "Output template / document purpose"
      )
        .choices(TEMPLATE_NAMES)
        .default(DEFAULT_TEMPLATE)
    )
    .option("--yes", "Skip confirmation prompts; run non-interactively (requires --path)")
    .option("--non-interactive", "Alias for --yes")
    .parse();

  const opts = program.opts<{
    provider: string;
    model?: string;
    path?: string;
    output?: string;
    ignore?: string;
    template: string;
    yes?: boolean;
    nonInteractive?: boolean;
  }>();

  const nonInteractive = Boolean(opts.yes || opts.nonInteractive);

  // Initialize provider
  let provider;
  try {
    provider = getProvider(opts.provider, opts.model);
  } catch (err) {
    console.log(`  ✗ ${err}`);
    return;
  }

  // Validate provider config
  const configError = provider.validateConfig();
  if (configError) {
    console.log(`\n${configError}`);
    return;
  }

  printBanner(opts.provider, opts.model);

  const rl = createRL();

  try {
    // Get user input (flags override prompts; prompts remain the fallback)
    let repoPath: string;
    if (opts.path) {
      repoPath = validateRepoPath(opts.path);
    } else if (nonInteractive) {
      console.log("  ✗ --path is required in non-interactive mode.");
      return;
    } else {
      repoPath = await getRepoPath(rl);
    }

    let ignorePatterns: string[] | undefined;
    if (opts.ignore !== undefined) {
      const parsed = opts.ignore.split(",").map((p) => p.trim()).filter(Boolean);
      ignorePatterns = parsed.length > 0 ? parsed : undefined;
    } else if (nonInteractive) {
      ignorePatterns = undefined;
    } else {
      ignorePatterns = await getIgnorePatterns(rl);
    }

    console.log(`\n  Target: ${repoPath}`);
    console.log("  " + "─".repeat(46));

    // Run the pipeline
    const agent = new OnboardingAgent(provider);

    try {
      // Connect
      const toolNames = await agent.connect();
      console.log("  ✓ Connected to MCP server");
      console.log(`  ✓ Discovered ${toolNames.length} tools: ${toolNames.join(", ")}`);

      // Pass 1a: Scan
      console.log("\n  ⏳ Scanning repository structure...");
      const scan = await agent.scanRepository(repoPath, ignorePatterns);
      printScanSummary(scan);

      // Confirm detection
      if (!(await confirmDetection(rl, scan, nonInteractive))) {
        return;
      }

      // Pass 1b: Entry points
      console.log("\n  ⏳ Detecting entry points...");
      const entries = await agent.detectEntries(repoPath, scan.detected_stack ?? {});
      printEntries(entries);

      const entryPoints = entries.entry_points ?? [];
      if (entryPoints.length === 0) {
        console.log("  ⚠ No entry points found. The generated doc may be limited.");
      }

      // Pass 2: Read files
      console.log(`\n  ⏳ Reading ${entryPoints.length} key files...`);
      const { fileContents, skipped } = await agent.readKeyFiles(entryPoints);
      printFileResults(fileContents, skipped);

      // Estimate input tokens before spending anything on the LLM call
      const payload =
        getSystemPrompt(opts.template) +
        buildUserMessage(buildContext(scan, entries, fileContents));
      const estTokens = estimateTokens(payload);
      console.log(`\n  ≈ ${estTokens.toLocaleString()} input tokens (approximate)`);

      if (!nonInteractive) {
        const proceed = (await prompt(rl, "  Continue with generation? [Y/n]: ")).toLowerCase();
        if (proceed === "n" || proceed === "no") {
          console.log("  Aborted before generation.");
          return;
        }
      }

      // Generate
      console.log(`\n  ⏳ Generating ${opts.template} document...`);
      const doc = await agent.generateOnboardingDoc(scan, entries, fileContents, opts.template);
      console.log("  ✓ Document generated");

      // Save (filename derives from template unless --output was given)
      const { saveOnboardingDoc } = await import("./output.js");
      const outputName =
        opts.output ?? TEMPLATE_DEFAULT_FILENAME[opts.template] ?? "ONBOARDING.md";
      const outputPath = saveOnboardingDoc(repoPath, doc, outputName);
      console.log(`\n  ✓ Saved to: ${outputPath}`);
      console.log(`\n  Done. Open ${outputPath} to review the generated document.`);

    } catch (err) {
      if (err instanceof RepoGuideError) {
        console.log(`\n${err.display()}`);
      } else {
        console.log(`\n  ✗ Unexpected error: ${err}`);
        console.log("    → If this persists, report it as a bug.");
      }
    } finally {
      await agent.cleanup().catch(() => {});
    }

  } catch (err) {
    if ((err as Error).name === "AbortError" || (err as NodeJS.ErrnoException).code === "ERR_USE_AFTER_CLOSE") {
      console.log("\n\n  Interrupted. Exiting.");
    } else {
      throw err;
    }
  } finally {
    rl.close();
  }
}

// ──── Entry Points ────

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});

export { main };
