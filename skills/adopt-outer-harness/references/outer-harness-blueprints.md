# Outer Harness Blueprints（外側ハーネス標準テンプレート集）

[adopt-outer-harness](../SKILL.md) で外側ハーネスディレクトリ（`~/proj-harness/`）へ導入するベースライン集です。不要な設定は削って最小限で使ってください。

---

## 1. 外側ハーネスの推奨ディレクトリ構成

```text
~/proj-harness/                     # ここで pi を起動する
├── AGENTS.md                       # 外側ハーネス最小契約・運用規約
├── .gitignore                      # 外側ハーネス自体を Git 管理する場合のみ
├── docs/                           # 設計メモ・調査記録・運用ドキュメント
├── hooks/                          # エージェント非依存の Git フック（core.hooksPath 先）
│   └── pre-push                    # 実行権限（chmod +x）を付与
├── .pi/
│   ├── extensions/
│   │   └── repo-hygiene-guard.ts   # 必須：開発リポジトリゼロ汚染ガード
│   ├── settings.json               # 任意：プロジェクト固有の Pi 設定
│   └── mcp.json                    # 任意：プロジェクト固有の MCP 設定
├── .agents/
│   └── skills/                     # 任意：プロジェクト固有スキル（verify-<app> 等）
├── .work/                          # 作業記録 JSON・ローカル MR 下書き（Git 管理外）
│   └── mr/
└── <dev-repo>/                     # 開発 Git リポジトリ（完全ゼロ汚染）
```

### 外側ハーネス自体を Git 管理する場合の `.gitignore`

```gitignore
<dev-repo>/
.work/
.local-data/
.env.local
```

---

## 2. 既存フック・ルールの 4 層仕分けマトリクス

特定ツールの固有形式に依存せず、既存のフック・スクリプト・ルールを次の 4 層に仕分けます。

| 層 | 判定基準 | 移行先・対応 |
| --- | --- | --- |
| **Layer 1: 既存グローバル防壁で代替** | グローバル導入済み `pi-lean-harness` がすでにカバーしている | **重複削除**（移植しない） |
| **Layer 2: エージェント非依存の Git/リポジトリ検証** | 人間・CI・他エージェントでも同じく走らせたい `pre-commit` / `pre-push` 等 | `hooks/` 配下へ移設し、`git -C ./<dev-repo> config --local core.hooksPath ../hooks` で接続 |
| **Layer 3: プロジェクト固有の Pi 実行時フック** | 特定パス編集ガード、編集後の自動フォーマット/Lint、独自コンテキスト注入など | `.pi/extensions/*.ts`（`tool_call` / `tool_result` / `before_agent_start` / `agent_before_settle`）へ変換 |
| **Layer 4: 機械判定できない判断基準・手順・資料** | 設計方針、レビュー観点、プロジェクト固有ドメイン知識、調査手順 | `AGENTS.md` / `docs/` / `.agents/skills/` |

### Layer 1 で重複削除できる `pi-lean-harness` 現行機能

- `before_agent_start` による極薄の常時ガイダンス（`[pi-lean-harness]`）
- `edit` ツール追加行に対するコメント型抑止ディレクティブ警告（`@ts-ignore`, `@ts-nocheck`, `eslint-disable`, `# noqa`, `# type: ignore`, `//nolint`）
- `/deslop` オンデマンドプロンプトによるスコープ限定クリーンアップ
- なお、グローバル導入した `pi-lean-harness` や拡張が将来・別途提供する汎用ガード（機密読取、トークン露出、危険 Git/`rm -rf`、`.work/*.json` 保護等）と重複する項目がある場合も Layer 1 として重複削除します。

### Layer 3 変換用 Pi 拡張スケルトン（外部依存ゼロ）

Layer 3 拡張では対話確認・カウントダウン付きダイアログ（`ctx.ui.confirm` 等）は使わず、非対話ハードブロック（`{ block: true, reason }`）または `tool_result` 処理に限定します。

