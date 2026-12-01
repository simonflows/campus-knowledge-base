"use client";

import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import type { CardOwnerCandidate, SessionUser } from "@/lib/auth";
import type { CardTypeWithStats, KnowledgeCard } from "@/lib/knowledge";
import { editRequestCreateSchema } from "@/lib/validation/access";
import type { KnowledgeCardInput } from "@/lib/validation/knowledge";
import { KnowledgeCardForm } from "./knowledge-card-form";
import {
  importRequest,
  labelLocator,
  requestKey,
  type HandoffReceipt,
  type SavedImport,
} from "./import-view";

export type ImportHandoffContext = {
  user: SessionUser;
  cards: KnowledgeCard[];
  customTypes: CardTypeWithStats[];
  ownerCandidates: CardOwnerCandidate[];
};

export function ImportHandoff({
  draft,
  user,
  cards,
  customTypes,
  ownerCandidates,
  previousReceipt,
}: ImportHandoffContext & {
  draft: SavedImport;
  previousReceipt?: HandoffReceipt;
}) {
  const [active, setActive] = useState(false);
  const [allow, setAllow] = useState(false);
  const [receipt, setReceipt] = useState(previousReceipt);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const keys = useRef<{ payload: string; key: string } | null>(null);
  const target = draft.data.match;

  async function send(
    input:
      | { action: "create"; card: KnowledgeCardInput }
      | {
          action: "request_edit";
          target: NonNullable<typeof target>;
          message: string;
        }
  ) {
    const payload = JSON.stringify(input);
    if (!keys.current || keys.current.payload !== payload)
      keys.current = { payload, key: requestKey() };
    const result = await importRequest<HandoffReceipt>(
      "/api/knowledge/import/handoff",
      "POST",
      {
        ...input,
        draftId: draft.id,
        revision: draft.revision,
        shareBasis: allow,
        idempotencyKey: keys.current.key,
      }
    );
    setReceipt(result);
  }

  async function requestEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = editRequestCreateSchema.safeParse({ message });
    if (!target || !parsed.success) {
      setError("Опишите правку хотя бы в десяти символах.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await send({
        action: "request_edit",
        target,
        message: parsed.data.message,
      });
    } catch (issue) {
      setError(
        issue instanceof Error ? issue.message : "Не удалось передать запрос."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="grid gap-4">
      <Card>
        <CardHeader>
          <CardTitle>{draft.data.title}</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4">
          <p className="text-sm text-muted-foreground" role="status">
            {receipt
              ? receipt.action === "create"
                ? "Карточка передана на согласование."
                : "Запрос на правку передан ответственным."
              : "Личный кандидат сохранён."}
          </p>
          <div className="flex flex-wrap gap-3">
            {!receipt && !active && (
              <Button onClick={() => setActive(true)}>
                {target
                  ? "Подготовить запрос на правку"
                  : "Подготовить передачу на согласование"}
              </Button>
            )}
            {receipt && (
              <Button
                variant="outline"
                nativeButton={false}
                render={
                  <Link
                    href={
                      "/knowledge?card=" + encodeURIComponent(receipt.cardId)
                    }
                  />
                }
              >
                Открыть карточку
              </Button>
            )}
            <Button
              variant="outline"
              nativeButton={false}
              render={
                <Link href={"/editor?draft=" + encodeURIComponent(draft.id)} />
              }
            >
              Открыть личный материал
            </Button>
            {!receipt && active && (
              <Button
                variant="outline"
                onClick={() => {
                  setActive(false);
                  setAllow(false);
                }}
              >
                Отменить передачу
              </Button>
            )}
          </div>
          {!receipt && active && (
            <>
              <ul className="grid gap-2 text-sm text-muted-foreground">
                {[
                  ...new Map(
                    draft.data.fields.map((field) => [field.excerptId, field])
                  ).values(),
                ].map(({ excerptId, quote, locator }) => (
                  <li key={excerptId}>
                    {labelLocator(locator)} · «{quote}»
                  </li>
                ))}
              </ul>
              <Field orientation="horizontal">
                <input
                  id={"allow-" + draft.id}
                  type="checkbox"
                  className="mt-1 accent-primary"
                  checked={allow}
                  onChange={(event) => setAllow(event.target.checked)}
                />
                <div className="grid gap-1">
                  <FieldLabel htmlFor={"allow-" + draft.id}>
                    Ответственные могут видеть выбранные выдержки
                  </FieldLabel>
                  <FieldDescription>
                    Проверьте, что выдержки разрешено передавать на
                    согласование. Передаются только выдержки и заполненные поля.
                  </FieldDescription>
                </div>
              </Field>
            </>
          )}
          {!receipt && active && allow && target && (
            <form className="grid gap-3" onSubmit={requestEdit}>
              <Field>
                <FieldLabel htmlFor={"edit-" + draft.id}>
                  Что нужно изменить
                </FieldLabel>
                <Textarea
                  id={"edit-" + draft.id}
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  minLength={10}
                  maxLength={1000}
                  required
                  rows={5}
                />
              </Field>
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              <div>
                <Button disabled={saving} type="submit">
                  {saving ? "Передаём…" : "Отправить запрос на правку"}
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
      {!receipt && active && allow && !target && (
        <KnowledgeCardForm
          cards={cards}
          customTypes={customTypes}
          dbAvailable
          currentUser={user}
          ownerCandidates={ownerCandidates}
          defaultFolderId={draft.data.folderId}
          onCreated={() => undefined}
          onCancel={() => {
            setActive(false);
            setAllow(false);
          }}
          importHandoff={{
            candidate: draft.data,
            submit: async (card) => send({ action: "create", card }),
          }}
        />
      )}
    </section>
  );
}
