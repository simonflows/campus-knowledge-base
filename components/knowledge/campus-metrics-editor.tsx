import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CampusMetric } from "@/lib/knowledge";

export function CampusMetricsEditor({
  rows,
  onChange,
}: {
  rows: CampusMetric[];
  onChange: (rows: CampusMetric[]) => void;
}) {
  const update = (index: number, patch: Partial<CampusMetric>) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return (
    <div className="space-y-3">
      <h3 className="text-sm font-medium">Показатели кампуса</h3>
      {rows.map((metric, i) => (
        <fieldset key={i} className="grid gap-2 rounded-xl border p-3">
          <legend className="px-1 text-xs">Показатель {i + 1}</legend>
          {(
            [
              ["label", "Название"],
              ["value", "Значение"],
              ["note", "Пояснение"],
            ] as const
          ).map(([field, label]) => (
            <label key={field} className="text-sm">
              {label}
              <Input
                value={metric[field]}
                onChange={(e) => update(i, { [field]: e.target.value })}
              />
            </label>
          ))}
          <label className="text-sm">
            Ссылка на документ-основание
            <Input
              type="url"
              value={metric.basis?.url ?? ""}
              placeholder="https://…"
              onChange={(e) =>
                update(i, {
                  basis:
                    e.target.value || metric.basis?.locator
                      ? { ...metric.basis, url: e.target.value }
                      : undefined,
                })
              }
            />
          </label>
          {metric.basis?.url && (
            <label className="text-sm">
              Формат источника
              <select
                className="block h-10 w-full rounded-md border bg-background px-2"
                value={
                  /\.pdf(?:[?#]|$)/iu.test(metric.basis.url)
                    ? "pdf"
                    : (metric.basis.format ?? "web")
                }
                disabled={/\.pdf(?:[?#]|$)/iu.test(metric.basis.url)}
                onChange={(e) =>
                  update(i, {
                    basis: {
                      ...metric.basis!,
                      format: e.target.value === "pdf" ? "pdf" : "web",
                    },
                  })
                }
              >
                <option value="web">Веб-страница или другой документ</option>
                <option value="pdf">PDF-документ</option>
              </select>
            </label>
          )}
          <label className="text-sm">
            Страница или пункт документа
            <Input
              value={metric.basis?.locator ?? ""}
              placeholder="Например, с. 12 или п. 2.4"
              onChange={(e) =>
                update(i, {
                  basis:
                    e.target.value || metric.basis?.url
                      ? {
                          ...metric.basis,
                          url: metric.basis?.url ?? "",
                          locator: e.target.value,
                        }
                      : undefined,
                })
              }
            />
          </label>
          <Button
            type="button"
            variant="ghost"
            className="justify-self-start"
            onClick={() => onChange(rows.filter((_, n) => n !== i))}
          >
            Убрать показатель {i + 1}
          </Button>
        </fieldset>
      ))}
      <Button
        type="button"
        variant="outline"
        onClick={() => onChange([...rows, { label: "", value: "", note: "" }])}
      >
        Добавить показатель
      </Button>
    </div>
  );
}
