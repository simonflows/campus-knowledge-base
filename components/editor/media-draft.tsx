"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpRight,
  ChevronDown,
  Copy,
  Compass,
  History,
  Save,
} from "lucide-react";
import { toast } from "sonner";
import { AppLink } from "@/components/navigation/workspace-navigation";
import { useWorkspaceRequest } from "@/components/demo/workspace-transport";
import { Button } from "@/components/ui/button";
import { MediaLoading } from "./media-loading";
import { Textarea } from "@/components/ui/textarea";
import { distributionHref } from "@/lib/distribution-contract";
import type {
  EditorDraftDto,
  EditorDraftSummary,
  EditorEvidence,
  EditorRunDto,
  EditorSourceSummary,
} from "@/lib/editor-workspace-types";
import { MaterialFields } from "./media-material-fields";
import {
  materialText,
  proposalForWorkingMaterial,
  validateMaterial,
  type Material,
} from "./media-material";
import {
  mediaMutation,
  mediaRequest,
  MediaRequestError,
  type OperationKeys,
} from "./media-workspace-api";
import { mediaOption } from "./media-workspace-options";
import styles from "./media-workspace.module.css";

export type DraftSeed = {
  material: Material;
  run?: EditorRunDto;
  sources?: EditorSourceSummary[];
  notes?: string;
};
type OpenDraft = { id: string; revision?: number };
const draftPath = "/api/editor/private-drafts";
const routeFor = (id: string) => `${draftPath}/${encodeURIComponent(id)}`;
const currentDraft = ({ type, data }: EditorDraftDto): Material | null =>
  type === "knowledge_candidate" ? null : ({ type, data } as Material);

