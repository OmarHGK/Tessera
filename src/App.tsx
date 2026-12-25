import { AlertTriangle, Archive, FilePlus2, FileText, FolderInput, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CanvasContextMenu } from './components/canvas/CanvasContextMenu';
import { Minimap } from './components/canvas/Minimap';
import { ViewportControls } from './components/canvas/ViewportControls';
import { ConfirmDialog } from './components/common/ConfirmDialog';
import {
  CrashRecoveryBanner,
  ToastContainer,
} from './components/common/ToastContainer';
import { useKeyboardShortcuts } from './components/hooks/useKeyboardShortcuts';
import { InspectorPanel } from './components/inspector/InspectorPanel';
import { Sidebar } from './components/layout/Sidebar';
import { TopBar } from './components/layout/TopBar';
import { BackupsDialog } from './components/modals/BackupsDialog';
import { ExportDialog } from './components/modals/ExportDialog';
import { ImportPdfDialog } from './components/modals/ImportPdfDialog';
import { SettingsModal } from './components/modals/SettingsModal';
import { ShortcutsModal } from './components/modals/ShortcutsModal';
import { CanvasToolbar } from './components/toolbar/CanvasToolbar';
import {
  CanvasViewport,
  type CanvasContextMenuEvent,
  type CanvasController,
  type CanvasEngineSettings,
} from './engine';
import { importImageToBoard, parseNativeBoard } from './export';
import { getTesseraAPI, isDesktopRuntime } from './services/tesseraClient';
import {
  getCanvasController,
  setCanvasController,
} from './store/canvasBridge';
import { useLibraryStore } from './store/libraryStore';
import { useSettingsStore } from './store/settingsStore';
import { useWorkspaceStore } from './store/workspaceStore';
import type { CanvasLayoutMode, Point } from './types/document';

