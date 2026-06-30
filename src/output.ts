/**
 * Handles writing the generated document to disk.
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { OutputWriteError } from "./errors.js";

export function saveOnboardingDoc(
  repoPath: string,
  content: string,
  filename: string = "ONBOARDING.md"
): string {
  const outputPath = join(repoPath, filename);

  try {
    writeFileSync(outputPath, content, "utf-8");
    return outputPath;
  } catch (err: unknown) {
    const error = err as NodeJS.ErrnoException;

    if (error.code === "EACCES" || error.code === "EPERM") {
      throw new OutputWriteError(
        `Cannot write to ${outputPath}`,
        "Check folder permissions or try a different output location."
      );
    }

    throw new OutputWriteError(
      `Failed to save file: ${error.message}`,
      "Make sure the target directory exists and is writable."
    );
  }
}
