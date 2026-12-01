import { createHash } from "node:crypto";
import { z } from "zod";
import type { CanonSource } from "./canon-context";
import {
  checkEditorialEvidence,
  isSafeEditorialOutput,
} from "./editorial-evidence";
import { universities } from "./data";
import {
  CONTOURS,
  placementStatusLabels,
  READINESS_STAGES,
  type KnowledgeCard,
} from "./knowledge";
import type {
  EditorEvidence,
  EditorResult,
  EditorSourceSummary,
} from "./editor-workspace-types";

const fields =
  /^(title|referenceDescription|sphere|initiatorUniversityId|participantUniversityIds\.\d+|coExecutors\.\d+|industrialPartner|readinessStage|contour|confirmedFigures\.\d+|affiliation|partner|placementStatus|placementDetails|workDirections\.\d+|equipment\.\d+|confirmedIndicators\.\d+|campusMetrics\.\d+|tariffs\.\d+|legalEntities\.\d+|universityId|structuredMetrics\.\d+|verifiedFacts\.\d+|document\.identity|document\.clauses\.[\w.-]+|indicator\.(definition|plan|actual)|strategyLinks\.\d+)$/;
const participantField =
  /^(initiatorUniversityId|participantUniversityIds\.\d+|readinessStage)$/;
const unstructuredMeasurement =
  /^(confirmedFigures|confirmedIndicators|campusMetrics|tariffs)\./u;
const hasMeasurementPeriod =
  /(?:\b(?:19|20)\d{2}\b|\d{1,2}\.\d{1,2}\.\d{2,4})/u;
const hasMeasurementUnit =
  /\d\s*(?:%|чел|шт|тыс|млн|руб|м²|ед)(?=$|[^\p{L}\p{N}])/iu;
const unsafeValue =
  /https?:|www\.|(?:[\w.%+-]+)@(?:[\w.-]+)\.\w{2,}|(?:\+7|8)[\s(.-]*\d{3}[\s).-]*\d{3}[\s.-]*\d{2}[\s.-]*\d{2}/iu;

export function safeEditorText(value: string) {
  return isSafeEditorialOutput(value) && !unsafeValue.test(value);
}

export type EditorProjectedSource = EditorSourceSummary & {
  facts: {
    evidenceId: string;
    fieldPath: string;
    label: string;
    text: string;
  }[];
};

const universityNames = new Set(universities.map(({ shortName }) => shortName));
const titleNames = new Set(
  universities.flatMap(({ shortName, fullName }) => [
    shortName,
    fullName,
    `Паспорт вуза: ${shortName}`,
  ])
);
const publicValues: Record<string, { label: string; values: Set<string> }> = {
  title: { label: "Название", values: titleNames },
  initiatorUniversityId: { label: "Вуз-инициатор", values: universityNames },
  participantUniversityIds: { label: "Вуз-участник", values: universityNames },
  universityId: { label: "Вуз", values: universityNames },
  readinessStage: {
    label: "Стадия готовности",
    values: new Set(READINESS_STAGES),
  },
  placementStatus: {
    label: "Статус размещения",
    values: new Set(Object.values(placementStatusLabels)),
  },
  contour: { label: "Контур", values: new Set(CONTOURS) },
};

/** Approval permits local use. Only static public values may be copied into an AI request. */
export function projectEditorModelSource(
  source: EditorProjectedSource
): EditorProjectedSource {
  const facts = source.facts.flatMap((fact) => {
    const field = /^participantUniversityIds\.\d+$/u.test(fact.fieldPath)
      ? "participantUniversityIds"
      : fact.fieldPath;
    if (!Object.hasOwn(publicValues, field)) return [];
    const { label, values } = publicValues[field];
    return values.has(fact.text) ? [{ ...fact, label }] : [];
  });
  return {
    ...source,
    title: facts.find(({ fieldPath }) => fieldPath === "title")?.text ?? "",
    facts,
  };
}
function evidenceId(
  cardId: string,
  versionId: string,
  field: string,
  value: string
) {
  return createHash("sha256")
    .update(JSON.stringify([cardId, versionId, field, value]))
    .digest("hex")
    .slice(0, 24);
}

export function projectEditorSources(
  sources: CanonSource[]
): EditorProjectedSource[] {
  return sources
    .filter((source) => safeEditorText(source.title))
    .map(({ cardId, versionId, title, type, href, facts }) => ({
      cardId,
      versionId,
      title,
      type,
      href,
      facts: facts
        .filter(
          ({ field, text, label }) =>
            fields.test(field) &&
            text.length <= 1_000 &&
            label.length <= 200 &&
            safeEditorText(text) &&
            safeEditorText(label) &&
            (!unstructuredMeasurement.test(field) ||
              !/\d/u.test(text) ||
              (hasMeasurementPeriod.test(text) &&
                hasMeasurementUnit.test(text)))
        )
        .map(({ field, label, text }) => ({
          evidenceId: evidenceId(cardId, versionId, field, text),
          fieldPath: field,
          label,
          text,
        })),
    }));
}

