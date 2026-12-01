import { POST as prepareImport } from "@/app/api/knowledge/import/route";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return prepareImport(request);
}
