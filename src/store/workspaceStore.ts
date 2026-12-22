import { create } from 'zustand';
import type { PenDiagnosticSample } from '../engine';
import { getTesseraAPI } from '../services/tesseraClient';
import type {
  BoardBackground,
  BoardDocument,
  Camera,
  InkToolPreset,
  Point,
} from '../types/document';
import { DEFAULT_CAMERA } from '../types/document';
import type { BoardMeta } from '../types/library';
import {
  createDefaultPenPinnedColors,
  DEFAULT_TOOL_STATE,
  isInkTool,
  sanitizePenPinnedColors,
  sanitizePenPinnedColorsForTool,
  type ConnectorToolDefaults,
  type ContainerToolDefaults,
  type EraserSettings,
  type LineToolDefaults,
  type NodeToolDefaults,
  type PenPinnedColorsMap,
  type PenToolSettings,
  type ShapeToolDefaults,
  type TextToolDefaults,
  type ToolId,
  type ToolState,
} from '../types/tools';
import { createId } from '../utils/documentFactory';
import { useLibraryStore } from './libraryStore';

export type SaveStatus = 'saved' | 'saving' | 'unsaved' | 'error';

export type InspectorTab = 'selection' | 'tool' | 'surface';

export type ModalId =
  | 'export'
  | 'settings'
  | 'importPdf'
  | 'backups'
  | 'shortcuts'
  | null;

export interface ExportModalContext {
  initialTab?: 'pdf' | 'png' | 'svg' | 'batch' | 'tessera';
  scope?: 'entire-board' | 'selected-region';
  batchTarget?: 'boards' | 'section' | 'notebook';
  batchNotebookId?: string;
  batchSectionId?: string;
  batchBoardIds?: string[];
}

export interface ConfirmDialogState {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => Promise<void> | void;
  onConfirm: () => Promise<void> | void;
}

export interface ToastItem {
  id: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  title: string;
  description?: string;
  durationMs?: number;
}

export interface RecoveryNotice {
  boardId: string;
  message: string;
}

export interface HistoryStatus {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel?: string;
  redoLabel?: string;
}

const DEFAULT_AUTOSAVE_DEBOUNCE_MS = 30_000;
const WRITING_IDLE_COOLDOWN_MS = 4_000;

let autosaveTimer: ReturnType<typeof setTimeout> | null = null;
let autosaveIdleHandle: number | null = null;
let pendingSavePromise: Promise<void> | null = null;
let dirtySinceTs: number | null = null;
let lastWritingActivityTs = 0;

export interface WorkspaceStoreState {
  activeDocument: BoardDocument | null;
  activeBoardMeta: BoardMeta | null;
  loadingBoard: boolean;
  loadError: string | null;
  recoveryNotice: RecoveryNotice | null;

  // Save state
  saveStatus: SaveStatus;
  lastSavedAt: string | null;
  saveError: string | null;
  isDirty: boolean;
  isDrawing: boolean;
  autosaveDebounceMs: number;

  // Tools & selection
  toolState: ToolState;
  selectedObjectIds: string[];
  camera: Camera;
  cursorWorld: Point | null;
  history: HistoryStatus;
  inlineEditingObjectId: string | null;
  lastPenDiagnostic: PenDiagnosticSample | null;

  // Workspace chrome layout
  sidebarOpen: boolean;
  sidebarWidth: number;
  inspectorOpen: boolean;
  inspectorWidth: number;
  inspectorTab: InspectorTab;
  minimapVisible: boolean;
  focusMode: boolean;
  isWindowMaximized: boolean;

  // Modals, confirmation & toasts
  activeModal: ModalId;
  exportModalContext: ExportModalContext | null;
  settingsInitialSection: string | null;
  importPdfInitialFile: { bytes: Uint8Array; fileName: string } | null;
  confirmDialog: ConfirmDialogState | null;
  toasts: ToastItem[];

