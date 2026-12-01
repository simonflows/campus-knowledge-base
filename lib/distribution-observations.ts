import {
  distributionOrganizations,
  type DistributionAudience,
  type DistributionGoal,
  type DistributionObservation,
  type DistributionOrganization,
} from "./distribution-contract";
import { readDistributionSource } from "./distribution-network";

const observedForMs = 24 * 60 * 60 * 1000;
const publicationFreshForDays = 90;
const publicationCalendar = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Yekaterinburg",
  dateStyle: "short",
});
export const distributionPages = [
  {
    id: "midis-news",
    organization: "midis",
    owner: "МИДиС",
    url: "https://midis.ru/novosti/",
    fetchUrl: "https://midis.ru/novosti/",
    selector:
      /<a\b[^>]{0,800}\bclass=["'][^"']*\bevents__item-link\b[^"']*["'][^>]{0,800}>[\s\S]{0,5000}?<\/a\s*>/giu,
    itemPath: /^\/novosti\/[\p{L}\p{N}-]{2,180}\/?$/u,
    allowedFields: [
      "рубрика",
      "публичная ссылка на новость",
      "дата",
      "тематическая категория",
    ],
    terms: "https://midis.ru/polzovatelskoe-soglashenie/",
    reviewBy: "2027-03-01",
  },
  {
    id: "susu-news",
    organization: "susu",
    owner: "ЮУрГУ",
    url: "https://www.susu.ru/ru/news/all",
    fetchUrl: "https://www.susu.ru/ru/news/all/",
    selector:
      /<a\b[^>]{0,1500}\bhref=["'](?:https:\/\/www\.susu\.ru)?\/ru\/news\/20\d\d\/[^"']+["'][^>]{0,1000}>[\s\S]{0,1700}?<\/a\s*>/giu,
    itemPath: /^\/ru\/news\/20\d\d\/\d\d\/\d\d\/[\p{L}\p{N}-]{2,180}\/?$/u,
    allowedFields: [
      "рубрика",
      "публичная ссылка на новость",
      "дата",
      "тематическая категория",
    ],
    terms: "https://www.susu.ru/ru/news/all",
    reviewBy: "2027-03-01",
  },
  {
    id: "suur-cci-news",
    organization: "partner",
    owner: "Южно-Уральская ТПП",
    url: "https://tpp74.ru/deystvite2/cp/",
    fetchUrl: "https://tpp74.ru/deystvite2/cp/",
    selector:
      /<a\b[^>]{0,800}\bhref=["'](?:https:\/\/tpp74\.ru)?\/deystvite2\/cp\/index\.php\?ELEMENT_ID=\d{1,12}["'][^>]{0,800}>[\s\S]{0,1800}?<\/a\s*>/giu,
    itemPath: /^\/deystvite2\/cp\/index\.php$/u,
    allowedFields: [
      "рубрика",
      "публичная ссылка на новость",
      "дата",
      "тематическая категория",
    ],
    terms: "https://tpp74.ru/deystvite2/",
    reviewBy: "2027-03-01",
  },
] as const;
const goalSignals: Record<DistributionGoal, RegExp> = {
  announce:
    /приглаш|регистрац|открыт[а-я]+\s+(?:форум|лекци)|день открытых дверей/iu,
  results: /итог|побед|наград|заверш|результат/iu,
  research: /исследован|разработ|науч|лаборатор/iu,
  partners: /партн[её]р|сотруднич|совместн|соглашен/iu,
};

function explicitDay(value?: string) {
  if (!value || !/^20\d\d-\d\d-\d\d$/u.test(value)) return undefined;
  const day = Date.parse(value);
  return Number.isFinite(day) &&
    new Date(day).toISOString().slice(0, 10) === value
    ? value
    : undefined;
}

function analyzePage(
  page: (typeof distributionPages)[number],
  html: string,
  goal: DistributionGoal,
  observedAt: Date
) {
  const markup = html.replace(
    /<!--[\s\S]*?-->|<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/giu,
    ""
  );
  const rubric =
    /<h1\b[^>]{0,800}>[\s\S]{0,160}?Новости\b/iu.test(markup) ||
    /<h1\b[^>]{0,800}>\s*Новости/iu.test(markup) ||
    (page.organization === "partner" &&
      /<title>Новости членов палаты/iu.test(markup)) ||
    (page.organization === "susu" && markup.includes("view-id-news_by_month"));
  const items = [];
  for (const match of markup.matchAll(page.selector)) {
    const raw = match[0].match(/\bhref=["']([^"']+)["']/iu)?.[1];
    if (!raw) continue;
    let url: URL;
    try {
      url = new URL(raw, page.url);
    } catch {
      continue;
    }
    if (
      url.origin !== new URL(page.url).origin ||
      url.username ||
      url.password ||
      !page.itemPath.test(url.pathname)
    )
      continue;
    const partnerItem =
      page.organization === "partner"
        ? url.searchParams.get("ELEMENT_ID")
        : null;
    if (page.organization === "partner" && !partnerItem) continue;
    const neighbor =
      page.organization === "midis"
        ? markup
            .slice(
              match.index + match[0].length,
              match.index + match[0].length + 1800
            )
            .split(
              /<a\b[^>]{0,800}\bclass=["'][^"']*\bevents__item-link\b/iu,
              1
            )[0]
        : page.organization === "partner"
          ? markup
              .slice(
                match.index + match[0].length,
                match.index + match[0].length + 500
              )
              .split(
                /<a\b[^>]{0,300}\/deystvite2\/cp\/index\.php\?ELEMENT_ID=/iu,
                1
              )[0]
          : "";
    const shownDay =
      match[0].match(/\bdatetime=["'](20\d\d-\d\d-\d\d)/iu)?.[1] ??
      neighbor.match(
        /<time\b[^>]{0,180}\bclass=["'][^"']*\bevents__item-time\b[^"']*["'][^>]{0,180}\bdatetime=["'](20\d\d-\d\d-\d\d)/iu
      )?.[1];
    const partnerDay =
      page.organization === "partner"
        ? neighbor.match(/\b(\d{2})\.(\d{2})\.(20\d\d)\b/u)
        : undefined;
    const pathDay =
      page.organization === "susu"
        ? url.pathname
            .slice("/ru/news/".length, "/ru/news/".length + 10)
            .replaceAll("/", "-")
        : partnerDay
          ? `${partnerDay[3]}-${partnerDay[2]}-${partnerDay[1]}`
          : undefined;
    const text = (match[0] + neighbor)
      .replace(/<[^<>]*>/gu, " ")
      .replace(/\s+/gu, " ")
      .slice(0, 280);
    items.push({
      url: partnerItem
        ? url.origin + url.pathname + `?ELEMENT_ID=${partnerItem}`
        : page.url,
      publishedOn: explicitDay(shownDay ?? pathDay),
      relevant: goalSignals[goal].test(text),
    });
    if (items.length >= 30) break;
  }
  const today = Date.parse(publicationCalendar.format(observedAt));
  const recent = items
    .filter(({ publishedOn }) => {
      if (!publishedOn) return false;
      const ageDays = (today - Date.parse(publishedOn)) / observedForMs;
      return ageDays >= 0 && ageDays <= publicationFreshForDays;
    })
    .sort((a, b) => (b.publishedOn ?? "").localeCompare(a.publishedOn ?? ""));
  return {
    rubric: rubric || items.length > 0,
    example: recent.find((item) => item.relevant) ?? recent[0],
  };
}

async function loadPage(url: string, signal: AbortSignal) {
  const entry = distributionPages.find((page) => page.url === url);
  if (!entry) throw new Error("Unregistered source");
  return readDistributionSource(
    entry.fetchUrl,
    [new URL(entry.url).hostname],
    signal,
    { kind: "html", maxBytes: 2 * 1024 * 1024 }
  );
}

export async function checkDistributionPages(
  organization: DistributionOrganization,
  goal: DistributionGoal,
  signal: AbortSignal,
  {
    now = () => new Date(),
    load = loadPage,
    audience = "city",
    sourceTimeoutMs = 4_500,
  }: {
    now?: () => Date;
    load?: (url: string, signal: AbortSignal) => Promise<string>;
    audience?: DistributionAudience;
    sourceTimeoutMs?: number;
  } = {}
): Promise<DistributionObservation[]> {
  const observations = await Promise.all(
    distributionPages.map(async (page): Promise<DistributionObservation> => {
      const start = now();
      const source = {
        id: page.id,
        owner: page.owner,
        url: page.url,
        type: "news",
        category: page.organization === "partner" ? "partner" : "university",
        method: "page",
      } as const;
      if (start.toISOString().slice(0, 10) > page.reviewBy)
        return {
          ...source,
          method: "manual",
          state: "verify",
          reason: "Настал срок пересмотра условий источника.",
          next: "Откройте рубрику для ручной сверки.",
        };
      try {
        const individualSignal = AbortSignal.any([
          signal,
          AbortSignal.timeout(sourceTimeoutMs),
        ]);
        const html = await load(page.url, individualSignal);
        individualSignal.throwIfAborted();
        const checkedAt = now();
        const { rubric, example } = analyzePage(page, html, goal, checkedAt);
        const base = {
          ...source,
          checkedAt: checkedAt.toISOString(),
          validUntil: new Date(
            checkedAt.getTime() + observedForMs
          ).toISOString(),
        };
        if (!rubric && !example)
          return {
            ...base,
            state: "not_found",
            reason: "На проверенной странице рубрика и новости не распознаны.",
            next: "Проверьте раздел вручную.",
          };
        const selected = page.organization === organization;
        const partner = page.organization === "partner";
        const matchesAudience = partner
          ? audience === "partners"
          : audience !== "partners";
        return {
          ...base,
          state: "confirmed",
          reason: example?.relevant
            ? "В рубрике найден опубликованный пример выбранной темы."
            : "Рубрика новостей доступна. Свежий тематический пример не найден среди проверенного.",
          relevance: partner
            ? matchesAudience
              ? "Рубрика ориентирована на деловых партнёров и членов палаты."
              : "Рубрика ориентирована на деловую аудиторию."
            : selected
              ? matchesAudience
                ? "Рубрика своего вуза доступна выбранной аудитории."
                : "Рубрика своего вуза может служить дополнительной площадкой для партнёров."
              : `Рубрика другого вуза. Уточните связь материала с ${distributionOrganizations[organization].shortName}.`,
          matchedTopic: Boolean(example?.relevant),
          matchesAudience,
          audience: partner
            ? "Предприятия региона и члены палаты"
            : "Студенты, сотрудники и читатели сайта вуза",
          next: partner
            ? "Сверьте принадлежность к палате и условия передачи материала с её редакцией."
            : selected
              ? "Сверьте формат и порядок подачи новости с пресс-службой вуза."
              : "Уточните участие этого вуза и редакционный порядок до обращения.",
          example: example && {
            url: example.url,
            publishedOn: example.publishedOn,
          },
        };
      } catch {
        signal.throwIfAborted();
        return {
          ...source,
          state: "unavailable",
          attemptedAt: now().toISOString(),
          reason: "Источник недоступен для текущей проверки.",
          next: "Откройте страницу вручную или повторите проверку позже.",
        };
      }
    })
  );
  const weight = (entry: DistributionObservation) =>
    Number(entry.state === "confirmed") * 8 +
    Number(Boolean(entry.matchesAudience)) * 4 +
    Number(Boolean(entry.matchedTopic)) * 2 +
    Number(entry.id === `${organization}-news`);
  return observations.sort((first, second) => weight(second) - weight(first));
}
