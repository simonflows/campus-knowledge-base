"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { FileText, Upload } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { ImportDataClass, ImportPreview } from "@/lib/editor-import-types";
import { ImportCandidate } from "./import-candidate";
import { ImportHandoff, type ImportHandoffContext } from "./import-handoff";
import {
  importRequest,
  labelLocator,
  requestKey,
  type HandoffReceipt,
  type ImportModelSuggestion,
  type SavedImport,
} from "./import-view";

export function ImportWorkspace({
  modelAvailable,
  draft,
  previousReceipt,
  missingDraft,
  ...context
}: ImportHandoffContext & {
  modelAvailable: boolean;
  draft?: SavedImport;
  previousReceipt?: HandoffReceipt;
  missingDraft: boolean;
}) {
  const [dataClass, setDataClass] = useState<ImportDataClass>("restricted");
  const [preview, setPreview] = useState<ImportPreview>();
  const [saved, setSaved] = useState<Record<number, SavedImport>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [suggestion, setSuggestion] = useState<ImportModelSuggestion>();
  const [uploading, setUploading] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [error, setError] = useState("");
  const [revising, setRevising] = useState(false);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get("file");
    if (!(file instanceof File) || !file.size) {
      setError("Выберите файл для импорта.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError("Файл больше 5 МБ. Разделите его на части.");
      return;
    }
    setUploading(true);
    setError("");
    try {
      const next = await importRequest<ImportPreview>(
        "/api/knowledge/import",
        "POST",
        form
      );
      setSaved({});
      setSelected([]);
      setSuggestion(undefined);
      setPreview(next);
    } catch (issue) {
      setError(
        issue instanceof Error ? issue.message : "Не удалось открыть файл."
      );
    } finally {
      setUploading(false);
    }
  }

  async function suggest() {
    if (!preview || !selected.length) return;
    setRequesting(true);
    setError("");
    try {
      setSuggestion(
        await importRequest<ImportModelSuggestion>(
          "/api/knowledge/import/suggest",
          "POST",
          {
            previewId: preview.id,
            excerptIds: selected,
            allowModel: true,
            idempotencyKey: requestKey(),
          }
        )
      );
    } catch (issue) {
      setError(
        issue instanceof Error
          ? issue.message
          : "Предложение Яндекса недоступно. Выберите папку вручную."
      );
    } finally {
      setRequesting(false);
    }
  }

  const showUpload = !draft || revising;
  const activeDraft = saved[0] ?? draft;
  const usableRevision = !draft || preview?.sha256 === draft.data.sha256;
  const reviseIndex =
    draft && preview
      ? Math.max(
          0,
          preview.candidates.findIndex(
            ({ data }) =>
              data.fields[0]?.excerptId === draft.data.fields[0]?.excerptId
          )
        )
      : 0;
  return (
    <main className="atlas-wrap mx-auto grid w-full max-w-5xl gap-6 py-8 sm:py-12">
      <header className="grid gap-3">
        <Link
          href="/knowledge"
          className="w-fit text-sm text-muted-foreground underline underline-offset-4"
        >
          База знаний
        </Link>
        <h1 className="font-heading text-3xl font-semibold sm:text-4xl">
          Импорт из файла
        </h1>
        <p className="max-w-2xl text-muted-foreground">
          Извлеките выдержки, проверьте тип и папку, сохраните личного
          кандидата.
        </p>
      </header>
      {missingDraft && (
        <p role="alert">
          Личный кандидат недоступен. Вы можете загрузить новый файл.
        </p>
      )}
      {draft && activeDraft && (
        <div className="grid gap-3">
          <ImportHandoff
            key={activeDraft.id + ":" + activeDraft.revision}
            draft={activeDraft}
            {...context}
            previousReceipt={
              activeDraft.revision === draft.revision
                ? previousReceipt
                : undefined
            }
          />
          {!revising && (
            <Button
              className="w-fit"
              variant="outline"
              onClick={() => setRevising(true)}
            >
              Загрузить исходный файл для новой редакции
            </Button>
          )}
        </div>
      )}
      {showUpload && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Upload className="size-4" aria-hidden /> Загрузка документа
            </CardTitle>
            <CardDescription>
              TXT в UTF-8, DOCX или PDF с текстом. До 5 МБ, 30 страниц и 60 000
              символов.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form className="grid gap-4" onSubmit={upload}>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="import-file">Файл</FieldLabel>
                  <Input
                    type="file"
                    id="import-file"
                    name="file"
                    accept=".txt,.docx,.pdf"
                    required
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="data-class">Класс данных</FieldLabel>
                  <select
                    id="data-class"
                    name="dataClass"
                    value={dataClass}
                    onChange={(event) =>
                      setDataClass(
                        event.target.value === "shareable"
                          ? "shareable"
                          : "restricted"
                      )
                    }
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-ring"
                  >
                    <option value="restricted">
                      Закрытые данные · только локальный предпросмотр
                    </option>
                    <option value="shareable">
                      Разрешено сохранить выдержки в личных материалах
                    </option>
                  </select>
                  <FieldDescription>
                    Для персональных и закрытых служебных данных используйте
                    локальный предпросмотр.
                  </FieldDescription>
                </Field>
              </FieldGroup>
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              <div>
                <Button type="submit" disabled={uploading || requesting}>
                  {uploading ? "Извлекаем текст…" : "Показать выдержки"}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}
      {preview && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileText className="size-4" aria-hidden /> Выдержки из документа
            </CardTitle>
            <CardDescription>
              {preview.excerpts.length} выдержек ·{" "}
              {preview.characters.toLocaleString("ru-RU")} символов
              {preview.pages ? " · Страниц: " + preview.pages : ""}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            {preview.repeated && (
              <p role="status" className="text-sm">
                Этот файл уже загружен в вашем аккаунте.
              </p>
            )}
            {preview.truncated && (
              <p className="text-sm text-muted-foreground">
                Предпросмотр показывает первые 24 выдержки. Для остальных
                разделите документ на части.
              </p>
            )}
            {preview.dataClass === "restricted" && (
              <p className="text-sm">
                Закрытые выдержки доступны до закрытия страницы.
              </p>
            )}
            <details className="text-sm">
              <summary className="cursor-pointer">
                Отпечаток файла SHA-256
              </summary>
              <p className="break-all font-mono">{preview.sha256}</p>
            </details>
            {preview.dataClass === "shareable" && modelAvailable && (
              <p className="text-sm text-muted-foreground">
                Для предложения папки Яндексом выберите до четырёх разрешённых
                выдержек без персональных и закрытых сведений.
              </p>
            )}
            <ul className="grid max-h-96 gap-3 overflow-y-auto rounded-md border p-3">
              {preview.excerpts.map(({ id, locator, quote }) => (
                <li key={id} className="grid gap-1">
                  {preview.dataClass === "shareable" && modelAvailable ? (
                    <label className="flex items-start gap-2">
                      <input
                        aria-label={
                          "Передать в Яндекс · " + labelLocator(locator)
                        }
                        type="checkbox"
                        className="mt-1 accent-primary"
                        disabled={
                          requesting ||
                          (!selected.includes(id) && selected.length >= 4)
                        }
                        checked={selected.includes(id)}
                        onChange={(event) =>
                          setSelected((value) =>
                            event.target.checked
                              ? [...value, id]
                              : value.filter((item) => item !== id)
                          )
                        }
                      />
                      <span className="text-xs font-medium text-muted-foreground">
                        {labelLocator(locator)}
                      </span>
                    </label>
                  ) : (
                    <span className="text-xs font-medium text-muted-foreground">
                      {labelLocator(locator)}
                    </span>
                  )}
                  <blockquote className="whitespace-pre-wrap break-words text-sm">
                    {quote}
                  </blockquote>
                </li>
              ))}
            </ul>
            {preview.dataClass === "shareable" && modelAvailable && (
              <div>
                <Button
                  onClick={suggest}
                  variant="outline"
                  disabled={!selected.length || requesting}
                >
                  {requesting
                    ? "Проверяем вариант…"
                    : "Передать выбранное в Яндекс и предложить папку"}
                </Button>
              </div>
            )}
            {suggestion && (
              <p role="status" className="text-sm">
                {suggestion.status === "manual"
                  ? "Предложение Яндекса недоступно. Можно выбрать папку вручную."
                  : "Предложение Яндекса · " +
                    suggestion.placement.label +
                    ". Сверьте его с выдержками."}
              </p>
            )}
          </CardContent>
        </Card>
      )}
      {preview?.dataClass === "shareable" && !usableRevision && (
        <p role="status">
          Для обновления кандидата загрузите тот же исходный файл.
        </p>
      )}
      {preview?.dataClass === "shareable" &&
        usableRevision &&
        preview.candidates.map((proposal, index) => {
          if (draft && index !== reviseIndex) return null;
          const item = saved[draft ? 0 : index];
          if (item && draft) return null;
          if (item)
            return (
              <ImportHandoff
                key={item.id + ":" + item.revision}
                draft={item}
                {...context}
              />
            );
          return (
            <ImportCandidate
              key={preview.id + ":" + index}
              proposal={proposal}
              preview={preview}
              suggestion={suggestion}
              existing={draft}
              onSaved={(result) =>
                setSaved((all) => ({ ...all, [draft ? 0 : index]: result }))
              }
            />
          );
        })}
    </main>
  );
}
