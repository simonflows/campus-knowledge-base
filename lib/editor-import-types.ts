import type { z } from "zod";
import type {
  locatorSchema,
  KnowledgeCandidate,
} from "./validation/editor-workspace";
import type { WorkspaceRow } from "./editor-workspace-store";

export type ImportExcerpt = {
  id: string;
  quote: string;
  locator: z.infer<typeof locatorSchema>;
};
export type ImportExtract = {
  format: "txt" | "docx" | "pdf";
  bytes: number;
  sha256: string;
  excerpts: ImportExcerpt[];
  pages?: number;
  characters: number;
  truncated: boolean;
};
export type ImportDataClass = "shareable" | "restricted";
export type ImportPreviewRow = WorkspaceRow &
  ImportExtract & { dataClass: "shareable"; expiresAt: number };
export type ImportPlacement = {
  cardType: string;
  folderId: string;
  label: string;
};
export type ImportMatch = NonNullable<KnowledgeCandidate["match"]> & {
  title: string;
  canRequest: boolean;
};
export type ImportCandidatePreview = {
  data: KnowledgeCandidate;
  requiresPlacement: boolean;
  matches: ImportMatch[];
};
export type ImportPreview = ImportExtract & {
  id: string;
  dataClass: ImportDataClass;
  repeated?: boolean;
  candidates: ImportCandidatePreview[];
  placements: ImportPlacement[];
};
