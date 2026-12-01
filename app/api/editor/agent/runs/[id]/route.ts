import { editorRuns } from "@/lib/editor-agent-runs";
import {
  parseWorkspace,
  workspaceJson,
  workspaceRoute,
} from "@/lib/editor-workspace-http";
import { runIdSchema } from "@/lib/validation/editor-workspace";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  return workspaceRoute(request, async (user) =>
    workspaceJson(
      await editorRuns.read(
        user,
        parseWorkspace(runIdSchema, (await params).id)
      )
    )
  );
}
