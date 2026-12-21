import { existsSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  ExtensionContext,
  ToolCallEvent,
  ToolCallEventResult,
} from "./types.ts";

const SAFE_ENV_BASENAMES = new Set([
  ".env.example",
  ".env.sample",
  ".env.template",
  ".env.dist",
  ".env.schema",
]);

const SECRET_KEY_BASENAMES = new Set([
  "id_rsa",
  "id_ed25519",
  "id_ecdsa",
  "id_dsa",
]);

const SENSITIVE_KEY_FILENAMES = new Set([
  "private.key",
  "server.key",
  "client.key",
  "autonomy.key",
  "tls.key",
]);

const SECRET_KEY_EXTENSIONS = [".pem", ".p12", ".pfx"];

const SAFE_SSH_BASENAMES = new Set(["known_hosts", "known_hosts.old", "config"]);

const READ_TOOLS = new Set(["read", "grep", "find", "ls"]);
const WRITE_TOOLS = new Set(["write", "edit"]);

const SHELL_READ_COMMANDS = new Set([
  "cat",
  "head",
  "tail",
  "less",
  "more",
  "grep",
  "egrep",
  "fgrep",
  "rg",
  "awk",
  "sed",
  "base64",
  "xxd",
  "strings",
  "cp",
  "scp",
  "curl",
]);

const SHELL_WORK_MUTATORS = new Set([
  "tee",
  "rm",
  "mv",
  "cp",
  "truncate",
  "unlink",
  "install",
  "rsync",
  "dd",
]);

const SHELL_PREFIX_WRAPPERS = new Set(["command", "builtin"]);

const GIT_GLOBAL_VALUE_OPTIONS = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--super-prefix",
  "--config-env",
  "--exec-path",
]);

const GIT_COMMIT_VALUE_OPTIONS = new Set([
  "-m",
  "-F",
  "-C",
  "-c",
  "-t",
  "-u",
  "--message",
  "--file",
  "--reuse-message",
  "--reedit-message",
  "--fixup",
  "--squash",
  "--template",
  "--author",
  "--date",
  "--cleanup",
  "--untracked-files",
  "--pathspec-from-file",
]);

const GIT_PUSH_VALUE_OPTIONS = new Set([
  "-o",
  "--push-option",
  "--receive-pack",
  "--exec",
  "--repo",
  "--recurse-submodules",
  "--signed",
]);

interface ShellSegment {
  readonly raw: string;
  readonly tokens: readonly string[];
  readonly redirectTargets: readonly string[];
}

function block(reason: string): ToolCallEventResult {
  return { block: true, reason: `[pi-lean-harness] ${reason}` };
}

function getHomeDir(): string {
  return os.homedir();
}

function expandHome(rawPath: string): string {
  const home = getHomeDir();
  if (rawPath === "~") {
    return home;
  }
  if (rawPath.startsWith("~/")) {
    return path.join(home, rawPath.slice(2));
  }
  return rawPath;
}

function resolveWithExistingAncestor(absPath: string): string {
  const normalized = path.resolve(absPath);
  const tail: string[] = [];
  let cursor = normalized;

  while (true) {
    if (existsSync(cursor)) {
      try {
        const real = realpathSync(cursor);
        return tail.length === 0 ? real : path.join(real, ...tail.reverse());
      } catch {
        return normalized;
      }
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return normalized;
    }
    tail.push(path.basename(cursor));
    cursor = parent;
  }
}

export function normalizeTargetPath(rawPath: string, cwd: string): string {
  const expanded = expandHome(rawPath.trim());
  const resolved = path.isAbsolute(expanded)
    ? path.resolve(expanded)
    : path.resolve(cwd, expanded);
  return resolveWithExistingAncestor(resolved);
}

function getHoldoutRoots(): readonly string[] {
  const roots: string[] = [
    resolveWithExistingAncestor(path.join(getHomeDir(), ".local", "state", "agent-holdouts")),
  ];
  const envDir = process.env.PI_HOLDOUT_DIR?.trim();
  if (envDir !== undefined && envDir.length > 0) {
    roots.push(resolveWithExistingAncestor(expandHome(envDir)));
  }
  return roots;
}

