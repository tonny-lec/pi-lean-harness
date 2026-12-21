import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("adopt-outer-harness skill and blueprints", () => {
  it("declares ./skills in package.json and ships valid adopt-outer-harness metadata and links", () => {
    const pkg = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8")) as {
      pi?: { skills?: string[] };
    };
    assert.ok(pkg.pi?.skills?.includes("./skills"));
    assert.equal(existsSync(path.join(repoRoot, "skills")), true);

    const skillDir = path.join(repoRoot, "skills", "adopt-outer-harness");
    const skillPath = path.join(skillDir, "SKILL.md");
    const refsPath = path.join(skillDir, "references", "outer-harness-blueprints.md");
    assert.equal(existsSync(skillPath), true);
    assert.equal(existsSync(refsPath), true);

    const skillText = readFileSync(skillPath, "utf8");
    const fmMatch = /^---\n([\s\S]*?)\n---\n/.exec(skillText);
    assert.ok(fmMatch, "missing YAML frontmatter in SKILL.md");
    const fm = fmMatch[1] ?? "";

    const nameMatch = /^name:\s+([a-z0-9-]+)$/m.exec(fm);
    assert.equal(nameMatch?.[1], "adopt-outer-harness");

    const descMatch = /^description:\s+(.+)$/m.exec(fm);
    assert.ok(descMatch?.[1]);
    assert.ok(descMatch[1].trim().length > 0);
    assert.ok(descMatch[1].trim().length <= 1024);

    assert.equal(/^disable-model-invocation:\s+true$/m.test(fm), true);

    const stalePatterns = [
      "invoke_subagent",
      "~/.gemini/config/plugins",
      "autonomy-policy.json",
      "reliability-guardrail.py",
      "work-record.py",
      "holdout-eval.py",
      "devex-doctor.py",
    ];
    const linkPattern = /\]\((\.{1,2}\/[^)#]+)(?:#[^)]+)?\)/g;

    for (const docPath of [skillPath, refsPath]) {
      const docText = readFileSync(docPath, "utf8");
      for (const stale of stalePatterns) {
        assert.equal(
          docText.includes(stale),
          false,
          `stale agy reference "${stale}" found in ${path.relative(repoRoot, docPath)}`,
        );
      }
      for (const match of docText.matchAll(linkPattern)) {
        const targetRel = match[1];
        if (!targetRel) {
          continue;
        }
        const resolved = path.resolve(path.dirname(docPath), targetRel);
        assert.equal(
          existsSync(resolved),
          true,
          `broken relative link "${targetRel}" in ${path.relative(repoRoot, docPath)}`,
        );
      }
    }
  });

  it("extracts and runs the repo-hygiene-guard.ts blueprint against forbidden and allowed paths", async () => {
    const blueprintPath = path.join(
      repoRoot,
      "skills",
      "adopt-outer-harness",
      "references",
      "outer-harness-blueprints.md",
    );
    const markdown = readFileSync(blueprintPath, "utf8");
    const match = /<!-- blueprint:repo-hygiene-guard\.ts -->\s*```ts\n([\s\S]*?)\n```/.exec(
      markdown,
    );
    assert.ok(match?.[1], "missing repo-hygiene-guard.ts blueprint code block");
    assert.equal(
      /\bui\.(?:confirm|select)\b/.test(match[1]),
      false,
      "repo-hygiene-guard.ts blueprint must not use interactive ui.confirm/ui.select",
    );
    assert.match(markdown, /カウントダウン付きダイアログ/);
    const skillText = readFileSync(
      path.join(repoRoot, "skills", "adopt-outer-harness", "SKILL.md"),
      "utf8",
    );
    assert.match(skillText, /カウントダウン付きダイアログ/);

    const tmpRoot = mkdtempSync(path.join(os.tmpdir(), "pi-outer-guard-"));
    try {
      const outerDir = path.join(tmpRoot, "proj-harness");
      const devRepo = path.join(outerDir, "app-repo");
      mkdirSync(path.join(devRepo, "src"), { recursive: true });
      mkdirSync(path.join(devRepo, "docs"), { recursive: true });

      const guardFile = path.join(tmpRoot, "repo-hygiene-guard.ts");
      writeFileSync(guardFile, match[1], "utf8");

      const mod = (await import(pathToFileURL(guardFile).href)) as {
        createRepoHygieneGuard: (config?: {
          devRepoDir?: string;
          allowedTrackedPaths?: readonly string[];
        }) => (
          event: { toolName: string; input?: Record<string, unknown> },
          ctx?: { cwd?: string },
        ) => { block: true; reason: string } | undefined;
      };

      const inspect = mod.createRepoHygieneGuard({
        devRepoDir: "app-repo",
        allowedTrackedPaths: ["docs/AGENTS.md"],
      });
      const ctx = { cwd: outerDir };

      for (const rel of [
        "app-repo/AGENTS.md",
        "app-repo/.pi/settings.json",
        "app-repo/.PI/settings.json",
        "app-repo/.work/task.json",
        "app-repo/sub/CLAUDE.md",
      ]) {
        const res = inspect({ toolName: "write", input: { path: rel } }, ctx);
        assert.equal(res?.block, true, `expected write block for ${rel}`);
      }

      for (const cmd of [
        "mkdir -p app-repo/.pi",
        "mkdir -p app-repo/.Agents",
        "echo x > app-repo/AGENTS.md",
        "ln -s ../AGENTS.md app-repo/AGENTS.md",
        "cd app-repo && mkdir -p .pi",
        "cd app-repo && echo x > AGENTS.md",
        "cd -LP app-repo && mkdir -p .pi",
        "cd -Pe app-repo && echo x > AGENTS.md",
        "(cd app-repo && mkdir -p .work)",
        "pushd app-repo && touch CLAUDE.md",
        "cd app-repo && pushd -n /tmp && ln -s ../AGENTS.md context.md",
        'cd "$UNKNOWN_DIR" && mkdir -p .pi',
        "ln -s ../AGENTS.md app-repo/context.md",
        "ln -sf ../docs/spec.md app-repo/spec.md",
        "ln -s ../AGENTS.md app-repo",
        "ln -s -t app-repo ../AGENTS.md",
        "ln --symbolic --target-directory=app-repo/src ../AGENTS.md",
        "cd app-repo && ln -s ../AGENTS.md",
        'cd "$UNKNOWN_DIR" && ln -s ../AGENTS.md context.md',
        "cp AGENTS.md app-repo/",
        "cp -r .pi app-repo/",
        "mv AGENTS.md app-repo/src/",
        "rsync -a .agents/ app-repo/",
        "install -m 644 AGENTS.md app-repo/",
      ]) {
        const res = inspect({ toolName: "bash", input: { command: cmd } }, ctx);
        assert.equal(res?.block, true, `expected bash block for: ${cmd}`);
      }

      for (const rel of [
        "app-repo/src/index.ts",
        "app-repo/docs/AGENTS.md",
        ".work/task.json",
        ".pi/settings.json",
      ]) {
        const res = inspect({ toolName: "write", input: { path: rel } }, ctx);
        assert.equal(res, undefined, `expected write allow for ${rel}`);
      }

      for (const cmd of [
        "git -C app-repo status --short",
        "mkdir -p .work",
        "(cd app-repo && git status) && mkdir -p .work",
        "cd app-repo && cd .. && mkdir -p .work",
        "cd app-repo && mkdir -p src/newdir",
        "pushd -n app-repo && mkdir -p .work",
        "cp AGENTS.md .work/backup-AGENTS.md",
        "cp app-repo/src/a.ts app-repo/src/b.ts",
        "ln -s app-repo/src/index.ts ./shortcut.ts",
        "ln -s ./docs/guide.md ./guide-link.md",
      ]) {
        const res = inspect({ toolName: "bash", input: { command: cmd } }, ctx);
        assert.equal(res, undefined, `expected bash allow for: ${cmd}`);
      }
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
