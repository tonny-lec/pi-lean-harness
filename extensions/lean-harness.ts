import { applyLeanGuidance } from "../src/guidance.ts";
import { inspectEditToolResult } from "../src/patch-guard.ts";
import type { PiExtensionAPI } from "../src/types.ts";

export default function leanHarnessExtension(pi: PiExtensionAPI): void {
  pi.on("before_agent_start", (event) => applyLeanGuidance(event));
  pi.on("tool_result", (event) => inspectEditToolResult(event));
}
