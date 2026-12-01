import type {
  AgentSkill,
  DraftDataMap,
  DraftType,
} from "./validation/editor-workspace";
import type { z } from "zod";
import type {
  articleProposalSchema,
  locatorSchema,
} from "./validation/editor-workspace";

export type EditorSourceSummary = {
  cardId: string;
  versionId: string;
  title: string;
  type: string;
  href: string;
};
export type EditorEvidence = {
  evidenceId: string;
  cardId: string;
  versionId: string;
  fieldPath: string;
  title: string;
  label: string;
  quote: string;
  href: string;
};
export type EditorProposal = {
  field: string;
  text: string;
  evidenceIds: string[];
};
export type EditorSourceStatus = "current" | "stale" | "none";
export type EditorResultData = Omit<DraftDataMap, "knowledge_candidate"> & {
  article: z.infer<typeof articleProposalSchema>;
};
export type EditorResult = {
  [K in AgentSkill]: {
    type: K;
    data: EditorResultData[K];
    evidence: EditorEvidence[];
    gaps: string[];
    proposals: EditorProposal[];
  };
}[AgentSkill];
export type EditorRunState =
  | "pending"
  | "running"
  | "ready"
  | "needs_input"
  | "failed"
  | "cancelled";
export type EditorRunStage =
  | "queued"
  | "gathering"
  | "writing"
  | "verifying"
  | "complete";
export type EditorRunDto = {
  runId: string;
  runRevision: number;
  state: EditorRunState;
  stage: EditorRunStage;
  stageLabel: string;
  skill: AgentSkill;
  attempt: number;
  result?: EditorResult;
  question?: string;
  errorCode?: string;
  retryAt?: string;
  workingMaterial?: { draftId: string; revision: number };
};
export type EditorDraftSummary = {
  id: string;
  type: DraftType;
  title: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
};
export type EditorDraftDto = EditorDraftSummary & {
  data: DraftDataMap[DraftType];
  evidence: EditorEvidence[];
  gaps: string[];
  sourceStatus: EditorSourceStatus;
  references?: EditorSourceSummary[];
  history: { revision: number; createdAt: string }[];
  historyCursor?: string;
};
export type WorkspaceImportPreview = {
  ownerId: string;
  key: string;
  expiresAt: number;
  dataClass: "shareable" | "restricted";
  sha256: string;
  excerpts: {
    id: string;
    quote: string;
    locator: z.infer<typeof locatorSchema>;
  }[];
};
