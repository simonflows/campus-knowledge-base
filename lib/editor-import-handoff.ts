import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { staffDirectory } from "./account-directory";
import {
  areCardOwnerIdsAssignable,
  canAssignCardOwner,
  canCreateOrganizationCard,
  cardRequestOwners,
  getUserOwnershipLabel,
  isCardOwner,
  resolveLegacyCardOwnerIds,
  roleLabels,
  type SessionUser,
} from "./auth";
import {
  assertImportPlacement,
  assertImportTargetPlacement,
  currentImportTarget,
  importCanRequest,
  listImportPlacements,
  requireImportAccess,
  roleAllowsImportCard,
} from "./editor-import-access";
import {
  checkWorkspaceStorageAvailable,
  getOwnWorkingMaterial,
  guardOwnWorkingMaterial,
  workspaceDurableCharges,
} from "./editor-workspace-drafts";
import {
  workspaceArchiveBytes,
  workspaceConditionalFailure,
  WorkspaceError,
  workspaceGet,
  workspacePutWrite,
  workspaceTransact,
  workspaceVersionConflict,
  type WorkspaceRow,
} from "./editor-workspace-store";
import {
  folderIds,
  getUniversityIdFromFolder,
  stakeholderApprovalRoles,
  type CardEditRequest,
} from "./knowledge";
import {
  createKnowledgeCard,
  getAllCardTypes,
  setKnowledgeCardModeration,
} from "./models";
import { StrategyWriteError } from "./strategy-server";
import { editRequestCreateSchema } from "./validation/access";
import {
  knowledgeCandidateSchema,
  mediaIdSchema,
  operationKeySchema,
  sourceRefSchema,
  workspaceVersionSchema,
  type KnowledgeCandidate,
} from "./validation/editor-workspace";
import {
  buildCustomFieldValuesSchema,
  canonicalKnowledgeFolder,
  knowledgeCardInputSchema,
} from "./validation/knowledge";

const requestBase = {
  draftId: mediaIdSchema,
  revision: workspaceVersionSchema,
  shareBasis: z.literal(true),
  idempotencyKey: operationKeySchema,
};
export const handoffImportSchema = z.discriminatedUnion("action", [
  z.strictObject({
    ...requestBase,
    action: z.literal("create"),
    card: z.record(z.string(), z.unknown()),
  }),
  z.strictObject({
    ...requestBase,
    action: z.literal("request_edit"),
    target: sourceRefSchema,
    message: editRequestCreateSchema.shape.message,
  }),
]);
type HandoffInput = z.infer<typeof handoffImportSchema>;
export type HandoffResult =
  | { action: "create"; cardId: string; status: "pending" }
  | { action: "request_edit"; cardId: string; editRequestId: string };
type HandoffReceipt = WorkspaceRow & {
  fingerprint: string;
  result: HandoffResult;
};

function hash(value: unknown): string {
  function sort(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(sort);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, sort(v)])
    );
  }
  return createHash("sha256")
    .update(JSON.stringify(sort(value)))
    .digest("hex");
}

const createIntentKey = (draftId: string) =>
  "handoff#intent#" + hash([draftId, "create"]);
const editIntentKey = (draftId: string, revision: number, cardId: string) =>
  "handoff#intent#" + hash([draftId, revision, "request_edit", cardId]);

export async function readImportHandoffReceipt(
  user: SessionUser,
  draft: { id: string; revision: number },
  data: KnowledgeCandidate
) {
  requireImportAccess(user);
  const key = data.match
    ? editIntentKey(draft.id, draft.revision, data.match.cardId)
    : createIntentKey(draft.id);
  return (await workspaceGet<HandoffReceipt>(user.id, key))?.result;
}

function formatBasis(data: KnowledgeCandidate, limit: number) {
  const quotes = [
    ...new Map(data.fields.map((field) => [field.excerptId, field])).values(),
  ];
  const digest = "Отпечаток SHA-256 исходного документа " + data.sha256 + ".";
  const quoteLimit = Math.min(
    1_200,
    Math.floor((limit - digest.length - 40) / quotes.length) - 80
  );
  if (quoteLimit < 25)
    throw new WorkspaceError(
      400,
      "basis_too_large",
      "Выберите меньше опор, чтобы передать их на сверку."
    );
  const names = {
    line: "Строка",
    paragraph: "Абзац",
    page: "Страница",
    cell: "Таблица",
  };
  const formatted = quotes.map(({ quote, locator }) => {
    const place =
      names[locator.type] +
      " " +
      locator.index +
      (locator.type === "cell"
        ? ", строка " + locator.row + ", столбец " + locator.column
        : "");
    const extract =
      quote.length <= quoteLimit
        ? quote
        : quote.slice(0, quoteLimit).trimEnd() + "…";
    return place + " · «" + extract + "»";
  });
  return [digest, ...formatted].join("\n");
}

