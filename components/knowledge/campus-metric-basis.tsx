import type { CampusMetric } from "@/lib/knowledge";
import { evidenceUrlSchema } from "@/lib/strategy";

export function CampusMetricBasis({ metric }: { metric: CampusMetric }) {
  const basis = metric.basis;
  if (!basis || !evidenceUrlSchema.safeParse(basis.url).success) {
    return (
      <span className="block text-xs">Документ-основание пока не указан.</span>
    );
  }
  return (
    <a
      className="block underline underline-offset-4"
      href={basis.url}
      target="_blank"
      rel="noopener noreferrer"
    >
      Документ-основание{basis.locator ? ` · ${basis.locator}` : ""}
    </a>
  );
}
