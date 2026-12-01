"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Compass,
  MapPin,
  Newspaper,
} from "lucide-react";
import { AppLink } from "@/components/navigation/workspace-navigation";
import { WorkspaceMasthead } from "@/components/workspace-masthead";
import { AiActivity } from "@/components/ui/ai-activity";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import {
  EDITORIAL_SESSION_ENDED,
  EDITORIAL_SESSION_END_KEY,
} from "@/lib/editorial-session-cleanup";
import {
  distributionAudiences,
  distributionGoals,
  distributionOrganizations,
  distributionRequestSchema,
  type DistributionBasis,
  type DistributionBasisOption,
  type DistributionObservation,
  type DistributionOptions,
  type DistributionOrganization,
  type DistributionPreview,
  type DistributionReport,
  type DistributionExplanation,
  type DistributionRequest,
  type DistributionSelection,
} from "@/lib/distribution-contract";
import styles from "./distribution-workspace.module.css";

const endpoint = "/api/analytics/distribution";
const basisKey = ({ kind, id }: Pick<DistributionBasis, "kind" | "id">) =>
  `${kind}:${id}`;
const states: Record<DistributionObservation["state"], string> = {
  confirmed: "Подтверждено источником",
  not_found: "Среди проверенного не найдено",
  unavailable: "Источник недоступен",
  verify: "Требует сверки",
  conflict: "Данные расходятся",
};
const kinds: Record<DistributionBasis["kind"], string> = {
  card: "Карточка",
  article: "Публикация",
  editorial: "Черновик статьи",
  draft: "Личный черновик",
};
const methods = {
  page: "Проверка страницы",
  api: "Официальный API",
  manual: "Ручная сверка",
};
const moment = new Intl.DateTimeFormat("ru-RU", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Yekaterinburg",
});

async function requestJson<T>(url: string, init?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...init });
  const json = await response.json().catch(() => null);
  if (!response.ok || !json) {
    const error = new Error(json?.error || "Не удалось выполнить проверку");
    error.name = json?.code || error.name;
    throw error;
  }
  return json as T;
}

function PublicLink({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  return (
    <a
      className={styles.link}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children} <ArrowUpRight aria-hidden="true" size={15} />
    </a>
  );
}

function ObservedSource({
  entry,
  now,
  decision,
  onDecision,
}: {
  entry: DistributionObservation;
  now: number;
  decision: string;
  onDecision: (value: string) => void;
}) {
  const expired = Boolean(
    entry.validUntil && Date.parse(entry.validUntil) <= now
  );
  const Icon = entry.type === "news" ? Newspaper : MapPin;
  const status = expired ? "Требует повторной проверки" : states[entry.state];
  return (
    <Card id={`site-${entry.id}`} className="scroll-mt-24">
      <CardHeader>
        <div className={styles.row}>
          <h3 className={styles.sourceTitle}>
            <Icon size={18} aria-hidden="true" /> {entry.owner}
          </h3>
          <Badge
            variant={
              entry.state === "confirmed" && !expired ? "secondary" : "outline"
            }
          >
            {status}
          </Badge>
        </div>
        <CardDescription>
          {entry.type === "news"
            ? entry.category === "partner"
              ? "Новости членов палаты"
              : "Официальная новостная рубрика"
            : "Карточка организации"}{" "}
          · {methods[entry.method]}
        </CardDescription>
      </CardHeader>
      <CardContent className={styles.details}>
        <p>
          <strong>Наблюдение</strong> · {entry.reason}
        </p>
        {entry.audience && (
          <p className="text-muted-foreground">
            Аудитория площадки — {entry.audience.toLowerCase()}.
          </p>
        )}
        {entry.relevance && (
          <p>
            <strong>Почему подходит</strong> · {entry.relevance}
          </p>
        )}
        <p>
          <strong>Рекомендация</strong> · {entry.next}
        </p>
        <div className={styles.links}>
          <PublicLink href={entry.url}>
            {entry.method === "manual" || entry.state !== "confirmed"
              ? "Открыть для сверки"
              : "Открыть источник"}
          </PublicLink>
          {entry.example && entry.example.url !== entry.url && (
            <PublicLink href={entry.example.url}>
              Пример новости
              {entry.example.publishedOn
                ? ` от ${entry.example.publishedOn.split("-").reverse().join(".")}`
                : ""}
            </PublicLink>
          )}
        </div>
        {entry.example?.url === entry.url && entry.example.publishedOn && (
          <p className={styles.when}>
            Дата примера в рубрике{" "}
            <time dateTime={entry.example.publishedOn}>
              {entry.example.publishedOn.split("-").reverse().join(".")}
            </time>
          </p>
        )}
        {entry.checkedAt && (
          <p className={styles.when}>
            Последняя успешная проверка{" "}
            <time dateTime={entry.checkedAt}>
              {moment.format(new Date(entry.checkedAt))}
            </time>
          </p>
        )}
        {entry.attemptedAt && (
          <p className={styles.when}>
            Последняя попытка{" "}
            <time dateTime={entry.attemptedAt}>
              {moment.format(new Date(entry.attemptedAt))}
            </time>
          </p>
        )}
        <label className={styles.decision}>
          <span>Решение в этом сеансе</span>
          <select
            aria-label={`Решение для ${entry.owner}`}
            value={decision}
            onChange={(event) => onDecision(event.target.value)}
          >
            <option value="">Не выбрано</option>
            <option value="choose">Выбрать площадку</option>
            <option value="check">Нужно уточнить</option>
            <option value="reject">Не подходит</option>
          </select>
        </label>
      </CardContent>
    </Card>
  );
}

