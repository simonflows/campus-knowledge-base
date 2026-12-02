"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  FilePenLine,
  ScanText,
} from "lucide-react";
import {
  AppLink,
  useWorkspaceNavigation,
} from "@/components/navigation/workspace-navigation";
import { useWorkspaceRequest } from "@/components/demo/workspace-transport";
import { useWorkspaceViewMotion } from "@/components/motion/use-workspace-view-motion";
import { WorkspaceMasthead } from "@/components/workspace-masthead";
import { Button } from "@/components/ui/button";
import { EditorDiscardDialog } from "./editor-discard-dialog";
import { MediaLoading } from "./media-loading";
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
import { useEditorLeaveGuard } from "./use-editor-leave-guard";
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

function focusDraftsHeading(heading: HTMLHeadingElement | null) {
  if (!heading) return;
  const { top, bottom } = heading.getBoundingClientRect();
  const header = document.querySelector("header.campus-header");
  if (
    top < (header?.getBoundingClientRect().bottom ?? 0) ||
    bottom > window.innerHeight
  ) {
    heading.scrollIntoView({ block: "center", behavior: "instant" });
  }
  heading.focus({ preventScroll: true });
}

function MediaPanel({ view, children }: { view: string; children: ReactNode }) {
  const layout = useRef<HTMLElement>(null);
  const content = useRef<HTMLDivElement>(null);
  useWorkspaceViewMotion(content, view, layout);

  return (
    <section ref={layout} className={styles.primary} aria-label="Рабочее место редактора">
      <div ref={content} className={styles.view}>{children}</div>
    </section>
  );
}

