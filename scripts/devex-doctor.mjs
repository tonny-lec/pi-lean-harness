#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { emitJson, fail, parseArgs, resolveRepoRoot, validateTaskId } from "./lib/repo-state.mjs";

const COMPOSE_FILES = ["docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml"];
const HARDCODED_PORT_RE = /^\s*-\s*["']?(?:[\d.]+:)?\d{2,5}:\d{2,5}["']?\s*(?:#.*)?$/;
const JUST_TARGET_RE = /^([A-Za-z0-9][A-Za-z0-9_.-]*)\s*(?:[^:=]*):(?!=)/gm;
const MAKE_TARGET_RE = /^([A-Za-z0-9][A-Za-z0-9_.-]*)\s*:(?!=)/gm;

function safeReadText(filePath) {
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

function collectTargets(text, regex) {
  const names = new Set();
  for (const match of text.matchAll(regex)) {
    if (match[1]) {
      names.add(match[1]);
    }
  }
  return [...names];
}

function hasIgnorePattern(gitignoreText, patterns) {
  const lines = new Set(
    gitignoreText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("#")),
  );
  return patterns.some((pattern) => lines.has(pattern));
}

function cmdAudit(flags) {
  const repoRoot = resolveRepoRoot(typeof flags.repo === "string" ? flags.repo : process.cwd());
  const format = typeof flags.format === "string" ? flags.format : "text";
  if (format !== "text" && format !== "json") {
    fail(`Invalid --format "${format}". Expected "text" or "json".`);
  }

  const entrypoints = [];
  const pkgPath = path.join(repoRoot, "package.json");
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(safeReadText(pkgPath));
      const scripts = pkg && typeof pkg.scripts === "object" && pkg.scripts !== null ? pkg.scripts : {};
      for (const name of ["check-fast", "check", "test", "lint", "typecheck", "build"]) {
        if (typeof scripts[name] === "string") {
          entrypoints.push(`npm:${name}`);
        }
      }
    } catch {
      // Malformed package.json reported as missing entrypoints.
    }
  }

  const makefile = path.join(repoRoot, "Makefile");
  if (existsSync(makefile)) {
    for (const target of collectTargets(safeReadText(makefile), MAKE_TARGET_RE)) {
      if (["check-fast", "check", "test", "lint", "typecheck", "check-e2e"].includes(target)) {
        entrypoints.push(`make:${target}`);
      }
    }
  }

  const justfile = path.join(repoRoot, "Justfile");
  if (existsSync(justfile)) {
    for (const target of collectTargets(safeReadText(justfile), JUST_TARGET_RE)) {
      if (["check-fast", "check", "test", "lint", "typecheck", "check-e2e"].includes(target)) {
        entrypoints.push(`just:${target}`);
      }
    }
  }

  const gitignoreText = safeReadText(path.join(repoRoot, ".gitignore"));
  const ignoresWork = hasIgnorePattern(gitignoreText, [".work", ".work/", "/.work/", ".work/*"]);
  const ignoresEnvLocal = hasIgnorePattern(gitignoreText, [
    ".env.local",
    "/.env.local",
    ".env*",
    ".env.*",
  ]);

  const composeWarnings = [];
  for (const composeName of COMPOSE_FILES) {
    const composePath = path.join(repoRoot, composeName);
    if (!existsSync(composePath)) {
      continue;
    }
    const lines = safeReadText(composePath).split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      if (HARDCODED_PORT_RE.test(line)) {
        composeWarnings.push(`${composeName}:${String(index + 1)}: ${line.trim()}`);
      }
    }
  }

  const workflowDir = path.join(repoRoot, ".github", "workflows");
  const hasGithubCi =
    existsSync(workflowDir) &&
    readdirSync(workflowDir).some((name) => name.endsWith(".yml") || name.endsWith(".yaml"));
  const hasGitlabCi = existsSync(path.join(repoRoot, ".gitlab-ci.yml"));

  const findings = [];
  if (entrypoints.length === 0) {
    findings.push("検証入口（check-fast / check / test / lint / typecheck）が見つかりません。");
  }
  if (!ignoresWork) {
    findings.push(".gitignore に .work/ が含まれていません。");
  }
  if (!ignoresEnvLocal) {
    findings.push(".gitignore に .env.local（または .env*）が含まれていません。");
  }
  if (composeWarnings.length > 0) {
    findings.push(`compose ファイルに固定ポートがあります（${String(composeWarnings.length)}箇所）。`);
  }
  if (!hasGithubCi && !hasGitlabCi) {
    findings.push("CI 設定（.github/workflows または .gitlab-ci.yml）が見つかりません。");
  }

  const result = {
    repo_root: repoRoot,
    entrypoints,
    ignores: {
      work: ignoresWork,
      env_local: ignoresEnvLocal,
    },
    compose_hardcoded_ports: composeWarnings,
    ci: {
      github_actions: hasGithubCi,
      gitlab_ci: hasGitlabCi,
    },
    findings,
  };

  if (format === "json") {
    emitJson(result);
    return;
  }

  const lines = [
    `DevEx Audit: ${repoRoot}`,
    `- 検証入口: ${entrypoints.length > 0 ? entrypoints.join(", ") : "なし"}`,
    `- .gitignore (.work/): ${ignoresWork ? "OK" : "未設定"}`,
    `- .gitignore (.env.local): ${ignoresEnvLocal ? "OK" : "未設定"}`,
    `- CI: GitHub=${hasGithubCi ? "あり" : "なし"} / GitLab=${hasGitlabCi ? "あり" : "なし"}`,
    `- compose 固定ポート: ${String(composeWarnings.length)}件`,
  ];
  if (findings.length > 0) {
    lines.push("指摘:");
    for (const item of findings) {
      lines.push(`  - ${item}`);
    }
  }
  process.stdout.write(`${lines.join("\n")}\n`);
}

