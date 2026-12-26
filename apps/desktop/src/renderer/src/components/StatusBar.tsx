import { Loader as LoaderIcon } from "lucide-react";
import type { ReactNode } from "react";

export interface StatusBarProps {
  readonly activityLabel?: string | null;
  readonly importStatusLabel?: string | null;
  readonly importsExpanded?: boolean;
  readonly onToggleMaterialImports?: () => void;
}

export function StatusBar({
  activityLabel = null,
  importStatusLabel = null,
  importsExpanded = false,
  onToggleMaterialImports = () => undefined,
}: StatusBarProps): ReactNode {
  // Render the ready state and the transient material import status in the bottom bar.
  // 1. Keep the previous fixed ready indicator while no import status is pending attention.
  // 2. Offer one status-bar control that opens or collapses the material import history panel.
  return (
    <footer
      className="col-span-full row-start-3 flex min-w-0 items-center gap-3 bg-primary px-3 text-[10px] text-primary-foreground"
      role="status"
      aria-live="polite"
    >
      <span className="inline-flex items-center gap-1.5">
        <i className="size-1.5 rounded-full bg-success" />
        就绪
      </span>
      {activityLabel === null ? undefined : (
        <span className="inline-flex items-center gap-1.5 text-[10px] text-primary-foreground/90">
          {activityLabel}
        </span>
      )}
      {importStatusLabel === null ? undefined : (
        <button
          type="button"
          className="inline-flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[10px] text-primary-foreground hover:bg-accent hover:text-accent-foreground [&>svg]:size-3"
          aria-expanded={importsExpanded}
          aria-label="显示或隐藏导入历史"
          onClick={onToggleMaterialImports}
        >
          <LoaderIcon className="animate-spin" />
          <span className="overflow-hidden text-ellipsis whitespace-nowrap">
            {importStatusLabel}
          </span>
        </button>
      )}
    </footer>
  );
}
