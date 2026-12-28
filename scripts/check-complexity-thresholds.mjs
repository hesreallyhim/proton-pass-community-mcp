#!/usr/bin/env node

import { readFileSync } from "node:fs";
import process from "node:process";

const DEFAULT_REPORT_PATH = ".tmp/complexity-report.json";
const DEFAULT_LINE_GATE = 500;
const DEFAULT_CC_WARN = 3.0;
const DEFAULT_CC_GATE = 5.0;

function writeLine(message = "") {
  process.stdout.write(`${message}\n`);
}

function writeWarning(message) {
  if (process.env.GITHUB_ACTIONS === "true") {
    writeLine(`::warning::${message}`);
    return;
  }
  writeLine(`WARNING: ${message}`);
}

function writeError(message) {
  if (process.env.GITHUB_ACTIONS === "true") {
    writeLine(`::error::${message}`);
    return;
  }
  writeLine(`ERROR: ${message}`);
}

function parseArgs(argv) {
  const config = {
    reportPath: DEFAULT_REPORT_PATH,
    lineGate: DEFAULT_LINE_GATE,
    ccWarn: DEFAULT_CC_WARN,
    ccGate: DEFAULT_CC_GATE,
    enforce: false,
  };

  const numericOptions = new Map([
    ["--line-gate", "lineGate"],
    ["--cc-warn", "ccWarn"],
    ["--cc-gate", "ccGate"],
  ]);

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--enforce") {
      config.enforce = true;
      continue;
    }
    if (arg === "--report") {
      config.reportPath = argv[index + 1] ?? config.reportPath;
      index += 1;
      continue;
    }
    const numericOption = numericOptions.get(arg);
    if (numericOption) {
      config[numericOption] = Number(argv[index + 1] ?? config[numericOption]);
      index += 1;
      continue;
    }

    throw new Error(`Unknown option: ${arg}`);
  }

  return config;
}

function asNumber(value, fallback = 0) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function collectLineViolations(files, lineGate) {
  const lineViolations = [];

  for (const file of files) {
    const filePath = String(file?.file ?? "<unknown>");
    const loc = asNumber(file?.loc);
    if (loc > lineGate) {
      lineViolations.push({ filePath, loc });
    }
  }

  return lineViolations;
}

function writeGateViolation(message, enforce) {
  if (enforce) {
    writeError(message);
  } else {
    writeWarning(`${message} (would fail in enforce mode)`);
  }
}

function main() {
  const config = parseArgs(process.argv.slice(2));
  const report = JSON.parse(readFileSync(config.reportPath, "utf8"));
  const files = Array.isArray(report?.analysis?.byFile) ? report.analysis.byFile : [];
  const ccAvg = asNumber(report?.analysis?.summary?.cyclomaticAveragePerFunction);

  const lineViolations = collectLineViolations(files, config.lineGate);

  for (const violation of lineViolations) {
    const message = `File exceeds gate LOC threshold (${violation.loc} > ${config.lineGate}): ${violation.filePath}`;
    writeGateViolation(message, config.enforce);
  }

  if (ccAvg > config.ccGate) {
    const message = `Cyclomatic average per function exceeds gate (${ccAvg.toFixed(2)} > ${config.ccGate})`;
    writeGateViolation(message, config.enforce);
  } else if (ccAvg > config.ccWarn) {
    writeWarning(
      `Cyclomatic average per function exceeds warning (${ccAvg.toFixed(2)} > ${config.ccWarn})`,
    );
  }

  writeLine("");
  writeLine("Complexity Threshold Summary");
  writeLine("============================");
  writeLine(`Report: ${config.reportPath}`);
  writeLine(`Mode: ${config.enforce ? "enforce (hard-fail enabled)" : "warn-only"}`);
  writeLine(`LOC violations: ${lineViolations.length}`);
  writeLine(`CC average/function: ${ccAvg.toFixed(2)}`);

  const shouldFail = config.enforce && (lineViolations.length > 0 || ccAvg > config.ccGate);
  if (shouldFail) {
    process.exit(1);
  }
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  writeError(`complexity-threshold-check failed: ${message}`);
  process.exit(1);
}
