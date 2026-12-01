import assert from "node:assert/strict";
import test from "node:test";
import { canSeeCard } from "../lib/auth";
import { currentCanonSources } from "../lib/canon-ai";
import {
  projectEditorSources,
  recheckEditorEvidence,
} from "../lib/editor-agent-evidence";
import {
  arrangeEditorResult,
  modelResultSchema,
} from "../lib/editor-agent-result";
import { parseEditorChatReply } from "../lib/editor-agent-transport";
import { getApprovedVersion } from "../lib/knowledge";
import {
  agentSkillSchema,
  articleProposalSchema,
  draftDataSchemas,
  runCreateSchema,
} from "../lib/validation/editor-workspace";
import {
  benchmarkBriefs,
  benchmarkCards,
  benchmarkParticipants,
  benchmarkSources,
} from "./fixtures/editor-130-benchmark";

const approvedCards = benchmarkCards.flatMap((card) => {
  const approved = getApprovedVersion(card);
  return approved ? [approved] : [];
});
const current = projectEditorSources(currentCanonSources(benchmarkCards));

test("the 1.3.0 comparison corpus covers eight skills and separate participants", () => {
  assert.ok(benchmarkBriefs.length >= 20 && benchmarkBriefs.length <= 30);
  assert.equal(
    new Set(benchmarkBriefs.map(({ id }) => id)).size,
    benchmarkBriefs.length
  );
  assert.equal(
    new Set(benchmarkBriefs.map(({ brief }) => brief)).size,
    benchmarkBriefs.length
  );
  for (const skill of agentSkillSchema.options) {
    assert.ok(
      benchmarkBriefs.filter((entry) => entry.skill === skill).length >= 2,
      skill
    );
  }
  assert.equal(
    new Set(
      Object.values(benchmarkParticipants)
        .map(({ universityId }) => universityId)
        .filter(Boolean)
    ).size,
    2
  );
  assert.equal(
    new Set(Object.values(benchmarkParticipants).map(({ role }) => role)).size,
    3
  );
});

test("current snapshots exclude draft-only and withdrawn records and replace an obsolete revision", () => {
  const ids = current.map(({ cardId }) => cardId);
  assert.deepEqual(ids, [
    benchmarkSources.current.id,
    benchmarkSources.similar.id,
  ]);
  const [obsolete] = projectEditorSources(
    currentCanonSources([benchmarkSources.old])
  );
  const oldFact = obsolete.facts.find(
    ({ fieldPath }) => fieldPath === "readinessStage"
  );
  assert.ok(oldFact);
  const checked = recheckEditorEvidence(
    [{ ...obsolete, ...oldFact, quote: oldFact.text }],
    current
  );
  assert.deepEqual(checked, { changed: true, evidence: [] });
});

for (const entry of benchmarkBriefs) {
  test(`${entry.id} ${entry.skill}`, () => {
    const selected = (entry.selectedSources ?? ["current"]).map(
      (source) => benchmarkSources[source].id
    );
    const user = benchmarkParticipants[entry.actor];
    const cards = approvedCards.filter(
      (card) => selected.includes(card.id) && canSeeCard(user, card)
    );
    const scoped = selected.map((cardId) => {
      assert.ok(cards.some((card) => card.id === cardId));
      const source = current.find((item) => item.cardId === cardId);
      assert.ok(source);
      return source;
    });
    const input = runCreateSchema.parse({
      skill: entry.skill,
      brief: entry.brief,
      sources: scoped.map(({ cardId, versionId }) => ({ cardId, versionId })),
      allowModel: true,
      mode: "model",
      idempotencyKey: `benchmark-${entry.id}`,
      ...entry.options,
    });
    const picks = entry.picks.map(({ source, fieldPath, quote, statement }) => {
      // These picks simulate replies from both well-behaved and mistaken models.
      const [catalog] = projectEditorSources(
        currentCanonSources([benchmarkSources[source]])
      );
      const fact = catalog.facts.find((item) => item.fieldPath === fieldPath);
      assert.ok(fact, `${source} · ${fieldPath}`);
      return {
        evidenceId: fact.evidenceId,
        quote: quote ?? fact.text,
        statement,
      };
    });
    const reply = parseEditorChatReply({
      choices: [
        {
          finish_reason: "stop",
          message: {
            content: JSON.stringify({
              picks,
              layout: entry.layout ?? "facts_first",
              gaps: entry.gaps ?? [],
            }),
          },
        },
      ],
    });
    assert.equal(reply.kind, "result");
    const plan = modelResultSchema.parse(reply.data);
    const result = arrangeEditorResult(
      input,
      plan,
      scoped,
      cards,
      scoped,
      entry.material ?? null
    );
    assert.equal(result.type, entry.expected.type ?? entry.skill);
    const schema =
      result.type === "article"
        ? articleProposalSchema
        : draftDataSchemas[result.type];
    schema.parse(result.data);

    const data = JSON.stringify(result.data);
    const all = JSON.stringify(result);
    assert.ok(!all.includes("Рабочая редакция без согласования."));
    assert.ok(!all.includes("example.test/benchmark"));
    for (const text of entry.expected.data ?? [])
      assert.ok(data.includes(text), text);
    for (const text of entry.expected.absent ?? [])
      assert.ok(!all.includes(text), text);
    for (const text of entry.expected.gaps ?? [])
      assert.ok(
        result.gaps.some((gap) => gap.includes(text)),
        text
      );
    for (const [source, fieldPath, quote] of entry.expected.evidence ?? []) {
      const cardId = benchmarkSources[source].id;
      const versionId = scoped.find(
        (item) => item.cardId === cardId
      )?.versionId;
      assert.ok(versionId);
      const proof = result.evidence.find(
        (item) =>
          item.cardId === cardId &&
          item.fieldPath === fieldPath &&
          item.quote === quote
      );
      assert.ok(proof, `${source} · ${fieldPath} · ${quote}`);
      assert.equal(proof.versionId, versionId);
      assert.equal(
        proof.href,
        `/knowledge?card=${cardId}&version=${versionId}`
      );
    }
    if (entry.expected.noEvidence) assert.deepEqual(result.evidence, []);
    if (result.type === "video_script") {
      const timing = result.data.scenes.map(({ startSeconds, endSeconds }) => ({
        startSeconds,
        endSeconds,
      }));
      if (entry.material?.kind === "draft" && entry.material.videoTiming) {
        assert.deepEqual(timing, entry.material.videoTiming.scenes);
        assert.equal(
          result.data.durationSeconds,
          entry.material.videoTiming.durationSeconds
        );
      } else {
        assert.equal(
          result.data.durationSeconds,
          entry.options?.durationSeconds
        );
        assert.equal(timing[0]?.startSeconds, 0);
        assert.equal(timing.at(-1)?.endSeconds, result.data.durationSeconds);
      }
    }
  });
}
