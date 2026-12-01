import type { ImportExcerpt, ImportPlacement } from "@/lib/editor-import-types";
import type { KnowledgeCandidate } from "@/lib/validation/editor-workspace";

export type SavedImport = {
  id: string;
  revision: number;
  data: KnowledgeCandidate;
};
export type HandoffReceipt =
  | { action: "create"; cardId: string; status: "pending" }
  | { action: "request_edit"; cardId: string; editRequestId: string };
export type ImportModelSuggestion =
  | { status: "suggested"; placement: ImportPlacement; excerptId: string }
  | { status: "manual" };

export const requestKey = () => window.crypto.randomUUID();
export const placementKey = ({
  cardType,
  folderId,
}: ImportPlacement | KnowledgeCandidate) => cardType + "|" + folderId;

export function labelLocator({
  type,
  index,
  row,
  column,
}: ImportExcerpt["locator"]) {
  switch (type) {
    case "line":
      return "Строка " + index;
    case "paragraph":
      return "Абзац " + index;
    case "page":
      return "Страница " + index;
    case "cell":
      return "Таблица " + index + ", строка " + row + ", столбец " + column;
  }
}

export async function importRequest<T>(
  path: string,
  method: "POST" | "PATCH",
  body: FormData | unknown
): Promise<T> {
  const multipart = body instanceof FormData;
  const response = await fetch(path, {
    method,
    cache: "no-store",
    ...(multipart
      ? { body }
      : {
          body: JSON.stringify(body),
          headers: { "Content-Type": "application/json" },
        }),
  });
  const value = await response.json().catch(() => null);
  if (!response.ok || !value)
    throw new Error(value?.error || "Возникла ошибка. Повторите действие.");
  return value as T;
}