export default function App() {
  const activeDocument = useWorkspaceStore((s) => s.activeDocument);
  const activeModal = useWorkspaceStore((s) => s.activeModal);
  const loadingBoard = useWorkspaceStore((s) => s.loadingBoard);
  const loadError = useWorkspaceStore((s) => s.loadError);
  const toolState = useWorkspaceStore((s) => s.toolState);
  const selectedObjectIds = useWorkspaceStore((s) => s.selectedObjectIds);

  const openBoard = useWorkspaceStore((s) => s.openBoard);
  const applyDocumentChange = useWorkspaceStore((s) => s.applyDocumentChange);
  const setSelectedObjectIds = useWorkspaceStore((s) => s.setSelectedObjectIds);
  const setCamera = useWorkspaceStore((s) => s.setCamera);
  const setCursorWorld = useWorkspaceStore((s) => s.setCursorWorld);
  const setHistoryStatus = useWorkspaceStore((s) => s.setHistoryStatus);
  const setActiveTool = useWorkspaceStore((s) => s.setActiveTool);
  const setIsDrawing = useWorkspaceStore((s) => s.setIsDrawing);
  const setInlineEditingObjectId = useWorkspaceStore(
    (s) => s.setInlineEditingObjectId,
  );
  const setLastPenDiagnostic = useWorkspaceStore((s) => s.setLastPenDiagnostic);
  const setWindowMaximized = useWorkspaceStore((s) => s.setWindowMaximized);
  const openImportPdfModal = useWorkspaceStore((s) => s.openImportPdfModal);
  const openModal = useWorkspaceStore((s) => s.openModal);
  const addToast = useWorkspaceStore((s) => s.addToast);

  const settings = useSettingsStore((s) => s.settings);
  const loadSettings = useSettingsStore((s) => s.loadSettings);
  const loadTree = useLibraryStore((s) => s.loadTree);
  const createBoard = useLibraryStore((s) => s.createBoard);
  const createNotebook = useLibraryStore((s) => s.createNotebook);

  const [bootstrapped, setBootstrapped] = useState(false);
  const [canvasContextMenu, setCanvasContextMenu] =
    useState<CanvasContextMenuEvent | null>(null);
  const [dragOverCanvas, setDragOverCanvas] = useState(false);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const imageFileInputRef = useRef<HTMLInputElement | null>(null);
  const nativeFileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingImagePosRef = useRef<Point | null>(null);
  const closingInProgressRef = useRef(false);

  // Global keyboard shortcuts & clipboard paste
  useKeyboardShortcuts({ searchInputRef });

  // Reusable native `.tessera` importer for dialogs, launch argv, and second-instance events
  const importNativeBoardFromPath = useCallback(
    async (filePath: string) => {
      const lib = useLibraryStore.getState();
      let targetNotebookId =
        lib.activeNotebookId ?? lib.tree.notebooks[0]?.notebook.id;
      if (!targetNotebookId) {
        const nb = await createNotebook({
          name: 'Workspace',
          icon: 'compass',
          accentColor: '#2563EB',
        });
        targetNotebookId = nb.id;
      }
      try {
        const api = getTesseraAPI();
        const meta = await api.board.importNative(
          filePath,
          targetNotebookId,
          lib.activeSectionId,
        );
        await loadTree();
        await openBoard(meta.id);
        addToast({
          kind: 'success',
          title: `Imported "${meta.title}"`,
        });
      } catch (err) {
        addToast({
          kind: 'error',
          title: 'Failed to import .tessera board',
          description: err instanceof Error ? err.message : 'Invalid file',
        });
      }
    },
    [createNotebook, loadTree, openBoard, addToast],
  );

  // Bootstrap Settings + Library + Initial Board + Desktop Hooks
  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      try {
        const loadedSettings = await loadSettings();
        if (cancelled) return;

        const ws = useWorkspaceStore.getState();
        ws.hydrateFromSettings(loadedSettings);

        const tree = await loadTree();
        if (cancelled) return;

        const allBoards = useLibraryStore.getState().getAllBoards();
        const preferred =
          loadedSettings.lastOpenedBoardId &&
          allBoards.some((b) => b.id === loadedSettings.lastOpenedBoardId)
            ? loadedSettings.lastOpenedBoardId
            : tree.recentBoards[0]?.id ?? allBoards[0]?.id ?? null;

        if (preferred) {
          await openBoard(preferred);
        }

        // Open any `.tessera` files passed via Windows file association on startup
        if (isDesktopRuntime() && !cancelled) {
          const pendingFiles = await getTesseraAPI().system.consumePendingOpenFiles();
          for (const filePath of pendingFiles) {
            if (cancelled) break;
            await importNativeBoardFromPath(filePath);
          }
        }
      } catch (err) {
        if (!cancelled) {
          addToast({
            kind: 'error',
            title: 'Initialization error',
            description:
              err instanceof Error
                ? err.message
                : 'Failed to initialize workspace',
          });
        }
      } finally {
        if (!cancelled) setBootstrapped(true);
      }
    };

    void init();

    const api = getTesseraAPI();
    void api.window.isMaximized().then((m) => setWindowMaximized(m));
    const unsubMax = api.window.onMaximizedChange((m) => setWindowMaximized(m));

    // Graceful save-on-close for Alt+F4 / taskbar close / window X
    const unsubBeforeClose = api.window.onBeforeClose(() => {
      if (closingInProgressRef.current) return;
      closingInProgressRef.current = true;
      void (async () => {
        try {
          const ws = useWorkspaceStore.getState();
          const shouldBackup =
            useSettingsStore.getState().settings.backupSettings.backupOnClose;
          const hadDirtyOrSaved = Boolean(ws.activeDocument && (ws.isDirty || ws.lastSavedAt));
          const activeBoardId = ws.activeDocument?.id ?? null;
          await Promise.allSettled([ws.flushSave(), ws.flushPendingSettings()]);
          if (shouldBackup && activeBoardId && hadDirtyOrSaved) {
            await api.board.createBackup(activeBoardId, 'auto').catch(() => {});
          }
        } finally {
          await api.window.confirmClose();
        }
      })();
    });

    // Listen for `.tessera` files opened while app is already running
    const unsubOpenFile = api.system.onOpenFile((filePath) => {
      void importNativeBoardFromPath(filePath);
    });

    const handleBeforeUnload = () => {
      const ws = useWorkspaceStore.getState();
      void ws.flushSave();
      void ws.flushPendingSettings();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      cancelled = true;
      unsubMax();
      unsubBeforeClose();
      unsubOpenFile();
      window.removeEventListener('beforeunload', handleBeforeUnload);
      setCanvasController(null);
    };
  }, [
    loadSettings,
    loadTree,
    openBoard,
    setWindowMaximized,
    addToast,
    importNativeBoardFromPath,
  ]);

  const engineSettings = useMemo<CanvasEngineSettings>(
    () => ({
      canvasDefaults: settings.canvasDefaults,
      pressureSensitivity: settings.pressureSensitivity,
      zoomBehavior: settings.zoomBehavior,
    }),
    [
      settings.canvasDefaults,
      settings.pressureSensitivity,
      settings.zoomBehavior,
    ],
  );

  // Image Import Helper
  const insertImageBytes = useCallback(
    async (
      bytes: Uint8Array,
      mimeType: string,
      fileName: string,
      worldPos?: Point,
    ) => {
      const ws = useWorkspaceStore.getState();
      if (!ws.activeDocument) return;
      try {
        const api = getTesseraAPI();
        const target = worldPos ?? { x: ws.camera.x, y: ws.camera.y };
        const imgObj = await importImageToBoard(
          bytes,
          mimeType,
          fileName,
          target,
          api,
          'image',
        );
        getCanvasController()?.insertObjects([imgObj], {
          select: true,
          label: 'Insert Image',
        });
        addToast({
          kind: 'success',
          title: `Inserted "${fileName}"`,
          durationMs: 2500,
        });
      } catch (err) {
        addToast({
          kind: 'error',
          title: 'Image import failed',
          description: err instanceof Error ? err.message : 'Unsupported image',
        });
      }
    },
    [addToast],
  );

  const handleImportImage = useCallback(
    async (targetWorldPos?: Point) => {
      pendingImagePosRef.current = targetWorldPos ?? null;
      if (isDesktopRuntime()) {
        const api = getTesseraAPI();
        const paths = await api.dialogs.openFile({
          title: 'Insert Image onto Board',
          filters: [
            {
              name: 'Images',
              extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'],
            },
          ],
          multiSelections: true,
        });
        if (!paths || paths.length === 0) return;
        for (let i = 0; i < paths.length; i++) {
          const loaded = await api.dialogs.readFileBytes(paths[i]);
          if (loaded) {
            const basePos = targetWorldPos ?? {
              x: useWorkspaceStore.getState().camera.x,
              y: useWorkspaceStore.getState().camera.y,
            };
            await insertImageBytes(loaded.data, loaded.mimeType, loaded.fileName, {
              x: basePos.x + i * 32,
              y: basePos.y + i * 32,
            });
          }
        }
      } else {
        imageFileInputRef.current?.click();
      }
    },
    [insertImageBytes],
  );

  const handleImportNativeBoard = useCallback(async () => {
    if (isDesktopRuntime()) {
      const api = getTesseraAPI();
      const paths = await api.dialogs.openFile({
        title: 'Import .tessera Board',
        filters: [{ name: 'Tessera Board', extensions: ['tessera', 'json'] }],
      });
      if (!paths || paths.length === 0) return;
      await importNativeBoardFromPath(paths[0]);
    } else {
      nativeFileInputRef.current?.click();
    }
  }, [importNativeBoardFromPath]);

  const handleQuickCreateBoard = async (layoutMode: CanvasLayoutMode = 'infinite') => {
    const lib = useLibraryStore.getState();
    let nbId = lib.activeNotebookId ?? lib.tree.notebooks[0]?.notebook.id;
    if (!nbId) {
      const nb = await createNotebook({
        name: 'Workspace',
        icon: 'compass',
        accentColor: '#2563EB',
      });
      nbId = nb.id;
    }
    const meta = await createBoard({
      notebookId: nbId,
      sectionId: null,
      title: layoutMode === 'paper' ? 'Untitled Paper' : 'Untitled Board',
      layoutMode,
    });
    await openBoard(meta.id);
  };

  // Drag-and-drop external images or PDFs directly onto the infinite canvas
  const handleCanvasDrop = async (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    setDragOverCanvas(false);
    if (!activeDocument) return;

    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;

    const controller = getCanvasController();
    const rect = e.currentTarget.getBoundingClientRect();
    const dropWorldPos = controller
      ? controller.screenToWorld({
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
        })
      : { x: useWorkspaceStore.getState().camera.x, y: useWorkspaceStore.getState().camera.y };

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (
        file.type === 'application/pdf' ||
        file.name.toLowerCase().endsWith('.pdf')
      ) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        openImportPdfModal({ bytes, fileName: file.name });
        return;
      }
      if (file.type.startsWith('image/')) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        await insertImageBytes(bytes, file.type, file.name, {
          x: dropWorldPos.x + i * 28,
          y: dropWorldPos.y + i * 28,
        });
      }
    }
  };

  const handleControllerReady = useCallback(
    (controller: CanvasController | null) => {
      setCanvasController(controller);
    },
    [],
  );

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--surface-app)] text-[var(--text-primary)]">
      {/* Hidden browser file inputs for non-Electron fallback */}
      <input
        ref={imageFileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={async (e) => {
          const files = Array.from(e.target.files ?? []);
          const base = pendingImagePosRef.current ?? {
            x: useWorkspaceStore.getState().camera.x,
            y: useWorkspaceStore.getState().camera.y,
          };
          for (let i = 0; i < files.length; i++) {
            const f = files[i];
            const bytes = new Uint8Array(await f.arrayBuffer());
            await insertImageBytes(bytes, f.type || 'image/png', f.name, {
              x: base.x + i * 28,
              y: base.y + i * 28,
            });
          }
          pendingImagePosRef.current = null;
          e.target.value = '';
        }}
      />

      <input
        ref={nativeFileInputRef}
        type="file"
        accept=".tessera,.json,application/json"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          try {
            const text = await file.text();
            const parsedDoc = parseNativeBoard(text);
            const lib = useLibraryStore.getState();
            let nbId =
              lib.activeNotebookId ?? lib.tree.notebooks[0]?.notebook.id;
            if (!nbId) {
              const nb = await createNotebook({
                name: 'Workspace',
                icon: 'compass',
                accentColor: '#2563EB',
              });
              nbId = nb.id;
            }
            const meta = await createBoard({
              notebookId: nbId,
              sectionId: lib.activeSectionId,
              title: parsedDoc.title,
              background: parsedDoc.background,
              tags: parsedDoc.metadata.tags,
            });
            await getTesseraAPI().board.save({
              ...parsedDoc,
              id: meta.id,
              title: meta.title,
            });
            await loadTree();
            await openBoard(meta.id);
            addToast({
              kind: 'success',
              title: `Imported "${meta.title}"`,
            });
          } catch (err) {
            addToast({
              kind: 'error',
              title: 'Invalid .tessera file',
              description: err instanceof Error ? err.message : 'Unable to parse',
            });
          }
        }}
      />

      {/* Frameless Desktop Header */}
      <TopBar
        onImportImage={() => void handleImportImage()}
        onImportPdf={() => openImportPdfModal()}
        onImportNativeBoard={() => void handleImportNativeBoard()}
      />

      {/* Crash / Corruption Recovery Notice Banner */}
      <CrashRecoveryBanner />

      {/* Main 3-Column Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Library Sidebar */}
        <Sidebar
          searchInputRef={searchInputRef}
          onImportNativeBoard={() => void handleImportNativeBoard()}
        />

        {/* Center Infinite Canvas Stage */}
        <main
          className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--surface-canvas-shell)]"
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault();
              setDragOverCanvas(true);
            }
          }}
          onDragLeave={() => setDragOverCanvas(false)}
          onDrop={(e) => void handleCanvasDrop(e)}
        >
          {!bootstrapped || loadingBoard ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2.5 text-[var(--text-secondary)]">
              <RefreshCw
                size={18}
                className="animate-spin text-[var(--accent-primary)]"
              />
              <span className="text-[12.5px]">Loading workspace…</span>
            </div>
          ) : loadError ? (
            <div className="flex flex-1 items-center justify-center p-6">
              <div className="tessera-float max-w-[400px] rounded-[var(--radius-lg)] p-6 text-center">
                <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-[var(--status-danger-soft)] text-[var(--status-danger)]">
                  <AlertTriangle size={18} />
                </div>
                <h2 className="mt-3 text-[14px] font-semibold text-[var(--text-primary)]">
                  Unable to Load Board
                </h2>
                <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--text-secondary)]">
                  {loadError}
                </p>
                <div className="mt-4 flex justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => openModal('backups')}
                    className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                  >
                    <Archive size={13} />
                    <span>Inspect Backups</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleQuickCreateBoard('infinite')}
                    className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--accent-primary)] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[var(--accent-primary-hover)]"
                  >
                    <FilePlus2 size={13} />
                    <span>New Board</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleQuickCreateBoard('paper')}
                    className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                  >
                    <FileText size={13} />
                    <span>New Paper</span>
                  </button>
                </div>
              </div>
            </div>
          ) : activeDocument ? (
            <>
              <CanvasViewport
                key={activeDocument.id}
                document={activeDocument}
                toolState={toolState}
                settings={engineSettings}
                selectedIds={selectedObjectIds}
                className="h-full w-full"
                onDocumentChange={(doc, meta) =>
                  applyDocumentChange(doc, { markDirty: meta.dirty })
                }
                onSelectionChange={setSelectedObjectIds}
                onCameraChange={setCamera}
                onCursorWorldMove={
                  settings.canvasDefaults.showCoordinates
                    ? setCursorWorld
                    : undefined
                }
                onHistoryChange={(h) =>
                  setHistoryStatus({
                    canUndo: h.canUndo,
                    canRedo: h.canRedo,
                    undoLabel: h.undoLabel ?? undefined,
                    redoLabel: h.redoLabel ?? undefined,
                  })
                }
                onContextMenu={(evt) => setCanvasContextMenu(evt)}
                onToolAutoSwitch={(tool) => setActiveTool(tool)}
                onPenDiagnostics={
                  activeModal === 'settings' ? setLastPenDiagnostic : undefined
                }
                onInlineEditChange={(id) => setInlineEditingObjectId(id)}
                onDrawingStateChange={(active) => {
                  setIsDrawing(active);
                  if (active) setCanvasContextMenu(null);
                }}
                onRequestImageInsert={(worldPos) =>
                  void handleImportImage(worldPos)
                }
                onControllerReady={handleControllerReady}
              />

              {/* Floating Tool Dock + Contextual Bars */}
              <CanvasToolbar
                onImportImage={() => void handleImportImage()}
                onImportPdf={() => openImportPdfModal()}
              />

              {/* Bottom-Left Navigation & Zoom HUD */}
              <ViewportControls />

              {/* Bottom-Right Interactive Minimap */}
              <Minimap />

              {/* Canvas Right-Click Context Menu */}
              <CanvasContextMenu
                event={canvasContextMenu}
                onClose={() => setCanvasContextMenu(null)}
              />

              {/* File Drop Zone Visual Cue */}
              {dragOverCanvas && (
                <div className="pointer-events-none absolute inset-3 z-50 flex items-center justify-center rounded-[var(--radius-lg)] border-2 border-dashed border-[var(--accent-primary)] bg-[var(--accent-soft)]">
                  <div className="rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-elevated)] px-5 py-3 text-[13px] font-medium text-[var(--text-primary)] shadow-[var(--shadow-md)]">
                    Drop image or PDF to place onto "{activeDocument.title}"
                  </div>
                </div>
              )}
            </>
          ) : (
            /* Empty Workspace State */
            <div className="flex flex-1 items-center justify-center p-6">
              <div className="tessera-float max-w-[380px] rounded-[var(--radius-lg)] p-6 text-center">
                <img
                  src="./tessera-icon.svg"
                  alt="Tessera"
                  className="mx-auto h-9 w-9"
                />
                <h1 className="mt-3 text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
                  Tessera
                </h1>
                <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
                  Think without boundaries. Create a fresh infinite board or
                  import a local `.tessera` document to begin.
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleQuickCreateBoard('infinite')}
                    className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--accent-primary)] px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-[var(--accent-primary-hover)]"
                  >
                    <FilePlus2 size={13.5} />
                    <span>New Board</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleQuickCreateBoard('paper')}
                    className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                  >
                    <FileText size={13.5} />
                    <span>New Paper</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleImportNativeBoard()}
                    className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                  >
                    <FolderInput size={13.5} />
                    <span>Import .tessera</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </main>

        {/* Right Contextual Properties & Surface Inspector */}
        <InspectorPanel />
      </div>

      {/* Modals & Notifications */}
      <ExportDialog />
      <ImportPdfDialog />
      <BackupsDialog />
      <SettingsModal />
      <ShortcutsModal />
      <ConfirmDialog />
      <ToastContainer />
    </div>
  );
}