```ts
interface MinimalToolEvent {
  readonly toolName: string;
  readonly input?: Readonly<Record<string, unknown>>;
}

interface MinimalToolCallResult {
  readonly block: true;
  readonly reason: string;
}

interface MinimalPiAPI {
  on(
    event: "tool_call",
    handler: (event: MinimalToolEvent) => MinimalToolCallResult | undefined,
  ): void;
  on(
    event: "tool_result",
    handler: (event: MinimalToolEvent) => void,
  ): void;
}

export default function projectHookExtension(pi: MinimalPiAPI): void {
  pi.on("tool_call", (event) => {
    if (event.toolName === "edit" || event.toolName === "write") {
      const target = typeof event.input?.path === "string" ? event.input.path : "";
      if (target.includes("generated/")) {
        return {
          block: true,
          reason: "[outer-harness] generated/ 配下は直接編集せず、生成コマンドを再実行してください。",
        };
      }
    }
    return undefined;
  });

  pi.on("tool_result", (event) => {
    if (event.toolName === "edit" || event.toolName === "write") {
      return;
    }
  });
}
```

---

## 3. 開発リポジトリゼロ汚染ガード雛形（`.pi/extensions/repo-hygiene-guard.ts`）

`DEV_REPO_DIR` を対象の開発リポジトリディレクトリ名へ書き換え、管理者によって既に Git 追跡されている AI 関連ファイルがある場合のみ `ALLOWED_TRACKED_PATHS`（開発リポジトリルート相対の POSIX パス）へ列挙します。

> 信頼境界: 同一 OS ユーザー環境での誤汚染防止ガードです。OS レベルのサンドボックス隔離ではありません。

<!-- blueprint:repo-hygiene-guard.ts -->
```ts
import { existsSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";

interface ToolCallEvent {
  readonly toolName: string;
  readonly input?: Readonly<Record<string, unknown>>;
}

interface ExtensionContext {
  readonly cwd?: string;
}

type ToolCallResult =
  | {
      readonly block: true;
      readonly reason: string;
    }
  | undefined;

interface ExtensionAPI {
  on(
    event: "tool_call",
    handler: (event: ToolCallEvent, ctx?: ExtensionContext) => ToolCallResult,
  ): void;
}

export interface RepoHygieneGuardConfig {
  readonly devRepoDir?: string;
  readonly allowedTrackedPaths?: readonly string[];
}

const DEV_REPO_DIR = "<dev-repo>";
const ALLOWED_TRACKED_PATHS: readonly string[] = [];

const WRITE_TOOLS = new Set(["write", "edit"]);
const SHELL_MUTATORS = new Set([
  "mkdir",
  "touch",
  "cp",
  "mv",
  "ln",
  "tee",
  "install",
  "rsync",
]);
const FILE_TRANSFER_MUTATORS = new Set(["cp", "mv", "rsync", "install"]);
const SHELL_PREFIX_WRAPPERS = new Set(["command", "builtin"]);

const FORBIDDEN_DIRS = new Set([
  ".pi",
  ".agents",
  ".claude",
  ".cursor",
  ".gemini",
  ".work",
]);

const FORBIDDEN_FILES = new Set([
  "agents.md",
  "agents.override.md",
  "claude.md",
  ".mcp.json",
  ".cursorrules",
  ".windsurfrules",
]);

type ShellEntry =
  | { readonly kind: "push_subshell" }
  | { readonly kind: "pop_subshell" }
  | { readonly kind: "command"; readonly raw: string };

interface ShellSegment {
  readonly tokens: readonly string[];
  readonly redirectTargets: readonly string[];
}

interface ShellDirState {
  cwd: string | null;
  prevCwd: string | null;
  dirStack: (string | null)[];
}

function block(reason: string): ToolCallResult {
  return { block: true, reason: `[outer-harness] ${reason}` };
}

function expandHome(rawPath: string): string {
  const home = os.homedir();
  if (rawPath === "~") {
    return home;
  }
  if (rawPath.startsWith("~/")) {
    return path.join(home, rawPath.slice(2));
  }
  return rawPath;
}

function hasDynamicShellExpansion(value: string): boolean {
  return value.includes("$") || value.includes("`");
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

