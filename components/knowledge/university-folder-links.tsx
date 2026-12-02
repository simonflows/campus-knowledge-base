import { ArrowUpRight } from "lucide-react";
import { AppLink } from "@/components/navigation/workspace-navigation";
import type { KnowledgeFolderNode } from "@/lib/knowledge";
import { getFolderDisplayName } from "./folder-labels";
import { getFolderIcon } from "./knowledge-icons";

export function UniversityFolderLinks({
  folder,
}: {
  folder: KnowledgeFolderNode;
}) {
  return (
    <nav aria-label="Разделы вуза" className="data-folder-navigation">
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {folder.children?.map((child) => {
          const Icon = getFolderIcon(child);
          return (
            <li key={child.id} className="min-w-0">
              <AppLink
                href={`/knowledge?folder=${encodeURIComponent(child.id)}`}
                className="group flex h-full min-w-0 items-start gap-3 rounded-lg border bg-background p-3 text-sm transition-colors hover:border-primary/45 hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <Icon
                  className="mt-0.5 size-4 shrink-0 text-primary"
                  aria-hidden="true"
                />
                <span className="min-w-0 grow">
                  <strong className="block font-semibold">
                    {getFolderDisplayName(child)}
                  </strong>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {child.description}
                  </span>
                </span>
                <ArrowUpRight
                  className="mt-0.5 size-4 shrink-0 text-primary"
                  aria-hidden="true"
                />
              </AppLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
