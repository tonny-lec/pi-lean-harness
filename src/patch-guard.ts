import type {
  ContentBlock,
  ToolResultEvent,
  ToolResultEventResult,
} from "./types.ts";

export type SuppressionRuleId =
  | "ts-ignore"
  | "ts-nocheck"
  | "eslint-disable"
  | "python-noqa"
  | "python-type-ignore"
  | "go-nolint";

export interface AddedPatchLine {
  readonly text: string;
  readonly lineNumber: number | null;
}

export interface SuppressionFinding {
  readonly ruleId: SuppressionRuleId;
  readonly label: string;
  readonly lineNumber: number | null;
}

interface SuppressionRule {
  readonly id: SuppressionRuleId;
  readonly label: string;
  readonly pattern: RegExp;
}

const MAX_REPORTED_FINDINGS = 5;

const DOCUMENTATION_EXTENSIONS: readonly string[] = [
  ".md",
  ".mdx",
  ".markdown",
  ".txt",
  ".rst",
  ".adoc",
  ".org",
];

const SUPPRESSION_RULES: readonly SuppressionRule[] = [
  {
    id: "ts-ignore",
    label: "@ts-ignore",
    pattern: /(?:^|[^:])\/\/\s*@ts-ignore\b|\/\*\s*@ts-ignore\b/,
  },
  {
    id: "ts-nocheck",
    label: "@ts-nocheck",
    pattern: /(?:^|[^:])\/\/\s*@ts-nocheck\b|\/\*\s*@ts-nocheck\b/,
  },
  {
    id: "eslint-disable",
    label: "eslint-disable",
    pattern:
      /(?:^|[^:])\/\/\s*eslint-disable(?:-next-line|-line)?\b|\/\*\s*eslint-disable(?:-next-line|-line)?\b/,
  },
  {
    id: "python-noqa",
    label: "# noqa",
    pattern: /(?:^|\s)#\s*noqa(?::|\b)/i,
  },
  {
    id: "python-type-ignore",
    label: "# type: ignore",
    pattern: /(?:^|\s)#\s*type:\s*ignore(?:\[|\b)/,
  },
  {
    id: "go-nolint",
    label: "//nolint",
    pattern: /(?:^|[^:])\/\/\s*nolint(?::|\b)/,
  },
];

const HUNK_HEADER_PATTERN = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export function isDocumentationPath(filePath: string | null): boolean {
  if (filePath === null || filePath.length === 0) {
    return false;
  }
  const normalized = filePath.toLowerCase();
  return DOCUMENTATION_EXTENSIONS.some((ext) => normalized.endsWith(ext));
}

export function extractEditPatch(details: unknown): string | null {
  if (typeof details !== "object" || details === null || !("patch" in details)) {
    return null;
  }
  return typeof details.patch === "string" ? details.patch : null;
}

export function extractTargetPath(
  input: Readonly<Record<string, unknown>> | undefined,
  patch: string,
): string | null {
  if (input !== undefined && typeof input.path === "string") {
    const trimmed = input.path.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }

  const lines = patch.replaceAll("\r\n", "\n").split("\n");
  for (const line of lines) {
    if (HUNK_HEADER_PATTERN.test(line)) {
      break;
    }
    if (!line.startsWith("+++ ")) {
      continue;
    }
    const rawHeader = line.slice(4).split("\t", 1)[0]?.trim() ?? "";
    if (rawHeader.length === 0 || rawHeader === "/dev/null") {
      return null;
    }
    const unquoted =
      rawHeader.length >= 2 && rawHeader.startsWith('"') && rawHeader.endsWith('"')
        ? rawHeader.slice(1, -1)
        : rawHeader;
    return unquoted.startsWith("b/") ? unquoted.slice(2) : unquoted;
  }

  return null;
}

