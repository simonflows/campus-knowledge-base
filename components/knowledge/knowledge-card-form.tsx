"use client";

import { useWorkspaceRequest } from "@/components/demo/workspace-transport";

import { useId, useState, type MouseEvent } from "react";
import { Handshake, X } from "lucide-react";
import { toast } from "sonner";

import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { universities } from "@/lib/data";
import {
  canAssignCardOwner,
  type CardOwnerCandidate,
  type SessionUser,
} from "@/lib/auth";
import {
  CONTOURS,
  folderIds,
  getUniversityIdFromFolder,
  knowledgeCardTypeLabels,
  PLACEMENT_STATUSES,
  placementStatusLabels,
  READINESS_STAGES,
  type CampusLegalEntity,
  type CampusMetric,
  type CampusTariff,
  type CardTypeWithStats,
  type CustomCardField,
  type CustomFieldValue,
  type KnowledgeCard,
  type PlacementStatus,
} from "@/lib/knowledge";
import {
  buildCustomFieldValuesSchema,
  knowledgeCardInputSchema,
  type KnowledgeCardInput,
} from "@/lib/validation/knowledge";
import type { KnowledgeCandidate } from "@/lib/validation/editor-workspace";
import { cn } from "@/lib/utils";
import { CampusMetricsEditor } from "./campus-metrics-editor";
import { UniversityMetricsEditor } from "./university-metrics-editor";
import { KnowledgeEvidenceFields } from "./knowledge-evidence-fields";
import type { StructuredMetric } from "@/lib/knowledge";
import {
  OFFICIAL_DOCUMENT_TYPE_ID,
  ROADMAP_INDICATOR_TYPE_ID,
} from "@/lib/strategy";
import {
  blankOfficialDocument,
  indicatorDraft,
  indicatorPayload,
  indicatorDraftError,
  OfficialDocumentEditor,
  RoadmapIndicatorEditor,
  strategyLinkDrafts,
  strategyLinkPayload,
  StrategyLinksEditor,
} from "./strategy-editors";

const selectClassName =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

const textareaClassName =
  "flex min-h-24 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";

