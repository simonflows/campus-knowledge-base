import { isApprovedArticle } from "./articles";
import { canSeeCard, type SessionUser } from "./auth";
import type {
  DistributionBasis,
  DistributionBasisOption,
  DistributionOptions,
  DistributionOrganization,
} from "./distribution-contract";
import { getEditorial, listEditorial } from "./editorial-models";
import {
  getWorkspaceDraft,
  listWorkspaceDrafts,
} from "./editor-workspace-drafts";
import {
  getApprovedVersion,
  getUniversityIdFromFolder,
  type KnowledgeCard,
} from "./knowledge";
import { getCardVersionId } from "./knowledge-versions";
import {
  getAllArticles,
  getCanonicalKnowledgeCards,
  getKnowledgeCardById,
} from "./models";

const registered: readonly DistributionOrganization[] = ["midis", "susu"];

function eligibleOrganizations(ids: Array<string | null | undefined>) {
  const explicit = ids.filter(Boolean);
  return registered.filter((id) => !explicit.length || explicit.includes(id));
}

function cardOption(
  user: SessionUser,
  possible: KnowledgeCard | null
): DistributionBasisOption | undefined {
  const card = possible && getApprovedVersion(possible);
  if (!card || !canSeeCard(user, card)) return undefined;
  const organizations = eligibleOrganizations(
    card.type === "project"
      ? [card.initiatorUniversityId, ...card.participantUniversityIds]
      : card.type === "university" || card.type === "custom"
        ? [card.universityId, getUniversityIdFromFolder(card.folderId)]
        : [getUniversityIdFromFolder(card.folderId)]
  );
  return {
    kind: "card",
    id: card.id,
    title: card.title,
    revision: getCardVersionId(card),
    organizations,
  };
}

export async function resolveDistributionBasis(
  user: SessionUser,
  basis: Pick<DistributionBasis, "kind" | "id">
) {
  const { kind, id } = basis;
  if (kind === "card") return cardOption(user, await getKnowledgeCardById(id));
  if (kind === "article") {
    const article = (await getAllArticles()).find(
      (item) => item.id === id && isApprovedArticle(item)
    );
    if (!article?.approval?.revisionId) return undefined;
    return {
      kind,
      id,
      revision: article.approval.revisionId,
      title: article.title,
      organizations: eligibleOrganizations([article.universityId]),
    };
  }
  if (kind === "editorial") {
    const document = await getEditorial(id, user).catch(() => undefined);
    if (!document || document.ownerId !== user.id) return undefined;
    return {
      kind,
      id,
      revision: document.revisionId,
      title: document.content.title || "Черновик статьи",
      organizations: eligibleOrganizations([document.content.universityId]),
    };
  }
  const draft = await getWorkspaceDraft(user, id).catch(() => undefined);
  if (!draft || draft.type === "knowledge_candidate") return undefined;
  return {
    kind,
    id,
    revision: String(draft.revision),
    title: draft.title || "Личный черновик",
    organizations: [...registered],
  };
}

export async function distributionOptions(
  user: SessionUser,
  basis?: Pick<DistributionBasis, "kind" | "id">
): Promise<DistributionOptions> {
  const [cards, articles, editorial, drafts, selected] = await Promise.all([
    getCanonicalKnowledgeCards(),
    getAllArticles(),
    listEditorial(user).catch(() => []),
    listWorkspaceDrafts(user).catch(() => ({ items: [] })),
    basis ? resolveDistributionBasis(user, basis) : undefined,
  ]);
  const items: DistributionBasisOption[] = [
    ...cards.flatMap((card) => {
      const option = cardOption(user, card);
      return option ? [option] : [];
    }),
    ...articles.flatMap((article): DistributionBasisOption[] =>
      isApprovedArticle(article) && article.approval?.revisionId
        ? [
            {
              kind: "article",
              id: article.id,
              title: article.title,
              revision: article.approval.revisionId,
              organizations: eligibleOrganizations([article.universityId]),
            },
          ]
        : []
    ),
    ...editorial
      .filter(({ ownerId }) => ownerId === user.id)
      .map(
        (document): DistributionBasisOption => ({
          kind: "editorial",
          id: document.id,
          title: document.content.title || "Черновик статьи",
          revision: document.revisionId,
          organizations: eligibleOrganizations([document.content.universityId]),
        })
      ),
    ...drafts.items
      .filter(({ type }) => type !== "knowledge_candidate")
      .map(
        (draft): DistributionBasisOption => ({
          kind: "draft",
          id: draft.id,
          title: draft.title || "Личный черновик",
          revision: String(draft.revision),
          organizations: [...registered],
        })
      ),
  ].filter(({ organizations }) => organizations.length > 0);
  return { items: items.slice(0, 200), selected };
}
