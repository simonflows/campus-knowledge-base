import { z } from "zod";
import { universities } from "./data";
import type { KnowledgeCard } from "./knowledge";
import {
  indexKnowledgeFragment,
  knowledgeQueryTerms,
  matchKnowledgeTerm,
} from "./knowledge-query";
import {
  completeProjectEvidence,
  evidenceSelectionSchema,
  projectEditorModelSource,
  supportedEditorStatement,
  verifyEditorSelection,
  visibleEditorEvidence,
  type EditorProjectedSource,
} from "./editor-agent-evidence";
import type { EditorEvidence, EditorResult } from "./editor-workspace-types";
import type { EditorReadMaterial } from "./editor-agent-tools";
import type { RunInput } from "./validation/editor-workspace";

const gapMessages = {
  source: "Уточните, какая утверждённая карточка подтверждает этот тезис.",
  status:
    "На какой стадии находится работа и каким документом это подтверждено?",
  period: "За какой период приведены сведения?",
  metric:
    "Как измерялся результат, какая единица и где опубликовано подтверждение?",
  role: "Кто отвечает за этот этап и где описана его роль?",
  date: "Когда произошло событие и где указана точная дата?",
};
export const gapKindSchema = z.enum([
  "source",
  "status",
  "period",
  "metric",
  "role",
  "date",
]);
export const layoutSchema = z.enum([
  "facts_first",
  "status_first",
  "participants_first",
]);
export const modelResultSchema = z.strictObject({
  picks: z.array(evidenceSelectionSchema).max(16),
  layout: layoutSchema,
  gaps: z.array(gapKindSchema).max(6),
});
export type EditorPlan = z.infer<typeof modelResultSchema>;

function rank(evidence: EditorEvidence, layout: EditorPlan["layout"]) {
  if (layout === "status_first" && /Stage|Status/.test(evidence.fieldPath))
    return 0;
  if (
    layout === "participants_first" &&
    /UniversityId/.test(evidence.fieldPath)
  )
    return 0;
  return evidence.fieldPath === "title" ? 1 : 2;
}
function wholeLines(lines: string[], limit: number) {
  const kept: string[] = [];
  let length = 0;
  for (const line of lines) {
    if (length + line.length + 1 > limit) continue;
    kept.push(line);
    length += line.length + 1;
  }
  return kept.join("\n");
}

const audienceProfiles = {
  applicants: {
    opening:
      "С чего начать знакомство? Посмотрите, на каком этапе работа и кто в ней участвует.",
    question:
      "Что об этой работе вы хотели бы узнать перед выбором направления?",
    firstCaption: "Знакомство с проектом",
    nextCaption: "Что стоит уточнить",
    layout: "status_first",
  },
  teachers: {
    opening:
      "Что можно обсудить на занятии? Разберите состав участников и ход работы.",
    question: "Какое задание или обсуждение можно построить на этих сведениях?",
    firstCaption: "Материал для занятия",
    nextCaption: "Вопрос для обсуждения",
    layout: "participants_first",
  },
  general: {
    opening: "Начнём с основных сведений о теме.",
    question: "Какой следующий вопрос стоит задать участникам?",
    firstCaption: "О чём речь",
    nextCaption: "Следующий вопрос",
    layout: "facts_first",
  },
} as const;

export function editorAudienceProfile(audience?: string) {
  const label = audience?.trim().toLocaleLowerCase("ru") ?? "";
  if (/(?:абитуриент|поступающ|школьник|первокурсник)/u.test(label))
    return "applicants";
  if (/(?:преподавател|педагог|методист)/u.test(label)) return "teachers";
  return "general";
}

