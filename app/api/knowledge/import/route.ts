import { requireImportAccess } from "@/lib/editor-import-access";
import { readImportMultipart } from "@/lib/editor-import-multipart";
import { buildImportPreview } from "@/lib/editor-import-preview";
import { workspaceJson, workspaceRoute } from "@/lib/editor-workspace-http";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return workspaceRoute(request, async (user) => {
    requireImportAccess(user);
    const { dataClass, file } = await readImportMultipart(request);
    return workspaceJson(await buildImportPreview(user, dataClass, file), 201);
  });
}
