import { createHash } from "node:crypto";
import type { SessionUser } from "./auth";
import { canCreateCard } from "./auth";
import {
  draftDataSchemas,
  type DraftData,
  type DraftType,
} from "./validation/editor-workspace";
import type {
  EditorDraftDto,
  EditorDraftSummary,
  EditorEvidence,
} from "./editor-workspace-types";
import {
  missingWorkspaceItem,
  workspaceArchiveBytes,
  WorkspaceError,
  workspaceConditionalFailure,
  workspaceGet,
  workspaceOperation,
  workspacePut,
  workspacePutWrite,
  workspaceQuery,
  workspaceSiteOwner,
  workspaceTable,
  workspaceTransact,
  workspaceVersionConflict,
  type WorkspaceRow,
  type WorkspaceWrites,
} from "./editor-workspace-store";

const draftPrefix = "draft#";
const revisionPrefix = (id: string) => "revision#" + id + "#";
const revisionKey = (id: string, revision: number) =>
  revisionPrefix(id) + String(revision).padStart(6, "0");
const deletedPrefix = "deleted#";
const storageKey = "quota#storage";
const authorBytes = 6 * 1024 * 1024;
const defaultSiteBytes = 8 * 1024 * 1024;
const activeDrafts = 30;
const singleRowLimit = 150_000;
const maxRevisions = 999_999;

type DraftHead = WorkspaceRow &
  EditorDraftSummary & { deletedAt?: string; creationFingerprint?: string };
type DraftRevision = WorkspaceRow & {
  revision: number;
  schemaVersion: 1;
  createdAt: string;
  data: DraftData;
  evidence: EditorEvidence[];
  gaps: string[];
  sourceRefs?: { cardId: string; versionId: string }[];
  byteCharge: number;
  provenance?: {
    skill: string;
    skillVersion: string;
    instructionVersion: string;
    model: string;
  };
};
type DeletedDraft = WorkspaceRow & {
  id: string;
  deletedAt: string;
  cleanupComplete: boolean;
};
type Storage = WorkspaceRow & { active?: number; bytes?: number };
type Operation = ReturnType<typeof workspaceOperation>;
type DraftCreationIntent = Pick<Operation, "key" | "fingerprint">;
type Proof = Pick<
  DraftRevision,
  "evidence" | "gaps" | "sourceRefs" | "provenance"
>;

function siteByteLimit() {
  const configured = Number(process.env.CAMPUS_EDITOR_WORKSPACE_SITE_BYTES);
  return Number.isSafeInteger(configured) &&
    configured >= authorBytes &&
    configured <= 32 * 1024 * 1024
    ? configured
    : defaultSiteBytes;
}
function storageCharge(
  ownerId: string,
  bytes: number,
  limit: number,
  create = false
): WorkspaceWrites[number] {
  return {
    Update: {
      TableName: workspaceTable,
      Key: { ownerId, key: storageKey },
      ConditionExpression:
        "(attribute_not_exists(#bytes) OR #bytes <= :available)" +
        (create
          ? " AND (attribute_not_exists(#active) OR #active < :limit)"
          : ""),
      UpdateExpression:
        "SET #bytes = if_not_exists(#bytes, :zero) + :bytes" +
        (create ? ", #active = if_not_exists(#active, :zero) + :one" : ""),
      ExpressionAttributeNames: {
        "#bytes": "bytes",
        ...(create && { "#active": "active" }),
      },
      ExpressionAttributeValues: {
        ":bytes": bytes,
        ":available": limit - bytes,
        ":zero": 0,
        ...(create && { ":limit": activeDrafts, ":one": 1 }),
      },
    },
  };
}
export function workspaceDurableCharges(
  ownerId: string,
  bytes: number
): WorkspaceWrites {
  if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > authorBytes)
    throw new WorkspaceError(
      413,
      "item_too_large",
      "Запись слишком большая для личного хранилища."
    );
  return [
    storageCharge(ownerId, bytes, authorBytes),
    storageCharge(workspaceSiteOwner, bytes, siteByteLimit()),
  ];
}
function storageRelease(
  ownerId: string,
  field: "active" | "bytes",
  amount: number
): WorkspaceWrites[number] {
  return {
    Update: {
      TableName: workspaceTable,
      Key: { ownerId, key: storageKey },
      ConditionExpression: "#field >= :amount",
      UpdateExpression: "SET #field = #field - :amount",
      ExpressionAttributeNames: { "#field": field },
      ExpressionAttributeValues: { ":amount": amount },
    },
  };
}
export async function checkWorkspaceStorageAvailable(
  ownerId: string,
  bytes: number,
  create = false
) {
  const [user, site] = await Promise.all([
    workspaceGet<Storage>(ownerId, storageKey),
    workspaceGet<Storage>(workspaceSiteOwner, storageKey),
  ]);
  if (
    bytes + (user?.bytes ?? 0) > authorBytes ||
    (create && (user?.active ?? 0) >= activeDrafts) ||
    bytes + (site?.bytes ?? 0) > siteByteLimit()
  ) {
    throw new WorkspaceError(
      429,
      "storage_quota",
      "Достигнут лимит хранения личных материалов."
    );
  }
}