function DraftList({
  drafts,
  error,
  authorized,
  onOpen,
  onRetry,
  onMore,
  onOpenArticles,
  onOpenHistory,
  heading,
}: {
  drafts?: List;
  error?: string;
  authorized: boolean;
  onOpen: (id: string) => void;
  onRetry: () => void;
  onMore: () => void;
  onOpenArticles: () => void;
  onOpenHistory: () => void;
  heading: RefObject<HTMLHeadingElement | null>;
}) {
  return (
    <section
      className={`${styles.panel} ${styles.section}`}
      id="media-drafts"
      aria-labelledby="media-drafts-title"
    >
      <h2 id="media-drafts-title" tabIndex={-1} ref={heading}>
        Черновики
      </h2>
      {!authorized ? (
        <>
          <p className={styles.note}>Войдите, чтобы сохранить свой черновик</p>
          <AppLink className={styles.textLink} href="/login">
            Войти <ArrowRight size={16} aria-hidden="true" />
          </AppLink>
        </>
      ) : error ? (
        <>
          <p className={styles.note} role="status">
            {error}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            Обновить список
          </Button>
        </>
      ) : drafts ? (
        <>
          {!drafts.items.length ? (
            <p className={styles.note}>У вас пока нет личных материалов</p>
          ) : (
            <ul className={styles.draftList}>
              {drafts.items.map(
                ({ id, type, title, revision }) =>
                  type !== "knowledge_candidate" && (
                    <li key={id}>
                      <AppLink
                        href={draftHref(id)}
                        data-editor-managed-link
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
      ) : null}
      <MediaLoading
        pending={authorized && !error && !drafts}
        label="Загружаем черновики"
        className="my-3 h-16 w-full"
      />
      {authorized && (
        <div className={styles.links}>
          <AppLink
            className={styles.textLink}
            href="/editor?view=article"
            data-editor-managed-link
            onNavigate={(event) => {
              event.preventDefault();
              onOpenArticles();
            }}
          >
            Черновики статей <ArrowUpRight size={16} aria-hidden="true" />
          </AppLink>
          <AppLink
            className={styles.textLink}
            href="/editor?view=history"
            data-editor-managed-link
            onNavigate={(event) => {
              event.preventDefault();
              onOpenHistory();
            }}
          >
            История статей <ArrowUpRight size={16} aria-hidden="true" />
          </AppLink>
        </div>
      )}
    </section>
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
  const [section, setSection] = useState<"tasks" | "drafts">("tasks");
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
  const draftsHeading = useRef<HTMLHeadingElement>(null);
  const revealDraftsHeading = useRef(false);
  const visibleView =
    section === "drafts"
      ? "drafts"
      : resuming
        ? "resume"
        : panel.kind === "brief"
          ? `brief:${panel.type}`
          : panel.kind === "draft"
            ? `draft:${panel.key}`
            : "choose";
  const draftCounter = useRef(0);
  const initiator = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (section !== "drafts" || !revealDraftsHeading.current) return;
    revealDraftsHeading.current = false;
    focusDraftsHeading(draftsHeading.current);
  }, [section]);

  useEffect(() => {
    const showDraftsFromLink = () => {
      if (window.location.hash === "#media-drafts") setSection("drafts");
    };
    const frame = requestAnimationFrame(showDraftsFromLink);
    window.addEventListener("hashchange", showDraftsFromLink);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", showDraftsFromLink);
    };
  }, []);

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
  useEditorLeaveGuard(dirty, guard);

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
      setDirty(false);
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
  const showDraft = (id: string) => {
    replaceAddress(new URLSearchParams({ draft: id }).toString());
    setPanel({
      kind: "draft",
      requested: { id },
      key: ++draftCounter.current,
    });
    setSection("tasks");
    setDirty(false);
  };
  const open = (id: string) => guard(() => showDraft(id));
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
  const showDrafts = () => {
    if (section === "drafts") {
      focusDraftsHeading(draftsHeading.current);
      return;
    }
    revealDraftsHeading.current = true;
    setSection("drafts");
  };

  return (
    <div className={`atlas-wrap campus-workspace ${styles.workspace}`}>
      <WorkspaceMasthead
        id="editor-page-title"
        icon={FilePenLine}
        title="Редактор"
        description="Создайте материал с нуля или опирайтесь на справочник кампуса."
      />
      <nav className={styles.nav} aria-label="Разделы редактора">
        <Button
          variant={section === "tasks" ? "secondary" : "ghost"}
          type="button"
          aria-pressed={section === "tasks"}
          onClick={() => setSection("tasks")}
        >
          {panel.kind === "choose" ? "Новый материал" : "Текущий материал"}
        </Button>
        <Button
          type="button"
          variant={section === "drafts" ? "secondary" : "ghost"}
          aria-pressed={section === "drafts"}
          onClick={showDrafts}
        >
          Черновики
        </Button>
        <AppLink
          href="/editor?view=library"
          data-editor-managed-link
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

      <MediaPanel view={visibleView}>
        <MediaLoading
          pending={!ended && resuming}
          label="Открываем запуск"
          className="mb-3 h-12 w-full"
        />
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
          className={`${styles.panel} ${styles.chooser} ${styles.section}`}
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
          <details className={styles.disclosure}>
            <summary>
              <span>Другие форматы</span>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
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
          </details>
          <AppLink className={styles.textLink} href="/check">
            <ScanText size={16} strokeWidth={1.7} aria-hidden="true" />
            Проверка фактов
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
                onDirty={setDirty}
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
                  const working = panel.working;
                  const backToMaterial = working
                    ? () => showDraft(working.draftId)
                    : back;
                  if (filled) setDiscard({ run: backToMaterial });
                  else backToMaterial();
                }}
                onManual={(material, sources, notes) =>
                  makeDraft({ material, sources, notes })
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
        {section === "drafts" && (
          <DraftList
            authorized={authorized}
            drafts={drafts}
            error={error}
            heading={draftsHeading}
            onOpen={open}
            onRetry={() => setLoadCount((count) => count + 1)}
            onMore={() => void more()}
            onOpenArticles={() => guard(() => push("/editor?view=article"))}
            onOpenHistory={() => guard(() => push("/editor?view=history"))}
          />
        )}
      </MediaPanel>

      <EditorDiscardDialog
        pending={discard}
        onClose={() => setDiscard(undefined)}
      />
    </div>
  );
}
