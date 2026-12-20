#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  computeRepoSlug,
  computeTreeFingerprint,
  emitJson,
  fail,
  getHeadSha,
  getHoldoutBaseDir,
  parseArgs,
  resolveRepoRoot,
  sha256Hex,
  validateTaskId,
  withFileLock,
  writeJsonAtomic,
} from "./lib/repo-state.mjs";

function getPaths(repoDir, taskId) {
  const repoRoot = resolveRepoRoot(repoDir);
  const repoSlug = computeRepoSlug(repoRoot);
  const taskDir = path.join(getHoldoutBaseDir(), repoSlug);
  return {
    repoRoot,
    repoSlug,
    taskDir,
    holdoutFile: path.join(taskDir, `${taskId}.md`),
    metaFile: path.join(taskDir, `${taskId}.meta.json`),
    evidenceDir: path.join(taskDir, `${taskId}.evidence`),
  };
}

function cmdTemplate(flags) {
  const taskId = validateTaskId(flags["task-id"]);
  const outputPath = typeof flags.output === "string" ? path.resolve(flags.output) : "";
  if (outputPath.length === 0) {
    fail("--output <path> is required.");
  }
  const content = [
    `# Holdout Scenarios: ${taskId}`,
    "",
    "## Scenario 1: 正常系の受入契約",
    "- **前提**: ",
    "- **操作 / 入力**: ",
    "- **期待結果（観測可能な証拠）**: ",
    "",
    "## Scenario 2: 境界条件・異常系",
    "- **前提**: ",
    "- **操作 / 入力**: ",
    "- **期待結果（観測可能な証拠）**: ",
    "",
    "## Scenario 3: 非退行・禁止事項",
    "- **確認内容**: ",
    "- **合格判定コマンド（任意）**: ",
    "",
  ].join("\n");
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, content, "utf8");
  emitJson({ ok: true, task_id: taskId, output: outputPath });
}

function cmdLock(flags) {
  const taskId = validateTaskId(flags["task-id"]);
  const draftPath = typeof flags.draft === "string" ? path.resolve(flags.draft) : "";
  if (draftPath.length === 0 || !existsSync(draftPath)) {
    fail("Existing --draft <path> is required.");
  }
  const paths = getPaths(typeof flags.repo === "string" ? flags.repo : process.cwd(), taskId);

  if (existsSync(paths.holdoutFile) && flags["force-new-lock"] !== true) {
    fail(
      `Holdout already locked at ${paths.holdoutFile}. Use --force-new-lock only with explicit approval.`,
    );
  }

  const content = readFileSync(draftPath, "utf8");
  if (content.trim().length === 0) {
    fail("Draft holdout file is empty.");
  }

  const sha256 = sha256Hex(content);
  const lockId = `lock-${randomUUID().slice(0, 12)}`;
  const meta = {
    schema_version: 1,
    task_id: taskId,
    repo_slug: paths.repoSlug,
    lock_id: lockId,
    sha256,
    locked_at: new Date().toISOString(),
  };

  mkdirSync(paths.taskDir, { recursive: true });
  if (existsSync(paths.holdoutFile)) {
    chmodSync(paths.holdoutFile, 0o644);
    unlinkSync(paths.holdoutFile);
  }
  writeFileSync(paths.holdoutFile, content, "utf8");
  chmodSync(paths.holdoutFile, 0o444);

  if (existsSync(paths.metaFile)) {
    chmodSync(paths.metaFile, 0o644);
  }
  writeJsonAtomic(paths.metaFile, meta);
  chmodSync(paths.metaFile, 0o444);

  if (typeof flags["work-record"] === "string" && flags["work-record"].trim().length > 0) {
    const wrPath = path.resolve(flags["work-record"].trim());
    withFileLock(`${wrPath}.lock`, () => {
      const rec = JSON.parse(readFileSync(wrPath, "utf8"));
      rec.holdout = {
        lock_id: lockId,
        sha256,
        repo_slug: paths.repoSlug,
        locked_at: meta.locked_at,
        result: null,
      };
      if (rec.mode === "standard" && rec.state === "FRAMED") {
        rec.state = "HOLDOUT_LOCKED";
        rec.history.push({
          at: meta.locked_at,
          from: "FRAMED",
          to: "HOLDOUT_LOCKED",
          reason: `holdout locked (${lockId})`,
          head: getHeadSha(rec.repo_root),
          tree_fingerprint: computeTreeFingerprint(rec.repo_root),
        });
      }
      rec.updated_at = meta.locked_at;
      writeJsonAtomic(wrPath, rec);
    });
  }

  emitJson({
    ok: true,
    task_id: taskId,
    repo_slug: paths.repoSlug,
    lock_id: lockId,
    sha256,
    locked_file: paths.holdoutFile,
  });
}

