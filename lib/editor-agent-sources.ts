import type { SessionUser } from "./auth";
import { canSeeCard } from "./auth";
import { currentCanonSources } from "./canon-ai";
import { getBasisChunks } from "./editor";
import { isApprovedArticle } from "./articles";
import {
  getApprovedVersion,
  getUniversityName,
  type KnowledgeCard,
} from "./knowledge";
import {
  getAllArticles,
  getCanonicalKnowledgeCards,
  getKnowledgeCardById,
} from "./models";
import {
  indexKnowledgeFragment,
  knowledgeQueryTerms,
  matchKnowledgeTerm,
} from "./knowledge-query";
import { strategySourceProjection } from "./strategy-evidence";
import {
  projectEditorSources,
  safeEditorText,
  type EditorProjectedSource,
} from "./editor-agent-evidence";
import { WorkspaceError, type WorkspaceWrites } from "./editor-workspace-store";
import { getCardVersionId } from "./knowledge-versions";
import { TableName } from "./schema";
import { observeSourceDependencies } from "./strategy-sources";
import type {
  EditorEvidence,
  EditorSourceSummary,
} from "./editor-workspace-types";
import type { RunInput } from "./validation/editor-workspace";

export type EditorCatalog = {
  cards: KnowledgeCard[];
  sources: EditorProjectedSource[];
  universities: Map<string, string[]>;
};
export async function loadEditorCatalog(
  user: SessionUser,
  signal?: AbortSignal
): Promise<EditorCatalog> {
  const raw = await getCanonicalKnowledgeCards(signal);
  const cards = raw.flatMap((card) => {
    const current = getApprovedVersion(card);
    return current &&
      canSeeCard(user, current) &&
      strategySourceProjection(current)?.strategyEvidenceCurrent !== false
      ? [current]
      : [];
  });
  const universities = new Map(
    cards.map((card): [string, string[]] => {
      if (card.type === "project")
        return [
          card.id,
          [card.initiatorUniversityId, ...card.participantUniversityIds],
        ];
      if (
        (card.type === "university" || card.type === "custom") &&
        card.universityId
      )
        return [card.id, [card.universityId]];
      return [card.id, []];
    })
  );
  return {
    cards,
    sources: projectEditorSources(currentCanonSources(cards)),
    universities,
  };
}

export function selectEditorSources(
  catalog: EditorCatalog,
  query: string,
  {
    type,
    university,
    limit = 6,
  }: { type?: string; university?: string; limit?: number } = {}
) {
  const terms = knowledgeQueryTerms(query);
  const universityText = university?.toLocaleLowerCase("ru");
  return catalog.sources
    .filter(
      (source) =>
        (!type || source.type === type) &&
        (!universityText ||
          catalog.universities
            .get(source.cardId)
            ?.some(
              (id) =>
                id.toLocaleLowerCase("ru") === universityText ||
                getUniversityName(id).toLocaleLowerCase("ru") === universityText
            ))
    )
    .map((source) => {
      const title = indexKnowledgeFragment(source.title);
      const searchable = indexKnowledgeFragment(
        source.title + " " + source.facts.map((fact) => fact.text).join(" ")
      );
      const score = terms.reduce(
        (total, term) =>
          total +
          (matchKnowledgeTerm(title, term) >= 0
            ? 8
            : matchKnowledgeTerm(searchable, term) >= 0
              ? 1
              : 0),
        0
      );
      return { source, score };
    })
    .filter(({ score }) => !query.trim() || score > 0)
    .sort(
      (a, b) =>
        b.score - a.score || a.source.title.localeCompare(b.source.title, "ru")
    )
    .slice(0, limit)
    .map(({ source }) => source);
}

export function sourceSummaries(
  sources: EditorProjectedSource[]
): EditorSourceSummary[] {
  return sources.map(({ cardId, versionId, title, type, href }) => ({
    cardId,
    versionId,
    title,
    type,
    href,
  }));
}

