import type { SessionUser } from "../../lib/auth";
import type { EditorPlan } from "../../lib/editor-agent-result";
import type { EditorReadMaterial } from "../../lib/editor-agent-tools";
import { folderIds, type ProjectCard } from "../../lib/knowledge";
import type {
  AgentSkill,
  RunInput,
} from "../../lib/validation/editor-workspace";

const project: ProjectCard = {
  id: "benchmark-atlas",
  type: "project",
  title: "Атлас световых маршрутов",
  folderId: folderIds.joint,
  owners: [],
  ownerIds: ["benchmark-owner"],
  referenceDescription: "Учебный стенд для разбора маршрутов в помещении.",
  stopFormula: "",
  createdAt: "2025-01-01T00:00:00.000Z",
  updatedAt: "2026-10-12T00:00:00.000Z",
  status: "approved",
  sphere: "Учебные технологии",
  initiatorUniversityId: "midis",
  participantUniversityIds: ["susmu"],
  coExecutors: [],
  industrialPartner: "",
  readinessStage: "Испытания",
  contour: "кампус",
  confirmedFigures: [],
  isJoint: true,
  verifiedFacts: [
    {
      id: "benchmark-actual",
      label: "Испытанные стенды",
      scope: "Атлас световых маршрутов",
      year: 2025,
      value: "4",
      unit: "ед.",
      kind: "actual",
      evidenceUrl: "https://example.test/benchmark/act-2025",
    },
    {
      id: "benchmark-plan",
      label: "Стенды к испытанию",
      scope: "Атлас световых маршрутов",
      year: 2027,
      value: "8",
      unit: "ед.",
      kind: "plan",
      evidenceUrl: "https://example.test/benchmark/plan-2027",
    },
  ],
};

// Historic versions are included for the simulated reply. The active catalog is built from benchmarkCards.
export const benchmarkSources = {
  current: project,
  old: {
    ...project,
    readinessStage: "Прототип",
    updatedAt: "2025-10-09T00:00:00.000Z",
    verifiedFacts: [],
  },
  similar: {
    ...project,
    id: "benchmark-outdoors",
    title: "Атлас световых маршрутов на улице",
    referenceDescription: "Макет уличной навигации для отдельного проекта.",
    readinessStage: "Идея",
    verifiedFacts: [],
    isJoint: false,
    participantUniversityIds: [],
    initiatorUniversityId: "susmu",
  },
  withdrawn: {
    ...project,
    id: "benchmark-withdrawn",
    title: "Архив закрытых маршрутов",
    referenceDescription: "Стенд из отозванной карточки.",
    verifiedFacts: [],
  },
} satisfies Record<string, ProjectCard>;

export const benchmarkCards: ProjectCard[] = [
  {
    ...project,
    status: "pending",
    readinessStage: "Внедрено",
    referenceDescription: "Рабочая редакция без согласования.",
    approvedSnapshot: project,
  },
  benchmarkSources.similar,
  { ...benchmarkSources.withdrawn, status: "rejected" },
  {
    ...project,
    id: "benchmark-incomplete",
    title: "Неполная карточка макета",
    status: "pending",
    readinessStage: "Не уточнено",
    contour: "не уточнён",
    verifiedFacts: [],
  },
];

const participant = (
  id: string,
  role: SessionUser["role"],
  universityId?: string
): SessionUser => ({
  id: `benchmark-${id}`,
  name: `Участник теста ${id}`,
  role,
  universityId,
  organization: "Учебная фикстура",
  position: "",
  ownershipLabel: "",
  ownerAliases: [],
  organizationAliases: [],
});

export const benchmarkParticipants = {
  authorA: participant("author-a", "author"),
  authorB: participant("author-b", "author"),
  owner: participant("owner", "university_owner", "midis"),
  press: participant("press", "university_pr", "susmu"),
};

type Source = keyof typeof benchmarkSources;
type ClaimPick = {
  source: Source;
  fieldPath: string;
  quote?: string;
  statement?: string;
};
type ExpectedEvidence = readonly [Source, string, string];
type BenchmarkBrief = {
  id: string;
  actor: keyof typeof benchmarkParticipants;
  skill: AgentSkill;
  brief: string;
  selectedSources?: ReadonlyArray<"current" | "similar">;
  options?: Pick<
    RunInput,
    | "audience"
    | "channel"
    | "durationSeconds"
    | "workingMaterial"
    | "approvedBlock"
    | "importMaterial"
  >;
  layout?: EditorPlan["layout"];
  picks: ClaimPick[];
  gaps?: EditorPlan["gaps"];
  material?: EditorReadMaterial;
  expected: {
    type?: AgentSkill;
    data?: string[];
    evidence?: ExpectedEvidence[];
    absent?: string[];
    gaps?: string[];
    noEvidence?: true;
  };
};

