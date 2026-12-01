import { createHash } from "node:crypto";
import { z } from "zod";
import type { SessionUser } from "./auth";
import { getUniversityById } from "./knowledge";
import type {
  EditorModelMessage,
  EditorToolCall,
  EditorToolDefinition,
} from "./editor-agent-transport";
import { EditorModelError } from "./editor-agent-transport";
import {
  evidenceSelectionSchema,
  projectEditorModelSource,
  safeEditorText,
  supportedEditorStatement,
  type EditorProjectedSource,
} from "./editor-agent-evidence";
import {
  currentSelectedSources,
  getEditorApprovedBlock,
  selectEditorSources,
  type EditorCatalog,
  type EditorSourceRef,
} from "./editor-agent-sources";
import { getOwnWorkingMaterial } from "./editor-workspace-drafts";
import {
  missingWorkspaceItem,
  WorkspaceError,
  workspaceGet,
} from "./editor-workspace-store";
import type {
  EditorProposal,
  WorkspaceImportPreview,
} from "./editor-workspace-types";
import {
  draftDataSchemas,
  workspaceIdSchema,
  workspaceVersionSchema,
  type RunInput,
} from "./validation/editor-workspace";

const toolSchemas = {
  search_sources: z.strictObject({
    query: z.string().trim().min(1).max(240).refine(safeEditorText),
    type: workspaceIdSchema.optional(),
    university: z.string().trim().max(120).refine(safeEditorText).optional(),
  }),
  read_source: z.strictObject({
    cardId: workspaceIdSchema,
    versionId: workspaceIdSchema,
    fields: z
      .array(workspaceIdSchema)
      .min(1)
      .max(6)
      .refine((fields) => new Set(fields).size === fields.length),
  }),
  read_working_material: z.strictObject({
    revision: workspaceVersionSchema.optional(),
  }),
  propose_change: z.strictObject({
    field: z.enum(["text", "scene_line", "scene_caption"]),
    text: z.string().min(1).max(1_000).refine(safeEditorText),
    evidenceId: z.string().regex(/^[a-f0-9]{24}$/),
  }),
  check_evidence: z.strictObject({
    claims: z.array(evidenceSelectionSchema).min(1).max(6),
  }),
};
type ToolName = keyof typeof toolSchemas;
const toolDescriptions: Record<ToolName, string> = {
  search_sources:
    "Поиск по доступным полям текущих утверждённых источников. Ищите организацию, статус или контур. Опционально уточните тип или вуз.",
  read_source:
    "Открывает одно из предложенных оснований. Передайте точные cardId, versionId и имена нужных полей из списка.",
  read_working_material:
    "Показывает форму собственного материала или выбранного блока. Только явно переданные разрешённые выдержки файла включают текст. Эти сведения не подтверждают факты.",
  propose_change:
    "Предлагает, но не сохраняет замену текста своего материала. Нужен проверенный evidenceId.",
  check_evidence:
    "Проверяет дословность цитат и допустимость выбранных формулировок по открытым evidenceId.",
};
function toolDefinition(name: ToolName): EditorToolDefinition {
  return {
    type: "function",
    function: {
      name,
      description: toolDescriptions[name],
      parameters: z.toJSONSchema(toolSchemas[name]),
    },
  };
}
const toolDefinitions = {
  search_sources: toolDefinition("search_sources"),
  read_source: toolDefinition("read_source"),
  read_working_material: toolDefinition("read_working_material"),
  propose_change: toolDefinition("propose_change"),
  check_evidence: toolDefinition("check_evidence"),
};

export type EditorReadMaterial =
  | {
      kind: "draft";
      revision: number;
      type: string;
      text: string;
      videoTiming?: {
        durationSeconds: number;
        scenes: { startSeconds: number; endSeconds: number; shot?: string }[];
      };
    }
  | {
      kind: "article_block" | "file_excerpt";
      type?: undefined;
      revision?: undefined;
      text: string;
    };