function splitList(value: string): string[] {
  return value
    .split(/[\n,;]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function splitLines(value: string): string[] {
  return value
    .split(/\n+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function projectParticipantFields(
  isJoint: boolean,
  universityIds: string[],
  externalNames: string[],
  hadExternalNames: boolean
) {
  const savedExternalNames = isJoint ? externalNames : [];
  return {
    isJoint,
    participantUniversityIds: isJoint ? universityIds : [],
    ...(savedExternalNames.length || hadExternalNames
      ? { externalParticipantNames: savedExternalNames }
      : {}),
  };
}

function parseTariffLines(value: string): CampusTariff[] {
  return splitLines(value).map((line) => {
    const [label = "", tariffValue = ""] = line
      .split("|")
      .map((item) => item.trim());

    return { label, value: tariffValue };
  });
}

function parseLegalEntityLines(value: string): CampusLegalEntity[] {
  return splitLines(value).map((line) => {
    const [name = "", role = ""] = line.split("|").map((item) => item.trim());

    return { name, role };
  });
}

type FormType = "project" | "laboratory" | "custom" | "campus" | "university";

const detailSectionTitles = {
  project: "О проекте",
  laboratory: "Об объекте",
  custom: "Данные карточки",
  campus: "О кампусе",
  university: "О вузе",
} satisfies Record<FormType, string>;

const sectionHeadingClassName =
  "scroll-mt-[var(--atlas-sticky-offset,5.5rem)] text-base font-semibold focus:outline-none";

function jumpToFormTarget(event: MouseEvent<HTMLAnchorElement>, id: string) {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;

  const target = event.currentTarget.ownerDocument.getElementById(id);
  if (!target) return;

  event.preventDefault();
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "start" });
}

function focusFormError(element: HTMLDivElement | null) {
  element?.focus();
}

type KnowledgeCardFormProps = {
  cards: KnowledgeCard[];
  customTypes: CardTypeWithStats[];
  dbAvailable: boolean;
  currentUser: SessionUser | null;
  ownerCandidates?: CardOwnerCandidate[];
  initialCard?: KnowledgeCard | null;
  defaultFolderId?: string | null;
  onCreated: (card: KnowledgeCard) => void;
  onUpdated?: (card: KnowledgeCard) => void;
  onCancel: () => void;
  saveCard?: (
    payload: KnowledgeCardInput,
    initial: KnowledgeCard | null
  ) => Promise<KnowledgeCard>;
  importHandoff?: {
    candidate: KnowledgeCandidate;
    submit: (payload: KnowledgeCardInput) => Promise<void>;
  };
};

export function KnowledgeCardForm({
  cards,
  customTypes,
  dbAvailable,
  currentUser,
  ownerCandidates = [],
  initialCard = null,
  defaultFolderId = null,
  onCreated,
  onUpdated,
  onCancel,
  saveCard,
  importHandoff,
}: KnowledgeCardFormProps) {
  const workspaceRequest = useWorkspaceRequest();
  const projectCard = initialCard?.type === "project" ? initialCard : null;
  const laboratoryCard =
    initialCard?.type === "laboratory" ? initialCard : null;
  const customCard = initialCard?.type === "custom" ? initialCard : null;
  const campusCard = initialCard?.type === "campus" ? initialCard : null;
  const universityCard =
    initialCard?.type === "university" ? initialCard : null;
  const isEdit = Boolean(initialCard);
  const organizationScope =
    initialCard?.organizationScope ??
    (importHandoff?.candidate.folderId === folderIds.rioProjects
      ? "rio"
      : undefined) ??
    (!isEdit && (currentUser?.role === "rio" || currentUser?.role === "chkk")
      ? currentUser.role
      : undefined);
  const staffUniversityId = currentUser?.universityId;
  const laboratoryFolderUniversity =
    initialCard?.type === "laboratory"
      ? getUniversityIdFromFolder(initialCard.folderId)
      : null;
  const availableUniversities = staffUniversityId
    ? universities.filter(
        (university) =>
          university.id === staffUniversityId ||
          university.id === laboratoryFolderUniversity
      )
    : universities;
  const availableCustomTypes = customTypes.filter(
    (definition) =>
      currentUser?.role === "admin" ||
      (definition.organizationScope === "chkk") ===
        (currentUser?.role === "chkk")
  );

  const defaultUniversityId =
    staffUniversityId ??
    (defaultFolderId ? getUniversityIdFromFolder(defaultFolderId) : null) ??
    "susu";
  const importType = importHandoff?.candidate.cardType;
  const initialCustomTypeFromFolder = importType?.startsWith("custom:")
    ? importType.slice("custom:".length)
    : !initialCard && defaultFolderId === folderIds.chkkParameters
      ? (availableCustomTypes.find(
          (definition) => definition.organizationScope === "chkk"
        )?.id ?? null)
      : !initialCard && defaultFolderId?.startsWith(`${folderIds.customRoot}/`)
        ? (availableCustomTypes.find(
            (definition) =>
              folderIds.customType(definition.id) === defaultFolderId
          )?.id ?? null)
        : null;
  const initialFormType: FormType =
    initialCard?.type ??
    (importType === "campus" ||
    importType === "university" ||
    importType === "laboratory"
      ? importType
      : undefined) ??
    (initialCustomTypeFromFolder
      ? "custom"
      : organizationScope === "chkk"
        ? "laboratory"
        : organizationScope !== "rio" &&
            defaultFolderId?.endsWith("/infrastructure")
          ? "laboratory"
          : "project");

  const [type, setType] = useState<FormType>(initialFormType);
  const [universityId, setUniversityId] = useState(
    universityCard?.universityId ?? defaultUniversityId
  );
  const [structuredMetrics, setStructuredMetrics] = useState<
    StructuredMetric[]
  >(universityCard?.structuredMetrics ?? []);
  const [selectedCustomTypeId, setSelectedCustomTypeId] = useState<
    string | null
  >(customCard?.customTypeId ?? initialCustomTypeFromFolder ?? null);
  const [customFields, setCustomFields] = useState<
    Record<string, CustomFieldValue>
  >(customCard?.customFields ?? {});
  const [officialDocument, setOfficialDocument] = useState(
    customCard?.officialDocument ?? blankOfficialDocument
  );
  const [indicator, setIndicator] = useState(() =>
    indicatorDraft(customCard?.roadmapIndicator)
  );
  const [strategyLinks, setStrategyLinks] = useState(() =>
    strategyLinkDrafts(initialCard?.strategyLinks)
  );
  const [title, setTitle] = useState(
    initialCard?.title ?? importHandoff?.candidate.title ?? ""
  );
  const [owners, setOwners] = useState(initialCard?.owners.join("\n") ?? "");
  const [ownerIds, setOwnerIds] = useState(initialCard?.ownerIds);
  const [ownerAssignmentEdited, setOwnerAssignmentEdited] = useState(false);
  const [folderId, setFolderId] = useState(
    initialCard?.folderId ??
      importHandoff?.candidate.folderId ??
      (organizationScope === "chkk"
        ? folderIds.campus
        : organizationScope === "rio"
          ? folderIds.rioProjects
          : folderIds.subfolder(
              defaultUniversityId,
              initialFormType === "laboratory" ? "infrastructure" : "products"
            ))
  );
  const [sphere, setSphere] = useState(projectCard?.sphere ?? "");
  const [initiatorUniversityId, setInitiatorUniversityId] = useState(
    projectCard?.initiatorUniversityId ??
      (organizationScope === "rio" ? "" : defaultUniversityId)
  );
  const [coExecutors, setCoExecutors] = useState(
    projectCard?.coExecutors.join(", ") ?? ""
  );
  const [industrialPartner, setIndustrialPartner] = useState(
    projectCard?.industrialPartner ?? ""
  );
  const [readinessStage, setReadinessStage] = useState<string>(
    projectCard?.readinessStage ?? "Не уточнено"
  );
  const [contour, setContour] = useState<string>(
    projectCard?.contour ?? "не уточнён"
  );
  const [confirmedFigures, setConfirmedFigures] = useState(
    projectCard?.confirmedFigures.join("\n") ?? ""
  );
  const [isJoint, setIsJoint] = useState(
    projectCard?.isJoint ??
      importHandoff?.candidate.folderId === folderIds.joint
  );
  const projectFolderId = isJoint
    ? folderIds.joint
    : initiatorUniversityId
      ? folderIds.subfolder(initiatorUniversityId, "products")
      : folderIds.rioProjects;
  const [externalParticipants, setExternalParticipants] = useState(
    projectCard?.externalParticipantNames?.join("\n") ?? ""
  );
  const [participantUniversityIds, setParticipantUniversityIds] = useState<
    string[]
  >(
    projectCard?.participantUniversityIds ??
      (importHandoff?.candidate.folderId === folderIds.joint &&
      staffUniversityId
        ? [staffUniversityId]
        : [])
  );
  const [affiliation, setAffiliation] = useState(
    laboratoryCard?.affiliation ?? ""
  );
  const [partner, setPartner] = useState(laboratoryCard?.partner ?? "");
  const [head, setHead] = useState(laboratoryCard?.head ?? "");
  const [placementStatus, setPlacementStatus] = useState<PlacementStatus | "">(
    laboratoryCard?.placementStatus ?? ""
  );
  const [placementDetails, setPlacementDetails] = useState(
    laboratoryCard?.placementDetails ?? ""
  );
  const [workDirections, setWorkDirections] = useState(
    laboratoryCard?.workDirections.join("\n") ?? ""
  );
  const [equipment, setEquipment] = useState(
    laboratoryCard?.equipment.join("\n") ?? ""
  );
  const [confirmedIndicators, setConfirmedIndicators] = useState(
    laboratoryCard?.confirmedIndicators.join("\n") ?? ""
  );
  const [campusMetrics, setCampusMetrics] = useState<CampusMetric[]>(
    campusCard?.campusMetrics ?? []
  );
  const [campusTariffs, setCampusTariffs] = useState(
    campusCard
      ? campusCard.tariffs
          .map((tariff) => `${tariff.label} | ${tariff.value}`)
          .join("\n")
      : ""
  );
  const [campusLegalEntities, setCampusLegalEntities] = useState(
    campusCard
      ? campusCard.legalEntities
          .map((entity) => `${entity.name} | ${entity.role}`)
          .join("\n")
      : ""
  );
  const [campusStopList, setCampusStopList] = useState(
    campusCard?.stopList.join("\n") ?? ""
  );
  const [referenceDescription, setReferenceDescription] = useState(
    initialCard?.referenceDescription ??
      importHandoff?.candidate.fields.find(
        ({ path }) => path === "referenceDescription"
      )?.value ??
      ""
  );
  const [stopFormula, setStopFormula] = useState(
    initialCard?.stopFormula ?? ""
  );
  const [sources, setSources] = useState(initialCard?.sources ?? []);
  const [verifiedFacts, setVerifiedFacts] = useState(
    initialCard?.verifiedFacts ?? []
  );
  const [changeReason, setChangeReason] = useState("");
  // This version goes with the fields captured when the form opened.
  const [editingVersion] = useState(initialCard?.updatedAt);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [listDrafts, setListDrafts] = useState<Record<string, string>>({});

  const selectedCustomType = selectedCustomTypeId
    ? (customTypes.find((item) => item.id === selectedCustomTypeId) ?? null)
    : null;
  const documentType =
    type === "custom" && selectedCustomTypeId === OFFICIAL_DOCUMENT_TYPE_ID;
  const indicatorType =
    type === "custom" && selectedCustomTypeId === ROADMAP_INDICATOR_TYPE_ID;
  const strategyType = documentType || indicatorType;
  const cardOrganizationScope =
    type === "custom" && selectedCustomType?.organizationScope === "chkk"
      ? "chkk"
      : organizationScope;
  const customFolderId =
    selectedCustomType?.organizationScope === "chkk"
      ? folderIds.chkkParameters
      : selectedCustomType
        ? folderIds.customType(selectedCustomType.id)
        : folderId;
  const typeLabel = initialCard
    ? initialCard.type === "custom"
      ? (selectedCustomType?.name ?? knowledgeCardTypeLabels.custom)
      : knowledgeCardTypeLabels[initialCard.type]
    : type === "custom"
      ? (selectedCustomType?.name ?? knowledgeCardTypeLabels.custom)
      : knowledgeCardTypeLabels[type];

  const handleTypeChange = (value: string) => {
    if (isEdit) return;

    setFormError(null);
    setIsJoint(false);
    setParticipantUniversityIds([]);
    setCustomFields({});
    setListDrafts({});

    if (value.startsWith("custom:")) {
      const typeId = value.slice("custom:".length);

      setType("custom");
      setSelectedCustomTypeId(typeId);
      setFolderId(
        availableCustomTypes.find((definition) => definition.id === typeId)
          ?.organizationScope === "chkk"
          ? folderIds.chkkParameters
          : folderIds.customType(typeId)
      );
      return;
    }

    if (value === "campus") {
      setType("campus");
      setSelectedCustomTypeId(null);
      setFolderId(folderIds.campus);
      return;
    }
    if (value === "university") {
      setType("university");
      setSelectedCustomTypeId(null);
      setFolderId(folderIds.subfolder(universityId, "passport"));
      return;
    }

    const nextType = value as "project" | "laboratory";
    setType(nextType);
    setSelectedCustomTypeId(null);
    setFolderId(
      nextType === "project"
        ? folderIds.subfolder(defaultUniversityId, "products")
        : folderIds.subfolder(defaultUniversityId, "infrastructure")
    );
  };

  const updateCustomField = (fieldId: string, value: CustomFieldValue) => {
    setCustomFields((current) => ({ ...current, [fieldId]: value }));
  };

  const renderCustomField = (field: CustomCardField) => {
    const value = customFields[field.id];
    const requiredMark = field.required ? (
      <span className="text-destructive"> *</span>
    ) : null;

    if (field.type === "longText") {
      return (
        <div className="space-y-2" key={field.id}>
          <label className="text-sm font-medium" htmlFor={`cf-${field.id}`}>
            {field.name}
            {requiredMark}
          </label>
          <textarea
            id={`cf-${field.id}`}
            className={textareaClassName}
            value={typeof value === "string" ? value : ""}
            onChange={(event) =>
              updateCustomField(field.id, event.target.value)
            }
            placeholder={field.name}
            required={field.required}
          />
        </div>
      );
    }

    if (field.type === "list") {
      return (
        <div className="space-y-2" key={field.id}>
          <label className="text-sm font-medium" htmlFor={`cf-${field.id}`}>
            {field.name}
            {requiredMark}
          </label>
          <textarea
            id={`cf-${field.id}`}
            className={textareaClassName}
            value={
              listDrafts[field.id] ??
              (Array.isArray(value) ? value.join("\n") : "")
            }
            onChange={(event) => {
              const text = event.target.value;

              setListDrafts((current) => ({ ...current, [field.id]: text }));
              updateCustomField(field.id, splitList(text));
            }}
            placeholder="Каждый элемент с новой строки"
            required={field.required}
          />
        </div>
      );
    }

    if (field.type === "select") {
      return (
        <div className="space-y-2" key={field.id}>
          <label className="text-sm font-medium" htmlFor={`cf-${field.id}`}>
            {field.name}
            {requiredMark}
          </label>
          <select
            id={`cf-${field.id}`}
            className={selectClassName}
            value={typeof value === "string" ? value : ""}
            onChange={(event) =>
              updateCustomField(field.id, event.target.value)
            }
            required={field.required}
          >
            <option value="">— выберите значение —</option>
            {field.options.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>
      );
    }

    if (field.type === "cardReference") {
      return (
        <div className="space-y-2" key={field.id}>
          <label className="text-sm font-medium" htmlFor={`cf-${field.id}`}>
            {field.name}
            {requiredMark}
          </label>
          <select
            id={`cf-${field.id}`}
            className={selectClassName}
            value={typeof value === "string" ? value : ""}
            onChange={(event) =>
              updateCustomField(field.id, event.target.value)
            }
            required={field.required}
          >
            <option value="">— выберите карточку —</option>
            {cards
              .filter((card) => card.id !== initialCard?.id)
              .map((card) => (
                <option key={card.id} value={card.id}>
                  {card.title}
                </option>
              ))}
          </select>
        </div>
      );
    }

    return (
      <div className="space-y-2" key={field.id}>
        <label className="text-sm font-medium" htmlFor={`cf-${field.id}`}>
          {field.name}
          {requiredMark}
        </label>
        <Input
          id={`cf-${field.id}`}
          type={
            field.type === "number"
              ? "number"
              : field.type === "date"
                ? "date"
                : "text"
          }
          value={
            field.type === "number"
              ? typeof value === "number"
                ? value
                : ""
              : typeof value === "string"
                ? value
                : ""
          }
          onChange={(event) => {
            if (field.type === "number") {
              updateCustomField(
                field.id,
                event.target.value === "" ? null : Number(event.target.value)
              );
              return;
            }

            updateCustomField(field.id, event.target.value);
          }}
          placeholder={field.name}
          required={field.required}
        />
      </div>
    );
  };

  const toggleParticipant = (universityId: string) => {
    setParticipantUniversityIds((current) =>
      current.includes(universityId)
        ? current.filter((id) => id !== universityId)
        : [...current, universityId]
    );
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving) return;
    setFormError(null);

    const externalNames = splitLines(externalParticipants);
    if (
      type === "project" &&
      isJoint &&
      participantUniversityIds.length + externalNames.length < 2
    ) {
      const message = "Укажите минимум двух участников совместного проекта";
      setFormError(message);
      toast.error(message);
      return;
    }

    if (type === "custom" && !selectedCustomType) {
      const message = "Выберите пользовательский тип карточки";
      setFormError(message);
      toast.error(message);
      return;
    }

    const partialIndicator = indicatorType
      ? indicatorDraftError(indicator)
      : null;
    if (partialIndicator) {
      setFormError(partialIndicator);
      toast.error(partialIndicator);
      return;
    }
    const base = {
      title,
      folderId:
        type === "custom" && selectedCustomType
          ? customFolderId
          : type === "campus"
            ? folderIds.campus
            : type === "university"
              ? folderIds.subfolder(universityId, "passport")
              : type === "project"
                ? projectFolderId
                : folderId,
      owners: splitLines(owners),
      ...(cardOrganizationScope
        ? { organizationScope: cardOrganizationScope }
        : {}),
      ...(currentUser?.role === "admin" && ownerAssignmentEdited
        ? { ownerIds }
        : {}),
      referenceDescription: strategyType ? "" : referenceDescription,
      stopFormula: strategyType ? "" : stopFormula,
      ...(changeReason.trim() && { changeReason }),
      ...(!strategyType &&
        (sources.length || initialCard?.sources) && { sources }),
      ...(!strategyType &&
        (verifiedFacts.length || initialCard?.verifiedFacts) && {
          verifiedFacts,
        }),
    };
    const linkFields =
      strategyLinks.length || initialCard?.strategyLinks
        ? { strategyLinks: strategyLinkPayload(strategyLinks) }
        : {};

    const payload =
      type === "university"
        ? {
            ...base,
            type: "university" as const,
            universityId,
            structuredMetrics,
          }
        : type === "custom" && selectedCustomType
          ? {
              ...base,
              type: "custom" as const,
              customTypeId: selectedCustomType.id,
              ...(customCard?.universityId
                ? { universityId: customCard.universityId }
                : {}),
              customFields: strategyType ? {} : customFields,
              ...(documentType && { officialDocument }),
              ...(indicatorType && {
                roadmapIndicator: indicatorPayload(indicator),
              }),
            }
          : type === "project"
            ? {
                ...base,
                type: "project" as const,
                sphere,
                initiatorUniversityId,
                coExecutors: splitList(coExecutors),
                industrialPartner,
                readinessStage,
                contour,
                confirmedFigures: splitList(confirmedFigures),
                ...linkFields,
                ...projectParticipantFields(
                  isJoint,
                  participantUniversityIds,
                  externalNames,
                  Boolean(projectCard?.externalParticipantNames)
                ),
              }
            : type === "campus"
              ? {
                  ...base,
                  type: "campus" as const,
                  campusMetrics,
                  tariffs: parseTariffLines(campusTariffs),
                  legalEntities: parseLegalEntityLines(campusLegalEntities),
                  stopList: splitLines(campusStopList),
                }
              : {
                  ...base,
                  type: "laboratory" as const,
                  affiliation,
                  partner,
                  head,
                  placementStatus: placementStatus || undefined,
                  placementDetails,
                  workDirections: splitList(workDirections),
                  equipment: splitList(equipment),
                  confirmedIndicators: splitList(confirmedIndicators),
                  ...linkFields,
                };

    const parsed = knowledgeCardInputSchema.safeParse(payload);

    if (!parsed.success) {
      const placementIssue = parsed.error.issues.find(
        (issue) => issue.path[0] === "placementStatus"
      );
      const message = placementIssue
        ? "Выберите статус размещения лаборатории: «Действует на площадке вуза» или «Планируется к открытию в УНК кампуса»"
        : (parsed.error.issues[0]?.message ?? "Проверьте заполнение полей");
      setFormError(message);
      toast.error(message);
      return;
    }

    let cardPayload = parsed.data;

    if (parsed.data.type === "custom" && selectedCustomType && !strategyType) {
      const values =
        buildCustomFieldValuesSchema(selectedCustomType).safeParse(
          customFields
        );

      if (!values.success) {
        const message =
          values.error.issues[0]?.message ?? "Проверьте поля карточки";
        setFormError(message);
        toast.error(message);
        return;
      }

      cardPayload = { ...parsed.data, customFields: values.data };
    }

    setIsSaving(true);

    if (importHandoff) {
      try {
        await importHandoff.submit(cardPayload);
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Не удалось передать карточку.";
        setFormError(message);
      } finally {
        setIsSaving(false);
      }
      return;
    }

    if (saveCard) {
      try {
        const card = await saveCard(cardPayload, initialCard);
        if (isEdit) onUpdated?.(card);
        else onCreated(card);
        toast.success("Карточка сохранена в браузере");
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Не удалось сохранить карточку в браузере";
        setFormError(message);
        toast.error(message);
      } finally {
        setIsSaving(false);
      }
      return;
    }

    try {
      const endpoint =
        isEdit && initialCard
          ? `/api/knowledge/cards/${initialCard.id}`
          : "/api/knowledge/cards";
      const response = await workspaceRequest(endpoint, {
        method: isEdit ? "PUT" : "POST",
        headers: {
          "Content-Type": "application/json",
          ...(editingVersion === undefined
            ? {}
            : { "If-Match": editingVersion }),
        },
        body: JSON.stringify(cardPayload),
      });
      const data = (await response.json().catch(() => null)) as
        | KnowledgeCard
        | { error?: string }
        | null;

      if (!response.ok) {
        const message =
          data && "error" in data && data.error
            ? data.error
            : "Не удалось сохранить карточку";
        setFormError(message);
        toast.error(message);
        return;
      }

      if (!data || "error" in data) {
        const message = "Сервер вернул некорректный ответ";
        setFormError(message);
        toast.error(message);
        return;
      }

      const card = data as KnowledgeCard;

      if (isEdit) {
        onUpdated?.(card);
        toast.success("Изменения карточки сохранены");
      } else {
        onCreated(card);

        if (card.status === "pending") {
          toast.success("Черновик отправлен координатору на подтверждение", {
            description: isJoint
              ? "Для совместного проекта также нужно подтверждение обоих вузов-участников."
              : "Карточка не попадёт в официальные данные до одобрения администратором.",
          });
        } else if (card.diskSync?.status === "synced") {
          toast.success("Карточка сохранена и выгружена на Яндекс Диск");
        } else if (card.diskSync?.status === "failed") {
          toast.warning("Карточка сохранена, но не выгружена на Яндекс Диск", {
            description:
              card.diskSync.message ||
              "Карточка доступна в базе. Выгрузку можно повторить в карточке.",
          });
        } else {
          toast.success("Карточка сохранена");
        }
      }
    } catch {
      const message = "Ошибка сети при сохранении карточки";
      setFormError(message);
      toast.error(message);
    } finally {
      setIsSaving(false);
    }
  };

  const formId = useId();
  const basicSectionId = `${formId}-basic`;
  const detailSectionId = `${formId}-details`;
  const evidenceSectionId = `${formId}-evidence`;
  const responsibilitySectionId = `${formId}-responsibility`;
  const actionsId = `${formId}-actions`;
  const detailSectionTitle = detailSectionTitles[type];
  const evidenceSectionTitle =
    type === "project" || type === "laboratory"
      ? "Источники и связи"
      : "Источники";
  const sections = [
    { id: basicSectionId, title: "Основное" },
    { id: detailSectionId, title: detailSectionTitle },
    ...(!strategyType
      ? [{ id: evidenceSectionId, title: evidenceSectionTitle }]
      : []),
    { id: responsibilitySectionId, title: "Ответственные и папка" },
    { id: actionsId, title: "Сохранение" },
  ];

  return (
    <Card className="data-index-editor min-w-0" data-knowledge-card-form>
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <CardTitle className="font-heading text-xl">
            <h2 id={formId}>
              {importHandoff
                ? "Карточка на согласование"
                : saveCard
                  ? isEdit
                    ? "Редактирование учебной карточки"
                    : "Новая учебная карточка"
                  : isEdit
                    ? "Редактирование официальной карточки"
                    : "Новая официальная карточка"}
            </h2>
          </CardTitle>
          {(!isEdit || importHandoff || saveCard) && (
            <CardDescription>
              {importHandoff
                ? "Проверьте поля и заполните пробелы. Координатор получит карточку и выбранные выдержки."
                : saveCard
                  ? "Изменения остаются в этом браузере. Карточку можно согласовать в учебном режиме."
                  : currentUser?.role === "university_pr"
                    ? "Карточка сохранится черновиком и уйдёт координатору на подтверждение. В официальные данные она попадёт после одобрения."
                    : "Новые карточки проходят проверку координатора."}
            </CardDescription>
          )}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-11 shrink-0 sm:size-8"
          onClick={onCancel}
          disabled={isSaving}
          aria-label="Закрыть форму"
        >
          <X className="h-4 w-4" />
        </Button>
      </CardHeader>

      <CardContent>
        {!dbAvailable ? (
          <p className="mb-4 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 ring-1 ring-amber-200">
            Сейчас доступен режим просмотра: база данных недоступна. Новые
            карточки сохранить не получится.
          </p>
        ) : null}

        <form
          className="flex flex-col gap-6"
          aria-labelledby={formId}
          onSubmit={handleSubmit}
        >
          <nav aria-label="Разделы формы" className="flex flex-wrap gap-2">
            {sections.map(({ id, title }) => (
              <a
                key={id}
                href={`#${id}`}
                onClick={(event) => jumpToFormTarget(event, id)}
                className="inline-flex min-h-11 items-center rounded-md border px-3 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
              >
                {title}
              </a>
            ))}
          </nav>

          <section
            aria-labelledby={basicSectionId}
            className="flex min-w-0 flex-col gap-4"
          >
            <h3
              id={basicSectionId}
              tabIndex={-1}
              className={sectionHeadingClassName}
            >
              Основное
            </h3>
            <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <div className="space-y-2">
                <label className="text-sm font-medium" htmlFor="card-title">
                  Название
                </label>
                <Input
                  id="card-title"
                  autoFocus={isEdit}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder={
                    strategyType
                      ? undefined
                      : "Например: Виртуальный тренажёр травмпункта"
                  }
                  required
                />
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium" htmlFor="card-type">
                  Тип карточки
                </label>
                {isEdit || importHandoff ? (
                  <Input id="card-type" value={typeLabel} disabled />
                ) : (
                  <select
                    id="card-type"
                    className={selectClassName}
                    value={
                      type === "custom" && selectedCustomTypeId
                        ? `custom:${selectedCustomTypeId}`
                        : type
                    }
                    onChange={(event) => handleTypeChange(event.target.value)}
                  >
                    <optgroup label="Стандартные типы">
                      {organizationScope !== "chkk" && (
                        <option value="project">Проект / продукт</option>
                      )}
                      {organizationScope !== "rio" && (
                        <option value="laboratory">Лаборатория / объект</option>
                      )}
                      {!organizationScope && (
                        <option value="university">Паспорт вуза</option>
                      )}
                      {currentUser?.role === "admin" && (
                        <option value="campus">Паспорт кампуса</option>
                      )}
                    </optgroup>
                    {availableCustomTypes.length > 0 ? (
                      <optgroup label="Другие типы карточек">
                        {availableCustomTypes.map((customType) => (
                          <option
                            key={customType.id}
                            value={`custom:${customType.id}`}
                          >
                            {customType.name}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </select>
                )}
              </div>
            </div>
            {!strategyType ? (
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="space-y-2">
                  <label
                    className="text-sm font-medium"
                    htmlFor="card-reference"
                  >
                    Эталонное описание
                  </label>
                  <textarea
                    id="card-reference"
                    className={textareaClassName}
                    value={referenceDescription}
                    onChange={(event) =>
                      setReferenceDescription(event.target.value)
                    }
                    placeholder="Проверенная формулировка для статей и релизов"
                    required={type !== "custom"}
                  />
                </div>

                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="card-stop">
                    Ограничения для ИИ (стоп-формула)
                  </label>
                  <textarea
                    id="card-stop"
                    className={textareaClassName}
                    value={stopFormula}
                    onChange={(event) => setStopFormula(event.target.value)}
                    placeholder="Что нельзя утверждать и какие ошибки запрещены"
                    required={type !== "custom"}
                  />
                </div>
              </div>
            ) : null}
          </section>

          <section
            aria-labelledby={detailSectionId}
            className="flex min-w-0 flex-col gap-4"
          >
            <h3
              id={detailSectionId}
              tabIndex={-1}
              className={sectionHeadingClassName}
            >
              {detailSectionTitle}
            </h3>
            {type === "university" ? (
              <div className="flex flex-col gap-4">
                <label
                  className="flex flex-col gap-2 text-sm"
                  htmlFor="passport-university"
                >
                  Вуз
                  <select
                    id="passport-university"
                    className={selectClassName}
                    value={universityId}
                    disabled={
                      isEdit ||
                      (currentUser?.role !== "admin" &&
                        Boolean(currentUser?.universityId))
                    }
                    onChange={(event) => setUniversityId(event.target.value)}
                  >
                    {universities.map((university) => (
                      <option key={university.id} value={university.id}>
                        {university.shortName}
                      </option>
                    ))}
                  </select>
                </label>
                <UniversityMetricsEditor
                  metrics={structuredMetrics}
                  onChange={setStructuredMetrics}
                />
              </div>
            ) : type === "custom" ? (
              <>
                {documentType ? (
                  <OfficialDocumentEditor
                    value={officialDocument}
                    onChange={setOfficialDocument}
                  />
                ) : indicatorType ? (
                  <RoadmapIndicatorEditor
                    enabled={dbAvailable}
                    value={indicator}
                    onChange={setIndicator}
                  />
                ) : selectedCustomType ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    {selectedCustomType.fields.map(renderCustomField)}
                  </div>
                ) : (
                  <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 ring-1 ring-amber-200">
                    Выберите пользовательский тип, чтобы увидеть его поля.
                  </p>
                )}
              </>
            ) : type === "project" ? (
              <>
                <div>
                  <label className="inline-flex min-h-10 items-center gap-2 rounded-full bg-muted/50 px-3 py-1.5 text-xs font-medium sm:min-h-8">
                    <input
                      type="checkbox"
                      checked={isJoint}
                      onChange={(event) => {
                        setIsJoint(event.target.checked);
                        if (event.target.checked && !isEdit) {
                          setInitiatorUniversityId("");
                        } else if (
                          !event.target.checked &&
                          (staffUniversityId ||
                            (!initiatorUniversityId &&
                              organizationScope !== "rio"))
                        ) {
                          setInitiatorUniversityId(defaultUniversityId);
                        }
                      }}
                      className="h-4 w-4 accent-primary"
                    />
                    <Handshake className="h-3.5 w-3.5" />
                    Совместный проект
                  </label>
                </div>

                {isJoint ? (
                  <div className="space-y-3 rounded-2xl bg-primary/5 p-4 ring-1 ring-primary/20">
                    <p className="text-xs leading-relaxed text-foreground/80">
                      Совместный проект хранится одной карточкой в
                      «02_Совместные_проекты» и отображается ссылкой в папках
                      выбранных вузов.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {universities.map((university) => {
                        const selected = participantUniversityIds.includes(
                          university.id
                        );

                        return (
                          <button
                            key={university.id}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => toggleParticipant(university.id)}
                            className={cn(
                              "min-h-10 rounded-full px-3 py-1 text-xs font-medium outline-none ring-1 transition-colors focus-visible:ring-2 focus-visible:ring-primary sm:min-h-8",
                              selected
                                ? "bg-primary text-primary-foreground ring-primary"
                                : "bg-background text-foreground ring-border hover:bg-muted"
                            )}
                          >
                            {university.shortName}
                          </button>
                        );
                      })}
                    </div>
                    {participantUniversityIds.length > 0 ? (
                      <Badge variant="secondary">
                        Участники:{" "}
                        {participantUniversityIds.length > 0
                          ? participantUniversityIds
                              .map(
                                (id) =>
                                  universities.find(
                                    (university) => university.id === id
                                  )?.shortName ?? id
                              )
                              .join(", ")
                          : "не выбраны"}
                      </Badge>
                    ) : null}
                    <div className="flex flex-col gap-2">
                      <label
                        htmlFor="card-external-participants"
                        className="text-sm font-medium"
                      >
                        Внешние участники
                      </label>
                      <Textarea
                        id="card-external-participants"
                        value={externalParticipants}
                        onChange={(event) =>
                          setExternalParticipants(event.target.value)
                        }
                        placeholder="Одна организация в строке"
                        maxLength={6000}
                      />
                      <p className="text-xs text-muted-foreground">
                        Не подставляйте вуз-резидент вместо внешнего соавтора.
                        До отдельного подтверждения внешних участников запись
                        остаётся черновиком.
                      </p>
                    </div>
                  </div>
                ) : null}

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <label
                      className="text-sm font-medium"
                      htmlFor="card-sphere"
                    >
                      Сфера / отрасль
                    </label>
                    <Input
                      id="card-sphere"
                      value={sphere}
                      onChange={(event) => setSphere(event.target.value)}
                      placeholder="Например: Медицина и образование"
                    />
                  </div>

                  <div className="space-y-2">
                    <label
                      className="text-sm font-medium"
                      htmlFor="card-initiator"
                    >
                      Вуз-инициатор
                    </label>
                    <select
                      id="card-initiator"
                      className={selectClassName}
                      value={initiatorUniversityId}
                      disabled={!isJoint && Boolean(staffUniversityId)}
                      onChange={(event) =>
                        setInitiatorUniversityId(event.target.value)
                      }
                    >
                      {isJoint ? (
                        <option value="">
                          Совместная инициатива, отдельный инициатор не
                          установлен
                        </option>
                      ) : organizationScope === "rio" ? (
                        <option value="">АНО «РИОН»</option>
                      ) : null}
                      {(isJoint ? universities : availableUniversities).map(
                        (university) => (
                          <option key={university.id} value={university.id}>
                            {university.shortName}
                          </option>
                        )
                      )}
                    </select>
                  </div>

                  <div className="space-y-2">
                    <label
                      className="text-sm font-medium"
                      htmlFor="card-coexecutors"
                    >
                      Соисполнители
                    </label>
                    <Input
                      id="card-coexecutors"
                      value={coExecutors}
                      onChange={(event) => setCoExecutors(event.target.value)}
                      placeholder="Вузы и организации через запятую"
                    />
                  </div>

                  <div className="space-y-2">
                    <label
                      className="text-sm font-medium"
                      htmlFor="card-industrial-partner"
                    >
                      Индустриальный партнёр
                    </label>
                    <Input
                      id="card-industrial-partner"
                      value={industrialPartner}
                      onChange={(event) =>
                        setIndustrialPartner(event.target.value)
                      }
                      placeholder="Организация-партнёр"
                    />
                  </div>

                  <div className="space-y-2">
                    <label
                      className="text-sm font-medium"
                      htmlFor="card-readiness"
                    >
                      Стадия готовности
                    </label>
                    <select
                      id="card-readiness"
                      className={selectClassName}
                      value={readinessStage}
                      onChange={(event) =>
                        setReadinessStage(event.target.value)
                      }
                    >
                      {READINESS_STAGES.map((stage) => (
                        <option key={stage} value={stage}>
                          {stage}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-2">
                    <label
                      className="text-sm font-medium"
                      htmlFor="card-contour"
                    >
                      Контур
                    </label>
                    <select
                      id="card-contour"
                      className={selectClassName}
                      value={contour}
                      onChange={(event) => setContour(event.target.value)}
                    >
                      {CONTOURS.map((item) => (
                        <option key={item} value={item}>
                          {item}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="card-figures">
                    Подтверждённые цифры
                  </label>
                  <textarea
                    id="card-figures"
                    className={textareaClassName}
                    value={confirmedFigures}
                    onChange={(event) =>
                      setConfirmedFigures(event.target.value)
                    }
                    placeholder="Каждый факт с новой строки"
                  />
                </div>
              </>
            ) : type === "campus" ? (
              <>
                <div className="grid gap-4 lg:grid-cols-2">
                  <CampusMetricsEditor
                    rows={campusMetrics}
                    onChange={setCampusMetrics}
                  />

                  <div className="space-y-2">
                    <label
                      className="text-sm font-medium"
                      htmlFor="campus-tariffs"
                    >
                      Тарифы
                    </label>
                    <textarea
                      id="campus-tariffs"
                      className={textareaClassName}
                      value={campusTariffs}
                      onChange={(event) => setCampusTariffs(event.target.value)}
                      placeholder="Название тарифа | значение"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Каждый тариф с новой строки: название и значение через
                      символ «|».
                    </p>
                  </div>

                  <div className="space-y-2">
                    <label
                      className="text-sm font-medium"
                      htmlFor="campus-legal-entities"
                    >
                      Юрлица
                    </label>
                    <textarea
                      id="campus-legal-entities"
                      className={textareaClassName}
                      value={campusLegalEntities}
                      onChange={(event) =>
                        setCampusLegalEntities(event.target.value)
                      }
                      placeholder="Название | роль"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Каждое юрлицо с новой строки: название и роль через символ
                      «|».
                    </p>
                  </div>

                  <div className="space-y-2">
                    <label
                      className="text-sm font-medium"
                      htmlFor="campus-stop-list"
                    >
                      Стоп-лист частых ошибок
                    </label>
                    <textarea
                      id="campus-stop-list"
                      className={textareaClassName}
                      value={campusStopList}
                      onChange={(event) =>
                        setCampusStopList(event.target.value)
                      }
                      placeholder="Каждое ограничение с новой строки"
                    />
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <label
                      className="text-sm font-medium"
                      htmlFor="card-affiliation"
                    >
                      Принадлежность
                    </label>
                    <Input
                      id="card-affiliation"
                      value={affiliation}
                      onChange={(event) => setAffiliation(event.target.value)}
                      placeholder="Вуз или организация"
                    />
                  </div>

                  <div className="space-y-2">
                    <label
                      className="text-sm font-medium"
                      htmlFor="card-partner"
                    >
                      Партнёр
                    </label>
                    <Input
                      id="card-partner"
                      value={partner}
                      onChange={(event) => setPartner(event.target.value)}
                      placeholder="Индустриальный или научный партнёр"
                    />
                  </div>

                  <div className="space-y-2">
                    <label className="text-sm font-medium" htmlFor="card-head">
                      Руководитель
                    </label>
                    <Input
                      id="card-head"
                      value={head}
                      onChange={(event) => setHead(event.target.value)}
                      placeholder="Имя и должность"
                    />
                  </div>

                  <div className="space-y-2">
                    <label
                      className="text-sm font-medium"
                      htmlFor="card-placement-status"
                    >
                      Статус размещения{" "}
                      <span className="text-destructive">*</span>
                    </label>
                    <select
                      id="card-placement-status"
                      className={cn(
                        selectClassName,
                        !placementStatus && "border-destructive/50"
                      )}
                      value={placementStatus}
                      onChange={(event) =>
                        setPlacementStatus(
                          event.target.value as PlacementStatus | ""
                        )
                      }
                      required
                    >
                      <option value="">— выберите статус —</option>
                      {PLACEMENT_STATUSES.map((status) => (
                        <option key={status} value={status}>
                          {placementStatusLabels[status]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-2">
                  <label
                    className="text-sm font-medium"
                    htmlFor="card-placement-details"
                  >
                    Адрес / корпус, год или год открытия
                  </label>
                  <Input
                    id="card-placement-details"
                    value={placementDetails}
                    onChange={(event) =>
                      setPlacementDetails(event.target.value)
                    }
                    placeholder="Действует на площадке вуза (адрес, корпус, с какого года) или Планируется к открытию в УНК кампуса (год)"
                  />
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <label
                      className="text-sm font-medium"
                      htmlFor="card-directions"
                    >
                      Направления работ
                    </label>
                    <textarea
                      id="card-directions"
                      className={textareaClassName}
                      value={workDirections}
                      onChange={(event) =>
                        setWorkDirections(event.target.value)
                      }
                      placeholder="Каждое направление с новой строки"
                    />
                  </div>

                  <div className="space-y-2">
                    <label
                      className="text-sm font-medium"
                      htmlFor="card-equipment"
                    >
                      Оборудование
                    </label>
                    <textarea
                      id="card-equipment"
                      className={textareaClassName}
                      value={equipment}
                      onChange={(event) => setEquipment(event.target.value)}
                      placeholder="Каждая единица оборудования с новой строки"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <label
                    className="text-sm font-medium"
                    htmlFor="card-indicators"
                  >
                    Подтверждённые показатели
                  </label>
                  <textarea
                    id="card-indicators"
                    className={textareaClassName}
                    value={confirmedIndicators}
                    onChange={(event) =>
                      setConfirmedIndicators(event.target.value)
                    }
                    placeholder="Каждый показатель с новой строки"
                  />
                </div>
              </>
            )}
          </section>

          {!strategyType ? (
            <section
              aria-labelledby={evidenceSectionId}
              className="flex min-w-0 flex-col gap-4"
            >
              <h3
                id={evidenceSectionId}
                tabIndex={-1}
                className={sectionHeadingClassName}
              >
                {evidenceSectionTitle}
              </h3>
              <KnowledgeEvidenceFields
                sources={sources}
                facts={verifiedFacts}
                reason={changeReason}
                onSourcesChange={setSources}
                onFactsChange={setVerifiedFacts}
                onReasonChange={setChangeReason}
              />
              {type === "project" || type === "laboratory" ? (
                <StrategyLinksEditor
                  enabled={dbAvailable}
                  links={strategyLinks}
                  onChange={setStrategyLinks}
                />
              ) : null}
            </section>
          ) : null}

          <section
            aria-labelledby={responsibilitySectionId}
            className="flex min-w-0 flex-col gap-4"
          >
            <h3
              id={responsibilitySectionId}
              tabIndex={-1}
              className={sectionHeadingClassName}
            >
              Ответственные и папка
            </h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <label className="text-sm font-medium" htmlFor="card-owners">
                  {strategyType ? "Ответственные" : "Владельцы карточки"}
                </label>
                <Textarea
                  id="card-owners"
                  aria-describedby="card-owners-hint"
                  rows={2}
                  value={owners}
                  onChange={(event) => setOwners(event.target.value)}
                  placeholder="Имя, вуз или название организации"
                  disabled={isEdit && currentUser?.role !== "admin"}
                  required
                />
                <p
                  id="card-owners-hint"
                  className="text-[11px] text-muted-foreground"
                >
                  {isEdit && currentUser?.role !== "admin"
                    ? "Владельцев карточки меняет только координатор"
                    : "Укажите каждого владельца с новой строки"}
                </p>
              </div>

              {type === "custom" ? (
                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="card-folder">
                    Папка хранения
                  </label>
                  <select
                    id="card-folder"
                    className={selectClassName}
                    value={folderId}
                    disabled
                  >
                    <option value={folderId}>
                      {selectedCustomType?.name ?? "Пользовательский тип"}
                    </option>
                  </select>
                  <p className="text-[11px] text-muted-foreground">
                    {cardOrganizationScope === "chkk"
                      ? "Карточка появится в папке «Строительство и размещение»."
                      : "Карточка появится в разделе «Другие типы карточек»."}
                  </p>
                </div>
              ) : type === "campus" ||
                type === "university" ||
                organizationScope === "chkk" ? (
                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="card-folder">
                    Папка хранения
                  </label>
                  <Input
                    id="card-folder"
                    value={
                      type === "university"
                        ? `${universities.find((university) => university.id === universityId)?.shortName ?? universityId} / Паспорт_и_спикеры`
                        : "00_Кампус_общие_параметры"
                    }
                    disabled
                  />
                  <p className="text-[11px] text-muted-foreground">
                    {type === "university"
                      ? "Показатели хранятся в паспорте выбранного вуза."
                      : organizationScope === "chkk"
                        ? "Объекты и строительные параметры УНК."
                        : "Общий паспорт кампуса редактирует координатор."}
                  </p>
                </div>
              ) : type === "project" ? (
                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="card-folder">
                    Папка хранения
                  </label>
                  <Input
                    id="card-folder"
                    value={
                      isJoint
                        ? "02_Совместные_проекты"
                        : initiatorUniversityId
                          ? `${universities.find((university) => university.id === initiatorUniversityId)?.shortName} / Продукты_и_проекты`
                          : "04_Проекты_РИОН"
                    }
                    disabled
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  <label className="text-sm font-medium" htmlFor="card-folder">
                    Папка хранения
                  </label>
                  <select
                    id="card-folder"
                    className={selectClassName}
                    value={folderId}
                    onChange={(event) => setFolderId(event.target.value)}
                    disabled={isEdit && currentUser?.role !== "admin"}
                  >
                    {availableUniversities.map((university) => (
                      <option
                        key={university.id}
                        value={folderIds.subfolder(
                          university.id,
                          "infrastructure"
                        )}
                      >
                        {university.shortName} / Инфраструктура_и_лаборатории
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            {currentUser?.role === "admin" && type !== "campus" && (
              <details className="rounded-lg border px-4">
                <summary className="cursor-pointer rounded-sm py-3 font-medium focus-visible:outline-2 focus-visible:outline-ring">
                  Персональный доступ к правке
                </summary>
                <div className="flex flex-col items-start gap-2 pt-1 pb-4">
                  <label
                    className="text-sm font-medium"
                    htmlFor="card-owner-accounts"
                  >
                    Аккаунты сотрудников
                  </label>
                  <select
                    id="card-owner-accounts"
                    multiple
                    size={4}
                    className={cn(selectClassName, "h-auto")}
                    aria-describedby="card-owner-accounts-hint"
                    value={ownerIds ?? []}
                    onChange={(event) => {
                      setOwnerIds(
                        Array.from(
                          event.currentTarget.selectedOptions,
                          (option) => option.value
                        )
                      );
                      setOwnerAssignmentEdited(true);
                    }}
                  >
                    {ownerCandidates
                      .filter((candidate) =>
                        canAssignCardOwner(candidate, {
                          type,
                          folderId:
                            type === "custom" && selectedCustomType
                              ? customFolderId
                              : type === "university"
                                ? folderIds.subfolder(universityId, "passport")
                                : type === "project"
                                  ? projectFolderId
                                  : folderId,
                          organizationScope: cardOrganizationScope,
                          requiredApprovalUniversityIds:
                            initialCard?.requiredApprovalUniversityIds,
                          owners: [],
                          universityId:
                            type === "custom"
                              ? customCard?.universityId
                              : universityId,
                          initiatorUniversityId,
                          isJoint,
                          participantUniversityIds,
                        })
                      )
                      .map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>
                          {candidate.ownershipLabel} ({candidate.id})
                        </option>
                      ))}
                  </select>
                  <p
                    id="card-owner-accounts-hint"
                    className="text-xs text-muted-foreground"
                  >
                    {isEdit && ownerIds === undefined
                      ? "У старой карточки доступ указан подписью. Выберите аккаунты, чтобы закрепить его за сотрудниками."
                      : "Подписи владельцев видны в карточке. Персональное право правки задаётся аккаунтами."}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setOwnerIds([]);
                      setOwnerAssignmentEdited(true);
                    }}
                  >
                    Снять персональные назначения
                  </Button>
                </div>
              </details>
            )}
          </section>

          <div
            id={actionsId}
            role="group"
            aria-label="Действия с формой"
            data-knowledge-card-form-actions
            tabIndex={-1}
            className="flex min-w-0 scroll-mt-[var(--atlas-sticky-offset,5.5rem)] flex-col gap-2 rounded-xl border p-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            {formError ? (
              <Alert
                ref={focusFormError}
                tabIndex={-1}
                variant="destructive"
                className="scroll-mt-[var(--atlas-sticky-offset,5.5rem)]"
              >
                {formError}
              </Alert>
            ) : null}
            <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2 sm:flex sm:flex-wrap sm:justify-end">
              <Button
                type="button"
                variant="outline"
                className="min-h-11 h-auto whitespace-normal"
                onClick={onCancel}
                disabled={isSaving}
              >
                Отмена
              </Button>
              <Button
                type="submit"
                className="min-h-11 h-auto whitespace-normal"
                disabled={isSaving || !dbAvailable}
              >
                {isSaving
                  ? "Сохраняем..."
                  : strategyType || importHandoff
                    ? "Отправить на подтверждение"
                    : isEdit
                      ? "Сохранить изменения"
                      : "Сохранить карточку"}
              </Button>
            </div>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
