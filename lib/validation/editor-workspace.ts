import { z } from "zod";

export const workspaceIdSchema = z.string().regex(/^[A-Za-z0-9._:-]{1,160}$/);
export const mediaIdSchema = z.string().regex(/^media-[a-f0-9-]{36}$/);
export const runIdSchema = z.string().uuid();
export const workspaceVersionSchema = z.number().int().positive().max(999_999);
export const operationKeySchema = z.string().regex(/^[A-Za-z0-9._:-]{8,100}$/);
export const sourceRefSchema = z.strictObject({
  cardId: workspaceIdSchema,
  versionId: workspaceIdSchema,
});
export const locatorSchema = z
  .strictObject({
    type: z.enum(["line", "paragraph", "cell", "page"]),
    index: z.number().int().nonnegative(),
    start: z.number().int().nonnegative(),
    end: z.number().int().positive(),
    row: z.number().int().nonnegative().optional(),
    column: z.number().int().nonnegative().optional(),
  })
  .refine(({ start, end }) => end > start);

const title = z.string().trim().max(250);
const short = z.string().trim().max(600);
const paragraph = z.string().trim().max(4_000);
const duration = z.number().int().min(1).max(3_600);
const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);

export const knowledgeCandidateSchema = z.strictObject({
  title,
  cardType: workspaceIdSchema,
  folderId: z
    .string()
    .max(250)
    .regex(/^[A-Za-z0-9._:-]+(?:\/[A-Za-z0-9._:-]+)*$/u),
  sha256: sha256Schema,
  fields: z
    .array(
      z.strictObject({
        path: workspaceIdSchema,
        value: paragraph,
        excerptId: workspaceIdSchema,
        locator: locatorSchema,
        quote: z.string().min(1).max(3_000),
      })
    )
    .max(24)
    .refine(
      (fields) =>
        new Set(fields.map((field) => field.path)).size === fields.length
    ),
  gaps: z.array(short).max(24),
  match: sourceRefSchema.optional(),
});

export const draftDataSchemas = {
  post: z.strictObject({
    title,
    channel: short,
    text: z.string().trim().max(20_000),
  }),
  video_script: z
    .strictObject({
      title,
      durationSeconds: duration,
      scenes: z
        .array(
          z.strictObject({
            startSeconds: z.number().int().nonnegative(),
            endSeconds: duration,
            shot: paragraph,
            line: paragraph,
            caption: short,
          })
        )
        .max(30),
    })
    .refine(
      ({ durationSeconds, scenes }) =>
        scenes.every(
          (scene, index) =>
            scene.endSeconds > scene.startSeconds &&
            scene.endSeconds <= durationSeconds &&
            (index === 0 || scene.startSeconds >= scenes[index - 1].endSeconds)
        ),
      "Проверьте порядок и длительность сцен"
    ),
  brief: z.strictObject({
    title,
    summary: paragraph,
    facts: z.array(paragraph).max(24),
  }),
  interview: z.strictObject({
    title,
    questions: z
      .array(
        z.strictObject({
          topic: short,
          question: paragraph,
          followUp: paragraph,
        })
      )
      .max(8),
  }),
  speech: z
    .strictObject({
      title,
      durationSeconds: duration,
      intro: paragraph,
      conclusion: paragraph,
      points: z
        .array(z.strictObject({ text: paragraph, seconds: duration }))
        .max(5),
    })
    .refine(
      ({ durationSeconds, points }) =>
        points.reduce((seconds, point) => seconds + point.seconds, 0) <=
        durationSeconds
    ),
  explain: z.strictObject({
    title,
    text: z.string().trim().max(20_000),
    glossary: z
      .array(z.strictObject({ term: short, meaning: paragraph }))
      .max(12),
  }),
  gaps: z.strictObject({
    title,
    items: z
      .array(
        z.strictObject({
          question: paragraph,
          basis: paragraph,
          askRole: short,
        })
      )
      .max(12),
  }),
  knowledge_candidate: knowledgeCandidateSchema,
};

export const articleProposalSchema = z.strictObject({
  title,
  lead: paragraph,
  sections: z
    .array(z.strictObject({ heading: short, body: paragraph }))
    .max(12),
});
export const draftTypeSchema = z.enum([
  "post",
  "video_script",
  "brief",
  "interview",
  "speech",
  "explain",
  "gaps",
  "knowledge_candidate",
]);
export const agentSkillSchema = z.enum([
  "article",
  "post",
  "video_script",
  "brief",
  "interview",
  "speech",
  "explain",
  "gaps",
]);
export type DraftType = z.infer<typeof draftTypeSchema>;
export type AgentSkill = z.infer<typeof agentSkillSchema>;
export type KnowledgeCandidate = z.infer<typeof knowledgeCandidateSchema>;
export type DraftDataMap = {
  [K in DraftType]: z.infer<(typeof draftDataSchemas)[K]>;
};
export type DraftData = DraftDataMap[DraftType];

