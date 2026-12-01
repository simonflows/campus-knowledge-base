import { editorRuns } from "@/lib/editor-agent-runs";
import {
  parseWorkspace,
  workspaceBody,
  workspaceJson,
  workspaceRoute,
} from "@/lib/editor-workspace-http";
import { runCreateSchema } from "@/lib/validation/editor-workspace";

export async function POST(request: Request) {
  return workspaceRoute(request, async (user) => {
    const input = parseWorkspace(runCreateSchema, await workspaceBody(request));
    return workspaceJson(await editorRuns.start(user, input), 201);
  });
}
