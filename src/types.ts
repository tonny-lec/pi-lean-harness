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

export interface PiExtensionAPI {
  on(
    event: "before_agent_start",
    handler: (
      event: BeforeAgentStartEvent,
    ) => BeforeAgentStartResult | Promise<BeforeAgentStartResult>,
  ): void;
  on(
    event: "tool_result",
    handler: (
      event: ToolResultEvent,
    ) => ToolResultEventResult | undefined | Promise<ToolResultEventResult | undefined>,
  ): void;
}