function isInsideDir(targetPath: string, dirPath: string): boolean {
  if (targetPath === dirPath) {
    return true;
  }
  const prefix = dirPath.endsWith(path.sep) ? dirPath : `${dirPath}${path.sep}`;
  return targetPath.startsWith(prefix);
}

export function isHoldoutStorePath(resolvedPath: string): boolean {
  return getHoldoutRoots().some((root) => isInsideDir(resolvedPath, root));
}

export function isWorkRecordJsonPath(resolvedPath: string): boolean {
  const segments = resolvedPath.split(path.sep);
  const basename = segments[segments.length - 1] ?? "";
  if (!basename.toLowerCase().endsWith(".json")) {
    return false;
  }
  const parent = segments[segments.length - 2] ?? "";
  return parent === ".work";
}

export function isSecretFilePath(resolvedPath: string): boolean {
  const base = path.basename(resolvedPath).toLowerCase();
  const home = resolveWithExistingAncestor(getHomeDir());

  if ((base === ".env" || base.startsWith(".env.")) && !SAFE_ENV_BASENAMES.has(base)) {
    return true;
  }

  if (SECRET_KEY_BASENAMES.has(base)) {
    return true;
  }

  if (SECRET_KEY_EXTENSIONS.some((ext) => base.endsWith(ext))) {
    return true;
  }

  const sshDir = resolveWithExistingAncestor(path.join(home, ".ssh"));
  if (isInsideDir(resolvedPath, sshDir) && resolvedPath !== sshDir) {
    if (base.endsWith(".pub") || SAFE_SSH_BASENAMES.has(base)) {
      return false;
    }
    return true;
  }

  if (base.endsWith(".key")) {
    const segments = resolvedPath.toLowerCase().split(path.sep);
    if (
      SENSITIVE_KEY_FILENAMES.has(base) ||
      segments.includes(".ssh") ||
      segments.includes(".aws") ||
      segments.includes(".gnupg") ||
      segments.includes("secrets") ||
      segments.includes(".keys")
    ) {
      return true;
    }
  }

  const exactHomeSecrets = [
    path.join(home, ".aws", "credentials"),
    path.join(home, ".netrc"),
    path.join(home, ".npmrc"),
    path.join(home, ".pypirc"),
    path.join(home, ".git-credentials"),
    path.join(home, ".kube", "config"),
  ];
  for (const secret of exactHomeSecrets) {
    if (resolvedPath === resolveWithExistingAncestor(secret)) {
      return true;
    }
  }

  return false;
}

function splitShellSegments(command: string): readonly string[] {
  const segments: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let index = 0;

  while (index < command.length) {
    const ch = command[index] ?? "";

    if (quote === "'") {
      current += ch;
      if (ch === "'") {
        quote = null;
      }
      index += 1;
      continue;
    }

    if (ch === "\\") {
      current += ch;
      if (index + 1 < command.length) {
        current += command[index + 1] ?? "";
        index += 2;
      } else {
        index += 1;
      }
      continue;
    }

    if (quote === '"') {
      current += ch;
      if (ch === '"') {
        quote = null;
      }
      index += 1;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      index += 1;
      continue;
    }

    const two = command.slice(index, index + 2);
    if (two === "&&" || two === "||") {
      if (current.trim().length > 0) {
        segments.push(current.trim());
      }
      current = "";
      index += 2;
      continue;
    }

    if (ch === ";" || ch === "|" || ch === "\n") {
      if (current.trim().length > 0) {
        segments.push(current.trim());
      }
      current = "";
      index += 1;
      continue;
    }

    current += ch;
    index += 1;
  }

  if (current.trim().length > 0) {
    segments.push(current.trim());
  }

  return segments;
}

