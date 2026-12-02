import {
  canCreateCard,
  canCreateOrganizationCard,
  canEditCard,
  canRequestEdit,
  canSeeCard,
  isCardOwner,
  type SessionUser,
} from "./auth";
import { universities } from "./data";
import {
  workspaceGet,
  WorkspaceError,
  missingWorkspaceItem,
  workspaceVersionConflict,
} from "./editor-workspace-store";
import {
  folderIds,
  getApprovedVersion,
  getCardStatus,
  getPublicApprovedCard,
  getUniversityIdFromFolder,
  knowledgeCardTypeLabels,
  type CardTypeDefinition,
  type KnowledgeCard,
} from "./knowledge";
import { getCardVersionId } from "./knowledge-versions";
import { getAllCardTypes, getKnowledgeCardById } from "./models";
import type { KnowledgeCandidate } from "./validation/editor-workspace";
import type {
  ImportCandidatePreview,
  ImportExtract,
  ImportMatch,
  ImportPlacement,
  ImportPreviewRow,
} from "./editor-import-types";

export function canUseEditorImport(user: SessionUser): boolean {
  return (
    canCreateCard(user) &&
    ((user.role !== "university_owner" && user.role !== "university_pr") ||
      universities.some(({ id }) => id === user.universityId))
  );
}

export function requireImportAccess(user: SessionUser) {
  if (!canUseEditorImport(user))
    throw new WorkspaceError(
      403,
      "forbidden",
      "Импорт доступен сотрудникам с правом создавать карточки."
    );
}

export function listImportPlacements(
  user: SessionUser,
  customTypes: CardTypeDefinition[]
): ImportPlacement[] {
  requireImportAccess(user);
  const campus =
    user.role === "university_owner" || user.role === "university_pr"
      ? user.universityId
      : undefined;
  const availableUniversities = universities.filter(
    ({ id }) => !campus || campus === id
  );
  const placements: ImportPlacement[] = [];
  function add(cardType: string, folderId: string, label: string) {
    placements.push({ cardType, folderId, label });
  }
  if (user.role === "admin")
    add("campus", folderIds.campus, knowledgeCardTypeLabels.campus);
  if (user.role === "chkk")
    add("laboratory", folderIds.campus, "Лаборатория ЧКК");
  if (user.role !== "chkk") {
    add("project", folderIds.joint, "Совместные проекты");
    if (user.role === "rio" || user.role === "admin")
      add("project", folderIds.rioProjects, "Проекты АНО «РИОН»");
    for (const { id, shortName } of availableUniversities) {
      add(
        "project",
        folderIds.subfolder(id, "products"),
        shortName + " · Проекты и продукты"
      );
      if (user.role === "rio") continue;
      add(
        "laboratory",
        folderIds.subfolder(id, "infrastructure"),
        shortName + " · Лаборатории"
      );
      add(
        "university",
        folderIds.subfolder(id, "passport"),
        shortName + " · Паспорт вуза"
      );
    }
  }
  for (const type of customTypes) {
    const construction = type.organizationScope === "chkk";
    if (
      construction
        ? user.role !== "admin" && user.role !== "chkk"
        : user.role === "chkk"
    )
      continue;
    add(
      "custom:" + type.id,
      construction ? folderIds.chkkParameters : folderIds.customType(type.id),
      type.name
    );
  }
  return placements;
}

export const candidateCardType = (card: KnowledgeCard) =>
  card.type === "custom" ? "custom:" + card.customTypeId : card.type;
const organizationRole = (user: SessionUser) =>
  user.role === "rio" || user.role === "chkk" ? user.role : undefined;
export const importCanRequest = (user: SessionUser, card: KnowledgeCard) =>
  canRequestEdit(user, card) || canEditCard(user, card);

function visibleImportBasis(user: SessionUser, card: KnowledgeCard) {
  if (getCardStatus(card) === "rejected") return null;
  if (getApprovedVersion(card)) return getPublicApprovedCard(card);
  if (
    canSeeCard(user, card) &&
    (card.submittedBy === user.id ||
      isCardOwner(user, card.owners, card.ownerIds))
  )
    return card;
  return null;
}

