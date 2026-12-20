import type {
  BeforeAgentStartEvent,
  BeforeAgentStartResult,
} from "./types.ts";

export const LEAN_GUIDANCE_MARKER = "[pi-lean-harness]";

export const LEAN_GUIDANCE_BLOCK = [
  LEAN_GUIDANCE_MARKER,
  "- 変更は依頼範囲の最小限にとどめ、リポジトリの規約と必要なエラー処理を維持する。",
  "- 推測に基づく抽象化、1回しか使わないラッパー、依頼外のリファクタやファイル作成を行わない。",
  "- 明示依頼または回避不能な外部制約がない限り、型・Lint・テストの失敗を抑止ディレクティブで隠さない。",
  "- 完了と主張する前に関連チェックを実行し、未検証の項目があれば明示する。",
  "- 応答は簡潔にし、観測したツール出力を根拠とする。",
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

  if (options !== undefined && options !== null && typeof options === "object") {
    if (
      hasGuidanceMarker(options.appendSystemPrompt) ||
      hasGuidanceMarker(options.forceSystemPrompt)
    ) {
      return undefined;
    }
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

  if (hasGuidanceMarker(event.systemPrompt)) {
    return undefined;
  }

  if (typeof event.systemPrompt === "string") {
    return { systemPrompt: appendBlock(event.systemPrompt) };
  }

  return undefined;
}
