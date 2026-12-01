import { editorRuns } from "@/lib/editor-agent-runs";
import {
  parseWorkspace,
  workspaceBody,
  workspaceJson,
  workspaceRoute,
} from "@/lib/editor-workspace-http";
import {
  runActionSchema,
  runIdSchema,
} from "@/lib/validation/editor-workspace";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  return workspaceRoute(request, async (user) => {
    const id = parseWorkspace(runIdSchema, (await params).id);
    const input = parseWorkspace(runActionSchema, await workspaceBody(request));
    return workspaceJson(await editorRuns.cancel(user, id, input));
  });
}