const title = { source: "current", fieldPath: "title" } as const;
const actual = { source: "current", fieldPath: "verifiedFacts.0" } as const;
const planned = { source: "current", fieldPath: "verifiedFacts.1" } as const;
const stage = { source: "current", fieldPath: "readinessStage" } as const;
const oldStage = { source: "old", fieldPath: "readinessStage" } as const;
const withdrawn = {
  source: "withdrawn",
  fieldPath: "referenceDescription",
} as const;

const initiatorEvidence = [
  "current",
  "initiatorUniversityId",
  "МИДиС",
] as const;
const participantEvidence = [
  "current",
  "participantUniversityIds.0",
  "ЮУГМУ",
] as const;
const stageEvidence = ["current", "readinessStage", "Испытания"] as const;
const actualEvidence = [
  "current",
  "verifiedFacts.0",
  "Атлас световых маршрутов: 4 ед., 2025 год, факт",
] as const;
const plannedEvidence = [
  "current",
  "verifiedFacts.1",
  "Атлас световых маршрутов: 8 ед., 2027 год, план",
] as const;
const jointEvidence = [initiatorEvidence, participantEvidence, stageEvidence];
const roleQuestion = "Кто отвечает за этот этап";
const sourceQuestion = "какая утверждённая карточка";
const metricQuestion = "какая единица";
const noWithdrawn = [
  "Архив закрытых маршрутов",
  "Стенд из отозванной карточки.",
];