const stageExplanations = new Map([
  ["НИОКР", "Научно-исследовательские и опытно-конструкторские работы."],
  ["Прототип", "Опытный образец, на котором проверяют замысел."],
  ["Испытания", "Проверка работы и характеристик образца."],
]);
const visualDirections = new Set([
  "аудитория",
  "лаборатория",
  "класс",
  "кампус",
  "экран",
  "титульный кадр",
  "общий план",
  "средний план",
  "крупный план",
  "панорама",
  "графика",
  "инфографика",
  "заставка",
  "переход",
  "кадр с пояснением",
  "кадр из учебной аудитории",
  "вид на класс",
]);

const normalizedWords = (text: string) =>
  " " +
  text
    .normalize("NFKC")
    .toLocaleLowerCase("ru")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim() +
  " ";

function referencedMaterialEvidence(
  material: EditorReadMaterial | null,
  sources: EditorProjectedSource[]
) {
  if (!material) return [];
  const contents = normalizedWords(material.text);
  return visibleEditorEvidence(sources)
    .filter(
      ({ quote, fieldPath }) =>
        fieldPath !== "title" &&
        quote.length >= 12 &&
        contents.includes(normalizedWords(quote))
    )
    .slice(0, 8);
}

const localFactKinds =
  /^(?:structuredMetrics\.\d+|verifiedFacts\.\d+|indicator\.(?:plan|actual)|document\.identity)$/u;
const yearPattern = /\b(?:19|20|21)\d{2}\b|\b2200\b/gu;
const universityNames = universities.map(({ shortName, fullName }) => ({
  shortName: normalizedWords(shortName),
  fullName: normalizedWords(fullName),
}));

function localFactPeriod(evidence: EditorEvidence) {
  if (evidence.fieldPath === "document.identity")
    return / от (\d{4})-\d{2}-\d{2}\.$/u.exec(evidence.quote)?.[1];
  if (evidence.fieldPath.startsWith("indicator."))
    return /(?:план к|по состоянию на) (\d{4})-\d{2}-\d{2}/u.exec(
      evidence.quote
    )?.[1];
  return /^.+: .+ .+, (\d{4}) год, (?:план|факт)$/u.exec(evidence.quote)?.[1];
}

function selectLocalEditorFacts(
  input: RunInput,
  sources: EditorProjectedSource[]
) {
  if (input.skill === "gaps" || input.skill === "interview") return [];
  const years = new Set(input.brief.match(yearPattern) ?? []);
  const brief = normalizedWords(input.brief);
  const requestedUniversities = universityNames.filter(
    ({ shortName, fullName }) =>
      brief.includes(shortName) || brief.includes(fullName)
  );
  const terms = knowledgeQueryTerms(input.brief).filter((words) =>
    words.some((word) => word.length >= 4 && /\p{L}/u.test(word))
  );
  return sources
    .flatMap((source) => {
      const candidates = visibleEditorEvidence([source]).flatMap((evidence) => {
        if (!localFactKinds.test(evidence.fieldPath)) return [];
        const period = localFactPeriod(evidence);
        if (!period || (years.size && !years.has(period))) return [];
        // Check the measurement's scope, excluding the reference to its confirming document.
        const scope = normalizedWords(evidence.quote.split(":")[0]);
        const scopeNames = universityNames.filter(
          ({ shortName, fullName }) =>
            scope.includes(shortName) || scope.includes(fullName)
        );
        if (
          requestedUniversities.length &&
          scopeNames.length &&
          !scopeNames.some((name) => requestedUniversities.includes(name))
        )
          return [];
        const topic = indexKnowledgeFragment(evidence.label);
        const score = terms.filter(
          (term) => matchKnowledgeTerm(topic, term) >= 0
        ).length;
        return [{ evidence, score }];
      });
      const hasTopicMatch = candidates.some(({ score }) => score > 0);
      return candidates
        .filter(({ score }) => !hasTopicMatch || score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3)
        .map(({ evidence }) => evidence);
    })
    .slice(0, 8);
}

