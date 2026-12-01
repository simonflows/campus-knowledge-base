import { z } from "zod";

export const distributionGoals = {
  announce: "Пригласить на открытое мероприятие",
  results: "Рассказать об итогах",
  research: "Показать исследование или разработку",
  partners: "Рассказать о сотрудничестве",
} as const;
export const distributionAudiences = {
  students: "Студенты и абитуриенты",
  colleagues: "Сотрудники вузов",
  partners: "Партнёры",
  city: "Жители города",
} as const;

const publicIdentity = {
  midis: {
    name: "Международный институт дизайна и сервиса",
    shortName: "МИДиС",
    aliases: ["ЧОУВО МИДиС", "ЧОУВО Международный институт дизайна и сервиса"],
    city: "Челябинск",
    address: "улица Ворошилова, 12",
    domain: "midis.ru",
    official: "https://midis.ru/sveden/common/",
    yandex:
      "https://yandex.com/maps/org/international_institute_of_design_and_service/1113168468/",
    sharedSite: true,
  },
  susu: {
    name: "Южно-Уральский государственный университет",
    shortName: "ЮУрГУ",
    aliases: [
      "ЮУрГУ (НИУ)",
      "Южно-Уральский государственный университет (НИУ)",
      "Южно-Уральский государственный университет (национальный исследовательский университет)",
    ],
    city: "Челябинск",
    address: "проспект Ленина, 76",
    domain: "susu.ru",
    official: "https://www.susu.ru/ru/university/official/basic",
    yandex: "https://yandex.ru/maps/",
    sharedSite: false,
  },
} as const;
export const distributionOrganizations = publicIdentity;
export type DistributionOrganization = keyof typeof distributionOrganizations;
export type DistributionGoal = keyof typeof distributionGoals;
export type DistributionAudience = keyof typeof distributionAudiences;

const referenceId = z.string().regex(/^[A-Za-z0-9._:-]{1,160}$/);
export const distributionBasisSchema = z.strictObject({
  kind: z.enum(["card", "article", "editorial", "draft"]),
  id: referenceId,
  revision: referenceId,
});
export const distributionSelectionSchema = distributionBasisSchema.partial({
  revision: true,
});
export const distributionRequestSchema = z
  .strictObject({
    action: z.enum(["preview", "check", "explain"]),
    basis: distributionBasisSchema,
    organization: z.enum(["midis", "susu"]),
    goal: z.enum(["announce", "results", "research", "partners"]),
    audience: z.enum(["students", "colleagues", "partners", "city"]),
    provider: z.enum(["none", "yandex", "2gis"]).default("none"),
    explanationToken: z
      .string()
      .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/u)
      .max(2048)
      .optional(),
  })
  .refine(
    ({ action, explanationToken }) =>
      (action === "explain") === Boolean(explanationToken)
  );
export type DistributionBasis = z.infer<typeof distributionBasisSchema>;
export type DistributionSelection = z.infer<typeof distributionSelectionSchema>;
export type DistributionRequest = z.infer<typeof distributionRequestSchema>;
export type DistributionProvider = Exclude<
  DistributionRequest["provider"],
  "none"
>;

export type DistributionBasisOption = DistributionBasis & {
  title: string;
  organizations: DistributionOrganization[];
};
export type DistributionOptions = {
  items: DistributionBasisOption[];
  selected?: DistributionBasisOption;
};

export type DistributionObservation = {
  id: string;
  owner: string;
  url: string;
  type: "news" | "map";
  category?: "university" | "partner";
  method: "page" | "api" | "manual";
  state: "confirmed" | "not_found" | "unavailable" | "verify" | "conflict";
  reason: string;
  relevance?: string;
  matchedTopic?: boolean;
  matchesAudience?: boolean;
  next: string;
  audience?: string;
  checkedAt?: string;
  attemptedAt?: string;
  validUntil?: string;
  example?: { url: string; publishedOn?: string };
};
export type DistributionPreview = {
  query: string;
  provider: DistributionRequest["provider"];
  providerConfigured: boolean;
  pages: { owner: string; url: string }[];
};
export type DistributionReport = {
  observations: DistributionObservation[];
  explanationToken?: string;
};
export type DistributionExplanation = { items: { id: string; text: string }[] };

export function distributionHref({
  kind,
  id,
  revision,
}: DistributionSelection) {
  const params = new URLSearchParams({ tab: "distribution", kind, id });
  if (revision) params.set("revision", revision);
  return `/analytics?${params}`;
}
