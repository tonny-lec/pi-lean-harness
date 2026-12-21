import { applyLeanGuidance } from "../src/guidance.ts";
import { inspectEditToolResult } from "../src/patch-guard.ts";
import { createStopGate } from "../src/stop-gate.ts";
import { inspectToolCall } from "../src/tool-guard.ts";
import type { PiExtensionAPI } from "../src/types.ts";

export default function leanHarnessExtension(pi: PiExtensionAPI): void {
  const stopGate = createStopGate();

  pi.on("before_agent_start", (event) => applyLeanGuidance(event));
  pi.on("tool_call", (event, ctx) => inspectToolCall(event, ctx));
  pi.on("tool_result", (event) => inspectEditToolResult(event));
  pi.on("agent_before_settle", (event, ctx) => stopGate.onBeforeSettle(event, ctx));
  pi.on("agent_settled", () => {
    stopGate.reset();
  });
  pi.on("session_start", () => {
    stopGate.reset();
  });
  pi.on("session_switch", () => {
    stopGate.reset();
  });
}
