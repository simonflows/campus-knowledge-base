import { SmartEditorWorkspace } from "@/components/editor/smart-editor-workspace";
import { MediaWorkspace } from "@/components/editor/media-workspace";
import { getSessionUser } from "@/lib/auth-server";
import { canUseStaffWorkflow } from "@/lib/auth";
import { StorageUnavailable } from "@/components/storage-unavailable";
import { getReadableStorageMode } from "@/lib/runtime-storage-policy";
import { getAllArticles, getCanonicalKnowledgeCards } from "@/lib/models";
import { publicArticle } from "@/lib/articles";
import { showFlashAssist } from "@/lib/flash-assist";
import { getCardVersionId } from "@/lib/knowledge-versions";
import { getApprovedVersion } from "@/lib/knowledge";
import { mediaIdSchema, runIdSchema, workspaceIdSchema } from "@/lib/validation/editor-workspace";

export const dynamic = "force-dynamic";

function linkedId(value?: string | string[]) {
  return typeof value === "string" && value.length <= 100 && /^[a-z0-9][a-z0-9._-]*$/i.test(value)
    ? value : undefined;
}

export default async function EditorPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [data, user, params] = await Promise.all([
    Promise.all([
      getAllArticles(),
      getCanonicalKnowledgeCards(),
      getReadableStorageMode(),
    ]).catch(() => null),
    getSessionUser(),
    searchParams,
  ]);
  if (!data) return <StorageUnavailable title="Редактор" />;
  const [articles, cards, mode] = data;
  const initialArticles = articles
    .map(publicArticle)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const initialDocumentId = linkedId(params.draft);
  const initialArticleId = initialDocumentId ? undefined : linkedId(params.article);
  const mediaEnabled = process.env.CAMPUS_EDITOR_WORKSPACE_ENABLED === "true";
  const signedIn = Boolean(user && user.role !== "guest");
  const sourceCard = workspaceIdSchema.safeParse(params.source).data;
  const sourceVersion = workspaceIdSchema.safeParse(params.version).data;
  const view = typeof params.view === "string" ? params.view : "";
  const source = sourceCard ? { card: sourceCard, version: sourceVersion } : undefined;
  const privateDraftId = mediaIdSchema.safeParse(initialDocumentId).data;
  const resumeRunId = mediaEnabled ? runIdSchema.safeParse(params.run).data : undefined;
  const blockArticle = workspaceIdSchema.safeParse(params.blockArticle).data;
  const blockVersion = workspaceIdSchema.safeParse(params.blockVersion).data;
  const block = workspaceIdSchema.safeParse(params.block).data;
  const approvedBlock = blockArticle && blockVersion && block
    ? { articleId: blockArticle, revisionId: blockVersion, chunkIds: [block] } : undefined;
  const numericRevision = typeof params.revision === "string" && /^[1-9]\d{0,5}$/.test(params.revision) ? Number(params.revision) : undefined;
  const legacyView = view === "article" || view === "history" || view === "library";

  if (privateDraftId || view === "personal" || (mediaEnabled && !initialDocumentId && !initialArticleId && !legacyView)) {
    return <MediaWorkspace key={user?.id || "anonymous"} signedIn={signedIn} source={source} canWrite={mediaEnabled}
      distributionAvailable={canUseStaffWorkflow(user)}
      resumeRunId={privateDraftId ? undefined : resumeRunId}
      approvedBlock={approvedBlock}
      document={privateDraftId ? { id: privateDraftId, revision: numericRevision } : undefined} />;
  }

  const linkedCard = mediaEnabled && signedIn && view === "article" &&
    !initialDocumentId && !initialArticleId && sourceCard
    ? cards.find((card) => card.id === sourceCard)
    : undefined;
  const approvedSource = linkedCard && getApprovedVersion(linkedCard);
  const articleSource = approvedSource && (!sourceVersion || getCardVersionId(approvedSource) === sourceVersion)
    ? approvedSource : undefined;

  return (
    <SmartEditorWorkspace
      key={user?.id || "anonymous"}
      initialArticles={initialArticles}
      cardsCount={cards.length}
      dbAvailable={mode === "dynamodb"}
      currentUser={user}
      flashAssistAvailable={showFlashAssist(user)}
      initialDocumentId={initialDocumentId}
      initialArticleId={initialArticleId}
      initialSurface={view === "history" ? "history" : view === "library" ? "library" : undefined}
      showWorkspaceLink={mediaEnabled}
      initialSource={articleSource && { cardId: articleSource.id, title: articleSource.title, versionId: getCardVersionId(articleSource) }}
    />
  );
}
