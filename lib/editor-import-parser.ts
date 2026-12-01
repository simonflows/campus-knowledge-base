import { createHash } from "node:crypto";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { ImportExcerpt, ImportExtract } from "./editor-import-types";
import { WorkspaceError } from "./editor-workspace-store";

export const importFileBytes = 5 * 1024 * 1024;
export const importMultipartBytes = importFileBytes + 8 * 1024;
const parserTimeMs = 8_000;
const formatMime = {
  txt: "text/plain",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
} as const;
type FileFormat = keyof typeof formatMime;
type WorkerOutput =
  | {
      result: {
        excerpts: ImportExcerpt[];
        pages?: number;
        characters: number;
        truncated: boolean;
      };
    }
  | {
      code:
        | "document_limit"
        | "scan_required"
        | "empty_document"
        | "invalid_document";
    };

const invalidFile = () =>
  new WorkspaceError(
    400,
    "invalid_document",
    "Файл повреждён, защищён паролем или имеет неверный формат."
  );
export const importFileTooLarge = () =>
  new WorkspaceError(
    413,
    "document_limit",
    "Файл должен быть до 5 МБ, 30 страниц и 60 000 символов. Разделите его на части."
  );

export async function extractImportDocument(
  name: string,
  mime: string,
  input: Uint8Array
): Promise<ImportExtract> {
  if (input.byteLength > importFileBytes) throw importFileTooLarge();
  if (!input.byteLength) throw invalidFile();
  const suffix = name.lastIndexOf(".");
  const extension = suffix > 0 ? name.slice(suffix + 1).toLowerCase() : "";
  if (!extension || !Object.hasOwn(formatMime, extension))
    throw new WorkspaceError(
      400,
      "unsupported_document",
      "Выберите файл TXT, DOCX или PDF с текстом."
    );
  const format = extension as FileFormat;
  if (
    mime &&
    mime !== "application/octet-stream" &&
    mime !== formatMime[format]
  )
    throw invalidFile();
  const signature = Buffer.from(input.subarray(0, 5));
  const pdf = signature.toString("ascii") === "%PDF-";
  const zip = signature.subarray(0, 4).equals(Buffer.from([80, 75, 3, 4]));
  if ((format === "pdf") !== pdf || (format === "docx") !== zip)
    throw invalidFile();
  const result = await new Promise<WorkerOutput>((resolve, reject) => {
    const worker = new Worker(
      join(process.cwd(), "lib", "editor-import-parser-worker.mjs"),
      {
        workerData: { format, input: Uint8Array.from(input) },
        execArgv: [],
        env: {},
        resourceLimits: {
          maxOldGenerationSizeMb: 96,
          maxYoungGenerationSizeMb: 24,
          stackSizeMb: 4,
        },
      }
    );
    const timer = setTimeout(() => {
      reject(
        new WorkspaceError(
          413,
          "parse_limit",
          "Файл слишком сложен для обработки. Разделите его на части."
        )
      );
      dispose();
    }, parserTimeMs);
    worker.once("error", () => reject(invalidFile()));
    worker.once("exit", () => reject(invalidFile()));
    worker.once("message", resolve);
    const dispose = () => {
      clearTimeout(timer);
      void worker.terminate().catch(() => undefined);
    };
    worker.once("message", dispose);
    worker.once("error", dispose);
    worker.once("exit", dispose);
    timer.unref();
  });
  if ("code" in result) {
    if (result.code === "document_limit") throw importFileTooLarge();
    if (result.code === "scan_required")
      throw new WorkspaceError(
        400,
        result.code,
        "В PDF нет текстового слоя. Загрузите текстовую версию документа."
      );
    if (result.code === "empty_document")
      throw new WorkspaceError(
        400,
        result.code,
        "Текст для импорта не найден."
      );
    throw invalidFile();
  }
  return {
    ...result.result,
    format,
    bytes: input.byteLength,
    sha256: createHash("sha256").update(input).digest("hex"),
  };
}