function cmdPorts(flags) {
  const taskId = validateTaskId(flags["task-id"]);
  const base = flags.base === undefined ? 10000 : Number.parseInt(String(flags.base), 10);
  const span = flags.span === undefined ? 20000 : Number.parseInt(String(flags.span), 10);
  const stride = flags.stride === undefined ? 10 : Number.parseInt(String(flags.stride), 10);

  if (!Number.isInteger(base) || base < 1024) {
    fail("--base must be an integer >= 1024.");
  }
  if (!Number.isInteger(span) || span < 100) {
    fail("--span must be an integer >= 100.");
  }
  if (!Number.isInteger(stride) || stride < 3 || stride >= span) {
    fail("--stride must be an integer >= 3 and < --span.");
  }
  if (base + span > 65535) {
    fail("--base + --span must be <= 65535.");
  }

  const slots = Math.floor(span / stride);
  const digestHex = createHash("sha256").update(taskId).digest("hex").slice(0, 8);
  const digestInt = Number.parseInt(digestHex, 16);
  const slot = digestInt % slots;
  const basePort = base + slot * stride;
  if (basePort + 2 > 65535) {
    fail("Computed port exceeds 65535.");
  }

  emitJson({
    task_id: taskId,
    slot,
    APP_PORT: basePort,
    DB_PORT: basePort + 1,
    AUX_PORT: basePort + 2,
  });
}

function main() {
  const rawArgs = process.argv.slice(2);
  const subcommand = rawArgs[0];
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    process.stdout.write(
      [
        "Usage: node scripts/devex-doctor.mjs <subcommand> [options]",
        "Subcommands: audit, ports",
      ].join("\n") + "\n",
    );
    return;
  }
  const { flags } = parseArgs(rawArgs.slice(1));
  try {
    switch (subcommand) {
      case "audit":
        cmdAudit(flags);
        break;
      case "ports":
        cmdPorts(flags);
        break;
      default:
        fail(`Unknown subcommand: ${subcommand}`);
    }
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error), 1);
  }
}

main();
