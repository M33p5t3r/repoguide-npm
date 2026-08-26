/**
 * RepoGuide Agent — MCP Orchestration
 * ======================================
 * Handles the MCP server connection and the two-pass analysis.
 * Does NOT handle CLI, context assembly, or file output.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { MCPConnectionError, MCPToolError, ScanError } from "./errors.js";
import type { LLMProvider } from "./providers/base.js";
import {
  getSystemPrompt,
  buildContext,
  buildUserMessage,
  type ScanResult,
  type EntryPointsResult,
  type EntryPoint,
  type FileContent,
} from "./context.js";
import { saveOnboardingDoc } from "./output.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SERVER_SCRIPT = join(__dirname, "server", "repo-server.js");
const MAX_TOKENS = 8192;

interface ToolInfo {
  name: string;
  description: string;
  inputSchema: unknown;
}

export class OnboardingAgent {
  private provider: LLMProvider;
  private client: Client | null = null;
  private transport: StdioClientTransport | null = null;
  private tools: ToolInfo[] = [];

  constructor(provider: LLMProvider) {
    this.provider = provider;
  }

  // ──── MCP CONNECTION ────

  async connect(): Promise<string[]> {
    try {
      this.transport = new StdioClientTransport({
        command: "node",
        args: [SERVER_SCRIPT],
      });

      this.client = new Client(
        { name: "repoguide-agent", version: "0.1.0" },
        { capabilities: {} }
      );

      await this.client.connect(this.transport);
    } catch (err) {
      throw new MCPConnectionError(
        "Failed to connect to the MCP server.",
        `Make sure repo-server.js exists at: ${SERVER_SCRIPT}`
      );
    }

    const response = await this.client.listTools();
    this.tools = response.tools.map((tool) => ({
      name: tool.name,
      description: tool.description ?? "",
      inputSchema: tool.inputSchema,
    }));

    return this.tools.map((t) => t.name);
  }

  async callTool(toolName: string, args: Record<string, unknown>): Promise<string> {
    if (!this.client) {
      throw new MCPConnectionError("Not connected to MCP server.");
    }

    const result = await this.client.callTool({ name: toolName, arguments: args });

    const texts: string[] = [];
    for (const block of result.content as Array<{ type: string; text?: string }>) {
      if (block.text) {
        texts.push(block.text);
      }
    }

    const responseText = texts.join("\n");

    if (!responseText) {
      throw new MCPToolError(
        `Tool '${toolName}' returned no data.`,
        "The MCP server may have encountered an internal error."
      );
    }

    return responseText;
  }

  async cleanup(): Promise<void> {
    if (this.client) {
      await this.client.close();
      this.client = null;
    }
  }

  // ──── PASS 1: SCAN & DETECT ────

  async scanRepository(
    repoPath: string,
    ignorePatterns?: string[]
  ): Promise<ScanResult> {
    const args: Record<string, unknown> = { path: repoPath };
    if (ignorePatterns) {
      args.ignore_patterns = ignorePatterns;
    }

    try {
      const raw = await this.callTool("scan_repo", args);
      const result = JSON.parse(raw) as ScanResult & { error?: string };

      if (result.error) {
        throw new ScanError(result.error);
      }

      return result;
    } catch (err) {
      if (err instanceof MCPToolError || err instanceof ScanError) throw err;
      throw new ScanError(
        "Scan returned invalid data.",
        "The repository may contain unusual file structures."
      );
    }
  }

  async detectEntries(
    repoPath: string,
    detectedStack: { frameworks?: string[]; languages?: string[]; tools?: string[] }
  ): Promise<EntryPointsResult> {
    const stackList = [
      ...(detectedStack.frameworks ?? []),
      ...(detectedStack.languages ?? []),
      ...(detectedStack.tools ?? []),
    ];

    if (stackList.length === 0) {
      stackList.push("unknown");
    }

    try {
      const raw = await this.callTool("detect_entry_points", {
        repo_path: repoPath,
        detected_stack: stackList,
      });
      const result = JSON.parse(raw) as EntryPointsResult & { error?: string };

      if (result.error) {
        throw new ScanError(result.error);
      }

      return result;
    } catch (err) {
      if (err instanceof MCPToolError || err instanceof ScanError) throw err;
      throw new ScanError("Entry point detection returned invalid data.");
    }
  }

  // ──── PASS 2: SELECTIVE FILE READING ────

  async readKeyFiles(
    entryPoints: EntryPoint[]
  ): Promise<{ fileContents: FileContent[]; skipped: string[] }> {
    const fileContents: FileContent[] = [];
    const skipped: string[] = [];

    for (const entry of entryPoints) {
      try {
        const raw = await this.callTool("read_file", {
          path: entry.path,
          max_lines: 500,
        });
        const result = JSON.parse(raw) as {
          error?: string;
          total_lines?: number;
          truncated?: boolean;
          content?: string;
        };

        if (result.error) {
          skipped.push(entry.relative);
          continue;
        }

        fileContents.push({
          relative_path: entry.relative,
          framework: entry.framework ?? "unknown",
          total_lines: result.total_lines ?? 0,
          truncated: result.truncated ?? false,
          content: result.content ?? "",
        });
      } catch {
        skipped.push(entry.relative);
      }
    }

    return { fileContents, skipped };
  }

  // ──── GENERATION ────

  async generateOnboardingDoc(
    scan: ScanResult,
    entries: EntryPointsResult,
    fileContents: FileContent[],
    template: string = "default"
  ): Promise<string> {
    const context = buildContext(scan, entries, fileContents);
    const userMessage = buildUserMessage(context);
    return this.provider.generate(getSystemPrompt(template), userMessage, MAX_TOKENS);
  }

  // ──── FULL PIPELINE ────

  async run(
    repoPath: string,
    ignorePatterns?: string[]
  ): Promise<{
    scan: ScanResult;
    entries: EntryPointsResult;
    fileContents: FileContent[];
    skippedFiles: string[];
    outputPath: string;
  }> {
    const scan = await this.scanRepository(repoPath, ignorePatterns);
    const entries = await this.detectEntries(
      repoPath,
      scan.detected_stack ?? {}
    );

    const entryPoints = entries.entry_points ?? [];
    const { fileContents, skipped } = await this.readKeyFiles(entryPoints);

    const doc = await this.generateOnboardingDoc(scan, entries, fileContents);
    const outputPath = saveOnboardingDoc(repoPath, doc);

    return { scan, entries, fileContents, skippedFiles: skipped, outputPath };
  }
}
