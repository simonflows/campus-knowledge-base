import type { useWorkspaceRequest } from "@/components/demo/workspace-transport";
import type { EditorRunDto } from "@/lib/editor-workspace-types";

type Request = ReturnType<typeof useWorkspaceRequest>;

export class MediaRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly activeRunId?: string
  ) {
    super(message);
  }
}

export async function mediaRequest<T>(
  request: Request,
  path: string,
  init?: RequestInit
): Promise<T> {
  const response = await request(path, { cache: "no-store", ...init });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    throw new MediaRequestError(
      typeof body?.error === "string"
        ? body.error
        : "Сервис редактора временно недоступен",
      response.status,
      typeof body?.errorCode === "string" ? body.errorCode : undefined,
      body?.errorCode === "run_active" &&
        typeof body.activeRunId === "string" &&
        /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/iu.test(body.activeRunId)
        ? body.activeRunId
        : undefined
    );
  }
  return body as T;
}

type Operation = { payload: string; key: string };
export type OperationKeys = Map<string, Operation>;

export function mediaRunCanRetry(
  run: Pick<EditorRunDto, "state" | "errorCode"> | undefined,
  previousForm: string | undefined,
  currentForm: string
) {
  return Boolean(
    run &&
    (run.state === "failed" || run.state === "needs_input") &&
    run.errorCode !== "sources_changed" &&
    previousForm === currentForm
  );
}

const temporaryRunErrors = new Set([
  "model_unavailable",
  "model_busy",
  "model_interrupted",
  "step_expired",
  "step_interrupted",
]);
export function mediaRunCanRetryOriginal(
  run: Pick<EditorRunDto, "state" | "errorCode"> | undefined,
  restored: boolean,
  formEdited: boolean
) {
  return Boolean(
    restored &&
    !formEdited &&
    run?.state === "failed" &&
    run.errorCode &&
    temporaryRunErrors.has(run.errorCode)
  );
}

export async function mediaMutation<T>(
  request: Request,
  keys: OperationKeys,
  path: string,
  payload: object,
  method = "POST"
): Promise<T> {
  const serialized = JSON.stringify(payload);
  const previous = keys.get(path);
  const key =
    previous?.payload === serialized
      ? previous.key
      : globalThis.crypto.randomUUID();
  keys.set(path, { payload: serialized, key });
  const result = await mediaRequest<T>(request, path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, idempotencyKey: key }),
  });
  if (keys.get(path)?.key === key) keys.delete(path);
  return result;
}