export type EditorSourceRef = RunInput["sources"][number];
export function currentSelectedSources(
  catalog: EditorCatalog,
  input: EditorSourceRef[]
) {
  return input.map((ref) => {
    const source = catalog.sources.find(
      (item) => item.cardId === ref.cardId && item.versionId === ref.versionId
    );
    if (!source)
      throw new WorkspaceError(
        409,
        "sources_changed",
        "Основание недоступно или обновилось. Снова выберите источник."
      );
    return source;
  });
}
export function sourcesStillCurrent(
  catalog: EditorCatalog,
  refs: EditorSourceRef[],
  evidence: EditorEvidence[]
) {
  return (
    refs.every((ref) =>
      catalog.sources.some(
        (item) => item.cardId === ref.cardId && item.versionId === ref.versionId
      )
    ) &&
    evidence.every((proof) =>
      catalog.sources.some(
        (item) =>
          item.cardId === proof.cardId &&
          item.versionId === proof.versionId &&
          item.facts.some(
            (fact) =>
              fact.evidenceId === proof.evidenceId && fact.text === proof.quote
          )
      )
    )
  );
}

export async function editorSourceWriteGuards(
  user: SessionUser,
  refs: EditorSourceRef[]
): Promise<WorkspaceWrites> {
  if (!refs.length) return [];
  const rawSources = await Promise.all(
    refs.map(({ cardId }) => getKnowledgeCardById(cardId))
  );
  const approved: KnowledgeCard[] = [];
  for (const [index, raw] of rawSources.entries()) {
    const snapshot = raw && getApprovedVersion(raw);
    if (
      !snapshot ||
      !canSeeCard(user, snapshot) ||
      getCardVersionId(snapshot) !== refs[index].versionId
    )
      throw new WorkspaceError(
        409,
        "sources_changed",
        "Основание недоступно или обновилось."
      );
    approved.push(snapshot);
  }
  const dependencies = await observeSourceDependencies(
    approved,
    getKnowledgeCardById
  );
  const observed = new Map(
    [
      ...dependencies.rows,
      ...rawSources.filter((row): row is KnowledgeCard => Boolean(row)),
    ].map((row) => [row.id, row])
  );
  if (!dependencies.current || observed.size > 16)
    throw new WorkspaceError(
      409,
      "sources_changed",
      "Сверьте актуальность и уменьшите число связанных источников."
    );
  return [...observed.values()].map(({ id, updatedAt }) => ({
    ConditionCheck: {
      TableName: TableName.KNOWLEDGE_CARDS,
      Key: { id },
      ConditionExpression: "updatedAt = :head",
      ExpressionAttributeValues: { ":head": updatedAt },
    },
  }));
}

export async function getEditorApprovedBlock(
  ref: NonNullable<RunInput["approvedBlock"]>
) {
  const article = (await getAllArticles()).find(
    (item) => item.id === ref.articleId && isApprovedArticle(item)
  );
  if (!article)
    throw new WorkspaceError(404, "not_found", "Материал недоступен.");
  if (article.approval?.revisionId !== ref.revisionId)
    throw new WorkspaceError(
      409,
      "sources_changed",
      "Утверждённая статья обновилась."
    );
  const chunks = getBasisChunks(article, ref.chunkIds);
  if (chunks.length !== ref.chunkIds.length)
    throw new WorkspaceError(
      409,
      "sources_changed",
      "Выбранный блок недоступен."
    );
  if (
    chunks.some(
      ({ content }) =>
        !content.trim() || content.length > 1_200 || !safeEditorText(content)
    )
  )
    throw new WorkspaceError(
      409,
      "block_unavailable",
      "Этот фрагмент недоступен для адаптации. Выберите другой блок длиной до 1 200 знаков."
    );
  return chunks.map(({ sectionHeading, content }) => ({
    sectionHeading,
    content,
  }));
}
