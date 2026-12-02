import Link from "next/link";
import { Upload } from "lucide-react";
import { WorkspaceMasthead } from "@/components/workspace-masthead";
import { redirect } from "next/navigation";
import { ImportWorkspace } from "@/components/knowledge/import-workspace";
import { StorageUnavailable } from "@/components/storage-unavailable";
import { staffDirectory } from "@/lib/account-directory";
import { getSessionUser } from "@/lib/auth-server";
import { getStorageMode } from "@/lib/db";
import { canUseEditorImport } from "@/lib/editor-import-access";
import { readImportHandoffReceipt } from "@/lib/editor-import-handoff";
import { getWorkspaceDraft } from "@/lib/editor-workspace-drafts";
import { editorWorkspaceWriteEnabled } from "@/lib/editor-workspace-http";
import { WorkspaceError } from "@/lib/editor-workspace-store";
import { editorTransportConfigured } from "@/lib/editor-agent-transport";
import { getPublicApprovedCard } from "@/lib/knowledge";
import { getAllCardTypes, getAllKnowledgeCards } from "@/lib/models";
import {
  knowledgeCandidateSchema,
  mediaIdSchema,
} from "@/lib/validation/editor-workspace";
import "@/app/data-workspaces.css";

export const dynamic = "force-dynamic";

export default async function KnowledgeImportPage({
  searchParams,
}: {
  searchParams: Promise<{ draft?: string }>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!canUseEditorImport(user)) {
    return (
      <div className="atlas-wrap mx-auto w-full py-12">
        <WorkspaceMasthead
          id="knowledge-import-title"
          title="Импорт из файла"
          icon={Upload}
          description="Импорт доступен сотрудникам с правом создавать карточки."
        >
          <Link href="/knowledge">Вернуться в справочник</Link>
        </WorkspaceMasthead>
      </div>
    );
  }
  if (!editorWorkspaceWriteEnabled() || (await getStorageMode()) !== "dynamodb")
    return <StorageUnavailable title="Импорт из файла" />;

  const requested = (await searchParams).draft;
  const draftId = mediaIdSchema.safeParse(requested).data;
  const initialDraft = draftId
    ? await getWorkspaceDraft(user, draftId).catch((error: unknown) => {
        if (error instanceof WorkspaceError && error.status === 404)
          return null;
        throw error;
      })
    : null;
  const draftData =
    initialDraft?.type === "knowledge_candidate"
      ? knowledgeCandidateSchema.safeParse(initialDraft.data).data
      : undefined;
  const result = await Promise.all([
    getAllCardTypes(),
    getAllKnowledgeCards(),
    user.role === "admin" ? staffDirectory() : Promise.resolve([]),
    draftData && initialDraft
      ? readImportHandoffReceipt(user, initialDraft, draftData)
      : Promise.resolve(undefined),
  ]).catch(() => null);
  if (!result) return <StorageUnavailable title="Импорт из файла" />;
  const [types, cards, directory, previousReceipt] = result;
  return (
    <ImportWorkspace
      user={user}
      cards={cards.flatMap((card) => getPublicApprovedCard(card) ?? [])}
      customTypes={types.map((type) => ({ ...type, cardCount: 0 }))}
      ownerCandidates={directory
        .filter(({ role }) =>
          ["university_owner", "rio", "chkk"].includes(role)
        )
        .map(({ id, role, universityId, ownershipLabel }) => ({
          id,
          role,
          universityId,
          ownershipLabel,
        }))}
      modelAvailable={editorTransportConfigured()}
      draft={
        draftData && initialDraft
          ? {
              id: initialDraft.id,
              revision: initialDraft.revision,
              data: draftData,
            }
          : undefined
      }
      previousReceipt={previousReceipt}
      missingDraft={Boolean(requested) && !draftData}
    />
  );
}