function tokenizeSegment(segment: string): ShellSegment {
  const tokens: string[] = [];
  const redirectTargets: string[] = [];
  let current = "";
  let hasToken = false;
  let quote: "'" | '"' | null = null;
  let pendingRedirect = false;
  let index = 0;

  const flush = () => {
    if (!hasToken) {
      return;
    }
    if (pendingRedirect) {
      redirectTargets.push(current);
      pendingRedirect = false;
    } else {
      tokens.push(current);
    }
    current = "";
    hasToken = false;
  };

  while (index < segment.length) {
    const ch = segment[index] ?? "";

    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
      }
      hasToken = true;
      index += 1;
      continue;
    }

    if (ch === "\\") {
      if (index + 1 < segment.length) {
        current += segment[index + 1] ?? "";
        index += 2;
      } else {
        index += 1;
      }
      hasToken = true;
      continue;
    }

    if (quote === '"') {
      if (ch === '"') {
        quote = null;
      } else {
        current += ch;
      }
      hasToken = true;
      index += 1;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      index += 1;
      continue;
    }

    if (ch === " " || ch === "\t") {
      flush();
      index += 1;
      continue;
    }

    if (ch === ">") {
      const isFdDup = hasToken && /^\d+$/.test(current);
      if (isFdDup) {
        current = "";
        hasToken = false;
      } else {
        flush();
      }
      const next = segment[index + 1] ?? "";
      if (next === ">" || next === "|") {
        index += 2;
      } else if (next === "&") {
        index += 2;
        if (/^\d/.test(segment[index] ?? "")) {
          while (index < segment.length && /\d/.test(segment[index] ?? "")) {
            index += 1;
          }
          continue;
        }
      } else {
        index += 1;
      }
      pendingRedirect = true;
      continue;
    }

    if (ch === "&" && segment[index + 1] === ">") {
      flush();
      index += segment[index + 2] === ">" ? 3 : 2;
      pendingRedirect = true;
      continue;
    }

    current += ch;
    hasToken = true;
    index += 1;
  }

  flush();
  return { raw: segment, tokens, redirectTargets };
}

function stripLeadingAssignmentsAndWrappers(tokens: readonly string[]): readonly string[] {
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index] ?? "";
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
      index += 1;
      continue;
    }
    if (SHELL_PREFIX_WRAPPERS.has(token)) {
      index += 1;
      continue;
    }
    break;
  }
  return tokens.slice(index);
}

function isShortFlagGroup(token: string): boolean {
  return token.length >= 2 && token.startsWith("-") && !token.startsWith("--");
}

function checkGhOrGlabTokenDump(binary: string, args: readonly string[]): ToolCallEventResult {
  let index = 0;
  while (index < args.length) {
    const tok = args[index] ?? "";
    if (tok === "-R" || tok === "--repo") {
      index += 2;
      continue;
    }
    if (tok.startsWith("--repo=")) {
      index += 1;
      continue;
    }
    break;
  }

  const sub = args[index] ?? "";
  const action = args[index + 1] ?? "";
  const rest = args.slice(index + 2);

  if (binary === "gh") {
    if (sub === "auth" && action === "token") {
      return block("gh auth token による認証トークンの出力をブロックしました。");
    }
    if (
      sub === "auth" &&
      action === "status" &&
      rest.some((arg) => arg === "--show-token" || (isShortFlagGroup(arg) && arg.includes("t")))
    ) {
      return block("gh auth status によるトークン表示（-t / --show-token）をブロックしました。");
    }
  }

  if (binary === "glab") {
    if (
      sub === "auth" &&
      action === "status" &&
      rest.some((arg) => arg === "--show-token" || (isShortFlagGroup(arg) && arg.includes("t")))
    ) {
      return block("glab auth status によるトークン表示（-t / --show-token）をブロックしました。");
    }
    if (sub === "config" && action === "get" && rest.some((arg) => arg === "token")) {
      return block("glab config get token による認証トークンの出力をブロックしました。");
    }
  }

  return undefined;
}

