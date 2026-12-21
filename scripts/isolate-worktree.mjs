#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  computeRepoSlug,
  emitJson,
  fail,
  parseArgs,
  resolveRepoRoot,
  runGit,
  validateTaskId,
} from "./lib/repo-state.mjs";

const META_FILENAME = ".pi-isolate-meta.json";

function ensureMetaExcluded(worktreePath) {
  const res = runGit(worktreePath, ["rev-parse", "--git-path", "info/exclude"]);
  if (res.status !== 0 || typeof res.stdout !== "string" || res.stdout.trim().length === 0) {
    return;
  }
  const rawPath = res.stdout.trim();
  const excludePath = path.isAbsolute(rawPath) ? rawPath : path.resolve(worktreePath, rawPath);
  const existing = existsSync(excludePath) ? readFileSync(excludePath, "utf8") : "";
  const lines = existing.split(/\r?\n/).map((line) => line.trim());
  if (!lines.includes(META_FILENAME)) {
    mkdirSync(path.dirname(excludePath), { recursive: true });
    const sep = existing.length === 0 || existing.endsWith("\n") ? "" : "\n";
    writeFileSync(excludePath, `${existing}${sep}${META_FILENAME}\n`, "utf8");
  }
}

function cmdCreate(flags) {
  const slug = validateTaskId(flags.slug);
  const repoRoot = resolveRepoRoot(typeof flags.repo === "string" ? flags.repo : process.cwd());
  const ref = typeof flags.ref === "string" && flags.ref.trim().length > 0 ? flags.ref.trim() : "HEAD";
  const repoSlug = computeRepoSlug(repoRoot);
  const baseDir =
    typeof flags["base-dir"] === "string" && flags["base-dir"].trim().length > 0
      ? path.resolve(flags["base-dir"].trim())
      : path.join(os.tmpdir(), `pi-isolate-${repoSlug}`);

  mkdirSync(baseDir, { recursive: true });
  const stamp = `${String(Date.now())}-${String(process.pid)}`;
  const worktreePath = path.join(baseDir, `${slug}-${stamp}`);

  const add = runGit(repoRoot, ["worktree", "add", "--detach", worktreePath, ref]);
  if (add.status !== 0) {
    fail(`git worktree add failed: ${add.stderr.trim() || add.stdout.trim()}`, 1);
  }

  ensureMetaExcluded(worktreePath);
  const meta = {
    schema_version: 1,
    slug,
    repo_root: repoRoot,
    base_ref: ref,
    created_at: new Date().toISOString(),
  };
  writeFileSync(path.join(worktreePath, META_FILENAME), `${JSON.stringify(meta, null, 2)}\n`, "utf8");

  emitJson({
    ok: true,
    worktreePath,
    repoRoot,
    baseRef: ref,
  });
}

function isPiAvailable() {
  const check = spawnSync("which", ["pi"], { encoding: "utf8", timeout: 3000 });
  return check.status === 0 && check.stdout.trim().length > 0;
}

function cmdRun(flags) {
  const worktreePath =
    typeof flags.worktree === "string" ? path.resolve(flags.worktree.trim()) : "";
  if (worktreePath.length === 0 || !existsSync(worktreePath)) {
    fail("Existing --worktree <path> is required.");
  }
  const prompt = typeof flags.prompt === "string" ? flags.prompt : "";
  if (prompt.trim().length === 0) {
    fail("--prompt <text> is required.");
  }
  const timeoutSec =
    flags.timeout === undefined ? 180 : Number.parseInt(String(flags.timeout), 10);
  if (!Number.isInteger(timeoutSec) || timeoutSec < 1) {
    fail("--timeout must be a positive integer (seconds).");
  }

  if (!isPiAvailable()) {
    emitJson({
      ok: false,
      available: false,
      fallback: "single-session-worktree",
      reason: "pi CLI not found on PATH",
    });
    process.exit(1);
  }

  const proc = spawnSync("pi", ["-p", "--no-session", prompt], {
    cwd: worktreePath,
    encoding: "utf8",
    timeout: timeoutSec * 1000,
    maxBuffer: 8 * 1024 * 1024,
  });
  const exitCode = proc.status ?? 1;
  emitJson({
    ok: exitCode === 0,
    available: true,
    exit_code: exitCode,
    stdout: typeof proc.stdout === "string" ? proc.stdout : "",
    stderr: typeof proc.stderr === "string" ? proc.stderr : "",
  });
  if (exitCode !== 0) {
    process.exit(exitCode);
  }
}

function cmdCleanup(flags) {
  const worktreePath =
    typeof flags.worktree === "string" ? path.resolve(flags.worktree.trim()) : "";
  if (worktreePath.length === 0) {
    fail("--worktree <path> is required.");
  }
  const metaPath = path.join(worktreePath, META_FILENAME);
  if (!existsSync(metaPath)) {
    fail(
      `Refusing to remove unmanaged directory (missing ${META_FILENAME}): ${worktreePath}`,
      1,
    );
  }

  const meta = JSON.parse(readFileSync(metaPath, "utf8"));
  const status = runGit(worktreePath, ["status", "--short"]);
  if (status.status !== 0 && flags.force !== true) {
    fail(
      `Failed to inspect worktree git status (exit ${String(status.status)}). Pass --force to discard.`,
      1,
    );
  }
  const dirtyLines =
    status.status === 0
      ? status.stdout
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line.length > 0 && !line.endsWith(META_FILENAME))
      : [];

  if (dirtyLines.length > 0 && flags.force !== true) {
    fail(
      `Refusing to remove dirty worktree (${String(dirtyLines.length)} changed entries). Pass --force to discard.`,
      1,
    );
  }

  unlinkSync(metaPath);
  const repoRoot = typeof meta.repo_root === "string" ? meta.repo_root : process.cwd();
  const removeArgs = ["worktree", "remove"];
  if (flags.force === true) {
    removeArgs.push("--force");
  }
  removeArgs.push(worktreePath);

  const removed = runGit(repoRoot, removeArgs);
  if (removed.status !== 0) {
    fail(`git worktree remove failed: ${removed.stderr.trim() || removed.stdout.trim()}`, 1);
  }
  runGit(repoRoot, ["worktree", "prune"]);

  emitJson({ ok: true, removed: worktreePath });
}

function main() {
  const rawArgs = process.argv.slice(2);
  const subcommand = rawArgs[0];
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    process.stdout.write(
      [
        "Usage: node scripts/isolate-worktree.mjs <subcommand> [options]",
        "Subcommands: create, run, cleanup",
      ].join("\n") + "\n",
    );
    return;
  }
  const { flags } = parseArgs(rawArgs.slice(1));
  try {
    switch (subcommand) {
      case "create":
        cmdCreate(flags);
        break;
      case "run":
        cmdRun(flags);
        break;
      case "cleanup":
        cmdCleanup(flags);
        break;
      default:
        fail(`Unknown subcommand: ${subcommand}`);
    }
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error), 1);
  }
}

main();
