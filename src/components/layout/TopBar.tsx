import {
  AlertTriangle,
  Archive,
  Check,
  ChevronRight,
  Download,
  FileImage,
  FileText,
  FileUp,
  FolderInput,
  Maximize2,
  Minimize2,
  Minus,
  Moon,
  PanelLeft,
  PanelRight,
  Redo2,
  RefreshCw,
  Settings,
  Square,
  Star,
  Sun,
  Undo2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getTesseraAPI, isDesktopRuntime } from '../../services/tesseraClient';
import { getCanvasController } from '../../store/canvasBridge';
import { useLibraryStore } from '../../store/libraryStore';
import { useSettingsStore } from '../../store/settingsStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { getEffectivePaperLayout } from '../../utils/paperLayout';
import { IconButton } from '../common/UiPrimitives';

interface TopBarProps {
  onImportImage: () => void;
  onImportPdf: () => void;
  onImportNativeBoard: () => void;
}

export function TopBar({
  onImportImage,
  onImportPdf,
  onImportNativeBoard,
}: TopBarProps) {
  const activeDocument = useWorkspaceStore((s) => s.activeDocument);
  const activeBoardMeta = useWorkspaceStore((s) => s.activeBoardMeta);
  const saveStatus = useWorkspaceStore((s) => s.saveStatus);
  const lastSavedAt = useWorkspaceStore((s) => s.lastSavedAt);
  const saveError = useWorkspaceStore((s) => s.saveError);
  const history = useWorkspaceStore((s) => s.history);
  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen);
  const inspectorOpen = useWorkspaceStore((s) => s.inspectorOpen);
  const focusMode = useWorkspaceStore((s) => s.focusMode);
  const isWindowMaximized = useWorkspaceStore((s) => s.isWindowMaximized);

  const toggleSidebar = useWorkspaceStore((s) => s.toggleSidebar);
  const toggleInspector = useWorkspaceStore((s) => s.toggleInspector);
  const toggleFocusMode = useWorkspaceStore((s) => s.toggleFocusMode);
  const updateActiveBoardTitle = useWorkspaceStore(
    (s) => s.updateActiveBoardTitle,
  );
  const flushSave = useWorkspaceStore((s) => s.flushSave);
  const flushPendingSettings = useWorkspaceStore(
    (s) => s.flushPendingSettings,
  );
  const openExportModal = useWorkspaceStore((s) => s.openExportModal);
  const openSettingsModal = useWorkspaceStore((s) => s.openSettingsModal);
  const openModal = useWorkspaceStore((s) => s.openModal);

  const libraryTree = useLibraryStore((s) => s.tree);
  const getBoardBreadcrumb = useLibraryStore((s) => s.getBoardBreadcrumb);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  const resolvedTheme = useSettingsStore((s) => s.resolvedTheme);
  const cycleTheme = useSettingsStore((s) => s.cycleTheme);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [savePopoverOpen, setSavePopoverOpen] = useState(false);
  const [importMenuOpen, setImportMenuOpen] = useState(false);

  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const savePopoverRef = useRef<HTMLDivElement | null>(null);
  const importMenuRef = useRef<HTMLDivElement | null>(null);

  // Recompute reactively whenever `libraryTree` changes (favorite toggle, move, rename)
  const breadcrumb =
    activeDocument && libraryTree
      ? getBoardBreadcrumb(activeDocument.id)
      : { notebook: null, section: null, board: null };
  const isFavorite = breadcrumb.board?.favorite ?? activeBoardMeta?.favorite ?? false;
  const isElectron = isDesktopRuntime();

  useEffect(() => {
    if (editingTitle && titleInputRef.current) {
      titleInputRef.current.focus();
      titleInputRef.current.select();
    }
  }, [editingTitle]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (
        savePopoverRef.current &&
        !savePopoverRef.current.contains(e.target as Node)
      ) {
        setSavePopoverOpen(false);
      }
      if (
        importMenuRef.current &&
        !importMenuRef.current.contains(e.target as Node)
      ) {
        setImportMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, []);

  const beginEditTitle = () => {
    if (!activeDocument) return;
    setTitleDraft(activeDocument.title);
    setEditingTitle(true);
  };

  const commitTitle = () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (trimmed && activeDocument && trimmed !== activeDocument.title) {
      void updateActiveBoardTitle(trimmed);
    }
  };

  const handleWindowClose = async () => {
    await Promise.allSettled([flushSave(), flushPendingSettings()]);
    await getTesseraAPI().window.close();
  };

  const formatTime = (iso: string | null) => {
    if (!iso) return 'Not saved yet';
    try {
      return new Date(iso).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  return (
    <header
      className="app-drag relative flex h-[var(--titlebar-height)] shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-sidebar)] px-2.5 select-none"
      style={{ zIndex: 'var(--z-titlebar)' }}
    >
      {/* Left: Brand, Sidebar toggle & Breadcrumb */}
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <IconButton
          label={sidebarOpen ? 'Hide Library Sidebar' : 'Show Library Sidebar'}
          shortcut="Ctrl+\\"
          active={sidebarOpen}
          onClick={toggleSidebar}
        >
          <PanelLeft size={15} />
        </IconButton>

        <div className="flex items-center gap-1.5 pr-1">
          <img
            src="./tessera-icon.svg"
            alt="Tessera"
            className="h-4.5 w-4.5 shrink-0"
          />
          <span className="hidden text-[12.5px] font-semibold tracking-tight text-[var(--text-primary)] sm:inline">
            Tessera
          </span>
        </div>

        <span className="h-3.5 w-px bg-[var(--border-default)]" />

        {activeDocument ? (
          <div className="app-no-drag flex min-w-0 items-center gap-1 text-[12px]">
            {breadcrumb.notebook && (
              <>
                <span
                  className="inline-block h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: breadcrumb.notebook.accentColor }}
                />
                <span className="hidden max-w-[120px] truncate text-[var(--text-secondary)] md:inline">
                  {breadcrumb.notebook.name}
                </span>
                <ChevronRight
                  size={12}
                  className="hidden shrink-0 text-[var(--text-muted)] md:inline"
                />
              </>
            )}

            {breadcrumb.section && (
              <>
                <span className="hidden max-w-[110px] truncate text-[var(--text-secondary)] lg:inline">
                  {breadcrumb.section.name}
                </span>
                <ChevronRight
                  size={12}
                  className="hidden shrink-0 text-[var(--text-muted)] lg:inline"
                />
              </>
            )}

            {editingTitle ? (
              <input
                ref={titleInputRef}
                type="text"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitTitle();
                  if (e.key === 'Escape') setEditingTitle(false);
                }}
                aria-label="Board title"
                className="w-[180px] rounded-[5px] border border-[var(--border-focus)] bg-[var(--surface-input)] px-1.5 py-0.5 text-[12.5px] font-medium text-[var(--text-primary)] outline-none"
              />
            ) : (
              <button
                type="button"
                onClick={beginEditTitle}
                title="Click to rename board"
                className="max-w-[200px] truncate rounded-[5px] px-1.5 py-0.5 text-[12.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
              >
                {activeDocument.title}
              </button>
            )}

            {(() => {
              const paper = getEffectivePaperLayout(activeDocument.background);
              if (!paper) return null;
              return (
                <span
                  aria-label="Paper format badge"
                  className="ml-0.5 hidden shrink-0 items-center rounded-[4px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-1.5 py-[1px] font-mono-tech text-[10px] font-medium uppercase text-[var(--text-secondary)] sm:inline-flex"
                >
                  Paper · {paper.size}
                </span>
              );
            })()}

            <button
              type="button"
              onClick={() => void toggleFavorite(activeDocument.id)}
              title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
              aria-label={
                isFavorite ? 'Remove from favorites' : 'Add to favorites'
              }
              className={`ml-0.5 inline-flex h-6 w-6 items-center justify-center rounded-[5px] transition-colors hover:bg-[var(--surface-hover)] ${
                isFavorite
                  ? 'text-amber-500'
                  : 'text-[var(--text-tertiary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Star size={13} fill={isFavorite ? 'currentColor' : 'none'} />
            </button>
          </div>
        ) : (
          <span className="text-[12px] text-[var(--text-tertiary)]">
            No board selected
          </span>
        )}
      </div>

      {/* Right: Save Status, Undo/Redo, Import, Export, Theme, Settings & Window Controls */}
      <div className="app-no-drag flex shrink-0 items-center gap-1">
        {/* Save State Indicator Pill */}
        {activeDocument && (
          <div className="relative" ref={savePopoverRef}>
            <button
              type="button"
              onClick={() => setSavePopoverOpen((v) => !v)}
              className={`inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-[11px] font-medium transition-colors ${
                saveStatus === 'error'
                  ? 'border-[var(--status-danger)]/40 bg-[var(--status-danger-soft)] text-[var(--status-danger)]'
                  : saveStatus === 'saving'
                    ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                    : saveStatus === 'unsaved'
                      ? 'border-[var(--status-warning)]/40 bg-[var(--status-warning-soft)] text-[var(--status-warning)]'
                      : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
              }`}
              title="Board persistence & backup status"
            >
              {saveStatus === 'saving' && (
                <RefreshCw size={11} className="animate-spin" />
              )}
              {saveStatus === 'saved' && (
                <Check size={11} className="text-[var(--status-success)]" />
              )}
              {saveStatus === 'unsaved' && (
                <span className="h-1.5 w-1.5 rounded-full bg-[var(--status-warning)]" />
              )}
              {saveStatus === 'error' && <AlertTriangle size={11} />}
              <span>
                {saveStatus === 'saving'
                  ? 'Saving…'
                  : saveStatus === 'unsaved'
                    ? 'Unsaved'
                    : saveStatus === 'error'
                      ? 'Save Error'
                      : 'Saved'}
              </span>
            </button>

            {savePopoverOpen && (
              <div
                className="absolute right-0 mt-1.5 w-[264px] rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-popover)] p-3 shadow-[var(--shadow-lg)]"
                style={{ zIndex: 'var(--z-popover)' }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-[var(--text-primary)]">
                    Local Persistence
                  </span>
                  <span className="font-mono-tech text-[10px] text-[var(--text-tertiary)]">
                    {Object.keys(activeDocument.objects).length} objects
                  </span>
                </div>

                <div className="mt-2 space-y-1 text-[11px] text-[var(--text-secondary)]">
                  <div className="flex justify-between">
                    <span>Last saved</span>
                    <span className="font-mono-tech text-[var(--text-primary)]">
                      {formatTime(lastSavedAt)}
                    </span>
                  </div>
                  {activeBoardMeta?.checksum && (
                    <div className="flex justify-between">
                      <span>SHA-256</span>
                      <span className="font-mono-tech text-[var(--text-tertiary)]">
                        {activeBoardMeta.checksum.slice(0, 12)}…
                      </span>
                    </div>
                  )}
                </div>

                {saveError && (
                  <div className="mt-2 rounded-[6px] border border-[var(--status-danger)]/30 bg-[var(--status-danger-soft)] p-2 text-[11px] text-[var(--status-danger)]">
                    {saveError}
                  </div>
                )}

                <div className="mt-3 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSavePopoverOpen(false);
                      void flushSave();
                    }}
                    className="flex-1 rounded-[5px] bg-[var(--accent-primary)] px-2.5 py-1.5 text-[11.5px] font-medium text-white hover:bg-[var(--accent-primary-hover)]"
                  >
                    {saveStatus === 'error' ? 'Retry Save' : 'Save Now'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSavePopoverOpen(false);
                      openModal('backups');
                    }}
                    className="inline-flex items-center gap-1 rounded-[5px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                  >
                    <Archive size={12} />
                    <span>Backups</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <span className="mx-0.5 h-3.5 w-px bg-[var(--border-default)]" />

        {/* Undo / Redo */}
        <IconButton
          label={history.undoLabel ? `Undo ${history.undoLabel}` : 'Undo'}
          shortcut="Ctrl+Z"
          disabled={!activeDocument || !history.canUndo}
          onClick={() => getCanvasController()?.undo()}
        >
          <Undo2 size={14} />
        </IconButton>

        <IconButton
          label={history.redoLabel ? `Redo ${history.redoLabel}` : 'Redo'}
          shortcut="Ctrl+Y"
          disabled={!activeDocument || !history.canRedo}
          onClick={() => getCanvasController()?.redo()}
        >
          <Redo2 size={14} />
        </IconButton>

        <span className="mx-0.5 h-3.5 w-px bg-[var(--border-default)]" />

        {/* Quick Import Dropdown */}
        <div className="relative" ref={importMenuRef}>
          <button
            type="button"
            onClick={() => setImportMenuOpen((v) => !v)}
            title="Import Image, PDF, or .tessera Board"
            className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-transparent px-2 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <FileUp size={13.5} />
            <span className="hidden sm:inline">Import</span>
          </button>

          {importMenuOpen && (
            <div
              className="absolute right-0 mt-1.5 w-[206px] rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-popover)] py-1 shadow-[var(--shadow-lg)]"
              style={{ zIndex: 'var(--z-popover)' }}
            >
              <button
                type="button"
                disabled={!activeDocument}
                onClick={() => {
                  setImportMenuOpen(false);
                  onImportImage();
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-40"
              >
                <FileImage size={13.5} className="text-[var(--text-secondary)]" />
                <span>Insert Image onto Board…</span>
              </button>
              <button
                type="button"
                disabled={!activeDocument}
                onClick={() => {
                  setImportMenuOpen(false);
                  onImportPdf();
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-40"
              >
                <FileText size={13.5} className="text-[var(--text-secondary)]" />
                <span>Import PDF Pages…</span>
              </button>
              <div className="my-1 border-t border-[var(--border-subtle)]" />
              <button
                type="button"
                onClick={() => {
                  setImportMenuOpen(false);
                  onImportNativeBoard();
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
              >
                <FolderInput
                  size={13.5}
                  className="text-[var(--text-secondary)]"
                />
                <span>Import .tessera Backup…</span>
              </button>
            </div>
          )}
        </div>

        {/* Export Button */}
        <button
          type="button"
          disabled={!activeDocument}
          onClick={() => openExportModal({ initialTab: 'pdf' })}
          title="Export Board (Ctrl+Shift+E)"
          className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-2.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:opacity-40"
        >
          <Download size={13} />
          <span className="hidden sm:inline">Export</span>
        </button>

        <span className="mx-0.5 h-3.5 w-px bg-[var(--border-default)]" />

        {/* Focus Mode, Inspector, Theme, Settings */}
        <IconButton
          label={focusMode ? 'Exit Focus Mode' : 'Focus Mode'}
          shortcut="F11"
          active={focusMode}
          onClick={toggleFocusMode}
        >
          {focusMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </IconButton>

        <IconButton
          label={inspectorOpen ? 'Hide Inspector' : 'Show Inspector'}
          shortcut="Ctrl+Shift+\\"
          active={inspectorOpen}
          onClick={toggleInspector}
        >
          <PanelRight size={15} />
        </IconButton>

        <IconButton
          label={
            resolvedTheme === 'dark'
              ? 'Switch Workspace Chrome to Light Theme'
              : 'Switch Workspace Chrome to Dark Theme'
          }
          onClick={() => void cycleTheme()}
        >
          {resolvedTheme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
        </IconButton>

        <IconButton
          label="Application Settings"
          onClick={() => openSettingsModal('appearance')}
        >
          <Settings size={14.5} />
        </IconButton>

        {/* Native Frameless Windows Controls (Electron desktop only) */}
        {isElectron && (
          <div className="ml-1 flex items-center border-l border-[var(--border-subtle)] pl-1">
            <button
              type="button"
              onClick={() => void getTesseraAPI().window.minimize()}
              aria-label="Minimize window"
              className="inline-flex h-7 w-8 items-center justify-center rounded-[5px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              <Minus size={13} />
            </button>
            <button
              type="button"
              onClick={() => void getTesseraAPI().window.toggleMaximize()}
              aria-label={isWindowMaximized ? 'Restore window' : 'Maximize window'}
              className="inline-flex h-7 w-8 items-center justify-center rounded-[5px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              <Square size={11.5} />
            </button>
            <button
              type="button"
              onClick={() => void handleWindowClose()}
              aria-label="Close window"
              className="inline-flex h-7 w-8 items-center justify-center rounded-[5px] text-[var(--text-secondary)] hover:bg-[#c81e1e] hover:text-white"
            >
              <X size={14} />
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
