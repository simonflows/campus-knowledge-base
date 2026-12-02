import {
  OFFICIAL_DOCUMENT_TYPE_ID,
  ROADMAP_INDICATOR_TYPE_ID,
} from "@/lib/strategy";
import {
  buildKnowledgeTree,
  type CardTypeDefinition,
  folderIds,
  getFolderPath,
  type KnowledgeFolderNode,
} from "@/lib/knowledge";

export function getFolderDisplayName(folder: KnowledgeFolderNode): string {
  if (folder.id === folderIds.campus) return "О кампусе";
  if (folder.id === folderIds.chkkParameters)
    return "Строительство и размещение";
  if (folder.id === folderIds.rioProjects) return "Проекты АНО «РИОН»";
  if (folder.id === folderIds.customRoot) return "Другие типы карточек";
  if (folder.id === folderIds.customType(OFFICIAL_DOCUMENT_TYPE_ID))
    return "Официальные документы";
  if (folder.id === folderIds.customType(ROADMAP_INDICATOR_TYPE_ID))
    return "Показатели";
  if (folder.id === folderIds.universities) return "Вузы-резиденты";
  if (folder.kind === "custom-type") return folder.name;

  return folder.name.replace(/^\d+_/, "").replaceAll("_", " ");
}

/** Group the public directory without changing the persistent folders or Disk paths. */
export function buildDirectoryTree(types: CardTypeDefinition[]) {
  const tree = buildKnowledgeTree(types);
  const custom = tree.find((node) => node.id === folderIds.customRoot);
  if (!custom?.children) return tree;
  const documentsId = folderIds.customType(OFFICIAL_DOCUMENT_TYPE_ID);
  const indicatorsId = folderIds.customType(ROADMAP_INDICATOR_TYPE_ID);
  const documents = custom.children.find((node) => node.id === documentsId);
  const indicators = custom.children.find((node) => node.id === indicatorsId);
  return tree
    .map((node) => {
      if (node.id === folderIds.campus && indicators)
        return { ...node, children: [...(node.children ?? []), indicators] };
      if (node.id === folderIds.customRoot)
        return {
          ...node,
          children: custom.children?.filter(
            (child) => child.id !== documentsId && child.id !== indicatorsId
          ),
        };
      return node;
    })
    .concat(documents ? [documents] : []);
}

export function getFolderDisplayPath(
  folderId: string,
  tree: KnowledgeFolderNode[]
): string {
  const path = getFolderPath(folderId, tree);
  return path.length > 0
    ? path.map(getFolderDisplayName).join(" / ")
    : folderId;
}
