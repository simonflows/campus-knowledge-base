import type { useWorkspaceRequest } from "@/components/demo/workspace-transport";

type Request = ReturnType<typeof useWorkspaceRequest>;

export class MediaRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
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
      typeof body?.errorCode === "string" ? body.errorCode : undefined
    );
  }
  return body as T;
}

type Operation = { payload: string; key: string };
export type OperationKeys = Map<string, Operation>;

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
