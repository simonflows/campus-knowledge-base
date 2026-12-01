import { z } from "zod";
import {
  distributionOrganizations,
  type DistributionObservation,
  type DistributionOrganization,
  type DistributionProvider,
} from "./distribution-contract";
import {
  DistributionNetworkError,
  readDistributionSource,
} from "./distribution-network";

type MapIdentity = {
  name: string;
  city: string;
  address: string;
  domain?: string;
  aliases?: readonly string[];
};
type MapCandidate = MapIdentity & { id: string; closed?: boolean };
type MapMatch =
  | { state: "confirmed"; candidate: MapCandidate }
  | { state: "not_found" | "conflict" | "verify" };

const words = (value: string) =>
  value
    .toLocaleLowerCase("ru")
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const civicAddress = (value: string) =>
  words(value)
    .split(" ")
    .filter(
      (word) =>
        ![
          "г",
          "город",
          "ул",
          "улица",
          "пр",
          "просп",
          "проспект",
          "пр-кт",
          "д",
          "дом",
        ].includes(word)
    )
    .join(" ");
const host = (value: string) => {
  try {
    return new URL(value.includes("://") ? value : "https://" + value).hostname
      .toLowerCase()
      .replace(/^www\./u, "");
  } catch {
    return "";
  }
};

export function compareMapCandidates(
  target: MapIdentity,
  candidates: MapCandidate[]
): MapMatch {
  const names = new Set([target.name, ...(target.aliases ?? [])].map(words));
  const byName = candidates.filter((candidate) =>
    names.has(words(candidate.name))
  );
  if (!byName.length) return { state: "not_found" };
  const plausible = byName.filter(
    (candidate) =>
      words(candidate.city) === words(target.city) &&
      civicAddress(candidate.address) === civicAddress(target.address) &&
      (!candidate.domain ||
        !target.domain ||
        host(candidate.domain) === host(target.domain))
  );
  if (new Set(plausible.map(({ id }) => id)).size > 1)
    return { state: "verify" };
  if (plausible[0])
    return plausible.some(({ closed }) => closed)
      ? { state: "conflict" }
      : { state: "confirmed", candidate: plausible[0] };
  return {
    state: byName.some(({ city, address }) => !city || !address)
      ? "verify"
      : "conflict",
  };
}

const yandexObject = z.object({
  features: z
    .array(
      z.object({
        properties: z.object({
          CompanyMetaData: z
            .object({
              id: z.string().regex(/^\d{1,32}$/u),
              name: z.string().max(300),
              address: z.string().max(500),
              url: z.string().max(500).optional(),
              status: z.string().max(80).optional(),
            })
            .optional(),
        }),
      })
    )
    .max(15),
});
const gisObject = z.object({
  meta: z.object({ code: z.union([z.number(), z.string()]) }).optional(),
  result: z
    .object({
      items: z
        .array(
          z.object({
            id: z.string().regex(/^\d{1,32}(?:_\d{1,15})?$/u),
            name: z.string().max(300),
            address_name: z.string().max(500).optional(),
            adm_div: z
              .array(
                z.object({
                  name: z.string().max(160),
                  type: z.string().max(80),
                })
              )
              .max(16)
              .optional(),
            is_closed: z.boolean().optional(),
          })
        )
        .max(15),
    })
    .optional(),
});

export function mapProviderQuery(organization: DistributionOrganization) {
  const target = distributionOrganizations[organization];
  return [target.name, target.city, target.address].join(", ");
}

export function mapProviderConfigured(provider: DistributionProvider) {
  return Boolean(
    provider === "yandex"
      ? process.env.CAMPUS_DISTRIBUTION_YANDEX_MAPS_ALLOWED === "true" &&
          process.env.CAMPUS_DISTRIBUTION_YANDEX_MAPS_KEY
      : process.env.CAMPUS_DISTRIBUTION_2GIS_ALLOWED === "true" &&
          process.env.CAMPUS_DISTRIBUTION_2GIS_KEY
  );
}

function providerKey(provider: DistributionProvider) {
  return provider === "yandex"
    ? process.env.CAMPUS_DISTRIBUTION_YANDEX_MAPS_KEY
    : process.env.CAMPUS_DISTRIBUTION_2GIS_KEY;
}

function yandexAddress(address: string, city: string) {
  const parts = address.split(",").map((part) => part.trim());
  const expected = words(city);
  const segment = parts.findIndex(
    (part) => words(part).replace(/^(?:г|город) /u, "") === expected
  );
  return segment === -1
    ? {
        city: parts.slice(0, -2).at(-1) ?? "",
        address: parts.slice(-2).join(", "),
      }
    : { city, address: parts.slice(segment + 1).join(", ") };
}

