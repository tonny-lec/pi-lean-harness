import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { inspectToolCall } from "../src/tool-guard.ts";

describe("inspectToolCall", () => {
  let tmpRoot = "";
  let holdoutDir = "";
  let prevHoldoutEnv: string | undefined;

  before(() => {
    tmpRoot = mkdtempSync(path.join(os.tmpdir(), "pi-lean-tool-guard-"));
    holdoutDir = path.join(tmpRoot, "holdouts");
    mkdirSync(holdoutDir, { recursive: true });
    mkdirSync(path.join(tmpRoot, "repo", ".work", "mr"), { recursive: true });
    writeFileSync(path.join(tmpRoot, "repo", ".env"), "SECRET=1\n", "utf8");
    writeFileSync(path.join(tmpRoot, "repo", ".env.example"), "SECRET=\n", "utf8");
    writeFileSync(path.join(tmpRoot, "repo", ".work", "task.json"), "{}\n", "utf8");
    symlinkSync(
      path.join(tmpRoot, "repo", ".env"),
      path.join(tmpRoot, "repo", "env-link.txt"),
    );

    prevHoldoutEnv = process.env.PI_HOLDOUT_DIR;
    process.env.PI_HOLDOUT_DIR = holdoutDir;
  });

  after(() => {
    if (prevHoldoutEnv === undefined) {
      delete process.env.PI_HOLDOUT_DIR;
    } else {
      process.env.PI_HOLDOUT_DIR = prevHoldoutEnv;
    }
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("blocks secret file reads including symlink traversal while allowing templates", () => {
    const cwd = path.join(tmpRoot, "repo");

    assert.equal(
      inspectToolCall({ toolName: "read", input: { path: ".env" } }, { cwd })?.block,
      true,
    );
    assert.equal(
      inspectToolCall({ toolName: "read", input: { path: ".env.production" } }, { cwd })?.block,
      true,
    );
    assert.equal(
      inspectToolCall({ toolName: "read", input: { path: "env-link.txt" } }, { cwd })?.block,
      true,
    );
    assert.equal(
      inspectToolCall({ toolName: "read", input: { path: "~/.ssh/id_ed25519" } }, { cwd })?.block,
      true,
    );
    assert.equal(
      inspectToolCall({ toolName: "read", input: { path: "~/.aws/credentials" } }, { cwd })?.block,
      true,
    );
    assert.equal(
      inspectToolCall({ toolName: "read", input: { path: "cert.pem" } }, { cwd })?.block,
      true,
    );
    assert.equal(
      inspectToolCall({ toolName: "read", input: { path: ".env.example" } }, { cwd }),
      undefined,
    );
    assert.equal(
      inspectToolCall({ toolName: "read", input: { path: "~/.ssh/id_ed25519.pub" } }, { cwd }),
      undefined,
    );
    assert.equal(
      inspectToolCall({ toolName: "read", input: { path: "src/index.ts" } }, { cwd }),
      undefined,
    );
  });

  it("blocks gh and glab token dump commands", () => {
    const blocked = [
      "gh auth token",
      "gh -R owner/repo auth token",
      "gh auth status --show-token",
      "gh auth status -t",
      "glab auth status --show-token",
      "glab auth status -t",
      "glab config get token",
      "echo ok && gh auth token",
    ];
    for (const command of blocked) {
      assert.equal(
        inspectToolCall({ toolName: "bash", input: { command } })?.block,
        true,
        `expected block for: ${command}`,
      );
    }

    assert.equal(
      inspectToolCall({ toolName: "bash", input: { command: "gh auth status" } }),
      undefined,
    );
    assert.equal(
      inspectToolCall({ toolName: "bash", input: { command: "glab auth status" } }),
      undefined,
    );
  });

  it("blocks dangerous git flags and +refspecs while allowing --force-with-lease and quoted prose", () => {
    const blocked = [
      "git commit --no-verify -m fix",
      "git commit -n -m fix",
      "git commit -an -m fix",
      "git -C /tmp/repo commit --no-verify -m fix",
      "git push --no-verify origin feat",
      "git push --force origin feat",
      "git push -f origin feat",
      "git push -uf origin feat",
      "git push --all origin",
      "git push --mirror origin",
      "git push origin +main",
      "git push origin +HEAD:refs/heads/main",
    ];
    for (const command of blocked) {
      assert.equal(
        inspectToolCall({ toolName: "bash", input: { command } })?.block,
        true,
        `expected block for: ${command}`,
      );
    }

    const allowed = [
      "git push --force-with-lease origin feat",
      "git push --force-if-includes origin feat",
      'git commit -m "avoid rm -rf and --no-verify and git push -f"',
      'git commit -m "fix +1 counter"',
      "git push origin feat/clean",
    ];
    for (const command of allowed) {
      assert.equal(
        inspectToolCall({ toolName: "bash", input: { command } }),
        undefined,
        `expected allow for: ${command}`,
      );
    }
  });

  it("blocks rm combining recursive and force flags while allowing single flags", () => {
    const blocked = [
      "rm -rf build",
      "rm -fr build",
      "rm -r -f build",
      "rm --recursive --force build",
      "rm -Rfv build",
    ];
    for (const command of blocked) {
      assert.equal(
        inspectToolCall({ toolName: "bash", input: { command } })?.block,
        true,
        `expected block for: ${command}`,
      );
    }

    assert.equal(
      inspectToolCall({ toolName: "bash", input: { command: "rm -f tmp.log" } }),
      undefined,
    );
    assert.equal(
      inspectToolCall({ toolName: "bash", input: { command: "rm -r build" } }),
      undefined,
    );
    assert.equal(
      inspectToolCall({ toolName: "bash", input: { command: 'echo "rm -rf build"' } }),
      undefined,
    );
  });

  it("protects .work/*.json edits while allowing .work/mr/*.md and work-record.mjs", () => {
    const cwd = path.join(tmpRoot, "repo");

    assert.equal(
      inspectToolCall({ toolName: "write", input: { path: ".work/task.json" } }, { cwd })?.block,
      true,
    );
    assert.equal(
      inspectToolCall({ toolName: "edit", input: { path: ".work/task.json" } }, { cwd })?.block,
      true,
    );
    assert.equal(
      inspectToolCall(
        { toolName: "bash", input: { command: "echo '{}' > .work/task.json" } },
        { cwd },
      )?.block,
      true,
    );
    assert.equal(
      inspectToolCall(
        { toolName: "bash", input: { command: "rm -f .work/task.json" } },
        { cwd },
      )?.block,
      true,
    );
    assert.equal(
      inspectToolCall(
        {
          toolName: "bash",
          input: { command: 'node -e "require(\'fs\').writeFileSync(\'.work/task.json\', \'{}\')"' },
        },
        { cwd },
      )?.block,
      true,
    );

    assert.equal(
      inspectToolCall({ toolName: "write", input: { path: ".work/mr/feat-x.md" } }, { cwd }),
      undefined,
    );
    assert.equal(
      inspectToolCall(
        {
          toolName: "bash",
          input: { command: "node scripts/work-record.mjs snapshot --file .work/task.json" },
        },
        { cwd },
      ),
      undefined,
    );
  });

  it("protects holdout store except direct holdout-eval.mjs invocations", () => {
    const cwd = path.join(tmpRoot, "repo");
    const lockedFile = path.join(holdoutDir, "repo", "task-1.md");

    assert.equal(
      inspectToolCall({ toolName: "read", input: { path: lockedFile } }, { cwd })?.block,
      true,
    );
    assert.equal(
      inspectToolCall({ toolName: "write", input: { path: lockedFile } }, { cwd })?.block,
      true,
    );
    assert.equal(
      inspectToolCall({ toolName: "bash", input: { command: `cat ${lockedFile}` } }, { cwd })
        ?.block,
      true,
    );
    assert.equal(
      inspectToolCall(
        {
          toolName: "bash",
          input: { command: `echo bad > ${lockedFile}` },
        },
        { cwd },
      )?.block,
      true,
    );
    assert.equal(
      inspectToolCall(
        {
          toolName: "bash",
          input: { command: "node scripts/holdout-eval.mjs inspect --task-id task-1 --mode metadata" },
        },
        { cwd },
      ),
      undefined,
    );
    assert.equal(
      inspectToolCall(
        {
          toolName: "bash",
          input: { command: `node scripts/holdout-eval.mjs verify-lock --repo . --task-id task-1 > ${lockedFile}` },
        },
        { cwd },
      )?.block,
      true,
    );

    const evidenceFile = path.join(holdoutDir, "repo", "task-1.evidence", "ev-1.json");
    assert.equal(
      inspectToolCall(
        {
          toolName: "bash",
          input: {
            command: `node scripts/work-record.mjs transition --file .work/task.json --to BRIEFED --evidence ${evidenceFile}`,
          },
        },
        { cwd },
      ),
      undefined,
    );
    assert.equal(
      inspectToolCall(
        {
          toolName: "bash",
          input: {
            command: `node scripts/work-record.mjs transition --file .work/task.json --to BRIEFED --evidence=${evidenceFile}`,
          },
        },
        { cwd },
      ),
      undefined,
    );
    assert.equal(
      inspectToolCall(
        {
          toolName: "bash",
          input: {
            command: `node scripts/work-record.mjs transition --file .work/task.json --to BRIEFED --evidence ${lockedFile}`,
          },
        },
        { cwd },
      )?.block,
      true,
    );
    assert.equal(
      inspectToolCall(
        {
          toolName: "bash",
          input: {
            command: `node scripts/work-record.mjs snapshot --file ${evidenceFile}`,
          },
        },
        { cwd },
      )?.block,
      true,
    );
  });

  it("distinguishes search patterns and scripts from secret file operands", () => {
    const cwd = path.join(tmpRoot, "repo");

    const allowed = [
      "rg -n -e .env src",
      "rg -n id_rsa src",
      "grep -rn .env src",
      "grep -n -e id_rsa src/ssh.ts",
      "sed -n '/.env/p' src/app.ts",
      "awk '/id_rsa/ {print}' src/app.ts",
    ];
    for (const command of allowed) {
      assert.equal(
        inspectToolCall({ toolName: "bash", input: { command } }, { cwd }),
        undefined,
        `expected allow for: ${command}`,
      );
    }

    const blocked = [
      "rg -n foo .env",
      "rg -n -e foo .env",
      "grep -n SECRET .env",
      "grep -f .env src/app.ts",
      "rg -f .env src",
      "sed -n '1p' .env",
      "awk '{print}' .env",
    ];
    for (const command of blocked) {
      assert.equal(
        inspectToolCall({ toolName: "bash", input: { command } }, { cwd })?.block,
        true,
        `expected block for: ${command}`,
      );
    }
  });
});
