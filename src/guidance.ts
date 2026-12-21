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
  "- 調査・編集・検証・作業ブランチでのコミット等の可逆操作は先回り確認で止まらず自律実行する。確認で止めるのは不可逆操作（デフォルトブランチ直操作・PR/MR マージ/クローズ・履歴書換え・未コミット変更破棄・本番破壊等）と仕様上の本質的な曖昧さのみ（1回に集約し、明示指示済みの操作は再確認しない）。",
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