function renderAdaptation(
  title: string,
  lines: string[],
  evidence: EditorEvidence[],
  audience: ReturnType<typeof editorAudienceProfile>,
  material: EditorReadMaterial | null
):
  | Pick<Extract<EditorResult, { type: "explain" }>, "type" | "data">
  | Pick<Extract<EditorResult, { type: "video_script" }>, "type" | "data"> {
  const profile = audienceProfiles[audience];
  if (
    material?.kind === "draft" &&
    material.type === "video_script" &&
    material.videoTiming
  ) {
    const { durationSeconds, scenes } = material.videoTiming;
    const timing = scenes.length
      ? scenes
      : [{ startSeconds: 0, endSeconds: durationSeconds, shot: "" }];
    const chunks = [profile.opening, ...lines, profile.question];
    return {
      type: "video_script",
      data: {
        title,
        durationSeconds,
        scenes: timing.map(({ startSeconds, endSeconds, shot = "" }, index) => {
          const first = Math.ceil((index * chunks.length) / timing.length);
          const last = Math.ceil(((index + 1) * chunks.length) / timing.length);
          const text = wholeLines(chunks.slice(first, last), 4_000);
          const keepShot =
            visualDirections.has(shot.toLocaleLowerCase("ru")) ||
            evidence.some(({ quote }) => quote === shot);
          return {
            startSeconds,
            endSeconds,
            shot: keepShot
              ? shot
              : index === 0
                ? "Титульный кадр"
                : "Кадр с пояснением",
            line: text || profile.question,
            caption:
              index === 0
                ? profile.firstCaption
                : index === timing.length - 1
                  ? profile.nextCaption
                  : "Подтверждённые сведения",
          };
        }),
      },
    };
  }
  const glossary = evidence
    .filter(({ fieldPath }) =>
      /^(?:readinessStage|placementStatus)$/u.test(fieldPath)
    )
    .slice(0, 6)
    .map(({ fieldPath, label, quote }) => ({
      term: fieldPath === "readinessStage" ? quote : label,
      meaning:
        fieldPath === "readinessStage"
          ? (stageExplanations.get(quote) ?? `${label} — ${quote}`)
          : quote,
    }));
  return {
    type: "explain",
    data: {
      title,
      text: wholeLines(
        [title, "", profile.opening, "", ...lines, "", profile.question],
        20_000
      ).trim(),
      glossary,
    },
  };
}

export function buildEditorAdaptationFallback(
  input: RunInput,
  sources: EditorProjectedSource[],
  material: EditorReadMaterial | null
) {
  const scoped = sources.slice(0, 3);
  const profile = audienceProfiles[editorAudienceProfile(input.audience)];
  const available = visibleEditorEvidence(scoped);
  const preferred = available.filter(({ fieldPath }) => fieldPath !== "title");
  const prioritized = new Map(
    referencedMaterialEvidence(material, scoped).map((item) => [
      item.evidenceId,
      item,
    ])
  );
  for (const item of preferred.sort(
    (a, b) => rank(a, profile.layout) - rank(b, profile.layout)
  ))
    prioritized.set(item.evidenceId, item);
  const picks = [...prioritized.values()]
    .slice(0, 8)
    .map(({ evidenceId, quote }) => ({ evidenceId, quote }));
  const result = arrangeEditorResult(
    input,
    { picks, layout: profile.layout, gaps: [] },
    scoped,
    [],
    scoped,
    material
  );
  result.gaps.push(
    "Подача собрана локально по утверждённым полям. Проверьте полноту перед применением."
  );
  return result;
}