type ImportBasis = { item: KnowledgeCard; match: ImportMatch };
export function getImportMatches(
  user: SessionUser,
  cards: KnowledgeCard[]
): ImportBasis[] {
  const matches = new Map<string, ImportBasis>();
  for (const card of cards) {
    const item = visibleImportBasis(user, card);
    if (!item) continue;
    matches.set(card.id, {
      item,
      match: {
        cardId: card.id,
        versionId: getCardVersionId(item),
        title: item.title,
        canRequest: importCanRequest(user, card),
      },
    });
  }
  return [...matches.values()];
}

export async function currentImportTarget(
  user: SessionUser,
  match: NonNullable<KnowledgeCandidate["match"]>
) {
  const card = await getKnowledgeCardById(match.cardId);
  const basis = card && visibleImportBasis(user, card);
  if (!card || !basis) throw missingWorkspaceItem();
  if (getCardVersionId(basis) !== match.versionId)
    throw workspaceVersionConflict();
  return card;
}

export async function assertImportPlacement(
  user: SessionUser,
  data: Pick<KnowledgeCandidate, "cardType" | "folderId">
) {
  const placements = listImportPlacements(user, await getAllCardTypes());
  if (
    !placements.some(
      ({ cardType, folderId }) =>
        cardType === data.cardType && folderId === data.folderId
    )
  )
    throw new WorkspaceError(
      403,
      "placement_forbidden",
      "Этот тип или папка недоступны для импорта."
    );
}

export function assertImportTargetPlacement(
  user: SessionUser,
  target: KnowledgeCard,
  data: Pick<KnowledgeCandidate, "cardType" | "folderId">
) {
  const basis = visibleImportBasis(user, target);
  if (!basis) throw missingWorkspaceItem();
  if (
    candidateCardType(basis) !== data.cardType ||
    basis.folderId !== data.folderId
  )
    throw new WorkspaceError(
      409,
      "target_placement_changed",
      "Используйте тип и папку выбранной карточки."
    );
}

const normalize = (value: string) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const knownUniversityNames = universities.map(
  ({ id, fullName, shortName }) => ({
    id,
    names: [fullName, shortName].map(normalize),
  })
);
const heading =
  /^(проект(?:\s*\d+)?|паспорт(?:\s+вуза)?|лаборатория|кампус)\s*[:—–]\s*(\S.*)$/iu;
const typeFromHeading = {
  проект: "project",
  паспорт: "university",
  лаборатория: "laboratory",
  кампус: "campus",
};
const maxCandidates = 8;

function possibleMatches(
  title: string,
  type: string,
  universities: string[],
  matches: ImportBasis[]
) {
  const key = normalize(title);
  const words = new Set(key.split(" ").filter((word) => word.length > 2));
  return matches
    .flatMap(({ item, match }) => {
      if (type !== candidateCardType(item)) return [];
      const prior = normalize(item.title);
      if (!prior || !key) return [];
      const relevantUniversities =
        item.type === "project"
          ? item.isJoint
            ? item.participantUniversityIds
            : [item.initiatorUniversityId]
          : [getUniversityIdFromFolder(item.folderId)];
      if (
        universities.length &&
        !universities.some((id) => relevantUniversities.includes(id))
      )
        return [];
      const other = new Set(prior.split(" ").filter((word) => word.length > 2));
      const shared = [...words].filter((word) => other.has(word)).length;
      const equivalent = prior === key;
      const close =
        shared >= 2 && shared / (words.size + other.size - shared) >= 0.6;
      return equivalent || close ? [{ match, rank: equivalent ? 2 : 1 }] : [];
    })
    .sort(
      (a, b) =>
        b.rank - a.rank || a.match.title.localeCompare(b.match.title, "ru")
    )
    .slice(0, 5)
    .map(({ match }) => match);
}