function verifyLocked(paths) {
  if (!existsSync(paths.holdoutFile) || !existsSync(paths.metaFile)) {
    fail(`Locked holdout not found for task "${path.basename(paths.holdoutFile, ".md")}".`);
  }
  const meta = JSON.parse(readFileSync(paths.metaFile, "utf8"));
  const content = readFileSync(paths.holdoutFile, "utf8");
  const actualSha = sha256Hex(content);
  if (actualSha !== meta.sha256) {
    fail(`Holdout integrity mismatch! expected=${meta.sha256} actual=${actualSha}`, 1);
  }
  return { meta, content };
}

function cmdVerifyLock(flags) {
  const taskId = validateTaskId(flags["task-id"]);
  const paths = getPaths(typeof flags.repo === "string" ? flags.repo : process.cwd(), taskId);
  const { meta } = verifyLocked(paths);

  if (typeof flags["work-record"] === "string" && flags["work-record"].trim().length > 0) {
    const wr = JSON.parse(readFileSync(path.resolve(flags["work-record"].trim()), "utf8"));
    if (!wr.holdout || wr.holdout.lock_id !== meta.lock_id || wr.holdout.sha256 !== meta.sha256) {
      fail("work-record holdout metadata does not match locked holdout.", 1);
    }
  }

  emitJson({ ok: true, task_id: taskId, repo_slug: paths.repoSlug, lock_id: meta.lock_id, sha256: meta.sha256 });
}