function Bases({
  evidence,
  gaps,
  stale,
  proposals,
  references,
}: {
  evidence: EditorEvidence[];
  gaps: string[];
  stale: boolean;
  proposals?: NonNullable<EditorRunDto["result"]>["proposals"];
  references: EditorSourceSummary[];
}) {
  const referenced = references.filter(
    ({ versionId }) => !evidence.some((item) => item.versionId === versionId)
  );
  if (
    !stale &&
    !gaps.length &&
    !evidence.length &&
    !proposals?.length &&
    !referenced.length
  )
    return null;
  return (
    <details className={styles.disclosure} open={stale || undefined}>
      <summary>
        <span>Источники и пробелы</span>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <div className={`${styles.disclosureBody} ${styles.sourceDetails}`}>
        {stale && (
          <p role="status">
            Редакция или доступ к источнику изменились. Проверьте факты перед
            использованием текста.
          </p>
        )}
        {gaps.length > 0 && (
          <div>
            <p className="font-medium">Нужен подтверждённый источник</p>
            <ul className={styles.bullets}>
              {gaps.map((gap, index) => (
                <li key={index}>{gap}</li>
              ))}
            </ul>
          </div>
        )}
        {evidence.length > 0 && (
          <ul className={styles.evidence}>
            {evidence.map(({ evidenceId, title, label, quote, href }) => (
              <li key={evidenceId}>
                <AppLink href={href} target="_blank" rel="noopener noreferrer">
                  {title} <ArrowUpRight size={14} aria-hidden="true" />
                </AppLink>
                <p>
                  <strong>{label}</strong> · {quote}
                </p>
              </li>
            ))}
          </ul>
        )}
        {referenced.length > 0 && (
          <div>
            <p>Выбранные карточки</p>
            <ul className={styles.evidence}>
              {referenced.map(({ cardId, title, href }) => (
                <li key={cardId}>
                  <AppLink
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {title} <ArrowUpRight size={14} aria-hidden="true" />
                  </AppLink>
                </li>
              ))}
            </ul>
          </div>
        )}
        {!!proposals?.length && (
          <div>
            <p className="font-medium">Идея для съёмки</p>
            <ul className={styles.bullets}>
              {proposals.map(({ text }, index) => (
                <li key={index}>{text}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}

export function MediaDraft({
  seed,
  requested,
  canWrite,
  distributionAvailable,
  onBack,
  onSave,
  onDirty,
  onImprove,
}: {
  seed?: DraftSeed;
  requested?: OpenDraft;
  canWrite: boolean;
  distributionAvailable: boolean;
  onBack: () => void;
  onSave: (draft: EditorDraftDto) => void;
  onDirty: (dirty: boolean) => void;
  onImprove: (draft: EditorDraftDto) => void;
}) {
  const request = useWorkspaceRequest();
  const [material, setMaterial] = useState(
    seed?.run?.workingMaterial ? undefined : seed?.material
  );
  const [baseline, setBaseline] = useState(seed?.material);
  const [draft, setDraft] = useState<EditorDraftDto>();
  const [selectedVersion, setSelectedVersion] = useState<number>();
  const [historyData, setHistoryData] = useState<EditorDraftDto>();
  const [comparison, setComparison] = useState<{
    original: Material;
    stale: boolean;
  }>();
  const [importDraft, setImportDraft] = useState<string>();
  const [conflict, setConflict] = useState<EditorDraftDto>();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const [retry, setRetry] = useState(0);
  const [copyVisible, setCopyVisible] = useState(false);
  const [status, setStatus] = useState("");
  const keys = useRef<OperationKeys>(new Map());
  const textBox = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const initialId = requested?.id;
  const initialRevision = requested?.revision;
  const working = seed?.run?.workingMaterial;
  const proposed = seed?.material;
  const pendingLoad = Boolean(
    (initialId || working) && !material && !issue && !importDraft
  );
  const historical = selectedVersion !== undefined;
  const dirty =
    !historical &&
    Boolean(
      material &&
      (!draft || JSON.stringify(material) !== JSON.stringify(baseline))
    );
  const text = material ? materialText(material) : "";

  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  useEffect(() => {
    heading.current?.focus();
  }, [pendingLoad]);
  useEffect(() => {
    if (!initialId) return;
    const controller = new AbortController();
    void mediaRequest<EditorDraftDto>(request, routeFor(initialId), {
      signal: controller.signal,
    })
      .then(async (latest) => {
        const current = currentDraft(latest);
        if (!current) {
          if (!controller.signal.aborted) setImportDraft(latest.id);
          return;
        }
        const selected =
          initialRevision && initialRevision !== latest.revision
            ? await mediaRequest<EditorDraftDto>(
                request,
                `${routeFor(initialId)}?revision=${initialRevision}`,
                { signal: controller.signal }
              )
            : latest;
        if (controller.signal.aborted) return;
        setDraft(latest);
        setMaterial(currentDraft(selected) ?? current);
        setBaseline(current);
        setHistoryData(selected !== latest ? selected : undefined);
        setSelectedVersion(selected !== latest ? selected.revision : undefined);
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setIssue(
            error instanceof Error ? error.message : "Черновик недоступен"
          );
      });
    return () => controller.abort();
  }, [initialId, initialRevision, request, retry]);

  useEffect(() => {
    if (!working || !proposed) return;
    const controller = new AbortController();
    const init = { signal: controller.signal };
    const path = routeFor(working.draftId);
    void mediaRequest<EditorDraftDto>(request, path, init)
      .then(async (latest) => {
        const stale = latest.revision !== working.revision;
        const basis = stale
          ? await mediaRequest<EditorDraftDto>(
              request,
              `${path}?revision=${working.revision}`,
              init
            )
          : latest;
        const original = currentDraft(basis);
        const suggestion =
          original && proposalForWorkingMaterial(original, proposed);
        if (!original || !suggestion)
          throw new Error(
            "Предложение не соответствует формату сохранённого черновика."
          );
        if (controller.signal.aborted) return;
        setComparison({ original, stale });
        setMaterial(suggestion);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setIssue(error.message);
      });
    return () => controller.abort();
  }, [proposed, request, retry, working]);

  const openVersion = async (version?: number) => {
    if (!draft) return;
    setBusy(true);
    setIssue("");
    try {
      const next = await mediaRequest<EditorDraftDto>(
        request,
        `${routeFor(draft.id)}${version ? `?revision=${version}` : ""}`
      );
      const previous = currentDraft(next);
      if (!previous) throw new Error("Редакция недоступна");
      setMaterial(previous);
      setSelectedVersion(version);
      setHistoryData(version ? next : undefined);
      if (!version) {
        setBaseline(previous);
        setDraft(next);
      }
      setStatus(
        version ? `Открыта редакция ${version}` : "Открыта текущая редакция"
      );
    } catch (error) {
      setIssue(
        error instanceof Error ? error.message : "Не удалось открыть редакцию"
      );
    } finally {
      setBusy(false);
    }
  };

  const accept = (dto: EditorDraftDto, preserveChanges = false) => {
    const saved = currentDraft(dto);
    if (!saved)
      throw new Error("Редактор не смог открыть сохранённый материал");
    setDraft(dto);
    setBaseline(saved);
    if (!preserveChanges) setMaterial(saved);
    setConflict(undefined);
    onSave(dto);
  };

  const loadAfterSave = async (
    receipt: EditorDraftSummary,
    data: Material["data"]
  ) => {
    try {
      return {
        item: await mediaRequest<EditorDraftDto>(
          request,
          `${routeFor(receipt.id)}?revision=${receipt.revision}`
        ),
        verified: true,
      };
    } catch {
      const item: EditorDraftDto = {
        ...receipt,
        data,
        evidence: [],
        gaps: [],
        sourceStatus: "none",
        history: [],
      };
      return { item, verified: false };
    }
  };

  const save = async (overwriteRevision?: number) => {
    if (!material || historical || busy || !canWrite) return;
    const validated = validateMaterial(material);
    if (!validated.success) {
      setIssue(
        material.type === "video_script"
          ? "Проверьте порядок и длительность сцен"
          : "Проверьте поля и длину текста"
      );
      return;
    }
    if (!material.data.title.trim() && !text.trim()) {
      setIssue("Введите название или текст черновика");
      return;
    }
    setBusy(true);
    setIssue("");
    let activeDraft = draft;
    try {
      if (!activeDraft) {
        const run = seed?.run;
        const payload = run
          ? { runId: run.runId, runRevision: run.runRevision }
          : {
              type: material.type,
              data: validated.data,
              ...(seed?.sources?.length && {
                sources: seed.sources.map(({ cardId, versionId }) => ({
                  cardId,
                  versionId,
                })),
              }),
            };
        const receipt = await mediaMutation<EditorDraftSummary>(
          request,
          keys.current,
          draftPath,
          payload
        );
        const saved = await loadAfterSave(
          receipt,
          seed?.run ? seed.material.data : validated.data
        );
        activeDraft = saved.item;
        const hasEditsAfterGeneration = Boolean(
          run &&
          JSON.stringify(activeDraft.data) !== JSON.stringify(validated.data)
        );
        accept(activeDraft, hasEditsAfterGeneration);
        if (!hasEditsAfterGeneration) {
          setStatus(
            saved.verified
              ? "Черновик сохранён"
              : "Черновик сохранён. История и источники временно недоступны."
          );
          return;
        }
      }
      const receipt = await mediaMutation<EditorDraftSummary>(
        request,
        keys.current,
        routeFor(activeDraft.id),
        {
          revision: overwriteRevision ?? activeDraft.revision,
          data: validated.data,
        },
        "PATCH"
      );
      const saved = await loadAfterSave(receipt, validated.data);
      accept(saved.item);
      setStatus(
        saved.verified
          ? "Черновик сохранён"
          : "Черновик сохранён. История и источники временно недоступны."
      );
    } catch (error) {
      if (
        error instanceof MediaRequestError &&
        error.status === 409 &&
        activeDraft
      ) {
        try {
          setConflict(
            await mediaRequest<EditorDraftDto>(
              request,
              routeFor(activeDraft.id)
            )
          );
        } catch {
          setConflict(undefined);
        }
        setIssue(
          "Серверная редакция изменилась. Ваш текст сохранён на экране."
        );
      } else {
        setIssue(
          error instanceof Error
            ? error.message
            : "Черновик не сохранён. Повторите попытку."
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    const run = seed?.run;
    if (
      !run?.result ||
      !working ||
      !canWrite ||
      !material ||
      !comparison ||
      comparison.stale ||
      busy
    )
      return;
    const validated = validateMaterial(material);
    if (!validated.success) {
      setIssue("Структура предлагаемой редакции не прошла проверку.");
      return;
    }
    setBusy(true);
    setIssue("");
    try {
      const receipt = await mediaMutation<EditorDraftSummary>(
        request,
        keys.current,
        routeFor(working.draftId),
        {
          revision: working.revision,
          data: validated.data,
          runId: run.runId,
          runRevision: run.runRevision,
        },
        "PATCH"
      );
      const saved = await loadAfterSave(receipt, validated.data);
      accept(saved.item);
      setStatus("Предложение применено");
    } catch (error) {
      if (error instanceof MediaRequestError && error.status === 409)
        setComparison({ ...comparison, stale: true });
      setIssue(
        error instanceof Error
          ? error.message
          : "Не удалось применить предложение"
      );
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Текст скопирован");
      toast.success("Текст скопирован");
    } catch {
      setCopyVisible(true);
      setStatus(
        "Доступ к буферу обмена закрыт. Выделите текст и скопируйте вручную."
      );
      requestAnimationFrame(() => {
        textBox.current?.focus();
        textBox.current?.select();
      });
    }
  };
  const download = () => {
    const url = URL.createObjectURL(
      new Blob([text], { type: "text/plain;charset=utf-8" })
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${draft?.id ?? material?.type ?? "material"}.txt`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const result = draft ? (historyData ?? draft) : seed?.run?.result;
  const workingProposal = !draft && Boolean(seed?.run?.workingMaterial);
  const canAdapt = Boolean(
    canWrite &&
    draft &&
    !historical &&
    !dirty &&
    (draft.type === "post" || draft.type === "video_script")
  );
  const canDistribute = Boolean(
    draft && !historical && !dirty && distributionAvailable
  );
  return (
    <article className={`${styles.panel} ${styles.section}`}>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={styles.back}
        onClick={onBack}
      >
        <ArrowLeft aria-hidden="true" /> К выбору задачи
      </Button>
      <h2 tabIndex={-1} ref={heading}>
        {material ? mediaOption(material.type).title : "Личный черновик"}
      </h2>
      <p className={styles.note}>
        {draft
          ? `Личный материал · редакция ${selectedVersion ?? draft.revision}`
          : "Личный материал"}
      </p>
      {!canWrite && (
        <p className={styles.note} role="status">
          Изменения личных материалов временно недоступны
        </p>
      )}
      <MediaLoading
        pending={pendingLoad}
        label="Открываем черновик"
        className="my-4 h-20 w-full"
      />
      {importDraft && (
        <AppLink
          href={`/knowledge/import?draft=${encodeURIComponent(importDraft)}`}
          className={styles.textLink}
        >
          Открыть заготовку в разборе документа{" "}
          <ArrowUpRight size={16} aria-hidden="true" />
        </AppLink>
      )}
      {issue && (
        <p role="alert" className={styles.error}>
          {issue}
        </p>
      )}
      {issue && !material && (requested || working) && (
        <Button
          variant="outline"
          type="button"
          onClick={() => {
            setIssue("");
            setRetry((value) => value + 1);
          }}
        >
          Повторить
        </Button>
      )}
      {material && (
        <div className={styles.stack} aria-busy={busy}>
          {seed?.notes && (
            <details className={styles.disclosure}>
              <summary>
                <span>Вводные из задачи</span>
                <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <div className={styles.disclosureBody}>
                <p className={styles.note}>
                  Вводные видны до закрытия редактора. Чтобы сохранить нужное,
                  перенесите его в поля черновика.
                </p>
                <p className="mt-2 whitespace-pre-wrap">{seed.notes}</p>
              </div>
            </details>
          )}
          {workingProposal && comparison && working && (
            <section
              className={styles.bases}
              aria-labelledby="compare-media-editions"
            >
              <h3 id="compare-media-editions">Сравнение редакций</h3>
              {comparison.stale && (
                <p role="status">
                  Рабочая редакция изменилась. Откройте свежий черновик или
                  скопируйте предложение.
                </p>
              )}
              <div className={styles.pair}>
                <label className={styles.field}>
                  <span>Сохранённая редакция {working.revision}</span>
                  <Textarea
                    aria-label={`Сохранённая редакция ${working.revision}`}
                    readOnly
                    rows={8}
                    value={materialText(comparison.original)}
                  />
                </label>
                <label className={styles.field}>
                  <span>Предлагаемая редакция</span>
                  <Textarea
                    aria-label="Предлагаемая редакция"
                    readOnly
                    rows={8}
                    value={text}
                  />
                </label>
              </div>
              {comparison.stale && (
                <AppLink
                  href={`/editor?draft=${encodeURIComponent(working.draftId)}`}
                  className={styles.textLink}
                >
                  Открыть текущую редакцию
                </AppLink>
              )}
            </section>
          )}
          {draft && draft.history.length > 0 && (
            <div className={styles.historyLinks}>
              <History size={16} aria-hidden="true" />
              <label>
                <span>Редакция</span>
                <select
                  aria-label="Редакция"
                  value={selectedVersion ?? ""}
                  disabled={busy || (dirty && !historical)}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    void openVersion(value || undefined);
                  }}
                >
                  <option value="">Текущая</option>
                  {draft.history
                    .filter(({ revision }) => revision !== draft.revision)
                    .map(({ revision, createdAt }) => (
                      <option key={revision} value={revision}>
                        {revision} ·{" "}
                        {new Date(createdAt).toLocaleDateString("ru-RU")}
                      </option>
                    ))}
                </select>
              </label>
            </div>
          )}
          {!workingProposal && (
            <fieldset
              className={styles.stack}
              disabled={!canWrite || busy || historical || workingProposal}
              aria-label="Поля черновика"
            >
              <MaterialFields
                material={material}
                onChange={(next) => {
                  setMaterial(next);
                  setStatus("");
                }}
              />
            </fieldset>
          )}
          <div className={styles.actions}>
            {canWrite &&
              !historical &&
              (workingProposal ? (
                <Button
                  type="button"
                  onClick={() => void apply()}
                  disabled={busy || !comparison || comparison.stale}
                >
                  Применить предложение
                </Button>
              ) : (
                <Button
                  type="button"
                  onClick={() => void save()}
                  disabled={busy || !dirty || Boolean(conflict)}
                >
                  <Save aria-hidden="true" />{" "}
                  {busy ? "Сохраняем…" : "Сохранить черновик"}
                </Button>
              ))}
            <Button
              type="button"
              variant="outline"
              onClick={() => void copy()}
              disabled={!text.trim()}
            >
              <Copy aria-hidden="true" /> Копировать текст
            </Button>
          </div>
          {status && (
            <p role="status" className={styles.note}>
              {status}
            </p>
          )}
          {copyVisible && (
            <label className={styles.field}>
              <span>Текст для копирования</span>
              <Textarea ref={textBox} value={text} readOnly rows={5} />
            </label>
          )}
          {conflict && (
            <div className={styles.bases}>
              <h3>Сравнить с серверной редакцией {conflict.revision}</h3>
              <Textarea
                aria-label="Текст серверной редакции"
                readOnly
                value={
                  currentDraft(conflict)
                    ? materialText(currentDraft(conflict)!)
                    : ""
                }
                rows={5}
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => void save(conflict.revision)}
                disabled={busy}
              >
                Сохранить свой текст новой редакцией
              </Button>
            </div>
          )}
          <Bases
            evidence={result?.evidence ?? []}
            gaps={result?.gaps ?? []}
            references={
              draft
                ? ((historyData ?? draft).references ?? [])
                : (seed?.sources ?? [])
            }
            stale={Boolean(
              draft && (historyData ?? draft).sourceStatus === "stale"
            )}
            proposals={draft ? undefined : seed?.run?.result?.proposals}
          />
          <details className={styles.disclosure}>
            <summary>
              <span>Другие действия</span>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div className={`${styles.disclosureBody} ${styles.actions}`}>
              <Button
                type="button"
                variant="outline"
                onClick={download}
                disabled={!text.trim()}
              >
                <ArrowDownToLine aria-hidden="true" /> Скачать .txt
              </Button>
              {canDistribute && draft && (
                <Button
                  type="button"
                  variant="outline"
                  nativeButton={false}
                  render={
                    <AppLink
                      href={distributionHref({
                        kind: "draft",
                        id: draft.id,
                        revision: String(draft.revision),
                      })}
                    />
                  }
                >
                  <Compass data-icon="inline-start" aria-hidden="true" /> Где
                  рассказать
                </Button>
              )}
              {canAdapt && draft && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => onImprove(draft)}
                >
                  Объяснить для другой аудитории
                </Button>
              )}
            </div>
          </details>
        </div>
      )}
    </article>
  );
}