export async function resolveEditorMaterial(
  user: SessionUser,
  input: RunInput
): Promise<EditorReadMaterial | null> {
  if (input.workingMaterial) {
    const { type, data } = await getOwnWorkingMaterial(
      user,
      input.workingMaterial
    );
    if (type === "knowledge_candidate")
      throw new WorkspaceError(
        403,
        "data_class",
        "Выберите разрешённые выдержки документа."
      );
    const video =
      type === "video_script"
        ? draftDataSchemas.video_script.parse(data)
        : null;
    return {
      kind: "draft",
      type,
      revision: input.workingMaterial.revision,
      text: JSON.stringify(data),
      ...(video && {
        videoTiming: {
          durationSeconds: video.durationSeconds,
          scenes: video.scenes.map(({ startSeconds, endSeconds, shot }) => ({
            startSeconds,
            endSeconds,
            shot,
          })),
        },
      }),
    };
  }
  if (input.approvedBlock) {
    const chunks = await getEditorApprovedBlock(input.approvedBlock);
    return {
      kind: "article_block",
      text: JSON.stringify(chunks),
    };
  }
  if (input.importMaterial) {
    const { canUseEditorImport } = await import("./editor-import-access");
    if (!canUseEditorImport(user))
      throw new WorkspaceError(
        403,
        "forbidden",
        "Недостаточно прав для импорта."
      );
    const { previewId, excerptIds } = input.importMaterial;
    const preview = await workspaceGet<WorkspaceImportPreview>(
      user.id,
      "import-preview#" + previewId
    );
    if (!preview) throw missingWorkspaceItem();
    if (preview.dataClass !== "shareable" || !input.allowModel)
      throw new WorkspaceError(
        403,
        "data_class",
        "Этот материал доступен для локальной ручной работы."
      );
    const chosen = excerptIds.map((id) =>
      preview.excerpts.find((item) => item.id === id)
    );
    if (chosen.some((item) => !item)) throw missingWorkspaceItem();
    const text = JSON.stringify(
      chosen.map((item) => ({ quote: item!.quote, locator: item!.locator }))
    );
    if (Buffer.byteLength(text) > 5_000)
      throw new WorkspaceError(
        413,
        "context_too_large",
        "Выберите более короткие выдержки документа."
      );
    return { kind: "file_excerpt", text };
  }
  return null;
}

export type EditorToolExchange = {
  id: string;
  name: ToolName;
  args: Record<string, unknown>;
  result: unknown;
};
export type EditorToolState = {
  policy?: number;
  offered: EditorSourceRef[];
  opened: string[];
  changes: EditorProposal[];
  exchanges: EditorToolExchange[];
};

export const editorToolPolicy = 2;
export const emptyEditorTools = (): EditorToolState => ({
  policy: editorToolPolicy,
  offered: [],
  opened: [],
  changes: [],
  exchanges: [],
});
export function allowedEditorTools(
  input: RunInput,
  material: EditorReadMaterial | null
) {
  const options = [
    toolDefinitions.search_sources,
    toolDefinitions.read_source,
    toolDefinitions.check_evidence,
  ];
  if (material) options.push(toolDefinitions.read_working_material);
  if (material?.type === "post" || material?.type === "video_script")
    options.push(toolDefinitions.propose_change);
  return options;
}

const opaqueId = (value: string) =>
  createHash("sha256").update(value).digest("hex").slice(0, 24);

const modelRef = ({ cardId, versionId }: EditorSourceRef) => ({
  cardId: opaqueId(cardId),
  versionId: opaqueId(cardId + "\0" + versionId),
});

const modelCardTypes = new Set([
  "project",
  "laboratory",
  "campus",
  "university",
  "custom",
]);
const modelSources = (sources: EditorProjectedSource[]) =>
  sources
    .filter(({ type }) => modelCardTypes.has(type))
    .map(projectEditorModelSource)
    .filter(({ facts }) => facts.length);

const simpleSource = ({
  cardId,
  versionId,
  title,
  type,
  facts,
}: EditorProjectedSource) => ({
  ...modelRef({ cardId, versionId }),
  ...(title && { title }),
  type,
  fields: facts.map((fact) => fact.fieldPath).slice(0, 32),
});

export function editorModelMaterial(material: EditorReadMaterial | null) {
  if (!material) return null;
  const { kind, revision, type } = material;
  return {
    kind,
    revision,
    type,
    ...(kind === "file_excerpt" && { text: material.text }),
    ...(kind === "draft" &&
      material.videoTiming && {
        sceneCount: material.videoTiming.scenes.length,
        durationSeconds: material.videoTiming.durationSeconds,
      }),
  };
}

