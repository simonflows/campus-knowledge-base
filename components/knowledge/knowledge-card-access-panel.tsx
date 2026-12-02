"use client";

import { useWorkspaceRequest } from "@/components/demo/workspace-transport";

import { useId, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Edit3,
  Handshake,
  LockKeyhole,
  UserCheck,
  XCircle,
} from "lucide-react";
import {
  AppLink as Link,
  useWorkspaceNavigation,
} from "@/components/navigation/workspace-navigation";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  canConfirmJointParticipation,
  canConfirmStakeholderApproval,
  canEditCard,
  canManageEditRequests,
  canModerate,
  canRequestEdit,
  roleShortLabels,
  type SessionUser,
} from "@/lib/auth";
import {
  getCardStatus,
  getParticipantApprovals,
  getPendingEditRequests,
  getRequiredStakeholderApprovals,
  getRequiredUniversityApprovals,
  getUniversityName,
  isJointFullyApproved,
  isJointProject,
  type KnowledgeCard,
} from "@/lib/knowledge";
import type { ModerationActionInput } from "@/lib/validation/access";
import { KnowledgeCardEditRequestForm } from "./knowledge-card-access-panel-request";
import {
  IndicatorApprovalControls,
  unconfirmedIndicatorSlots,
} from "./strategy-views";

type KnowledgeCardAccessPanelProps = {
  card: KnowledgeCard;
  currentUser: SessionUser | null;
  dbAvailable: boolean;
  onCardUpdated: (card: KnowledgeCard) => void;
  onEdit: () => void;
};

function formatMoment(value: string): string {
  return new Date(value).toLocaleString("ru-RU", {
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });
}

