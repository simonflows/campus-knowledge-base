"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  FilePenLine,
  Files,
  ScanText,
} from "lucide-react";
import {
  AppLink,
  useWorkspaceNavigation,
} from "@/components/navigation/workspace-navigation";
import { useWorkspaceRequest } from "@/components/demo/workspace-transport";
import { WorkspaceMasthead } from "@/components/workspace-masthead";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  EDITORIAL_SESSION_ENDED,
  EDITORIAL_SESSION_END_KEY,
} from "@/lib/editorial-session-cleanup";
import type {
  EditorDraftDto,
  EditorDraftSummary,
  EditorRunDto,
} from "@/lib/editor-workspace-types";
import {
  MediaBrief,
  type ApprovedBlock,
  type SourceLink,
  type WorkingMaterial,
} from "./media-brief";
import { MediaDraft, type DraftSeed } from "./media-draft";
import type { MaterialType } from "./media-material";
import { mediaRequest } from "./media-workspace-api";
import { formats, mediaOption, tasks } from "./media-workspace-options";
import styles from "./media-workspace.module.css";

type Props = {
  signedIn: boolean;
  canWrite: boolean;
  distributionAvailable: boolean;
  resumeRunId?: string;
  approvedBlock?: ApprovedBlock;
  document?: { id: string; revision?: number };
  source?: SourceLink;
};
type TaskPanel =
  | { kind: "choose" }
  | {
      kind: "brief";
      type: MaterialType;
      working?: WorkingMaterial;
      resume?: EditorRunDto;
      approved?: ApprovedBlock;
    }
  | {
      kind: "draft";
      seed?: DraftSeed;
      requested?: Props["document"];
      key: number;
    };
type List = { items: EditorDraftSummary[]; cursor?: string };

function draftHref(id: string) {
  return `/editor?draft=${encodeURIComponent(id)}`;
}

function DraftList({
  drafts,
  error,
  authorized,
  onOpen,
  onRetry,
  onMore,
  onOpenArticles,
}: {
  drafts?: List;
  error?: string;
  authorized: boolean;
  onOpen: (id: string) => void;
  onRetry: () => void;
  onMore: () => void;
  onOpenArticles: () => void;
}) {
  return (
    <aside
      className={styles.sidebar}
      id="media-drafts"
      tabIndex={-1}
      aria-labelledby="media-drafts-title"
    >
      <h2 id="media-drafts-title">Черновики</h2>
      {!authorized ? (
        <>
          <p>Войдите, чтобы сохранить свой черновик</p>
          <AppLink href="/login">
            Войти <ArrowRight size={16} aria-hidden="true" />
          </AppLink>
        </>
      ) : error ? (
        <>
          <p role="status">{error}</p>
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            Обновить список
          </Button>
        </>
      ) : !drafts ? (
        <Skeleton
          className="my-3 h-16 w-full"
          aria-label="Загружаем черновики"
        />
      ) : (
        <>
          {!drafts.items.length ? (
            <p>У вас пока нет личных материалов</p>
          ) : (
            <ul className={styles.draftList}>
              {drafts.items.map(
                ({ id, type, title, revision }) =>
                  type !== "knowledge_candidate" && (
                    <li key={id}>
                      <AppLink
                        href={draftHref(id)}
                        onNavigate={(event) => {
                          event.preventDefault();
                          onOpen(id);
                        }}
                      >
                        <span>
                          {mediaOption(type).badge} · редакция {revision}
                        </span>
                        <strong>{title || "Без названия"}</strong>
                      </AppLink>
                    </li>
                  )
              )}
            </ul>
          )}
          {drafts.cursor && (
            <Button type="button" variant="outline" size="sm" onClick={onMore}>
              Показать ещё
            </Button>
          )}
        </>
      )}
      {authorized && (
        <AppLink
          href="/editor?view=article"
          onNavigate={(event) => {
            event.preventDefault();
            onOpenArticles();
          }}
        >
          Черновики статей <ArrowUpRight size={16} aria-hidden="true" />
        </AppLink>
      )}
    </aside>
  );
}

