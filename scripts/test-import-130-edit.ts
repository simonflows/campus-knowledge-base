import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { demoAccounts, toSessionUser } from "../lib/auth";
import { validateEditorImportCandidate } from "../lib/editor-import-access";
import { handoffImportCandidate } from "../lib/editor-import-handoff";
import { buildImportPreview } from "../lib/editor-import-preview";
import {
  createWorkspaceDraft,
  updateWorkspaceDraft,
} from "../lib/editor-workspace-drafts";
import {
  workspaceOperation,
  workspacePut,
} from "../lib/editor-workspace-store";
import { folderIds, getApprovedVersion } from "../lib/knowledge";
import { getCardVersionId } from "../lib/knowledge-versions";
import {
  createKnowledgeCard,
  getKnowledgeCardById,
  updateKnowledgeCard,
} from "../lib/models";
import { knowledgeCardInputSchema } from "../lib/validation/knowledge";
import { requireFixtureDatabase } from "./qa-fixture";

test(
  "existing approved version changes are rejected; concurrent edit requests preserve the approved facts",
  { skip: !process.env.CAMPUS_QA_MARKER },
  async () => {
    await requireFixtureDatabase();
    const demo = demoAccounts.find(({ role }) => role === "admin")!;
    const admin = {
      ...toSessionUser(demo),
      id: "import-admin-" + randomUUID(),
    };
    const title = "Тренажёр существующий QA " + randomUUID();
    const input = knowledgeCardInputSchema.parse({
      type: "project",
      title,
      folderId: folderIds.subfolder("midis", "products"),
      owners: ["Сотрудник QA"],
      referenceDescription: "Утверждённое описание",
      stopFormula: "Утверждённая формулировка",
      sphere: "Образование",
      initiatorUniversityId: "midis",
      industrialPartner: "Партнёр QA",
      readinessStage: "Прототип",
      contour: "кампус",
    });
    const target = await createKnowledgeCard(input, { status: "approved" });
    assert.equal(getApprovedVersion(target)?.id, target.id);
    const file = {
      name: "fixture.txt",
      type: "text/plain",
      bytes: Buffer.from(`Проект: ${title}\nОписание МИДиС требует сверки.`),
    };
    const preview = await buildImportPreview(admin, "shareable", file);
    const match = preview.candidates[0].matches.find(
      ({ cardId }) => cardId === target.id
    );
    assert.ok(match);
    const data = {
      ...preview.candidates[0].data,
      match: { cardId: target.id, versionId: match.versionId },
    };
    await validateEditorImportCandidate(admin, preview.id, data);
    const draft = await createWorkspaceDraft(
      admin,
      { type: "knowledge_candidate", data },
      workspaceOperation(admin.id, "test:create-edit", {
        idempotencyKey: randomUUID(),
      })
    );
    const changed = await updateKnowledgeCard(
      target.id,
      { ...input, referenceDescription: "Новая утверждённая редакция" },
      { id: admin.id, name: admin.name, isAdmin: true },
      target.updatedAt
    );
    assert.ok(changed && getApprovedVersion(changed));
    const actor = {
      draftId: draft.id,
      revision: draft.revision,
      shareBasis: true as const,
      action: "request_edit" as const,
      target: data.match,
      message: "Проверить описание по опыту МИДиС.",
      idempotencyKey: randomUUID(),
    };
    await assert.rejects(handoffImportCandidate(admin, actor), { status: 409 });
    const newData = {
      ...data,
      match: { cardId: target.id, versionId: getCardVersionId(changed) },
    };
    await validateEditorImportCandidate(admin, preview.id, newData);
    const revision = await updateWorkspaceDraft(
      admin,
      draft.id,
      { revision: draft.revision, data: newData },
      workspaceOperation(admin.id, "test:update-edit", {
        idempotencyKey: randomUUID(),
      })
    );
    const request = {
      ...actor,
      target: newData.match,
      revision: revision.revision,
    };
    const [a, b] = await Promise.all([
      handoffImportCandidate(admin, request),
      handoffImportCandidate(admin, {
        ...request,
        idempotencyKey: randomUUID(),
      }),
    ]);
    assert.deepEqual(a, b);
    assert.equal(a.action, "request_edit");
    const finalCard = await getKnowledgeCardById(target.id);
    assert.equal(finalCard?.editRequests?.length, 1);
    assert.equal(getCardVersionId(finalCard!), newData.match.versionId);
    assert.equal(
      getApprovedVersion(finalCard!)?.referenceDescription,
      "Новая утверждённая редакция"
    );

    const later = await updateWorkspaceDraft(
      admin,
      draft.id,
      { revision: revision.revision, data: newData },
      workspaceOperation(admin.id, "test:update-quota", {
        idempotencyKey: randomUUID(),
      })
    );
    const storage = {
      ownerId: admin.id,
      key: "quota#storage",
      active: 1,
      bytes: 6 * 1024 * 1024,
    };
    await workspacePut(storage);
    await assert.rejects(
      handoffImportCandidate(admin, {
        ...request,
        revision: later.revision,
        idempotencyKey: randomUUID(),
      }),
      { status: 429, code: "storage_quota" }
    );
    assert.equal(
      (await getKnowledgeCardById(target.id))?.editRequests?.length,
      1
    );
  }
);
