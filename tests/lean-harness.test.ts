import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import leanHarnessExtension from "../extensions/lean-harness.ts";
import { LEAN_GUIDANCE_MARKER } from "../src/guidance.ts";
import type {
  BeforeAgentStartEvent,
  BeforeAgentStartResult,
  PiExtensionAPI,
  ToolResultEvent,
  ToolResultEventResult,
} from "../src/types.ts";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function createMockPi() {
  let beforeAgentStart:
    | ((event: BeforeAgentStartEvent) => BeforeAgentStartResult | Promise<BeforeAgentStartResult>)
    | undefined;
  let toolResult:
    | ((
        event: ToolResultEvent,
      ) => ToolResultEventResult | undefined | Promise<ToolResultEventResult | undefined>)
    | undefined;

  const api: PiExtensionAPI = {
    on(event: "before_agent_start" | "tool_result", handler: unknown) {
      if (event === "before_agent_start") {
        beforeAgentStart = handler as typeof beforeAgentStart;
      } else {
        toolResult = handler as typeof toolResult;
      }
    },
  };

  return {
    api,
    getBeforeAgentStart: () => {
      assert.ok(beforeAgentStart, "before_agent_start handler was not registered");
      return beforeAgentStart;
    },
    getToolResult: () => {
      assert.ok(toolResult, "tool_result handler was not registered");
      return toolResult;
    },
  };
}

describe("leanHarnessExtension", () => {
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

describe("package manifest and prompt template", () => {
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
});
