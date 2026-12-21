import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

const TASK_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const STALE_LOCK_MS = 30_000;
const LOCK_TIMEOUT_MS = 2_000;
const GIT_TIMEOUT_MS = 5_000;
const GIT_MAX_BUFFER = 8 * 1024 * 1024;
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

export function validateTaskId(taskId) {
  if (typeof taskId !== "string" || !TASK_ID_RE.test(taskId)) {
    throw new Error(
      `Invalid task-id "${String(taskId)}". Use 1-64 chars matching [a-zA-Z0-9][a-zA-Z0-9._-]*.`,
    );
  }
  return taskId;
}

export function runGit(repoDir, args, opts = {}) {
  const result = spawnSync("git", args, {
    cwd: repoDir,
    encoding: opts.buffer ? undefined : "utf8",
    timeout: opts.timeout ?? GIT_TIMEOUT_MS,
    maxBuffer: opts.maxBuffer ?? GIT_MAX_BUFFER,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? (opts.buffer ? Buffer.alloc(0) : ""),
    stderr: typeof result.stderr === "string" ? result.stderr : "",
  };
}

export function resolveRepoRoot(repoDir = process.cwd()) {
  const abs = path.resolve(repoDir);
  const res = runGit(abs, ["rev-parse", "--show-toplevel"]);
  if (res.status === 0 && typeof res.stdout === "string" && res.stdout.trim().length > 0) {
    return path.resolve(res.stdout.trim());
  }
  return abs;
}

export function computeRepoSlug(repoRoot) {
  let canonical = path.resolve(repoRoot);
  try {
    canonical = realpathSync(canonical);
  } catch {
    // Keep resolved path when repoRoot does not exist yet.
  }
  const base = path
    .basename(canonical)
    .toLowerCase()
    .replaceAll(/[^a-z0-9._-]+/g, "-")
    .replaceAll(/^-+|-+$/g, "");
  const safeBase = base.length > 0 ? base.slice(0, 32) : "repo";
  const digest = createHash("sha256").update(canonical).digest("hex").slice(0, 8);
  return `${safeBase}-${digest}`;
}

export function getHoldoutBaseDir() {
  const envDir = process.env.PI_HOLDOUT_DIR?.trim();
  if (envDir !== undefined && envDir.length > 0) {
    if (envDir === "~") {
      return os.homedir();
    }
    if (envDir.startsWith("~/")) {
      return path.resolve(os.homedir(), envDir.slice(2));
    }
    return path.resolve(envDir);
  }
  return path.join(os.homedir(), ".local", "state", "agent-holdouts");
}

export function sha256Hex(input) {
  return createHash("sha256").update(input).digest("hex");
}

export function getHeadSha(repoRoot) {
  const res = runGit(repoRoot, ["rev-parse", "--verify", "HEAD"]);
  if (res.status === 0 && typeof res.stdout === "string") {
    return res.stdout.trim();
  }
  return "UNBORN";
}

function isExcludedFromFingerprint(relPath) {
  const normalized = relPath.replaceAll("\\", "/");
  return normalized === ".work" || normalized.startsWith(".work/");
}

export function computeTreeFingerprint(repoRoot) {
  const root = resolveRepoRoot(repoRoot);
  const hash = createHash("sha256");
  hash.update("v1\n");

  const head = getHeadSha(root);
  hash.update(`HEAD:${head}\n`);

  const staged = runGit(
    root,
    ["diff", "--cached", "--binary", "--no-color", "--", ".", ":(exclude).work"],
    { buffer: true },
  );
  hash.update(`STAGED:${String(staged.status)}\n`);
  hash.update(staged.stdout);
  hash.update("\n");

  const unstaged = runGit(
    root,
    ["diff", "--binary", "--no-color", "--", ".", ":(exclude).work"],
    { buffer: true },
  );
  hash.update(`UNSTAGED:${String(unstaged.status)}\n`);
  hash.update(unstaged.stdout);
  hash.update("\n");

  const untracked = runGit(root, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (untracked.status === 0 && typeof untracked.stdout === "string") {
    const files = untracked.stdout
      .split("\0")
      .filter((entry) => entry.length > 0 && !isExcludedFromFingerprint(entry))
      .sort();
    for (const rel of files) {
      const full = path.join(root, rel);
      hash.update(`U:${rel}\0`);
      if (existsSync(full)) {
        try {
          const st = statSync(full);
          if (st.isFile()) {
            hash.update(readFileSync(full));
          } else {
            hash.update(`mode:${String(st.mode)}`);
          }
        } catch {
          hash.update("unreadable");
        }
      }
      hash.update("\n");
    }
  }

  return hash.digest("hex");
}

function sleepSync(ms) {
  Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
}

export function withFileLock(lockPath, fn) {
  mkdirSync(path.dirname(lockPath), { recursive: true });
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  let fd = null;

  while (fd === null) {
    try {
      fd = openSync(lockPath, "wx");
      writeFileSync(fd, `${String(process.pid)}:${String(Date.now())}\n`, "utf8");
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
      if (code !== "EEXIST") {
        throw error;
      }
      try {
        const ageMs = Date.now() - statSync(lockPath).mtimeMs;
        if (ageMs > STALE_LOCK_MS) {
          unlinkSync(lockPath);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for lock: ${lockPath}`);
      }
      sleepSync(25);
    }
  }

  try {
    return fn();
  } finally {
    try {
      closeSync(fd);
    } catch {
      // Ignore close error on cleanup.
    }
    try {
      unlinkSync(lockPath);
    } catch {
      // Ignore already-unlinked lock file.
    }
  }
}

export function writeJsonAtomic(filePath, data) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${String(process.pid)}.${String(Date.now())}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  renameSync(tmpPath, filePath);
}

export function ensureWorkExcluded(repoRoot) {
  const res = runGit(repoRoot, ["rev-parse", "--git-path", "info/exclude"]);
  if (res.status !== 0 || typeof res.stdout !== "string" || res.stdout.trim().length === 0) {
    return { checked: false, excluded: false, excludePath: null };
  }
  const rawPath = res.stdout.trim();
  const excludePath = path.isAbsolute(rawPath) ? rawPath : path.resolve(repoRoot, rawPath);
  const content = existsSync(excludePath) ? readFileSync(excludePath, "utf8") : "";
  const lines = content.split(/\r?\n/).map((line) => line.trim());
  const excluded =
    lines.includes(".work") ||
    lines.includes(".work/") ||
    lines.includes("/.work/") ||
    lines.includes("/.work");
  return { checked: true, excluded, excludePath };
}

export function parseArgs(argv) {
  const flags = {};
  const positionals = [];
  let i = 0;

  while (i < argv.length) {
    const tok = argv[i];
    if (tok === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (tok.startsWith("--")) {
      const eq = tok.indexOf("=");
      if (eq !== -1) {
        flags[tok.slice(2, eq)] = tok.slice(eq + 1);
      } else {
        const key = tok.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("--")) {
          flags[key] = next;
          i += 2;
          continue;
        }
        flags[key] = true;
      }
      i += 1;
      continue;
    }
    positionals.push(tok);
    i += 1;
  }

  return { flags, positionals };
}

export function fail(message, code = 2) {
  process.stderr.write(`[pi-lean-harness] ${message}\n`);
  process.exit(code);
}

export function emitJson(payload) {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}
