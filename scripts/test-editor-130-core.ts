import assert from "node:assert/strict";
import test from "node:test";
import {
  draftCreateSchema,
  draftDataSchemas,
  runCreateSchema,
} from "../lib/validation/editor-workspace";
import {
  buildLocalResult,
  projectEditorSources,
  verifyEditorSelection,
} from "../lib/editor-agent-evidence";
import type { CanonSource } from "../lib/canon-context";
import {
  editorFinalModel,
  parseEditorChatReply,
} from "../lib/editor-agent-transport";
import {
  arrangeEditorResult,
  modelResultSchema,
} from "../lib/editor-agent-result";

const source: CanonSource = {
  id: "s1",
  cardId: "joint",
  versionId: "v1",
  title: "Учебный тренажёр",
  type: "project",
  href: "/knowledge?card=joint&version=v1",
  constraints: [],
  facts: [
    { id: "f1", field: "title", label: "Название", text: "Учебный тренажёр" },
    {
      id: "f2",
      field: "participantUniversityIds.0",
      label: "Вуз-участник",
      text: "МИДиС",
    },
    {
      id: "f3",
      field: "participantUniversityIds.1",
      label: "Вуз-участник",
      text: "ЮУГМУ",
    },
    {
      id: "f4",
      field: "readinessStage",
      label: "Стадия",
      text: "Прототипирование",
    },
    { id: "f5", field: "head", label: "Контакт", text: "hidden@example.test" },
    {
      id: "f6",
      field: "customFields.hidden",
      label: "Служебное",
      text: "Закрытая заметка",
    },
  ],
};

test("declines owner overrides, cross-format input, invalid scenes and model consent bypass", () => {
  const post = {
    type: "post",
    idempotencyKey: "create-test-1",
    data: { title: "Материал", channel: "VK", text: "Текст" },
  };
  assert.equal(draftCreateSchema.safeParse(post).success, true);
  assert.equal(
    draftCreateSchema.safeParse({ ...post, ownerId: "other" }).success,
    false
  );
  assert.equal(
    draftCreateSchema.safeParse({ ...post, type: "brief" }).success,
    false
  );
  assert.equal(
    draftDataSchemas.video_script.safeParse({
      title: "",
      durationSeconds: 30,
      scenes: [
        { startSeconds: 0, endSeconds: 10, shot: "", line: "", caption: "" },
        { startSeconds: 9, endSeconds: 12, shot: "", line: "", caption: "" },
      ],
    }).success,
    false
  );
  assert.equal(
    runCreateSchema.safeParse({
      skill: "post",
      brief: "Составить пост",
      idempotencyKey: "run-test-1",
    }).success,
    false
  );
});

test("does not project hidden fields, verifies exact citations and preserves both participants", () => {
  const projected = projectEditorSources([source]);
  assert.deepEqual(
    projected[0].facts.map((item) => item.text),
    ["Учебный тренажёр", "МИДиС", "ЮУГМУ", "Прототипирование"]
  );
  const refs = projected[0].facts.map((fact) => ({
    evidenceId: fact.evidenceId,
    quote: fact.text,
  }));
  assert.equal(
    verifyEditorSelection([{ ...refs[1], quote: "ЮУГМУ" }], projected).length,
    0
  );
  const result = buildLocalResult("brief", projected);
  assert.match(JSON.stringify(result), /МИДиС.*ЮУГМУ/);
  assert.doesNotMatch(JSON.stringify(result), /example\.test|Закрытая заметка/);
});

test("accepts one bounded native function call and rejects incomplete or refusal replies", () => {
  const usage = { prompt_tokens: 120, completion_tokens: 20 };
  assert.deepEqual(
    parseEditorChatReply({
      usage,
      choices: [
        {
          finish_reason: "tool_calls",
          message: {
            tool_calls: [
              {
                id: "tc_1",
                type: "function",
                function: {
                  name: "search_sources",
                  arguments: '{"query":"тренажёр"}',
                },
              },
            ],
          },
        },
      ],
    }),
    {
      kind: "tools",
      calls: [
        { id: "tc_1", name: "search_sources", args: { query: "тренажёр" } },
      ],
      usage: { inputTokens: 120, outputTokens: 20 },
    }
  );
  for (const [finish_reason, message] of [
    ["length", { content: "partial" }],
    ["stop", { refusal: "refused", content: "unused" }],
  ]) {
    assert.throws(() =>
      parseEditorChatReply({ usage, choices: [{ finish_reason, message }] })
    );
  }
});

