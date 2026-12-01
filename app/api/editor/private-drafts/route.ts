import { after } from "next/server";
import { editorRuns } from "@/lib/editor-agent-runs";
import {
  currentSelectedSources,
  editorSourceWriteGuards,
  loadEditorCatalog,
} from "@/lib/editor-agent-sources";
import { validateEditorImportCandidate } from "@/lib/editor-import-access";
import {
  createWorkspaceDraft,
  guardOwnWorkingMaterial,
  listWorkspaceDrafts,
  replayWorkspaceDraftCreation,
  sweepWorkspaceDeletions,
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
  workspaceRunDraftIntent,
} from "@/lib/editor-workspace-store";
import {
  draftCreateSchema,
  draftDataSchemas,
  draftFromRunSchema,
} from "@/lib/validation/editor-workspace";

export async function GET(request: Request) {
  return workspaceRoute(request, async (user) =>
    workspaceJson(
      await listWorkspaceDrafts(
        user,
        new URL(request.url).searchParams.get("cursor") ?? undefined
      )
    )
  );
}

export async function POST(request: Request) {
  return workspaceRoute(request, async (user) => {
    const body = await workspaceBody(request, 150_000);
    const savedRun = draftFromRunSchema.safeParse(body);
    if (savedRun.success) {
      const input = savedRun.data;
      const operation = workspaceOperation(user.id, "draft:create:run", input);
      const intent = workspaceRunDraftIntent(input.runId, input.runRevision);
      const prior = await replayWorkspaceDraftCreation(user, operation, intent);
      if (prior) return workspaceJson(prior, 201);
      const proposal = await editorRuns
        .resultForSaving(user, input.runId, input.runRevision)
        .catch(async (error: unknown) => {
          if (
            !(error instanceof WorkspaceError) ||
            ![404, 409].includes(error.status)
          )
            throw error;
          const replay = await replayWorkspaceDraftCreation(
            user,
            operation,
            intent
          );
          if (!replay) throw error;
          return replay;
        });
      if ("id" in proposal) return workspaceJson(proposal, 201);
      const { result, proof, guardedWrites, workingMaterial } = proposal;
      if (result.type === "article")
        throw new WorkspaceError(
          400,
          "article_workflow",
          "Подтвердите сохранение в редакторе статей."
        );
      const data = parseWorkspace(draftDataSchemas[result.type], result.data);
      if (workingMaterial)
        guardedWrites.push(guardOwnWorkingMaterial(user, workingMaterial));
      const item = await createWorkspaceDraft(
        user,
        { type: result.type, data },
        operation,
        { proof, guardedWrites, intent }
      );
      return workspaceJson(item, 201);
    }
    const input = parseWorkspace(draftCreateSchema, body);
    const operation = workspaceOperation(user.id, "draft:create:manual", input);
    const prior = await replayWorkspaceDraftCreation(user, operation);
    if (prior) return workspaceJson(prior, 201);
    if (input.type === "knowledge_candidate")
      await validateEditorImportCandidate(user, input.previewId, input.data);
    const refs = "sources" in input ? (input.sources ?? []) : [];
    if (refs.length)
      currentSelectedSources(
        await loadEditorCatalog(user, request.signal),
        refs
      );
    const item = await createWorkspaceDraft(user, input, operation, {
      proof: { evidence: [], gaps: [], sourceRefs: refs },
      guardedWrites: await editorSourceWriteGuards(user, refs),
    });
    after(() => sweepWorkspaceDeletions(user.id).catch(() => undefined));
    return workspaceJson(item, 201);
  });
}