export function KnowledgeCardAccessPanel({
  card,
  currentUser,
  dbAvailable,
  onCardUpdated,
  onEdit,
}: KnowledgeCardAccessPanelProps) {
  const workspaceRequest = useWorkspaceRequest();
  const { searchParams: params } = useWorkspaceNavigation();
  const historyTitleId = useId();
  const context =
    params.get("action") === "request" && params.get("card") === card.id;
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const status = getCardStatus(card);
  const canEdit = canEditCard(currentUser, card);
  const canResolveRequests = canManageEditRequests(currentUser, card);
  const canRequest = canRequestEdit(currentUser, card);
  const canConfirm = canConfirmJointParticipation(currentUser, card);
  const canConfirmStakeholder = canConfirmStakeholderApproval(
    currentUser,
    card
  );
  const canApprove = canModerate(currentUser) && status === "pending";
  const requiredUniversityIds = getRequiredUniversityApprovals(card);
  const joint = isJointProject(card) || requiredUniversityIds.length > 0;
  const stakeholderRoles = getRequiredStakeholderApprovals(card);
  const stakeholderConfirmed = stakeholderRoles.every((role) =>
    Boolean(card.stakeholderApprovals?.[role])
  );
  const awaitingApprovals =
    !stakeholderConfirmed || !isJointFullyApproved(card);
  const awaitingIndicator = unconfirmedIndicatorSlots(card).length > 0;
  const approvals = new Set(getParticipantApprovals(card));
  if (status === "approved") {
    for (const id of Object.keys(card.participantApprovalRecords ?? {}))
      approvals.add(id);
  }
  const hasRecordedApprovals = requiredUniversityIds.some((id) =>
    approvals.has(id)
  );
  const openRequests = getPendingEditRequests(card);
  const editRequests = card.editRequests ?? [];

  const handleSendRequest = async (message: string) => {
    if (busyAction !== null) return false;
    setBusyAction("request");

    try {
      const response = await workspaceRequest(
        `/api/knowledge/cards/${card.id}/edit-requests`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message }),
        }
      );
      const data = (await response.json().catch(() => null)) as
        | KnowledgeCard
        | { error?: string }
        | null;

      if (!response.ok) {
        toast.error(
          data && "error" in data && data.error
            ? data.error
            : "Не удалось отправить запрос на правку"
        );
        return false;
      }

      if (!data || "error" in data) {
        toast.error("Сервер вернул некорректный ответ");
        return false;
      }

      onCardUpdated(data as KnowledgeCard);
      toast.success(
        response.headers.get("X-Canon-Edit-Request-Recipient") === "coordinator"
          ? "Запрос на правку отправлен координатору"
          : "Запрос на правку отправлен владельцу карточки"
      );
      return true;
    } catch {
      toast.error("Ошибка сети при отправке запроса");
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleModeration = async (action: ModerationActionInput["action"]) => {
    if (busyAction !== null) return;
    setBusyAction(action);

    try {
      const response = await workspaceRequest(
        `/api/knowledge/cards/${card.id}/moderation`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "If-Match": card.updatedAt,
          },
          body: JSON.stringify({ action }),
        }
      );
      const data = (await response.json().catch(() => null)) as
        | KnowledgeCard
        | { error?: string }
        | null;

      if (!response.ok) {
        toast.error(
          data && "error" in data && data.error
            ? data.error
            : "Не удалось выполнить действие"
        );
        return;
      }

      if (!data || "error" in data) {
        toast.error("Сервер вернул некорректный ответ");
        return;
      }

      onCardUpdated(data as KnowledgeCard);

      if (action === "approve") {
        toast.success("Карточка одобрена и добавлена в утверждённую базу");
      } else if (action === "reject") {
        toast.success("Карточка отклонена");
      } else if (action === "confirm-stakeholder") {
        toast.success("Согласование вашей организации сохранено");
      } else if (action === "confirm-plan" || action === "confirm-actual") {
        toast.success(
          action === "confirm-plan" ? "План подтверждён" : "Факт подтверждён"
        );
      } else {
        toast.success("Участие вуза подтверждено");
      }
    } catch {
      toast.error("Ошибка сети при выполнении действия");
    } finally {
      setBusyAction(null);
    }
  };

  const handleEditRequestStatus = async (
    requestId: string,
    action: "resolve" | "reopen"
  ) => {
    if (busyAction !== null) return;
    setBusyAction(`${action}-${requestId}`);

    try {
      const response = await workspaceRequest(
        `/api/knowledge/cards/${card.id}/edit-requests`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            requestId,
            action,
            resolution:
              action === "resolve" ? "Запрос отработан владельцем" : undefined,
          }),
        }
      );
      const data = (await response.json().catch(() => null)) as
        | KnowledgeCard
        | { error?: string }
        | null;

      if (!response.ok) {
        toast.error(
          data && "error" in data && data.error
            ? data.error
            : "Не удалось обновить запрос"
        );
        return;
      }

      if (!data || "error" in data) {
        toast.error("Сервер вернул некорректный ответ");
        return;
      }

      onCardUpdated(data as KnowledgeCard);
      toast.success(
        action === "resolve" ? "Запрос закрыт" : "Запрос возвращён в работу"
      );
    } catch {
      toast.error("Ошибка сети при обновлении запроса");
    } finally {
      setBusyAction(null);
    }
  };

  const initialRequestMessage = context
    ? `Оспариваю результат проверки: ${params.get("finding") ?? ""}\nФрагмент: «${params.get("quote") ?? ""}»\nОбоснование: `
    : undefined;
  const showRequestForm = canRequest && dbAvailable;
  const canAct = canEdit || canRequest || canConfirm || canConfirmStakeholder;
  const actionsDisabled = !dbAvailable || busyAction !== null;
  const actionClass =
    "h-auto min-h-10 max-w-full gap-2 whitespace-normal text-start";
  const universityStatuses = (
    <div className="flex flex-wrap gap-2">
      {requiredUniversityIds.map((universityId) => {
        const confirmed = approvals.has(universityId);
        const label = confirmed
          ? "подтвердил"
          : status === "approved"
            ? "нет записи"
            : "ожидает";
        return (
          <Badge
            key={universityId}
            variant={confirmed ? "secondary" : "outline"}
            className="h-auto min-h-5 max-w-full gap-1.5 whitespace-normal"
          >
            {confirmed ? (
              <Check aria-hidden="true" />
            ) : status === "approved" ? null : (
              <Clock aria-hidden="true" />
            )}
            {`${getUniversityName(universityId)} · ${label}`}
          </Badge>
        );
      })}
    </div>
  );

  return (
    <section
      aria-label="Действия с карточкой"
      className="space-y-4 border-y border-border py-3"
    >
      {showRequestForm ? (
        <KnowledgeCardEditRequestForm
          key={JSON.stringify([card.id, initialRequestMessage])}
          initialMessage={initialRequestMessage}
          busy={busyAction !== null}
          isSending={busyAction === "request"}
          onSend={handleSendRequest}
        />
      ) : (
        <div
          id={context ? "edit-request" : undefined}
          className="flex flex-wrap items-center gap-x-4 gap-y-2 empty:hidden"
        >
          {!currentUser ? (
            <>
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <LockKeyhole className="size-4 shrink-0" aria-hidden="true" />
                {context
                  ? "Войдите под аккаунтом сотрудника, чтобы отправлять запросы на правку."
                  : "Карточка доступна для просмотра."}
              </p>
              <Link
                href="/login?next=/knowledge"
                className="rounded-sm text-sm font-medium text-primary underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
              >
                Войти в справочник
              </Link>
            </>
          ) : !dbAvailable && (canAct || context) ? (
            <p className="text-sm text-muted-foreground" role="status">
              Нет подключения к базе. Действия с карточкой временно недоступны.
            </p>
          ) : context && !canEdit ? (
            <p className="text-sm text-muted-foreground" role="status">
              Для этой карточки запрос на правку недоступен вашей роли.
            </p>
          ) : !canAct ? (
            <p className="text-sm text-muted-foreground">
              Карточка доступна для просмотра.
            </p>
          ) : context && canEdit ? (
            <p className="text-sm text-muted-foreground">
              Вы можете внести правку напрямую.
            </p>
          ) : null}
          {canEdit ? (
            <Button
              type="button"
              size="sm"
              variant={canApprove ? "outline" : "default"}
              className={actionClass}
              data-card-edit-trigger={card.id}
              onClick={onEdit}
              disabled={actionsDisabled}
            >
              <Edit3 className="size-4" aria-hidden="true" />
              Редактировать карточку
            </Button>
          ) : null}
        </div>
      )}

      {status === "rejected" && card.reviewedBy ? (
        <p className="wrap-anywhere text-sm text-muted-foreground">
          Решение об отклонении · {card.reviewedBy}
        </p>
      ) : null}

      {joint && status !== "approved" ? (
        <section className="space-y-2" aria-label="Подтверждения вузов">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <Handshake className="size-4 shrink-0" aria-hidden="true" />
            Подтверждения вузов
          </h3>
          {universityStatuses}
          <p className="text-xs text-muted-foreground">
            {isJointFullyApproved(card)
              ? "Все вузы-участники подтвердили проект."
              : "Для утверждения проекта нужны подтверждения всех вузов-участников."}
          </p>
          {canConfirm ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className={actionClass}
              onClick={() => handleModeration("confirm-participation")}
              disabled={actionsDisabled}
            >
              <UserCheck className="size-4" aria-hidden="true" />
              Подтвердить участие вуза
            </Button>
          ) : null}
        </section>
      ) : joint && hasRecordedApprovals ? (
        <details className="group space-y-2">
          <summary className="flex min-h-10 w-fit max-w-full cursor-pointer list-none items-center gap-2 rounded-sm text-sm font-medium underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <ChevronDown
              className="size-4 shrink-0 group-open:rotate-180"
              aria-hidden="true"
            />
            Подтверждения вузов
          </summary>
          {universityStatuses}
        </details>
      ) : null}

      {stakeholderRoles.length > 0 && status === "pending" ? (
        <section className="space-y-2" aria-label="Согласования организаций">
          <h3 className="text-sm font-medium">Согласования организаций</h3>
          <div className="flex flex-wrap gap-2">
            {stakeholderRoles.map((role) => (
              <Badge
                key={role}
                variant={
                  card.stakeholderApprovals?.[role] ? "secondary" : "outline"
                }
                className="h-auto min-h-5 max-w-full whitespace-normal"
              >
                {roleShortLabels[role]} ·{" "}
                {card.stakeholderApprovals?.[role]
                  ? "подтверждено"
                  : "ожидается"}
              </Badge>
            ))}
          </div>
          {canConfirmStakeholder ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className={actionClass}
              onClick={() => handleModeration("confirm-stakeholder")}
              disabled={actionsDisabled}
            >
              <UserCheck className="size-4" aria-hidden="true" />
              Согласовать сведения
            </Button>
          ) : null}
        </section>
      ) : null}

      {canApprove ? (
        <section className="space-y-2" aria-label="Решение по карточке">
          <h3 className="text-sm font-medium">Решение по карточке</h3>
          <IndicatorApprovalControls
            card={card}
            disabled={actionsDisabled}
            onConfirm={(action) => void handleModeration(action)}
          />
          {awaitingApprovals || awaitingIndicator ? (
            <p className="text-sm text-muted-foreground">
              {awaitingApprovals && awaitingIndicator
                ? "До одобрения нужны согласования участников и организаций, а также подтверждение показателя."
                : awaitingApprovals
                  ? "До одобрения нужны согласования участников и организаций."
                  : "До одобрения подтвердите внесённые значения показателя."}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              className={actionClass}
              onClick={() => handleModeration("approve")}
              disabled={
                actionsDisabled || awaitingApprovals || awaitingIndicator
              }
            >
              <CheckCircle2 className="size-4" aria-hidden="true" />
              {busyAction === "approve" ? "Одобряем…" : "Одобрить"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={actionClass}
              onClick={() => handleModeration("reject")}
              disabled={actionsDisabled}
            >
              <XCircle className="size-4" aria-hidden="true" />
              {busyAction === "reject" ? "Отклоняем…" : "Отклонить"}
            </Button>
          </div>
        </section>
      ) : null}

      {editRequests.length > 0 ? (
        <section className="space-y-2" aria-labelledby={historyTitleId}>
          <div className="flex flex-wrap items-center gap-2">
            <h3 id={historyTitleId} className="text-sm font-medium">
              {canResolveRequests
                ? "Запросы на правку"
                : "Ваши запросы на правку"}
            </h3>
            {openRequests.length > 0 ? (
              <Badge variant="secondary">{openRequests.length} открыто</Badge>
            ) : null}
          </div>
          <ul className="divide-y divide-border">
            {editRequests.map((request) => (
              <li key={request.id} className="space-y-2 py-2 text-sm">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="wrap-anywhere font-medium">
                    {request.authorName}
                  </span>
                  <span className="wrap-anywhere text-xs text-muted-foreground">
                    {request.authorRole} · {request.authorOrganization}
                  </span>
                  <Badge
                    variant={
                      request.status === "open" ? "secondary" : "outline"
                    }
                  >
                    {request.status === "open" ? "Открыт" : "Отработан"}
                  </Badge>
                </div>
                <p className="whitespace-pre-line wrap-anywhere leading-relaxed">
                  {request.message}
                </p>
                {request.status === "resolved" && request.resolution ? (
                  <p className="wrap-anywhere text-xs text-muted-foreground">
                    Решение: {request.resolution}
                  </p>
                ) : null}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <time dateTime={request.createdAt}>
                    {formatMoment(request.createdAt)}
                  </time>
                  {canResolveRequests ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className={actionClass}
                      onClick={() =>
                        handleEditRequestStatus(
                          request.id,
                          request.status === "open" ? "resolve" : "reopen"
                        )
                      }
                      disabled={actionsDisabled}
                    >
                      {request.status === "open"
                        ? "Отметить отработанным"
                        : "Вернуть в работу"}
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </section>
  );
}
