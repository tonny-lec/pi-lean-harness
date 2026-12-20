import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  extractAddedLinesFromPatch,
  findSuppressionDirectives,
  formatSuppressionAdvisory,
  inspectEditToolResult,
  isDocumentationPath,
} from "../src/patch-guard.ts";

function makePatch(file: string, body: string): string {
  return `--- a/${file}\n+++ b/${file}\n${body}`;
}

describe("extractAddedLinesFromPatch", () => {
  it("tracks multiple hunks and exact line numbers", () => {
    const patch = makePatch(
      "src/app.ts",
      [
        "@@ -1,2 +1,3 @@",
        " const a = 1;",
        "+const b = 2;",
        " export { a };",
        "@@ -10,2 +11,3 @@",
        "-const oldVal = 0;",
        "+// " + "@ts-ignore",
        "+const newVal = 1;",
      ].join("\n"),
    );

    const added = extractAddedLinesFromPatch(patch);
    assert.deepEqual(added, [
      { text: "const b = 2;", lineNumber: 2 },
      { text: "// " + "@ts-ignore", lineNumber: 11 },
      { text: "const newVal = 1;", lineNumber: 12 },
    ]);
  });

  it("ignores headers while keeping literal +++ lines inside hunks", () => {
    const patch = makePatch(
      "src/math.ts",
      [
        "@@ -1,0 +1,2 @@",
        "+++counter;",
        "+/* " + "eslint-disable" + " */",
      ].join("\n"),
    );

    const added = extractAddedLinesFromPatch(patch);
    assert.deepEqual(added, [
      { text: "++counter;", lineNumber: 1 },
      { text: "/* " + "eslint-disable" + " */", lineNumber: 2 },
    ]);
  });

  it("handles CRLF and no-newline markers", () => {
    const patch = [
      "--- a/src/a.py",
      "+++ b/src/a.py",
      "@@ -1,1 +1,2 @@",
      " x = 1",
      "\\ No newline at end of file",
      "+y = 2  # " + "noqa: F401",
    ].join("\r\n");

    const added = extractAddedLinesFromPatch(patch);
    assert.deepEqual(added, [
      { text: "y = 2  # " + "noqa: F401", lineNumber: 2 },
    ]);
  });
});

describe("findSuppressionDirectives", () => {
  it("detects every supported comment-anchored directive", () => {
    const cases: readonly { readonly line: string; readonly expectedRule: string }[] = [
      { line: "// " + "@ts-ignore", expectedRule: "ts-ignore" },
      { line: "/* " + "@ts-ignore reason */", expectedRule: "ts-ignore" },
      { line: "// " + "@ts-nocheck", expectedRule: "ts-nocheck" },
      { line: "// " + "eslint-disable", expectedRule: "eslint-disable" },
      { line: "// " + "eslint-disable-next-line no-console", expectedRule: "eslint-disable" },
      { line: "x = 1  # " + "noqa", expectedRule: "python-noqa" },
      { line: "import os  # " + "noqa: F401", expectedRule: "python-noqa" },
      { line: "val = foo()  # " + "type: ignore", expectedRule: "python-type-ignore" },
      { line: "val = foo()  # " + "type: ignore[arg-type]", expectedRule: "python-type-ignore" },
      { line: "fn() //" + "nolint", expectedRule: "go-nolint" },
      { line: "fn() // " + "nolint:errcheck", expectedRule: "go-nolint" },
    ];

    for (const [index, item] of cases.entries()) {
      const findings = findSuppressionDirectives([
        { text: item.line, lineNumber: index + 1 },
      ]);
      assert.equal(findings.length, 1, `expected match for: ${item.line}`);
      assert.equal(findings[0]?.ruleId, item.expectedRule);
      assert.equal(findings[0]?.lineNumber, index + 1);
    }
  });

  it("ignores directives inside quoted strings and prose comments", () => {
    const negatives = [
      `const example = "// ${"@ts-ignore"}";`,
      `const py = '# ${"noqa: F401"}';`,
      `const tpl = \`/* ${"eslint-disable"} */\`;`,
      `// Never add ${"@ts-ignore"} here`,
      `// Explain why ${"eslint-disable"} is forbidden`,
      `const url = "https://${"@ts-ignore"}";`,
      `const unquotedUrl = https://${"nolint"};`,
    ];

    const findings = findSuppressionDirectives(
      negatives.map((text, index) => ({ text, lineNumber: index + 1 })),
    );
    assert.deepEqual(findings, []);
  });
});

describe("inspectEditToolResult", () => {
  it("ignores removed and unchanged suppression lines", () => {
    const patch = makePatch(
      "src/keep.ts",
      [
        "@@ -1,3 +1,2 @@",
        " // " + "@ts-nocheck",
        "-// " + "@ts-ignore",
        "+const clean = true;",
      ].join("\n"),
    );

    const result = inspectEditToolResult({
      toolName: "edit",
      input: { path: "src/keep.ts" },
      content: [{ type: "text", text: "ok" }],
      details: { patch },
    });
    assert.equal(result, undefined);
  });

  it("excludes documentation files via input.path or patch header", () => {
    assert.equal(isDocumentationPath("docs/guide.md"), true);
    assert.equal(isDocumentationPath("README.TXT"), true);
    assert.equal(isDocumentationPath("src/index.ts"), false);

    const patch = makePatch(
      "docs/notes.md",
      ["@@ -1,0 +1,1 @@", "+// " + "@ts-ignore"].join("\n"),
    );

    assert.equal(
      inspectEditToolResult({
        toolName: "edit",
        input: { path: "docs/notes.md" },
        content: [{ type: "text", text: "updated" }],
        details: { patch },
      }),
      undefined,
    );

    assert.equal(
      inspectEditToolResult({
        toolName: "edit",
        content: [{ type: "text", text: "updated" }],
        details: { patch },
      }),
      undefined,
    );
  });

  it("ignores non-edit tools, errors, missing details, and malformed patches", () => {
    const patch = makePatch(
      "src/a.ts",
      ["@@ -1,0 +1,1 @@", "+// " + "@ts-ignore"].join("\n"),
    );

    assert.equal(
      inspectEditToolResult({ toolName: "write", details: { patch } }),
      undefined,
    );
    assert.equal(
      inspectEditToolResult({ toolName: "edit", isError: true, details: { patch } }),
      undefined,
    );
    assert.equal(
      inspectEditToolResult({ toolName: "edit", details: undefined }),
      undefined,
    );
    assert.equal(
      inspectEditToolResult({ toolName: "edit", details: { patch: 123 } }),
      undefined,
    );
    assert.equal(
      inspectEditToolResult({ toolName: "edit", details: { patch: "not a diff" } }),
      undefined,
    );
  });

  it("caps reported findings at five and appends remaining count", () => {
    const findings = Array.from({ length: 7 }, (_, index) => ({
      ruleId: "ts-ignore" as const,
      label: "@ts-ignore",
      lineNumber: index + 10,
    }));

    const message = formatSuppressionAdvisory({
      filePath: "src/many.ts",
      findings,
    });
    assert.match(message, /in src\/many\.ts:/);
    assert.match(message, /\(\+2 more\)/);
  });
});
