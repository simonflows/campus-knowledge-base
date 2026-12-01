import "next/dist/server/node-environment-baseline";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { SessionUser } from "../lib/auth";
import type { EditorCatalog } from "../lib/editor-agent-sources";
import {
  editorFinalModel,
  EditorModelError,
  type EditorModel,
  type EditorModelReply,
} from "../lib/editor-agent-transport";
import { projectEditorSources } from "../lib/editor-agent-evidence";
import { createEditorRunService } from "../lib/editor-agent-runs";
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
          text: "Прототипирование",
        },
      ],
    },
  ]),
};
const hasStatus = (status: number) => (error: unknown) =>
  error instanceof WorkspaceError && error.status === status;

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
      if (calls === 1)
        return {
          kind: "tools",
          usage: modelUsage,
          calls: [
            {
              id: "fixture-source",
              name: "read_source",
              args: {
                cardId: "fixture-joint",
                versionId: "fixture-v1",
                fields: ["title", "readinessStage"],
              },
            },
          ],
        };
      assert.ok(
        messages.some(
          (message) =>
            message.role === "tool" && message.tool_call_id === "fixture-source"
        )
      );
      const proof = simulatedCatalog.sources[0].facts[0];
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
    hasStatus(429)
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
  const proof = simulatedCatalog.sources[0].facts[0];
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
