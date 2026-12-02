"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  Search,
  Sparkles,
} from "lucide-react";
import { AppLink } from "@/components/navigation/workspace-navigation";
import { useWorkspaceRequest } from "@/components/demo/workspace-transport";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AiActivity } from "@/components/ui/ai-activity";
import { MediaLoading } from "./media-loading";
import type {
  EditorRunDto,
  EditorSourceSummary,
} from "@/lib/editor-workspace-types";
import {
  runCreateSchema,
  type RunInput,
} from "@/lib/validation/editor-workspace";
import {
  newMaterial,
  type Material,
  type MaterialType,
} from "./media-material";
import { TextField, SecondsField } from "./media-material-fields";
import {
  mediaMutation,
  mediaRequest,
  mediaRunCanRetry,
  mediaRunCanRetryOriginal,
  MediaRequestError,
  type OperationKeys,
} from "./media-workspace-api";
import { mediaOption } from "./media-workspace-options";
import styles from "./media-workspace.module.css";

export type SourceLink = { card: string; version?: string };
export type WorkingMaterial = { draftId: string; revision: number };
export type ApprovedBlock = NonNullable<RunInput["approvedBlock"]>;
export type GeneratedMaterial = { result: Material; run: EditorRunDto };

function Sources({
  preselected,
  onSelect,
  onManualSelect,
  onLinked,
  selected,
  open,
}: {
  preselected?: SourceLink;
  selected: EditorSourceSummary[];
  open: boolean;
  onSelect: Dispatch<SetStateAction<EditorSourceSummary[]>>;
  onManualSelect: () => void;
  onLinked: (status: "ready" | "unavailable") => void;
}) {
  const request = useWorkspaceRequest();
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<EditorSourceSummary[]>();
  const [issue, setIssue] = useState("");
  const [retry, setRetry] = useState(0);
  const handledLink = useRef(false);
  const searchId = useId();
  const card = preselected?.card;
  const version = preselected?.version;

  useEffect(() => {
    if (!card || handledLink.current) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ card });
    if (version) params.set("version", version);
    void mediaRequest<{ sources: EditorSourceSummary[] }>(
      request,
      `/api/editor/agent/sources?${params}`,
      { signal: controller.signal }
    )
      .then(({ sources }) => {
        if (controller.signal.aborted) return;
        handledLink.current = true;
        const [linkedSource] = sources;
        onLinked(linkedSource ? "ready" : "unavailable");
        if (linkedSource)
          onSelect((current) =>
            current.some((source) => source.cardId === linkedSource.cardId) ||
            current.length >= 6
              ? current
              : [linkedSource, ...current]
          );
      })
      .catch(() => {
        if (!controller.signal.aborted) onLinked("unavailable");
      });
    return () => controller.abort();
  }, [card, version, request, onLinked, onSelect]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void mediaRequest<{ sources: EditorSourceSummary[] }>(
      request,
      `/api/editor/agent/sources?${new URLSearchParams({ q: query })}`,
      { signal: controller.signal }
    )
      .then(({ sources }) => {
        if (controller.signal.aborted) return;
        setOptions(sources);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setOptions([]);
          setIssue("Не удалось открыть список источников");
        }
      });
    return () => controller.abort();
  }, [open, query, retry, request]);

  const choices = [
    ...selected,
    ...(options ?? []).filter(
      ({ cardId }) => !selected.some((source) => source.cardId === cardId)
    ),
  ];
  const search = () => {
    setIssue("");
    setOptions(undefined);
    setQuery(queryInput.trim());
    setRetry((value) => value + 1);
  };
  return (
    <fieldset className={styles.sourceFieldset} aria-label="Выбор источников">
      <div className={styles.field}>
        <label htmlFor={searchId} className="text-sm font-semibold">
          Поиск источника
        </label>
        <div className={styles.search}>
          <Input
            id={searchId}
            value={queryInput}
            maxLength={240}
            placeholder="Название карточки"
            onChange={(event) => setQueryInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                search();
              }
            }}
          />
          <Button
            type="button"
            variant="outline"
            aria-label="Найти источник"
            onClick={search}
          >
            <Search aria-hidden="true" />
          </Button>
        </div>
      </div>
      <p className={styles.note} aria-live="polite">
        {selected.length
          ? `Выбрано источников: ${selected.length} из 6`
          : "Добавьте источник из справочника"}
      </p>
      <MediaLoading
        pending={options === undefined}
        label="Загружаем источники"
        className="h-14 w-full"
      />
      {issue ? (
        <div className={styles.actions}>
          <p role="status">{issue}</p>
          <Button type="button" variant="outline" size="sm" onClick={search}>
            Повторить поиск
          </Button>
        </div>
      ) : (
        options?.length === 0 && (
          <p className={styles.note}>
            По этому запросу нет доступных источников
          </p>
        )
      )}
      {choices.length > 0 && (
        <ul className={styles.sourceChoices}>
          {choices.map((source) => {
            const checked = selected.some(
              ({ cardId }) => cardId === source.cardId
            );
            return (
              <li key={source.cardId} className={styles.sourceChoice}>
                <label>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!checked && selected.length >= 6}
                    onChange={() => {
                      onManualSelect();
                      onSelect(
                        checked
                          ? selected.filter(
                              ({ cardId }) => cardId !== source.cardId
                            )
                          : [...selected, source]
                      );
                    }}
                  />
                  <span>{source.title}</span>
                </label>
                {checked && (
                  <AppLink
                    href={source.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Открыть источник «${source.title}» в новой вкладке`}
                    title="Открыть редакцию источника"
                  >
                    <ArrowUpRight size={16} aria-hidden="true" />
                  </AppLink>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </fieldset>
  );
}

export function MediaBrief({
  type,
  source,
  workingMaterial,
  approvedBlock,
  authorized,
  onBack,
  onManual,
  onGenerated,
  resume,
  onRunId,
  onActive,
  onDirty,
}: {
  type: MaterialType;
  source?: SourceLink;
  workingMaterial?: WorkingMaterial;
  approvedBlock?: ApprovedBlock;
  authorized: boolean;
  onBack: (filled: boolean) => void;
  onManual: (
    material: Material,
    sources: EditorSourceSummary[],
    notes?: string
  ) => void;
  onGenerated: (generated: GeneratedMaterial) => void;
  resume?: EditorRunDto;
  onRunId: (id: string) => void;
  onActive: (active: boolean) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const request = useWorkspaceRequest();
  const options = mediaOption(type);
  const [topic, setTopic] = useState("");
  const [audience, setAudience] = useState("");
  const [channel, setChannel] = useState("");
  const [length, setLength] = useState("Короткий");
  const [seconds, setSeconds] = useState(type === "speech" ? 180 : 60);
  const [selected, setSelected] = useState<EditorSourceSummary[]>([]);
  const [sourcesEdited, setSourcesEdited] = useState(false);
  const [ownMaterial, setOwnMaterial] = useState("");
  const [allowModel, setAllowModel] = useState(false);
  const [cloudOpen, setCloudOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [linkedSource, setLinkedSource] = useState<
    "loading" | "ready" | "unavailable"
  >(source && authorized ? "loading" : "ready");
  const [run, setRun] = useState(resume);
  const [submittedForm, setSubmittedForm] = useState<string>();
  const [suspended, setSuspended] = useState(Boolean(resume));
  const [pendingAction, setPendingAction] = useState(false);
  const [issue, setIssue] = useState("");
  const [recoverRunId, setRecoverRunId] = useState<string>();
  const keys = useRef<OperationKeys>(new Map());
  const titleRef = useRef<HTMLHeadingElement>(null);
  const cloudId = useId();
  const consentDetailId = useId();
  const runPath = "/api/editor/agent/runs";
  const active = run?.state === "pending" || run?.state === "running";
  const localAvailable = type === "brief" || type === "gaps";
  const inputBrief = [
    topic.trim(),
    ownMaterial.trim(),
    type === "post" ? `Длина поста — ${length.toLowerCase()}.` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const formInput = {
    skill: type,
    brief: inputBrief,
    sources: selected.map(({ cardId, versionId }) => ({ cardId, versionId })),
    ...(audience.trim() && { audience: audience.trim() }),
    ...(type === "post" && channel.trim() && { channel: channel.trim() }),
    ...((type === "video_script" || type === "speech") && {
      durationSeconds: seconds,
    }),
    ...(workingMaterial && { workingMaterial }),
    ...(approvedBlock && { approvedBlock }),
  };
  const formSignature = JSON.stringify(formInput);
  const retryable = mediaRunCanRetry(run, submittedForm, formSignature);
  const formEdited = Boolean(
    topic.trim() ||
    audience.trim() ||
    channel.trim() ||
    ownMaterial.trim() ||
    sourcesEdited ||
    length !== "Короткий" ||
    seconds !== (type === "speech" ? 180 : 60)
  );
  const retryOriginal = mediaRunCanRetryOriginal(
    run,
    Boolean(resume && submittedForm === undefined),
    formEdited
  );
  const startAgain = Boolean(run && !active && !retryable && !retryOriginal);
  const manualAvailable = !workingMaterial && !approvedBlock;
  const keepsManualText =
    type === "post" || type === "explain" || type === "brief";
  const usesContext = Boolean(
    workingMaterial || topic.trim() || ownMaterial.trim() || retryOriginal
  );
  const loadingSource = linkedSource === "loading";
  const editingLocked = active || pendingAction || loadingSource;

  useEffect(() => onDirty(formEdited), [formEdited, onDirty]);

  useEffect(() => {
    onActive(active || pendingAction);
    return () => onActive(false);
  }, [active, onActive, pendingAction]);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);
  useEffect(() => {
    if (!run || !active || suspended) return;
    let activeEffect = true;
    const controller = new AbortController();
    const route = `${runPath}/${encodeURIComponent(run.runId)}`;
    const timer = setTimeout(
      () => {
        const progress =
          run.state === "pending"
            ? mediaMutation<EditorRunDto>(
                request,
                keys.current,
                `${route}/advance`,
                { runRevision: run.runRevision }
              )
            : mediaRequest<EditorRunDto>(request, route, {
                signal: controller.signal,
              });
        void progress
          .then((next) => {
            if (activeEffect)
              setRun((current) =>
                current &&
                current.runId === next.runId &&
                current.runRevision <= next.runRevision &&
                current.state !== "cancelled"
                  ? next
                  : current
              );
          })
          .catch(() => {
            if (!activeEffect) return;
            // A step can complete even when the response did not reach the browser.
            void mediaRequest<EditorRunDto>(request, route, {
              signal: controller.signal,
            })
              .then((next) => {
                if (activeEffect && next.runRevision > run.runRevision) {
                  setRun((current) =>
                    current?.state === "cancelled" ? current : next
                  );
                } else if (activeEffect)
                  setIssue(
                    "Не удалось получить ответ редактора. Проверьте запуск ещё раз."
                  );
              })
              .catch(() => {
                if (activeEffect)
                  setIssue(
                    "Не удалось получить ответ редактора. Проверьте запуск ещё раз."
                  );
              });
          });
      },
      run.state === "pending" ? 150 : 850
    );
    return () => {
      activeEffect = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [active, request, run, suspended]);

  const submit = async (mode: "local" | "model") => {
    setIssue("");
    setRecoverRunId(undefined);
    if (retryOriginal && run) {
      setPendingAction(true);
      try {
        const next = await mediaMutation<EditorRunDto>(
          request,
          keys.current,
          `${runPath}/${encodeURIComponent(run.runId)}/retry`,
          {
            runRevision: run.runRevision,
            mode,
            allowModel,
          }
        );
        setRun(next);
        setSuspended(false);
        onRunId(next.runId);
      } catch (error) {
        if (
          error instanceof MediaRequestError &&
          error.code === "sources_changed"
        ) {
          setRun({ ...run, errorCode: "sources_changed" });
        }
        setIssue(
          error instanceof Error
            ? error.message
            : "Не удалось повторить исходный запуск."
        );
      } finally {
        setPendingAction(false);
      }
      return;
    }
    if (
      !topic.trim() &&
      !ownMaterial.trim() &&
      !selected.length &&
      !workingMaterial &&
      !approvedBlock
    ) {
      setIssue("Добавьте источник из справочника или опишите тему");
      return;
    }
    if (type === "explain" && !audience.trim()) {
      setIssue("Укажите, для какой аудитории подготовить объяснение");
      return;
    }
    if (type === "post" && !channel.trim()) {
      setIssue("Укажите площадку для поста");
      return;
    }
    const checked = runCreateSchema.safeParse({
      ...formInput,
      mode,
      allowModel,
      idempotencyKey: "client-validation",
    });
    if (!checked.success) {
      setIssue("Проверьте поля брифа, длительность и разрешение на отправку");
      return;
    }
    setPendingAction(true);
    try {
      if (startAgain) setRun(undefined);
      const { brief: validatedBrief } = checked.data;
      const next =
        retryable && run
          ? await mediaMutation<EditorRunDto>(
              request,
              keys.current,
              `${runPath}/${encodeURIComponent(run.runId)}/retry`,
              {
                runRevision: run.runRevision,
                brief: validatedBrief,
                mode,
                allowModel,
              }
            )
          : await mediaMutation<EditorRunDto>(
              request,
              keys.current,
              runPath,
              checked.data
            );
      setRun(next);
      setSubmittedForm(formSignature);
      setSuspended(false);
      onRunId(next.runId);
    } catch (error) {
      if (error instanceof MediaRequestError) {
        setRecoverRunId(error.activeRunId);
        if (run && error.code === "sources_changed")
          setRun({ ...run, errorCode: "sources_changed" });
      }
      setIssue(
        error instanceof Error
          ? error.message
          : "Черновик не подготовлен. Повторите запуск."
      );
    } finally {
      setPendingAction(false);
    }
  };

  const resolveRun = async (action: "cancel" | "refresh") => {
    if (!run) return;
    setPendingAction(true);
    setIssue("");
    try {
      const route = `${runPath}/${encodeURIComponent(run.runId)}`;
      const next =
        action === "cancel"
          ? await mediaMutation<EditorRunDto>(
              request,
              keys.current,
              `${route}/cancel`,
              { runRevision: run.runRevision }
            )
          : await mediaRequest<EditorRunDto>(request, route);
      setRun((current) =>
        current && next.runRevision >= current.runRevision ? next : current
      );
    } catch (error) {
      setIssue(
        error instanceof Error ? error.message : "Не удалось обновить запуск"
      );
    } finally {
      setPendingAction(false);
    }
  };

  return (
    <div className={`${styles.panel} ${styles.section}`}>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={styles.back}
        onClick={() => onBack(formEdited)}
      >
        <ArrowLeft aria-hidden="true" />
        {workingMaterial ? "К черновику" : "К выбору задачи"}
      </Button>
      <h2 tabIndex={-1} ref={titleRef}>
        {options.title}
      </h2>
      {workingMaterial && (
        <p className={styles.note}>
          В работе — сохранённая редакция {workingMaterial.revision} личного
          материала.
        </p>
      )}
      {approvedBlock && (
        <p className={styles.note}>
          В работе —{" "}
          <AppLink
            className="text-primary underline underline-offset-2"
            href={`/editor?article=${encodeURIComponent(approvedBlock.articleId)}`}
          >
            выбранный блок согласованной статьи
          </AppLink>
          .
        </p>
      )}
      <div className={styles.stack}>
        <div
          className={
            type === "post" || type === "explain" ? styles.pair : undefined
          }
        >
          <TextField
            label="Тема"
            value={topic}
            onChange={setTopic}
            maxLength={240}
          />
          {type === "post" && (
            <TextField
              label="Площадка"
              value={channel}
              onChange={setChannel}
              maxLength={240}
            />
          )}
          {type === "explain" && (
            <TextField
              label="Аудитория"
              value={audience}
              onChange={setAudience}
              maxLength={240}
            />
          )}
        </div>
        <div className={styles.disclosures}>
          {authorized && (
            <details
              className={styles.disclosure}
              onToggle={(event) => setSourcesOpen(event.currentTarget.open)}
            >
              <summary>
                <span>Источники из справочника</span>
                {loadingSource && <small>Загрузка…</small>}
                {selected.length > 0 && <small>{selected.length} из 6</small>}
                <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <Sources
                preselected={source}
                selected={selected}
                open={sourcesOpen}
                onSelect={setSelected}
                onLinked={setLinkedSource}
                onManualSelect={() => setSourcesEdited(true)}
              />
            </details>
          )}
          <details className={styles.disclosure}>
            <summary>
              <span>Свой текст или вводные</span>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div className={styles.disclosureBody}>
              <TextField
                label="Свой материал или вводные"
                value={ownMaterial}
                onChange={setOwnMaterial}
                hideLabel
                long
                maxLength={2700}
              />
              {manualAvailable && !keepsManualText && (
                <p className={styles.note}>
                  При ручной работе вводные останутся подсказкой на экране. В
                  черновике сохраняются заполненные поля формата.
                </p>
              )}
            </div>
          </details>
          {type !== "explain" && (
            <details className={styles.disclosure}>
              <summary>
                <span>Параметры материала</span>
                <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <div className={`${styles.disclosureBody} ${styles.pair}`}>
                <TextField
                  label="Аудитория"
                  value={audience}
                  onChange={setAudience}
                  maxLength={240}
                />
                {type === "post" && (
                  <label className={styles.field}>
                    <span>Длина поста</span>
                    <select
                      aria-label="Длина поста"
                      value={length}
                      onChange={(event) => setLength(event.target.value)}
                    >
                      <option>Короткий</option>
                      <option>Средний</option>
                      <option>Подробный</option>
                    </select>
                  </label>
                )}
                {(type === "video_script" || type === "speech") && (
                  <SecondsField
                    label="Длительность, с"
                    value={seconds}
                    onChange={setSeconds}
                  />
                )}
              </div>
            </details>
          )}
        </div>
        {linkedSource === "unavailable" && (
          <p className={styles.note} role="status">
            Редакция из ссылки недоступна. Выберите действующий источник из
            справочника.
          </p>
        )}
        {authorized ? (
          <>
            <div className={styles.actions}>
              {localAvailable && (
                <Button
                  type="button"
                  variant={cloudOpen ? "outline" : "default"}
                  disabled={editingLocked}
                  onClick={() => void submit("local")}
                >
                  {retryOriginal
                    ? "Повторить исходный запуск по источникам"
                    : startAgain
                      ? "Собрать по источникам заново"
                      : "Собрать по источникам"}
                </Button>
              )}
              <Button
                type="button"
                variant={localAvailable || cloudOpen ? "outline" : "default"}
                disabled={active || pendingAction}
                aria-controls={cloudId}
                aria-expanded={cloudOpen}
                onClick={() => setCloudOpen((open) => !open)}
              >
                <Sparkles aria-hidden="true" />
                Подготовить с ИИ
              </Button>
              {manualAvailable && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={editingLocked}
                  onClick={() => {
                    const material = newMaterial(
                      type,
                      topic.trim(),
                      channel.trim(),
                      Math.min(Math.max(seconds, 1), 3600)
                    );
                    const content = ownMaterial.trim();
                    if (material.type === "post" || material.type === "explain")
                      material.data.text = content;
                    if (material.type === "brief")
                      material.data.summary = content;
                    onManual(
                      material,
                      selected,
                      keepsManualText ? undefined : content
                    );
                  }}
                >
                  Написать вручную
                </Button>
              )}
            </div>
            <div
              id={cloudId}
              hidden={!cloudOpen}
              className={`${styles.cloud} ${styles.section}`}
            >
              <label className={styles.consent}>
                <input
                  type="checkbox"
                  checked={allowModel}
                  aria-describedby={usesContext ? consentDetailId : undefined}
                  onChange={(event) => setAllowModel(event.target.checked)}
                />
                <span>
                  Разрешаю передать параметры задачи и утверждённые сведения
                  {workingMaterial && ", а также данные о редакции черновика"} в
                  Yandex AI Studio
                </span>
              </label>
              {usesContext && (
                <p id={consentDetailId} className={styles.note}>
                  Канон подбирает источники по теме и вводным
                  {workingMaterial &&
                    ", а также по тексту сохранённого черновика"}
                  .
                </p>
              )}
              <Button
                type="button"
                disabled={editingLocked || !allowModel}
                onClick={() => void submit("model")}
              >
                {retryOriginal
                  ? "Повторить исходный запуск"
                  : retryable
                    ? "Повторить"
                    : startAgain
                      ? "Начать новый запуск"
                      : "Подготовить черновик"}
              </Button>
            </div>
          </>
        ) : (
          <div className={styles.actions}>
            <p>Войдите, чтобы сохранить свой черновик</p>
            <Button nativeButton={false} render={<AppLink href="/login" />}>
              Войти
            </Button>
          </div>
        )}
        <AiActivity
          label={
            active && !suspended
              ? "Готовим черновик"
              : pendingAction
                ? "Обновляем запуск"
                : null
          }
          detail={active && !suspended ? run.stageLabel : undefined}
        />
        {active && (
          <div className={styles.actions}>
            {suspended && <p role="status">Открыт сохранённый запуск.</p>}
            {suspended && (
              <Button type="button" onClick={() => setSuspended(false)}>
                Продолжить подготовку
              </Button>
            )}
            <Button
              variant="outline"
              type="button"
              disabled={pendingAction}
              onClick={() => void resolveRun("cancel")}
            >
              Остановить
            </Button>
          </div>
        )}
        {run?.state === "cancelled" && (
          <p role="status">Подготовка остановлена. Бриф сохранён на экране.</p>
        )}
        {run?.state === "needs_input" && (
          <p role="status">
            {run.question ?? "Уточните бриф и повторите подготовку."}
          </p>
        )}
        {run?.state === "failed" && (
          <p role="status">
            Черновик не подготовлен.{" "}
            {run.retryAt
              ? `Повтор доступен после ${new Date(run.retryAt).toLocaleTimeString("ru-RU")}. `
              : "Повторите подготовку. "}
            Текст брифа сохранился.
          </p>
        )}
        {run?.result &&
          run.result.type !== "article" &&
          run.state === "ready" && (
            <Button
              type="button"
              onClick={() => {
                if (
                  run.result?.type !== undefined &&
                  run.result.type !== "article"
                )
                  onGenerated({ result: run.result, run });
              }}
            >
              Открыть результат
            </Button>
          )}
        {issue && (
          <div className={styles.actions}>
            <p role="alert" className={styles.error}>
              {issue}
            </p>
            {recoverRunId && (
              <AppLink
                className={styles.textLink}
                href={`/editor?run=${encodeURIComponent(recoverRunId)}`}
              >
                Открыть активный запуск
              </AppLink>
            )}
            {active && (
              <Button
                variant="outline"
                type="button"
                onClick={() => void resolveRun("refresh")}
                disabled={pendingAction}
              >
                Проверить запуск
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
