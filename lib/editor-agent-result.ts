import { z } from "zod";
import type { KnowledgeCard } from "./knowledge";
import {
  completeProjectEvidence,
  evidenceSelectionSchema,
  supportedEditorStatement,
  verifyEditorSelection,
  type EditorProjectedSource,
} from "./editor-agent-evidence";
import type { EditorEvidence, EditorResult } from "./editor-workspace-types";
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

export function arrangeEditorResult(
  input: RunInput,
  plan: EditorPlan,
  sources: EditorProjectedSource[],
  cards: KnowledgeCard[],
  fullSources = sources
): EditorResult {
  const valid = verifyEditorSelection(plan.picks, sources);
  const evidence = completeProjectEvidence(valid, fullSources);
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
  const involved = sources.filter(({ cardId }) =>
    evidence.some((item) => item.cardId === cardId)
  );
  const title = involved[0]?.title ?? "Рабочий материал";
  const evidenceText = [...evidence]
    .sort((a, b) => rank(a, plan.layout) - rank(b, plan.layout))
    .filter((item) => item.fieldPath !== "title")
    .map((item) => {
      const prefix = involved.length > 1 ? item.title + ". " : "";
      return (
        prefix +
        item.label +
        " — " +
        (statements.get(item.evidenceId) ?? item.quote)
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
    case "explain":
      return {
        ...base,
        type: "explain",
        data: {
          title: draftTitle,
          text: wholeLines([title, "", ...evidenceText], 20_000).trim(),
          glossary: evidence
            .filter((item) =>
              /readinessStage|placementStatus/.test(item.fieldPath)
            )
            .slice(0, 6)
            .map((item) => ({ term: item.label, meaning: item.quote })),
        },
      };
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