export function executeEditorToolCalls(
  calls: EditorToolCall[],
  state: EditorToolState,
  catalog: EditorCatalog,
  input: RunInput,
  material: EditorReadMaterial | null
): EditorToolState {
  if (state.exchanges.length + calls.length > 6)
    throw new EditorModelError("model_invalid");
  const next = structuredClone(state);
  const allowed = new Set(
    allowedEditorTools(input, material).map((tool) => tool.function.name)
  );
  const selected = currentSelectedSources(catalog, input.sources);
  const scoped = {
    ...catalog,
    sources: modelSources(selected.length ? selected : catalog.sources),
    universities: new Map(
      [...catalog.universities].map(([cardId, ids]) => [
        cardId,
        ids.filter((id) => getUniversityById(id)),
      ])
    ),
  };
  for (const { id, name, args } of calls) {
    if (!allowed.has(name) || next.exchanges.some((item) => item.id === id))
      throw new EditorModelError("model_invalid");
    switch (name as ToolName) {
      case "search_sources": {
        const criteria = toolSchemas.search_sources.safeParse(args);
        if (!criteria.success) throw new EditorModelError("model_invalid");
        const sources = selectEditorSources(
          scoped,
          criteria.data.query,
          criteria.data
        );
        for (const { cardId, versionId } of sources)
          if (!next.offered.some((ref) => ref.cardId === cardId))
            next.offered.push({ cardId, versionId });
        next.exchanges.push({
          id,
          name: "search_sources",
          args: criteria.data,
          result: sources.map(simpleSource),
        });
        break;
      }
      case "read_source": {
        const request = toolSchemas.read_source.safeParse(args);
        if (!request.success) throw new EditorModelError("model_invalid");
        const { cardId, versionId, fields } = request.data;
        const ref = [...next.offered, ...input.sources].find((candidate) => {
          const projected = modelRef(candidate);
          return (
            projected.cardId === cardId && projected.versionId === versionId
          );
        });
        if (!ref) throw new EditorModelError("model_invalid");
        const [source] = currentSelectedSources(scoped, [ref]);
        const facts = fields.map((field) =>
          source.facts.find((fact) => fact.fieldPath === field)
        );
        if (facts.some((fact) => !fact))
          throw new EditorModelError("model_invalid");
        const opened = new Set([
          ...next.opened,
          ...facts.flatMap((fact) => (fact ? [fact.evidenceId] : [])),
        ]);
        if (opened.size > 24) throw new EditorModelError("model_invalid");
        next.opened = [...opened];
        next.exchanges.push({
          id,
          name: "read_source",
          args: request.data,
          result: facts.map((fact) => ({
            evidenceId: fact!.evidenceId,
            label: fact!.label,
            quote: fact!.text,
          })),
        });
        break;
      }
      case "read_working_material": {
        const request = toolSchemas.read_working_material.safeParse(args);
        if (
          !request.success ||
          !material ||
          request.data.revision !== material.revision
        )
          throw new EditorModelError("model_invalid");
        // Context is read afresh only when replaying the authorized tool call.
        next.exchanges.push({
          id,
          name: "read_working_material",
          args: request.data,
          result: null,
        });
        break;
      }
      case "propose_change": {
        const request = toolSchemas.propose_change.safeParse(args);
        if (
          !request.success ||
          !material ||
          (material.type === "post"
            ? request.data.field !== "text"
            : request.data.field === "text")
        )
          throw new EditorModelError("model_invalid");
        const { evidenceId, text, field } = request.data;
        const proof = [...scoped.sources]
          .flatMap((source) => source.facts)
          .find((fact) => fact.evidenceId === evidenceId);
        const accepted = Boolean(
          next.opened.includes(evidenceId) && proof?.text === text
        );
        if (accepted)
          next.changes.push({ field, text, evidenceIds: [evidenceId] });
        next.exchanges.push({
          id,
          name: "propose_change",
          args: accepted ? request.data : { evidenceId, field, text: "" },
          result: { accepted },
        });
        break;
      }
      case "check_evidence": {
        const request = toolSchemas.check_evidence.safeParse(args);
        if (!request.success) throw new EditorModelError("model_invalid");
        const facts = scoped.sources.flatMap((source) =>
          source.facts.map((fact) => ({ source, fact }))
        );
        const results = request.data.claims.map((pick) => {
          const candidate = facts.find(
            ({ fact }) =>
              fact.evidenceId === pick.evidenceId &&
              next.opened.includes(pick.evidenceId)
          );
          const matches = candidate && candidate.fact.text === pick.quote;
          const supported =
            matches &&
            (!pick.statement ||
              supportedEditorStatement(
                pick.statement,
                {
                  evidenceId: pick.evidenceId,
                  quote: pick.quote,
                  cardId: candidate.source.cardId,
                  versionId: candidate.source.versionId,
                  title: candidate.source.title,
                  href: candidate.source.href,
                  fieldPath: candidate.fact.fieldPath,
                  label: candidate.fact.label,
                },
                catalog.cards
              ));
          return {
            evidenceId: pick.evidenceId,
            supported: Boolean(supported),
            ...(supported && {
              quote: pick.quote,
              ...(pick.statement && { statement: pick.statement }),
            }),
          };
        });
        next.exchanges.push({
          id,
          name: "check_evidence",
          args: {
            claims: results.map(({ evidenceId, quote, statement }) => ({
              evidenceId,
              quote: quote ?? "",
              statement,
            })),
          },
          result: results.map(({ evidenceId, supported }) => ({
            evidenceId,
            supported,
          })),
        });
        break;
      }
    }
  }
  return next;
}

