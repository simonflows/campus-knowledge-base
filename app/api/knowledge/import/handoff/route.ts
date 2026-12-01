import { requireImportAccess } from "@/lib/editor-import-access";
import {
  handoffImportCandidate,
  handoffImportSchema,
} from "@/lib/editor-import-handoff";
import {
  parseWorkspace,
  workspaceBody,
  workspaceJson,
  workspaceRoute,
} from "@/lib/editor-workspace-http";

export async function POST(request: Request) {
  return workspaceRoute(request, async (user) => {
    requireImportAccess(user);
    const input = parseWorkspace(
      handoffImportSchema,
      await workspaceBody(request, 150_000)
    );
    return workspaceJson(await handoffImportCandidate(user, input), 201);
  });
}