function checkGitCommand(args: readonly string[]): ToolCallEventResult {
  let index = 0;
  while (index < args.length) {
    const tok = args[index] ?? "";
    if (tok === "--") {
      index += 1;
      break;
    }
    if (GIT_GLOBAL_VALUE_OPTIONS.has(tok)) {
      index += 2;
      continue;
    }
    if (tok.startsWith("-C") && tok.length > 2) {
      index += 1;
      continue;
    }
    if (
      tok.startsWith("--git-dir=") ||
      tok.startsWith("--work-tree=") ||
      tok.startsWith("--namespace=") ||
      tok.startsWith("--super-prefix=") ||
      tok.startsWith("--config-env=") ||
      tok.startsWith("--exec-path=") ||
      tok === "-p" ||
      tok === "--paginate" ||
      tok === "--no-pager" ||
      tok === "--bare" ||
      tok === "--no-replace-objects" ||
      tok === "--literal-pathspecs"
    ) {
      index += 1;
      continue;
    }
    break;
  }

  const subcommand = args[index] ?? "";
  const rest = args.slice(index + 1);

  if (subcommand === "commit") {
    let i = 0;
    while (i < rest.length) {
      const tok = rest[i] ?? "";
      if (tok === "--") {
        break;
      }
      if (GIT_COMMIT_VALUE_OPTIONS.has(tok)) {
        i += 2;
        continue;
      }
      if (
        tok.startsWith("--message=") ||
        tok.startsWith("--file=") ||
        tok.startsWith("--author=") ||
        tok.startsWith("--date=") ||
        tok.startsWith("-m") && tok.length > 2 && tok !== "-m" ||
        tok.startsWith("-F") && tok.length > 2
      ) {
        i += 1;
        continue;
      }
      if (tok === "--no-verify" || /^--no-verif[a-z]*$/.test(tok)) {
        return block("git commit --no-verify によるフック回避をブロックしました。");
      }
      if (isShortFlagGroup(tok)) {
        const flags = tok.slice(1);
        for (let f = 0; f < flags.length; f += 1) {
          const flag = flags[f] ?? "";
          if (flag === "m" || flag === "F" || flag === "C" || flag === "c" || flag === "t") {
            break;
          }
          if (flag === "n") {
            return block("git commit -n（--no-verify）によるフック回避をブロックしました。");
          }
        }
      }
      i += 1;
    }
  }

  if (subcommand === "push") {
    const positionals: string[] = [];
    let endOfFlags = false;
    let i = 0;

    while (i < rest.length) {
      const tok = rest[i] ?? "";
      if (!endOfFlags && tok === "--") {
        endOfFlags = true;
        i += 1;
        continue;
      }
      if (!endOfFlags && GIT_PUSH_VALUE_OPTIONS.has(tok)) {
        i += 2;
        continue;
      }
      if (
        !endOfFlags &&
        (tok.startsWith("--push-option=") ||
          tok.startsWith("--receive-pack=") ||
          tok.startsWith("--exec=") ||
          tok.startsWith("--repo=") ||
          tok.startsWith("--recurse-submodules=") ||
          tok.startsWith("--signed="))
      ) {
        i += 1;
        continue;
      }
      if (!endOfFlags) {
        if (tok === "--no-verify" || /^--no-verif[a-z]*$/.test(tok)) {
          return block("git push --no-verify によるフック回避をブロックしました。");
        }
        if (tok === "--all" || tok === "--mirror") {
          return block(`git push ${tok} は広範囲の履歴書換えリスクがあるためブロックしました。`);
        }
        if (tok === "--force") {
          return block(
            "git push --force は履歴破壊リスクがあるためブロックしました。必要時は --force-with-lease を検討してください。",
          );
        }
        if (tok.startsWith("--force-with-lease") || tok.startsWith("--force-if-includes")) {
          i += 1;
          continue;
        }
        if (isShortFlagGroup(tok) && tok.slice(1).includes("f")) {
          return block(
            "git push -f は履歴破壊リスクがあるためブロックしました。必要時は --force-with-lease を検討してください。",
          );
        }
        if (tok.startsWith("-")) {
          i += 1;
          continue;
        }
      }
      positionals.push(tok);
      i += 1;
    }

    for (const refspec of positionals.slice(1)) {
      if (refspec.startsWith("+") && refspec.length > 1) {
        return block(
          "git push の +refspec による強制更新をブロックしました。必要時は --force-with-lease を検討してください。",
        );
      }
    }
  }

  return undefined;
}

