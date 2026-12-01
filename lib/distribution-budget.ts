import type { TransactWriteCommandInput } from "@aws-sdk/lib-dynamodb";
import {
  workspaceConditionalFailure,
  workspaceSiteOwner,
  workspaceTable,
  workspaceTransact,
} from "./editor-workspace-store";

type Update = NonNullable<TransactWriteCommandInput["TransactItems"]>[number];

const inProgress = new Set<string>();
const sitesAtOnce = 3;
const dailyPerPerson = 12;
const dailyPerSite = 100;

function charge(
  ownerId: string,
  key: string,
  expiresAt: number,
  limit: number
): Update {
  return {
    Update: {
      TableName: workspaceTable,
      Key: { ownerId, key },
      UpdateExpression: "SET expiresAt = :expires ADD #count :one",
      ConditionExpression: "attribute_not_exists(#count) OR #count < :limit",
      ExpressionAttributeNames: { "#count": "count" },
      ExpressionAttributeValues: {
        ":one": 1,
        ":limit": limit,
        ":expires": expiresAt,
      },
    },
  };
}

export class DistributionBudgetError extends Error {
  constructor(readonly state: "busy" | "quota" | "unavailable") {
    super(state);
  }
}

export async function withDistributionBudget<T>(
  ownerId: string,
  signal: AbortSignal,
  task: () => Promise<T>,
  category: "check" | "explain" = "check"
) {
  if (inProgress.has(ownerId) || inProgress.size >= sitesAtOnce)
    throw new DistributionBudgetError("busy");
  inProgress.add(ownerId);
  try {
    signal.throwIfAborted();
    const now = new Date();
    const key = `op#distribution-${category}-` + now.toISOString().slice(0, 10);
    const expiresAt = Math.floor(now.getTime() / 1000) + 2 * 24 * 60 * 60;
    try {
      await workspaceTransact([
        charge(
          ownerId,
          key,
          expiresAt,
          category === "explain" ? 4 : dailyPerPerson
        ),
        charge(
          workspaceSiteOwner,
          key,
          expiresAt,
          category === "explain" ? 30 : dailyPerSite
        ),
      ]);
    } catch (error) {
      throw new DistributionBudgetError(
        workspaceConditionalFailure(error) ? "quota" : "unavailable"
      );
    }
    signal.throwIfAborted();
    return await task();
  } finally {
    inProgress.delete(ownerId);
  }
}
