import { Skeleton } from "@/components/ui/skeleton";

export function MediaLoading({
  pending,
  label,
  className,
}: {
  pending: boolean;
  label: string;
  className: string;
}) {
  return (
    <>
      <p className={pending ? "text-sm text-muted-foreground" : "sr-only"} role="status" aria-atomic="true">
        {pending ? label : null}
      </p>
      {pending && <Skeleton className={className} aria-hidden="true" />}
    </>
  );
}