  // Actions: Board lifecycle & autosave
  openBoard: (boardId: string) => Promise<void>;
  closeActiveBoard: () => Promise<void>;
  applyDocumentChange: (
    doc: BoardDocument,
    options?: { markDirty?: boolean; immediate?: boolean },
  ) => void;
  updateActiveBoardTitle: (title: string) => Promise<void>;
  updateActiveBoardBackground: (patch: Partial<BoardBackground>) => void;
  setActiveBoardBackground: (background: BoardBackground) => void;
  scheduleAutosave: () => void;
  flushSave: () => Promise<void>;
  setIsDrawing: (drawing: boolean) => void;
  setAutosaveDebounceMs: (ms: number) => void;
  dismissRecoveryNotice: () => void;

  // Actions: Tools
  setActiveTool: (tool: ToolId) => void;
  updatePenSettings: (
    tool: InkToolPreset,
    patch: Partial<PenToolSettings>,
  ) => void;
  applyQuickSlot: (slotId: string) => void;
  updateEraserSettings: (patch: Partial<EraserSettings>) => void;
  updateShapeDefaults: (patch: Partial<ShapeToolDefaults>) => void;
  updateLineDefaults: (patch: Partial<LineToolDefaults>) => void;
  updateArrowDefaults: (patch: Partial<LineToolDefaults>) => void;
  updateConnectorDefaults: (patch: Partial<ConnectorToolDefaults>) => void;
  updateNodeDefaults: (patch: Partial<NodeToolDefaults>) => void;
  updateTextDefaults: (patch: Partial<TextToolDefaults>) => void;
  updateContainerDefaults: (patch: Partial<ContainerToolDefaults>) => void;
  hydratePensFromSettings: (
    pens: Record<InkToolPreset, PenToolSettings>,
    penPinnedColors?: PenPinnedColorsMap,
  ) => void;
  hydratePenPinnedColors: (penPinnedColors: PenPinnedColorsMap) => void;
  setPenPinnedColorsForTool: (tool: InkToolPreset, colors: string[]) => void;

  // Actions: Selection, camera, history
  setSelectedObjectIds: (ids: string[]) => void;
  setCamera: (camera: Camera) => void;
  setCursorWorld: (pt: Point | null) => void;
  setHistoryStatus: (status: HistoryStatus) => void;
  setInlineEditingObjectId: (id: string | null) => void;
  setLastPenDiagnostic: (sample: PenDiagnosticSample | null) => void;

  // Actions: Layout & modals
  setSidebarOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  setSidebarWidth: (width: number) => void;
  setInspectorOpen: (open: boolean) => void;
  toggleInspector: () => void;
  setInspectorWidth: (width: number) => void;
  setInspectorTab: (tab: InspectorTab) => void;
  setMinimapVisible: (visible: boolean) => void;
  toggleMinimap: () => void;
  toggleFocusMode: () => void;
  setWindowMaximized: (maximized: boolean) => void;

  openModal: (modal: Exclude<ModalId, null>) => void;
  openExportModal: (context?: ExportModalContext) => void;
  openSettingsModal: (section?: string) => void;
  openImportPdfModal: (initialFile?: { bytes: Uint8Array; fileName: string }) => void;
  closeModal: () => void;
  openConfirmDialog: (dialog: ConfirmDialogState) => void;
  closeConfirmDialog: () => void;

  addToast: (toast: Omit<ToastItem, 'id'>) => string;
  dismissToast: (id: string) => void;
}

function clearAutosaveTimer(): void {
  if (autosaveTimer !== null) {
    clearTimeout(autosaveTimer);
    autosaveTimer = null;
  }
  if (
    autosaveIdleHandle !== null &&
    typeof cancelIdleCallback === 'function'
  ) {
    cancelIdleCallback(autosaveIdleHandle);
    autosaveIdleHandle = null;
  }
}

