import "next/dist/server/node-environment-baseline";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { DeleteCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { articleSeed } from "../lib/articles";
import type { SessionUser } from "../lib/auth";
import { docClient } from "../lib/db";
import {
  getEditorApprovedBlock,
  type EditorCatalog,
} from "../lib/editor-agent-sources";
import {
  editorFinalModel,
  EditorModelError,
  type EditorModel,
  type EditorModelReply,
} from "../lib/editor-agent-transport";
import { projectEditorSources } from "../lib/editor-agent-evidence";
import { createEditorRunService } from "../lib/editor-agent-runs";
import { TableName } from "../lib/schema";
import {
  cleanupWorkspaceDeletion,
  createWorkspaceDraft,
  deleteWorkspaceDraft,
  getWorkspaceDraft,
  listWorkspaceDrafts,
  updateWorkspaceDraft,
} from "../lib/editor-workspace-drafts";
import {
  WorkspaceError,
  workspaceGet,
  workspaceOperation,
  workspacePut,
  workspaceQuery,
  workspaceTable,
  workspaceTransact,
} from "../lib/editor-workspace-store";
import { runCreateSchema } from "../lib/validation/editor-workspace";
import { requireFixtureDatabase } from "./qa-fixture";

const op = (prefix: string) => prefix + "-" + randomUUID();
const actor = (role: SessionUser["role"]): SessionUser => ({
  id: op("qa-editor"),
  name: "Изолированный редактор",
  role,
  organization: "QA",
  position: "",
  ownershipLabel: "",
  ownerAliases: [],
  organizationAliases: [],
});
const modelUsage = { inputTokens: 110, outputTokens: 30 };
const simulatedCatalog: EditorCatalog = {
  cards: [],
  universities: new Map([["fixture-joint", ["midis", "susu"]]]),
  sources: projectEditorSources([
    {
      id: "s1",
      cardId: "fixture-joint",
      versionId: "fixture-v1",
      title: "Тренажёр",
      type: "project",
      href: "/knowledge?card=fixture-joint&version=fixture-v1",
      constraints: [],
      facts: [
        { id: "f1", field: "title", label: "Название", text: "Тренажёр" },
        {
          id: "f2",
          field: "participantUniversityIds.0",
          label: "Вуз",
          text: "МИДиС",
        },
        {
          id: "f3",
          field: "participantUniversityIds.1",
          label: "Вуз",
          text: "ЮУрГУ",
        },
        {
          id: "f4",
          field: "readinessStage",
          label: "Стадия",
          text: "Прототип",
        },
      ],
    },
  ]),
};
const hasStatus = (status: number) => (error: unknown) =>
  error instanceof WorkspaceError && error.status === status;

test("DynamoDB: use an eligible approved article block and reject unavailable excerpts explicitly", async (testContext) => {
  await requireFixtureDatabase();
  const articleId = op("qa-editor-approved-block");
  const revisionId = op("revision");
  const valid = "В тексте описан проверенный ход испытаний.";
  await docClient.send(
    new PutCommand({
      TableName: TableName.ARTICLES,
      Item: {
        ...articleSeed[0],
        id: articleId,
        approval: {
          revisionId,
          approvedBy: "qa-fixture",
          approvedAt: new Date().toISOString(),
        },
        sections: [
          {
            id: "qa-section",
            heading: "Сведения",
            level: 2,
            chunks: [
              { id: "valid", content: valid },
              { id: "empty", content: "   " },
              { id: "long", content: "Образец. ".repeat(150) },
            ],
          },
        ],
      },
      ConditionExpression: "attribute_not_exists(id)",
    })
  );
  testContext.after(async () => {
    await docClient.send(
      new DeleteCommand({
        TableName: TableName.ARTICLES,
        Key: { id: articleId },
      })
    );
  });
  const ref = { articleId, revisionId };
  assert.deepEqual(
    await getEditorApprovedBlock({ ...ref, chunkIds: ["valid"] }),
    [{ sectionHeading: "Сведения", content: valid }]
  );
  for (const chunkIds of [["empty"], ["valid", "long"]])
    await assert.rejects(
      getEditorApprovedBlock({ ...ref, chunkIds }),
      (error: unknown) =>
        error instanceof WorkspaceError &&
        error.code === "block_unavailable" &&
        /выберите/i.test(error.message)
    );
});

test("DynamoDB: retry a manual draft after restore without transient receipts", async () => {
  await requireFixtureDatabase();
  const user = actor("author");
  const input = {
    idempotencyKey: op("manual-create"),
    type: "post" as const,
    data: {
      title: "Исходный заголовок",
      channel: "ВКонтакте",
      text: "Черновик",
    },
  };
  const operation = (request = input) =>
    workspaceOperation(user.id, "draft:create:manual", request);
  const original = await createWorkspaceDraft(user, input, operation());
  const patch = {
    idempotencyKey: op("patch"),
    revision: 1,
    data: { ...input.data, title: "Новый заголовок" },
  };
  await updateWorkspaceDraft(
    user,
    original.id,
    patch,
    workspaceOperation(user.id, "draft:patch", patch)
  );
  const dropTransientReceipts = async () => {
    const receipts = await workspaceQuery(user.id, "op#");
    if (receipts.items.length)
      await workspaceTransact(
        receipts.items.map(({ ownerId, key }) => ({
          Delete: { TableName: workspaceTable, Key: { ownerId, key } },
        }))
      );
  };
  await dropTransientReceipts();
  const replay = await createWorkspaceDraft(user, input, operation());
  assert.deepEqual(replay, original);
  assert.equal((await listWorkspaceDrafts(user)).items.length, 1);
  await dropTransientReceipts();
  const altered = { ...input, data: { ...input.data, text: "Другой запрос" } };
  await assert.rejects(
    createWorkspaceDraft(user, altered, operation(altered)),
    hasStatus(409)
  );
  await deleteWorkspaceDraft(
    user,
    original.id,
    2,
    workspaceOperation(user.id, "draft:delete", {
      idempotencyKey: op("delete"),
    })
  );
  await dropTransientReceipts();
  await assert.rejects(
    createWorkspaceDraft(user, input, operation()),
    hasStatus(404)
  );
  assert.equal((await listWorkspaceDrafts(user)).items.length, 0);
});

const runToResult = async (
  service: ReturnType<typeof createEditorRunService>,
  user: SessionUser,
  input: Parameters<typeof service.start>[1]
) => {
  let run = await service.start(user, input);
  for (let step = 0; step < 4 && run.state === "pending"; step++)
    run = await service.advance(
      user,
      run.runId,
      {
        runRevision: run.runRevision,
        idempotencyKey: op("advance"),
      },
      new AbortController().signal
    );
  return run;
};

test("DynamoDB: use a seventh source found and opened by tools, then invalidate it when the version changes", async () => {
  await requireFixtureDatabase();
  const stage = {
    id: "f1",
    field: "readinessStage",
    label: "Стадия готовности",
    text: "Прототип",
  };
  const [discovered] = projectEditorSources([
    {
      id: "s7",
      cardId: "fixture-seventh",
      versionId: "v1",
      title: "Опытная модель",
      type: "project",
      href: "/knowledge?card=fixture-seventh",
      constraints: [],
      facts: [stage],
    },
  ]);
  let catalog: EditorCatalog = {
    cards: [],
    universities: new Map(),
    sources: [
      ...Array.from({ length: 6 }, (_value, index) => ({
        ...discovered,
        cardId: "initial-" + index,
        title: "Сводка " + index,
        facts: [],
      })),
      discovered,
    ],
  };
  const user = actor("author");
  const service = createEditorRunService({
    configured: () => true,
    catalog: async () => catalog,
    sourceGuards: async () => [],
    transport: async (messages) => {
      const read = messages.find(
        (message) => message.role === "tool" && message.tool_call_id === "read"
      );
      if (read?.role === "tool") {
        const [fact] = JSON.parse(read.content);
        return {
          kind: "result",
          data: {
            picks: [{ evidenceId: fact.evidenceId, quote: fact.quote }],
            layout: "facts_first",
            gaps: [],
          },
          usage: modelUsage,
        };
      }
      const search = messages.find(
        (message) =>
          message.role === "tool" && message.tool_call_id === "search"
      );
      if (search?.role === "tool") {
        const [{ cardId, versionId }] = JSON.parse(search.content);
        return {
          kind: "tools",
          calls: [
            {
              id: "read",
              name: "read_source",
              args: { cardId, versionId, fields: ["readinessStage"] },
            },
          ],
          usage: modelUsage,
        };
      }
      return {
        kind: "tools",
        calls: [
          { id: "search", name: "search_sources", args: { query: "Прототип" } },
        ],
        usage: modelUsage,
      };
    },
  });
  const run = await runToResult(
    service,
    user,
    runCreateSchema.parse({
      skill: "post",
      brief: "Сводка",
      allowModel: true,
      idempotencyKey: op("start"),
    })
  );
  assert.equal(run.state, "ready");
  assert.ok(
    run.result?.evidence.some(
      (item) => item.cardId === "fixture-seventh" && item.quote === "Прототип"
    )
  );
  catalog = {
    ...catalog,
    sources: catalog.sources.filter(
      (source) => source.cardId !== "fixture-seventh"
    ),
  };
  assert.equal((await service.read(user, run.runId)).state, "needs_input");
  await assert.rejects(
    service.resultForSaving(user, run.runId, run.runRevision),
    hasStatus(409)
  );
  await assert.rejects(
    service.retry(user, run.runId, {
      runRevision: run.runRevision,
      idempotencyKey: op("retry-stale"),
      mode: "model",
      allowModel: true,
      brief: "Сводка",
    }),
    (error: unknown) =>
      error instanceof WorkspaceError && error.code === "sources_changed"
  );
});

test("DynamoDB: explain adapts post, video scenes and an approved block without copying unsupported material", async () => {
  await requireFixtureDatabase();
  const [source] = projectEditorSources([
    {
      id: "s1",
      cardId: "adapt-project",
      versionId: "v1",
      title: "Учебный симулятор",
      type: "project",
      href: "/knowledge?card=adapt-project",
      constraints: [],
      facts: [
        {
          id: "f1",
          field: "readinessStage",
          label: "Стадия готовности",
          text: "Прототип",
        },
        {
          id: "f2",
          field: "initiatorUniversityId",
          label: "Вуз-инициатор",
          text: "МИДиС",
        },
        {
          id: "f3",
          field: "participantUniversityIds.0",
          label: "Вуз-участник",
          text: "ЮУрГУ",
        },
        {
          id: "f4",
          field: "verifiedFacts.0",
          label: "Объём обучения",
          text: "Занятия: 8 ед., 2027 год, план",
        },
      ],
    },
  ]);
  const actorOwner = actor("author");
  const catalog = { cards: [], universities: new Map(), sources: [source] };
  const publisher = createEditorRunService({
    configured: () => true,
    catalog: async () => catalog,
    material: async (user, input) =>
      input.approvedBlock
        ? {
            kind: "article_block",
            text: "Учебный симулятор. Занятия: 8 ед., 2027 год, план. Уже выпустили 777 специалистов.",
          }
        : (await import("../lib/editor-agent-tools")).resolveEditorMaterial(
            user,
            input
          ),
    sourceGuards: async () => [],
    transport: async () => ({
      kind: "result",
      data: {
        picks: [
          {
            evidenceId: source.facts[0].evidenceId,
            quote: "Прототип",
            statement: "Уже выпустили 777 специалистов.",
          },
        ],
        layout: "status_first",
        gaps: [],
      },
      usage: modelUsage,
    }),
  });
  const post = {
    type: "post" as const,
    data: {
      title: "Учебный симулятор",
      channel: "ВКонтакте",
      text: "Учебный симулятор. Занятия: 8 ед., 2027 год, план. Уже выпустили 777 специалистов.",
    },
  };
  const video = {
    type: "video_script" as const,
    data: {
      title: "Учебный симулятор",
      durationSeconds: 30,
      scenes: [
        {
          startSeconds: 0,
          endSeconds: 10,
          shot: "Кадр из учебной аудитории",
          line: "Занятия: 8 ед., 2027 год, план. Уже выпустили 777 специалистов.",
          caption: "777 специалистов",
        },
        {
          startSeconds: 12,
          endSeconds: 28,
          shot: "Студенты выпустили 777 специалистов",
          line: "Неподтверждённая дата",
          caption: "Тайный план",
        },
      ],
    },
  };
  for (const draft of [post, video, null]) {
    const saved =
      draft &&
      (await createWorkspaceDraft(
        actorOwner,
        draft,
        workspaceOperation(actorOwner.id, "draft:create", {
          idempotencyKey: op("create"),
        })
      ));
    const base = {
      skill: "explain",
      brief: "Учебный симулятор",
      allowModel: true,
      sources: [{ cardId: source.cardId, versionId: source.versionId }],
      ...(saved
        ? { workingMaterial: { draftId: saved.id, revision: saved.revision } }
        : {
            approvedBlock: {
              articleId: "fixture-article",
              revisionId: "v1",
              chunkIds: ["fixture-block"],
            },
          }),
    };
    const outputs = [];
    for (const audience of ["Абитуриенты", "Преподаватели"]) {
      const run = await runToResult(
        publisher,
        actorOwner,
        runCreateSchema.parse({
          ...base,
          audience,
          idempotencyKey: op("explain"),
        })
      );
      assert.equal(run.state, "ready");
      const output = run.result!;
      assert.match(JSON.stringify(output.data), /Прототип/u);
      assert.match(JSON.stringify(output.data), /8 ед\., 2027 год, план/u);
      assert.doesNotMatch(JSON.stringify(output), /777|Тайный план/u);
      assert.match(JSON.stringify(output.evidence), /МИДиС.*ЮУрГУ/u);
      if (draft?.type === "video_script") {
        assert.equal(output.type, "video_script");
        assert.equal(output.data.durationSeconds, 30);
        assert.deepEqual(
          output.data.scenes.map(({ startSeconds, endSeconds }) => [
            startSeconds,
            endSeconds,
          ]),
          [
            [0, 10],
            [12, 28],
          ]
        );
        assert.ok(
          output.data.scenes.every(
            ({ line, caption }) => line.length && caption.length
          )
        );
        assert.equal(output.data.scenes[0].shot, "Кадр из учебной аудитории");
      } else {
        assert.equal(output.type, "explain");
        assert.ok(output.data.glossary.length);
      }
      outputs.push(output.data);
    }
    assert.notDeepEqual(outputs[0], outputs[1]);
  }
});

test("DynamoDB: provider messages exclude unclassified approved fields and raw user notes", async () => {
  await requireFixtureDatabase();
  const [source] = projectEditorSources([
    {
      id: "s1",
      cardId: "approved-fixture",
      versionId: "v1",
      title: "Доклад Анны Ивановой",
      type: "project",
      href: "/knowledge?card=approved-fixture",
      constraints: [],
      facts: [
        {
          id: "f1",
          field: "title",
          label: "Название",
          text: "Доклад Анны Ивановой",
        },
        {
          id: "f2",
          field: "referenceDescription",
          label: "Утверждённое описание",
          text: "Служебное. Анна Иванова",
        },
        {
          id: "f3",
          field: "readinessStage",
          label: "Стадия готовности",
          text: "Прототип",
        },
        {
          id: "f4",
          field: "verifiedFacts.0",
          label: "Инициатива Ивана Петрова",
          text: "Служебная группа: 8 ед., 2027 год, план",
        },
      ],
    },
  ]);
  const wire: string[] = [];
  const user = actor("author");
  const draft = await createWorkspaceDraft(
    user,
    {
      type: "post",
      data: {
        title: "Личный материал",
        channel: "ВКонтакте",
        text: "Закрытый черновик: Мария Кузнецова",
      },
    },
    workspaceOperation(user.id, "draft:create:manual", {
      idempotencyKey: op("manual"),
    })
  );
  const service = createEditorRunService({
    configured: () => true,
    catalog: async () => ({
      cards: [],
      universities: new Map(),
      sources: [source],
    }),
    transport: async (messages, tools) => {
      wire.push(JSON.stringify({ messages, tools }));
      if (wire.length === 1) {
        const prompt = messages.find(({ role }) => role === "user");
        assert.ok(prompt?.role === "user");
        const [{ cardId, versionId }] = JSON.parse(prompt.content).sources;
        return {
          kind: "tools",
          usage: modelUsage,
          calls: [
            {
              id: "privacy-material",
              name: "read_working_material",
              args: { revision: draft.revision },
            },
            {
              id: "privacy-source",
              name: "read_source",
              args: { cardId, versionId, fields: ["readinessStage"] },
            },
          ],
        };
      }
      return {
        kind: "result",
        data: {
          picks: [
            { evidenceId: source.facts[2].evidenceId, quote: "Прототип" },
          ],
          layout: "facts_first",
          gaps: [],
        },
        usage: modelUsage,
      };
    },
  });
  const run = await runToResult(
    service,
    user,
    runCreateSchema.parse({
      skill: "post",
      brief: "Рабочая заметка: Сергей Сидоров",
      workingMaterial: { draftId: draft.id, revision: draft.revision },
      allowModel: true,
      sources: [{ cardId: source.cardId, versionId: source.versionId }],
      idempotencyKey: op("privacy"),
    })
  );
  assert.equal(run.state, "ready");
  assert.match(wire.join("\n"), /Прототип/u);
  assert.match(wire.join("\n"), /privacy-material.*draft/u);
  assert.doesNotMatch(
    wire.join("\n"),
    /Иванов|Петров|Сидоров|Кузнецов|Служебн|referenceDescription|verifiedFacts|approved-fixture/u
  );
});

test("DynamoDB: if Yandex is unavailable, explain uses local approved evidence or asks for it", async () => {
  await requireFixtureDatabase();
  const user = actor("author");
  const service = createEditorRunService({
    configured: () => false,
    catalog: async () => simulatedCatalog,
    sourceGuards: async () => [],
    transport: async () =>
      assert.fail("A local adaptation cannot contact the provider"),
  });
  const input = {
    skill: "explain",
    brief: "Справка для школы",
    audience: "Преподаватели",
    allowModel: true,
  };
  const resolved = await runToResult(
    service,
    user,
    runCreateSchema.parse({
      ...input,
      sources: [{ cardId: "fixture-joint", versionId: "fixture-v1" }],
      idempotencyKey: op("adaptation"),
    })
  );
  assert.equal(resolved.state, "ready");
  assert.match(
    JSON.stringify(resolved.result?.data),
    /обсудить на занятии.*Прототип/u
  );
  assert.ok(resolved.result?.gaps.some((gap) => gap.includes("локально")));
  assert.equal(
    (await service.resultForSaving(user, resolved.runId, resolved.runRevision))
      .proof.provenance.model,
    "local"
  );
  const unresolved = await runToResult(
    service,
    user,
    runCreateSchema.parse({
      ...input,
      brief: "Несуществующая тема",
      idempotencyKey: op("no-evidence"),
    })
  );
  assert.equal(unresolved.state, "needs_input");
  assert.equal(unresolved.result, undefined);
});

test("DynamoDB: post and video keep the approved local value, period and organization outside model messages", async () => {
  await requireFixtureDatabase();
  const stages = {
    id: "f1",
    field: "readinessStage",
    label: "Стадия готовности",
    text: "Испытания",
  };
  const metric = (index: number, text: string) => ({
    id: "f" + (index + 2),
    field: "verifiedFacts." + index,
    label: "Учебные занятия",
    text,
  });
  const inputSource = {
    id: "s1",
    cardId: "lesson-project",
    versionId: "v1",
    title: "Контур обучения",
    type: "project" as const,
    href: "/knowledge?card=lesson-project",
    constraints: [],
    facts: [
      stages,
      metric(0, "МИДиС: 18 ед., 2027 год, план"),
      metric(1, "МИДиС: 61 ед., 2026 год, факт"),
      metric(2, "ЮУрГУ: 88 ед., 2027 год, план"),
      {
        id: "f5",
        field: "referenceDescription",
        label: "Утверждённое описание",
        text: "Служебное. Анна Иванова",
      },
    ],
  };
  const [current] = projectEditorSources([inputSource]);
  const [stale] = projectEditorSources([
    {
      ...inputSource,
      versionId: "v0",
      facts: [metric(0, "МИДиС: 70 ед., 2027 год, план")],
    },
  ]);
  const [related] = projectEditorSources([
    {
      ...inputSource,
      cardId: "lesson-indicator",
      type: "custom",
      title: "Проведённые занятия",
      facts: [
        {
          id: "f1",
          field: "indicator.actual",
          label: "Учебные занятия",
          text: "Показатель «Проведённые занятия», МИДиС: 12 ед.; факт по состоянию на 2027-10-01. Источник: «Сводка».",
        },
      ],
    },
  ]);
  const refs = [current, related].map(({ cardId, versionId }) => ({
    cardId,
    versionId,
  }));
  const guarded: { cardId: string; versionId: string }[][] = [];
  const wire: string[] = [];
  const user = actor("author");
  const service = createEditorRunService({
    configured: () => true,
    catalog: async () => ({
      cards: [],
      universities: new Map(),
      sources: [current, related],
    }),
    sourceGuards: async (_user, sources) => {
      guarded.push(sources);
      return [];
    },
    transport: async (messages) => {
      wire.push(JSON.stringify(messages));
      return {
        kind: "result",
        data: {
          picks: [
            { evidenceId: current.facts[0].evidenceId, quote: "Испытания" },
            {
              evidenceId: stale.facts[0].evidenceId,
              quote: stale.facts[0].text,
            },
          ],
          layout: "facts_first",
          gaps: [],
        },
        usage: modelUsage,
      };
    },
  });
  for (const skill of ["post", "video_script"] as const) {
    const run = await runToResult(
      service,
      user,
      runCreateSchema.parse({
        skill,
        brief: "Учебные занятия МИДиС в 2027 году. Заметка Анны Ивановой.",
        sources: refs,
        allowModel: true,
        idempotencyKey: op(skill),
      })
    );
    assert.equal(run.state, "ready");
    assert.equal(run.result?.type, skill);
    assert.match(
      JSON.stringify(run.result?.data),
      /МИДиС: 18 ед\., 2027 год, план/u
    );
    assert.match(
      JSON.stringify(run.result?.data),
      /12 ед\.; факт по состоянию на 2027-10-01/u
    );
    assert.doesNotMatch(
      JSON.stringify(run.result?.data),
      /61 ед|70 ед|88 ед|Иванов|Служебн/u
    );
    assert.ok(
      run.result?.evidence.some(
        ({ versionId, quote }) =>
          versionId === "v1" && quote === "МИДиС: 18 ед., 2027 год, план"
      )
    );
    const saved = await service.resultForSaving(
      user,
      run.runId,
      run.runRevision
    );
    assert.deepEqual(saved.proof.sourceRefs, refs);
    assert.deepEqual(guarded.at(-1), refs);
  }
  const localOnly = await runToResult(
    service,
    user,
    runCreateSchema.parse({
      skill: "post",
      brief: "Учебные занятия МИДиС в 2027 году",
      sources: [refs[1]],
      allowModel: true,
      idempotencyKey: op("local-only-card"),
    })
  );
  assert.equal(localOnly.state, "ready");
  assert.match(
    JSON.stringify(localOnly.result?.data),
    /12 ед\.; факт по состоянию на 2027-10-01/u
  );
  assert.equal(wire.length, 4);
  assert.match(wire.join("\n"), /Испытания/u);
  assert.doesNotMatch(
    wire.join("\n"),
    /Учебные занятия|Контур обучения|Иванов|Служебн|12 ед|18 ед|61 ед|70 ед|88 ед/u
  );
});

test("DynamoDB: author-only versions, idempotency, concurrent edits, tombstone and bounded cleanup", async () => {
  await requireFixtureDatabase();
  const user = actor("author");
  const other = actor("university_owner");
  const admin = actor("admin");
  const input = {
    idempotencyKey: op("draft"),
    type: "post" as const,
    data: { title: "Личный", channel: "VK", text: "Сохранённый текст" },
  };
  const transaction = workspaceOperation(user.id, "draft:create", input);
  const [first, repeat] = await Promise.all([
    createWorkspaceDraft(user, input, transaction),
    createWorkspaceDraft(user, input, transaction),
  ]);
  assert.equal(first.id, repeat.id);
  assert.equal((await listWorkspaceDrafts(user)).items.length, 1);
  assert.equal((await listWorkspaceDrafts(other)).items.length, 0);
  for (const unauthorized of [other, admin])
    await assert.rejects(
      getWorkspaceDraft(unauthorized, first.id, 1),
      hasStatus(404)
    );
  const attempts = await Promise.allSettled(
    ["Версия A", "Версия B"].map((text) => {
      const patch = {
        idempotencyKey: op("patch"),
        revision: 1,
        data: { ...input.data, text },
      };
      return updateWorkspaceDraft(
        user,
        first.id,
        patch,
        workspaceOperation(user.id, "draft:patch", patch)
      );
    })
  );
  assert.equal(
    attempts.filter((result) => result.status === "fulfilled").length,
    1
  );
  const old = await getWorkspaceDraft(user, first.id, 1);
  assert.equal("text" in old.data && old.data.text, "Сохранённый текст");
  assert.deepEqual(
    old.history.map(({ revision }) => revision),
    [2, 1]
  );
  const changedRequest = {
    ...input,
    data: { ...input.data, title: "Другой запрос" },
  };
  await assert.rejects(
    createWorkspaceDraft(
      user,
      changedRequest,
      workspaceOperation(user.id, "draft:create", changedRequest)
    ),
    hasStatus(409)
  );

  const remove = { revision: 2, idempotencyKey: op("delete") };
  const deleteOp = workspaceOperation(user.id, "draft:delete", remove);
  assert.deepEqual(
    await deleteWorkspaceDraft(user, first.id, remove.revision, deleteOp),
    { deleted: true }
  );
  assert.deepEqual(
    await deleteWorkspaceDraft(user, first.id, remove.revision, deleteOp),
    { deleted: true }
  );
  await assert.rejects(getWorkspaceDraft(user, first.id, 1), hasStatus(404));
  assert.equal((await listWorkspaceDrafts(user)).items.length, 0);
  await Promise.all([
    cleanupWorkspaceDeletion(user.id, first.id),
    cleanupWorkspaceDeletion(user.id, first.id),
  ]);
  await cleanupWorkspaceDeletion(user.id, first.id);
  assert.equal(
    await workspaceGet(user.id, "revision#" + first.id + "#000001"),
    null
  );
  const tombstone = await workspaceGet(user.id, "deleted#" + first.id);
  assert.ok(tombstone);
  assert.doesNotMatch(JSON.stringify(tombstone), /Сохранённый текст/);
});

test("DynamoDB: serialized tool cycle, receipt replay, source version changes and active quota", async () => {
  await requireFixtureDatabase();
  const user = actor("university_pr");
  const admin = actor("admin");
  let catalog = simulatedCatalog;
  let calls = 0;
  const service = createEditorRunService({
    configured: () => true,
    catalog: async () => catalog,
    material: async () => null,
    transport: async (messages, tools) => {
      calls++;
      if (calls === 1) {
        const prompt = messages.find(({ role }) => role === "user");
        assert.ok(prompt?.role === "user");
        const [{ cardId, versionId }] = JSON.parse(prompt.content).sources;
        return {
          kind: "tools",
          usage: modelUsage,
          calls: [
            {
              id: "fixture-source",
              name: "read_source",
              args: {
                cardId,
                versionId,
                fields: ["readinessStage"],
              },
            },
          ],
        };
      }
      assert.ok(
        messages.some(
          (message) =>
            message.role === "tool" && message.tool_call_id === "fixture-source"
        )
      );
      const proof = simulatedCatalog.sources[0].facts.find(
        ({ fieldPath }) => fieldPath === "readinessStage"
      )!;
      if (calls === 3) assert.equal(tools.length, 0);
      return {
        kind: "result",
        data: {
          picks: [{ evidenceId: proof.evidenceId, quote: proof.text }],
          layout: "facts_first",
          gaps: [],
        },
        usage: modelUsage,
      };
    },
  });
  const input = runCreateSchema.parse({
    skill: "post",
    brief: "О тренажёре",
    allowModel: true,
    sources: [{ cardId: "fixture-joint", versionId: "fixture-v1" }],
    idempotencyKey: op("start"),
  });
  let run = await service.start(user, input);
  await assert.rejects(service.read(admin, run.runId), hasStatus(404));
  await assert.rejects(
    service.start(user, { ...input, idempotencyKey: op("second") }),
    (error: unknown) =>
      error instanceof WorkspaceError &&
      error.status === 429 &&
      "activeRunId" in error &&
      error.activeRunId === run.runId
  );
  const firstStep = {
    runRevision: run.runRevision,
    idempotencyKey: op("advance"),
  };
  run = await service.advance(
    user,
    run.runId,
    firstStep,
    new AbortController().signal
  );
  assert.equal(
    (
      await service.advance(
        user,
        run.runId,
        firstStep,
        new AbortController().signal
      )
    ).runRevision,
    run.runRevision
  );
  while (run.state === "pending")
    run = await service.advance(
      user,
      run.runId,
      { runRevision: run.runRevision, idempotencyKey: op("advance") },
      new AbortController().signal
    );
  assert.equal(calls, 3);
  assert.equal(run.state, "ready");
  assert.match(JSON.stringify(run.result), /МИДиС.*ЮУрГУ/);
  catalog = { ...catalog, sources: [] };
  const withdrawn = await service.read(user, run.runId);
  assert.equal(withdrawn.state, "needs_input");
  assert.equal(withdrawn.result, undefined);
  await assert.rejects(
    service.resultForSaving(user, run.runId, run.runRevision),
    hasStatus(409)
  );
  const expiredKey = "run#" + run.runId;
  await workspacePut({
    ownerId: user.id,
    key: expiredKey,
    expiresAt: Math.floor(Date.now() / 1000) - 1,
  });
  await assert.rejects(service.read(user, run.runId), hasStatus(404));
});

test("DynamoDB: late provider answer cannot revive a cancelled run", async () => {
  await requireFixtureDatabase();
  const user = actor("author");
  const deferred = Promise.withResolvers<EditorModelReply>();
  const entered = Promise.withResolvers<AbortSignal>();
  const service = createEditorRunService({
    configured: () => true,
    catalog: async () => simulatedCatalog,
    material: async () => null,
    transport: async (_messages, _tools, signal) => {
      entered.resolve(signal);
      return deferred.promise;
    },
  });
  const input = runCreateSchema.parse({
    skill: "post",
    brief: "О тренажёре",
    allowModel: true,
    idempotencyKey: op("start"),
  });
  const run = await service.start(user, input);
  const next = service.advance(
    user,
    run.runId,
    { runRevision: run.runRevision, idempotencyKey: op("step") },
    new AbortController().signal
  );
  const signal = await entered.promise;
  const cancellation = {
    runRevision: run.runRevision,
    idempotencyKey: op("cancel"),
  };
  const cancelled = await service.cancel(user, run.runId, cancellation);
  assert.equal(signal.aborted, true);
  assert.equal(cancelled.state, "cancelled");
  deferred.resolve({
    kind: "result",
    usage: modelUsage,
    data: { picks: [], layout: "facts_first", gaps: [] },
  });
  assert.equal((await next).state, "cancelled");
  assert.equal(
    (await service.cancel(user, run.runId, cancellation)).runRevision,
    cancelled.runRevision
  );
  assert.equal((await service.read(user, run.runId)).result, undefined);
});

test("DynamoDB: strong final model, Retry-After, exact final step retry and stable provenance", async () => {
  await requireFixtureDatabase();
  const user = actor("university_owner");
  let now = Date.now();
  const seen: EditorModel[] = [];
  const proof = simulatedCatalog.sources[0].facts.find(
    ({ fieldPath }) => fieldPath === "readinessStage"
  )!;
  const service = createEditorRunService({
    now: () => now,
    configured: () => true,
    catalog: async () => simulatedCatalog,
    material: async () => null,
    finalModel: (skill) => editorFinalModel(skill, "post,speech,foreign-model"),
    sourceGuards: async () => [],
    transport: async (_messages, tools, _signal, model) => {
      seen.push(model);
      if (seen.length === 2)
        throw new EditorModelError("model_busy", now + 5_000);
      assert.equal(tools.length > 0, seen.length === 1);
      return {
        kind: "result",
        data: {
          picks: [{ evidenceId: proof.evidenceId, quote: proof.text }],
          layout: "facts_first",
          gaps: [],
        },
        usage: modelUsage,
      };
    },
  });
  const input = runCreateSchema.parse({
    skill: "speech",
    brief: "Составить тезисы",
    allowModel: true,
    sources: [{ cardId: "fixture-joint", versionId: "fixture-v1" }],
    idempotencyKey: op("start"),
  });
  const advance = (run: { runId: string; runRevision: number }) =>
    service.advance(
      user,
      run.runId,
      { runRevision: run.runRevision, idempotencyKey: op("step") },
      new AbortController().signal
    );
  const first = await advance(await service.start(user, input));
  const failed = await advance(first);
  assert.equal(failed.state, "failed");
  assert.equal(failed.errorCode, "model_busy");
  const retryInput = {
    runRevision: failed.runRevision,
    idempotencyKey: op("retry"),
    brief: input.brief,
    allowModel: true,
    mode: "model" as const,
  };
  await assert.rejects(
    service.retry(user, failed.runId, retryInput),
    hasStatus(429)
  );
  now += 5_000;
  const ready = await advance(
    await service.retry(user, failed.runId, retryInput)
  );
  assert.deepEqual(seen, ["aliceai-llm-flash", "aliceai-llm", "aliceai-llm"]);
  assert.equal(ready.state, "ready");
  const saved = await service.resultForSaving(
    user,
    ready.runId,
    ready.runRevision
  );
  assert.equal(saved.proof.provenance.model, "aliceai-llm");
});
