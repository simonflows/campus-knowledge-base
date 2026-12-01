"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { knowledgeCandidateSchema } from "@/lib/validation/editor-workspace";
import type {
  ImportCandidatePreview,
  ImportPreview,
} from "@/lib/editor-import-types";
import {
  importRequest,
  labelLocator,
  placementKey,
  requestKey,
  type ImportModelSuggestion,
  type SavedImport,
} from "./import-view";

const chooseClass =
  "w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-ring";

export function ImportCandidate({
  proposal,
  preview,
  suggestion,
  onSaved,
  existing,
}: {
  proposal: ImportCandidatePreview;
  preview: ImportPreview;
  suggestion?: ImportModelSuggestion;
  onSaved: (item: SavedImport) => void;
  existing?: SavedImport;
}) {
  const [title, setTitle] = useState(
    existing?.data.title ?? proposal.data.title
  );
  const [placement, setPlacement] = useState(
    existing
      ? placementKey(existing.data)
      : proposal.requiresPlacement
        ? ""
        : placementKey(proposal.data)
  );
  const [match, setMatch] = useState(existing?.data.match?.cardId ?? "");
  const [excerptId, setExcerptId] = useState(
    (existing?.data ?? proposal.data).fields.find(
      ({ path }) => path === "referenceDescription"
    )?.excerptId ?? ""
  );
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const formId = useId();
  const idempotency = useRef<{ key: string; data: string } | null>(null);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const selection = preview.placements.find(
      (item) => placementKey(item) === placement
    );
    if (!selection || !title.trim()) {
      setError("Укажите название, тип и папку.");
      return;
    }
    const basis = preview.excerpts.find(({ id }) => id === excerptId);
    const original = existing?.data ?? proposal.data;
    const fields = original.fields.filter(
      ({ path }) => path !== "referenceDescription"
    );
    if (basis)
      fields.push({
        path: "referenceDescription",
        value: basis.quote,
        quote: basis.quote,
        locator: basis.locator,
        excerptId: basis.id,
      });
    const chosen = proposal.matches.find(
      ({ cardId, canRequest }) => canRequest && cardId === match
    );
    const parsed = knowledgeCandidateSchema.safeParse({
      ...original,
      title,
      cardType: selection.cardType,
      folderId: selection.folderId,
      fields,
      match: chosen
        ? { cardId: chosen.cardId, versionId: chosen.versionId }
        : undefined,
    });
    if (!parsed.success) {
      setError("Проверьте выбранные поля и выдержки.");
      return;
    }
    const fingerprint = JSON.stringify(parsed.data);
    if (!idempotency.current || idempotency.current.data !== fingerprint)
      idempotency.current = { data: fingerprint, key: requestKey() };
    const idempotencyKey = idempotency.current.key;
    setError("");
    setWorking(true);
    try {
      const { id, revision } = existing
        ? await importRequest<SavedImport>(
            "/api/editor/private-drafts/" + existing.id,
            "PATCH",
            {
              revision: existing.revision,
              data: parsed.data,
              previewId: preview.id,
              idempotencyKey,
            }
          )
        : await importRequest<SavedImport>(
            "/api/editor/private-drafts",
            "POST",
            {
              type: "knowledge_candidate",
              data: parsed.data,
              idempotencyKey,
              previewId: preview.id,
            }
          );
      onSaved({ id, revision, data: parsed.data });
    } catch (issue) {
      setError(
        issue instanceof Error
          ? issue.message
          : "Не удалось сохранить кандидата."
      );
    } finally {
      setWorking(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {proposal.data.title}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form className="grid gap-4" onSubmit={save}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={formId + "-title"}>
                Название кандидата
              </FieldLabel>
              <Input
                required
                maxLength={200}
                id={formId + "-title"}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
              {(existing?.data ?? proposal.data).fields[0] && (
                <FieldDescription>
                  {labelLocator(
                    (existing?.data ?? proposal.data).fields[0].locator
                  )}{" "}
                  · «{(existing?.data ?? proposal.data).fields[0].quote}»
                </FieldDescription>
              )}
            </Field>
            <Field>
              <FieldLabel htmlFor={formId + "-place"}>Тип и папка</FieldLabel>
              <select
                className={chooseClass}
                required
                id={formId + "-place"}
                value={placement}
                onChange={(event) => setPlacement(event.target.value)}
              >
                <option value="">Выберите раздел базы знаний</option>
                {preview.placements.map((item) => (
                  <option key={placementKey(item)} value={placementKey(item)}>
                    {item.label}
                  </option>
                ))}
              </select>
              {suggestion?.status === "suggested" && (
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setPlacement(placementKey(suggestion.placement))
                    }
                  >
                    Выбрать вариант Яндекса
                  </Button>
                </div>
              )}
            </Field>
            <Field>
              <FieldLabel htmlFor={formId + "-quote"}>
                Выдержка для описания
              </FieldLabel>
              <select
                className={chooseClass}
                id={formId + "-quote"}
                value={excerptId}
                onChange={(event) => setExcerptId(event.target.value)}
              >
                <option value="">Оставить описание для сверки</option>
                {preview.excerpts.map(({ id, quote, locator }) => (
                  <option key={id} value={id}>
                    {labelLocator(locator)} · {quote.slice(0, 100)}
                  </option>
                ))}
              </select>
              {excerptId && (
                <FieldDescription className="whitespace-pre-wrap break-words">
                  {preview.excerpts.find(({ id }) => id === excerptId)?.quote}
                </FieldDescription>
              )}
            </Field>
            {!!proposal.matches.length && (
              <Field>
                <FieldLabel htmlFor={formId + "-match"}>
                  Похожие карточки
                </FieldLabel>
                <select
                  className={chooseClass}
                  id={formId + "-match"}
                  value={match}
                  onChange={(event) => setMatch(event.target.value)}
                >
                  <option value="">Подготовить новую карточку</option>
                  {proposal.matches.map(({ title, cardId, canRequest }) => (
                    <option key={cardId} value={cardId} disabled={!canRequest}>
                      {title}
                      {canRequest ? "" : " · запрос правки недоступен"}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </FieldGroup>
          <ul className="grid gap-1 text-sm text-muted-foreground">
            {proposal.data.gaps.map((gap) => (
              <li key={gap}>{gap}</li>
            ))}
          </ul>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div>
            <Button disabled={working} type="submit">
              {working
                ? "Сохраняем…"
                : existing
                  ? "Сохранить новую редакцию"
                  : "Сохранить личного кандидата"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
