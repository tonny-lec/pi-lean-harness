import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  STOP_GATE_CUSTOM_TYPE,
  createStopGate,
  findConflictedFilesInDiff,
  type GitRunner,
} from "../src/stop-gate.ts";

function makeFakeGit(responses: Record<string, { status: number; stdout: string }>): GitRunner {
  return (_cwd, args) => {
    const key = args.join(" ");
    return responses[key] ?? { status: 0, stdout: "" };
  };
}

describe("findConflictedFilesInDiff", () => {
  it("flags files with added conflict marker pairs and skips docs and lone dividers", () => {
    const diff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -1,0 +1,5 @@",
      "+<<<<<<< HEAD",
      "+const x = 1;",
      "+=======",
      "+const x = 2;",
      "+>>>>>>> feature",
      "diff --git a/src/banner.ts b/src/banner.ts",
      "--- a/src/banner.ts",
      "+++ b/src/banner.ts",
      "@@ -1,0 +1,1 @@",
      "+=======",
      "diff --git a/docs/conflict.md b/docs/conflict.md",
      "--- a/docs/conflict.md",
      "+++ b/docs/conflict.md",
      "@@ -1,0 +1,3 @@",
      "+<<<<<<< HEAD",
      "+=======",
      "+>>>>>>> branch",
    ].join("\n");

    assert.deepEqual(findConflictedFilesInDiff(diff), ["src/a.ts"]);
  });
});

describe("createStopGate", () => {
  let tmpDir = "";

  before(() => {
    tmpDir = mkdtempSync(path.join(os.tmpdir(), "pi-lean-stop-gate-"));
    writeFileSync(path.join(tmpDir, "resolved.ts"), "export const ok = true;\n", "utf8");
    writeFileSync(
      path.join(tmpDir, "broken.ts"),
      "<<<<<<< HEAD\nconst a = 1;\n=======\nconst a = 2;\n>>>>>>> other\n",
      "utf8",
    );
  });

  after(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("ignores non-git directories and aborted runs", () => {
    const gate = createStopGate({
      runGit: makeFakeGit({
        "rev-parse --is-inside-work-tree": { status: 128, stdout: "" },
      }),
    });

    assert.equal(gate.onBeforeSettle({ entries: [] }, { cwd: tmpDir }), undefined);
    assert.equal(gate.onBeforeSettle({ entries: [], aborted: true }, { cwd: tmpDir }), undefined);
  });

  it("ignores stale staged conflict markers once working tree file is resolved", () => {
    const stagedDiff = [
      "diff --git a/resolved.ts b/resolved.ts",
      "--- a/resolved.ts",
      "+++ b/resolved.ts",
      "@@ -1,0 +1,3 @@",
      "+<<<<<<< HEAD",
      "+=======",
      "+>>>>>>> other",
    ].join("\n");

    const gate = createStopGate({
      runGit: makeFakeGit({
        "rev-parse --is-inside-work-tree": { status: 0, stdout: "true\n" },
        "ls-files --unmerged": { status: 0, stdout: "" },
        "diff --no-color --unified=0": { status: 0, stdout: "" },
        "diff --cached --no-color --unified=0": { status: 0, stdout: stagedDiff },
      }),
    });

    assert.equal(gate.onBeforeSettle({ entries: [] }, { cwd: tmpDir }), undefined);
  });

  it("preserves entries, caps continuations at 2, and resets on reset()", () => {
    const gate = createStopGate({
      maxContinuations: 2,
      runGit: makeFakeGit({
        "rev-parse --is-inside-work-tree": { status: 0, stdout: "true\n" },
        "ls-files --unmerged": {
          status: 0,
          stdout: "100644 abc 1\tbroken.ts\n100644 def 2\tbroken.ts\n",
        },
        "diff --no-color --unified=0": { status: 0, stdout: "" },
        "diff --cached --no-color --unified=0": { status: 0, stdout: "" },
      }),
    });

    const existing = { type: "custom", customType: "other", data: 1 };
    const first = gate.onBeforeSettle({ entries: [existing] }, { cwd: tmpDir });
    assert.ok(first);
    assert.equal(first.continue, true);
    assert.equal(first.entries?.length, 2);
    assert.deepEqual(first.entries?.[0], existing);
    const firstMsg = first.entries?.[1] as { customType?: string; content?: string };
    assert.equal(firstMsg.customType, STOP_GATE_CUSTOM_TYPE);
    assert.match(firstMsg.content ?? "", /broken\.ts/);

    const second = gate.onBeforeSettle({ entries: [] }, { cwd: tmpDir });
    assert.ok(second);
    assert.equal(second.continue, true);

    const third = gate.onBeforeSettle({ entries: [] }, { cwd: tmpDir });
    assert.equal(third, undefined);

    gate.reset();
    const afterReset = gate.onBeforeSettle({ entries: [] }, { cwd: tmpDir });
    assert.ok(afterReset);
    assert.equal(afterReset.continue, true);
  });
});
