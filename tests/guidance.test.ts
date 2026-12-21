import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LEAN_GUIDANCE_BLOCK,
  LEAN_GUIDANCE_MARKER,
  applyLeanGuidance,
} from "../src/guidance.ts";
import type { BeforeAgentStartEvent } from "../src/types.ts";

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe("applyLeanGuidance", () => {
  it("stays within the ultra-thin character budget", () => {
    assert.ok(
      LEAN_GUIDANCE_BLOCK.length < 650,
      `expected < 650 chars, got ${LEAN_GUIDANCE_BLOCK.length}`,
    );
    assert.ok(LEAN_GUIDANCE_BLOCK.startsWith(LEAN_GUIDANCE_MARKER));
  });

  it("allows autonomous reversible execution and restricts confirmation to irreversible actions", () => {
    assert.match(LEAN_GUIDANCE_BLOCK, /可逆操作は先回り確認で止まらず自律実行/);
    assert.match(LEAN_GUIDANCE_BLOCK, /不可逆操作/);
    assert.match(LEAN_GUIDANCE_BLOCK, /明示指示済みの操作は再確認しない/);
  });

  it("sets appendSystemPrompt when initially empty", () => {
    const event: BeforeAgentStartEvent = {
      systemPromptOptions: {},
    };
    const result = applyLeanGuidance(event);
    assert.equal(result, undefined);
    assert.equal(event.systemPromptOptions?.appendSystemPrompt, LEAN_GUIDANCE_BLOCK);
  });

  it("appends to non-empty appendSystemPrompt with blank-line separation", () => {
    const event: BeforeAgentStartEvent = {
      systemPromptOptions: {
        appendSystemPrompt: "Existing user guidance.  \n",
      },
    };
    const result = applyLeanGuidance(event);
    assert.equal(result, undefined);
    assert.equal(
      event.systemPromptOptions?.appendSystemPrompt,
      `Existing user guidance.\n\n${LEAN_GUIDANCE_BLOCK}`,
    );
  });

  it("is idempotent across repeated calls on appendSystemPrompt", () => {
    const event: BeforeAgentStartEvent = {
      systemPromptOptions: {
        appendSystemPrompt: "User rule",
      },
    };
    applyLeanGuidance(event);
    applyLeanGuidance(event);
    applyLeanGuidance(event);
    const value = event.systemPromptOptions?.appendSystemPrompt ?? "";
    assert.equal(countOccurrences(value, LEAN_GUIDANCE_MARKER), 1);
  });

  it("appends to forceSystemPrompt when set and remains idempotent", () => {
    const event: BeforeAgentStartEvent = {
      systemPromptOptions: {
        forceSystemPrompt: "Forced host prompt",
      },
    };
    const first = applyLeanGuidance(event);
    assert.equal(first, undefined);
    assert.equal(
      event.systemPromptOptions?.forceSystemPrompt,
      `Forced host prompt\n\n${LEAN_GUIDANCE_BLOCK}`,
    );
    assert.equal(event.systemPromptOptions?.appendSystemPrompt, undefined);

    const second = applyLeanGuidance(event);
    assert.equal(second, undefined);
    assert.equal(
      countOccurrences(event.systemPromptOptions?.forceSystemPrompt ?? "", LEAN_GUIDANCE_MARKER),
      1,
    );
  });

  it("falls back to returning systemPrompt when systemPromptOptions is absent", () => {
    const first = applyLeanGuidance({ systemPrompt: "Base system prompt" });
    assert.deepEqual(first, {
      systemPrompt: `Base system prompt\n\n${LEAN_GUIDANCE_BLOCK}`,
    });

    const second = applyLeanGuidance({ systemPrompt: first?.systemPrompt });
    assert.equal(second, undefined);
  });

  it("returns block cleanly for empty fallback systemPrompt", () => {
    const result = applyLeanGuidance({ systemPrompt: "   " });
    assert.deepEqual(result, { systemPrompt: LEAN_GUIDANCE_BLOCK });
  });

  it("does not touch lazy event.systemPrompt getter when systemPromptOptions is provided", () => {
    let getterCalled = false;
    const event: BeforeAgentStartEvent = {
      systemPromptOptions: { appendSystemPrompt: "Base" },
      get systemPrompt() {
        getterCalled = true;
        throw new Error("getter should not be accessed when systemPromptOptions exists");
      },
    };
    const result = applyLeanGuidance(event);
    assert.equal(result, undefined);
    assert.equal(getterCalled, false);
    assert.equal(event.systemPromptOptions?.appendSystemPrompt, `Base\n\n${LEAN_GUIDANCE_BLOCK}`);
  });

  it("returns undefined when neither systemPromptOptions nor systemPrompt is present", () => {
    assert.equal(applyLeanGuidance({}), undefined);
  });
});
