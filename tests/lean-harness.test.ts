import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import leanHarnessExtension from "../extensions/lean-harness.ts";
import { LEAN_GUIDANCE_MARKER } from "../src/guidance.ts";
import type {
  AgentBeforeSettleEvent,
  AgentBeforeSettleResult,
  AgentSettledEvent,
  BeforeAgentStartEvent,
  BeforeAgentStartResult,
  ExtensionContext,
  PiExtensionAPI,
  ToolCallEvent,
  ToolCallEventResult,
  ToolResultEvent,
  ToolResultEventResult,
} from "../src/types.ts";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function createMockPi() {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();

  const api = {
    on(event: string, handler: (...args: unknown[]) => unknown) {
      handlers.set(event, handler);
    },
  } as PiExtensionAPI;

  return {
    api,
    registeredEvents: () => [...handlers.keys()].sort(),
    getBeforeAgentStart: () => {
      const fn = handlers.get("before_agent_start");
      assert.ok(fn, "before_agent_start handler was not registered");
      return fn as (
        event: BeforeAgentStartEvent,
        ctx?: ExtensionContext,
      ) => BeforeAgentStartResult | Promise<BeforeAgentStartResult>;
    },
    getToolCall: () => {
      const fn = handlers.get("tool_call");
      assert.ok(fn, "tool_call handler was not registered");
      return fn as (
        event: ToolCallEvent,
        ctx?: ExtensionContext,
      ) => ToolCallEventResult | Promise<ToolCallEventResult>;
    },
    getToolResult: () => {
      const fn = handlers.get("tool_result");
      assert.ok(fn, "tool_result handler was not registered");
      return fn as (
        event: ToolResultEvent,
        ctx?: ExtensionContext,
      ) => ToolResultEventResult | undefined | Promise<ToolResultEventResult | undefined>;
    },
    getBeforeSettle: () => {
      const fn = handlers.get("agent_before_settle");
      assert.ok(fn, "agent_before_settle handler was not registered");
      return fn as (
        event: AgentBeforeSettleEvent,
        ctx?: ExtensionContext,
      ) => AgentBeforeSettleResult | Promise<AgentBeforeSettleResult>;
    },
    getSettled: () => {
      const fn = handlers.get("agent_settled");
      assert.ok(fn, "agent_settled handler was not registered");
      return fn as (event: AgentSettledEvent, ctx?: ExtensionContext) => void | Promise<void>;
    },
  };
}

describe("leanHarnessExtension", () => {
  it("registers all lean harness lifecycle hooks", () => {
    const mock = createMockPi();
    leanHarnessExtension(mock.api);
    assert.deepEqual(mock.registeredEvents(), [
      "agent_before_settle",
      "agent_settled",
      "before_agent_start",
      "session_start",
      "session_switch",
      "tool_call",
      "tool_result",
    ]);
  });

  it("blocks dangerous tool calls via registered tool_call handler", async () => {
    const mock = createMockPi();
    leanHarnessExtension(mock.api);
    const result = await mock.getToolCall()({
      toolName: "bash",
      input: { command: "rm -rf /tmp/something" },
    });
    assert.equal(result?.block, true);
  });

  it("never calls interactive confirmation UI APIs in extension or src modules", async () => {
    const { readdirSync } = await import("node:fs");
    const files = [
      path.join(repoRoot, "extensions", "lean-harness.ts"),
      ...readdirSync(path.join(repoRoot, "src"))
        .filter((name) => name.endsWith(".ts"))
        .map((name) => path.join(repoRoot, "src", name)),
    ];
    for (const filePath of files) {
      const content = readFileSync(filePath, "utf8");
      assert.equal(
        /\bui\.(?:confirm|select)\b/.test(content),
        false,
        `unexpected interactive UI call in ${path.relative(repoRoot, filePath)}`,
      );
    }
  });

  it("injects exactly one guidance block across consecutive before_agent_start calls", async () => {
    const mock = createMockPi();
    leanHarnessExtension(mock.api);
    const handler = mock.getBeforeAgentStart();

    const event: BeforeAgentStartEvent = {
      systemPromptOptions: {
        appendSystemPrompt: "Base rules",
      },
    };

    await handler(event);
    await handler(event);

    const text = event.systemPromptOptions?.appendSystemPrompt ?? "";
    assert.equal(text.split(LEAN_GUIDANCE_MARKER).length - 1, 1);
  });

  it("preserves content blocks and forwards structuredContent when present", async () => {
    const mock = createMockPi();
    leanHarnessExtension(mock.api);
    const handler = mock.getToolResult();

    const patch = [
      "--- a/src/sample.ts",
      "+++ b/src/sample.ts",
      "@@ -1,0 +1,1 @@",
      "+// " + "@ts-ignore",
    ].join("\n");

    const structured = { changed: true, lines: 1 };
    const withStructured = await handler({
      toolName: "edit",
      input: { path: "src/sample.ts" },
      content: [
        { type: "text", text: "Edited src/sample.ts" },
        { type: "image", data: "abc", mimeType: "image/png" },
      ],
      details: { patch },
      structuredContent: structured,
    });

    assert.ok(withStructured);
    assert.equal(withStructured.content?.length, 3);
    assert.deepEqual(withStructured.content?.[0], {
      type: "text",
      text: "Edited src/sample.ts",
    });
    assert.deepEqual(withStructured.content?.[1], {
      type: "image",
      data: "abc",
      mimeType: "image/png",
    });
    assert.equal(withStructured.structuredContent, structured);

    const withoutStructured = await handler({
      toolName: "edit",
      input: { path: "src/sample.ts" },
      content: [{ type: "text", text: "Edited src/sample.ts" }],
      details: { patch },
    });

    assert.ok(withoutStructured);
    assert.equal("structuredContent" in withoutStructured, false);
  });
});

