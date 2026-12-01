import { z } from "zod";
import { parseTokenUsage } from "./yandex-ai";
import type { AgentSkill } from "./validation/editor-workspace";

export const editorModel = "aliceai-llm-flash";
export const strongerEditorModel = "aliceai-llm";
export type EditorModel = typeof editorModel | typeof strongerEditorModel;
const strongerSkills = new Set<AgentSkill>(["article", "speech", "explain"]);
export function editorFinalModel(
  skill: AgentSkill,
  configuredSkills = process.env.CAMPUS_EDITOR_AGENT_STRONG_SKILLS
): EditorModel {
  return strongerSkills.has(skill) &&
    configuredSkills?.split(",").some((item) => item.trim() === skill)
    ? strongerEditorModel
    : editorModel;
}
export const maxEditorOutputTokens = 2_000;
const yandexChatUrl = "https://ai.api.cloud.yandex.net/v1/chat/completions";

export type EditorToolCall = {
  id: string;
  name: string;
  args: Record<string, unknown>;
};
export type EditorToolDefinition = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};
type AssistantToolMessage = {
  role: "assistant";
  tool_calls: {
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }[];
};
export type EditorModelMessage =
  | { role: "system" | "user"; content: string }
  | { role: "tool"; tool_call_id: string; content: string }
  | AssistantToolMessage;
export type EditorTokenUsage = NonNullable<ReturnType<typeof parseTokenUsage>>;
export type EditorModelReply = (
  | { kind: "tools"; calls: EditorToolCall[] }
  | { kind: "result"; data: unknown }
) & { usage: EditorTokenUsage | null };
export type EditorModelTransport = (
  messages: EditorModelMessage[],
  tools: EditorToolDefinition[],
  signal: AbortSignal,
  model: EditorModel
) => Promise<EditorModelReply>;

export class EditorModelError extends Error {
  constructor(
    readonly code:
      | "model_unavailable"
      | "model_busy"
      | "model_invalid"
      | "model_interrupted",
    readonly retryAt?: number
  ) {
    super(code);
  }
}
const toolCallSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9._:-]{1,160}$/u),
  type: z.literal("function"),
  function: z.object({
    name: z.string().regex(/^[a-z_]{1,40}$/u),
    arguments: z.string().max(6_000),
  }),
});
const replySchema = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string(),
        message: z.object({
          refusal: z.unknown().optional(),
          content: z.unknown().optional(),
          tool_calls: z.unknown().optional(),
        }),
      })
    )
    .length(1),
  usage: z
    .object({
      prompt_tokens: z.unknown().optional(),
      completion_tokens: z.unknown().optional(),
    })
    .nullish(),
});
function safeModelJson(input: string) {
  try {
    return JSON.parse(input) as unknown;
  } catch {
    throw new EditorModelError("model_invalid");
  }
}
export function parseEditorChatReply(value: unknown): EditorModelReply {
  const response = replySchema.safeParse(value);
  if (!response.success) throw new EditorModelError("model_invalid");
  const { finish_reason, message } = response.data.choices[0];
  const usage = parseTokenUsage(
    response.data.usage?.prompt_tokens,
    response.data.usage?.completion_tokens
  );
  if (message.refusal) throw new EditorModelError("model_invalid");
  if (finish_reason === "tool_calls") {
    const parsed = z
      .array(toolCallSchema)
      .min(1)
      .max(6)
      .safeParse(message.tool_calls);
    if (
      !parsed.success ||
      new Set(parsed.data.map(({ id }) => id)).size !== parsed.data.length
    )
      throw new EditorModelError("model_invalid");
    return {
      kind: "tools",
      calls: parsed.data.map(({ id, function: { name, arguments: args } }) => {
        const object = z
          .record(z.string(), z.unknown())
          .safeParse(safeModelJson(args));
        if (!object.success) throw new EditorModelError("model_invalid");
        return { id, name, args: object.data };
      }),
      usage,
    };
  }
  if (
    finish_reason !== "stop" ||
    (message.tool_calls != null &&
      (!Array.isArray(message.tool_calls) || message.tool_calls.length > 0)) ||
    typeof message.content !== "string" ||
    message.content.length > 35_000
  )
    throw new EditorModelError("model_invalid");
  const json = message.content
    .trim()
    .replace(/^```(?:json)?\s*/iu, "")
    .replace(/\s*```$/u, "");
  return { kind: "result", data: safeModelJson(json), usage };
}

export function editorTransportConfigured() {
  return Boolean(
    process.env.YANDEX_AI_STUDIO_API_KEY &&
    process.env.YANDEX_AI_STUDIO_FOLDER_ID
  );
}

function retryTime(header: string | null, now = Date.now()) {
  const value =
    header && /^\d+$/.test(header)
      ? now + Number(header) * 1_000
      : Date.parse(header ?? "");
  return Number.isFinite(value)
    ? Math.min(now + 24 * 60 * 60 * 1_000, Math.max(now, value))
    : now + 2_000;
}

export const callEditorYandex: EditorModelTransport = async (
  messages,
  tools,
  signal,
  model
) => {
  const folderId = process.env.YANDEX_AI_STUDIO_FOLDER_ID;
  const apiKey = process.env.YANDEX_AI_STUDIO_API_KEY;
  if (!folderId || !apiKey) throw new EditorModelError("model_unavailable");
  let response: Response;
  try {
    response = await fetch(yandexChatUrl, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      headers: {
        Authorization: "Api-Key " + apiKey,
        "Content-Type": "application/json",
        "x-data-logging-enabled": "false",
      },
      body: JSON.stringify({
        model: "gpt://" + folderId + "/" + model,
        messages,
        temperature: 0.1,
        stream: false,
        store: false,
        parallel_tool_calls: false,
        max_completion_tokens: maxEditorOutputTokens,
        ...(tools.length
          ? { tools, tool_choice: "auto" }
          : { tool_choice: "none", response_format: { type: "json_object" } }),
      }),
      signal,
    });
  } catch {
    throw new EditorModelError(
      signal.aborted ? "model_interrupted" : "model_unavailable"
    );
  }
  if (response.status === 429 || response.status >= 500) {
    const retryAt = retryTime(response.headers.get("retry-after"));
    throw new EditorModelError(
      response.status === 429 ? "model_busy" : "model_unavailable",
      retryAt
    );
  }
  if (!response.ok) throw new EditorModelError("model_unavailable");
  return parseEditorChatReply(await response.json().catch(() => null));
};