function checkRmCommand(args: readonly string[]): ToolCallEventResult {
  let hasRecursive = false;
  let hasForce = false;

  for (const tok of args) {
    if (tok === "--") {
      break;
    }
    if (tok === "--recursive") {
      hasRecursive = true;
      continue;
    }
    if (tok === "--force") {
      hasForce = true;
      continue;
    }
    if (isShortFlagGroup(tok)) {
      const flags = tok.slice(1);
      if (flags.includes("r") || flags.includes("R")) {
        hasRecursive = true;
      }
      if (flags.includes("f")) {
        hasForce = true;
      }
    }
  }

  if (hasRecursive && hasForce) {
    return block(
      "rm の再帰・強制削除（-rf / -r -f）をブロックしました。対象を明示した安全な削除手順を使用してください。",
    );
  }
  return undefined;
}

function isHoldoutCliInvocation(tokens: readonly string[]): boolean {
  if (tokens.length < 2) {
    return false;
  }
  const binary = path.basename(tokens[0] ?? "");
  if (binary !== "node") {
    return false;
  }
  const scriptArg = tokens[1] ?? "";
  return path.basename(scriptArg) === "holdout-eval.mjs";
}

function isWorkRecordTransitionInvocation(tokens: readonly string[]): boolean {
  if (tokens.length < 3) {
    return false;
  }
  return (
    path.basename(tokens[0] ?? "") === "node" &&
    path.basename(tokens[1] ?? "") === "work-record.mjs" &&
    tokens[2] === "transition"
  );
}

function isHoldoutEvidenceJsonPath(resolvedPath: string): boolean {
  if (!isHoldoutStorePath(resolvedPath)) {
    return false;
  }
  const base = path.basename(resolvedPath).toLowerCase();
  const parent = path.basename(path.dirname(resolvedPath)).toLowerCase();
  return base.endsWith(".json") && parent.endsWith(".evidence");
}

function isCandidatePathToken(token: string): boolean {
  if (token.length === 0 || token.startsWith("-")) {
    return false;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(token)) {
    return false;
  }
  return true;
}

const SEARCH_COMMANDS = new Set(["rg", "grep", "egrep", "fgrep"]);
const SEARCH_VALUE_OPTIONS = new Set([
  "-A",
  "-B",
  "-C",
  "-m",
  "-g",
  "-t",
  "-T",
  "-j",
  "--max-count",
  "--glob",
  "--iglob",
  "--type",
  "--type-not",
  "--type-add",
  "--context",
  "--after-context",
  "--before-context",
  "--color",
  "--colors",
  "--encoding",
  "--max-depth",
  "--max-filesize",
  "--threads",
  "--replace",
  "--label",
  "--exclude",
  "--include",
  "--exclude-dir",
  "--include-dir",
  "--directories",
  "--devices",
  "--binary-files",
  "--sort",
  "--sortr",
  "--engine",
]);

