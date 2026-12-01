import { requireImportAccess } from "@/lib/editor-import-access";
import {
  importModelSchema,
  suggestImportPlacement,
} from "@/lib/editor-import-preview";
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
      importModelSchema,
      await workspaceBody(request, 2_000)
    );
    return workspaceJson(
      await suggestImportPlacement(user, input, request.signal)
    );
  });
}
