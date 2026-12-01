import { isDeepStrictEqual } from "node:util";
import { after } from "next/server";
import { z } from "zod";
import { editorRuns } from "@/lib/editor-agent-runs";
import { recheckEditorEvidence } from "@/lib/editor-agent-evidence";
import {
  loadEditorCatalog,
  sourceSummaries,
  sourcesStillCurrent,
} from "@/lib/editor-agent-sources";
import { validateEditorImportCandidate } from "@/lib/editor-import-access";
import {
  cleanupWorkspaceDeletion,
  deleteWorkspaceDraft,
  getOwnWorkingMaterial,
  getWorkspaceDraft,
  replayWorkspaceDraft,
  updateWorkspaceDraft,
} from "@/lib/editor-workspace-drafts";
import {
  parseWorkspace,
  workspaceBody,
  workspaceJson,
  workspaceRoute,
} from "@/lib/editor-workspace-http";
import {
  WorkspaceError,
  workspaceOperation,
} from "@/lib/editor-workspace-store";
import {
  draftDataSchemas,
  draftDeleteSchema,
  draftPatchSchema,
  knowledgeCandidateSchema,
  mediaIdSchema,
  workspaceVersionSchema,
} from "@/lib/validation/editor-workspace";

type Context = { params: Promise<{ id: string }> };
const readQuery = z.strictObject({
  revision: z
    .string()
    .regex(/^\d{1,6}$/u)
    .transform(Number)
    .pipe(workspaceVersionSchema)
    .optional(),
  historyCursor: z.string().max(700).optional(),
});

export async function GET(request: Request, { params }: Context) {
  return workspaceRoute(request, async (user) => {
    const id = parseWorkspace(mediaIdSchema, (await params).id);
    const { revision, historyCursor } = parseWorkspace(
      readQuery,
      Object.fromEntries(new URL(request.url).searchParams)
    );
    const { sourceRefs, ...draft } = await getWorkspaceDraft(
      user,
      id,
      revision,
      historyCursor
    );
    if (!sourceRefs.length && !draft.evidence.length)
      return workspaceJson(draft);
    const catalog = await loadEditorCatalog(user, request.signal).catch(
      () => null
    );
    if (!catalog)
      return workspaceJson({ ...draft, evidence: [], sourceStatus: "stale" });
    const output = recheckEditorEvidence(draft.evidence, catalog.sources);
    return workspaceJson({
      ...draft,
      evidence: output.evidence,
      references: sourceSummaries(
        catalog.sources.filter((source) =>
          sourceRefs.some(
            (ref) =>
              ref.cardId === source.cardId && ref.versionId === source.versionId
          )
        )
      ),
      sourceStatus:
        output.changed || !sourcesStillCurrent(catalog, sourceRefs, [])
          ? "stale"
          : "current",
    });
  });
}

export async function PATCH(request: Request, { params }: Context) {
  return workspaceRoute(request, async (user) => {
    const id = parseWorkspace(mediaIdSchema, (await params).id);
    const input = parseWorkspace(
      draftPatchSchema,
      await workspaceBody(request, 150_000)
    );
    const operation = workspaceOperation(user.id, id + ":draft:patch", input);
    const prior = await replayWorkspaceDraft(user, operation);
    if (prior) return workspaceJson(prior);
    const draft = await getOwnWorkingMaterial(user, {
      draftId: id,
      revision: input.revision,
    });
    if (draft.type === "knowledge_candidate") {
      const data = parseWorkspace(knowledgeCandidateSchema, input.data);
      const stored = parseWorkspace(knowledgeCandidateSchema, draft.data);
      const provenance = ({
        cardType,
        folderId,
        sha256,
        fields,
        match,
      }: typeof data) => ({ cardType, folderId, sha256, fields, match });
      if (input.previewId)
        await validateEditorImportCandidate(user, input.previewId, data);
      else if (
        JSON.stringify(provenance(data)) !== JSON.stringify(provenance(stored))
      ) {
        throw new WorkspaceError(
          400,
          "preview_required",
          "Для изменения полей и оснований снова загрузите документ."
        );
      }
    } else if (input.previewId) {
      throw new WorkspaceError(
        400,
        "invalid_body",
        "Этот материал не связан с импортом."
      );
    }
    if (!input.runId || !input.runRevision)
      return workspaceJson(
        await updateWorkspaceDraft(user, id, input, operation)
      );

    const applied = await editorRuns.resultForSaving(
      user,
      input.runId,
      input.runRevision
    );
    const { result, workingMaterial } = applied;
    if (
      workingMaterial?.draftId !== id ||
      workingMaterial.revision !== input.revision ||
      (draft.type !== "post" && draft.type !== "video_script")
    ) {
      throw new WorkspaceError(
        409,
        "proposal_incompatible",
        "Предложение не относится к этой редакции."
      );
    }
    const post =
      draft.type === "post" && result.type === "explain"
        ? parseWorkspace(draftDataSchemas.post, draft.data)
        : null;
    const expected =
      post && result.type === "explain"
        ? { ...post, text: result.data.text }
        : draft.type === result.type
          ? result.data
          : null;
    const parsed = parseWorkspace(draftDataSchemas[draft.type], input.data);
    if (!expected || !isDeepStrictEqual(expected, parsed))
      throw new WorkspaceError(
        409,
        "proposal_incompatible",
        "Сравните предложение с текущей редакцией."
      );
    return workspaceJson(
      await updateWorkspaceDraft(user, id, input, operation, applied)
    );
  });
}

export async function DELETE(request: Request, { params }: Context) {
  return workspaceRoute(request, async (user) => {
    const id = parseWorkspace(mediaIdSchema, (await params).id);
    const input = parseWorkspace(
      draftDeleteSchema,
      await workspaceBody(request)
    );
    const operation = workspaceOperation(user.id, id + ":draft:delete", input);
    const output = await deleteWorkspaceDraft(
      user,
      id,
      input.revision,
      operation
    );
    after(async () => {
      for (let batch = 0; batch < 4; batch++)
        await cleanupWorkspaceDeletion(user.id, id).catch(() => undefined);
    });
    return workspaceJson(output);
  });
}
