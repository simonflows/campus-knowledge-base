import path from "node:path";
import { fileURLToPath } from "node:url";
import { runFullDemo } from "./local-demo.mjs";

if (process.platform !== "win32" || !process.env.LOCALAPPDATA) {
  throw new Error("Для локального просмотра нужны Windows и инструменты демо из README.");
}
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const data = path.join(process.env.LOCALAPPDATA, "CanonInterface140Preview", "CampusKnowledgeDemoData");
process.env.CAMPUS_EDITOR_WORKSPACE_ENABLED = "true";
process.exitCode = await runFullDemo(root, path.join(root, "node_modules/next/dist/bin/next"), "http://127.0.0.1:8080", undefined, data);
