export interface TextContentBlock {
  readonly type: "text";
  readonly text: string;
}

export interface OtherContentBlock {
  readonly type: string;
  readonly [key: string]: unknown;
}

export type ContentBlock = TextContentBlock | OtherContentBlock;

export interface SystemPromptOptions {
  appendSystemPrompt?: string;
  forceSystemPrompt?: string;
  [key: string]: unknown;
}

export interface BeforeAgentStartEvent {
  readonly systemPrompt?: string;
  readonly systemPromptOptions?: SystemPromptOptions;
}

export type BeforeAgentStartResult =
  | { readonly systemPrompt?: string }
  | undefined;

export interface ToolResultEvent {
  readonly toolName: string;
  readonly input?: Readonly<Record<string, unknown>>;
  readonly content?: readonly ContentBlock[];
  readonly details?: unknown;
  readonly isError?: boolean;
  readonly structuredContent?: unknown;
}

export interface ToolResultEventResult {
  readonly content?: readonly ContentBlock[];
  readonly structuredContent?: unknown;
}

export interface ExtensionContext {
  readonly cwd?: string;
  readonly signal?: AbortSignal;
  readonly hasUI?: boolean;
}

export interface ToolCallEvent {
  readonly toolName: string;
  readonly toolCallId?: string;
  readonly input?: Record<string, unknown>;
}

export type ToolCallEventResult =
  | {
      readonly block: true;
      readonly reason: string;
      readonly terminate?: boolean;
    }
  | undefined;

export interface CustomMessageDraftEntry {
  readonly type: "custom_message";
  readonly customType: string;
  readonly content: string;
  readonly display: boolean;
}

export interface AgentBeforeSettleEvent {
  readonly entries: readonly unknown[];
  readonly continue?: boolean;
  readonly aborted?: boolean;
}

export type AgentBeforeSettleResult =
  | {
      readonly entries?: readonly unknown[];
      readonly continue?: boolean;
    }
  | undefined;

export interface AgentSettledEvent {
  readonly aborted?: boolean;
}

export interface PiExtensionAPI {
  on(
    event: "before_agent_start",
    handler: (
      event: BeforeAgentStartEvent,
      ctx?: ExtensionContext,
    ) => BeforeAgentStartResult | Promise<BeforeAgentStartResult>,
  ): void;
  on(
    event: "tool_call",
    handler: (
      event: ToolCallEvent,
      ctx?: ExtensionContext,
    ) => ToolCallEventResult | Promise<ToolCallEventResult>,
  ): void;
  on(
    event: "tool_result",
    handler: (
      event: ToolResultEvent,
      ctx?: ExtensionContext,
    ) => ToolResultEventResult | undefined | Promise<ToolResultEventResult | undefined>,
  ): void;
  on(
    event: "agent_before_settle",
    handler: (
      event: AgentBeforeSettleEvent,
      ctx?: ExtensionContext,
    ) => AgentBeforeSettleResult | Promise<AgentBeforeSettleResult>,
  ): void;
  on(
    event: "agent_settled",
    handler: (event: AgentSettledEvent, ctx?: ExtensionContext) => void | Promise<void>,
  ): void;
  on(
    event: "session_start" | "session_switch",
    handler: (event: unknown, ctx?: ExtensionContext) => void | Promise<void>,
  ): void;
}
