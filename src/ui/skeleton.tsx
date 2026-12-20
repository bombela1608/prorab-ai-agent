import { cn } from "./cn";
import { t } from "./messages";

export type SkeletonVariant = "text" | "table" | "page" | "block" | "list";

function Bar({ className }: { className?: string }) {
  return <div className={cn("skeleton-shape rounded-control bg-surface-muted", className)} />;
}

/**
 * Shape of the content while it loads. It appears only after 200 ms, so fast pages never flash.
 * No full-page spinners. See docs/ui/components.md#skeleton.
 */
export function Skeleton({ variant = "block", rows = 5, className }: { variant?: SkeletonVariant; rows?: number; className?: string }) {
  return (
    <div role="status" aria-label={t("common.loading")} className={cn("skeleton-delayed", className)}>
      {variant === "text" && (
        <div className="space-y-2">
          <Bar className="h-4 w-3/4" />
          <Bar className="h-4 w-1/2" />
        </div>
      )}
      {variant === "block" && <Bar className="h-24 w-full" />}
      {variant === "list" && (
        <div className="space-y-3">
          {Array.from({ length: rows }, (_, index) => (
            <div key={index} className="flex gap-4">
              <Bar className="h-5 flex-[2]" />
              <Bar className="h-5 flex-1" />
            </div>
          ))}
        </div>
      )}
      {(variant === "table" || variant === "page") && (
        <div className="space-y-4">
          {variant === "page" && (
            <div className="flex items-center justify-between gap-4">
              <Bar className="h-8 w-48" />
              <Bar className="h-9 w-32" />
            </div>
          )}
          {variant === "page" && <Bar className="h-9 w-full max-w-sm" />}
          <div className="rounded-card border border-border bg-surface p-4">
            <div className="space-y-3">
              {Array.from({ length: rows }, (_, index) => (
                <div key={index} className="flex gap-4">
                  <Bar className="h-5 flex-[2]" />
                  <Bar className="h-5 flex-1" />
                  <Bar className="hidden h-5 flex-1 sm:block" />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