async function prepareImportedCard(
  user: SessionUser,
  data: KnowledgeCandidate,
  rawCard: Record<string, unknown>
) {
  const scope =
    user.role === "rio" || user.role === "chkk" ? user.role : undefined;
  const parsed = knowledgeCardInputSchema.safeParse(
    user.role === "admin" ? rawCard : { ...rawCard, organizationScope: scope }
  );
  if (!parsed.success)
    throw new WorkspaceError(
      400,
      "invalid_card",
      parsed.error.issues[0]?.message ?? "Заполните обязательные поля карточки."
    );
  let card = parsed.data;
  const type =
    card.type === "custom" ? "custom:" + card.customTypeId : card.type;
  const types = await getAllCardTypes();
  const placementAllowed = listImportPlacements(user, types).some(
    (item) => item.cardType === type && item.folderId === card.folderId
  );
  if (
    !placementAllowed ||
    !roleAllowsImportCard(user, card.type) ||
    (card.organizationScope &&
      !canCreateOrganizationCard(card.organizationScope, card))
  )
    throw new WorkspaceError(
      403,
      "placement_forbidden",
      "Создание карточки в этой папке недоступно."
    );
  if (type !== data.cardType || card.folderId !== data.folderId)
    throw new WorkspaceError(
      409,
      "candidate_placement_changed",
      "Сначала сохраните в кандидате новый тип или папку."
    );
  if (user.role === "university_pr" || user.role === "university_owner") {
    if (!user.universityId)
      throw new WorkspaceError(
        403,
        "placement_forbidden",
        "Для аккаунта нужно назначить вуз."
      );
    if (
      (card.type === "project" &&
        (card.isJoint
          ? !card.participantUniversityIds.includes(user.universityId)
          : card.initiatorUniversityId !== user.universityId)) ||
      (getUniversityIdFromFolder(card.folderId) &&
        getUniversityIdFromFolder(card.folderId) !== user.universityId)
    )
      throw new WorkspaceError(
        403,
        "outside_scope",
        "Проверьте, что ваш вуз участвует в проекте."
      );
  }
  if (
    card.type === "project" &&
    card.folderId === folderIds.rioProjects &&
    user.role === "admin"
  )
    card = { ...card, organizationScope: "rio" };
  if (card.type === "custom") {
    const customTypeId = card.customTypeId;
    const definition = types.find(({ id }) => id === customTypeId);
    if (!definition)
      throw new WorkspaceError(409, "type_changed", "Тип карточки изменился.");
    const fields = buildCustomFieldValuesSchema(definition)
      .strict()
      .safeParse(card.customFields);
    if (!fields.success)
      throw new WorkspaceError(
        400,
        "invalid_card",
        "Заполните обязательные поля выбранного типа."
      );
    card = {
      ...card,
      customFields: fields.data,
      universityId:
        user.role === "admin" ? card.universityId : user.universityId,
      ...(definition.organizationScope === "chkk" && {
        organizationScope: "chkk" as const,
        universityId: undefined,
      }),
    };
  }
  if (canonicalKnowledgeFolder(card) !== data.folderId)
    throw new WorkspaceError(
      400,
      "invalid_placement",
      "Папка не соответствует выбранному типу и составу участников."
    );
  if (user.role === "admin") {
    const directory = await staffDirectory();
    const ownerIds =
      card.ownerIds ?? resolveLegacyCardOwnerIds(card, directory) ?? [];
    if (!areCardOwnerIdsAssignable(card, ownerIds, directory))
      throw new WorkspaceError(
        400,
        "invalid_owner",
        "Укажите владельца с доступом к этому разделу."
      );
    card = { ...card, ownerIds };
  } else if (user.role === "university_pr") {
    card = { ...card, ownerIds: [] };
  } else {
    card = {
      ...card,
      owners: isCardOwner(user, card.owners)
        ? card.owners
        : [getUserOwnershipLabel(user), ...card.owners],
      ownerIds: canAssignCardOwner(user, card) ? [user.id] : [],
    };
  }
  const basis = formatBasis(
    data,
    10_000 - card.referenceDescription.length - 40
  );
  return {
    ...card,
    referenceDescription:
      card.referenceDescription + "\n\nВыдержки из материала импорта\n" + basis,
  };
}

