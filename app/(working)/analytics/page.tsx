import "@/app/data-workspaces.css";

import { AnalyticsWorkspace } from "@/components/analytics/analytics-workspace";
import { DistributionWorkspace } from "@/components/analytics/distribution-workspace";
import { StorageUnavailable } from "@/components/storage-unavailable";
import { getSessionUser } from "@/lib/auth-server";
import { canUseStaffWorkflow } from "@/lib/auth";
import { getAnalyticsExamples } from "@/lib/analytics";
import { showFlashAssist } from "@/lib/flash-assist";
import { getReadableStorageMode } from "@/lib/runtime-storage-policy";
import { getAllCardTypes, getCanonicalKnowledgeCards } from "@/lib/models";
import { notFound, redirect } from "next/navigation";
import { distributionSelectionSchema } from "@/lib/distribution-contract";

export const dynamic = "force-dynamic";

export default async function AnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [user, params] = await Promise.all([getSessionUser(), searchParams]);
  if (!user || user.role === "guest")
    redirect("/login?next=/analytics&reason=staff");
  const distributionAvailable = canUseStaffWorkflow(user);
  if (params.tab === "distribution") {
    if (!distributionAvailable) notFound();
    const initial = distributionSelectionSchema.safeParse({
      kind: params.kind,
      id: params.id,
      revision: params.revision,
    }).data;
    return <DistributionWorkspace key={user.id} initial={initial} />;
  }
  const data = await Promise.all([
    getCanonicalKnowledgeCards(),
    getReadableStorageMode(),
    getAllCardTypes(),
  ]).catch(() => null);
  if (!data) return <StorageUnavailable title="Аналитика кампуса" />;
  const [cards, mode, types] = data;
  return (
    <AnalyticsWorkspace
      cardsCount={cards.length}
      dbAvailable={mode !== "static-export"}
      flashAssistAvailable={showFlashAssist(user)}
      distributionAvailable={distributionAvailable}
      dynamicExamples={getAnalyticsExamples(cards, types)}
    />
  );
}
