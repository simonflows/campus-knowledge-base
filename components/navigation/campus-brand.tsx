import { cn } from "@/lib/utils";

export function CampusMark({ className }: { className?: string }) {
  return (
    <svg
      className={cn("canon-brand-mark", className)}
      width={40}
      height={40}
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
    >
      <use href="/icon.svg#foot" />
      <use href="/icon.svg#spine" />
      <use href="/icon.svg#arm" />
    </svg>
  );
}

export function CampusBrand() {
  return (
    <span className="atlas-brand">
      <CampusMark />
      <span>
        <strong>Канон</strong>
        <small>Кампус «Южный Урал»</small>
      </span>
    </span>
  );
}