export function visibleEditorEvidence(
  sources: EditorProjectedSource[]
): EditorEvidence[] {
  return sources.flatMap(({ cardId, versionId, title, href, facts }) =>
    facts.map(({ evidenceId, fieldPath, label, text }) => ({
      evidenceId,
      cardId,
      versionId,
      title,
      href,
      fieldPath,
      label,
      quote: text,
    }))
  );
}

export const evidenceSelectionSchema = z.strictObject({
  evidenceId: z.string().regex(/^[a-f0-9]{24}$/),
  quote: z.string().min(1).max(1_000),
  statement: z.string().trim().min(1).max(1_000).optional(),
});
export type EvidenceSelection = z.infer<typeof evidenceSelectionSchema>;

export function verifyEditorSelection(
  selection: EvidenceSelection[],
  sources: EditorProjectedSource[]
) {
  const available = new Map(
    visibleEditorEvidence(sources).map((item) => [item.evidenceId, item])
  );
  const chosen = new Map<string, EditorEvidence>();
  for (const { evidenceId, quote } of selection) {
    const evidence = available.get(evidenceId);
    if (evidence?.quote === quote) chosen.set(evidenceId, evidence);
  }
  return [...chosen.values()];
}

export function recheckEditorEvidence(
  stored: EditorEvidence[],
  current: EditorProjectedSource[]
) {
  const verified = verifyEditorSelection(stored, current);
  return { evidence: verified, changed: stored.length !== verified.length };
}

export function completeProjectEvidence(
  chosen: EditorEvidence[],
  sources: EditorProjectedSource[]
) {
  const visible = visibleEditorEvidence(sources);
  const included = new Set<string>();
  const verified = new Map<string, EditorEvidence>();
  for (const initial of chosen) {
    if (included.has(initial.cardId)) continue;
    const mandatory = visible.filter(
      (item) =>
        item.cardId === initial.cardId &&
        (item.fieldPath === "title" || participantField.test(item.fieldPath))
    );
    const required = new Map(
      [...mandatory, initial].map((item) => [item.evidenceId, item])
    );
    if (verified.size + required.size > 24) continue;
    included.add(initial.cardId);
    for (const item of required.values()) verified.set(item.evidenceId, item);
  }
  for (const item of chosen) {
    if (verified.size >= 24) break;
    if (included.has(item.cardId)) verified.set(item.evidenceId, item);
  }
  return [...verified.values()];
}

export function supportedEditorStatement(
  text: string,
  evidence: EditorEvidence,
  cards: KnowledgeCard[]
) {
  if (!safeEditorText(text)) return false;
  if (text === evidence.quote) return true;
  // Generated wording can reuse only this already-approved semantic unit. The
  // conservative verifier rejects a clause supported solely by another field.
  const sourceCard = cards.find((card) => card.id === evidence.cardId);
  if (!sourceCard) return false;
  const { findings } = checkEditorialEvidence(text, [sourceCard]);
  return (
    findings.length > 0 &&
    findings.every(
      (finding) =>
        finding.level === "green" &&
        finding.sourceCardId === evidence.cardId &&
        evidence.quote.includes(finding.quote.replace(/[.!?]+$/u, "").trim())
    )
  );
}

function factLine(evidence: EditorEvidence) {
  return evidence.fieldPath === "title"
    ? evidence.quote
    : evidence.label + " — " + evidence.quote;
}

export function buildLocalResult(
  skill: "brief" | "gaps",
  sources: EditorProjectedSource[]
): EditorResult {
  const first = sources[0];
  const evidence = completeProjectEvidence(
    visibleEditorEvidence(sources.slice(0, 3)).slice(0, 12),
    sources
  );
  const title = first?.title ?? "Основания для материала";
  const gaps = first
    ? [
        "Сверьте период и подтверждающий документ для сведений, отсутствующих в выбранных источниках.",
      ]
    : [
        "Уточните название проекта, вуз или период и выберите утверждённые карточки.",
      ];
  if (skill === "brief")
    return {
      type: "brief",
      data: {
        title,
        summary: first ? "Справка по утверждённым карточкам" : "",
        facts: evidence.map(
          (item) =>
            (sources.length > 1 && item.fieldPath !== "title"
              ? item.title + ". "
              : "") + factLine(item)
        ),
      },
      evidence,
      gaps,
      proposals: [],
    };
  return {
    type: "gaps",
    data: {
      title,
      items: sources.length
        ? sources.slice(0, 6).map((source) => ({
            question:
              "Какие сведения или документы нужно добавить по теме «" +
              source.title +
              "»?",
            basis: source.facts.some(
              (fact) => fact.fieldPath === "readinessStage"
            )
              ? "В карточке есть утверждённая стадия проекта."
              : "В выбранной карточке не указана стадия проекта.",
            askRole: "Владелец карточки",
          }))
        : [
            {
              question: "Какой проект, вуз и период нужно проверить?",
              basis: "Утверждённый источник пока не выбран.",
              askRole: "",
            },
          ],
    },
    evidence,
    gaps,
    proposals: [],
  };
}
