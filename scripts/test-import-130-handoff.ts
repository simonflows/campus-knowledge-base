import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { demoAccounts, toSessionUser } from "../lib/auth";
import {
  buildImportPreview,
  suggestImportPlacement,
} from "../lib/editor-import-preview";
import { handoffImportCandidate } from "../lib/editor-import-handoff";
import {
  currentImportTarget,
  validateEditorImportCandidate,
} from "../lib/editor-import-access";
import {
  createWorkspaceDraft,
  updateWorkspaceDraft,
} from "../lib/editor-workspace-drafts";
import {
  workspaceGet,
  workspaceOperation,
} from "../lib/editor-workspace-store";
import { folderIds, getApprovedVersion } from "../lib/knowledge";
import { getAllKnowledgeCards, getKnowledgeCardById } from "../lib/models";
import { knowledgeCandidateSchema } from "../lib/validation/editor-workspace";
import { requireFixtureDatabase } from "./qa-fixture";

test(
  "import copy boundary, permission and source guards, concurrent closure and moderation",
  { skip: !process.env.CAMPUS_QA_MARKER },
  async () => {
    await requireFixtureDatabase();
    const demo = demoAccounts.find(({ role }) => role === "admin")!;
    const admin = {
      ...toSessionUser(demo),
      id: "import-admin-" + randomUUID(),
    };
    const other = { ...admin, id: "import-other-" + randomUUID() };
    const author = { ...admin, role: "author" as const };
    const title = "Тренажёр QA " + randomUUID();
    const file = {
      name: "fixture.txt",
      type: "text/plain",
      bytes: Buffer.from(`Проект: ${title}\nПилот подготовили МИДиС и ЮУГМУ`),
    };
    await assert.rejects(buildImportPreview(author, "shareable", file), {
      status: 403,
    });
    const closed = await buildImportPreview(admin, "restricted", file);
    assert.equal(closed.candidates.length, 0);
    assert.equal(
      await workspaceGet(admin.id, "import-preview#" + closed.id),
      null
    );
    const preview = await buildImportPreview(admin, "shareable", file);
    assert.equal(preview.repeated, false);
    assert.equal(
      (await buildImportPreview(admin, "shareable", file)).repeated,
      true
    );
    assert.equal(
      (await buildImportPreview(other, "shareable", file)).repeated,
      false
    );
    const candidate = knowledgeCandidateSchema.parse(
      preview.candidates[0].data
    );
    await assert.rejects(
      validateEditorImportCandidate(admin, closed.id, candidate),
      { status: 404 }
    );
    await assert.rejects(
      validateEditorImportCandidate(author, preview.id, candidate),
      { status: 403 }
    );
    await assert.rejects(
      validateEditorImportCandidate(admin, preview.id, {
        ...candidate,
        fields: [
          {
            ...candidate.fields[0],
            locator: { ...candidate.fields[0].locator, start: 5 },
          },
        ],
      }),
      { status: 400 }
    );
    await validateEditorImportCandidate(admin, preview.id, candidate);
    let modelCalls = 0;
    const manual = await suggestImportPlacement(
      admin,
      {
        previewId: preview.id,
        excerptIds: [preview.excerpts[0].id],
        allowModel: true,
        idempotencyKey: randomUUID(),
      },
      undefined,
      async (messages) => {
        modelCalls++;
        assert.ok(!JSON.stringify(messages).includes("Пилот подготовили"));
        throw new Error("provider refusal");
      }
    );
    assert.equal(modelCalls, 1);
    assert.equal(manual.status, "manual");
    const draftInput = {
      type: "knowledge_candidate" as const,
      data: candidate,
    };
    const draft = await createWorkspaceDraft(
      admin,
      draftInput,
      workspaceOperation(admin.id, "import-test", {
        idempotencyKey: randomUUID(),
      })
    );
    assert.ok(
      !(await getAllKnowledgeCards()).some((card) => card.title === title)
    );
    const body = {
      draftId: draft.id,
      revision: draft.revision,
      shareBasis: true as const,
      action: "create" as const,
      card: {
        type: "project",
        title,
        folderId: folderIds.joint,
        owners: [admin.name],
        referenceDescription: candidate.fields[1].value,
        stopFormula: "Формулировка для проверки",
        sphere: "Образование",
        initiatorUniversityId: "midis",
        industrialPartner: "Партнёр проекта",
        readinessStage: "Не уточнено",
        contour: "не уточнён",
        isJoint: true,
        participantUniversityIds: ["midis", "susmu"],
      },
      idempotencyKey: randomUUID(),
    };
    await assert.rejects(handoffImportCandidate(author, body), { status: 403 });
    await assert.rejects(handoffImportCandidate(other, body), { status: 404 });
    await assert.rejects(
      handoffImportCandidate(admin, { ...body, revision: 2 }),
      { status: 409 }
    );
    const [a, b] = await Promise.all([
      handoffImportCandidate(admin, body),
      handoffImportCandidate(admin, { ...body, idempotencyKey: randomUUID() }),
    ]);
    assert.equal(a.cardId, b.cardId);
    assert.deepEqual(await handoffImportCandidate(admin, body), a);
    const created = await getKnowledgeCardById(a.cardId);
    assert.equal(created?.status, "pending");
    assert.equal(getApprovedVersion(created!), null);
    assert.equal(
      (await getAllKnowledgeCards()).filter((card) => card.title === title)
        .length,
      1
    );
    await assert.rejects(
      handoffImportCandidate(admin, {
        ...body,
        card: { ...body.card, sphere: "Изменено" },
      }),
      { status: 409 }
    );
    await updateWorkspaceDraft(
      admin,
      draft.id,
      { revision: draft.revision, data: candidate },
      workspaceOperation(admin.id, "import-test-update", {
        idempotencyKey: randomUUID(),
      })
    );
    await assert.rejects(
      handoffImportCandidate(admin, {
        ...body,
        revision: 2,
        idempotencyKey: randomUUID(),
      }),
      { status: 409 }
    );
    await assert.rejects(
      currentImportTarget(admin, { cardId: a.cardId, versionId: "cv-old" }),
      { status: 409 }
    );
  }
);