export function arrangeEditorResult(
  input: RunInput,
  plan: EditorPlan,
  sources: EditorProjectedSource[],
  cards: KnowledgeCard[],
  fullSources = sources,
  material: EditorReadMaterial | null = null
): EditorResult {
  const valid = verifyEditorSelection(plan.picks, sources);
  const selectedIds = new Set(valid.map(({ cardId }) => cardId));
  const selectedSources = fullSources.filter(
    (source) =>
      selectedIds.has(source.cardId) ||
      (input.sources.some(
        ({ cardId, versionId }) =>
          cardId === source.cardId && versionId === source.versionId
      ) &&
        !projectEditorModelSource(source).facts.length)
  );
  // Match exact approved statements against the input on the server. They need
  // not be part of the provider's restricted vocabulary, and the input cannot
  // turn any new or edited claim into a fact.
  const matched =
    input.skill === "explain"
      ? referencedMaterialEvidence(material, selectedSources)
      : [];
  const localFacts = selectLocalEditorFacts(input, selectedSources);
  const evidence = completeProjectEvidence(
    [...valid, ...matched, ...localFacts],
    fullSources
  );
  const unverified = plan.picks.some(
    (pick) =>
      !valid.some((item) => item.evidenceId === pick.evidenceId) ||
      Boolean(
        pick.statement &&
        !valid.some(
          (item) =>
            item.evidenceId === pick.evidenceId &&
            supportedEditorStatement(pick.statement!, item, cards)
        )
      )
  );
  const statements = new Map<string, string>();
  for (const pick of plan.picks) {
    const source = valid.find((item) => item.evidenceId === pick.evidenceId);
    if (
      source &&
      pick.statement &&
      supportedEditorStatement(pick.statement, source, cards)
    )
      statements.set(pick.evidenceId, pick.statement);
  }
  const gaps = [
    ...new Set(
      [...plan.gaps, ...(unverified ? ["source" as const] : [])].map(
        (gap) => gapMessages[gap]
      )
    ),
  ];
  const involved = fullSources.filter(({ cardId }) =>
    evidence.some((item) => item.cardId === cardId)
  );
  const title = involved[0]?.title ?? "Рабочий материал";
  const audience = editorAudienceProfile(input.audience);
  const layout =
    input.skill === "explain" && audience !== "general"
      ? audienceProfiles[audience].layout
      : plan.layout;
  const evidenceText = [...evidence]
    .sort(
      (a, b) =>
        rank(a, layout) - rank(b, layout) ||
        rank(a, plan.layout) - rank(b, plan.layout)
    )
    .filter((item) => item.fieldPath !== "title")
    .map((item) => {
      const prefix = involved.length > 1 ? item.title + ". " : "";
      const explanation =
        input.skill === "explain" &&
        audience === "applicants" &&
        item.fieldPath === "readinessStage"
          ? stageExplanations.get(item.quote)
          : undefined;
      return (
        prefix +
        item.label +
        " — " +
        (statements.get(item.evidenceId) ?? item.quote) +
        (explanation ? ". " + explanation : "")
      );
    });
  const base = { evidence, gaps, proposals: [] };
  const draftTitle = title.slice(0, 250);
  const durationSeconds =
    input.durationSeconds ?? (input.skill === "speech" ? 180 : 45);
  switch (input.skill) {
    case "article":
      return {
        ...base,
        type: "article",
        data: {
          title: draftTitle,
          lead: (evidenceText[0] ?? title).slice(0, 4_000),
          sections: involved.map((item) => ({
            heading: item.title.slice(0, 600),
            body: wholeLines(
              evidenceText.filter(
                (text) =>
                  involved.length === 1 || text.startsWith(item.title + ". ")
              ),
              4_000
            ),
          })),
        },
      };
    case "post":
      return {
        ...base,
        type: "post",
        data: {
          title: draftTitle,
          channel: input.channel ?? "Социальные сети",
          text: wholeLines([title, "", ...evidenceText], 20_000).trim(),
        },
      };
    case "video_script": {
      const lines = evidenceText.length ? evidenceText : [title];
      const count = Math.min(6, durationSeconds, lines.length);
      const scenes = Array.from({ length: count }, (_unused, index) => {
        const first = Math.floor((index * lines.length) / count);
        const last = Math.floor(((index + 1) * lines.length) / count);
        return {
          startSeconds: Math.floor((durationSeconds * index) / count),
          endSeconds: Math.floor((durationSeconds * (index + 1)) / count),
          shot: index === 0 ? "Титульный кадр" : "Карточка факта на экране",
          line: wholeLines(lines.slice(first, last), 4_000),
          caption: index === 0 ? draftTitle : "Факт из утверждённой карточки",
        };
      });
      return {
        ...base,
        type: "video_script",
        data: { title: draftTitle, durationSeconds, scenes },
      };
    }
    case "brief":
      return {
        ...base,
        type: "brief",
        data: {
          title: draftTitle,
          summary: evidenceText[0] ?? "",
          facts: evidenceText,
        },
      };
    case "interview": {
      const participants = [
        ...new Set(
          evidence
            .filter((item) => /participantUniversityIds/.test(item.fieldPath))
            .map((item) => item.quote)
        ),
      ];
      const themeQuestions = [
        {
          topic: "Задача",
          question: "Какую задачу решает эта работа?",
          followUp: "Как вы определили её приоритет?",
        },
        {
          topic: "Этапы",
          question: "Что было сделано к текущему этапу?",
          followUp: "Какие шаги вы рассматриваете дальше?",
        },
        {
          topic: "Участники",
          question: participants.length
            ? "Как распределена работа между участниками, включая " +
              participants.join(" и ") +
              "?"
            : "Кого вы привлекли к работе и за какие направления отвечают участники?",
          followUp: "Что помогает согласовывать общие решения?",
        },
        {
          topic: "Проверка",
          question: "Как вы проверяете результат?",
          followUp: "Какие критерии или документы можно посмотреть?",
        },
        {
          topic: "Следующий шаг",
          question: "Что предстоит уточнить перед следующим этапом?",
          followUp: "С кем стоит обсудить этот вопрос?",
        },
      ];
      const rotate =
        plan.layout === "participants_first"
          ? 2
          : plan.layout === "status_first"
            ? 1
            : 0;
      const questions = [
        ...themeQuestions.slice(rotate),
        ...themeQuestions.slice(0, rotate),
      ];
      return {
        ...base,
        type: "interview",
        data: { title: draftTitle, questions },
      };
    }
    case "speech": {
      const lines = evidenceText.length ? evidenceText : [title];
      const count = Math.min(durationSeconds, 5, lines.length);
      const maxTime = Math.max(count, Math.floor(durationSeconds * 0.75));
      const points = Array.from({ length: count }, (_unused, index) => ({
        text: wholeLines(
          lines.slice(
            Math.floor((index * lines.length) / count),
            Math.floor(((index + 1) * lines.length) / count)
          ),
          4_000
        ),
        seconds:
          Math.floor((maxTime * (index + 1)) / count) -
          Math.floor((maxTime * index) / count),
      }));
      return {
        ...base,
        type: "speech",
        data: {
          title: draftTitle,
          durationSeconds,
          intro: "Тема выступления — " + title,
          points,
          conclusion: "Вопросы к обсуждению собраны отдельно.",
        },
      };
    }
    case "explain": {
      const adaptation = renderAdaptation(
        draftTitle,
        evidenceText,
        evidence,
        audience,
        material
      );
      if (
        adaptation.type === "video_script" &&
        adaptation.data.scenes.some(
          ({ line, startSeconds, endSeconds }) =>
            line.trim().split(/\s+/u).length > (endSeconds - startSeconds) * 3
        )
      )
        gaps.push(
          "Проверьте темп чтения и при необходимости сократите реплики."
        );
      return { ...base, ...adaptation };
    }
    case "gaps":
      return {
        ...base,
        type: "gaps",
        data: {
          title: draftTitle,
          items: (gaps.length ? gaps : [gapMessages.source]).map(
            (question) => ({
              question,
              basis: involved.length
                ? "Проверьте выбранные карточки и связанные документы."
                : "Утверждённое основание требуется.",
              askRole: involved.length ? "Владелец карточки" : "",
            })
          ),
        },
      };
  }
}
