import { z } from "zod";
import {
  importFileBytes,
  importFileTooLarge,
  importMultipartBytes,
} from "./editor-import-parser";
import { WorkspaceError } from "./editor-workspace-store";

const multipartMetadata = z.strictObject({
  file: z.instanceof(File),
  dataClass: z.enum(["shareable", "restricted"]),
});
const invalidBody = () =>
  new WorkspaceError(
    400,
    "invalid_body",
    "Выберите файл и укажите класс данных."
  );

export async function readImportMultipart(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
  if (
    !/^multipart\/form-data;\s*boundary=(?:"[\w'()+,./:=?-]{1,70}"|[\w'()+,./:=?-]{1,70})$/iu.test(
      contentType
    ) ||
    (request.headers.has("content-encoding") &&
      request.headers.get("content-encoding") !== "identity")
  )
    throw invalidBody();
  if (Number(request.headers.get("content-length")) > importMultipartBytes)
    throw importFileTooLarge();
  const reader = request.body?.getReader();
  if (!reader) throw invalidBody();
  let length = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > importMultipartBytes) {
        void reader.cancel().catch(() => undefined);
        throw importFileTooLarge();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = Uint8Array.from(Buffer.concat(chunks, length));
  const data = await new Response(body, {
    headers: { "content-type": contentType },
  })
    .formData()
    .catch(() => null);
  if (!data || [...data].length !== 2) throw invalidBody();
  const parsed = multipartMetadata.safeParse(Object.fromEntries(data));
  if (!parsed.success) throw invalidBody();
  const { file, dataClass } = parsed.data;
  if (file.size > importFileBytes) throw importFileTooLarge();
  return {
    dataClass,
    file: {
      name: file.name,
      type: file.type,
      bytes: new Uint8Array(await file.arrayBuffer()),
    },
  };
}