async function getProviderCandidates(
  provider: DistributionProvider,
  organization: DistributionOrganization,
  key: string,
  signal: AbortSignal
): Promise<MapCandidate[]> {
  const query = mapProviderQuery(organization);
  const yandex = provider === "yandex";
  const target = distributionOrganizations[organization];
  const url = new URL(
    yandex
      ? "https://search-maps.yandex.ru/v1/"
      : "https://catalog.api.2gis.com/3.0/items"
  );
  url.search = new URLSearchParams(
    yandex
      ? { apikey: key, text: query, lang: "ru_RU", type: "biz", results: "8" }
      : {
          key,
          q: query,
          type: "branch",
          fields: "items.adm_div",
          page_size: "8",
        }
  ).toString();
  const raw = await readDistributionSource(
    url.toString(),
    [url.hostname],
    signal,
    { kind: "json", maxBytes: 512 * 1024 }
  );
  const payload: unknown = JSON.parse(raw);
  if (yandex) {
    return yandexObject
      .parse(payload)
      .features.flatMap(({ properties: { CompanyMetaData: company } }) =>
        company
          ? [
              {
                id: company.id,
                name: company.name,
                ...yandexAddress(company.address, target.city),
                domain: company.url,
                closed: /closed|закрыт/iu.test(company.status ?? ""),
              },
            ]
          : []
      );
  }
  const { meta, result } = gisObject.parse(payload);
  if (meta && Number(meta.code) >= 400 && Number(meta.code) !== 404)
    throw new DistributionNetworkError("status", Number(meta.code));
  return (result?.items ?? []).map((item) => ({
    id: item.id.split("_")[0],
    name: item.name,
    city:
      item.adm_div?.find(({ type }) => ["city", "settlement"].includes(type))
        ?.name ?? "",
    address: item.address_name ?? "",
    closed: item.is_closed,
  }));
}

const providers: Record<DistributionProvider, string> = {
  yandex: "Яндекс Карты",
  "2gis": "2ГИС",
};

export async function checkDistributionMap(
  provider: DistributionProvider,
  selected: boolean,
  organization: DistributionOrganization,
  signal: AbortSignal,
  {
    now = () => new Date(),
    load = getProviderCandidates,
  }: {
    now?: () => Date;
    load?: typeof getProviderCandidates;
  } = {}
): Promise<DistributionObservation> {
  const target = distributionOrganizations[organization];
  const url =
    provider === "yandex"
      ? target.yandex
      : "https://help.2gis.ru/question/kak-podelitsya-ssylkoy-na-kartochku-v-2gis";
  const source = {
    id: provider,
    owner: providers[provider],
    url,
    type: "map",
  } as const;
  const key = mapProviderConfigured(provider)
    ? providerKey(provider)
    : undefined;
  if (!selected || !key)
    return {
      ...source,
      method: "manual",
      state: "verify",
      reason: key
        ? "Автопроверка этого источника не выбрана."
        : "Автопроверка этого источника выключена.",
      next: "Откройте для сверки. Сравните название, город и адрес с официальными сведениями организации.",
    };
  try {
    const providerSignal = AbortSignal.any([
      signal,
      AbortSignal.timeout(4_500),
    ]);
    const candidates = await load(provider, organization, key, providerSignal);
    providerSignal.throwIfAborted();
    const matches = compareMapCandidates(
      { ...target, aliases: [target.shortName, ...target.aliases] },
      candidates
    );
    const checkedAt = now();
    const result = {
      ...source,
      checkedAt: checkedAt.toISOString(),
      method: "api",
      validUntil: new Date(
        checkedAt.getTime() + 24 * 60 * 60 * 1000
      ).toISOString(),
    } as const;
    if (matches.state !== "confirmed") {
      const state = matches.state;
      return {
        ...result,
        state,
        reason:
          state === "conflict"
            ? "Название совпало, но город, адрес, сайт или состояние карточки расходятся."
            : state === "verify"
              ? "Есть несколько кандидатов или не хватает адресных данных."
              : "Среди проверенных карточек совпадение не найдено.",
        next: "Сверьте реквизиты вручную по официальной странице организации.",
      };
    }
    const matchedUrl =
      provider === "yandex"
        ? `https://yandex.ru/maps/org/${matches.candidate.id}/`
        : `https://2gis.ru/chelyabinsk/firm/${matches.candidate.id}`;
    return {
      ...result,
      state: "confirmed",
      url: matchedUrl,
      reason: target.sharedSite
        ? "Общая карточка организации. Название, город и адрес совпали; отдельный корпус на этом адресе не определён."
        : "Название организации, город и адрес совпали с официальными сведениями.",
      next: "Владелец кабинета отдельно проверяет доступные форматы размещения.",
    };
  } catch (error) {
    signal.throwIfAborted();
    const status =
      error instanceof DistributionNetworkError ? error.httpStatus : undefined;
    return {
      ...source,
      method: "api",
      state: "unavailable",
      attemptedAt: now().toISOString(),
      reason:
        status === 401 || status === 403
          ? "Поставщик отклонил доступ к автопроверке."
          : status === 429
            ? "Поставщик ограничил частоту запросов."
            : "Источник недоступен для текущей проверки.",
      next: "Откройте для ручной сверки или повторите проверку позже.",
    };
  }
}
