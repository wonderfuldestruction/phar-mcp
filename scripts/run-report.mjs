#!/usr/bin/env node
// Write one report file from a command that prints JSON on stdout.
// The target file changes only when stdout holds a complete JSON document.
// A crash or partial output leaves the previous report file untouched.
// A report that reports its own failure still gets written, because ok=false is data.
import { spawn } from "node:child_process";
import { renameSync, writeFileSync, mkdirSync, unlinkSync } from "node:fs";
import { dirname } from "node:path";

const [reportPath, ...commandParts] = process.argv.slice(2);

if (!reportPath || commandParts.length === 0) {
  process.stderr.write("usage: node scripts/run-report.mjs <report-path> <command> [args...]\n");
  process.exit(2);
}

const commandLine = commandParts.join(" ");

const child = spawn("sh", ["-c", commandLine], {
  stdio: ["inherit", "pipe", "inherit"]
});

const chunks = [];
child.stdout.on("data", (chunk) => {
  chunks.push(chunk);
});

child.on("error", (error) => {
  process.stderr.write(`run-report: failed to start command: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});

child.on("close", (code, signal) => {
  const stdout = Buffer.concat(chunks);

  if (signal) {
    process.stderr.write(`run-report: command killed by ${signal}, report file left unchanged: ${reportPath}\n`);
    process.exit(1);
  }
  const exitCode = code ?? 1;
  const allowNonJson = process.env.PHAR_MCP_REPORT_ALLOW_NON_JSON === "1";
  if (/\.json$/.test(reportPath) && !allowNonJson) {
    try {
      JSON.parse(stdout.toString("utf8"));
    } catch (error) {
      process.stderr.write(`run-report: command printed invalid JSON, report file left unchanged: ${reportPath}\n`);
      process.stderr.write(`run-report: ${(error instanceof Error ? error.message : String(error)).slice(0, 200)}\n`);
      process.exit(exitCode !== 0 ? exitCode : 1);
    }
  }

  if (stdout.length === 0) {
    process.stderr.write(`run-report: command printed no output, report file left unchanged: ${reportPath}\n`);
    process.exit(exitCode !== 0 ? exitCode : 1);
  }

  if (exitCode !== 0) {
    process.stderr.write(`run-report: command exited with ${exitCode}, report written from its JSON output: ${reportPath}\n`);
  }

  mkdirSync(dirname(reportPath), { recursive: true });
  const tempPath = `${reportPath}.tmp`;
  try {
    writeFileSync(tempPath, stdout);
    renameSync(tempPath, reportPath);
  } catch (error) {
    try {
      unlinkSync(tempPath);
    } catch {
      // temp file was never created or is already gone
    }
    process.stderr.write(`run-report: failed to write ${reportPath}: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
  process.exit(exitCode);
});
