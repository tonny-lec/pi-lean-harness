import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { isDocumentationPath } from "./patch-guard.ts";
import type {
  AgentBeforeSettleEvent,
  AgentBeforeSettleResult,
  CustomMessageDraftEntry,
  ExtensionContext,
} from "./types.ts";

export const MAX_STOP_GATE_CONTINUATIONS = 2;
export const STOP_GATE_CUSTOM_TYPE = "pi-lean-harness:stop-gate";

export interface GitCommandResult {
  readonly status: number | null;
  readonly stdout: string;
}

export type GitRunner = (cwd: string, args: readonly string[]) => GitCommandResult;

const GIT_TIMEOUT_MS = 3000;
const GIT_MAX_BUFFER_BYTES = 2 * 1024 * 1024;
const MAX_REPORTED_FILES = 5;

const CONFLICT_START_RE = /^<{7}(?: |$)/;
const CONFLICT_MIDDLE_RE = /^={7}$/;
const CONFLICT_END_RE = /^>{7}(?: |$)/;

export function defaultGitRunner(cwd: string, args: readonly string[]): GitCommandResult {
  const result = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: GIT_MAX_BUFFER_BYTES,
  });
  return {
    status: result.status,
    stdout: typeof result.stdout === "string" ? result.stdout : "",
  };
}

function unquoteDiffTarget(headerLine: string): string | null {
  const raw = headerLine.slice(4).split("\t", 1)[0]?.trim() ?? "";
  if (raw.length === 0 || raw === "/dev/null") {
    return null;
  }
  const unquoted =
    raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')
      ? raw.slice(1, -1)
      : raw;
  return unquoted.startsWith("b/") ? unquoted.slice(2) : unquoted;
}

function hasMarkerPair(lines: readonly string[]): boolean {
  let hasStart = false;
  let hasMiddleOrEnd = false;
  for (const line of lines) {
    if (CONFLICT_START_RE.test(line)) {
      hasStart = true;
    } else if (CONFLICT_MIDDLE_RE.test(line) || CONFLICT_END_RE.test(line)) {
      hasMiddleOrEnd = true;
    }
    if (hasStart && hasMiddleOrEnd) {
      return true;
    }
  }
  return false;
}

export function findConflictedFilesInDiff(diffText: string): readonly string[] {
  const addedByFile = new Map<string, string[]>();
  let currentFile: string | null = null;
  let inHunk = false;

  for (const line of diffText.replaceAll("\r\n", "\n").split("\n")) {
    if (
      line.startsWith("diff --git ") ||
      line.startsWith("diff --cc ") ||
      line.startsWith("diff --combined ")
    ) {
      currentFile = null;
      inHunk = false;
      continue;
    }
    if (!inHunk && line.startsWith("+++ ")) {
      currentFile = unquoteDiffTarget(line);
      continue;
    }
    if (line.startsWith("@@ ") || line.startsWith("@@@ ")) {
      inHunk = true;
      continue;
    }
    if (!inHunk || currentFile === null || isDocumentationPath(currentFile)) {
      continue;
    }
    if (line.startsWith("+") && !line.startsWith("+++ ")) {
      const list = addedByFile.get(currentFile) ?? [];
      list.push(line.slice(1));
      addedByFile.set(currentFile, list);
    }
  }

  const flagged: string[] = [];
  for (const [filePath, addedLines] of addedByFile.entries()) {
    if (hasMarkerPair(addedLines)) {
      flagged.push(filePath);
    }
  }
  return flagged;
}

function parseUnmergedFiles(stdout: string): readonly string[] {
  const files = new Set<string>();
  for (const line of stdout.split("\n")) {
    const tabIndex = line.indexOf("\t");
    if (tabIndex === -1) {
      continue;
    }
    const filePath = line.slice(tabIndex + 1).trim();
    if (filePath.length > 0 && !isDocumentationPath(filePath)) {
      files.add(filePath);
    }
  }
  return [...files];
}

function fileStillHasConflictPair(cwd: string, relativePath: string): boolean {
  const fullPath = path.resolve(cwd, relativePath);
  if (!existsSync(fullPath)) {
    return false;
  }
  try {
    const content = readFileSync(fullPath, "utf8");
    let hasStart = false;
    let hasEnd = false;
    for (const line of content.replaceAll("\r\n", "\n").split("\n")) {
      if (CONFLICT_START_RE.test(line)) {
        hasStart = true;
      } else if (CONFLICT_END_RE.test(line)) {
        hasEnd = true;
      }
      if (hasStart && hasEnd) {
        return true;
      }
    }
    return false;
  } catch {
    return true;
  }
}

export function detectUnresolvedConflicts(
  cwd: string,
  runGit: GitRunner = defaultGitRunner,
): readonly string[] {
  const inside = runGit(cwd, ["rev-parse", "--is-inside-work-tree"]);
  if (inside.status !== 0 || inside.stdout.trim() !== "true") {
    return [];
  }

  const conflicts = new Set<string>();

  const unmerged = runGit(cwd, ["ls-files", "--unmerged"]);
  if (unmerged.status === 0) {
    for (const file of parseUnmergedFiles(unmerged.stdout)) {
      conflicts.add(file);
    }
  }

  const unstaged = runGit(cwd, ["diff", "--no-color", "--unified=0"]);
  if (unstaged.status === 0) {
    for (const file of findConflictedFilesInDiff(unstaged.stdout)) {
      conflicts.add(file);
    }
  }

  const staged = runGit(cwd, ["diff", "--cached", "--no-color", "--unified=0"]);
  if (staged.status === 0) {
    for (const file of findConflictedFilesInDiff(staged.stdout)) {
      if (!conflicts.has(file) && fileStillHasConflictPair(cwd, file)) {
        conflicts.add(file);
      }
    }
  }

  return [...conflicts].sort();
}

export function createStopGate(options?: {
  readonly maxContinuations?: number;
  readonly runGit?: GitRunner;
}) {
  const maxContinuations = options?.maxContinuations ?? MAX_STOP_GATE_CONTINUATIONS;
  const runGit = options?.runGit ?? defaultGitRunner;
  let continuationCount = 0;

  return {
    reset(): void {
      continuationCount = 0;
    },
    onBeforeSettle(
      event: AgentBeforeSettleEvent,
      ctx?: ExtensionContext,
    ): AgentBeforeSettleResult {
      if (event.aborted === true) {
        return undefined;
      }
      if (continuationCount >= maxContinuations) {
        return undefined;
      }

      const cwd = ctx?.cwd ?? process.cwd();
      const conflicted = detectUnresolvedConflicts(cwd, runGit);
      if (conflicted.length === 0) {
        return undefined;
      }

      continuationCount += 1;
      const visible = conflicted.slice(0, MAX_REPORTED_FILES).join(", ");
      const remaining = conflicted.length - MAX_REPORTED_FILES;
      const list = remaining > 0 ? `${visible} (ほか${String(remaining)}件)` : visible;
      const finalNote =
        continuationCount >= maxContinuations
          ? "（これが最後の自動差し戻しです）"
          : "";

      const entry: CustomMessageDraftEntry = {
        type: "custom_message",
        customType: STOP_GATE_CUSTOM_TYPE,
        content: `[pi-lean-harness] 未解決のマージコンフリクトマーカーが残っています: ${list}。完了前に該当箇所を解消し、関連チェックを再実行してください。${finalNote}`,
        display: false,
      };

      return {
        entries: [...(event.entries ?? []), entry],
        continue: true,
      };
    },
  };
}
