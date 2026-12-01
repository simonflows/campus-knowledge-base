import { z } from "zod";
import {
  loadEditorCatalog,
  selectEditorSources,
  sourceSummaries,
} from "@/lib/editor-agent-sources";
import {
  parseWorkspace,
  workspaceJson,
  workspaceRoute,
} from "@/lib/editor-workspace-http";
import { workspaceIdSchema } from "@/lib/validation/editor-workspace";

const sourceQuery = z
  .strictObject({
    card: workspaceIdSchema.optional(),
    version: workspaceIdSchema.optional(),
    q: z.string().trim().max(240).optional(),
  })
  .refine(({ card, version }) => Boolean(card) || !version);

export async function GET(request: Request) {
  return workspaceRoute(request, async (user) => {
    const params = new URL(request.url).searchParams;
    const { card, version, q } = parseWorkspace(
      sourceQuery,
      Object.fromEntries(params)
    );
    const catalog = await loadEditorCatalog(user, request.signal);
    const sources = card
      ? catalog.sources.filter(
          (item) =>
            item.cardId === card && (!version || item.versionId === version)
        )
      : selectEditorSources(catalog, q ?? "", { limit: 50 });
    return workspaceJson({ sources: sourceSummaries(sources) });
  });
}