export function planImportCandidates(
  file: ImportExtract,
  placements: ImportPlacement[],
  matches: ImportBasis[]
): ImportCandidatePreview[] {
  const sections: ImportExtract["excerpts"][] = [];
  let segment: ImportExtract["excerpts"] = [];
  for (const excerpt of file.excerpts) {
    if (heading.test(excerpt.quote.split("\n", 1)[0]) && segment.length) {
      sections.push(segment);
      segment = [];
    }
    segment.push(excerpt);
  }
  if (segment.length) sections.push(segment);
  return sections.slice(0, maxCandidates).map(([first, ...rest]) => {
    const firstLine = first.quote.split("\n", 1)[0];
    const section = heading.exec(firstLine);
    const headingKey = section?.[1].toLowerCase().split(/\s/u, 1)[0] as
      | keyof typeof typeFromHeading
      | undefined;
    const type = headingKey ? typeFromHeading[headingKey] : "project";
    const title = (section?.[2] ?? firstLine).slice(0, 200).trim();
    const source = normalize(
      [first, ...rest].map(({ quote }) => quote).join(" ")
    );
    const campuses = knownUniversityNames
      .filter(({ names }) =>
        names.some((name) => (" " + source + " ").includes(" " + name + " "))
      )
      .map(({ id }) => id);
    const university = campuses[0];
    const suggestedFolder =
      type === "campus"
        ? folderIds.campus
        : type === "project" && campuses.length > 1
          ? folderIds.joint
          : campuses.length === 1
            ? folderIds.subfolder(
                university,
                type === "university"
                  ? "passport"
                  : type === "laboratory"
                    ? "infrastructure"
                    : "products"
              )
            : undefined;
    const suggestion = suggestedFolder
      ? placements.find(
          (item) => item.cardType === type && item.folderId === suggestedFolder
        )
      : undefined;
    const excerpt = (path: string, value: string, passage: typeof first) => ({
      path,
      value,
      excerptId: passage.id,
      quote: passage.quote,
      locator: passage.locator,
    });
    const fields = [excerpt("title", title, first)];
    const description =
      rest[0] ?? (first.quote.includes("\n") ? first : undefined);
    if (description && description.locator.type !== "cell")
      fields.push(
        excerpt("referenceDescription", description.quote, description)
      );
    const gaps = [
      "Проверьте обязательные поля по документу перед отправкой на согласование.",
      ...(!suggestion ? ["Папку и тип нужно уточнить по документу."] : []),
      ...(file.truncated || sections.length > maxCandidates
        ? [
            "Часть текста не вошла в предпросмотр. Разделите документ, чтобы проверить остальные сведения.",
          ]
        : []),
    ];
    return {
      data: {
        title,
        cardType: type,
        folderId: suggestion?.folderId ?? "",
        sha256: file.sha256,
        fields,
        gaps,
      },
      requiresPlacement: !suggestion,
      matches: possibleMatches(title, type, campuses, matches),
    };
  });
}

export async function validateEditorImportCandidate(
  user: SessionUser,
  previewId: string,
  data: KnowledgeCandidate
): Promise<void> {
  requireImportAccess(user);
  const preview = await workspaceGet<ImportPreviewRow>(
    user.id,
    "import-preview#" + previewId
  );
  if (!preview || preview.dataClass !== "shareable")
    throw missingWorkspaceItem();
  if (!data.title || data.sha256 !== preview.sha256 || !data.fields.length)
    throw new WorkspaceError(
      400,
      "invalid_basis",
      "Выберите подтверждающие фрагменты документа."
    );
  for (const field of data.fields) {
    const excerpt = preview.excerpts.find(({ id }) => id === field.excerptId);
    if (
      !excerpt ||
      excerpt.quote !== field.quote ||
      !field.value ||
      !excerpt.quote.includes(field.value) ||
      Object.keys(excerpt.locator).some(
        (key) =>
          (excerpt.locator as Record<string, unknown>)[key] !==
          (field.locator as Record<string, unknown>)[key]
      ) ||
      Object.keys(excerpt.locator).length !== Object.keys(field.locator).length
    )
      throw new WorkspaceError(
        400,
        "invalid_basis",
        "Выдержка не совпадает с выбранным местом в документе."
      );
  }
  await assertImportPlacement(user, data);
  if (data.match)
    assertImportTargetPlacement(
      user,
      await currentImportTarget(user, data.match),
      data
    );
}

export function roleAllowsImportCard(
  user: SessionUser,
  type: KnowledgeCard["type"]
) {
  const scope = organizationRole(user);
  return (
    (!scope || canCreateOrganizationCard(scope, { type })) &&
    (type !== "campus" || user.role === "admin")
  );
}