export function editorToolMessages(
  exchanges: EditorToolExchange[],
  material: EditorReadMaterial | null
): EditorModelMessage[] {
  return exchanges.flatMap(
    ({ id, name, args, result }): EditorModelMessage[] => [
      {
        role: "assistant",
        tool_calls: [
          {
            id,
            type: "function",
            function: { name, arguments: JSON.stringify(args) },
          },
        ],
      },
      {
        role: "tool",
        tool_call_id: id,
        content: JSON.stringify(
          name === "read_working_material"
            ? editorModelMaterial(material)
            : result
        ),
      },
    ]
  );
}

export function initiallyOfferedSources(
  catalog: EditorCatalog,
  input: RunInput,
  material?: EditorReadMaterial | null
) {
  const query = [input.brief, material?.text.slice(0, 3_000)]
    .filter(Boolean)
    .join(" ");
  return input.sources.length
    ? currentSelectedSources(catalog, input.sources)
    : query
      ? selectEditorSources(catalog, query)
      : [];
}

export function editorSourceMenu(sources: EditorProjectedSource[]) {
  return modelSources(sources).slice(0, 6).map(simpleSource);
}

export function editorModelFacts(sources: EditorProjectedSource[]) {
  return sources.flatMap((source) =>
    source.facts.map((fact) => ({ ...modelRef(source), ...fact }))
  );
}
export function editorFinalSources(
  catalog: EditorCatalog,
  selection: EditorSourceRef[],
  state: EditorToolState,
  explicit: EditorSourceRef[]
) {
  const candidates = modelSources(currentSelectedSources(catalog, selection));
  const opened = new Set(state.opened);
  const openedFirst = candidates.filter(({ facts }) =>
    facts.some(({ evidenceId }) => opened.has(evidenceId))
  );
  const explicitIds = new Set(explicit.map(({ cardId }) => cardId));
  const ranked = [
    ...openedFirst,
    ...candidates.filter(
      (source) =>
        !openedFirst.includes(source) && explicitIds.has(source.cardId)
    ),
  ].slice(0, 6);
  // Opened facts get the budget first; explicit facts fill the remaining slots.
  const retained = new Set(state.opened);
  for (const source of ranked) {
    if (!explicitIds.has(source.cardId)) continue;
    for (const { evidenceId } of source.facts.slice(0, 4)) {
      if (retained.size === 24) break;
      retained.add(evidenceId);
    }
  }
  return ranked
    .map((source) => ({
      ...source,
      facts: source.facts.filter(({ evidenceId }) => retained.has(evidenceId)),
    }))
    .filter(({ facts }) => facts.length);
}