export async function handoffImportCandidate(
  user: SessionUser,
  input: HandoffInput
): Promise<HandoffResult> {
  requireImportAccess(user);
  const request = handoffImportSchema.safeParse(input);
  if (!request.success)
    throw new WorkspaceError(
      400,
      "invalid_body",
      "Проверьте данные для согласования."
    );
  const { idempotencyKey, ...intent } = request.data;
  const fingerprint = hash(intent);
  const readReceipt = async (key: string) => {
    const prior = await workspaceGet<HandoffReceipt>(user.id, key);
    if (prior && prior.fingerprint !== fingerprint)
      throw new WorkspaceError(
        409,
        "handoff_conflict",
        "Этот кандидат уже передан. Откройте квитанцию или предложите правку."
      );
    return prior?.result;
  };
  const requestKey = "handoff#op#" + hash(idempotencyKey);
  const intentKey =
    intent.action === "create"
      ? createIntentKey(intent.draftId)
      : editIntentKey(intent.draftId, intent.revision, intent.target.cardId);
  const makeReceipt = (key: string, result: HandoffResult): HandoffReceipt => ({
    ownerId: user.id,
    key,
    fingerprint,
    result,
  });
  const replay = async () => {
    const pinned = await readReceipt(requestKey);
    if (pinned) return pinned;
    const existing = await readReceipt(intentKey);
    if (!existing) return undefined;
    const alias = makeReceipt(requestKey, existing);
    const bytes = workspaceArchiveBytes(alias);
    try {
      await workspaceTransact([
        workspacePutWrite(alias, { ifAbsent: true }),
        ...workspaceDurableCharges(user.id, bytes),
      ]);
    } catch (error) {
      if (!workspaceConditionalFailure(error)) throw error;
      const raced = await readReceipt(requestKey);
      if (raced) return raced;
      await checkWorkspaceStorageAvailable(user.id, bytes);
      throw workspaceVersionConflict();
    }
    return existing;
  };
  const prior = await replay();
  if (prior) return prior;

  const draft = await getOwnWorkingMaterial(user, {
    draftId: intent.draftId,
    revision: intent.revision,
  });
  const parsed = knowledgeCandidateSchema.safeParse(draft.data);
  if (
    draft.type !== "knowledge_candidate" ||
    !parsed.success ||
    !parsed.data.fields.length
  )
    throw new WorkspaceError(
      400,
      "invalid_candidate",
      "Для передачи нужен личный кандидат с проверенными выдержками."
    );
  const data = parsed.data;
  const draftGuard = guardOwnWorkingMaterial(user, intent);
  let chargedBytes = 0;
  const writes = (result: HandoffResult) => {
    const rows = [
      makeReceipt(requestKey, result),
      makeReceipt(intentKey, result),
    ];
    chargedBytes = rows.reduce(
      (total, row) => total + workspaceArchiveBytes(row),
      0
    );
    return [
      draftGuard,
      ...rows.map((row) => workspacePutWrite(row, { ifAbsent: true })),
      ...workspaceDurableCharges(user.id, chargedBytes),
    ];
  };

  try {
    if (intent.action === "create") {
      if (data.match)
        throw new WorkspaceError(
          409,
          "existing_card",
          "Для выбранной карточки предложите правку через запрос."
        );
      const card = await prepareImportedCard(user, data, intent.card);
      const result = {
        action: "create",
        cardId: randomUUID(),
        status: "pending",
      } as const;
      const required = stakeholderApprovalRoles(card);
      await createKnowledgeCard(
        card,
        {
          status: "pending",
          submittedBy: user.id,
          submittedByName: user.name,
          participantApprovals: [],
          ...(required.length && {
            requiredApprovalStakeholderRoles: required,
          }),
        },
        { id: result.cardId, guardedWrites: writes(result) }
      );
      return result;
    }

    if (
      !data.match ||
      data.match.cardId !== intent.target.cardId ||
      data.match.versionId !== intent.target.versionId
    )
      throw workspaceVersionConflict();
    await assertImportPlacement(user, data);
    const target = await currentImportTarget(user, intent.target);
    if (!importCanRequest(user, target))
      throw new WorkspaceError(
        403,
        "edit_request_forbidden",
        "Запросить правку этой карточки нельзя с текущими правами."
      );
    assertImportTargetPlacement(user, target, data);
    const directory = await staffDirectory();
    const result = {
      action: "request_edit",
      cardId: target.id,
      editRequestId: randomUUID(),
    } as const;
    const editRequest: CardEditRequest = {
      id: result.editRequestId,
      authorId: user.id,
      authorName: user.name,
      authorRole: roleLabels[user.role],
      authorOrganization: user.organization,
      message:
        intent.message +
        "\n\n" +
        formatBasis(data, 2_000 - intent.message.length - 2),
      createdAt: new Date().toISOString(),
      status: "open",
      recipient: cardRequestOwners(target, directory).length
        ? "owner"
        : "coordinator",
    };
    const updated = await setKnowledgeCardModeration(
      target.id,
      { editRequests: [...(target.editRequests ?? []), editRequest] },
      target.updatedAt,
      undefined,
      writes(result)
    );
    if (!updated) throw workspaceVersionConflict();
    return result;
  } catch (error) {
    if (workspaceConditionalFailure(error)) {
      // DynamoDB may cancel a transaction before the concurrent winner becomes visible.
      for (let attempt = 0; attempt < 4; attempt++) {
        const found = await replay();
        if (found) return found;
        if (attempt < 3)
          await new Promise((resolve) =>
            setTimeout(resolve, 30 * (attempt + 1))
          );
      }
      if (chargedBytes)
        await checkWorkspaceStorageAvailable(user.id, chargedBytes);
      throw workspaceVersionConflict();
    }
    if (error instanceof StrategyWriteError)
      throw new WorkspaceError(error.status, "invalid_card", error.message);
    throw error;
  }
}
