import { useEffect, useRef, useState, type ReactNode } from "react";

import type { DesktopProjectState, MaterialImportTask } from "../../../shared/desktop-api.js";
import type { NavigationId } from "../ui-types.js";
import { CreativeWorkspace } from "./creative/CreativeWorkspace.js";
import { documentTabKey, type DocumentTab } from "./creative/DocumentWorkspace.js";
import { ProjectHome } from "./ProjectHome.js";
import { SettingsWorkspace } from "./settings/SettingsWorkspace.js";

export interface FeatureAreaProps {
  readonly activeNavigation: NavigationId;
  readonly projectState: DesktopProjectState;
  readonly materialImportTasks: readonly MaterialImportTask[];
  readonly importsExpanded: boolean;
  readonly onToggleMaterialImports: () => void;
  readonly onCleanupMaterialImport: (taskId: string) => Promise<boolean>;
}

interface DocumentWorkspaceState {
  readonly projectId: string | null;
  readonly tabs: readonly DocumentTab[];
  readonly activeTabKey: string | null;
}

export function FeatureArea({
  activeNavigation,
  projectState,
  materialImportTasks,
  importsExpanded,
  onToggleMaterialImports,
  onCleanupMaterialImport,
}: FeatureAreaProps): ReactNode {
  // Own the project-bound document tabs while switching visible feature workspaces.
  // 1. Expose no tabs from a previous project, then clear retained state after project changes.
  // 2. Open each manuscript path once and apply its asynchronous result only to that project.
  // 3. Preserve the tab collection while the settings workspace temporarily replaces the view.
  // 4. Handle tab activation and closing without rereading documents that remain open.
  const projectId = projectState.status === "open" ? projectState.project.id : null;
  const [documents, setDocuments] = useState<DocumentWorkspaceState>({
    projectId,
    tabs: [],
    activeTabKey: null,
  });
  const visibleDocuments =
    documents.projectId === projectId ? documents : { projectId, tabs: [], activeTabKey: null };

  const documentsRef = useRef(visibleDocuments);
  documentsRef.current = visibleDocuments;
  const readVersions = useRef(new Map<string, symbol>());

  useEffect(() => {
    readVersions.current.clear();
    setDocuments({ projectId, tabs: [], activeTabKey: null });
  }, [projectId]);

  useEffect(
    () =>
      window.cleodoc.onDocumentChanged((event) => {
        // Reload only the matching open manuscript tab when a committed document mutation arrives.
        if (event.projectId !== projectId) return;
        const targetTab = documentsRef.current.tabs.find(
          (tab) => tab.source === "manuscript" && tab.reference === event.relativePath,
        );
        if (targetTab !== undefined) readDocument(event.projectId, targetTab);
      }),
    [projectId],
  );

  function openManuscript(relativePath: string): void {
    openDocument("manuscript", relativePath);
  }

  function openMaterial(title: string): void {
    openDocument("material", title);
  }

  async function renameMaterial(title: string, newTitle: string): Promise<boolean> {
    // Rename one material and retain its already loaded tab content under the new title.
    const result = await window.cleodoc.renameMaterial({ title, newTitle });
    if (result.outcome === "error") return false;
    const oldKey = documentTabKey({ source: "material", reference: title });
    const newKey = documentTabKey({ source: "material", reference: result.title });
    setDocuments((current) =>
      current.projectId !== projectId
        ? current
        : {
            ...current,
            activeTabKey: current.activeTabKey === oldKey ? newKey : current.activeTabKey,
            tabs: current.tabs.map((tab) =>
              documentTabKey(tab) === oldKey ? { ...tab, reference: result.title } : tab,
            ),
          },
    );
    return true;
  }

  async function deleteMaterial(title: string): Promise<boolean> {
    const result = await window.cleodoc.deleteMaterial(title);
    if (result.outcome !== "success") return false;
    closeDocument({ source: "material", reference: result.title, content: null, error: null });
    return true;
  }

  function openDocument(source: DocumentTab["source"], reference: string): void {
    // Activate one open tab or load a new manuscript or material tab through Typed IPC.
    // 1. Reuse an existing tab without issuing another file read.
    // 2. Append and activate a loading tab for a newly selected current-project document.
    // 3. Apply the eventual content or safe error only to the originating project and tab.
    const requestProjectId = projectId;
    if (requestProjectId === null) return;
    const tab: DocumentTab = { source, reference, content: null, error: null };
    if (
      visibleDocuments.tabs.some((existing) => documentTabKey(existing) === documentTabKey(tab))
    ) {
      activateDocument(tab);
      return;
    }
    setDocuments((current) => {
      // Retain each existing document tab while selecting the requested one.
      const state = current.projectId === requestProjectId ? current : visibleDocuments;
      return {
        ...state,
        activeTabKey: documentTabKey(tab),
        tabs: [...state.tabs, tab],
      };
    });
    readDocument(requestProjectId, tab);
  }

  function readDocument(requestProjectId: string, tab: DocumentTab): void {
    // Refresh a read-only tab after tool commits without letting an older read replace newer content.
    const key = `${requestProjectId}:${documentTabKey(tab)}`;
    const version = Symbol();
    readVersions.current.set(key, version);
    const reader =
      tab.source === "manuscript"
        ? window.cleodoc.readManuscriptDocument(tab.reference)
        : window.cleodoc.readMaterial(tab.reference);
    void reader
      .then((result) => {
        if (readVersions.current.get(key) === version)
          updateLoadedDocument(requestProjectId, tab, result);
      })
      .catch(() => {
        if (readVersions.current.get(key) === version)
          updateDocumentError(requestProjectId, tab, "无法读取文档");
      });
  }

  function activateDocument(tab: DocumentTab): void {
    setDocuments((current) =>
      current.projectId === projectId ? { ...current, activeTabKey: documentTabKey(tab) } : current,
    );
  }

  function closeDocument(tab: DocumentTab): void {
    // Remove one tab and activate its next neighbor when the active tab closes.
    setDocuments((current) => {
      // Remove the current project tab and select an adjacent remaining tab.
      if (current.projectId !== projectId) return current;
      const closingKey = documentTabKey(tab);
      const closedIndex = current.tabs.findIndex((item) => documentTabKey(item) === closingKey);
      if (closedIndex === -1) return current;
      const tabs = current.tabs.filter((item) => documentTabKey(item) !== closingKey);
      const nextActiveTab = tabs[closedIndex] ?? tabs[closedIndex - 1] ?? null;
      return {
        ...current,
        tabs,
        activeTabKey:
          current.activeTabKey === closingKey
            ? nextActiveTab === null
              ? null
              : documentTabKey(nextActiveTab)
            : current.activeTabKey,
      };
    });
  }

  function updateLoadedDocument(
    requestProjectId: string,
    tab: DocumentTab,
    result:
      | Awaited<ReturnType<typeof window.cleodoc.readManuscriptDocument>>
      | Awaited<ReturnType<typeof window.cleodoc.readMaterial>>,
  ): void {
    // Apply one read result only when its project and tab are still active in this workspace.
    if (result.outcome === "error") {
      updateDocumentError(requestProjectId, tab, result.error.message);
      return;
    }
    setDocuments((current) =>
      current.projectId !== requestProjectId
        ? current
        : {
            ...current,
            tabs: current.tabs.map((item) =>
              documentTabKey(item) === documentTabKey(tab)
                ? {
                    ...item,
                    content: result.content,
                    revision: "revision" in result ? result.revision : null,
                  }
                : item,
            ),
          },
    );
  }

  function updateDocumentError(requestProjectId: string, tab: DocumentTab, message: string): void {
    // Keep a failed tab visible with its safe read error when the project still matches.
    setDocuments((current) =>
      current.projectId !== requestProjectId
        ? current
        : {
            ...current,
            tabs: current.tabs.map((item) =>
              documentTabKey(item) === documentTabKey(tab) ? { ...item, error: message } : item,
            ),
          },
    );
  }

  return (
    <section className="feature-area h-full min-h-0 min-w-0 overflow-hidden bg-background">
      {projectState.status === "closed" ? (
        <ProjectHome />
      ) : (
        <>
          {activeNavigation === "settings" ? <SettingsWorkspace /> : null}
          <div className={activeNavigation === "settings" ? "hidden" : "h-full min-h-0"}>
            <CreativeWorkspace
              activeSidebar={activeNavigation === "settings" ? "works" : activeNavigation}
              projectState={projectState}
              documentTabs={visibleDocuments.tabs}
              activeDocumentTabKey={visibleDocuments.activeTabKey}
              onOpenManuscript={openManuscript}
              onOpenMaterial={openMaterial}
              onRenameMaterial={renameMaterial}
              onDeleteMaterial={deleteMaterial}
              materialImportTasks={materialImportTasks}
              importsExpanded={importsExpanded}
              onToggleMaterialImports={onToggleMaterialImports}
              onCleanupMaterialImport={onCleanupMaterialImport}
              onActivateDocument={activateDocument}
              onCloseDocument={closeDocument}
            />
          </div>
        </>
      )}
    </section>
  );
}
