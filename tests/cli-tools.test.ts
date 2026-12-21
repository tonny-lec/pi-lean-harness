import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workRecordCli = path.join(repoRoot, "scripts", "work-record.mjs");
const holdoutEvalCli = path.join(repoRoot, "scripts", "holdout-eval.mjs");
const devexDoctorCli = path.join(repoRoot, "scripts", "devex-doctor.mjs");
const isolateCli = path.join(repoRoot, "scripts", "isolate-worktree.mjs");

function runNode(script: string, args: readonly string[], env?: NodeJS.ProcessEnv) {
  return spawnSync(process.execPath, [script, ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
}

function runNodeAsync(script: string, args: readonly string[], env?: NodeJS.ProcessEnv) {
  return new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
    const child = spawn(process.execPath, [script, ...args], {
      env: { ...process.env, ...env },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("close", (status) => {
      resolve({ status, stdout, stderr });
    });
  });
}

function initTempGitRepo(baseDir: string, name: string): string {
  const dir = path.join(baseDir, name);
  mkdirSync(dir, { recursive: true });
  spawnSync("git", ["init", "-b", "main"], { cwd: dir, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  spawnSync("git", ["config", "user.name", "Test User"], { cwd: dir });
  writeFileSync(path.join(dir, "app.txt"), "hello\n", "utf8");
  writeFileSync(path.join(dir, ".gitignore"), ".work/\n.env.local\n", "utf8");
  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name, scripts: { test: "node -e \"process.exit(0)\"" } }, null, 2),
    "utf8",
  );
  spawnSync("git", ["add", "app.txt", ".gitignore", "package.json"], { cwd: dir });
  spawnSync("git", ["commit", "-m", "init"], { cwd: dir });
  return dir;
}

describe("zero-dependency ESM CLIs", () => {
  let tmpRoot = "";
  let holdoutDir = "";

  before(() => {
    tmpRoot = mkdtempSync(path.join(os.tmpdir(), "pi-lean-cli-"));
    holdoutDir = path.join(tmpRoot, "holdouts");
    mkdirSync(holdoutDir, { recursive: true });
  });

  after(() => {
    // Restore write bits so rmSync can remove 0444 locked holdout test files.
    const stack = [holdoutDir];
    while (stack.length > 0) {
      const current = stack.pop();
      if (!current || !existsSync(current)) {
        continue;
      }
      try {
        chmodSync(current, 0o755);
      } catch {
        // Ignore cleanup chmod error.
      }
    }
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("runs work-record light lifecycle, ignores .work/ writes in fingerprint, and serializes concurrent updates", async () => {
    const repo = initTempGitRepo(tmpRoot, "wr-light");
    const wrFile = path.join(repo, ".work", "task-light.json");

    const initRes = runNode(workRecordCli, [
      "init",
      "--task-id",
      "task-light",
      "--mode",
      "light",
      "--repo",
      repo,
      "--intent",
      "test light workflow",
    ]);
    assert.equal(initRes.status, 0, initRes.stderr);

    assert.equal(
      runNode(workRecordCli, ["transition", "--file", wrFile, "--to", "IMPLEMENTING"]).status,
      0,
    );

    const earlyBrief = runNode(workRecordCli, [
      "transition",
      "--file",
      wrFile,
      "--to",
      "BRIEFED",
      "--briefing",
      "should fail without check",
    ]);
    assert.notEqual(earlyBrief.status, 0);

    const checkRes = runNode(workRecordCli, [
      "run-check",
      "--file",
      wrFile,
      "--",
      process.execPath,
      "-e",
      "process.exit(0)",
    ]);
    assert.equal(checkRes.status, 0, checkRes.stderr);

    // Writing unrelated notes under .work/ must not invalidate fingerprint.
    mkdirSync(path.join(repo, ".work", "mr"), { recursive: true });
    writeFileSync(path.join(repo, ".work", "mr", "feat.md"), "# Draft MR\n", "utf8");

    const snap = JSON.parse(runNode(workRecordCli, ["snapshot", "--file", wrFile]).stdout) as {
      current_tree_matches_latest_check: boolean;
    };
    assert.equal(snap.current_tree_matches_latest_check, true);

    const parallel = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        runNodeAsync(workRecordCli, [
          "record-decision",
          "--file",
          wrFile,
          "--summary",
          `decision-${String(i)}`,
        ]),
      ),
    );
    for (const r of parallel) {
      assert.equal(r.status, 0, r.stderr);
    }

    const stored = JSON.parse(readFileSync(wrFile, "utf8")) as { decisions: unknown[] };
    assert.equal(stored.decisions.length, 5);

    const briefed = runNode(workRecordCli, [
      "transition",
      "--file",
      wrFile,
      "--to",
      "BRIEFED",
      "--briefing",
      "all checks green",
    ]);
    assert.equal(briefed.status, 0, briefed.stderr);

    const done = runNode(workRecordCli, ["transition", "--file", wrFile, "--to", "DONE"]);
    assert.equal(done.status, 0, done.stderr);

    const verified = runNode(workRecordCli, ["verify", "--file", wrFile]);
    assert.equal(verified.status, 0, verified.stderr);
  });

  it("runs holdout-eval full flow with tamper detection and work-record standard transition", () => {
    const repo = initTempGitRepo(tmpRoot, "wr-std");
    const wrFile = path.join(repo, ".work", "task-std.json");
    const draft = path.join(tmpRoot, "draft-std.md");
    const env = { PI_HOLDOUT_DIR: holdoutDir };

    assert.equal(
      runNode(workRecordCli, [
        "init",
        "--task-id",
        "task-std",
        "--mode",
        "standard",
        "--repo",
        repo,
        "--intent",
        "verify holdout flow",
      ]).status,
      0,
    );

    assert.equal(
      runNode(holdoutEvalCli, ["template", "--task-id", "task-std", "--output", draft], env).status,
      0,
    );

    const lockedRes = runNode(
      holdoutEvalCli,
      ["lock", "--draft", draft, "--repo", repo, "--task-id", "task-std", "--work-record", wrFile],
      env,
    );
    assert.equal(lockedRes.status, 0, lockedRes.stderr);
    const locked = JSON.parse(lockedRes.stdout) as { locked_file: string; lock_id: string };

    const metaRes = runNode(
      holdoutEvalCli,
      ["inspect", "--repo", repo, "--task-id", "task-std", "--mode", "metadata"],
      env,
    );
    assert.equal(metaRes.status, 0, metaRes.stderr);
    const meta = JSON.parse(metaRes.stdout) as { lock_id: string; headings: string[] };
    assert.equal(meta.lock_id, locked.lock_id);
    assert.ok(meta.headings.length > 0);

    const evalModeRes = runNode(
      holdoutEvalCli,
      ["inspect", "--repo", repo, "--task-id", "task-std", "--mode", "evaluator"],
      env,
    );
    assert.equal(evalModeRes.status, 0, evalModeRes.stderr);
    assert.match(evalModeRes.stdout, /Holdout Scenarios: task-std/);

    assert.equal(
      runNode(workRecordCli, ["transition", "--file", wrFile, "--to", "IMPLEMENTING"]).status,
      0,
    );
    assert.equal(
      runNode(workRecordCli, [
        "run-check",
        "--file",
        wrFile,
        "--",
        process.execPath,
        "-e",
        "process.exit(0)",
      ]).status,
      0,
    );
    assert.equal(
      runNode(workRecordCli, ["transition", "--file", wrFile, "--to", "EVALUATING"]).status,
      0,
    );

    const evRes = runNode(
      holdoutEvalCli,
      [
        "evaluate",
        "--repo",
        repo,
        "--task-id",
        "task-std",
        "--verdict",
        "pass",
        "--summary",
        "passed scenario",
        "--command",
        "true",
      ],
      env,
    );
    assert.equal(evRes.status, 0, evRes.stderr);
    const ev = JSON.parse(evRes.stdout) as { evidence_path: string };

    const recRes = runNode(
      holdoutEvalCli,
      [
        "record-result",
        "--repo",
        repo,
        "--task-id",
        "task-std",
        "--evidence",
        ev.evidence_path,
        "--work-record",
        wrFile,
      ],
      env,
    );
    assert.equal(recRes.status, 0, recRes.stderr);

    // Mutating tracked source after record-result must block BRIEFED transition.
    writeFileSync(path.join(repo, "app.txt"), "dirty-after-eval\n", "utf8");
    const staleBriefedRes = runNode(workRecordCli, [
      "transition",
      "--file",
      wrFile,
      "--to",
      "BRIEFED",
      "--briefing",
      "should fail due to stale holdout fingerprint",
    ]);
    assert.notEqual(staleBriefedRes.status, 0);

    // Restore original content and confirm BRIEFED succeeds again.
    writeFileSync(path.join(repo, "app.txt"), "hello\n", "utf8");
    assert.equal(
      runNode(workRecordCli, [
        "transition",
        "--file",
        wrFile,
        "--to",
        "BRIEFED",
        "--briefing",
        "holdout verified",
      ]).status,
      0,
    );

    // Mutating working tree must reject stale evidence on record-result.
    writeFileSync(path.join(repo, "app.txt"), "changed\n", "utf8");
    const staleRes = runNode(
      holdoutEvalCli,
      [
        "record-result",
        "--repo",
        repo,
        "--task-id",
        "task-std",
        "--evidence",
        ev.evidence_path,
        "--work-record",
        wrFile,
      ],
      env,
    );
    assert.notEqual(staleRes.status, 0);

    // Tampering with locked file must fail verify-lock.
    chmodSync(locked.locked_file, 0o644);
    writeFileSync(locked.locked_file, "tampered\n", "utf8");
    assert.notEqual(
      runNode(holdoutEvalCli, ["verify-lock", "--repo", repo, "--task-id", "task-std"], env).status,
      0,
    );
  });

  it("audits DevEx readiness and computes deterministic port slots", () => {
    const repo = initTempGitRepo(tmpRoot, "devex-repo");
    writeFileSync(
      path.join(repo, "compose.yml"),
      "services:\n  db:\n    ports:\n      - \"5432:5432\"\n",
      "utf8",
    );

    const auditRes = runNode(devexDoctorCli, ["audit", "--repo", repo, "--format", "json"]);
    assert.equal(auditRes.status, 0, auditRes.stderr);
    const audit = JSON.parse(auditRes.stdout) as {
      entrypoints: string[];
      ignores: { work: boolean; env_local: boolean };
      compose_hardcoded_ports: string[];
    };
    assert.ok(audit.entrypoints.includes("npm:test"));
    assert.equal(audit.ignores.work, true);
    assert.equal(audit.ignores.env_local, true);
    assert.equal(audit.compose_hardcoded_ports.length, 1);

    const p1 = JSON.parse(runNode(devexDoctorCli, ["ports", "--task-id", "feat-x"]).stdout);
    const p2 = JSON.parse(runNode(devexDoctorCli, ["ports", "--task-id", "feat-x"]).stdout);
    assert.deepEqual(p1, p2);
    assert.equal(p1.DB_PORT, p1.APP_PORT + 1);
  });

  it("creates and safely cleans isolated worktrees while protecting unmanaged and dirty paths", () => {
    const repo = initTempGitRepo(tmpRoot, "iso-repo");
    const wtBase = path.join(tmpRoot, "wt-base");

    const unmanaged = path.join(tmpRoot, "unmanaged-dir");
    mkdirSync(unmanaged, { recursive: true });
    assert.notEqual(runNode(isolateCli, ["cleanup", "--worktree", unmanaged]).status, 0);
    assert.equal(existsSync(unmanaged), true);

    const createdRes = runNode(isolateCli, [
      "create",
      "--slug",
      "verify-a",
      "--repo",
      repo,
      "--base-dir",
      wtBase,
    ]);
    assert.equal(createdRes.status, 0, createdRes.stderr);
    const created = JSON.parse(createdRes.stdout) as { worktreePath: string };
    assert.equal(existsSync(created.worktreePath), true);

    writeFileSync(path.join(created.worktreePath, "dirty.txt"), "wip\n", "utf8");
    assert.notEqual(runNode(isolateCli, ["cleanup", "--worktree", created.worktreePath]).status, 0);
    assert.equal(existsSync(created.worktreePath), true);

    const forced = runNode(isolateCli, [
      "cleanup",
      "--worktree",
      created.worktreePath,
      "--force",
    ]);
    assert.equal(forced.status, 0, forced.stderr);
    assert.equal(existsSync(created.worktreePath), false);

    // Fails closed when git status cannot inspect a managed worktree.
    const brokenRes = runNode(isolateCli, [
      "create",
      "--slug",
      "verify-broken",
      "--repo",
      repo,
      "--base-dir",
      wtBase,
    ]);
    assert.equal(brokenRes.status, 0, brokenRes.stderr);
    const broken = JSON.parse(brokenRes.stdout) as { worktreePath: string };
    rmSync(path.join(broken.worktreePath, ".git"), { force: true });
    const refused = runNode(isolateCli, ["cleanup", "--worktree", broken.worktreePath]);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /Failed to inspect worktree git status/);
    assert.equal(existsSync(broken.worktreePath), true);
    rmSync(broken.worktreePath, { recursive: true, force: true });
  });
});