function isInsideDir(targetPath: string, dirPath: string): boolean {
  if (targetPath === dirPath) {
    return true;
  }
  const prefix = dirPath.endsWith(path.sep) ? dirPath : `${dirPath}${path.sep}`;
  return targetPath.startsWith(prefix);
}

function toPosixRelative(fromDir: string, targetPath: string): string {
  return path.relative(fromDir, targetPath).split(path.sep).join("/");
}

function splitShellEntries(command: string): readonly ShellEntry[] {
  const entries: ShellEntry[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let cmdSubDepth = 0;
  let index = 0;

  const flushCommand = (): void => {
    const trimmed = current.trim();
    if (trimmed.length > 0) {
      entries.push({ kind: "command", raw: trimmed });
    }
    current = "";
  };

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

    if (ch === "$" && command[index + 1] === "(") {
      cmdSubDepth += 1;
      current += "$(";
      index += 2;
      continue;
    }

    if (quote === '"') {
      if (cmdSubDepth > 0 && ch === ")") {
        cmdSubDepth -= 1;
      }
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

    if (cmdSubDepth > 0) {
      if (ch === "(") {
        cmdSubDepth += 1;
      } else if (ch === ")") {
        cmdSubDepth -= 1;
      }
      current += ch;
      index += 1;
      continue;
    }

    if (ch === "(") {
      flushCommand();
      entries.push({ kind: "push_subshell" });
      index += 1;
      continue;
    }

    if (ch === ")") {
      flushCommand();
      entries.push({ kind: "pop_subshell" });
      index += 1;
      continue;
    }

    const two = command.slice(index, index + 2);
    if (two === "&&" || two === "||") {
      flushCommand();
      index += 2;
      continue;
    }

    if (ch === ";" || ch === "|" || ch === "\n") {
      flushCommand();
      index += 1;
      continue;
    }

    current += ch;
    index += 1;
  }

  flushCommand();
  return entries;
}

function tokenizeSegment(segment: string): ShellSegment {
  const tokens: string[] = [];
  const redirectTargets: string[] = [];
  let current = "";
  let hasToken = false;
  let quote: "'" | '"' | null = null;
  let pendingRedirect = false;
  let index = 0;

  const flush = (): void => {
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
  return { tokens, redirectTargets };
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

function isCandidatePathToken(token: string): boolean {
  if (token.length === 0 || token.startsWith("-")) {
    return false;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(token)) {
    return false;
  }
  return true;
}

function resolveDirArg(rawTarget: string, effectiveCwd: string | null): string | null {
  if (hasDynamicShellExpansion(rawTarget)) {
    return null;
  }
  const expanded = expandHome(rawTarget);
  if (path.isAbsolute(expanded)) {
    return resolveWithExistingAncestor(path.resolve(expanded));
  }
  if (effectiveCwd === null) {
    return null;
  }
  return resolveWithExistingAncestor(path.resolve(effectiveCwd, expanded));
}

function cloneDirState(state: ShellDirState): ShellDirState {
  return {
    cwd: state.cwd,
    prevCwd: state.prevCwd,
    dirStack: [...state.dirStack],
  };
}

function applyDirectoryCommand(tokens: readonly string[], state: ShellDirState): boolean {
  const binary = path.basename(tokens[0] ?? "");
  const args = tokens.slice(1);

  if (binary === "cd") {
    let target: string | undefined;
    let endOfFlags = false;
    for (const tok of args) {
      if (!endOfFlags && tok === "--") {
        endOfFlags = true;
        continue;
      }
      if (!endOfFlags && isShortFlagGroup(tok) && /^[LPe@]+$/.test(tok.slice(1))) {
        continue;
      }
      if (!endOfFlags && tok.startsWith("-") && tok !== "-") {
        state.prevCwd = state.cwd;
        state.cwd = null;
        return true;
      }
      target = tok;
      break;
    }
    if (target === undefined) {
      state.prevCwd = state.cwd;
      state.cwd = resolveWithExistingAncestor(os.homedir());
      return true;
    }
    if (target === "-") {
      const next = state.prevCwd;
      state.prevCwd = state.cwd;
      state.cwd = next;
      return true;
    }
    const next = resolveDirArg(target, state.cwd);
    state.prevCwd = state.cwd;
    state.cwd = next;
    return true;
  }

  if (binary === "pushd") {
    let target: string | undefined;
    let noChangeDir = false;
    let endOfFlags = false;
    for (const tok of args) {
      if (!endOfFlags && tok === "--") {
        endOfFlags = true;
        continue;
      }
      if (!endOfFlags && tok === "-n") {
        noChangeDir = true;
        continue;
      }
      target = tok;
      break;
    }
    if (target === undefined) {
      if (!noChangeDir && state.dirStack.length > 0) {
        const top = state.dirStack.pop() ?? null;
        state.dirStack.push(state.cwd);
        state.prevCwd = state.cwd;
        state.cwd = top;
      }
      return true;
    }
    const next = resolveDirArg(target, state.cwd);
    if (noChangeDir) {
      state.dirStack.push(next);
      return true;
    }
    state.dirStack.push(state.cwd);
    state.prevCwd = state.cwd;
    state.cwd = next;
    return true;
  }

  if (binary === "popd") {
    const noChangeDir = args.includes("-n");
    if (state.dirStack.length > 0) {
      const popped = state.dirStack.pop() ?? null;
      if (!noChangeDir) {
        state.prevCwd = state.cwd;
        state.cwd = popped;
      }
    } else if (!noChangeDir) {
      state.cwd = null;
    }
    return true;
  }

  return false;
}

export function createRepoHygieneGuard(config?: RepoHygieneGuardConfig) {
  const devRepoDir = config?.devRepoDir ?? (process.env.PI_DEV_REPO_DIR || DEV_REPO_DIR);
  const allowedSet = new Set(
    (config?.allowedTrackedPaths ?? ALLOWED_TRACKED_PATHS).map((entry) =>
      entry.replaceAll("\\", "/").replace(/^\.\//, ""),
    ),
  );

  function isForbiddenRelPath(relPosix: string): boolean {
    if (allowedSet.has(relPosix)) {
      return false;
    }
    const segments = relPosix.split("/").filter((seg) => seg.length > 0);
    const hasForbiddenDir = segments.some((seg) => FORBIDDEN_DIRS.has(seg.toLowerCase()));
    const baseName = (segments[segments.length - 1] ?? "").toLowerCase();
    const hasForbiddenFile = FORBIDDEN_FILES.has(baseName);
    return hasForbiddenDir || hasForbiddenFile;
  }

  function checkFileTransfer(
    tokens: readonly string[],
    effectiveCwd: string | null,
    devRepoRoot: string,
  ): ToolCallResult {
    const binary = path.basename(tokens[0] ?? "");
    if (!FILE_TRANSFER_MUTATORS.has(binary)) {
      return undefined;
    }

    const args = tokens.slice(1);
    let targetDir: string | null = null;
    const positionals: string[] = [];
    let endOfFlags = false;
    let i = 0;

    while (i < args.length) {
      const tok = args[i] ?? "";
      if (!endOfFlags && tok === "--") {
        endOfFlags = true;
        i += 1;
        continue;
      }
      if (!endOfFlags) {
        if (tok === "-t" || tok === "--target-directory") {
          targetDir = args[i + 1] ?? "";
          i += 2;
          continue;
        }
        if (tok.startsWith("--target-directory=")) {
          targetDir = tok.slice("--target-directory=".length);
          i += 1;
          continue;
        }
        if (tok.startsWith("-t") && tok.length > 2) {
          targetDir = tok.slice(2);
          i += 1;
          continue;
        }
        if (
          tok === "-S" ||
          tok === "--suffix" ||
          (binary === "install" && (tok === "-m" || tok === "-o" || tok === "-g" || tok === "--mode" || tok === "--owner" || tok === "--group")) ||
          (binary === "rsync" && (tok === "-e" || tok === "--rsh" || tok === "--exclude" || tok === "--include" || tok === "--filter"))
        ) {
          i += 2;
          continue;
        }
        if (tok.startsWith("-")) {
          i += 1;
          continue;
        }
      }
      positionals.push(tok);
      i += 1;
    }

    const sources = targetDir !== null ? positionals : positionals.slice(0, -1);
    const dest = targetDir !== null ? targetDir : positionals[positionals.length - 1];
    if (sources.length === 0 || dest === undefined) {
      return undefined;
    }

    const forbiddenSources = sources.filter((src) => {
      const normalized = src.replaceAll("\\", "/").replace(/\/+$/, "").replace(/^\.\//, "");
      return isForbiddenRelPath(normalized);
    });
    if (forbiddenSources.length === 0) {
      return undefined;
    }

    const resolvedDest = resolveDirArg(dest, effectiveCwd);
    if (resolvedDest === null || isInsideDir(resolvedDest, devRepoRoot)) {
      return block(
        `開発リポジトリ内（${devRepoDir}）への AI 関連・作業ファイル（${forbiddenSources.join(", ")}）のコピー・移動は禁止されています。`,
      );
    }
    return undefined;
  }

  function checkForbiddenTarget(
    rawTarget: string,
    effectiveCwd: string | null,
    devRepoRoot: string,
  ): ToolCallResult {
    const expanded = expandHome(rawTarget);
    if (effectiveCwd === null && !path.isAbsolute(expanded)) {
      const normalizedRel = expanded.replaceAll("\\", "/").replace(/^\.\//, "");
      if (isForbiddenRelPath(normalizedRel)) {
        return block(
          `移動先ディレクトリが解決できない状態で禁止対象名（${rawTarget}）への操作を検出したためブロックしました。`,
        );
      }
      return undefined;
    }

    const absTarget = path.isAbsolute(expanded)
      ? path.resolve(expanded)
      : path.resolve(effectiveCwd ?? "", expanded);
    const resolvedTarget = resolveWithExistingAncestor(absTarget);
    if (!isInsideDir(resolvedTarget, devRepoRoot) || resolvedTarget === devRepoRoot) {
      return undefined;
    }

    const relPosix = toPosixRelative(devRepoRoot, resolvedTarget);
    if (isForbiddenRelPath(relPosix)) {
      return block(
        `開発リポジトリ内（${devRepoDir}/${relPosix}）への AI 関連・作業ファイルの配置は禁止されています。外側ハーネスディレクトリ（./.pi/, ./.agents/, ./.work/, ./AGENTS.md 等）へ配置してください。`,
      );
    }
    return undefined;
  }

  function checkSymlinkCreation(
    tokens: readonly string[],
    effectiveCwd: string | null,
    devRepoRoot: string,
  ): ToolCallResult {
    const binary = path.basename(tokens[0] ?? "");
    if (binary !== "ln") {
      return undefined;
    }

    const args = tokens.slice(1);
    let isSymbolic = false;
    let targetDir: string | null = null;
    const positionals: string[] = [];
    let endOfFlags = false;
    let i = 0;

    while (i < args.length) {
      const tok = args[i] ?? "";
      if (!endOfFlags && tok === "--") {
        endOfFlags = true;
        i += 1;
        continue;
      }
      if (!endOfFlags) {
        if (tok === "--symbolic") {
          isSymbolic = true;
          i += 1;
          continue;
        }
        if (tok === "-t" || tok === "--target-directory") {
          targetDir = args[i + 1] ?? "";
          i += 2;
          continue;
        }
        if (tok.startsWith("--target-directory=")) {
          targetDir = tok.slice("--target-directory=".length);
          i += 1;
          continue;
        }
        if (tok.startsWith("-t") && tok.length > 2) {
          targetDir = tok.slice(2);
          i += 1;
          continue;
        }
        if (tok === "-S" || tok === "--suffix") {
          i += 2;
          continue;
        }
        if (tok.startsWith("--suffix=") || tok.startsWith("--backup=") || (tok.startsWith("-S") && tok.length > 2)) {
          i += 1;
          continue;
        }
        if (isShortFlagGroup(tok)) {
          const flags = tok.slice(1);
          const tIdx = flags.indexOf("t");
          if (flags.includes("s")) {
            isSymbolic = true;
          }
          if (tIdx !== -1) {
            if (tIdx < flags.length - 1) {
              targetDir = flags.slice(tIdx + 1);
              i += 1;
            } else {
              targetDir = args[i + 1] ?? "";
              i += 2;
            }
            continue;
          }
          i += 1;
          continue;
        }
      }
      positionals.push(tok);
      i += 1;
    }

    if (!isSymbolic) {
      return undefined;
    }

    let dest: string | null = null;
    if (targetDir !== null) {
      dest = targetDir;
    } else if (positionals.length === 1) {
      dest = null;
    } else if (positionals.length >= 2) {
      dest = positionals[positionals.length - 1] ?? null;
    } else {
      return undefined;
    }

    let resolvedDest: string | null;
    if (dest === null) {
      resolvedDest = effectiveCwd === null ? null : resolveWithExistingAncestor(effectiveCwd);
    } else {
      resolvedDest = resolveDirArg(dest, effectiveCwd);
    }

    if (resolvedDest === null || isInsideDir(resolvedDest, devRepoRoot)) {
      return block(
        `開発リポジトリ内（${devRepoDir}）への symlink 作成は禁止されています。外側ハーネスディレクトリ側で管理してください。`,
      );
    }
    return undefined;
  }

  return function inspectToolCall(event: ToolCallEvent, ctx?: ExtensionContext): ToolCallResult {
    const cwd = ctx?.cwd ?? process.cwd();
    const devRepoRoot = resolveWithExistingAncestor(path.resolve(cwd, devRepoDir));

    if (WRITE_TOOLS.has(event.toolName)) {
      const target = typeof event.input?.path === "string" ? event.input.path.trim() : "";
      if (target.length === 0) {
        return undefined;
      }
      return checkForbiddenTarget(target, cwd, devRepoRoot);
    }

    if (event.toolName === "bash") {
      const command = typeof event.input?.command === "string" ? event.input.command : "";
      if (command.trim().length === 0) {
        return undefined;
      }
      const stateStack: ShellDirState[] = [];
      let state: ShellDirState = {
        cwd: resolveWithExistingAncestor(cwd),
        prevCwd: resolveWithExistingAncestor(cwd),
        dirStack: [],
      };

      for (const entry of splitShellEntries(command)) {
        if (entry.kind === "push_subshell") {
          stateStack.push(cloneDirState(state));
          continue;
        }
        if (entry.kind === "pop_subshell") {
          const previous = stateStack.pop();
          if (previous) {
            state = previous;
          }
          continue;
        }

        const segment = tokenizeSegment(entry.raw);
        for (const redirectTarget of segment.redirectTargets) {
          const blocked = checkForbiddenTarget(redirectTarget, state.cwd, devRepoRoot);
          if (blocked) {
            return blocked;
          }
        }
        const tokens = stripLeadingAssignmentsAndWrappers(segment.tokens);
        if (tokens.length === 0) {
          continue;
        }
        if (applyDirectoryCommand(tokens, state)) {
          continue;
        }
        const symlinkBlocked = checkSymlinkCreation(tokens, state.cwd, devRepoRoot);
        if (symlinkBlocked) {
          return symlinkBlocked;
        }
        const transferBlocked = checkFileTransfer(tokens, state.cwd, devRepoRoot);
        if (transferBlocked) {
          return transferBlocked;
        }
        const binary = path.basename(tokens[0] ?? "");
        if (!SHELL_MUTATORS.has(binary)) {
          continue;
        }
        for (const arg of tokens.slice(1)) {
          if (!isCandidatePathToken(arg)) {
            continue;
          }
          const blocked = checkForbiddenTarget(arg, state.cwd, devRepoRoot);
          if (blocked) {
            return blocked;
          }
        }
      }
    }

    return undefined;
  };
}

export default function repoHygieneGuardExtension(pi: ExtensionAPI): void {
  const guard = createRepoHygieneGuard({
    devRepoDir: process.env.PI_DEV_REPO_DIR || DEV_REPO_DIR,
    allowedTrackedPaths: ALLOWED_TRACKED_PATHS,
  });
  pi.on("tool_call", (event, ctx) => guard(event, ctx));
}
```

---

## 4. 外側 `AGENTS.md` 最小契約テンプレート

```markdown
# Outer Harness Contract

- 開発リポジトリ: `./<dev-repo>`（Git 管理対象。ここで `pi` を開かず、本外側ディレクトリで起動する）
- 設計・運用資料: `./docs/`

## ゼロ汚染ルール

- `./<dev-repo>/` 内に AI 関連ファイル（`AGENTS.md`, `CLAUDE.md`, `.pi/`, `.agents/`, `.claude/`, `.cursor/`, `.gemini/`）、`.work/`、symlink を作成・配置しない（`.pi/extensions/repo-hygiene-guard.ts` でガード）。
- `./<dev-repo>/.git/info/exclude` への AI 用パターン追記も行わない。

## 外側ハーネスパス規約

- Git 操作は `git -C ./<dev-repo>` で実行し、ローカル MR 下書きや作業記録は外側 `./.work/`（例: `./.work/mr/<sanitized-branch>.md`）へ出力する。
- プロジェクト固有スキルや補助ラッパーは外側 `.agents/skills/` や外側ルートへ置き、対象コードのみ `./<dev-repo>` を参照する。
- `--repo` / `--file` オプションを持つ外部 CLI やスキルを併用する場合は、必ず `--repo ./<dev-repo> --file ./.work/<task-id>.json` のように外側保存先を明示する。
```

---

## 5. Git `core.hooksPath` 安全設定レシピ（既存フック衝突回避付き）

### 5.1 事前確認（読み取り専用）

```bash
git -C ./<dev-repo> config --get core.hooksPath
ls -la ./<dev-repo>/.git/hooks/
```

### 5.2 既存フックがない場合の接続

```bash
chmod +x ./hooks/pre-push
git -C ./<dev-repo> config --local core.hooksPath ../hooks
git -C ./<dev-repo> status --short
```

### 5.3 既存フックがある場合のチェーンラッパー例（`./hooks/pre-push`）

既存フック（`.githooks/pre-push` や `.git/hooks/pre-push` 等）を壊さないよう、外側チェックの後に既存フックへ引き継ぎます。`core.hooksPath` を切り替えると `.git/hooks/` 配下の他フック（`pre-commit` / `commit-msg` 等）も参照されなくなるため、5.1 の事前確認で**全有効フックを棚卸し**し、同じラッパー構成で引数・標準入力・終了コード（再帰呼出なし）を保ったまま全対象をチェーンしてください。

```sh
#!/bin/sh
set -eu

EXISTING_HOOK="./.githooks/pre-push"
if [ -x "$EXISTING_HOOK" ]; then
  exec "$EXISTING_HOOK" "$@"
fi
```
