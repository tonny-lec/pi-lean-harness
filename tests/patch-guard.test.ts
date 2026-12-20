import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  extractAddedLinesFromPatch,
  findSuppressionDirectives,
  findSuppressionDirectivesInPatch,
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

  it("ignores directives inside newly added multiline template literals", () => {
    const patch = makePatch(
      "src/fixture.ts",
      [
        "@@ -1,0 +1,4 @@",
        "+const fixture = `",
        "+// " + "@ts-ignore",
        "+/* " + "eslint-disable" + " */",
        "+`;",
      ].join("\n"),
    );

    assert.deepEqual(findSuppressionDirectivesInPatch(patch), []);
  });

  it("ignores directives inside newly added Python triple-quoted strings", () => {
    const doubleQuoted = makePatch(
      "src/fixture.py",
      [
        "@@ -1,0 +1,4 @@",
        '+SAMPLE = """',
        "+# " + "noqa: F401",
        "+# " + "type: ignore",
        '+"""',
      ].join("\n"),
    );
    const singleQuoted = makePatch(
      "src/fixture.py",
      [
        "@@ -1,0 +1,4 @@",
        "+SAMPLE = '''",
        "+# " + "noqa: F401",
        "+# " + "type: ignore[arg-type]",
        "+'''",
      ].join("\n"),
    );

    assert.deepEqual(findSuppressionDirectivesInPatch(doubleQuoted), []);
    assert.deepEqual(findSuppressionDirectivesInPatch(singleQuoted), []);
  });

  it("ignores directives added inside multiline literals opened in hunk context", () => {
    const tsPatch = makePatch(
      "src/fixture.ts",
      [
        "@@ -1,3 +1,4 @@",
        " const fixture = `",
        "   header",
        "+  // " + "@ts-ignore",
        " `;",
      ].join("\n"),
    );
    const pyPatch = makePatch(
      "src/fixture.py",
      [
        "@@ -1,3 +1,4 @@",
        ' DOC = """',
        "   intro",
        "+  # " + "noqa",
        ' """',
      ].join("\n"),
    );

    assert.deepEqual(findSuppressionDirectivesInPatch(tsPatch), []);
    assert.deepEqual(findSuppressionDirectivesInPatch(pyPatch), []);
  });

  it("detects real suppressions on or after the closing line of a multiline literal", () => {
    const patch = makePatch(
      "src/fixture.ts",
      [
        "@@ -1,0 +1,4 @@",
        "+const fixture = `",
        "+// " + "@ts-ignore",
        "+`; // " + "@ts-ignore",
        "+// " + "eslint-disable-next-line no-console",
      ].join("\n"),
    );

    const findings = findSuppressionDirectivesInPatch(patch);
    assert.deepEqual(findings, [
      { ruleId: "ts-ignore", label: "@ts-ignore", lineNumber: 3 },
      { ruleId: "eslint-disable", label: "eslint-disable", lineNumber: 4 },
    ]);
  });

  it("does not prematurely close multiline template literals on escaped backticks", () => {
    const patch = makePatch(
      "src/fixture.ts",
      [
        "@@ -1,0 +1,5 @@",
        "+const fixture = `",
        "+  \\`escaped\\`",
        "+  // " + "@ts-ignore",
        "+`;",
        "+// " + "@ts-nocheck",
      ].join("\n"),
    );

    const findings = findSuppressionDirectivesInPatch(patch);
    assert.deepEqual(findings, [
      { ruleId: "ts-nocheck", label: "@ts-nocheck", lineNumber: 5 },
    ]);
  });

  it("does not let lone backticks in comments hide suppressions on the next line", () => {
    const tsPatch = makePatch(
      "src/comment.ts",
      [
        "@@ -1,0 +1,2 @@",
        "+// Note: mention `backtick` here",
        "+// " + "@ts-ignore",
      ].join("\n"),
    );
    const pyPatch = makePatch(
      "src/comment.py",
      [
        "@@ -1,0 +1,2 @@",
        "+# Note: mention `backtick` here",
        "+x = 1  # " + "noqa: F401",
      ].join("\n"),
    );

    assert.deepEqual(findSuppressionDirectivesInPatch(tsPatch), [
      { ruleId: "ts-ignore", label: "@ts-ignore", lineNumber: 2 },
    ]);
    assert.deepEqual(findSuppressionDirectivesInPatch(pyPatch), [
      { ruleId: "python-noqa", label: "# noqa", lineNumber: 2 },
    ]);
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