export const useWorkspaceStore = create<WorkspaceStoreState>((set, get) => ({
  activeDocument: null,
  activeBoardMeta: null,
  loadingBoard: false,
  loadError: null,
  recoveryNotice: null,

  saveStatus: 'saved',
  lastSavedAt: null,
  saveError: null,
  isDirty: false,
  isDrawing: false,
  autosaveDebounceMs: DEFAULT_AUTOSAVE_DEBOUNCE_MS,

  toolState: {
    ...DEFAULT_TOOL_STATE,
    pens: { ...DEFAULT_TOOL_STATE.pens },
    penPinnedColors: createDefaultPenPinnedColors(),
  },
  selectedObjectIds: [],
  camera: { ...DEFAULT_CAMERA },
  cursorWorld: null,
  history: { canUndo: false, canRedo: false },
  inlineEditingObjectId: null,
  lastPenDiagnostic: null,

  sidebarOpen: true,
  sidebarWidth: 264,
  inspectorOpen: true,
  inspectorWidth: 276,
  inspectorTab: 'tool',
  minimapVisible: true,
  focusMode: false,
  isWindowMaximized: false,

  activeModal: null,
  exportModalContext: null,
  settingsInitialSection: null,
  importPdfInitialFile: null,
  confirmDialog: null,
  toasts: [],

  openBoard: async (boardId) => {
    const current = get().activeDocument;
    if (current && current.id !== boardId && get().isDirty) {
      await get().flushSave();
    }

    clearAutosaveTimer();
    dirtySinceTs = null;
    set({
      loadingBoard: true,
      loadError: null,
      selectedObjectIds: [],
      history: { canUndo: false, canRedo: false },
    });

    try {
      const api = getTesseraAPI();
      const result = await api.board.load(boardId);
      await api.library.recordBoardOpened(boardId);

      set({
        activeDocument: result.document,
        activeBoardMeta: result.meta,
        camera: { ...result.document.camera },
        loadingBoard: false,
        saveStatus: 'saved',
        lastSavedAt: result.document.updatedAt,
        saveError: null,
        isDirty: false,
        recoveryNotice: result.recoveredFromBackup
          ? {
              boardId: result.document.id,
              message:
                result.recoveryMessage ??
                'This board was automatically recovered from its latest valid backup.',
            }
          : null,
      });

      useLibraryStore.getState().setActiveBoardContext(result.meta);
      void useLibraryStore.getState().loadTree();
      void api.window.setTitle(`${result.document.title} — Tessera`);

      if (result.recoveredFromBackup) {
        get().addToast({
          kind: 'warning',
          title: 'Board recovered from backup',
          description:
            result.recoveryMessage ??
            'The original file failed integrity verification and was restored from the latest verified backup.',
          durationMs: 8000,
        });
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to open board';
      set({
        loadingBoard: false,
        loadError: message,
      });
      get().addToast({
        kind: 'error',
        title: 'Unable to open board',
        description: message,
        durationMs: 7000,
      });
    }
  },

  closeActiveBoard: async () => {
    if (get().isDirty) {
      await get().flushSave();
    }
    clearAutosaveTimer();
    dirtySinceTs = null;
    set({
      activeDocument: null,
      activeBoardMeta: null,
      selectedObjectIds: [],
      isDirty: false,
      saveStatus: 'saved',
      recoveryNotice: null,
    });
  },

  applyDocumentChange: (doc, options) => {
    const markDirty = options?.markDirty ?? true;
    if (markDirty) {
      const now = Date.now();
      lastWritingActivityTs = now;
      if (dirtySinceTs === null) {
        dirtySinceTs = now;
      }
    }
    set((state) => ({
      activeDocument: doc,
      camera: doc.camera,
      isDirty: markDirty ? true : state.isDirty,
      saveStatus: markDirty ? 'unsaved' : state.saveStatus,
      saveError: markDirty ? null : state.saveError,
    }));
    if (markDirty) {
      if (options?.immediate) {
        void get().flushSave();
      } else {
        get().scheduleAutosave();
      }
    }
  },

  updateActiveBoardTitle: async (title) => {
    const trimmed = title.trim() || 'Untitled Board';
    const doc = get().activeDocument;
    if (!doc) return;
    if (doc.title === trimmed) return;

    const updatedDoc: BoardDocument = {
      ...doc,
      title: trimmed,
      updatedAt: new Date().toISOString(),
    };
    set((state) => ({
      activeDocument: updatedDoc,
      activeBoardMeta: state.activeBoardMeta
        ? { ...state.activeBoardMeta, title: trimmed }
        : null,
      isDirty: true,
      saveStatus: 'unsaved',
    }));

    try {
      await useLibraryStore.getState().updateBoardMeta(doc.id, { title: trimmed });
      await get().flushSave();
      void getTesseraAPI().window.setTitle(`${trimmed} — Tessera`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to rename board';
      get().addToast({
        kind: 'error',
        title: 'Rename failed',
        description: msg,
      });
    }
  },

  updateActiveBoardBackground: (patch) => {
    const doc = get().activeDocument;
    if (!doc) return;
    const nextDoc: BoardDocument = {
      ...doc,
      background: {
        ...doc.background,
        ...patch,
      },
      updatedAt: new Date().toISOString(),
    };
    get().applyDocumentChange(nextDoc, { markDirty: true });
  },

  setActiveBoardBackground: (background) => {
    const doc = get().activeDocument;
    if (!doc) return;
    // Applying a background preset NEVER modifies any canvas objects!
    const nextDoc: BoardDocument = {
      ...doc,
      background: { ...background },
      updatedAt: new Date().toISOString(),
    };
    get().applyDocumentChange(nextDoc, { markDirty: true });
  },

  scheduleAutosave: () => {
    // Fixed-interval autosave: keep the existing timer running instead of resetting on every stroke.
    if (autosaveTimer !== null || autosaveIdleHandle !== null) {
      return;
    }

    const onAutosaveTick = () => {
      autosaveTimer = null;
      if (!get().isDirty) {
        return;
      }
      // Never save while actively drawing; setIsDrawing(false) will schedule the deferred check.
      if (get().isDrawing) {
        return;
      }

      const currentDelay = get().autosaveDebounceMs;
      const cooldown = currentDelay >= 5000 ? WRITING_IDLE_COOLDOWN_MS : 0;
      const idleElapsed = Date.now() - lastWritingActivityTs;
      if (cooldown > 0 && idleElapsed < cooldown) {
        autosaveTimer = setTimeout(onAutosaveTick, cooldown - idleElapsed);
        return;
      }

      if (cooldown > 0 && typeof requestIdleCallback === 'function') {
        autosaveIdleHandle = requestIdleCallback(
          () => {
            autosaveIdleHandle = null;
            if (
              !get().isDirty ||
              get().isDrawing ||
              Date.now() - lastWritingActivityTs < cooldown
            ) {
              if (get().isDirty && !get().isDrawing) {
                get().scheduleAutosave();
              }
              return;
            }
            void get().flushSave();
          },
          { timeout: 1000 },
        );
      } else {
        void get().flushSave();
      }
    };

    const delay = get().autosaveDebounceMs;
    const elapsedSinceDirty =
      dirtySinceTs !== null ? Date.now() - dirtySinceTs : 0;
    const remaining = Math.max(0, delay - elapsedSinceDirty);
    const waitMs = remaining > 0 ? remaining : delay;
    autosaveTimer = setTimeout(onAutosaveTick, waitMs);
  },

  flushSave: async () => {
    clearAutosaveTimer();
    if (pendingSavePromise) {
      await pendingSavePromise;
      // If more edits happened while saving, save again
      if (!get().isDirty) return;
    }

    const doc = get().activeDocument;
    if (!doc) return;
    if (!get().isDirty && get().saveStatus === 'saved') return;

    const snapshot: BoardDocument = {
      ...doc,
      camera: get().camera,
      updatedAt: new Date().toISOString(),
    };

    set({ saveStatus: 'saving', saveError: null });

    const runSave = async () => {
      try {
        const api = getTesseraAPI();
        const result = await api.board.save(snapshot);

        // Only mark fully saved if no newer document arrived during the async save
        const metaPatch = {
          updatedAt: result.updatedAt,
          objectCount: result.objectCount,
          checksum: result.checksum,
          backgroundType: snapshot.background.type,
          backgroundColor: snapshot.background.backgroundColor,
          layoutMode: (snapshot.background.layoutMode === 'paper'
            ? 'paper'
            : 'infinite') as 'paper' | 'infinite',
        };
        let docChangedDuringSave = false;
        set((state) => {
          const stillSameBoard = state.activeDocument?.id === snapshot.id;
          if (!stillSameBoard) return {};
          docChangedDuringSave =
            state.activeDocument !== doc &&
            state.activeDocument?.updatedAt !== doc.updatedAt;
          if (!docChangedDuringSave) {
            dirtySinceTs = null;
          }
          return {
            saveStatus: docChangedDuringSave ? 'unsaved' : 'saved',
            isDirty: docChangedDuringSave,
            lastSavedAt: result.updatedAt,
            saveError: null,
            activeBoardMeta: state.activeBoardMeta
              ? {
                  ...state.activeBoardMeta,
                  ...metaPatch,
                }
              : null,
          };
        });

        // Patch library tree in-memory so sidebar counts & background dots stay accurate without IPC reload flicker
        useLibraryStore.getState().patchBoardMetaInTree(snapshot.id, metaPatch);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to save board to disk';
        set({
          saveStatus: 'error',
          saveError: message,
          isDirty: true,
        });
        get().addToast({
          kind: 'error',
          title: 'Autosave failed',
          description: message,
          durationMs: 7000,
        });
      } finally {
        pendingSavePromise = null;
      }
    };

    pendingSavePromise = runSave();
    await pendingSavePromise;
  },

  setIsDrawing: (drawing) => {
    const wasDrawing = get().isDrawing;
    lastWritingActivityTs = Date.now();
    set({ isDrawing: drawing });
    // If drawing just finished and edits are pending, wait at least the idle cooldown
    // (and never earlier than the fixed autosave interval).
    if (
      wasDrawing &&
      !drawing &&
      get().isDirty &&
      autosaveTimer === null &&
      autosaveIdleHandle === null
    ) {
      const delay = get().autosaveDebounceMs;
      const cooldown = delay >= 5000 ? WRITING_IDLE_COOLDOWN_MS : 0;
      const remainingInterval =
        dirtySinceTs !== null
          ? Math.max(0, delay - (Date.now() - dirtySinceTs))
          : delay;
      const waitMs = Math.max(cooldown, remainingInterval);
      autosaveTimer = setTimeout(() => {
        autosaveTimer = null;
        if (!get().isDirty || get().isDrawing) return;
        const currentDelay = get().autosaveDebounceMs;
        const currentCooldown =
          currentDelay >= 5000 ? WRITING_IDLE_COOLDOWN_MS : 0;
        const idleElapsed = Date.now() - lastWritingActivityTs;
        if (currentCooldown > 0 && idleElapsed < currentCooldown) {
          get().scheduleAutosave();
          return;
        }
        if (currentCooldown > 0 && typeof requestIdleCallback === 'function') {
          autosaveIdleHandle = requestIdleCallback(
            () => {
              autosaveIdleHandle = null;
              if (
                !get().isDirty ||
                get().isDrawing ||
                Date.now() - lastWritingActivityTs < currentCooldown
              ) {
                if (get().isDirty && !get().isDrawing) {
                  get().scheduleAutosave();
                }
                return;
              }
              void get().flushSave();
            },
            { timeout: 1000 },
          );
        } else {
          void get().flushSave();
        }
      }, waitMs);
    }
  },

  setAutosaveDebounceMs: (ms) => {
    set({ autosaveDebounceMs: Math.max(300, Math.min(180_000, ms)) });
    if (get().isDirty) {
      clearAutosaveTimer();
      get().scheduleAutosave();
    }
  },

  dismissRecoveryNotice: () => {
    set({ recoveryNotice: null });
  },

  setActiveTool: (tool) => {
    set((state) => ({
      toolState: {
        ...state.toolState,
        activeTool: tool,
        lastInkTool: isInkTool(tool) ? tool : state.toolState.lastInkTool,
      },
      // Switch inspector context softly to 'tool' if user selects a drawing/creation tool and nothing is selected
      inspectorTab:
        state.selectedObjectIds.length === 0 &&
        state.inspectorTab !== 'surface' &&
        tool !== 'select' &&
        tool !== 'hand'
          ? 'tool'
          : state.inspectorTab,
    }));
  },

  updatePenSettings: (tool, patch) => {
    set((state) => ({
      toolState: {
        ...state.toolState,
        pens: {
          ...state.toolState.pens,
          [tool]: {
            ...state.toolState.pens[tool],
            ...patch,
          },
        },
      },
    }));
  },

  applyQuickSlot: (slotId) => {
    const slot = get().toolState.quickSlots.find((s) => s.id === slotId);
    if (!slot) return;
    set((state) => ({
      toolState: {
        ...state.toolState,
        activeTool: slot.tool,
        lastInkTool: slot.tool,
        pens: {
          ...state.toolState.pens,
          [slot.tool]: {
            ...state.toolState.pens[slot.tool],
            color: slot.color,
            size: slot.size,
          },
        },
      },
    }));
  },

  updateEraserSettings: (patch) => {
    set((state) => ({
      toolState: {
        ...state.toolState,
        eraser: { ...state.toolState.eraser, ...patch },
      },
    }));
  },

  updateShapeDefaults: (patch) => {
    set((state) => ({
      toolState: {
        ...state.toolState,
        shape: { ...state.toolState.shape, ...patch },
      },
    }));
  },

  updateLineDefaults: (patch) => {
    set((state) => ({
      toolState: {
        ...state.toolState,
        line: { ...state.toolState.line, ...patch },
      },
    }));
  },

  updateArrowDefaults: (patch) => {
    set((state) => ({
      toolState: {
        ...state.toolState,
        arrow: { ...state.toolState.arrow, ...patch },
      },
    }));
  },

  updateConnectorDefaults: (patch) => {
    set((state) => ({
      toolState: {
        ...state.toolState,
        connector: { ...state.toolState.connector, ...patch },
      },
    }));
  },

  updateNodeDefaults: (patch) => {
    set((state) => ({
      toolState: {
        ...state.toolState,
        node: { ...state.toolState.node, ...patch },
      },
    }));
  },

  updateTextDefaults: (patch) => {
    set((state) => ({
      toolState: {
        ...state.toolState,
        text: { ...state.toolState.text, ...patch },
      },
    }));
  },

  updateContainerDefaults: (patch) => {
    set((state) => ({
      toolState: {
        ...state.toolState,
        container: { ...state.toolState.container, ...patch },
      },
    }));
  },

  hydratePensFromSettings: (pens, penPinnedColors) => {
    set((state) => ({
      toolState: {
        ...state.toolState,
        pens: {
          ...state.toolState.pens,
          ...pens,
        },
        ...(penPinnedColors
          ? { penPinnedColors: sanitizePenPinnedColors(penPinnedColors) }
          : {}),
      },
    }));
  },

  hydratePenPinnedColors: (penPinnedColors) => {
    const sanitized = sanitizePenPinnedColors(penPinnedColors);
    set((state) => ({
      toolState: {
        ...state.toolState,
        penPinnedColors: sanitized,
      },
    }));
  },

  setPenPinnedColorsForTool: (tool, colors) => {
    const sanitized = sanitizePenPinnedColorsForTool(tool, colors);
    set((state) => ({
      toolState: {
        ...state.toolState,
        penPinnedColors: {
          ...state.toolState.penPinnedColors,
          [tool]: sanitized,
        },
      },
    }));
  },

  setSelectedObjectIds: (ids) => {
    set((state) => {
      let nextTab = state.inspectorTab;
      if (ids.length > 0 && state.inspectorTab !== 'surface') {
        nextTab = 'selection';
      } else if (ids.length === 0 && state.inspectorTab === 'selection') {
        nextTab = 'tool';
      }
      return {
        selectedObjectIds: ids,
        inspectorTab: nextTab,
      };
    });
  },

  setCamera: (camera) => {
    set({ camera });
  },

  setCursorWorld: (pt) => {
    set({ cursorWorld: pt });
  },

  setHistoryStatus: (history) => {
    set({ history });
  },

  setInlineEditingObjectId: (inlineEditingObjectId) => {
    set({ inlineEditingObjectId });
  },

  setLastPenDiagnostic: (lastPenDiagnostic) => {
    set({ lastPenDiagnostic });
  },

  setSidebarOpen: (open) => set({ sidebarOpen: open }),
  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
  setSidebarWidth: (width) =>
    set({ sidebarWidth: Math.max(210, Math.min(420, width)) }),

  setInspectorOpen: (open) => set({ inspectorOpen: open }),
  toggleInspector: () =>
    set((state) => ({ inspectorOpen: !state.inspectorOpen })),
  setInspectorWidth: (width) =>
    set({ inspectorWidth: Math.max(240, Math.min(380, width)) }),
  setInspectorTab: (tab) => set({ inspectorTab: tab, inspectorOpen: true }),

  setMinimapVisible: (visible) => set({ minimapVisible: visible }),
  toggleMinimap: () =>
    set((state) => ({ minimapVisible: !state.minimapVisible })),

  toggleFocusMode: () => {
    set((state) => {
      const next = !state.focusMode;
      return {
        focusMode: next,
        sidebarOpen: next ? false : true,
        inspectorOpen: next ? false : true,
      };
    });
  },

  setWindowMaximized: (isWindowMaximized) => set({ isWindowMaximized }),

  openModal: (modal) =>
    set({
      activeModal: modal,
      exportModalContext: modal === 'export' ? {} : null,
      settingsInitialSection: null,
    }),

  openExportModal: (context) =>
    set({
      activeModal: 'export',
      exportModalContext: context ?? {},
    }),

  openSettingsModal: (section) =>
    set({
      activeModal: 'settings',
      settingsInitialSection: section ?? 'appearance',
    }),

  openImportPdfModal: (initialFile) =>
    set({
      activeModal: 'importPdf',
      importPdfInitialFile: initialFile ?? null,
    }),

  closeModal: () =>
    set({
      activeModal: null,
      exportModalContext: null,
      settingsInitialSection: null,
      importPdfInitialFile: null,
    }),

  openConfirmDialog: (confirmDialog) => set({ confirmDialog }),
  closeConfirmDialog: () => set({ confirmDialog: null }),

  addToast: (toast) => {
    const id = createId();
    const item: ToastItem = { ...toast, id };
    set((state) => ({
      toasts: [...state.toasts.slice(-4), item],
    }));
    const duration = toast.durationMs ?? 4500;
    if (duration > 0) {
      setTimeout(() => {
        get().dismissToast(id);
      }, duration);
    }
    return id;
  },

  dismissToast: (id) => {
    set((state) => ({
      toasts: state.toasts.filter((t) => t.id !== id),
    }));
  },
}));
