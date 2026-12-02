import assert from "node:assert/strict";
import { test } from "node:test";
import {
  knowledgeSeedCards,
  getPublicApprovedCard,
  folderIds,
  findFolder,
} from "../lib/knowledge";
import {
  alternativeNameResultTitle,
  matchesAlternativeName,
  searchKnowledgeCards,
} from "../lib/knowledge-search";
import { campusMetricSchema } from "../lib/validation/knowledge";
import { findHomeCards } from "../lib/home-card-search";
import {
  buildDirectoryTree,
  getFolderDisplayName,
} from "../components/knowledge/folder-labels";
import {
  managedStrategyTypes,
  OFFICIAL_DOCUMENT_TYPE_ID,
  ROADMAP_INDICATOR_TYPE_ID,
} from "../lib/strategy";

test("the three editorial aliases keep the approved project title and respect public visibility", () => {
  const card = knowledgeSeedCards.find(
    (c) => c.id === "joint-midis-susmu-trauma"
  )!;
  const approved = { ...card, status: "approved" as const };
  assert(getPublicApprovedCard(approved));
  for (const q of ["Травмпункт", "виртуальный тренажёр", "3D-тренажёр"]) {
    assert(matchesAlternativeName(approved, q));
    assert.deepEqual(searchKnowledgeCards([approved], q, true), [approved]);
    const [hit] = findHomeCards([approved], q, null);
    assert.equal(hit?.title, approved.title);
    assert.equal(hit.detail, "Найдено по альтернативному названию");
    assert.deepEqual(
      findHomeCards(
        [{ ...card, status: "pending", approvedSnapshot: undefined }],
        q,
        null
      ),
      []
    );
  }
  assert(!matchesAlternativeName(approved, "3D-тренажёр аспиранта"));
  const pending = { ...card, status: "pending" as const, title: "Новая формулировка", approvedSnapshot: approved };
  assert.equal(alternativeNameResultTitle(pending, "3D-тренажёр"), approved.title);
  assert.equal(alternativeNameResultTitle({ ...pending, approvedSnapshot: undefined }, "3D-тренажёр"), null);
});

test("old metrics work and a linked PDF requires a locator and safe protocol", () => {
  const metric = { label: "Очередь", value: "1", note: "Пример" };
  assert(campusMetricSchema.safeParse(metric).success);
  assert(
    campusMetricSchema.safeParse({
      ...metric,
      basis: { url: "https://example.org/doc.pdf", locator: "п. 2" },
    }).success
  );
  assert(
    !campusMetricSchema.safeParse({
      ...metric,
      basis: { url: "https://example.org/download/2", format: "pdf" },
    }).success
  );
  for (const url of [
    "https://example.org/doc.pdf",
    "https://example.org/doc.PDF?q=v",
    "javascript:alert(1)",
    "http://example.org",
  ])
    assert(
      !campusMetricSchema.safeParse({ ...metric, basis: { url } }).success
    );
});

test("display groups keep document and indicator identifiers", () => {
  const tree = buildDirectoryTree(managedStrategyTypes());
  const doc = tree.find(
    (c) => c.id === folderIds.customType(OFFICIAL_DOCUMENT_TYPE_ID)
  );
  assert(doc);
  assert.equal(getFolderDisplayName(doc), "Официальные документы");
  const campus = findFolder(folderIds.campus, tree);
  assert(
    campus?.children?.some(
      (c) => c.id === folderIds.customType(ROADMAP_INDICATOR_TYPE_ID)
    )
  );
});