function cmdInspect(flags) {
  const taskId = validateTaskId(flags["task-id"]);
  const mode = typeof flags.mode === "string" ? flags.mode : "metadata";
  if (mode !== "metadata" && mode !== "evaluator") {
    fail(`Invalid --mode "${mode}". Expected "metadata" or "evaluator".`);
  }
  const paths = getPaths(typeof flags.repo === "string" ? flags.repo : process.cwd(), taskId);
  const { meta, content } = verifyLocked(paths);

  if (mode === "metadata") {
    const headings = content
      .split(/\r?\n/)
      .filter((line) => /^#{1,3}\s+/.test(line))
      .map((line) => line.replace(/^#{1,3}\s+/, "").trim());
    emitJson({
      task_id: taskId,
      repo_slug: paths.repoSlug,
      lock_id: meta.lock_id,
      sha256: meta.sha256,
      locked_at: meta.locked_at,
      headings,
    });
    return;
  }

  process.stdout.write(content);
}

function computeEvidenceHash(payload) {
  const copy = { ...payload };
  delete copy.evidence_sha256;
  return sha256Hex(JSON.stringify(copy));
}

function cmdEvaluate(flags) {
  const taskId = validateTaskId(flags["task-id"]);
  const declaredVerdict = typeof flags.verdict === "string" ? flags.verdict.toLowerCase() : "";
  if (declaredVerdict !== "pass" && declaredVerdict !== "fail") {
    fail("--verdict must be pass or fail.");
  }
  const summary = typeof flags.summary === "string" ? flags.summary.trim() : "";
  if (summary.length === 0) {
    fail("--summary is required.");
  }

  const paths = getPaths(typeof flags.repo === "string" ? flags.repo : process.cwd(), taskId);
  const { meta } = verifyLocked(paths);

  const command = typeof flags.command === "string" ? flags.command.trim() : "";
  let exitCode = null;
  let finalVerdict = declaredVerdict;
  if (command.length > 0) {
    const proc = spawnSync("sh", ["-c", command], {
      cwd: paths.repoRoot,
      encoding: "utf8",
      timeout: 120_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    exitCode = proc.status ?? 1;
    if (exitCode !== 0) {
      finalVerdict = "fail";
    }
  }

  const attemptId = `ev-${randomUUID().slice(0, 12)}`;
  const evidence = {
    schema_version: 1,
    attempt_id: attemptId,
    task_id: taskId,
    repo_slug: paths.repoSlug,
    lock_id: meta.lock_id,
    holdout_sha256: meta.sha256,
    repo_head: getHeadSha(paths.repoRoot),
    tree_fingerprint: computeTreeFingerprint(paths.repoRoot),
    verdict: finalVerdict,
    command: command || null,
    exit_code: exitCode,
    summary,
    evaluated_at: new Date().toISOString(),
  };
  evidence.evidence_sha256 = computeEvidenceHash(evidence);

  mkdirSync(paths.evidenceDir, { recursive: true });
  const evidencePath = path.join(paths.evidenceDir, `${attemptId}.json`);
  writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
  chmodSync(evidencePath, 0o444);

  emitJson({
    ok: finalVerdict === "pass",
    evidence_path: evidencePath,
    ...evidence,
  });
}

function cmdRecordResult(flags) {
  const taskId = validateTaskId(flags["task-id"]);
  const evidencePath = typeof flags.evidence === "string" ? path.resolve(flags.evidence) : "";
  const wrPath = typeof flags["work-record"] === "string" ? path.resolve(flags["work-record"]) : "";
  if (evidencePath.length === 0 || !existsSync(evidencePath)) {
    fail("Existing --evidence <path> is required.");
  }
  if (wrPath.length === 0 || !existsSync(wrPath)) {
    fail("Existing --work-record <path> is required.");
  }

  const paths = getPaths(typeof flags.repo === "string" ? flags.repo : process.cwd(), taskId);
  const { meta } = verifyLocked(paths);
  const evidence = JSON.parse(readFileSync(evidencePath, "utf8"));

  const expectedHash = computeEvidenceHash(evidence);
  if (evidence.evidence_sha256 !== expectedHash) {
    fail("Evidence integrity check failed (evidence_sha256 mismatch).", 1);
  }
  if (evidence.lock_id !== meta.lock_id || evidence.holdout_sha256 !== meta.sha256) {
    fail("Evidence does not match locked holdout.", 1);
  }
  const currentFp = computeTreeFingerprint(paths.repoRoot);
  if (evidence.tree_fingerprint !== currentFp) {
    fail("Evidence tree_fingerprint does not match current repository state.", 1);
  }

  withFileLock(`${wrPath}.lock`, () => {
    const rec = JSON.parse(readFileSync(wrPath, "utf8"));
    if (!rec.holdout || rec.holdout.lock_id !== meta.lock_id) {
      throw new Error("work-record lock_id does not match holdout lock_id.");
    }
    rec.holdout.result = {
      attempt_id: evidence.attempt_id,
      verdict: evidence.verdict,
      tree_fingerprint: evidence.tree_fingerprint,
      evidence_path: evidencePath,
      recorded_at: new Date().toISOString(),
    };
    rec.updated_at = new Date().toISOString();
    writeJsonAtomic(wrPath, rec);
  });

  emitJson({ ok: true, task_id: taskId, verdict: evidence.verdict, attempt_id: evidence.attempt_id });
}

function main() {
  const rawArgs = process.argv.slice(2);
  const subcommand = rawArgs[0];
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    process.stdout.write(
      [
        "Usage: node scripts/holdout-eval.mjs <subcommand> [options]",
        "Subcommands: template, lock, verify-lock, inspect, evaluate, record-result",
      ].join("\n") + "\n",
    );
    return;
  }
  const { flags } = parseArgs(rawArgs.slice(1));

  try {
    switch (subcommand) {
      case "template":
        cmdTemplate(flags);
        break;
      case "lock":
        cmdLock(flags);
        break;
      case "verify-lock":
        cmdVerifyLock(flags);
        break;
      case "inspect":
        cmdInspect(flags);
        break;
      case "evaluate":
        cmdEvaluate(flags);
        break;
      case "record-result":
        cmdRecordResult(flags);
        break;
      default:
        fail(`Unknown subcommand: ${subcommand}`);
    }
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error), 1);
  }
}

main();