function extractSearchFileOperands(binary: string, args: readonly string[]): readonly string[] {
  const positionals: string[] = [];
  const fileOperands: string[] = [];
  let hasExplicitPattern = false;
  let endOfFlags = false;

  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i] ?? "";
    if (!endOfFlags && tok === "--") {
      endOfFlags = true;
      continue;
    }
    if (!endOfFlags && tok.startsWith("-") && tok !== "-") {
      if (tok === "-e" || tok === "--regexp") {
        hasExplicitPattern = true;
        i += 1;
        continue;
      }
      if (tok.startsWith("--regexp=") || (tok.startsWith("-e") && tok.length > 2)) {
        hasExplicitPattern = true;
        continue;
      }
      if (tok === "-f" || tok === "--file") {
        hasExplicitPattern = true;
        const next = args[i + 1];
        if (next !== undefined) {
          fileOperands.push(next);
        }
        i += 1;
        continue;
      }
      if (tok.startsWith("--file=")) {
        hasExplicitPattern = true;
        fileOperands.push(tok.slice("--file=".length));
        continue;
      }
      if (tok.startsWith("-f") && tok.length > 2) {
        hasExplicitPattern = true;
        fileOperands.push(tok.slice(2));
        continue;
      }
      if (binary === "rg" && (tok === "-r" || tok === "--replace")) {
        i += 1;
        continue;
      }
      if (binary === "rg" && tok.startsWith("-r") && tok.length > 2) {
        continue;
      }
      if (SEARCH_VALUE_OPTIONS.has(tok)) {
        i += 1;
        continue;
      }
      continue;
    }
    positionals.push(tok);
  }

  const startIdx = hasExplicitPattern ? 0 : 1;
  for (let i = startIdx; i < positionals.length; i += 1) {
    const item = positionals[i];
    if (item !== undefined) {
      fileOperands.push(item);
    }
  }
  return fileOperands;
}

function extractSedFileOperands(args: readonly string[]): readonly string[] {
  const positionals: string[] = [];
  const fileOperands: string[] = [];
  let hasExplicitScript = false;
  let endOfFlags = false;

  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i] ?? "";
    if (!endOfFlags && tok === "--") {
      endOfFlags = true;
      continue;
    }
    if (!endOfFlags && tok.startsWith("-") && tok !== "-") {
      if (tok === "-e" || tok === "--expression") {
        hasExplicitScript = true;
        i += 1;
        continue;
      }
      if (tok.startsWith("--expression=") || (tok.startsWith("-e") && tok.length > 2)) {
        hasExplicitScript = true;
        continue;
      }
      if (tok === "-f" || tok === "--file") {
        hasExplicitScript = true;
        const next = args[i + 1];
        if (next !== undefined) {
          fileOperands.push(next);
        }
        i += 1;
        continue;
      }
      if (tok.startsWith("--file=")) {
        hasExplicitScript = true;
        fileOperands.push(tok.slice("--file=".length));
        continue;
      }
      if (tok.startsWith("-f") && tok.length > 2) {
        hasExplicitScript = true;
        fileOperands.push(tok.slice(2));
        continue;
      }
      continue;
    }
    positionals.push(tok);
  }

  const startIdx = hasExplicitScript ? 0 : 1;
  for (let i = startIdx; i < positionals.length; i += 1) {
    const item = positionals[i];
    if (item !== undefined) {
      fileOperands.push(item);
    }
  }
  return fileOperands;
}

function extractAwkFileOperands(args: readonly string[]): readonly string[] {
  const positionals: string[] = [];
  const fileOperands: string[] = [];
  let hasExplicitProgram = false;
  let endOfFlags = false;

  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i] ?? "";
    if (!endOfFlags && tok === "--") {
      endOfFlags = true;
      continue;
    }
    if (!endOfFlags && tok.startsWith("-") && tok !== "-") {
      if (tok === "-f" || tok === "--file") {
        hasExplicitProgram = true;
        const next = args[i + 1];
        if (next !== undefined) {
          fileOperands.push(next);
        }
        i += 1;
        continue;
      }
      if (tok.startsWith("--file=")) {
        hasExplicitProgram = true;
        fileOperands.push(tok.slice("--file=".length));
        continue;
      }
      if (tok.startsWith("-f") && tok.length > 2) {
        hasExplicitProgram = true;
        fileOperands.push(tok.slice(2));
        continue;
      }
      if (tok === "-v" || tok === "-F") {
        i += 1;
        continue;
      }
      continue;
    }
    positionals.push(tok);
  }

  const startIdx = hasExplicitProgram ? 0 : 1;
  for (let i = startIdx; i < positionals.length; i += 1) {
    const item = positionals[i];
    if (item !== undefined) {
      fileOperands.push(item);
    }
  }
  return fileOperands;
}

