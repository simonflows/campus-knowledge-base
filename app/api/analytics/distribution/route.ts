import { canUseStaffWorkflow } from "@/lib/auth";
import { readRouteSession } from "@/lib/account-route-session";
import { verifySameOrigin } from "@/lib/auth-server";
import { JsonBodyError, readBoundedJson } from "@/lib/http-json";
import { getStorageMode } from "@/lib/db";
import {
  distributionAiConfigured,
  explainDistribution,
  readDistributionExplanation,
  sealDistributionExplanation,
} from "@/lib/distribution-ai";
import {
  distributionOptions,
  resolveDistributionBasis,
} from "@/lib/distribution-access";
import {
  DistributionBudgetError,
  withDistributionBudget,
} from "@/lib/distribution-budget";
import {
  distributionSelectionSchema,
  distributionRequestSchema,
  type DistributionPreview,
  type DistributionReport,
  type DistributionExplanation,
} from "@/lib/distribution-contract";
import {
  checkDistributionMap,
  mapProviderConfigured,
  mapProviderQuery,
} from "@/lib/distribution-maps";
import {
  checkDistributionPages,
  distributionPages,
} from "@/lib/distribution-observations";

export const runtime = "nodejs";
const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};
const json = (body: object, status = 200) =>
  Response.json(body, { status, headers });
const unavailable = () =>
  json({ error: "Хранилище материалов временно недоступно." }, 503);
const noBasis = () => json({ error: "Материал недоступен." }, 404);
const changed = () =>
  json(
    {
      error: "Редакция или организация изменилась. Выберите основание заново.",
      code: "basis_changed",
    },
    409
  );

async function distributionSession() {
  const session = await readRouteSession();
  if (session.response) return { response: unavailable() } as const;
  if (!session.user)
    return {
      response: json({ error: "Войдите в аккаунт сотрудника." }, 401),
    } as const;
  if (!canUseStaffWorkflow(session.user))
    return {
      response: json(
        { error: "Вкладка «Где рассказать» доступна сотрудникам." },
        403
      ),
    } as const;
  return { user: session.user } as const;
}

export async function GET(request: Request) {
  const session = await distributionSession();
  if (session.response) return session.response;
  const params = new URL(request.url).searchParams;
  const parsed = distributionSelectionSchema.safeParse(
    Object.fromEntries(params)
  );
  if (
    params.size &&
    (!parsed.success || params.size !== new Set(params.keys()).size)
  )
    return json({ error: "Проверьте ссылку на основание." }, 400);
  try {
    const result = await distributionOptions(session.user, parsed.data);
    return json(result);
  } catch {
    return unavailable();
  }
}

export async function POST(request: Request) {
  if (!verifySameOrigin(request))
    return json({ error: "Запрещён запрос с другого сайта." }, 403);
  const session = await distributionSession();
  if (session.response) return session.response;
  if (
    !/^application\/json(?:\s*;\s*charset\s*=\s*"?utf-8"?)?$/iu.test(
      request.headers.get("content-type") ?? ""
    )
  )
    return json({ error: "Запрос должен содержать JSON в UTF-8." }, 400);
  const input = await readBoundedJson(request, 8 * 1024).catch(
    (error: unknown) => (error instanceof JsonBodyError ? error : null)
  );
  if (input instanceof JsonBodyError)
    return json({ error: "Проверьте формат запроса." }, input.status);
  const parsed = distributionRequestSchema.safeParse(input);
  if (!parsed.success)
    return json(
      { error: "Выберите публичную организацию, аудиторию и цель." },
      400
    );
  const { action, basis, organization, goal, audience, provider } = parsed.data;
  try {
    if ((await getStorageMode()) !== "dynamodb") return unavailable();
    const current = await resolveDistributionBasis(session.user, basis);
    if (!current) return noBasis();
    if (
      current.revision !== basis.revision ||
      !current.organizations.includes(organization)
    )
      return changed();
    const preview: DistributionPreview = {
      query: mapProviderQuery(organization),
      provider,
      providerConfigured:
        provider !== "none" && mapProviderConfigured(provider),
      pages: distributionPages.map(({ owner, url }) => ({ owner, url })),
    };
    if (action === "preview") return json(preview);

    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(12_000),
    ]);
    let output: DistributionReport | DistributionExplanation | undefined;
    if (action === "explain") {
      if (!distributionAiConfigured())
        return json({ error: "Объяснение ИИ сейчас недоступно." }, 503);
      const publicSignals = readDistributionExplanation(
        parsed.data,
        session.user.id
      );
      if (!publicSignals)
        return json(
          {
            error:
              "Проверьте площадки заново, чтобы объяснить свежие наблюдения.",
          },
          409
        );
      output = await withDistributionBudget(
        session.user.id,
        signal,
        () =>
          explainDistribution({ goal, audience }, publicSignals, signal).catch(
            () => undefined
          ),
        "explain"
      );
    } else {
      const [news, yandex, gis] = await withDistributionBudget(
        session.user.id,
        signal,
        () =>
          Promise.all([
            checkDistributionPages(organization, goal, signal, { audience }),
            checkDistributionMap(
              "yandex",
              provider === "yandex",
              organization,
              signal
            ),
            checkDistributionMap(
              "2gis",
              provider === "2gis",
              organization,
              signal
            ),
          ])
      );
      const observations = [...news, yandex, gis];
      output = {
        observations,
        ...(distributionAiConfigured() && {
          explanationToken: sealDistributionExplanation(
            parsed.data,
            session.user.id,
            observations
          ),
        }),
      };
    }
    signal.throwIfAborted();
    const renewed = await distributionSession();
    if (renewed.response || renewed.user.id !== session.user.id)
      return noBasis();
    const latest = await resolveDistributionBasis(renewed.user, basis);
    if (!latest) return noBasis();
    if (
      latest.revision !== basis.revision ||
      !latest.organizations.includes(organization)
    )
      return changed();
    return output
      ? json(output)
      : json(
          { error: "ИИ не сформировал объяснение по проверенным источникам." },
          503
        );
  } catch (error) {
    if (
      error instanceof DistributionBudgetError &&
      error.state !== "unavailable"
    )
      return json(
        {
          error:
            error.state === "busy"
              ? "Проверка уже выполняется. Повторите позже."
              : "Дневной лимит проверок исчерпан.",
        },
        429
      );
    if (
      error instanceof Error &&
      (request.signal.aborted ||
        error.name === "TimeoutError" ||
        error.name === "AbortError")
    )
      return json({ error: "Проверка прервана. Можно повторить запуск." }, 503);
    return unavailable();
  }
}
