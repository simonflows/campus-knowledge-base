import assert from "node:assert/strict";
import test from "node:test";
import { demoAccounts, toSessionUser } from "../lib/auth";
import { folderIds } from "../lib/knowledge";
import {
  canUseEditorImport,
  listImportPlacements,
  planImportCandidates,
} from "../lib/editor-import-access";
import { extractImportDocument } from "../lib/editor-import-parser";

const user = (role: (typeof demoAccounts)[number]["role"]) =>
  toSessionUser(demoAccounts.find((account) => account.role === role)!);

test("staff with create permissions can import; independent authors and Ministry cannot", () => {
  const admin = user("admin");
  assert.equal(canUseEditorImport(admin), true);
  assert.equal(canUseEditorImport({ ...admin, role: "author" }), false);
  assert.equal(canUseEditorImport({ ...admin, role: "ministry" }), false);
  const scoped = listImportPlacements(
    { ...admin, role: "university_pr", universityId: "midis" },
    []
  );
  assert.ok(
    scoped.some(
      (item) => item.folderId === folderIds.subfolder("midis", "products")
    )
  );
  assert.ok(
    !scoped.some(
      (item) => item.folderId === folderIds.subfolder("susu", "products")
    )
  );
});

test("two named universities select the joint folder; headings are split into distinct candidates", async () => {
  const file = await extractImportDocument(
    "fixture.txt",
    "text/plain",
    Buffer.from(
      "Проект: Виртуальный тренажёр\nПилот подготовили МИДиС и ЮУГМУ\nПаспорт: МИДиС\nОбщие сведения"
    )
  );
  const placements = listImportPlacements(user("admin"), []);
  const candidates = planImportCandidates(file, placements, []);
  assert.equal(candidates.length, 2);
  assert.equal(candidates[0].data.folderId, folderIds.joint);
  assert.equal(
    candidates[1].data.folderId,
    folderIds.subfolder("midis", "passport")
  );
  assert.equal(
    candidates[0].data.fields[0].quote,
    "Проект: Виртуальный тренажёр"
  );
});

test("unknown campus and unsupported type remain for manual placement", async () => {
  const file = await extractImportDocument(
    "fixture.txt",
    "text/plain",
    Buffer.from("Сведения о работе")
  );
  const [candidate] = planImportCandidates(
    file,
    listImportPlacements(user("admin"), []),
    []
  );
  assert.equal(candidate.requiresPlacement, true);
});