function extractReadFileOperands(binary: string, args: readonly string[]): readonly string[] {
  if (SEARCH_COMMANDS.has(binary)) {
    return extractSearchFileOperands(binary, args);
  }
  if (binary === "sed") {
    return extractSedFileOperands(args);
  }
  if (binary === "awk") {
    return extractAwkFileOperands(args);
  }
  if (binary === "curl") {
    const operands: string[] = [];
    for (const arg of args) {
      if (arg.startsWith("@") && arg.length > 1) {
        operands.push(arg.slice(1));
      } else if (isCandidatePathToken(arg)) {
        operands.push(arg);
      }
    }
    return operands;
  }
  return args.filter((arg) => isCandidatePathToken(arg));
}

function checkSegmentPaths(
  segment: ShellSegment,
  tokens: readonly string[],
  cwd: string,
): ToolCallEventResult {
  const binary = path.basename(tokens[0] ?? "");
  const args = tokens.slice(1);
  const holdoutCli = isHoldoutCliInvocation(tokens);
  const workRecordTransition = isWorkRecordTransitionInvocation(tokens);

  for (const redirectTarget of segment.redirectTargets) {
    const resolved = normalizeTargetPath(redirectTarget, cwd);
    if (isHoldoutStorePath(resolved)) {
      return block("agent-holdouts へのシェルリダイレクトをブロックしました。scripts/holdout-eval.mjs を使用してください。");
    }
    if (isWorkRecordJsonPath(resolved)) {
      return block(".work/*.json への直接書き込みをブロックしました。scripts/work-record.mjs を使用してください。");
    }
    if (isSecretFilePath(resolved)) {
      return block(`機密ファイル（${path.basename(resolved)}）へのシェル操作をブロックしました。`);
    }
  }

  if (!holdoutCli) {
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i] ?? "";
      const prev = args[i - 1] ?? "";
      const eqIndex = arg.indexOf("=");
      const isEvidenceFlagValue =
        workRecordTransition &&
        (prev === "--evidence" || arg.startsWith("--evidence="));

      let valuePart = "";
      if (eqIndex !== -1 && arg.startsWith("-")) {
        valuePart = arg.slice(eqIndex + 1);
      } else if (isCandidatePathToken(arg)) {
        valuePart = arg.includes("=") ? (arg.split("=", 2)[1] ?? "") : arg;
      } else {
        continue;
      }

      if (!isCandidatePathToken(valuePart)) {
        continue;
      }
      const resolved = normalizeTargetPath(valuePart, cwd);
      if (isHoldoutStorePath(resolved)) {
        if (isEvidenceFlagValue && isHoldoutEvidenceJsonPath(resolved)) {
          continue;
        }
        return block(
          "agent-holdouts への直接アクセスをブロックしました。scripts/holdout-eval.mjs を経由してください。",
        );
      }
    }
  }

  if (SHELL_READ_COMMANDS.has(binary)) {
    for (const operand of extractReadFileOperands(binary, args)) {
      if (!isCandidatePathToken(operand)) {
        continue;
      }
      const resolved = normalizeTargetPath(operand, cwd);
      if (isSecretFilePath(resolved)) {
        return block(`機密ファイル（${path.basename(resolved)}）の読取をブロックしました。`);
      }
    }
  }

  const isSedInPlace =
    binary === "sed" && args.some((a) => a === "-i" || a.startsWith("-i") || a === "--in-place" || a.startsWith("--in-place="));
  const isPerlInPlace = binary === "perl" && args.some((a) => a === "-i" || a.startsWith("-i"));

  if (SHELL_WORK_MUTATORS.has(binary) || isSedInPlace || isPerlInPlace) {
    for (const arg of args) {
      if (!isCandidatePathToken(arg)) {
        continue;
      }
      const resolved = normalizeTargetPath(arg, cwd);
      if (isWorkRecordJsonPath(resolved)) {
        return block(".work/*.json の直接変更・削除をブロックしました。scripts/work-record.mjs を使用してください。");
      }
    }
  }

  const isInlineScript =
    ((binary === "node" && args.some((a) => a === "-e" || a === "--eval" || a === "-p")) ||
      ((binary === "python" || binary === "python3" || binary.startsWith("python3.")) &&
        args.some((a) => a === "-c")));
  if (isInlineScript && /\.work[/\\][^"'`\s]+\.json/.test(segment.raw)) {
    return block("インラインスクリプトによる .work/*.json 編集をブロックしました。scripts/work-record.mjs を使用してください。");
  }

  return undefined;
}