export function DistributionWorkspace({
  initial,
}: {
  initial?: DistributionSelection;
}) {
  const [basis, setBasis] = useState<DistributionBasisOption>();
  const [choices, setChoices] = useState<DistributionBasisOption[]>();
  const [organization, setOrganization] = useState<
    DistributionOrganization | ""
  >("");
  const [goal, setGoal] = useState<DistributionRequest["goal"]>("results");
  const [audience, setAudience] =
    useState<DistributionRequest["audience"]>("city");
  const [provider, setProvider] =
    useState<DistributionRequest["provider"]>("none");
  const [preview, setPreview] = useState<DistributionPreview>();
  const [report, setReport] = useState<DistributionReport>();
  const [explanation, setExplanation] = useState<DistributionExplanation>();
  const [decisions, setDecisions] = useState<Record<string, string>>({});
  const [issue, setIssue] = useState("");
  const [retries, setRetries] = useState(0);
  const [busy, setBusy] = useState<DistributionRequest["action"]>();
  const [ended, setEnded] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const inFlight = useRef<AbortController | null>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const reset = () => {
    inFlight.current?.abort();
    inFlight.current = null;
    setBusy(undefined);
    setPreview(undefined);
    setReport(undefined);
    setExplanation(undefined);
    setDecisions({});
    setIssue("");
  };
  const initialKind = initial?.kind;
  const initialId = initial?.id;
  const initialRevision = initial?.revision;

  useEffect(() => {
    if (ended) return;
    const controller = new AbortController();
    const query =
      initialKind && initialId && retries === 0
        ? `?${new URLSearchParams({ kind: initialKind, id: initialId, ...(initialRevision && { revision: initialRevision }) })}`
        : "";
    void requestJson<DistributionOptions>(endpoint + query, {
      signal: controller.signal,
    })
      .then(({ items, selected }) => {
        if (controller.signal.aborted) return;
        setChoices(
          selected &&
            !items.some((item) => basisKey(item) === basisKey(selected))
            ? [selected, ...items]
            : items
        );
        if (
          selected &&
          (!initialRevision || selected.revision === initialRevision) &&
          selected.organizations.length
        ) {
          setBasis(selected);
          setOrganization(
            selected.organizations.length === 1 ? selected.organizations[0] : ""
          );
        } else if (query) {
          setIssue(
            "Редакция из ссылки недоступна или обновилась. Выберите основание из списка."
          );
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setIssue(error.message);
      });
    return () => controller.abort();
  }, [ended, initialKind, initialId, initialRevision, retries]);

  useEffect(() => {
    const end = () => {
      inFlight.current?.abort();
      setEnded(true);
    };
    const storage = (event: StorageEvent) => {
      if (event.key === EDITORIAL_SESSION_END_KEY) end();
    };
    window.addEventListener(EDITORIAL_SESSION_ENDED, end);
    window.addEventListener("storage", storage);
    return () => {
      inFlight.current?.abort();
      window.removeEventListener(EDITORIAL_SESSION_ENDED, end);
      window.removeEventListener("storage", storage);
    };
  }, []);

  useEffect(() => {
    if (!report) return;
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [report]);

  const run = async (action: DistributionRequest["action"]) => {
    if (inFlight.current) return;
    const parsed = distributionRequestSchema.safeParse({
      action,
      organization,
      goal,
      audience,
      provider,
      ...(action === "explain" && {
        explanationToken: report?.explanationToken,
      }),
      basis: basis
        ? { kind: basis.kind, id: basis.id, revision: basis.revision }
        : undefined,
    });
    if (!parsed.success) {
      setIssue("Выберите основание и публичную организацию для сверки");
      return;
    }
    const controller = new AbortController();
    inFlight.current = controller;
    setBusy(action);
    setIssue("");
    const init = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify(parsed.data),
    };
    try {
      if (action === "preview") {
        const next = await requestJson<DistributionPreview>(endpoint, init);
        if (controller.signal.aborted) return;
        setPreview(next);
        requestAnimationFrame(() => previewHeading.current?.focus());
        return;
      }
      if (action === "explain") {
        const next = await requestJson<DistributionExplanation>(endpoint, init);
        if (!controller.signal.aborted) setExplanation(next);
        return;
      }
      const next = await requestJson<DistributionReport>(endpoint, init);
      if (controller.signal.aborted) return;
      setNow(Date.now());
      setExplanation(undefined);
      setReport((previous) => ({
        ...next,
        observations: next.observations.map((observation) => {
          const prior = previous?.observations.find(
            ({ id }) => id === observation.id
          );
          return observation.state === "unavailable" && prior?.checkedAt
            ? {
                ...observation,
                checkedAt: prior.checkedAt,
                validUntil: prior.validUntil,
                example: prior.example,
              }
            : observation;
        }),
      }));
      requestAnimationFrame(() => resultHeading.current?.focus());
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof Error && error.name === "basis_changed") {
        reset();
        setBasis(undefined);
        setOrganization("");
        setRetries((count) => count + 1);
      }
      setIssue(
        error instanceof Error ? error.message : "Не удалось проверить площадки"
      );
    } finally {
      if (inFlight.current === controller) {
        inFlight.current = null;
        setBusy(undefined);
      }
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run("preview");
  };
  const target = organization
    ? distributionOrganizations[organization]
    : undefined;

  return (
    <div className={`atlas-wrap campus-workspace ${styles.workspace}`}>
      <WorkspaceMasthead
        id="distribution-title"
        icon={Compass}
        title="Где рассказать"
        description="Проверьте, где уместно рассказать об инфоповоде и как обратиться к площадке."
      />
      <AppLink href="/analytics" className={styles.link}>
        <ArrowLeft size={16} aria-hidden="true" /> Аналитика кампуса
      </AppLink>
      {ended ? (
        <Alert>
          <AlertTitle>Сеанс завершён</AlertTitle>
          <AlertDescription>
            <AppLink href="/login">Войдите снова</AppLink>
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Основание и аудитория</CardTitle>
              <CardDescription>
                Выберите организацию и публичные сведения для сверки.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {!choices && !issue && (
                <Skeleton
                  className="h-16 w-full"
                  aria-label="Загружаем доступные основания"
                />
              )}
              {choices && (
                <form onSubmit={submit} className={styles.details}>
                  <FieldGroup className={styles.form}>
                    <Field>
                      <FieldLabel htmlFor="distribution-basis">
                        Карточка или материал
                      </FieldLabel>
                      <select
                        id="distribution-basis"
                        value={basis ? basisKey(basis) : ""}
                        onChange={(event) => {
                          reset();
                          const selected = choices.find(
                            (item) =>
                              basisKey(item) === event.currentTarget.value
                          );
                          setBasis(selected);
                          setOrganization(
                            selected?.organizations.length === 1
                              ? selected.organizations[0]
                              : ""
                          );
                        }}
                      >
                        <option value="">Выберите основание</option>
                        {choices.map((item) => (
                          <option
                            key={basisKey(item)}
                            value={basisKey(item)}
                            disabled={!item.organizations.length}
                          >
                            {kinds[item.kind]} · {item.title}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="distribution-organization">
                        Публичная организация
                      </FieldLabel>
                      <select
                        id="distribution-organization"
                        value={organization}
                        disabled={!basis}
                        onChange={(event) => {
                          reset();
                          setOrganization(
                            event.target.value as DistributionOrganization | ""
                          );
                        }}
                      >
                        <option value="">Выберите организацию</option>
                        {basis?.organizations.map((key) => (
                          <option key={key} value={key}>
                            {distributionOrganizations[key].name}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="distribution-goal">Цель</FieldLabel>
                      <select
                        id="distribution-goal"
                        value={goal}
                        onChange={(event) => {
                          reset();
                          setGoal(event.target.value as typeof goal);
                        }}
                      >
                        {Object.entries(distributionGoals).map(
                          ([key, title]) => (
                            <option key={key} value={key}>
                              {title}
                            </option>
                          )
                        )}
                      </select>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="distribution-audience">
                        Аудитория
                      </FieldLabel>
                      <select
                        id="distribution-audience"
                        value={audience}
                        onChange={(event) => {
                          reset();
                          setAudience(event.target.value as typeof audience);
                        }}
                      >
                        {Object.entries(distributionAudiences).map(
                          ([key, title]) => (
                            <option key={key} value={key}>
                              {title}
                            </option>
                          )
                        )}
                      </select>
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="distribution-provider">
                        Проверка карт
                      </FieldLabel>
                      <select
                        id="distribution-provider"
                        value={provider}
                        onChange={(event) => {
                          reset();
                          setProvider(event.target.value as typeof provider);
                        }}
                      >
                        <option value="none">Сверить вручную</option>
                        <option value="yandex">Яндекс Карты</option>
                        <option value="2gis">2ГИС</option>
                      </select>
                    </Field>
                  </FieldGroup>
                  {target && (
                    <PublicLink href={target.official}>
                      Официальные реквизиты · {target.city}, {target.address}
                    </PublicLink>
                  )}
                  <Button
                    type="submit"
                    className="self-start"
                    disabled={Boolean(busy) || !basis || !organization}
                  >
                    Показать бриф
                  </Button>
                </form>
              )}
              {!choices && issue && (
                <Button
                  variant="outline"
                  type="button"
                  onClick={() => {
                    setIssue("");
                    setRetries((value) => value + 1);
                  }}
                >
                  Загрузить основания
                </Button>
              )}
            </CardContent>
          </Card>
          {preview && (
            <Card>
              <CardHeader>
                <h2
                  className={styles.resultsTitle}
                  ref={previewHeading}
                  tabIndex={-1}
                >
                  Перед проверкой
                </h2>
                <CardDescription>
                  {distributionGoals[goal]} · {distributionAudiences[audience]}
                </CardDescription>
              </CardHeader>
              <CardContent className={styles.details}>
                <p>Откроем публичные страницы:</p>
                <ul className={styles.links}>
                  {preview.pages.map(({ url, owner }) => (
                    <li key={url}>
                      <PublicLink href={url}>{owner}</PublicLink>
                    </li>
                  ))}
                </ul>
                {preview.providerConfigured ? (
                  <p>Запрос картографическому сервису — {preview.query}.</p>
                ) : (
                  <p>
                    {preview.provider === "none"
                      ? "Карты доступны для ручной сверки."
                      : "Автопроверка этого источника выключена."}
                  </p>
                )}
                <div className={styles.row}>
                  <Button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => void run("check")}
                  >
                    {report ? "Проверить повторно" : "Проверить площадки"}
                  </Button>
                  {busy === "check" && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        inFlight.current?.abort();
                        inFlight.current = null;
                        setBusy(undefined);
                        setIssue("Проверка отменена.");
                      }}
                    >
                      Отменить
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          )}
          {busy && (
            <AiActivity
              label={
                busy === "check"
                  ? "Проверяем страницы"
                  : busy === "explain"
                    ? "Готовим объяснение"
                    : "Готовим бриф"
              }
            />
          )}
          {issue && (
            <Alert>
              <AlertTitle>Проверка площадок</AlertTitle>
              <AlertDescription>{issue}</AlertDescription>
            </Alert>
          )}
          {report && (
            <section
              className={styles.details}
              aria-labelledby="distribution-results"
            >
              <h2
                className={styles.resultsTitle}
                id="distribution-results"
                tabIndex={-1}
                ref={resultHeading}
              >
                Площадки и источники
              </h2>
              <p className="text-muted-foreground">
                Решения видны в текущем сеансе.
              </p>
              {report.explanationToken && (
                <div className={styles.row}>
                  <Button
                    variant="outline"
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => void run("explain")}
                  >
                    Объяснить рекомендации с ИИ
                  </Button>
                  {busy === "explain" && (
                    <Button
                      variant="ghost"
                      type="button"
                      onClick={() => {
                        inFlight.current?.abort();
                        inFlight.current = null;
                        setBusy(undefined);
                      }}
                    >
                      Отменить объяснение
                    </Button>
                  )}
                </div>
              )}
              {explanation && (
                <Card>
                  <CardHeader>
                    <h3 className={styles.resultsTitle}>
                      Объяснение для выбранной аудитории
                    </h3>
                    <CardDescription>
                      ИИ выбрал основания из подтверждённых наблюдений.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ul className={styles.details}>
                      {explanation.items.map(({ id, text }) => (
                        <li key={id}>
                          {text}{" "}
                          <a className={styles.link} href={`#site-${id}`}>
                            К источнику
                          </a>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              )}
              {report.observations.some(
                ({ state }) => state === "unavailable"
              ) && (
                <Alert>
                  <AlertTitle>Часть площадок не удалось проверить</AlertTitle>
                  <AlertDescription>
                    В карточках указано время последней успешной проверки, если
                    она была.
                  </AlertDescription>
                </Alert>
              )}
              <div className={styles.results}>
                {report.observations.map((entry) => (
                  <ObservedSource
                    key={entry.id}
                    entry={entry}
                    now={now}
                    decision={decisions[entry.id] || ""}
                    onDecision={(value) =>
                      setDecisions((current) => ({
                        ...current,
                        [entry.id]: value,
                      }))
                    }
                  />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
