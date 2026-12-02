"use client";

import { useMemo, useState } from "react";
import {
  ChevronRight,
  FolderOpen,
} from "lucide-react";

import { getFolderDisplayName } from "./folder-labels";
import { Badge } from "@/components/ui/badge";
import {
  getCardsForFolder,
  folderIds,
  type KnowledgeCard,
  type KnowledgeFolderNode,
} from "@/lib/knowledge";
import { cn } from "@/lib/utils";
import { getFolderIcon } from "./knowledge-icons";

type KnowledgeTreeProps = {
  cards: KnowledgeCard[];
  tree: KnowledgeFolderNode[];
  selectedFolderId: string;
  onSelect: (folderId: string) => void;
};

export function KnowledgeTree({
  cards,
  tree,
  selectedFolderId,
  onSelect,
}: KnowledgeTreeProps) {
  const [collapsed, setCollapsed] = useState(() => {
    const universities = tree.find((node) => node.kind === "universities-root");
    return new Set(
      universities?.children
        ?.filter(
          (node) =>
            selectedFolderId !== node.id &&
            !selectedFolderId.startsWith(`${node.id}/`)
        )
        .map((node) => node.id)
    );
  });
  const [lastSelectedFolder, setLastSelectedFolder] = useState(selectedFolderId);
  if (lastSelectedFolder !== selectedFolderId) {
    setLastSelectedFolder(selectedFolderId);
    const branches = new Set(
      [...collapsed].filter(
        (id) => selectedFolderId !== id && !selectedFolderId.startsWith(`${id}/`)
      )
    );
    if (branches.size !== collapsed.size) setCollapsed(branches);
  }

  const counts = useMemo(() => {
    const result = new Map<string, number>();

    const visit = (nodes: KnowledgeFolderNode[]) => {
      for (const node of nodes) {
        result.set(node.id, getCardsForFolder(node.id, cards, tree).length);
        if (node.children) visit(node.children);
      }
    };

    visit(tree);
    return result;
  }, [cards, tree]);

  const renderNode = (node: KnowledgeFolderNode, depth: number) => {
    const Icon = getFolderIcon(node);
    const name = getFolderDisplayName(node);
    const hasChildren = Boolean(node.children?.length);
    const isExpanded = !collapsed.has(node.id);
    const isSelected = selectedFolderId === node.id;
    const count = counts.get(node.id) ?? 0;

    return (
      <li key={node.id} data-tree-depth={depth}>
        <div
          data-selected={isSelected}
          className={cn(
            "data-tree-row flex items-center gap-1 rounded-lg transition-colors",
            isSelected ? "bg-primary/10" : "hover:bg-muted/60"
          )}
        >
          {hasChildren ? (
            <button
              type="button"
              aria-label={`${isExpanded ? "Свернуть" : "Развернуть"} папку «${name}»`}
              aria-expanded={isExpanded}
              className="flex h-10 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-primary lg:h-8 lg:w-6"
              onClick={() =>
                setCollapsed((current) => {
                  const next = new Set(current);
                  if (next.has(node.id)) next.delete(node.id);
                  else next.add(node.id);
                  return next;
                })
              }
            >
              <ChevronRight
                className={cn(
                  "h-3.5 w-3.5 transition-transform duration-200",
                  isExpanded && "rotate-90"
                )}
              />
            </button>
          ) : (
            <span className="h-10 w-8 shrink-0 lg:h-8 lg:w-6" />
          )}

          <button
            type="button"
            aria-current={isSelected ? "true" : undefined}
            onClick={() => {
              if (!isSelected && hasChildren && !isExpanded) {
                setCollapsed((current) => {
                  const next = new Set(current);
                  next.delete(node.id);
                  return next;
                });
              }
              onSelect(node.id);
            }}
            className={cn(
              "flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-md py-1.5 text-left text-[13px] leading-tight outline-none focus-visible:ring-2 focus-visible:ring-primary lg:min-h-8",
              isSelected
                ? "font-semibold text-primary"
                : "font-medium text-foreground/80"
            )}
          >
            <Icon
              aria-hidden="true"
              className={cn(
                "h-4 w-4 shrink-0",
                isSelected ? "text-primary" : "text-muted-foreground"
              )}
            />
            <span className="min-w-0 break-words" title={name}>
              {name}
            </span>
          </button>

          {(!node.universityId || node.id !== folderIds.subfolder(node.universityId, "articles")) ? (
            <Badge
              variant="secondary"
              className="h-5 min-w-5 justify-center px-1.5 text-[10px] text-muted-foreground"
            >
              {count}
            </Badge>
          ) : null}
        </div>

        {hasChildren && isExpanded ? (
          <ul className="data-tree-branch mt-0.5 space-y-0.5">
            {node.children?.map((child) => renderNode(child, depth + 1))}
          </ul>
        ) : null}
      </li>
    );
  };

  return (
    <nav aria-label="Разделы справочника">
      <div className="mb-2 flex items-center gap-2 px-2 text-xs font-semibold text-muted-foreground">
        <FolderOpen className="h-3.5 w-3.5" />
        Разделы справочника
      </div>
      <ul className="space-y-1">{tree.map((node) => renderNode(node, 0))}</ul>
    </nav>
  );
}
