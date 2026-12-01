import { editorRuns } from "@/lib/editor-agent-runs";
import {
  parseWorkspace,
  workspaceBody,
  workspaceJson,
  workspaceRoute,
} from "@/lib/editor-workspace-http";
import { runRetrySchema, runIdSchema } from "@/lib/validation/editor-workspace";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  return workspaceRoute(request, async (user) => {
    const id = parseWorkspace(runIdSchema, (await params).id);
    const input = parseWorkspace(runRetrySchema, await workspaceBody(request));
    return workspaceJson(await editorRuns.retry(user, id, input));
  });
}