export function MediaWorkspace({
  signedIn,
  canWrite,
  distributionAvailable,
  resumeRunId,
  approvedBlock,
  document,
  source,
}: Props) {
  const request = useWorkspaceRequest();
  const { push, replaceHistory } = useWorkspaceNavigation();
  const [ended, setEnded] = useState(false);
  const authorized = signedIn && !ended;
  const [panel, setPanel] = useState<TaskPanel>(() =>
    document && signedIn
      ? { kind: "draft", requested: document, key: 0 }
      : approvedBlock
        ? { kind: "brief", type: "explain", approved: approvedBlock }
        : { kind: "choose" }
  );
  const [section, setSection] = useState<"tasks" | "history">("tasks");
  const [dirty, setDirty] = useState(false);
  const [drafts, setDrafts] = useState<List>();
  const [error, setError] = useState("");
  const [loadCount, setLoadCount] = useState(0);
  const [resumeIssue, setResumeIssue] = useState("");
  const [runActive, setRunActive] = useState(false);
  const [navigationIssue, setNavigationIssue] = useState("");
  const [resuming, setResuming] = useState(Boolean(signedIn && resumeRunId));
  const [discard, setDiscard] = useState<{ run: () => void }>();
  const chooseHeading = useRef<HTMLHeadingElement>(null);
  const historyHeading = useRef<HTMLHeadingElement>(null);
  const draftCounter = useRef(0);
  const initiator = useRef<HTMLElement | null>(null);
  const stayButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const endSession = () => {
      setEnded(true);
      setDrafts(undefined);
      setPanel({ kind: "choose" });
      setDiscard(undefined);
      setSection("tasks");
      setDirty(false);
      setRunActive(false);
      setNavigationIssue("");
    };
    const storage = (event: StorageEvent) => {
      if (event.key === EDITORIAL_SESSION_END_KEY) endSession();
    };
    window.addEventListener(EDITORIAL_SESSION_ENDED, endSession);
    window.addEventListener("storage", storage);
    return () => {
      window.removeEventListener(EDITORIAL_SESSION_ENDED, endSession);
      window.removeEventListener("storage", storage);
    };
  }, []);

  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    void mediaRequest<List>(request, "/api/editor/private-drafts", {
      signal: controller.signal,
    })
      .then((incoming) => {
        if (!controller.signal.aborted) {
          setDrafts(incoming);
          setError("");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError("Список черновиков временно недоступен");
      });
    return () => controller.abort();
  }, [authorized, loadCount, request]);

  useEffect(() => {
    if (!authorized || !resumeRunId) return;
    const controller = new AbortController();
    void mediaRequest<EditorRunDto>(
      request,
      `/api/editor/agent/runs/${encodeURIComponent(resumeRunId)}`,
      { signal: controller.signal }
    )
      .then((run) => {
        if (controller.signal.aborted) return;
        if (run.skill === "article") {
          setResumeIssue(
            "Этот запуск относится к статье. Откройте редактор статей."
          );
          return;
        }
        setPanel({
          kind: "brief",
          type: run.skill,
          working: run.workingMaterial,
          resume: run,
          approved: approvedBlock,
        });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setResumeIssue("Запуск недоступен. Выберите задачу заново.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setResuming(false);
      });
    return () => controller.abort();
  }, [approvedBlock, authorized, request, resumeRunId]);

  const more = async () => {
    if (!drafts?.cursor) return;
    try {
      const page = await mediaRequest<List>(
        request,
        `/api/editor/private-drafts?${new URLSearchParams({ cursor: drafts.cursor })}`
      );
      setDrafts((existing) => ({
        ...page,
        items: [
          ...new Map(
            [...(existing?.items ?? []), ...page.items].map((draft) => [
              draft.id,
              draft,
            ])
          ).values(),
        ],
      }));
    } catch {
      setError("Не удалось открыть следующую страницу черновиков");
    }
  };

  const blockActiveRunNavigation = () => {
    if (!runActive && !resuming) {
      setNavigationIssue("");
      return false;
    }
    setNavigationIssue(
      "Остановите подготовку, чтобы перейти к другой задаче или черновику."
    );
    setSection("tasks");
    return true;
  };
  const guard = (run: () => void) => {
    if (blockActiveRunNavigation()) return;
    if (dirty) setDiscard({ run });
    else run();
  };

  const replaceAddress = (query = "") => {
    replaceHistory(`${window.location.pathname}${query ? `?${query}` : ""}`);
  };
  const selectTask = (
    type: (typeof formats)[number]["type"] | (typeof tasks)[number]["type"],
    control: HTMLElement
  ) => {
    guard(() => {
      if (type === "article") {
        const query = new URLSearchParams({ view: "article" });
        if (source) {
          query.set("source", source.card);
          if (source.version) query.set("version", source.version);
        }
        push(`/editor?${query}`);
        return;
      }
      initiator.current = control;
      if (!canWrite) return;
      setPanel({ kind: "brief", type });
      setSection("tasks");
    });
  };

  const back = () => {
    setSection("tasks");
    setPanel({ kind: "choose" });
    setDirty(false);
    const query = source
      ? new URLSearchParams({
          source: source.card,
          ...(source.version && { version: source.version }),
        }).toString()
      : "";
    replaceAddress(query);
    requestAnimationFrame(() =>
      (initiator.current?.isConnected
        ? initiator.current
        : chooseHeading.current
      )?.focus()
    );
  };
  const open = (id: string) =>
    guard(() => {
      replaceAddress(new URLSearchParams({ draft: id }).toString());
      setPanel({
        kind: "draft",
        requested: { id },
        key: ++draftCounter.current,
      });
      setSection("tasks");
      setDirty(false);
    });
  const makeDraft = (seed: DraftSeed) => {
    setPanel({ kind: "draft", seed, key: ++draftCounter.current });
    setDirty(true);
  };
  const onSaved = (saved: EditorDraftDto) => {
    setDrafts((previous) => ({
      ...previous,
      items: [
        saved,
        ...(previous?.items ?? []).filter(({ id }) => id !== saved.id),
      ],
    }));
    replaceAddress(new URLSearchParams({ draft: saved.id }).toString());
  };

  return (
    <div className={`atlas-wrap campus-workspace ${styles.workspace}`}>
      <WorkspaceMasthead
        id="editor-page-title"
        icon={FilePenLine}
        title="Редактор"
        description="Подготовьте материал по выбранным источникам."
      />
      <nav className={styles.nav} aria-label="Разделы редактора">
        <Button
          variant={section === "tasks" ? "secondary" : "ghost"}
          type="button"
          aria-pressed={section === "tasks"}
          onClick={() => setSection("tasks")}
        >
          Рабочее место
        </Button>
        <AppLink href="#media-drafts" className={styles.navLink}>
          Черновики
        </AppLink>
        {authorized && (
          <Button
            type="button"
            variant={section === "history" ? "secondary" : "ghost"}
            aria-pressed={section === "history"}
            onClick={() => {
              setSection("history");
              requestAnimationFrame(() => historyHeading.current?.focus());
            }}
          >
            История
          </Button>
        )}
        <AppLink
          href="/editor?view=library"
          className={styles.navLink}
          onNavigate={(event) => {
            if (!dirty && !runActive && !resuming) return;
            event.preventDefault();
            guard(() => push("/editor?view=library"));
          }}
        >
          Публикации
        </AppLink>
      </nav>
      {navigationIssue && runActive && (
        <p className={styles.error} role="status">
          {navigationIssue}
        </p>
      )}

      <div className={styles.layout}>
        <section
          className={styles.primary}
          aria-label="Рабочее место редактора"
        >
          {!ended && resuming && (
            <Skeleton
              className="mb-3 h-12 w-full"
              aria-label="Открываем запуск"
            />
          )}
          {!ended && resumeIssue && (
            <p className={styles.error} role="status">
              {resumeIssue}
            </p>
          )}
          <div
            hidden={
              section !== "tasks" ||
              (!ended && (resuming || panel.kind !== "choose"))
            }
            className={styles.panel}
          >
            <section aria-labelledby="media-choose-heading">
              <h2 id="media-choose-heading" tabIndex={-1} ref={chooseHeading}>
                Что подготовить?
              </h2>
              <div className={styles.formats}>
                {formats.map(({ type, title, description, icon: Icon }) => (
                  <button
                    type="button"
                    className={styles.option}
                    key={type}
                    disabled={!canWrite && type !== "article"}
                    onClick={(event) => selectTask(type, event.currentTarget)}
                  >
                    <Icon size={20} strokeWidth={1.7} aria-hidden="true" />
                    <span>
                      <strong>{title}</strong>
                      <small>{description}</small>
                    </span>
                    <ArrowUpRight size={15} aria-hidden="true" />
                  </button>
                ))}
              </div>
            </section>
            <section aria-labelledby="media-tasks-heading">
              <h2 id="media-tasks-heading">Другие задачи</h2>
              <div className={styles.taskList}>
                {tasks.map(({ type, title, description, icon: Icon }) => (
                  <button
                    type="button"
                    className={styles.option}
                    key={type}
                    disabled={!canWrite}
                    onClick={(event) => selectTask(type, event.currentTarget)}
                  >
                    <Icon size={20} strokeWidth={1.7} aria-hidden="true" />
                    <span>
                      <strong>{title}</strong>
                      <small>{description}</small>
                    </span>
                    <ArrowRight size={15} aria-hidden="true" />
                  </button>
                ))}
              </div>
            </section>
            <AppLink className={styles.option} href="/check">
              <ScanText size={20} strokeWidth={1.7} aria-hidden="true" />
              <span>
                <strong>Проверить текст</strong>
                <small>Сверьте готовый текст с источниками</small>
              </span>
              <ArrowUpRight size={15} aria-hidden="true" />
            </AppLink>
          </div>
          {!ended && (
            <div hidden={section !== "tasks"}>
              {panel.kind === "brief" && (
                <MediaBrief
                  key={panel.resume?.runId ?? panel.type}
                  type={panel.type}
                  source={source}
                  authorized={authorized}
                  onActive={setRunActive}
                  resume={panel.resume}
                  workingMaterial={panel.working}
                  approvedBlock={panel.approved}
                  onRunId={(runId) =>
                    replaceAddress(
                      new URLSearchParams({
                        run: runId,
                        ...(source && {
                          source: source.card,
                          ...(source.version && { version: source.version }),
                        }),
                        ...(panel.approved && {
                          blockArticle: panel.approved.articleId,
                          blockVersion: panel.approved.revisionId,
                          block: panel.approved.chunkIds[0],
                        }),
                      }).toString()
                    )
                  }
                  onBack={(filled) => {
                    if (blockActiveRunNavigation()) return;
                    if (filled) setDiscard({ run: back });
                    else back();
                  }}
                  onManual={(material, sources) =>
                    makeDraft({ material, sources })
                  }
                  onGenerated={({ result, run }) =>
                    makeDraft({ material: result, run })
                  }
                />
              )}
              {panel.kind === "draft" && authorized && (
                <MediaDraft
                  key={panel.key}
                  seed={panel.seed}
                  requested={panel.requested}
                  canWrite={canWrite}
                  distributionAvailable={distributionAvailable}
                  onBack={() => guard(back)}
                  onSave={onSaved}
                  onDirty={setDirty}
                  onImprove={(draft) => {
                    if (draft.type !== "knowledge_candidate")
                      setPanel({
                        kind: "brief",
                        type: "explain",
                        working: {
                          draftId: draft.id,
                          revision: draft.revision,
                        },
                      });
                  }}
                />
              )}
            </div>
          )}
          {section === "history" && authorized && (
            <section className={styles.panel}>
              <h2 tabIndex={-1} ref={historyHeading}>
                История
              </h2>
              <p className={styles.note}>
                Откройте личный черновик, чтобы увидеть его редакции.
              </p>
              {drafts?.items.length ? (
                <ul className={styles.draftList}>
                  {drafts.items.map(
                    ({ id, type, title, revision }) =>
                      type !== "knowledge_candidate" && (
                        <li key={id}>
                          <AppLink
                            href={draftHref(id)}
                            onNavigate={(event) => {
                              event.preventDefault();
                              open(id);
                            }}
                          >
                            <span>
                              {mediaOption(type).badge} · редакция {revision}
                            </span>
                            <strong>{title || "Без названия"}</strong>
                          </AppLink>
                        </li>
                      )
                  )}
                </ul>
              ) : (
                <p className={styles.note}>У вас пока нет личных материалов.</p>
              )}
              <AppLink
                href="/editor?view=history"
                onNavigate={(event) => {
                  if (!dirty && !runActive && !resuming) return;
                  event.preventDefault();
                  guard(() => push("/editor?view=history"));
                }}
                className={styles.textLink}
              >
                <Files size={16} aria-hidden="true" /> История статей
              </AppLink>
            </section>
          )}
        </section>
        <DraftList
          authorized={authorized}
          drafts={drafts}
          error={error}
          onOpen={open}
          onRetry={() => setLoadCount((count) => count + 1)}
          onMore={() => void more()}
          onOpenArticles={() => guard(() => push("/editor?view=article"))}
        />
      </div>

      <Dialog
        open={Boolean(discard)}
        onOpenChange={(open) => {
          if (!open) setDiscard(undefined);
        }}
      >
        <DialogContent initialFocus={stayButton}>
          <DialogHeader>
            <DialogTitle>Перейти без сохранения?</DialogTitle>
            <DialogDescription>
              Изменения в открытом материале пропадут. Останьтесь в черновике,
              чтобы сохранить их.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              ref={stayButton}
              type="button"
              variant="outline"
              onClick={() => setDiscard(undefined)}
            >
              Остаться
            </Button>
            <Button
              type="button"
              onClick={() => {
                const next = discard;
                setDiscard(undefined);
                next?.run();
              }}
            >
              Перейти
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