describe("package manifest, prompt template, and skills", () => {
  const expectedAutoSkills = ["blast-radius", "commit-and-pr", "no-comments", "tdd"];
  const expectedExplicitSkills = [
    "adopt-outer-harness",
    "architect",
    "arena",
    "bootstrap-devex",
    "correct",
    "create-formal-verification-skill",
    "create-verification-skill",
    "deep-research",
    "figure-it-out",
    "holdout-eval",
    "incident-postmortem",
    "interrogate",
    "ketchup",
    "no-prose",
    "reframe",
    "reflect",
    "take-the-helm",
    "technical-writing",
    "why",
    "work-record",
  ];

  it("declares valid Pi package manifest with zero dependencies and no lifecycle scripts", () => {
    const manifestPath = path.join(repoRoot, "package.json");
    const raw = readFileSync(manifestPath, "utf8");
    const pkg = JSON.parse(raw) as {
      type?: string;
      keywords?: string[];
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      scripts?: Record<string, string>;
      pi?: {
        extensions?: string[];
        skills?: string[];
        prompts?: string[];
      };
    };

    assert.equal(pkg.type, "module");
    assert.ok(pkg.keywords?.includes("pi-package"));
    assert.equal(pkg.dependencies, undefined);
    assert.equal(pkg.devDependencies, undefined);

    const scriptNames = Object.keys(pkg.scripts ?? {});
    for (const forbidden of ["preinstall", "install", "postinstall", "prepare"]) {
      assert.equal(scriptNames.includes(forbidden), false, `unexpected script: ${forbidden}`);
    }

    const declaredPaths = [
      ...(pkg.pi?.extensions ?? []),
      ...(pkg.pi?.skills ?? []),
      ...(pkg.pi?.prompts ?? []),
    ];
    assert.ok(declaredPaths.length > 0);
    for (const relative of declaredPaths) {
      assert.equal(
        existsSync(path.join(repoRoot, relative)),
        true,
        `declared manifest path missing: ${relative}`,
      );
    }
  });

  it("includes valid frontmatter with description in prompts/deslop.md", () => {
    const promptPath = path.join(repoRoot, "prompts/deslop.md");
    const content = readFileSync(promptPath, "utf8");
    const match = /^---\n([\s\S]*?)\n---\n/.exec(content);
    assert.ok(match, "missing YAML frontmatter in prompts/deslop.md");
    assert.match(match[1] ?? "", /^description:\s+\S+/m);
  });

  it("ships all 24 skills with valid frontmatter, invocation policy, working links, and no stale agy references", async () => {
    const { readdirSync } = await import("node:fs");
    const skillsDir = path.join(repoRoot, "skills");
    const actualDirs = readdirSync(skillsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    const expectedAll = [...expectedAutoSkills, ...expectedExplicitSkills].sort();
    assert.deepEqual(actualDirs, expectedAll);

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

    for (const skillName of actualDirs) {
      const skillPath = path.join(skillsDir, skillName, "SKILL.md");
      assert.equal(existsSync(skillPath), true, `missing SKILL.md for ${skillName}`);
      const content = readFileSync(skillPath, "utf8");
      const fmMatch = /^---\n([\s\S]*?)\n---\n/.exec(content);
      assert.ok(fmMatch, `missing frontmatter in ${skillName}`);
      const fm = fmMatch[1] ?? "";

      const nameMatch = /^name:\s+([a-z0-9-]+)$/m.exec(fm);
      assert.ok(nameMatch, `invalid name in ${skillName}`);
      assert.equal(nameMatch[1], skillName);

      const descMatch = /^description:\s+(.+)$/m.exec(fm);
      assert.ok(descMatch, `missing description in ${skillName}`);
      assert.ok((descMatch[1] ?? "").trim().length > 0);
      assert.ok((descMatch[1] ?? "").trim().length <= 1024);

      const disabled = /^disable-model-invocation:\s+true$/m.test(fm);
      if (expectedAutoSkills.includes(skillName)) {
        assert.equal(disabled, false, `auto skill ${skillName} must not disable model invocation`);
      } else {
        assert.equal(disabled, true, `explicit skill ${skillName} must set disable-model-invocation: true`);
      }

      for (const stale of stalePatterns) {
        assert.equal(
          content.includes(stale),
          false,
          `stale agy reference "${stale}" found in skills/${skillName}/SKILL.md`,
        );
      }

      const filesToCheck = [skillPath];
      const refsDir = path.join(skillsDir, skillName, "references");
      if (existsSync(refsDir)) {
        for (const entry of readdirSync(refsDir)) {
          if (entry.endsWith(".md")) {
            filesToCheck.push(path.join(refsDir, entry));
          }
        }
      }

      for (const docPath of filesToCheck) {
        const docText = readFileSync(docPath, "utf8");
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
    }
  });

  it("covers all 24 skills and /deslop in docs/skills-guide.md with valid links and invocation labels", () => {
    const guidePath = path.join(repoRoot, "docs/skills-guide.md");
    assert.equal(existsSync(guidePath), true, "missing docs/skills-guide.md");
    const guide = readFileSync(guidePath, "utf8");

    const readme = readFileSync(path.join(repoRoot, "README.md"), "utf8");
    assert.match(readme, /\]\(\.?\/?docs\/skills-guide\.md\)/, "README.md must link to docs/skills-guide.md");

    const headingMatches = [...guide.matchAll(/^### `([a-z0-9-]+)`$/gm)];
    const documentedSkills = headingMatches.map((m) => m[1] ?? "");
    const uniqueDocumented = new Set(documentedSkills);
    assert.equal(
      uniqueDocumented.size,
      documentedSkills.length,
      "duplicate skill heading found in docs/skills-guide.md",
    );

    const expectedAll = [...expectedAutoSkills, ...expectedExplicitSkills].sort();
    assert.deepEqual([...documentedSkills].sort(), expectedAll);

    const sections = new Map<string, string>();
    for (let i = 0; i < headingMatches.length; i++) {
      const current = headingMatches[i];
      const skillName = current?.[1];
      const start = current?.index ?? 0;
      if (!skillName) {
        continue;
      }
      const nextHeading = /\n###? /.exec(guide.slice(start + (current[0]?.length ?? 0)));
      const end = nextHeading ? start + (current[0]?.length ?? 0) + nextHeading.index : guide.length;
      sections.set(skillName, guide.slice(start, end));
    }

    for (const skillName of expectedAll) {
      const section = sections.get(skillName) ?? "";
      const expectedLabel = expectedAutoSkills.includes(skillName) ? "自動発火" : "明示起動";
      assert.ok(
        section.includes(expectedLabel),
        `docs/skills-guide.md section for ${skillName} must label invocation mode as ${expectedLabel}`,
      );
      assert.ok(
        section.includes(`(../skills/${skillName}/SKILL.md)`),
        `docs/skills-guide.md section for ${skillName} must link to ../skills/${skillName}/SKILL.md`,
      );
    }

    const deslopMatch = /^### `\/deslop`/m.exec(guide);
    assert.ok(deslopMatch, "docs/skills-guide.md must include a /deslop section");
    const deslopStart = deslopMatch.index;
    const deslopNext = /\n###? /.exec(guide.slice(deslopStart + deslopMatch[0].length));
    const deslopEnd = deslopNext
      ? deslopStart + deslopMatch[0].length + deslopNext.index
      : guide.length;
    const deslopSection = guide.slice(deslopStart, deslopEnd);
    assert.ok(
      deslopSection.includes("(../prompts/deslop.md)"),
      "docs/skills-guide.md /deslop section must link to ../prompts/deslop.md",
    );

    const stalePatterns = [
      "invoke_subagent",
      "~/.gemini/config/plugins",
      "autonomy-policy.json",
      "reliability-guardrail.py",
      "work-record.py",
      "holdout-eval.py",
      "devex-doctor.py",
    ];
    for (const stale of stalePatterns) {
      assert.equal(
        guide.includes(stale),
        false,
        `stale agy reference "${stale}" found in docs/skills-guide.md`,
      );
    }

    const linkPattern = /\]\((\.{1,2}\/[^)#]+)(?:#[^)]+)?\)/g;
    for (const match of guide.matchAll(linkPattern)) {
      const targetRel = match[1];
      if (!targetRel) {
        continue;
      }
      const resolved = path.resolve(path.dirname(guidePath), targetRel);
      assert.equal(
        existsSync(resolved),
        true,
        `broken relative link "${targetRel}" in docs/skills-guide.md`,
      );
    }
  });
});
