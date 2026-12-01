import type {
  EditorModelMessage,
  EditorTokenUsage,
  EditorToolDefinition,
} from "./editor-agent-transport";
import { maxEditorOutputTokens } from "./editor-agent-transport";
import type { EditorRunState } from "./editor-workspace-types";
import {
  epochSeconds,
  ttlSeconds,
  workspaceGet,
  workspaceSiteOwner,
  workspaceTable,
  type WorkspaceRow,
  type WorkspaceWrites,
  WorkspaceError,
} from "./editor-workspace-store";

export const editorRunSeconds = 24 * 60 * 60;
export const editorLeaseMs = 25_000;
export const editorStepMs = 19_000;
export const maxEditorActiveMs = 75_000;
const maxInputTokens = 12_000;
const maxCalls = 4;
const activeKey = "quota#active";
export const editorRunKey = (id: string) => "run#" + id;
type DailyUse = WorkspaceRow & { count: number };
type ActiveRun = WorkspaceRow & { runId: string };
type ActiveRunRecord = ActiveRun & { state: EditorRunState };

export const editorQuota = () =>
  new WorkspaceError(429, "run_quota", "Достигнут лимит запусков редактора.");
const dailyKey = (now: number) =>
  "quota#day#" + new Date(now).toISOString().slice(0, 10);

function dailyWrite(
  ownerId: string,
  limit: number,
  now: number
): WorkspaceWrites[number] {
  return {
    Update: {
      TableName: workspaceTable,
      Key: { ownerId, key: dailyKey(now) },
      ConditionExpression: "attribute_not_exists(#count) OR #count < :limit",
      UpdateExpression:
        "SET #count = if_not_exists(#count, :zero) + :one, expiresAt = :expires",
      ExpressionAttributeNames: { "#count": "count" },
      ExpressionAttributeValues: {
        ":limit": limit,
        ":zero": 0,
        ":one": 1,
        ":expires": ttlSeconds(2 * editorRunSeconds, now),
      },
    },
  };
}
export function lockEditorRun(
  ownerId: string,
  runId: string,
  expiresAt: number,
  now: number
): WorkspaceWrites[number] {
  return {
    Put: {
      TableName: workspaceTable,
      Item: { ownerId, key: activeKey, runId, expiresAt },
      ConditionExpression:
        "attribute_not_exists(ownerId) OR expiresAt <= :now OR runId = :run",
      ExpressionAttributeValues: { ":now": epochSeconds(now), ":run": runId },
    },
  };
}
export function editorStartBudget(
  ownerId: string,
  runId: string,
  expiresAt: number,
  now: number
): WorkspaceWrites {
  return [
    lockEditorRun(ownerId, runId, expiresAt, now),
    dailyWrite(ownerId, 10, now),
    dailyWrite(workspaceSiteOwner, 100, now),
  ];
}
export function unlockEditorRun(
  ownerId: string,
  runId: string
): WorkspaceWrites[number] {
  return {
    Delete: {
      TableName: workspaceTable,
      Key: { ownerId, key: activeKey },
      ConditionExpression: "runId = :run",
      ExpressionAttributeValues: { ":run": runId },
    },
  };
}
export async function editorStartFailure(
  ownerId: string,
  runId: string,
  now: number
) {
  const [active, user, site] = await Promise.all([
    workspaceGet<ActiveRun>(ownerId, activeKey, now),
    workspaceGet<DailyUse>(ownerId, dailyKey(now), now),
    workspaceGet<DailyUse>(workspaceSiteOwner, dailyKey(now), now),
  ]);
  if (active && active.runId !== runId) {
    const pinned = await workspaceGet<ActiveRunRecord>(
      ownerId,
      editorRunKey(active.runId),
      now
    );
    const activeRunId =
      pinned?.runId === active.runId &&
      (pinned.state === "pending" || pinned.state === "running")
        ? pinned.runId
        : undefined;
    throw new WorkspaceError(
      429,
      "run_active",
      "Завершите или отмените текущий запуск.",
      activeRunId
    );
  }
  if ((user?.count ?? 0) >= 10 || (site?.count ?? 0) >= 100)
    throw editorQuota();
}

export type EditorRunSpend = {
  calls: number;
  input: number;
  output: number;
  activeMs: number;
};
export function initialEditorSpend(): EditorRunSpend {
  return { calls: 0, input: 0, output: 0, activeMs: 0 };
}

export function reserveEditorStep(
  spend: EditorRunSpend,
  messages: EditorModelMessage[],
  tools: EditorToolDefinition[]
) {
  // Byte fallback is deliberately conservative for Cyrillic and arbitrary JSON.
  // Reserve role/framing overhead even when the provider omits token usage.
  const input =
    Buffer.byteLength(JSON.stringify({ messages, tools })) +
    160 +
    32 * messages.length;
  if (
    spend.activeMs >= maxEditorActiveMs ||
    spend.calls >= maxCalls ||
    spend.input + input > maxInputTokens
  )
    throw editorQuota();
  return {
    estimatedInput: input,
    spend: {
      ...spend,
      calls: spend.calls + 1,
      input: spend.input + input,
      output: spend.output + maxEditorOutputTokens,
    },
  };
}

export function settleEditorStep(
  reservation: ReturnType<typeof reserveEditorStep>,
  usage: EditorTokenUsage | null,
  elapsed: number
) {
  const { spend, estimatedInput } = reservation;
  const settled = {
    ...spend,
    activeMs: spend.activeMs + elapsed,
    input: usage
      ? spend.input - estimatedInput + usage.inputTokens
      : spend.input,
    output: usage
      ? spend.output - maxEditorOutputTokens + usage.outputTokens
      : spend.output,
  };
  return {
    spend: settled,
    overLimit:
      settled.input > maxInputTokens ||
      settled.output > maxCalls * maxEditorOutputTokens ||
      (usage?.outputTokens ?? 0) > maxEditorOutputTokens ||
      settled.activeMs > maxEditorActiveMs,
  };
}
