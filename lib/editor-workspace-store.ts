import { createHash } from "node:crypto";
import {
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  type TransactWriteCommandInput,
} from "@aws-sdk/lib-dynamodb";
import { docClient } from "./db";
import { TableName } from "./schema";

export const workspaceSiteOwner = "!editor-workspace";
export const workspaceTable = TableName.EDITOR_WORKSPACE;
const receiptSeconds = 48 * 60 * 60;
export type WorkspaceRow = { ownerId: string; key: string; expiresAt?: number };
export type WorkspaceWrites = NonNullable<
  TransactWriteCommandInput["TransactItems"]
>;
export class WorkspaceError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly activeRunId?: string
  ) {
    super(message);
  }
}
export const missingWorkspaceItem = () =>
  new WorkspaceError(404, "not_found", "Материал недоступен.");
export const workspaceVersionConflict = () =>
  new WorkspaceError(
    409,
    "version_changed",
    "Версия изменилась. Откройте актуальный материал."
  );

export const epochSeconds = (now = Date.now()) => Math.floor(now / 1_000);
export function ttlSeconds(seconds: number, now = Date.now()) {
  return epochSeconds(now) + seconds;
}
function clean<T>(object: T): T {
  return JSON.parse(JSON.stringify(object)) as T;
}
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

export async function workspaceGet<T extends WorkspaceRow>(
  ownerId: string,
  key: string,
  now = Date.now()
): Promise<T | null> {
  const { Item } = await docClient.send(
    new GetCommand({
      TableName: workspaceTable,
      Key: { ownerId, key },
      ConsistentRead: true,
    })
  );
  if (
    !Item ||
    (typeof Item.expiresAt === "number" && Item.expiresAt <= epochSeconds(now))
  )
    return null;
  return Item as T;
}

function cursorKey(
  ownerId: string,
  prefix: string,
  cursor: string | undefined
) {
  if (!cursor) return undefined;
  try {
    if (cursor.length > 700 || !/^[\w-]+$/u.test(cursor)) throw new Error();
    const [scope, key] = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8")
    ) as [unknown, unknown];
    if (
      scope !== hash(ownerId + "\0" + prefix) ||
      typeof key !== "string" ||
      !key.startsWith(prefix) ||
      key.length > 220
    )
      throw new Error();
    return { ownerId, key };
  } catch {
    throw new WorkspaceError(
      400,
      "invalid_cursor",
      "Неверная страница списка."
    );
  }
}

export async function workspaceQuery<T extends WorkspaceRow>(
  ownerId: string,
  prefix: string,
  {
    cursor,
    limit = 30,
    reverse = false,
  }: { cursor?: string; limit?: number; reverse?: boolean } = {}
) {
  const { Items, LastEvaluatedKey } = await docClient.send(
    new QueryCommand({
      TableName: workspaceTable,
      ConsistentRead: true,
      KeyConditionExpression: "ownerId = :owner AND begins_with(#key, :prefix)",
      ExpressionAttributeNames: { "#key": "key" },
      ExpressionAttributeValues: { ":owner": ownerId, ":prefix": prefix },
      ExclusiveStartKey: cursorKey(ownerId, prefix, cursor),
      Limit: limit,
      ScanIndexForward: !reverse,
    })
  );
  const items = (Items ?? []).filter(
    ({ expiresAt }) =>
      typeof expiresAt !== "number" || expiresAt > epochSeconds()
  ) as T[];
  const next =
    LastEvaluatedKey &&
    Buffer.from(
      JSON.stringify([hash(ownerId + "\0" + prefix), LastEvaluatedKey.key])
    ).toString("base64url");
  return { items, cursor: next };
}

export function workspacePutWrite<T extends WorkspaceRow>(
  row: T,
  options: { ifAbsent?: boolean } = {}
): WorkspaceWrites[number] {
  return {
    Put: {
      TableName: workspaceTable,
      Item: clean(row),
      ...(options.ifAbsent && {
        ConditionExpression: "attribute_not_exists(ownerId)",
      }),
    },
  };
}

export async function workspacePut<T extends WorkspaceRow>(
  row: T,
  options?: { ifAbsent?: boolean }
) {
  const { Put } = workspacePutWrite(row, options);
  if (!Put) throw new Error("Missing editor workspace write");
  await docClient.send(new PutCommand(Put));
}

export async function workspaceTransact(writes: WorkspaceWrites) {
  await docClient.send(new TransactWriteCommand({ TransactItems: writes }));
}
export function workspaceConditionalFailure(error: unknown) {
  return (
    error instanceof Error &&
    (error.name === "TransactionCanceledException" ||
      error.name === "TransactionConflictException" ||
      error.name === "ConditionalCheckFailedException")
  );
}

type Receipt<T> = WorkspaceRow & { fingerprint: string; result: T };
function normalized(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalized);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, member]) => [key, normalized(member)])
    );
  return value;
}

export function workspaceOperation(
  ownerId: string,
  scope: string,
  request: { idempotencyKey: string },
  now = Date.now()
) {
  const key = "op#" + hash(request.idempotencyKey);
  const fingerprint = hash(JSON.stringify(normalized({ scope, request })));
  return workspaceReceipt(ownerId, key, fingerprint, now);
}

export function workspaceRunDraftIntent(runId: string, runRevision: number) {
  const fingerprint = hash(JSON.stringify([runId, runRevision]));
  // The key namespace cannot overlap with a caller-provided HTTP idempotency key.
  return { key: "op#run-draft#" + fingerprint, fingerprint };
}

function workspaceReceipt(
  ownerId: string,
  key: string,
  fingerprint: string,
  now: number
) {
  return {
    key,
    fingerprint,
    async read<T>() {
      const row = await workspaceGet<Receipt<T>>(ownerId, key, now);
      if (!row) return null;
      if (row.fingerprint !== fingerprint)
        throw new WorkspaceError(
          409,
          "idempotency_conflict",
          "Этот ключ уже использован для другого запроса."
        );
      return row.result;
    },
    write<T>(result: T): WorkspaceWrites[number] {
      const row: Receipt<T> = {
        ownerId,
        key,
        fingerprint,
        result,
        expiresAt: ttlSeconds(receiptSeconds, now),
      };
      return {
        Put: {
          TableName: workspaceTable,
          Item: clean(row),
          ConditionExpression:
            "attribute_not_exists(ownerId) OR expiresAt <= :now",
          ExpressionAttributeValues: { ":now": epochSeconds(now) },
        },
      };
    },
  };
}

export function workspaceArchiveBytes<T extends WorkspaceRow>(row: T) {
  let values = 0;
  const json = JSON.stringify(row, (_key, value: unknown) => {
    values++;
    return value;
  });
  return Math.max(1_024, Buffer.byteLength(json) + 32 * values);
}