test("each editor format keeps a linked joint project and drops unsupported statement wording", () => {
  const sources = projectEditorSources([source]);
  const [title] = sources[0].facts;
  const output = modelResultSchema.parse({
    picks: [
      {
        evidenceId: title.evidenceId,
        quote: title.text,
        statement: "Проект внедрили в 2024 году.",
      },
    ],
    layout: "facts_first",
    gaps: [],
  });
  for (const skill of [
    "article",
    "post",
    "video_script",
    "brief",
    "interview",
    "speech",
    "explain",
    "gaps",
  ] as const) {
    const result = arrangeEditorResult(
      {
        skill,
        brief: "Составить материал",
        allowModel: true,
        mode: "model",
        sources: [],
        idempotencyKey: "arrange-1",
      },
      output,
      sources,
      []
    );
    assert.equal(result.type, skill);
    assert.match(JSON.stringify(result), /МИДиС.*ЮУГМУ/);
    assert.doesNotMatch(JSON.stringify(result), /внедрили|2024/);
  }
});

test("offline comparison corpus: 24 controls retain attribution, dates and modalities without provider calls", () => {
  const withPlan: CanonSource = {
    ...source,
    facts: [
      ...source.facts,
      {
        id: "f7",
        field: "verifiedFacts.0",
        label: "Учебная аудитория",
        text: "Кампус: 8 ед., 2027 год, план",
      },
    ],
  };
  const [current] = projectEditorSources([withPlan]);
  const stale = projectEditorSources([{ ...withPlan, versionId: "v0" }])[0];
  const durations: number[] = [];
  for (const skill of [
    "article",
    "post",
    "video_script",
    "brief",
    "interview",
    "speech",
    "explain",
    "gaps",
  ] as const) {
    for (const scenario of ["joint", "plan", "stale"] as const) {
      const start = performance.now();
      const proof =
        scenario === "joint"
          ? current.facts[0]
          : scenario === "plan"
            ? current.facts.at(-1)!
            : stale.facts[0];
      const edit = modelResultSchema.parse({
        picks: [
          {
            evidenceId: proof.evidenceId,
            quote: proof.text,
            ...(scenario === "plan" && {
              statement: "В 2024 году сдали 9 объектов.",
            }),
          },
        ],
        layout: "status_first",
        gaps: [],
      });
      const result = arrangeEditorResult(
        {
          skill,
          brief: "Справка для встречи",
          sources: [],
          allowModel: true,
          mode: "model",
          idempotencyKey: "corpus-test",
        },
        edit,
        [current],
        []
      );
      assert.equal(result.type, skill);
      const label = skill + "/" + scenario;
      assert.doesNotMatch(
        JSON.stringify(result),
        /hidden@example|Закрытая заметка|2024|сдали 9/u,
        label
      );
      if (scenario === "stale") assert.equal(result.evidence.length, 0, label);
      else
        assert.match(JSON.stringify(result.evidence), /МИДиС.*ЮУГМУ/u, label);
      if (scenario === "plan")
        assert.match(
          JSON.stringify(result.evidence),
          /8 ед\., 2027 год, план/u,
          label
        );
      durations.push(performance.now() - start);
    }
  }
  const p95 = durations.sort((a, b) => a - b)[
    Math.ceil(0.95 * durations.length) - 1
  ];
  console.log("Editor offline corpus", {
    cases: durations.length,
    p95LocalMs: Number(p95.toFixed(2)),
    providerCalls: 0,
  });
});

test("only supported complex skills can opt into the strong final model", () => {
  assert.equal(editorFinalModel("article", ""), "aliceai-llm-flash");
  assert.equal(
    editorFinalModel("speech", "article, speech,post"),
    "aliceai-llm"
  );
  assert.equal(
    editorFinalModel("post", "post, arbitrary"),
    "aliceai-llm-flash"
  );
});