function inspectBashCommand(command: string, cwd: string): ToolCallEventResult {
  for (const rawSegment of splitShellSegments(command)) {
    const segment = tokenizeSegment(rawSegment);
    const tokens = stripLeadingAssignmentsAndWrappers(segment.tokens);
    if (tokens.length === 0) {
      const pathOnly = checkSegmentPaths(segment, [], cwd);
      if (pathOnly !== undefined) {
        return pathOnly;
      }
      continue;
    }

    const binary = path.basename(tokens[0] ?? "");
    const args = tokens.slice(1);

    if (binary === "gh" || binary === "glab") {
      const tokenCheck = checkGhOrGlabTokenDump(binary, args);
      if (tokenCheck !== undefined) {
        return tokenCheck;
      }
    }

    if (binary === "git") {
      const gitCheck = checkGitCommand(args);
      if (gitCheck !== undefined) {
        return gitCheck;
      }
    }

    if (binary === "rm") {
      const rmCheck = checkRmCommand(args);
      if (rmCheck !== undefined) {
        return rmCheck;
      }
    }

    const pathCheck = checkSegmentPaths(segment, tokens, cwd);
    if (pathCheck !== undefined) {
      return pathCheck;
    }
  }

  return undefined;
}

export function inspectToolCall(
  event: ToolCallEvent,
  ctx?: ExtensionContext,
): ToolCallEventResult {
  const cwd = ctx?.cwd ?? process.cwd();
  const input = event.input;

  if (READ_TOOLS.has(event.toolName)) {
    const rawPath = typeof input?.path === "string" ? input.path.trim() : "";
    const targetPath = rawPath.length > 0 ? normalizeTargetPath(rawPath, cwd) : normalizeTargetPath(cwd, cwd);
    if (isHoldoutStorePath(targetPath)) {
      return block(
        "agent-holdouts への直接参照をブロックしました。scripts/holdout-eval.mjs を経由してください。",
      );
    }
    if (rawPath.length > 0 && isSecretFilePath(targetPath)) {
      return block(`機密ファイル（${path.basename(targetPath)}）の読取をブロックしました。`);
    }
    return undefined;
  }

  if (WRITE_TOOLS.has(event.toolName)) {
    const rawPath = typeof input?.path === "string" ? input.path.trim() : "";
    if (rawPath.length === 0) {
      return undefined;
    }
    const targetPath = normalizeTargetPath(rawPath, cwd);
    if (isHoldoutStorePath(targetPath)) {
      return block(
        "agent-holdouts への直接書き込みをブロックしました。scripts/holdout-eval.mjs を使用してください。",
      );
    }
    if (isWorkRecordJsonPath(targetPath)) {
      return block(
        ".work/*.json の直接編集をブロックしました。scripts/work-record.mjs を使用してください。",
      );
    }
    if (isSecretFilePath(targetPath)) {
      return block(`機密ファイル（${path.basename(targetPath)}）の編集をブロックしました。`);
    }
    return undefined;
  }

  if (event.toolName === "bash" && typeof input?.command === "string") {
    return inspectBashCommand(input.command, cwd);
  }

  return undefined;
}
