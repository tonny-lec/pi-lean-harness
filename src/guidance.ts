import type {
  BeforeAgentStartEvent,
  BeforeAgentStartResult,
} from "./types.ts";

export const LEAN_GUIDANCE_MARKER = "[pi-lean-harness]";

export const LEAN_GUIDANCE_BLOCK = [
  LEAN_GUIDANCE_MARKER,
  "- Keep changes minimal and scoped to the request; preserve repository conventions and necessary error handling.",
  "- Do not introduce speculative abstractions, single-use wrappers, or unrequested refactors/files.",
  "- Do not silence type, lint, or test failures with suppression directives unless explicitly requested or justified by a hard external constraint.",
  "- Run relevant checks before claiming completion, and explicitly report anything not verified.",
  "- Keep responses concise and grounded in observed tool output.",
].join("\n");

function appendBlock(existing: string | undefined): string {
  if (typeof existing === "string" && existing.trimEnd().length > 0) {
    return `${existing.trimEnd()}\n\n${LEAN_GUIDANCE_BLOCK}`;
  }
  return LEAN_GUIDANCE_BLOCK;
}

function hasGuidanceMarker(value: unknown): boolean {
  return typeof value === "string" && value.includes(LEAN_GUIDANCE_MARKER);
}

export function applyLeanGuidance(
  event: BeforeAgentStartEvent,
): BeforeAgentStartResult {
  const options = event.systemPromptOptions;

  if (
    hasGuidanceMarker(options?.appendSystemPrompt) ||
    hasGuidanceMarker(options?.forceSystemPrompt) ||
    hasGuidanceMarker(event.systemPrompt)
  ) {
    return undefined;
  }

  if (options !== undefined && options !== null && typeof options === "object") {
    if (
      typeof options.forceSystemPrompt === "string" &&
      options.forceSystemPrompt.trim().length > 0
    ) {
      options.forceSystemPrompt = appendBlock(options.forceSystemPrompt);
      return undefined;
    }
    options.appendSystemPrompt = appendBlock(options.appendSystemPrompt);
    return undefined;
  }

  if (typeof event.systemPrompt === "string") {
    return { systemPrompt: appendBlock(event.systemPrompt) };
  }

  return undefined;
}
