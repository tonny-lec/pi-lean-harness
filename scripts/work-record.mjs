#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  computeTreeFingerprint,
  emitJson,
  fail,
  getHeadSha,
  parseArgs,
  resolveRepoRoot,
  validateTaskId,
  withFileLock,
  writeJsonAtomic,
} from "./lib/repo-state.mjs";

const LIGHT_TRANSITIONS = {
  FRAMED: new Set(["IMPLEMENTING"]),
  IMPLEMENTING: new Set(["FRAMED", "BRIEFED"]),
  BRIEFED: new Set(["FRAMED", "IMPLEMENTING", "DONE"]),
  DONE: new Set([]),
};

const STANDARD_TRANSITIONS = {
  FRAMED: new Set(["HOLDOUT_LOCKED"]),
  HOLDOUT_LOCKED: new Set(["FRAMED", "IMPLEMENTING"]),
  IMPLEMENTING: new Set(["FRAMED", "EVALUATING"]),
  EVALUATING: new Set(["FRAMED", "IMPLEMENTING", "BRIEFED"]),
  BRIEFED: new Set(["FRAMED", "DONE"]),
  DONE: new Set([]),
};

function readRecord(filePath) {
  if (!existsSync(filePath)) {
    throw new Error(`Work record not found: ${filePath}`);
  }
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function getTransitionTable(mode) {
  return mode === "standard" ? STANDARD_TRANSITIONS : LIGHT_TRANSITIONS;
}

function resolveRecordPath(flags) {
  if (typeof flags.file === "string" && flags.file.trim().length > 0) {
    return path.resolve(flags.file.trim());
  }
  if (typeof flags["task-id"] === "string") {
    const repoRoot = resolveRepoRoot(typeof flags.repo === "string" ? flags.repo : process.cwd());
    const taskId = validateTaskId(flags["task-id"]);
    return path.join(repoRoot, ".work", `${taskId}.json`);
  }
  fail("Provide --file <path> or --task-id <id>.");
}

function cmdInit(flags) {
  const taskId = validateTaskId(flags["task-id"]);
  const mode = flags.mode === undefined ? "light" : String(flags.mode);
  if (mode !== "light" && mode !== "standard") {
    fail(`Invalid --mode "${mode}". Expected "light" or "standard".`);
  }
  const intent = typeof flags.intent === "string" ? flags.intent.trim() : "";
  if (intent.length === 0) {
    fail("--intent is required.");
  }
  const skeleton = typeof flags.skeleton === "string" ? flags.skeleton.trim() : "";
  const repoRoot = resolveRepoRoot(typeof flags.repo === "string" ? flags.repo : process.cwd());
  const filePath =
    typeof flags.file === "string" && flags.file.trim().length > 0
      ? path.resolve(flags.file.trim())
      : path.join(repoRoot, ".work", `${taskId}.json`);

  if (existsSync(filePath) && flags.force !== true) {
    fail(`Work record already exists: ${filePath} (use --force to overwrite)`);
  }

  const now = new Date().toISOString();
  const record = {
    schema_version: 1,
    task_id: taskId,
    mode,
    state: "FRAMED",
    repo_root: repoRoot,
    intent,
    skeleton,
    created_at: now,
    updated_at: now,
    holdout: null,
    checks: [],
    decisions: [],
    deadends: [],
    checkpoints: [],
    history: [
      {
        at: now,
        from: null,
        to: "FRAMED",
        reason: "init",
        head: getHeadSha(repoRoot),
        tree_fingerprint: computeTreeFingerprint(repoRoot),
      },
    ],
  };

  withFileLock(`${filePath}.lock`, () => {
    writeJsonAtomic(filePath, record);
  });

  emitJson({ ok: true, file: filePath, task_id: taskId, mode, state: record.state });
}

function cmdSnapshot(flags) {
  const filePath = resolveRecordPath(flags);
  const record = readRecord(filePath);
  const latestCheck =
    record.checks.length > 0 ? record.checks[record.checks.length - 1] : null;
  const currentFp = computeTreeFingerprint(record.repo_root);
  emitJson({
    task_id: record.task_id,
    mode: record.mode,
    state: record.state,
    intent: record.intent,
    skeleton: record.skeleton,
    holdout: record.holdout,
    current_tree_matches_latest_check:
      latestCheck !== null && latestCheck.tree_fingerprint === currentFp,
    latest_check: latestCheck,
    recent_decisions: record.decisions.slice(-3),
    recent_deadends: record.deadends.slice(-3),
    latest_checkpoint:
      record.checkpoints.length > 0 ? record.checkpoints[record.checkpoints.length - 1] : null,
  });
}

function mutateRecord(filePath, mutator) {
  return withFileLock(`${filePath}.lock`, () => {
    const record = readRecord(filePath);
    const result = mutator(record);
    record.updated_at = new Date().toISOString();
    writeJsonAtomic(filePath, record);
    return { record, result };
  });
}

function cmdRecordDecision(flags) {
  const filePath = resolveRecordPath(flags);
  const summary = typeof flags.summary === "string" ? flags.summary.trim() : "";
  if (summary.length === 0) {
    fail("--summary is required.");
  }
  const rationale = typeof flags.rationale === "string" ? flags.rationale.trim() : "";
  const { record } = mutateRecord(filePath, (rec) => {
    rec.decisions.push({
      at: new Date().toISOString(),
      summary,
      rationale,
      state: rec.state,
    });
  });
  emitJson({ ok: true, count: record.decisions.length });
}

function cmdRecordDeadend(flags) {
  const filePath = resolveRecordPath(flags);
  const summary = typeof flags.summary === "string" ? flags.summary.trim() : "";
  if (summary.length === 0) {
    fail("--summary is required.");
  }
  const reason = typeof flags.reason === "string" ? flags.reason.trim() : "";
  const { record } = mutateRecord(filePath, (rec) => {
    rec.deadends.push({
      at: new Date().toISOString(),
      summary,
      reason,
      state: rec.state,
    });
  });
  emitJson({ ok: true, count: record.deadends.length });
}

function cmdCheckpoint(flags) {
  const filePath = resolveRecordPath(flags);
  const summary = typeof flags.summary === "string" ? flags.summary.trim() : "";
  if (summary.length === 0) {
    fail("--summary is required.");
  }
  const next = typeof flags.next === "string" ? flags.next.trim() : "";
  const { record } = mutateRecord(filePath, (rec) => {
    rec.checkpoints.push({
      at: new Date().toISOString(),
      state: rec.state,
      summary,
      next,
      head: getHeadSha(rec.repo_root),
      tree_fingerprint: computeTreeFingerprint(rec.repo_root),
    });
  });
  emitJson({ ok: true, count: record.checkpoints.length });
}

function cmdRunCheck(flags, commandArgs) {
  const filePath = resolveRecordPath(flags);
  if (commandArgs.length === 0) {
    fail("Provide a check command after `--`.");
  }
  const initial = readRecord(filePath);
  const start = Date.now();
  const proc = spawnSync(commandArgs[0], commandArgs.slice(1), {
    cwd: initial.repo_root,
    encoding: "utf8",
    timeout: 120_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  const durationMs = Date.now() - start;
  const exitCode = proc.status ?? 1;
  const head = getHeadSha(initial.repo_root);
  const treeFingerprint = computeTreeFingerprint(initial.repo_root);

  const entry = {
    at: new Date().toISOString(),
    command: commandArgs.join(" "),
    exit_code: exitCode,
    passed: exitCode === 0,
    duration_ms: durationMs,
    head,
    tree_fingerprint: treeFingerprint,
  };

  mutateRecord(filePath, (rec) => {
    rec.checks.push(entry);
  });

  emitJson({
    ok: exitCode === 0,
    ...entry,
  });
  if (exitCode !== 0) {
    process.exit(exitCode);
  }
}

function cmdSetHoldout(flags) {
  const filePath = resolveRecordPath(flags);
  const lockId = typeof flags["lock-id"] === "string" ? flags["lock-id"].trim() : "";
  const sha256 = typeof flags.sha256 === "string" ? flags.sha256.trim() : "";
  if (lockId.length === 0 || sha256.length === 0) {
    fail("--lock-id and --sha256 are required.");
  }
  const repoSlug = typeof flags["repo-slug"] === "string" ? flags["repo-slug"].trim() : "";
  mutateRecord(filePath, (rec) => {
    rec.holdout = {
      lock_id: lockId,
      sha256,
      repo_slug: repoSlug,
      locked_at: new Date().toISOString(),
      result: rec.holdout?.lock_id === lockId ? rec.holdout.result : null,
    };
    if (rec.mode === "standard" && rec.state === "FRAMED") {
      rec.state = "HOLDOUT_LOCKED";
      rec.history.push({
        at: new Date().toISOString(),
        from: "FRAMED",
        to: "HOLDOUT_LOCKED",
        reason: `holdout locked (${lockId})`,
        head: getHeadSha(rec.repo_root),
        tree_fingerprint: computeTreeFingerprint(rec.repo_root),
      });
    }
  });
  emitJson({ ok: true, lock_id: lockId });
}

function cmdTransition(flags) {
  const filePath = resolveRecordPath(flags);
  const to = typeof flags.to === "string" ? flags.to.trim().toUpperCase() : "";
  if (to.length === 0) {
    fail("--to <STATE> is required.");
  }
  const reason = typeof flags.reason === "string" ? flags.reason.trim() : "";
  const briefing = typeof flags.briefing === "string" ? flags.briefing.trim() : "";
  const evidencePath = typeof flags.evidence === "string" ? flags.evidence.trim() : "";

  const { record } = mutateRecord(filePath, (rec) => {
    const table = getTransitionTable(rec.mode);
    const allowed = table[rec.state];
    if (!allowed || !allowed.has(to)) {
      throw new Error(`Illegal transition for mode "${rec.mode}": ${rec.state} -> ${to}`);
    }

    if (to === "FRAMED" && reason.length === 0) {
      throw new Error("Transitioning back to FRAMED requires --reason.");
    }

    const currentFp = computeTreeFingerprint(rec.repo_root);
    if (rec.mode === "light" && to === "BRIEFED") {
      const hasMatchingPass = rec.checks.some(
        (chk) => chk.passed === true && chk.tree_fingerprint === currentFp,
      );
      if (!hasMatchingPass) {
        throw new Error(
          "light mode requires a passing run-check matching the current tree fingerprint before BRIEFED.",
        );
      }
      if (briefing.length === 0) {
        throw new Error("Transitioning to BRIEFED requires --briefing <summary>.");
      }
    }

    if (rec.mode === "standard" && to === "HOLDOUT_LOCKED" && rec.holdout === null) {
      throw new Error("standard mode requires holdout lock metadata before HOLDOUT_LOCKED.");
    }

    if (rec.mode === "standard" && to === "EVALUATING") {
      const hasMatchingPass = rec.checks.some(
        (chk) => chk.passed === true && chk.tree_fingerprint === currentFp,
      );
      if (!hasMatchingPass) {
        throw new Error(
          "standard mode requires a passing run-check matching the current tree fingerprint before EVALUATING.",
        );
      }
    }

    if (rec.mode === "standard" && to === "BRIEFED") {
      if (evidencePath.length > 0) {
        if (!existsSync(evidencePath)) {
          throw new Error(`Evidence file not found: ${evidencePath}`);
        }
        const evidence = JSON.parse(readFileSync(evidencePath, "utf8"));
        if (evidence.verdict !== "pass") {
          throw new Error(`Evidence verdict is "${String(evidence.verdict)}", expected "pass".`);
        }
        if (rec.holdout !== null && evidence.lock_id !== rec.holdout.lock_id) {
          throw new Error("Evidence lock_id does not match work-record holdout lock_id.");
        }
        if (evidence.tree_fingerprint !== currentFp) {
          throw new Error("Evidence tree_fingerprint does not match current working tree.");
        }
      } else if (rec.holdout?.result?.verdict !== "pass") {
        throw new Error(
          "standard mode requires verified passing holdout evidence (--evidence or holdout-eval record-result) before BRIEFED.",
        );
      } else if (rec.holdout.result.tree_fingerprint !== currentFp) {
        throw new Error(
          "Recorded holdout result tree_fingerprint does not match current working tree; re-evaluate before BRIEFED.",
        );
      }
    }

    const from = rec.state;
    rec.state = to;
    rec.history.push({
      at: new Date().toISOString(),
      from,
      to,
      reason: reason || briefing || "transition",
      head: getHeadSha(rec.repo_root),
      tree_fingerprint: currentFp,
    });
  });

  emitJson({ ok: true, state: record.state, mode: record.mode });
}

function cmdVerify(flags) {
  const filePath = resolveRecordPath(flags);
  const record = readRecord(filePath);
  const errors = [];

  if (record.schema_version !== 1) {
    errors.push(`Unsupported schema_version: ${String(record.schema_version)}`);
  }
  if (!record.intent || typeof record.intent !== "string") {
    errors.push("Missing intent.");
  }
  if (!Array.isArray(record.history) || record.history.length === 0) {
    errors.push("Empty history.");
  }
  const table = getTransitionTable(record.mode);
  if (!table[record.state]) {
    errors.push(`Invalid state "${String(record.state)}" for mode "${String(record.mode)}".`);
  }

  const currentFp = computeTreeFingerprint(record.repo_root);
  const latestPass = [...record.checks].reverse().find((chk) => chk.passed === true) ?? null;
  const treeMatchesLatestPass =
    latestPass !== null && latestPass.tree_fingerprint === currentFp;

  emitJson({
    ok: errors.length === 0,
    task_id: record.task_id,
    mode: record.mode,
    state: record.state,
    errors,
    checks_count: record.checks.length,
    tree_matches_latest_pass: treeMatchesLatestPass,
  });
  if (errors.length > 0) {
    process.exit(1);
  }
}

function main() {
  const rawArgs = process.argv.slice(2);
  const subcommand = rawArgs[0];
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    process.stdout.write(
      [
        "Usage: node scripts/work-record.mjs <subcommand> [options]",
        "Subcommands: init, snapshot, record-decision, record-deadend, run-check, checkpoint, set-holdout, transition, verify",
      ].join("\n") + "\n",
    );
    return;
  }

  const dashDashIndex = rawArgs.indexOf("--");
  const flagArgs = dashDashIndex === -1 ? rawArgs.slice(1) : rawArgs.slice(1, dashDashIndex);
  const commandArgs = dashDashIndex === -1 ? [] : rawArgs.slice(dashDashIndex + 1);
  const { flags } = parseArgs(flagArgs);

  try {
    switch (subcommand) {
      case "init":
        cmdInit(flags);
        break;
      case "snapshot":
        cmdSnapshot(flags);
        break;
      case "record-decision":
        cmdRecordDecision(flags);
        break;
      case "record-deadend":
        cmdRecordDeadend(flags);
        break;
      case "run-check":
        cmdRunCheck(flags, commandArgs);
        break;
      case "checkpoint":
        cmdCheckpoint(flags);
        break;
      case "set-holdout":
        cmdSetHoldout(flags);
        break;
      case "transition":
        cmdTransition(flags);
        break;
      case "verify":
        cmdVerify(flags);
        break;
      default:
        fail(`Unknown subcommand: ${subcommand}`);
    }
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error), 1);
  }
}

main();