const idempotencyKey = operationKeySchema;
const sourceListSchema = z
  .array(sourceRefSchema)
  .max(6)
  .refine(
    (items) => new Set(items.map(({ cardId }) => cardId)).size === items.length
  );
const sources = sourceListSchema.optional();
const versionMutation = { revision: workspaceVersionSchema, idempotencyKey };
const runMutation = { runRevision: workspaceVersionSchema, idempotencyKey };
export const draftCreateSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("post"),
    data: draftDataSchemas.post,
    idempotencyKey,
    sources,
  }),
  z.strictObject({
    type: z.literal("video_script"),
    data: draftDataSchemas.video_script,
    idempotencyKey,
    sources,
  }),
  z.strictObject({
    type: z.literal("brief"),
    data: draftDataSchemas.brief,
    idempotencyKey,
    sources,
  }),
  z.strictObject({
    type: z.literal("interview"),
    data: draftDataSchemas.interview,
    idempotencyKey,
    sources,
  }),
  z.strictObject({
    type: z.literal("speech"),
    data: draftDataSchemas.speech,
    idempotencyKey,
    sources,
  }),
  z.strictObject({
    type: z.literal("explain"),
    data: draftDataSchemas.explain,
    idempotencyKey,
    sources,
  }),
  z.strictObject({
    type: z.literal("gaps"),
    data: draftDataSchemas.gaps,
    idempotencyKey,
    sources,
  }),
  z.strictObject({
    type: z.literal("knowledge_candidate"),
    data: knowledgeCandidateSchema,
    idempotencyKey,
    previewId: workspaceIdSchema,
  }),
]);
export const draftFromRunSchema = z.strictObject({
  runId: runIdSchema,
  ...runMutation,
});
export const draftPatchSchema = z
  .strictObject({
    ...versionMutation,
    data: z.record(z.string(), z.unknown()),
    previewId: workspaceIdSchema.optional(),
    runId: runIdSchema.optional(),
    runRevision: workspaceVersionSchema.optional(),
  })
  .refine(({ runId, runRevision }) => Boolean(runId) === Boolean(runRevision));
export const draftDeleteSchema = z.strictObject(versionMutation);
export const runActionSchema = z.strictObject(runMutation);
const modelChoice = {
  mode: z.enum(["model", "local"]).default("model"),
  allowModel: z.boolean().default(false),
};
const refineConsent = ({
  mode,
  allowModel,
}: {
  mode: string;
  allowModel: boolean;
}) => mode === "local" || allowModel;
export const runCreateSchema = z
  .strictObject({
    skill: agentSkillSchema,
    brief: z.string().trim().max(3_000),
    sources: sourceListSchema.default([]),
    workingMaterial: z
      .strictObject({
        draftId: mediaIdSchema,
        revision: workspaceVersionSchema,
      })
      .optional(),
    approvedBlock: z
      .strictObject({
        articleId: workspaceIdSchema,
        revisionId: workspaceIdSchema,
        chunkIds: z
          .array(workspaceIdSchema)
          .min(1)
          .max(6)
          .refine((ids) => new Set(ids).size === ids.length),
      })
      .optional(),
    importMaterial: z
      .strictObject({
        previewId: workspaceIdSchema,
        excerptIds: z
          .array(workspaceIdSchema)
          .min(1)
          .max(6)
          .refine((ids) => new Set(ids).size === ids.length),
      })
      .optional(),
    audience: short.optional(),
    channel: short.optional(),
    durationSeconds: duration.optional(),
    idempotencyKey,
    ...modelChoice,
  })
  .refine(refineConsent)
  .refine(
    ({ brief, sources, workingMaterial, approvedBlock, importMaterial }) =>
      Boolean(
        brief ||
        sources.length ||
        workingMaterial ||
        approvedBlock ||
        importMaterial
      )
  )
  .refine(
    ({ workingMaterial, approvedBlock, importMaterial }) =>
      [workingMaterial, approvedBlock, importMaterial].filter(Boolean).length <=
      1
  )
  .refine(
    ({ mode, skill }) =>
      mode !== "local" || skill === "brief" || skill === "gaps"
  );
export const runRetrySchema = z
  .strictObject({
    ...runMutation,
    brief: z.string().trim().max(3_000).optional(),
    ...modelChoice,
  })
  .refine(refineConsent);
export type RunInput = z.infer<typeof runCreateSchema>;