export function extractAddedLinesFromPatch(
  patch: string,
): readonly AddedPatchLine[] {
  const lines = patch.replaceAll("\r\n", "\n").split("\n");
  const added: AddedPatchLine[] = [];

  let inHunk = false;
  let oldRemaining = 0;
  let newRemaining = 0;
  let currentNewLine = 1;

  for (const line of lines) {
    if (!inHunk) {
      const match = HUNK_HEADER_PATTERN.exec(line);
      if (match === null) {
        continue;
      }
      oldRemaining = match[2] === undefined ? 1 : Number.parseInt(match[2], 10);
      newRemaining = match[4] === undefined ? 1 : Number.parseInt(match[4], 10);
      currentNewLine = Number.parseInt(match[3], 10);
      inHunk = oldRemaining > 0 || newRemaining > 0;
      continue;
    }

    if (line.startsWith("\\")) {
      continue;
    }

    const prefix = line[0];
    if (prefix === "+") {
      added.push({ text: line.slice(1), lineNumber: currentNewLine });
      newRemaining -= 1;
      currentNewLine += 1;
    } else if (prefix === "-") {
      oldRemaining -= 1;
    } else if (prefix === " ") {
      oldRemaining -= 1;
      newRemaining -= 1;
      currentNewLine += 1;
    } else {
      inHunk = false;
      continue;
    }

    if (oldRemaining <= 0 && newRemaining <= 0) {
      inHunk = false;
    }
  }

  return added;
}

function stripQuotedStrings(line: string): string {
  let result = "";
  let index = 0;

  while (index < line.length) {
    const ch = line[index];
    if (ch !== "'" && ch !== '"' && ch !== "`") {
      result += ch;
      index += 1;
      continue;
    }

    let cursor = index + 1;
    let closed = false;
    while (cursor < line.length) {
      const current = line[cursor];
      if (current === "\\") {
        cursor += 2;
        continue;
      }
      if (current === ch) {
        closed = true;
        break;
      }
      cursor += 1;
    }

    if (closed) {
      result += `${ch}${ch}`;
      index = cursor + 1;
    } else {
      result += ch;
      index += 1;
    }
  }

  return result;
}

export function findSuppressionDirectives(
  lines: readonly AddedPatchLine[],
): readonly SuppressionFinding[] {
  const findings: SuppressionFinding[] = [];
  const seen = new Set<string>();

  for (const line of lines) {
    const sanitized = stripQuotedStrings(line.text);
    for (const rule of SUPPRESSION_RULES) {
      if (!rule.pattern.test(sanitized)) {
        continue;
      }
      const key = `${rule.id}:${line.lineNumber === null ? "unknown" : String(line.lineNumber)}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      findings.push({
        ruleId: rule.id,
        label: rule.label,
        lineNumber: line.lineNumber,
      });
    }
  }

  return findings;
}

export function formatSuppressionAdvisory(options: {
  readonly filePath: string | null;
  readonly findings: readonly SuppressionFinding[];
}): string {
  const visible = options.findings.slice(0, MAX_REPORTED_FINDINGS).map((item) => {
    return item.lineNumber === null
      ? item.label
      : `${item.label} (L${String(item.lineNumber)})`;
  });
  const remaining = options.findings.length - visible.length;
  const summary =
    remaining > 0
      ? `${visible.join(", ")} (+${String(remaining)} more)`
      : visible.join(", ");
  const target =
    options.filePath !== null && options.filePath.length > 0
      ? ` in ${options.filePath}`
      : "";

  return `[pi-lean-harness] Newly added suppression directive(s)${target}: ${summary}. Prefer fixing the underlying issue unless this suppression is explicitly requested or justified by a hard constraint.`;
}

export function inspectEditToolResult(
  event: ToolResultEvent,
): ToolResultEventResult | undefined {
  if (event.toolName !== "edit" || event.isError === true) {
    return undefined;
  }

  const patch = extractEditPatch(event.details);
  if (patch === null) {
    return undefined;
  }

  const filePath = extractTargetPath(event.input, patch);
  if (isDocumentationPath(filePath)) {
    return undefined;
  }

  const findings = findSuppressionDirectives(extractAddedLinesFromPatch(patch));
  if (findings.length === 0) {
    return undefined;
  }

  const content: readonly ContentBlock[] = [
    ...(event.content ?? []),
    { type: "text", text: formatSuppressionAdvisory({ filePath, findings }) },
  ];

  // Forwarding structuredContent prevents Pi from dropping it when content is replaced.
  if (event.structuredContent !== undefined) {
    return { content, structuredContent: event.structuredContent };
  }
  return { content };
}