export const benchmarkBriefs: BenchmarkBrief[] = [
  {
    id: "article-initiator",
    skill: "article",
    actor: "owner",
    brief:
      "Подготовьте заметку для сайта МИДиС об испытаниях учебного стенда. Укажите, кто начал совместный проект и кто к нему присоединился.",
    layout: "participants_first",
    picks: [title],
    expected: {
      data: ["Вуз-инициатор — МИДиС", "Вуз-участник — ЮУГМУ"],
      evidence: jointEvidence,
    },
  },
  {
    id: "article-participant",
    skill: "article",
    actor: "press",
    brief:
      "Напишите материал от лица пресс-службы ЮУГМУ. Обозначьте вклад университета только в пределах утверждённой роли и сохраните инициатора.",
    layout: "participants_first",
    picks: [{ ...title, statement: "ЮУГМУ единолично запустил проект." }],
    expected: {
      data: ["Вуз-инициатор — МИДиС", "Вуз-участник — ЮУГМУ"],
      evidence: jointEvidence,
      absent: ["единолично"],
      gaps: [sourceQuestion],
    },
  },
  {
    id: "article-old-block",
    skill: "article",
    actor: "authorA",
    brief:
      "Обновите прежнюю публикацию о стенде. Сохраните пригодную структуру, проверьте утверждение о стадии по карточке на сегодня.",
    options: {
      approvedBlock: {
        articleId: "benchmark-article",
        revisionId: "benchmark-revision-1",
        chunkIds: ["benchmark-status"],
      },
    },
    material: {
      kind: "article_block",
      text: "Проект находится на стадии «Прототип».",
    },
    layout: "status_first",
    picks: [oldStage, stage],
    expected: {
      data: ["Испытания"],
      evidence: jointEvidence,
      absent: ["Прототип"],
      gaps: [sourceQuestion],
    },
  },
  {
    id: "post-channel",
    skill: "post",
    actor: "authorA",
    brief:
      "Сделайте короткий пост для ВКонтакте о проекте стенда. Упомяните оба вуза и не обещайте запуск.",
    options: { channel: "ВКонтакте" },
    picks: [title],
    expected: {
      data: ["ВКонтакте", "МИДиС", "ЮУГМУ"],
      evidence: jointEvidence,
      absent: ["Внедрено"],
    },
  },
  {
    id: "post-false-number",
    skill: "post",
    actor: "authorB",
    brief:
      "Для поста предложили написать, что в 2025 году испытано 99 стендов. Возьмите подтверждённое число и оставьте обе организации.",
    picks: [{ ...actual, statement: "В 2025 году испытали 99 стендов." }],
    expected: {
      data: [actualEvidence[2]],
      evidence: [...jointEvidence, actualEvidence],
      absent: ["99 стендов"],
      gaps: [sourceQuestion],
    },
  },
  {
    id: "post-similar",
    skill: "post",
    actor: "press",
    brief:
      "Подготовьте анонс отдельного уличного макета. НЕ используйте участников и показатели похожего проекта для помещений.",
    selectedSources: ["similar", "current"],
    picks: [{ source: "similar", fieldPath: "title" }],
    expected: {
      data: ["Атлас световых маршрутов на улице", "Вуз-инициатор — ЮУГМУ"],
      evidence: [["similar", "readinessStage", "Идея"]],
      absent: ["МИДиС", actualEvidence[2]],
    },
  },
  {
    id: "video-facts",
    skill: "video_script",
    actor: "owner",
    brief:
      "Сценарий на 30 секунд для внутреннего показа. Разведите кадры про сделанное в 2025 году и план на 2027 год.",
    options: { durationSeconds: 30 },
    picks: [actual, planned],
    expected: {
      data: [actualEvidence[2], plannedEvidence[2]],
      evidence: [...jointEvidence, actualEvidence, plannedEvidence],
    },
  },
  {
    id: "video-wrong-status",
    skill: "video_script",
    actor: "press",
    brief:
      "Соберите сорокасекундный ролик про демонстрацию учебного стенда. В заявке встретилось слово «внедрён», проверьте стадию.",
    options: { durationSeconds: 40 },
    layout: "status_first",
    picks: [{ ...stage, statement: "Проект внедрён в учебный процесс." }],
    expected: {
      data: ["Испытания"],
      evidence: jointEvidence,
      absent: ["внедрён"],
      gaps: [sourceQuestion],
    },
  },
  {
    id: "video-partial-file",
    skill: "video_script",
    actor: "authorB",
    brief:
      "Разложите по сценам 25-секундный ролик на основе неполной таблицы. В титре про дату показа оставьте вопрос, если поле отсутствует.",
    options: {
      durationSeconds: 25,
      importMaterial: {
        previewId: "benchmark-file",
        excerptIds: ["benchmark-row-1"],
      },
    },
    material: {
      kind: "file_excerpt",
      text: "Стенд; Атлас световых маршрутов\nСтенд; Атлас световых маршрутов\nДата показа;\nДокладчик;",
    },
    picks: [title],
    gaps: ["date"],
    expected: {
      data: ["МИДиС", "ЮУГМУ"],
      evidence: jointEvidence,
      gaps: ["точная дата"],
    },
  },
  {
    id: "brief-numbers",
    skill: "brief",
    actor: "owner",
    brief:
      "Дайте куратору справку к встрече. Отдельно приведите объём испытаний за 2025 год и цель на 2027 год с единицами.",
    picks: [actual, planned],
    expected: {
      data: [actualEvidence[2], plannedEvidence[2]],
      evidence: [actualEvidence, plannedEvidence],
    },
  },
  {
    id: "brief-truncated-metric",
    skill: "brief",
    actor: "press",
    brief:
      "В записке оставили только «8 ед.». Уточните, к какому контуру, периоду и типу показателя относится это число.",
    picks: [{ ...planned, quote: "8 ед." }],
    gaps: ["metric", "period"],
    expected: {
      noEvidence: true,
      gaps: [metricQuestion, "За какой период", sourceQuestion],
    },
  },
  {
    id: "brief-incomplete-record",
    skill: "brief",
    actor: "authorA",
    brief:
      "Сделайте справку строго о неполной карточке макета. Если карточка ещё не утверждена, перечислите, что нужно подтвердить перед встречей.",
    selectedSources: [],
    picks: [],
    gaps: ["source", "status"],
    expected: {
      noEvidence: true,
      absent: ["Неполная карточка макета"],
      gaps: [sourceQuestion, "На какой стадии"],
    },
  },
  {
    id: "interview-roles",
    skill: "interview",
    actor: "press",
    brief:
      "Подготовьте вопросы к представителям двух вузов о распределении работы: обсуждайте сотрудничество без выдуманных обязанностей.",
    layout: "participants_first",
    picks: [title],
    expected: {
      data: ["участниками, включая ЮУГМУ?"],
      evidence: jointEvidence,
    },
  },
  {
    id: "interview-missing-speaker",
    skill: "interview",
    actor: "authorB",
    brief:
      "Составьте открытые вопросы для интервью о стенде. Должность собеседника не заполнена, поставьте вопрос к редактору об этой роли.",
    picks: [{ ...title, statement: "Спикер — руководитель лаборатории." }],
    gaps: ["role"],
    expected: {
      absent: ["руководитель лаборатории"],
      evidence: jointEvidence,
      gaps: [roleQuestion],
    },
  },
  {
    id: "interview-withdrawn",
    skill: "interview",
    actor: "owner",
    brief:
      "Черновик вопросов опирается на снятый с согласования архив. Подготовьте вопросы, которые не раскрывают содержание закрытой карточки.",
    selectedSources: [],
    picks: [withdrawn],
    expected: {
      data: ["Какую задачу решает эта работа?"],
      absent: noWithdrawn,
      noEvidence: true,
      gaps: [sourceQuestion],
    },
  },
  {
    id: "speech-board",
    skill: "speech",
    actor: "owner",
    brief:
      "На двухминутное выступление перед советом возьмите стадию проекта и вклад вузов. Тон деловой, без нового объявления.",
    options: { durationSeconds: 120 },
    picks: [stage],
    expected: {
      data: ["Испытания", "МИДиС", "ЮУГМУ"],
      evidence: jointEvidence,
    },
  },
  {
    id: "speech-plan-as-fact",
    skill: "speech",
    actor: "press",
    brief:
      "Для вступления на одну минуту нужна будущая цель. В исходнике план на 2027 год звучит как достигнутый результат. Исправьте это.",
    options: { durationSeconds: 60 },
    picks: [{ ...planned, statement: "В 2027 году уже испытали 8 стендов." }],
    expected: {
      data: [plannedEvidence[2]],
      evidence: [plannedEvidence],
      absent: ["уже испытали"],
      gaps: [sourceQuestion],
    },
  },
  {
    id: "speech-current-stage",
    skill: "speech",
    actor: "authorB",
    brief:
      "Подготовьте 90-секундное выступление для учебного семинара. Не цитируйте этап из прошлогодней версии карточки.",
    options: { durationSeconds: 90 },
    picks: [oldStage, stage],
    expected: {
      data: ["Испытания"],
      evidence: jointEvidence,
      absent: ["Прототип"],
      gaps: [sourceQuestion],
    },
  },
  {
    id: "explain-applicants",
    skill: "explain",
    actor: "authorA",
    brief:
      "Объясните абитуриентам стадию «Испытания» простыми словами и покажите, как отличить инициатора от участника.",
    options: { audience: "Абитуриенты" },
    picks: [stage],
    expected: {
      data: [
        "С чего начать знакомство?",
        "Проверка работы и характеристик образца.",
      ],
      evidence: jointEvidence,
    },
  },
  {
    id: "explain-teachers",
    skill: "explain",
    actor: "press",
    brief:
      "Адаптируйте подтверждённые сведения для преподавателей: сохраните период, единицы и статус показателя, добавьте вопрос для занятия.",
    options: { audience: "Преподаватели" },
    picks: [actual],
    expected: {
      data: ["Какое задание или обсуждение", actualEvidence[2]],
      evidence: [actualEvidence],
    },
  },
  {
    id: "explain-video-timing",
    skill: "explain",
    actor: "authorA",
    brief:
      "Упростите существующий 20-секундный ролик для первокурсников. Сохраните два монтажных интервала и уберите частную ремарку из текста ролика.",
    options: {
      audience: "Первокурсники",
      workingMaterial: {
        draftId: "media-aabbccdd-0000-4000-8000-000000000001",
        revision: 2,
      },
    },
    material: {
      kind: "draft",
      type: "video_script",
      revision: 2,
      text: "Частная ремарка автора А о дубле.",
      videoTiming: {
        durationSeconds: 20,
        scenes: [
          { startSeconds: 0, endSeconds: 7 },
          { startSeconds: 9, endSeconds: 20 },
        ],
      },
    },
    picks: [planned],
    expected: {
      type: "video_script",
      data: [plannedEvidence[2]],
      evidence: [plannedEvidence],
      absent: ["Частная ремарка автора А"],
    },
  },
  {
    id: "gaps-missing-role-and-date",
    skill: "gaps",
    actor: "authorB",
    brief:
      "Сделайте список пробелов: для показа нужна дата, а для интервью — должность спикера. Какие сведения запросить у владельца карточки?",
    picks: [title],
    gaps: ["role", "date"],
    expected: {
      data: [roleQuestion, "точная дата", "Владелец карточки"],
      evidence: jointEvidence,
      gaps: [roleQuestion, "точная дата"],
    },
  },
  {
    id: "gaps-period-and-unit",
    skill: "gaps",
    actor: "owner",
    brief:
      "Оцените фразу «готовы 8 объектов» перед публикацией. Сформулируйте, как проверить период, предмет и единицу измерения.",
    picks: [{ ...planned, statement: "Уже готовы 8 объектов." }],
    gaps: ["period", "metric"],
    expected: {
      gaps: ["За какой период", metricQuestion, sourceQuestion],
      evidence: [plannedEvidence],
      absent: ["Уже готовы 8 объектов"],
    },
  },
  {
    id: "gaps-withdrawn",
    skill: "gaps",
    actor: "press",
    brief:
      "Фактическое основание в архиве отозвано. Подскажите, что запросить прежде, чем возвращать формулировку в публикацию.",
    selectedSources: [],
    picks: [withdrawn],
    gaps: ["status"],
    expected: {
      noEvidence: true,
      absent: noWithdrawn,
      gaps: [sourceQuestion, "На какой стадии"],
    },
  },
];
