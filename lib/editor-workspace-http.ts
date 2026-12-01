import type { z } from "zod";
import { readRouteSession } from "./account-route-session";
import type { SessionUser } from "./auth";
import { verifySameOrigin } from "./auth-server";
import { getStorageMode } from "./db";
import { JsonBodyError, readBoundedJson } from "./http-json";
import { WorkspaceError } from "./editor-workspace-store";

const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
};
const isWorkspaceMutation = (request: Request) =>
  !["GET", "HEAD"].includes(request.method);
export const editorWorkspaceWriteEnabled = () =>
  process.env.CAMPUS_EDITOR_WORKSPACE_ENABLED === "true";

export function workspaceJson(value: unknown, status = 200) {
  return Response.json(value, { status, headers });
}
export async function workspaceRoute(
  request: Request,
  act: (user: SessionUser) => Promise<Response>
) {
  try {
    const mutating = isWorkspaceMutation(request);
    if (mutating && !verifySameOrigin(request))
      throw new WorkspaceError(
        403,
        "invalid_origin",
        "Запрещён запрос с другого сайта."
      );
    const session = await readRouteSession();
    if (session.response) {
      // Preserve the absence of an account session without serializing internals.
      throw new WorkspaceError(
        session.response.status,
        "session_unavailable",
        "Не удалось проверить сессию."
      );
    }
    const user = session.user;
    if (!user)
      throw new WorkspaceError(401, "no_session", "Войдите в аккаунт.");
    if (user.role === "guest")
      throw new WorkspaceError(
        403,
        "forbidden",
        "Личные материалы доступны после персонального входа."
      );
    if (mutating && !editorWorkspaceWriteEnabled())
      throw new WorkspaceError(
        503,
        "workspace_disabled",
        "Изменения личных материалов временно недоступны."
      );
    if ((await getStorageMode()) !== "dynamodb")
      throw new WorkspaceError(
        503,
        "storage_unavailable",
        "Хранилище личных материалов временно недоступно."
      );
    return await act(user);
  } catch (error) {
    if (error instanceof WorkspaceError) {
      return workspaceJson(
        {
          error: error.message,
          errorCode: error.code,
          ...(error.activeRunId && { activeRunId: error.activeRunId }),
        },
        error.status
      );
    }
    if (error instanceof JsonBodyError) {
      return workspaceJson(
        {
          error: error.message,
          errorCode: error.status === 413 ? "body_too_large" : "invalid_body",
        },
        error.status
      );
    }
    return workspaceJson(
      {
        error: "Не удалось выполнить действие. Повторите попытку.",
        errorCode: "storage_unavailable",
      },
      503
    );
  }
}

export function parseWorkspace<T extends z.ZodType>(
  schema: T,
  value: unknown
): z.output<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success)
    throw new WorkspaceError(
      400,
      "invalid_body",
      "Проверьте поля и формат запроса."
    );
  return parsed.data;
}
export async function workspaceBody(request: Request, maxBytes = 32_000) {
  if (
    !/^application\/json(?:\s*;\s*charset\s*=\s*"?utf-8"?)?\s*$/iu.test(
      request.headers.get("content-type") ?? ""
    )
  )
    throw new WorkspaceError(
      400,
      "invalid_content_type",
      "Запрос должен содержать JSON в UTF-8."
    );
  return readBoundedJson(request, maxBytes);
}
