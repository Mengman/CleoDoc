import { useEffect, useState, type ReactNode } from "react";

import type { ProjectActivityEvent } from "../../shared/desktop-api.js";
import { FeatureArea } from "./components/FeatureArea.js";
import { PrimaryNavigation } from "./components/PrimaryNavigation.js";
import { StatusBar } from "./components/StatusBar.js";
import { WindowTitlebar } from "./components/WindowTitlebar.js";
import { useDesktopState } from "./hooks/useDesktopState.js";
import { useMaterialImports } from "./hooks/useMaterialImports.js";
import type { NavigationId } from "./ui-types.js";

export function App(): ReactNode {
  // Compose the window chrome, global navigation, feature workspace, and import status entry.
  // 1. Keep the import monitor at window level because the status bar is always visible.
  // 2. Open the material sidebar together with the import history so the panel can render.
  // 3. Delegate failed-import cleanup to the desktop API because only Main touches project files.
  const [activeNavigation, setActiveNavigation] = useState<NavigationId>("works");
  const [importsExpanded, setImportsExpanded] = useState(false);
  const [projectActivity, setProjectActivity] = useState<ProjectActivityEvent | null>(null);
  const desktopState = useDesktopState();
  const projectId =
    desktopState.projectState.status === "open" ? desktopState.projectState.project.id : null;
  const materialImports = useMaterialImports(projectId);

  useEffect(() => {
    setProjectActivity(null);
    if (projectId === null) return () => undefined;
    return window.cleodoc.onProjectActivityChanged((event) => {
      if (event.projectId === projectId) setProjectActivity(event);
    });
  }, [projectId]);

  const activityLabel =
    projectActivity === null
      ? null
      : projectActivity.pendingApprovalCount > 0
        ? "等待授权"
        : projectActivity.activeChatCount > 0
          ? "主笔运行中"
          : null;

  function toggleMaterialImports(): void {
    // Expand the import history inside the material sidebar or collapse the currently open panel.
    materialImports.acknowledgeStatus();
    if (importsExpanded && activeNavigation === "materials") {
      setImportsExpanded(false);
      return;
    }
    setActiveNavigation("materials");
    setImportsExpanded(true);
  }

  async function cleanupMaterialImport(taskId: string): Promise<boolean> {
    // Remove the material that one failed import left behind through the validated desktop API.
    const result = await window.cleodoc.cleanupMaterialImport({ taskId });
    return result.outcome === "success";
  }

  return (
    <div className="app-shell grid size-full min-w-[1120px] grid-rows-[40px_minmax(0,1fr)_22px] bg-background text-foreground">
      <WindowTitlebar projectState={desktopState.projectState} />
      <div className="app-body grid min-h-0 min-w-0 grid-cols-[68px_minmax(0,1fr)]">
        <PrimaryNavigation activeNavigation={activeNavigation} onSelect={setActiveNavigation} />
        <FeatureArea
          activeNavigation={activeNavigation}
          projectState={desktopState.projectState}
          materialImportTasks={materialImports.tasks}
          importsExpanded={importsExpanded}
          onToggleMaterialImports={toggleMaterialImports}
          onCleanupMaterialImport={cleanupMaterialImport}
        />
      </div>
      <StatusBar
        activityLabel={activityLabel}
        importStatusLabel={materialImports.statusLabel}
        importsExpanded={importsExpanded}
        onToggleMaterialImports={toggleMaterialImports}
      />
    </div>
  );
}
