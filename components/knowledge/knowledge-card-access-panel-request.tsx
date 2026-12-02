"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ChevronDown, MessageSquarePlus } from "lucide-react";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

const sourceUrl = z.url();
const requestSchema = z.object({
  message: z
    .string()
    .trim()
    .min(10, "Опишите правку хотя бы в 10 символах.")
    .max(1600, "Сократите текст до 1600 символов."),
  evidenceUrl: z
    .string()
    .trim()
    .max(350, "Сократите ссылку до 350 символов.")
    .refine(
      (value) =>
        !value ||
        (value.startsWith("https://") && sourceUrl.safeParse(value).success),
      "Укажите действительную HTTPS-ссылку."
    ),
});

type Props = {
  initialMessage?: string;
  busy: boolean;
  isSending: boolean;
  onSend: (message: string) => Promise<boolean>;
};

export function KnowledgeCardEditRequestForm({
  initialMessage,
  busy,
  isSending,
  onSend,
}: Props) {
  const formId = useId();
  const messageId = `${formId}-message`;
  const messageHintId = `${formId}-message-hint`;
  const sourceId = `${formId}-source`;
  const sourceErrorId = `${formId}-source-error`;
  const fromFactCheck = initialMessage !== undefined;
  const [open, setOpen] = useState(fromFactCheck);
  const [message, setMessage] = useState(initialMessage ?? "");
  const [evidenceUrl, setEvidenceUrl] = useState("");
  const [error, setError] = useState<{
    field: "message" | "evidenceUrl";
    message: string;
  } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const messageField = useRef<HTMLTextAreaElement>(null);
  const sourceField = useRef<HTMLInputElement>(null);
  const sourceDisclosure = useRef<HTMLDetailsElement>(null);
  const requestAnchor = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);

  useEffect(() => {
    if (fromFactCheck && window.location.hash === "#edit-request") {
      requestAnchor.current?.scrollIntoView({ block: "start" });
    }
  }, [fromFactCheck]);

  useEffect(() => {
    if (!restoreFocus.current) return;
    restoreFocus.current = false;
    (open ? messageField.current : trigger.current)?.focus();
  }, [open]);

  function toggleForm(next: boolean) {
    restoreFocus.current = true;
    setOpen(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const parsed = requestSchema.safeParse({ message, evidenceUrl });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue.path[0] === "evidenceUrl" ? "evidenceUrl" : "message";
      setError({ field, message: issue.message });
      if (field === "evidenceUrl") {
        if (sourceDisclosure.current) sourceDisclosure.current.open = true;
        sourceField.current?.focus();
      } else {
        messageField.current?.focus();
      }
      return;
    }

    const { message: text, evidenceUrl: url } = parsed.data;
    const sent = await onSend(url ? `${text}\nИсточник: ${url}` : text);
    if (!sent) return;
    setMessage("");
    setEvidenceUrl("");
    setError(null);
    if (sourceDisclosure.current) sourceDisclosure.current.open = false;
    toggleForm(false);
  }

  const messageError = error?.field === "message" ? error.message : null;
  const sourceError = error?.field === "evidenceUrl" ? error.message : null;

  return (
    <div id="edit-request" ref={requestAnchor} className="scroll-mt-24">
      {!open ? (
        <Button
          ref={trigger}
          type="button"
          size="sm"
          aria-expanded={false}
          aria-controls={formId}
          disabled={busy}
          className="min-h-10 gap-2"
          onClick={() => toggleForm(true)}
        >
          <MessageSquarePlus className="size-4" aria-hidden="true" />
          Предложить правку
        </Button>
      ) : null}
      <form
        id={formId}
        aria-label="Предложение правки"
        aria-busy={isSending}
        hidden={!open}
        noValidate
        className="max-w-2xl space-y-3"
        onSubmit={submit}
      >
        <div className="space-y-1.5">
          <label htmlFor={messageId} className="block text-sm font-medium">
            Что нужно исправить?
          </label>
          <Textarea
            ref={messageField}
            id={messageId}
            name="message"
            className="min-h-24"
            value={message}
            onChange={(event) => {
              setMessage(event.target.value);
              if (messageError) setError(null);
            }}
            placeholder="Например, уточните дату открытия лаборатории."
            aria-describedby={messageHintId}
            aria-invalid={Boolean(messageError)}
            required
            minLength={10}
            maxLength={1600}
            disabled={isSending}
          />
          <p
            id={messageHintId}
            className={
              messageError
                ? "text-sm text-destructive"
                : "text-xs text-muted-foreground"
            }
            role={messageError ? "alert" : undefined}
          >
            {messageError ?? "Обязательно · от 10 до 1600 символов"}
          </p>
        </div>
        <details ref={sourceDisclosure} className="group">
          <summary className="flex min-h-10 w-fit max-w-full cursor-pointer list-none items-center gap-2 rounded-sm text-sm font-medium underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <ChevronDown
              className="size-4 shrink-0 group-open:rotate-180"
              aria-hidden="true"
            />
            Источник (необязательно)
          </summary>
          <div className="space-y-1.5">
            <label htmlFor={sourceId} className="block text-sm font-medium">
              Ссылка на источник
            </label>
            <Input
              ref={sourceField}
              id={sourceId}
              name="evidenceUrl"
              type="url"
              value={evidenceUrl}
              onChange={(event) => {
                setEvidenceUrl(event.target.value);
                if (sourceError) setError(null);
              }}
              placeholder="https://…"
              maxLength={350}
              aria-invalid={Boolean(sourceError)}
              aria-describedby={sourceError ? sourceErrorId : undefined}
              disabled={isSending}
            />
            {sourceError ? (
              <p
                id={sourceErrorId}
                className="text-sm text-destructive"
                role="alert"
              >
                {sourceError}
              </p>
            ) : null}
          </div>
        </details>
        <p className="text-xs text-muted-foreground">
          Запрос получит владелец карточки или координатор.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" type="submit" className="min-h-10" disabled={busy}>
            {isSending ? "Отправляем…" : "Отправить запрос"}
          </Button>
          <Button
            size="sm"
            type="button"
            variant="ghost"
            className="min-h-10"
            disabled={isSending}
            onClick={() => toggleForm(false)}
          >
            Свернуть форму
          </Button>
        </div>
      </form>
    </div>
  );
}