function summary({
  id,
  type,
  title,
  revision,
  createdAt,
  updatedAt,
}: DraftHead): EditorDraftSummary {
  return { id, type, title, revision, createdAt, updatedAt };
}
function writableUser(user: SessionUser, type: DraftType) {
  if (
    user.role === "guest" ||
    (type === "knowledge_candidate" && !canCreateCard(user))
  )
    throw new WorkspaceError(
      403,
      "forbidden",
      "Недостаточно прав для этого действия."
    );
}
async function visibleHead(ownerId: string, id: string) {
  const row = await workspaceGet<DraftHead>(ownerId, draftPrefix + id);
  if (!row || row.deletedAt) throw missingWorkspaceItem();
  return row;
}
export async function replayWorkspaceDraft(
  user: SessionUser,
  operation: Operation
) {
  const prior = await operation.read<EditorDraftSummary>();
  if (prior) writableUser(user, (await visibleHead(user.id, prior.id)).type);
  return prior;
}

function draftIdForIntent(ownerId: string, intent: DraftCreationIntent) {
  const hex = createHash("sha256")
    .update(JSON.stringify([ownerId, intent.key]))
    .digest("hex");
  return `media-${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export async function replayWorkspaceDraftCreation(
  user: SessionUser,
  operation: Operation,
  intent: DraftCreationIntent = operation
) {
  const request = await replayWorkspaceDraft(user, operation);
  if (request) return request;
  const id = draftIdForIntent(user.id, intent);
  const head = await workspaceGet<DraftHead>(user.id, draftPrefix + id);
  if (!head) return null;
  if (head.deletedAt) throw missingWorkspaceItem();
  writableUser(user, head.type);
  if (head.creationFingerprint !== intent.fingerprint)
    throw new WorkspaceError(
      409,
      "idempotency_conflict",
      "Этот ключ уже использован для другого запроса."
    );
  const first = await workspaceGet<DraftRevision>(user.id, revisionKey(id, 1));
  if (!first) throw missingWorkspaceItem();
  await visibleHead(user.id, id);
  const prior = {
    ...summary(head),
    title: first.data.title,
    revision: 1,
    updatedAt: head.createdAt,
  };
  // Bind each retry key to the original response even if the temporary receipt was lost.
  try {
    await workspaceTransact([operation.write(prior)]);
  } catch (error) {
    if (!workspaceConditionalFailure(error)) throw error;
    const raced = await replayWorkspaceDraft(user, operation);
    if (raced?.id !== prior.id) throw workspaceVersionConflict();
  }
  return prior;
}
function versionedHead(
  row: DraftHead,
  expected: number
): WorkspaceWrites[number] {
  const { Put } = workspacePutWrite(row);
  return {
    Put: {
      ...Put,
      Item: Put!.Item,
      TableName: workspaceTable,
      ConditionExpression:
        "#revision = :revision AND attribute_not_exists(deletedAt)",
      ExpressionAttributeNames: { "#revision": "revision" },
      ExpressionAttributeValues: { ":revision": expected },
    },
  };
}

export async function listWorkspaceDrafts(user: SessionUser, cursor?: string) {
  const { items, cursor: next } = await workspaceQuery<DraftHead>(
    user.id,
    draftPrefix,
    { cursor, limit: 30 }
  );
  return {
    items: items
      .filter(
        (item) =>
          !item.deletedAt &&
          (item.type !== "knowledge_candidate" || canCreateCard(user))
      )
      .map(summary)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    cursor: next,
  };
}

export async function getWorkspaceDraft(
  user: SessionUser,
  id: string,
  revision?: number,
  historyCursor?: string
) {
  const head = await visibleHead(user.id, id);
  if (head.type === "knowledge_candidate" && !canCreateCard(user))
    throw missingWorkspaceItem();
  const [row, history] = await Promise.all([
    workspaceGet<DraftRevision>(
      user.id,
      revisionKey(id, revision ?? head.revision)
    ),
    workspaceQuery<DraftRevision>(user.id, revisionPrefix(id), {
      limit: 40,
      cursor: historyCursor,
      reverse: true,
    }),
  ]);
  if (!row) throw missingWorkspaceItem();
  // Verify the live head again after fetching history. No history route bypasses the tombstone.
  await visibleHead(user.id, id);
  return {
    ...summary(head),
    title: row.data.title,
    revision: row.revision,
    data: row.data,
    evidence: row.evidence,
    gaps: row.gaps,
    sourceStatus: row.evidence.length ? "current" : "none",
    history: history.items.map((item) => ({
      revision: item.revision,
      createdAt: item.createdAt,
    })),
    historyCursor: history.cursor,
    sourceRefs: row.sourceRefs ?? [],
  } satisfies EditorDraftDto & { sourceRefs: unknown };
}

export async function getOwnWorkingMaterial(
  user: SessionUser,
  ref: { draftId: string; revision: number }
) {
  const head = await visibleHead(user.id, ref.draftId);
  if (head.revision !== ref.revision) throw workspaceVersionConflict();
  writableUser(user, head.type);
  const row = await workspaceGet<DraftRevision>(
    user.id,
    revisionKey(ref.draftId, ref.revision)
  );
  if (!row) throw missingWorkspaceItem();
  if ((await visibleHead(user.id, ref.draftId)).revision !== ref.revision)
    throw workspaceVersionConflict();
  return { type: head.type, data: row.data };
}

export function guardOwnWorkingMaterial(
  user: SessionUser,
  ref: { draftId: string; revision: number }
): WorkspaceWrites[number] {
  return {
    ConditionCheck: {
      TableName: workspaceTable,
      Key: { ownerId: user.id, key: draftPrefix + ref.draftId },
      ConditionExpression:
        "#revision = :revision AND attribute_not_exists(deletedAt)",
      ExpressionAttributeNames: { "#revision": "revision" },
      ExpressionAttributeValues: { ":revision": ref.revision },
    },
  };
}

function makeRevision(
  head: DraftHead,
  data: DraftData,
  proof: Proof
): DraftRevision {
  const base = {
    ownerId: head.ownerId,
    key: revisionKey(head.id, head.revision),
    revision: head.revision,
    createdAt: head.updatedAt,
    schemaVersion: 1 as const,
    data,
    evidence: proof.evidence,
    gaps: proof.gaps,
    ...(proof.sourceRefs?.length && { sourceRefs: proof.sourceRefs }),
    ...(proof.provenance && { provenance: proof.provenance }),
  };
  if (Buffer.byteLength(JSON.stringify(base)) > singleRowLimit)
    throw new WorkspaceError(
      413,
      "draft_too_large",
      "Личный материал слишком большой."
    );
  return {
    ...base,
    byteCharge: workspaceArchiveBytes({ ...base, byteCharge: singleRowLimit }),
  };
}

export async function createWorkspaceDraft(
  user: SessionUser,
  input: { type: DraftType; data: DraftData },
  operation: Operation,
  {
    proof = { evidence: [], gaps: [] },
    guardedWrites = [],
    intent = operation,
  }: {
    proof?: Proof;
    guardedWrites?: WorkspaceWrites;
    intent?: DraftCreationIntent;
  } = {}
) {
  writableUser(user, input.type);
  const prior = await replayWorkspaceDraftCreation(user, operation, intent);
  if (prior) return prior;
  const id = draftIdForIntent(user.id, intent);
  const now = new Date().toISOString();
  const head: DraftHead = {
    ownerId: user.id,
    key: draftPrefix + id,
    id,
    creationFingerprint: intent.fingerprint,
    type: input.type,
    title: input.data.title,
    revision: 1,
    createdAt: now,
    updatedAt: now,
  };
  const row = makeRevision(head, input.data, proof);
  // Reserve the deletion marker while creation can still be refused for quota.
  const bytes = workspaceArchiveBytes(head) * 2 + row.byteCharge + 1_024;
  const output = summary(head);
  try {
    await workspaceTransact([
      workspacePutWrite(head, { ifAbsent: true }),
      workspacePutWrite(row, { ifAbsent: true }),
      operation.write(output),
      storageCharge(user.id, bytes, authorBytes, true),
      storageCharge(workspaceSiteOwner, bytes, siteByteLimit()),
      ...guardedWrites,
    ]);
    return output;
  } catch (error) {
    if (!workspaceConditionalFailure(error)) throw error;
    const raced = await replayWorkspaceDraftCreation(user, operation, intent);
    if (raced) return raced;
    await checkWorkspaceStorageAvailable(user.id, bytes, true);
    throw workspaceVersionConflict();
  }
}

export async function updateWorkspaceDraft(
  user: SessionUser,
  id: string,
  input: { revision: number; data: unknown },
  operation: Operation,
  options: { proof?: Proof; guardedWrites?: WorkspaceWrites } = {}
) {
  const head = await visibleHead(user.id, id);
  writableUser(user, head.type);
  const prior = await operation.read<EditorDraftSummary>();
  if (prior) return prior;
  if (head.revision !== input.revision || head.revision >= maxRevisions)
    throw workspaceVersionConflict();
  const parsed = draftDataSchemas[head.type].safeParse(input.data);
  if (!parsed.success)
    throw new WorkspaceError(
      400,
      "invalid_body",
      "Проверьте поля и формат материала."
    );
  const old = await workspaceGet<DraftRevision>(
    user.id,
    revisionKey(id, head.revision)
  );
  if (!old) throw missingWorkspaceItem();
  const changed = JSON.stringify(parsed.data) !== JSON.stringify(old.data);
  const proof =
    options.proof ??
    (changed
      ? { evidence: [], gaps: old.gaps, sourceRefs: old.sourceRefs }
      : old);
  const updated = {
    ...head,
    title: parsed.data.title,
    updatedAt: new Date().toISOString(),
    revision: head.revision + 1,
  };
  const row = makeRevision(updated, parsed.data, proof);
  const bytes =
    row.byteCharge +
    Math.max(0, workspaceArchiveBytes(updated) - workspaceArchiveBytes(head));
  const output = summary(updated);
  try {
    await workspaceTransact([
      versionedHead(updated, head.revision),
      workspacePutWrite(row, { ifAbsent: true }),
      operation.write(output),
      storageCharge(user.id, bytes, authorBytes),
      storageCharge(workspaceSiteOwner, bytes, siteByteLimit()),
      ...(options.guardedWrites ?? []),
    ]);
    return output;
  } catch (error) {
    if (!workspaceConditionalFailure(error)) throw error;
    const raced = await operation.read<EditorDraftSummary>();
    if (raced) {
      await visibleHead(user.id, id);
      return raced;
    }
    await checkWorkspaceStorageAvailable(user.id, bytes);
    throw workspaceVersionConflict();
  }
}

export async function deleteWorkspaceDraft(
  user: SessionUser,
  id: string,
  revision: number,
  operation: Operation
) {
  const prior = await operation.read<{ deleted: true }>();
  if (prior) return prior;
  const head = await visibleHead(user.id, id);
  if (head.revision !== revision) throw workspaceVersionConflict();
  const deletedAt = new Date().toISOString();
  const tombstone: DeletedDraft = {
    ownerId: user.id,
    key: deletedPrefix + id,
    id,
    deletedAt,
    cleanupComplete: false,
  };
  const output = { deleted: true as const };
  try {
    await workspaceTransact([
      versionedHead({ ...head, title: "", deletedAt }, revision),
      workspacePutWrite(tombstone, { ifAbsent: true }),
      operation.write(output),
      storageRelease(user.id, "active", 1),
    ]);
    return output;
  } catch (error) {
    if (!workspaceConditionalFailure(error)) throw error;
    const raced = await operation.read<typeof output>();
    if (raced) return raced;
    throw workspaceVersionConflict();
  }
}

export async function cleanupWorkspaceDeletion(ownerId: string, id: string) {
  const deletion = await workspaceGet<DeletedDraft>(
    ownerId,
    deletedPrefix + id
  );
  if (!deletion || deletion.cleanupComplete) return;
  const { items } = await workspaceQuery<DraftRevision>(
    ownerId,
    revisionPrefix(id),
    { limit: 20 }
  );
  if (!items.length) {
    await workspacePut({ ...deletion, cleanupComplete: true });
    return;
  }
  const bytes = items.reduce((total, item) => total + item.byteCharge, 0);
  try {
    await workspaceTransact([
      ...items.map(({ key, byteCharge }) => ({
        Delete: {
          TableName: workspaceTable,
          Key: { ownerId, key },
          ConditionExpression: "byteCharge = :charge",
          ExpressionAttributeValues: { ":charge": byteCharge },
        },
      })),
      storageRelease(ownerId, "bytes", bytes),
      storageRelease(workspaceSiteOwner, "bytes", bytes),
    ]);
  } catch (error) {
    if (!workspaceConditionalFailure(error)) throw error;
  }
}

export async function sweepWorkspaceDeletions(ownerId: string) {
  let cursor: string | undefined;
  // Each account can resume cleanup even if a process stopped after marking a tombstone.
  for (let page = 0; page < 4; page++) {
    const result = await workspaceQuery<DeletedDraft>(ownerId, deletedPrefix, {
      limit: 30,
      cursor,
    });
    const first = result.items.find((item) => !item.cleanupComplete);
    if (first) {
      await cleanupWorkspaceDeletion(ownerId, first.id);
      return;
    }
    cursor = result.cursor;
    if (!cursor) return;
  }
}
