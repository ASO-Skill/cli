#!/usr/bin/env node
import { runCommand } from "./commands.mjs";

try {
  await runCommand(process.argv.slice(2));
} catch (error) {
  const code = error?.code ? ` (${error.code})` : "";
  process.stderr.write(`Error${code}: ${error instanceof Error ? error.message : "Unknown failure"}\n`);
  process.exitCode = 1;
}
