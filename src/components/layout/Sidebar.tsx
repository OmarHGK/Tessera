import {
  Archive,
  BookPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Edit3,
  FilePlus2,
  FileText,
  Folder,
  FolderInput,
  FolderPlus,
  LayoutTemplate,
  Maximize2,
  MoreHorizontal,
  Palette,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLibraryStore } from '../../store/libraryStore';
import { useSettingsStore } from '../../store/settingsStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import {
  BUILT_IN_BACKGROUND_PRESETS,
  PAPER_MARGIN_PRESETS,
  type BackgroundPreset,
  type BoardBackground,
  type CanvasLayoutMode,
  type PaperLayoutConfig,
  type PaperMarginPreset,
  type PaperOrientation,
  type PaperSizePreset,
} from '../../types/document';
import type { BoardMeta, Notebook, NotebookIcon, Section } from '../../types/library';
import {
  areBoardBackgroundsEqual,
  areBoardBackgroundSurfacesEqual,
  arePaperTemplatesEqual,
  createPaperLayout,
  describeBoardBackground,
  detectPaperMarginPreset,
  normalizePaperTemplateBackground,
  resolveNotebookDefaultBackground,
  resolveNotebookDefaultPaperBackground,
  stripPaperLayoutFromBackground,
} from '../../utils/documentFactory';
import { ContextMenu, type ContextMenuItem } from '../common/ContextMenu';
import {
  NOTEBOOK_ACCENT_COLORS,
  NOTEBOOK_ICON_OPTIONS,
  NotebookIconGlyph,
} from '../common/NotebookIconGlyph';
import { IconButton, Kbd } from '../common/UiPrimitives';
import { PresetThumbnail } from '../inspector/SurfaceInspector';

interface DragPayload {
  kind: 'board' | 'section';
  id: string;
  sourceNotebookId: string;
  sourceSectionId: string | null;
}

interface SidebarProps {
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onImportNativeBoard: () => void;
}

export function Sidebar({
  searchInputRef,
  onImportNativeBoard,
}: SidebarProps) {
  const tree = useLibraryStore((s) => s.tree);
  const activeBoardId = useLibraryStore((s) => s.activeBoardId);
  const activeNotebookId = useLibraryStore((s) => s.activeNotebookId);
  const searchQuery = useLibraryStore((s) => s.searchQuery);
  const searchResults = useLibraryStore((s) => s.searchResults);
  const searching = useLibraryStore((s) => s.searching);
  const favoritesCollapsed = useLibraryStore((s) => s.favoritesCollapsed);
  const recentsCollapsed = useLibraryStore((s) => s.recentsCollapsed);
  const collapsedNotebooks = useLibraryStore((s) => s.collapsedNotebooks);
  const collapsedSections = useLibraryStore((s) => s.collapsedSections);

  const setSearchQuery = useLibraryStore((s) => s.setSearchQuery);
  const clearSearch = useLibraryStore((s) => s.clearSearch);
  const toggleFavoritesCollapsed = useLibraryStore(
    (s) => s.toggleFavoritesCollapsed,
  );
  const toggleRecentsCollapsed = useLibraryStore(
    (s) => s.toggleRecentsCollapsed,
  );
  const toggleNotebookCollapsed = useLibraryStore(
    (s) => s.toggleNotebookCollapsed,
  );
  const toggleSectionCollapsed = useLibraryStore(
    (s) => s.toggleSectionCollapsed,
  );
  const createNotebook = useLibraryStore((s) => s.createNotebook);
  const updateNotebook = useLibraryStore((s) => s.updateNotebook);
  const deleteNotebook = useLibraryStore((s) => s.deleteNotebook);
  const createSection = useLibraryStore((s) => s.createSection);
  const updateSection = useLibraryStore((s) => s.updateSection);
  const deleteSection = useLibraryStore((s) => s.deleteSection);
  const moveSection = useLibraryStore((s) => s.moveSection);
  const createBoard = useLibraryStore((s) => s.createBoard);
  const updateBoardMeta = useLibraryStore((s) => s.updateBoardMeta);
  const duplicateBoard = useLibraryStore((s) => s.duplicateBoard);
  const deleteBoard = useLibraryStore((s) => s.deleteBoard);
  const moveBoard = useLibraryStore((s) => s.moveBoard);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);

  const sidebarOpen = useWorkspaceStore((s) => s.sidebarOpen);
  const sidebarWidth = useWorkspaceStore((s) => s.sidebarWidth);
  const setSidebarWidth = useWorkspaceStore((s) => s.setSidebarWidth);
  const openBoard = useWorkspaceStore((s) => s.openBoard);
  const closeActiveBoard = useWorkspaceStore((s) => s.closeActiveBoard);
  const openExportModal = useWorkspaceStore((s) => s.openExportModal);
  const openModal = useWorkspaceStore((s) => s.openModal);
  const openConfirmDialog = useWorkspaceStore((s) => s.openConfirmDialog);
  const addToast = useWorkspaceStore((s) => s.addToast);

  const defaultBackground = useSettingsStore((s) => s.settings.defaultBackground);
  const defaultPaperBackground = useSettingsStore(
    (s) => s.settings.defaultPaperBackground,
  );
  const customBackgroundPresets = useSettingsStore(
    (s) => s.settings.customBackgroundPresets,
  );

  // Inline editing state (scoped for boards so Recent/Favorites/Tree never mount duplicate autoFocus inputs)
  const [renaming, setRenaming] = useState<{
    kind: 'notebook' | 'section' | 'board';
    id: string;
    value: string;
    scope?: 'tree' | 'recent' | 'favorites';
  } | null>(null);

  // Context menu state
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    items: ContextMenuItem[];
  } | null>(null);

  // Create notebook modal state (lets user pick name, icon, accent color, and default board template)
  const [creatingNotebook, setCreatingNotebook] = useState(false);

  // Notebook appearance & default template customization modal
  const [customizingNotebook, setCustomizingNotebook] =
    useState<Notebook | null>(null);

  // Create board with explicit template override modal
  const [creatingBoardWithTemplate, setCreatingBoardWithTemplate] = useState<{
    notebook: Notebook;
    sectionId: string | null;
    initialLayoutMode?: CanvasLayoutMode;
  } | null>(null);

  // Quick-create menu popover (Board vs Paper choice)
  const [topNewMenuOpen, setTopNewMenuOpen] = useState(false);
  const topNewMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!topNewMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (topNewMenuRef.current && !topNewMenuRef.current.contains(e.target as Node)) {
        setTopNewMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTopNewMenuOpen(false);
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [topNewMenuOpen]);

  // Move board dialog state
  const [movingBoard, setMovingBoard] = useState<BoardMeta | null>(null);

  // Drag-and-drop visual targets
  const [dragPayload, setDragPayload] = useState<DragPayload | null>(null);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);

  // Resize handle drag
  const resizingRef = useRef(false);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!resizingRef.current) return;
      setSidebarWidth(e.clientX);
    };
    const onUp = () => {
      if (!resizingRef.current) return;
      resizingRef.current = false;
      document.body.style.cursor = '';
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [setSidebarWidth]);

  // Also match notebooks & sections locally during search so everything in the tree is discoverable
  const matchedContainers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return { notebooks: [] as Notebook[], sections: [] as { section: Section; notebookName: string }[] };
    const matchedNotebooks: Notebook[] = [];
    const matchedSections: { section: Section; notebookName: string }[] = [];
    for (const group of tree.notebooks) {
      if (group.notebook.name.toLowerCase().includes(q)) {
        matchedNotebooks.push(group.notebook);
      }
      for (const sec of group.sections) {
        if (sec.section.name.toLowerCase().includes(q)) {
          matchedSections.push({
            section: sec.section,
            notebookName: group.notebook.name,
          });
        }
      }
    }
    return { notebooks: matchedNotebooks, sections: matchedSections };
  }, [searchQuery, tree.notebooks]);

  if (!sidebarOpen) return null;

  const handleCreateNotebook = () => {
    setCreatingNotebook(true);
  };

  const handleCreateSection = async (notebookId: string) => {
    const nbGroup = tree.notebooks.find((n) => n.notebook.id === notebookId);
    const count = (nbGroup?.sections.length ?? 0) + 1;
    const sec = await createSection({
      notebookId,
      name: `Section ${count}`,
    });
    setRenaming({ kind: 'section', id: sec.id, value: sec.name });
  };

  const handleCreateBoard = async (
    notebookId?: string,
    sectionId: string | null = null,
    initialTitle?: string,
    overrideBackground?: BoardBackground,
    layoutMode: CanvasLayoutMode = 'infinite',
    paperOverride?: Partial<PaperLayoutConfig>,
  ) => {
    let targetNbId = notebookId ?? activeNotebookId ?? tree.notebooks[0]?.notebook.id;
    if (!targetNbId) {
      const nb = await createNotebook({
        name: 'Workspace',
        icon: 'compass',
        accentColor: '#2563EB',
        defaultBackground: { ...defaultBackground },
        defaultPaperBackground: structuredClone(defaultPaperBackground),
      });
      targetNbId = nb.id;
    }

    const effectiveMode: CanvasLayoutMode =
      overrideBackground?.layoutMode === 'paper' ? 'paper' : layoutMode;
    const title =
      initialTitle?.trim() ||
      (effectiveMode === 'paper' ? 'Untitled Paper' : 'Untitled Board');
    const meta = await createBoard({
      notebookId: targetNbId,
      sectionId,
      title,
      layoutMode: effectiveMode,
      ...(paperOverride ? { paper: paperOverride } : {}),
      ...(overrideBackground ? { background: { ...overrideBackground } } : {}),
    });
    await openBoard(meta.id);
    if (!initialTitle) {
      setRenaming({
        kind: 'board',
        id: meta.id,
        value: meta.title,
        scope: 'tree',
      });
    }
  };

  const openNewChoiceMenu = (
    e: React.MouseEvent,
    notebook: Notebook,
    sectionId: string | null,
  ) => {
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setContextMenu({
      x: rect.left,
      y: rect.bottom + 4,
      items: [
        {
          id: 'new-board',
          label: 'New Board (Infinite Canvas)',
          icon: <Maximize2 size={13} />,
          onSelect: () => void handleCreateBoard(notebook.id, sectionId, undefined, undefined, 'infinite'),
        },
        {
          id: 'new-paper',
          label: 'New Paper (Fixed Margins)',
          icon: <FileText size={13} />,
          onSelect: () => void handleCreateBoard(notebook.id, sectionId, undefined, undefined, 'paper'),
        },
        { id: 'div-new', divider: true },
        {
          id: 'new-custom',
          label: 'Custom Template & Paper…',
          icon: <LayoutTemplate size={13} />,
          onSelect: () =>
            setCreatingBoardWithTemplate({
              notebook,
              sectionId,
              initialLayoutMode: 'infinite',
            }),
        },
      ],
    });
  };

  const commitRename = async () => {
    if (!renaming) return;
    const { kind, id, value } = renaming;
    const trimmed = value.trim();
    setRenaming(null);
    if (!trimmed) return;
    try {
      if (kind === 'notebook') {
        await updateNotebook(id, { name: trimmed });
      } else if (kind === 'section') {
        await updateSection(id, { name: trimmed });
      } else {
        await updateBoardMeta(id, { title: trimmed });
        if (activeBoardId === id) {
          await useWorkspaceStore.getState().updateActiveBoardTitle(trimmed);
        }
      }
    } catch (err) {
      addToast({
        kind: 'error',
        title: 'Rename failed',
        description: err instanceof Error ? err.message : 'Unable to rename item',
      });
    }
  };

  const confirmDeleteNotebook = (nb: Notebook) => {
    openConfirmDialog({
      title: `Delete "${nb.name}"?`,
      message:
        'This permanently deletes the notebook along with all sections and boards inside it from your local Tessera library.',
      confirmLabel: 'Delete Notebook',
      destructive: true,
      onConfirm: async () => {
        const nbGroup = tree.notebooks.find((n) => n.notebook.id === nb.id);
        const containsActive =
          nbGroup?.directBoards.some((b) => b.id === activeBoardId) ||
          nbGroup?.sections.some((s) =>
            s.boards.some((b) => b.id === activeBoardId),
          );
        if (containsActive) {
          await closeActiveBoard();
        }
        await deleteNotebook(nb.id);
        addToast({ kind: 'info', title: `Deleted notebook "${nb.name}"` });
        const remaining = useLibraryStore.getState().getAllBoards();
        if (containsActive && remaining[0]) {
          await openBoard(remaining[0].id);
        }
      },
    });
  };

  const confirmDeleteSection = (sec: Section, boardCount: number) => {
    openConfirmDialog({
      title: `Delete section "${sec.name}"?`,
      message:
        boardCount > 0
          ? `This section contains ${boardCount} board${boardCount === 1 ? '' : 's'}. You can move them directly into the parent notebook or permanently delete them with the section.`
          : 'This removes the empty section from its notebook.',
      confirmLabel: boardCount > 0 ? 'Delete Section & Boards' : 'Delete Section',
      destructive: true,
      secondaryActionLabel:
        boardCount > 0 ? 'Move Boards to Notebook' : undefined,
      onSecondaryAction:
        boardCount > 0
          ? async () => {
              await deleteSection(sec.id, true);
              addToast({
                kind: 'info',
                title: `Removed "${sec.name}" and kept boards in notebook`,
              });
            }
          : undefined,
      onConfirm: async () => {
        const currentMeta = activeBoardId
          ? useLibraryStore.getState().findBoardMeta(activeBoardId)
          : null;
        const deletingActive = currentMeta?.sectionId === sec.id;
        if (deletingActive) await closeActiveBoard();
        await deleteSection(sec.id, false);
        addToast({ kind: 'info', title: `Deleted section "${sec.name}"` });
        const remaining = useLibraryStore.getState().getAllBoards();
        if (deletingActive && remaining[0]) {
          await openBoard(remaining[0].id);
        }
      },
    });
  };

  const confirmDeleteBoard = (board: BoardMeta) => {
    openConfirmDialog({
      title: `Delete "${board.title}"?`,
      message:
        'This permanently deletes the board file from your local library. Existing backups are preserved in Backups if needed.',
      confirmLabel: 'Delete Board',
      destructive: true,
      onConfirm: async () => {
        const isActive = activeBoardId === board.id;
        if (isActive) await closeActiveBoard();
        await deleteBoard(board.id);
        addToast({ kind: 'info', title: `Deleted board "${board.title}"` });
        if (isActive) {
          const remaining = useLibraryStore.getState().getAllBoards();
          if (remaining[0]) {
            await openBoard(remaining[0].id);
          }
        }
      },
    });
  };

  // Drag-and-drop handlers
  const parseDragPayload = (e: React.DragEvent): DragPayload | null => {
    try {
      const raw = e.dataTransfer.getData('application/x-tessera-drag');
      if (raw) return JSON.parse(raw) as DragPayload;
    } catch {
      // Fallback to state payload
    }
    return dragPayload;
  };

  const handleBoardDragStart = (e: React.DragEvent, board: BoardMeta) => {
    const payload: DragPayload = {
      kind: 'board',
      id: board.id,
      sourceNotebookId: board.notebookId,
      sourceSectionId: board.sectionId,
    };
    setDragPayload(payload);
    e.dataTransfer.setData('application/x-tessera-drag', JSON.stringify(payload));
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleSectionDragStart = (e: React.DragEvent, section: Section) => {
    const payload: DragPayload = {
      kind: 'section',
      id: section.id,
      sourceNotebookId: section.notebookId,
      sourceSectionId: null,
    };
    setDragPayload(payload);
    e.dataTransfer.setData('application/x-tessera-drag', JSON.stringify(payload));
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDropOnNotebook = async (
    e: React.DragEvent,
    notebookId: string,
  ) => {
    e.preventDefault();
    setDropTargetKey(null);
    const payload = parseDragPayload(e);
    setDragPayload(null);
    if (!payload) return;

    if (payload.kind === 'board') {
      if (
        payload.sourceNotebookId === notebookId &&
        payload.sourceSectionId === null
      ) {
        return;
      }
      await moveBoard({
        boardId: payload.id,
        targetNotebookId: notebookId,
        targetSectionId: null,
      });
      addToast({
        kind: 'success',
        title: 'Moved board to notebook root',
        durationMs: 2500,
      });
    } else if (payload.kind === 'section') {
      if (payload.sourceNotebookId === notebookId) return;
      await moveSection({
        sectionId: payload.id,
        targetNotebookId: notebookId,
      });
      addToast({
        kind: 'success',
        title: 'Moved section to notebook',
        durationMs: 2500,
      });
    }
  };

  const handleDropOnSection = async (
    e: React.DragEvent,
    notebookId: string,
    sectionId: string,
  ) => {
    e.preventDefault();
    setDropTargetKey(null);
    const payload = parseDragPayload(e);
    setDragPayload(null);
    if (!payload || payload.kind !== 'board') return;
    if (
      payload.sourceNotebookId === notebookId &&
      payload.sourceSectionId === sectionId
    ) {
      return;
    }
    await moveBoard({
      boardId: payload.id,
      targetNotebookId: notebookId,
      targetSectionId: sectionId,
    });
    addToast({
      kind: 'success',
      title: 'Moved board into section',
      durationMs: 2500,
    });
  };

  const handleDropOnBoard = async (
    e: React.DragEvent,
    targetBoard: BoardMeta,
  ) => {
    e.preventDefault();
    setDropTargetKey(null);
    const payload = parseDragPayload(e);
    setDragPayload(null);
    if (!payload || payload.kind !== 'board' || payload.id === targetBoard.id) {
      return;
    }
    await moveBoard({
      boardId: payload.id,
      targetNotebookId: targetBoard.notebookId,
      targetSectionId: targetBoard.sectionId,
      targetSortOrder: targetBoard.sortOrder,
    });
  };

  // Context menu builders
  const openNotebookMenu = (e: React.MouseEvent, nb: Notebook) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        {
          id: 'new-board',
          label: 'New Direct Board',
          icon: <FilePlus2 size={13} />,
          onSelect: () => void handleCreateBoard(nb.id, null, undefined, undefined, 'infinite'),
        },
        {
          id: 'new-paper',
          label: 'New Direct Paper',
          icon: <FileText size={13} />,
          onSelect: () => void handleCreateBoard(nb.id, null, undefined, undefined, 'paper'),
        },
        {
          id: 'new-board-template',
          label: 'New with Template & Paper…',
          icon: <LayoutTemplate size={13} />,
          onSelect: () =>
            setCreatingBoardWithTemplate({ notebook: nb, sectionId: null }),
        },
        {
          id: 'new-section',
          label: 'New Section',
          icon: <FolderPlus size={13} />,
          onSelect: () => void handleCreateSection(nb.id),
        },
        { id: 'div-1', divider: true },
        {
          id: 'customize',
          label: 'Customize & Default Template…',
          icon: <Palette size={13} />,
          onSelect: () => setCustomizingNotebook(nb),
        },
        {
          id: 'rename',
          label: 'Rename Notebook',
          icon: <Edit3 size={13} />,
          onSelect: () =>
            setRenaming({ kind: 'notebook', id: nb.id, value: nb.name }),
        },
        {
          id: 'export',
          label: 'Export Notebook…',
          icon: <Download size={13} />,
          onSelect: () =>
            openExportModal({
              initialTab: 'batch',
              batchTarget: 'notebook',
              batchNotebookId: nb.id,
            }),
        },
        { id: 'div-2', divider: true },
        {
          id: 'delete',
          label: 'Delete Notebook',
          icon: <Trash2 size={13} />,
          danger: true,
          onSelect: () => confirmDeleteNotebook(nb),
        },
      ],
    });
  };

  const openSectionMenu = (
    e: React.MouseEvent,
    sec: Section,
    boardCount: number,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const parentNb = tree.notebooks.find(
      (n) => n.notebook.id === sec.notebookId,
    )?.notebook;
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        {
          id: 'new-board',
          label: 'New Board in Section',
          icon: <FilePlus2 size={13} />,
          onSelect: () => void handleCreateBoard(sec.notebookId, sec.id, undefined, undefined, 'infinite'),
        },
        {
          id: 'new-paper',
          label: 'New Paper in Section',
          icon: <FileText size={13} />,
          onSelect: () => void handleCreateBoard(sec.notebookId, sec.id, undefined, undefined, 'paper'),
        },
        ...(parentNb
          ? [
              {
                id: 'new-board-template',
                label: 'New with Template & Paper…',
                icon: <LayoutTemplate size={13} />,
                onSelect: () =>
                  setCreatingBoardWithTemplate({
                    notebook: parentNb,
                    sectionId: sec.id,
                  }),
              },
            ]
          : []),
        {
          id: 'rename',
          label: 'Rename Section',
          icon: <Edit3 size={13} />,
          onSelect: () =>
            setRenaming({ kind: 'section', id: sec.id, value: sec.name }),
        },
        {
          id: 'export',
          label: 'Export Section…',
          icon: <Download size={13} />,
          onSelect: () =>
            openExportModal({
              initialTab: 'batch',
              batchTarget: 'section',
              batchNotebookId: sec.notebookId,
              batchSectionId: sec.id,
            }),
        },
        { id: 'div-1', divider: true },
        {
          id: 'delete',
          label: 'Delete Section',
          icon: <Trash2 size={13} />,
          danger: true,
          onSelect: () => confirmDeleteSection(sec, boardCount),
        },
      ],
    });
  };

  const openBoardMenu = (
    e: React.MouseEvent,
    board: BoardMeta,
    scope: 'tree' | 'recent' | 'favorites' = 'tree',
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        {
          id: 'open',
          label: 'Open Board',
          onSelect: () => void openBoard(board.id),
        },
        {
          id: 'rename',
          label: 'Rename',
          icon: <Edit3 size={13} />,
          onSelect: () =>
            setRenaming({
              kind: 'board',
              id: board.id,
              value: board.title,
              scope,
            }),
        },
        {
          id: 'duplicate',
          label: 'Duplicate',
          icon: <Copy size={13} />,
          onSelect: async () => {
            const dup = await duplicateBoard({ boardId: board.id });
            await openBoard(dup.id);
            addToast({ kind: 'success', title: `Duplicated "${board.title}"` });
          },
        },
        {
          id: 'favorite',
          label: board.favorite ? 'Remove from Favorites' : 'Add to Favorites',
          icon: <Star size={13} />,
          onSelect: () => void toggleFavorite(board.id),
        },
        {
          id: 'move',
          label: 'Move to…',
          icon: <FolderInput size={13} />,
          onSelect: () => setMovingBoard(board),
        },
        { id: 'div-1', divider: true },
        {
          id: 'export',
          label: 'Export Board…',
          icon: <Download size={13} />,
          onSelect: async () => {
            if (activeBoardId !== board.id) {
              await openBoard(board.id);
            }
            openExportModal({ initialTab: 'pdf' });
          },
        },
        {
          id: 'backups',
          label: 'Backups & Restore',
          icon: <Archive size={13} />,
          onSelect: async () => {
            if (activeBoardId !== board.id) {
              await openBoard(board.id);
            }
            openModal('backups');
          },
        },
        { id: 'div-2', divider: true },
        {
          id: 'delete',
          label: 'Delete Board',
          icon: <Trash2 size={13} />,
          danger: true,
          onSelect: () => confirmDeleteBoard(board),
        },
      ],
    });
  };

  const renderBoardRow = (
    board: BoardMeta,
    indentClass: string,
    scope: 'tree' | 'recent' | 'favorites',
  ) => {
    const isActive = activeBoardId === board.id;
    const isRenamingThis =
      renaming?.kind === 'board' &&
      renaming.id === board.id &&
      (renaming.scope ?? 'tree') === scope;
    const dropKey = `board:${board.id}`;
    const isDropTarget = dropTargetKey === dropKey;

    return (
      <div
        key={`${scope}:${board.id}`}
        draggable={!isRenamingThis}
        onDragStart={(e) => handleBoardDragStart(e, board)}
        onDragEnd={() => {
          setDragPayload(null);
          setDropTargetKey(null);
        }}
        onDragOver={(e) => {
          if (dragPayload?.kind === 'board' && dragPayload.id !== board.id) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            setDropTargetKey(dropKey);
          }
        }}
        onDragLeave={() => {
          if (dropTargetKey === dropKey) setDropTargetKey(null);
        }}
        onDrop={(e) => void handleDropOnBoard(e, board)}
        onContextMenu={(e) => openBoardMenu(e, board, scope)}
        onClick={() => {
          if (!isRenamingThis) void openBoard(board.id);
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          setRenaming({
            kind: 'board',
            id: board.id,
            value: board.title,
            scope,
          });
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !isRenamingThis) {
            void openBoard(board.id);
          }
        }}
        className={`group flex cursor-pointer items-center justify-between gap-1.5 rounded-[6px] py-1 pr-1.5 text-[12.5px] transition-colors ${indentClass} ${
          isDropTarget
            ? 'border-t-2 border-[var(--accent-primary)] bg-[var(--accent-soft)]'
            : isActive
              ? 'bg-[var(--accent-soft)] font-medium text-[var(--text-primary)]'
              : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {/* Miniature surface indicator: portrait page for Paper, square swatch for Board */}
          {board.layoutMode === 'paper' ? (
            <span
              className="relative flex h-3.5 w-2.5 shrink-0 items-center justify-center rounded-[1.5px] border border-black/25 shadow-2xs dark:border-white/30"
              style={{ backgroundColor: board.backgroundColor }}
              title={`Paper (${board.backgroundType})`}
              aria-label="Paper document"
            >
              <span className="h-[1px] w-1.5 rounded-full bg-current opacity-35" />
            </span>
          ) : (
            <span
              className="h-3.5 w-3.5 shrink-0 rounded-[3px] border border-black/15 shadow-2xs dark:border-white/20"
              style={{ backgroundColor: board.backgroundColor }}
              title={`Surface: ${board.backgroundType}`}
            />
          )}
          {isRenamingThis ? (
            <input
              type="text"
              autoFocus
              aria-label="Rename board"
              value={renaming.value}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) =>
                setRenaming({ ...renaming, value: e.target.value })
              }
              onBlur={() => void commitRename()}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') void commitRename();
                if (e.key === 'Escape') setRenaming(null);
              }}
              className="w-full min-w-0 rounded-[4px] border border-[var(--border-focus)] bg-[var(--surface-input)] px-1 py-0 text-[12px] text-[var(--text-primary)] outline-none"
            />
          ) : (
            <span className="truncate">{board.title}</span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {board.favorite && (
            <Star
              size={11}
              className="text-amber-500"
              fill="currentColor"
              aria-label="Favorite board"
            />
          )}
          <button
            type="button"
            onClick={(e) => openBoardMenu(e, board, scope)}
            aria-label={`More actions for ${board.title}`}
            className="rounded-[4px] p-0.5 text-[var(--text-tertiary)] opacity-0 transition-opacity hover:bg-[var(--surface-active)] hover:text-[var(--text-primary)] group-hover:opacity-100 focus:opacity-100"
          >
            <MoreHorizontal size={13} />
          </button>
        </div>
      </div>
    );
  };

  return (
    <aside
      aria-label="Tessera Library Sidebar"
      style={{ width: sidebarWidth, zIndex: 'var(--z-sidebar)' }}
      className="relative flex h-full shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--surface-sidebar)] select-none"
    >
      {/* Top Search & Quick Create Bar */}
      <div className="space-y-2 border-b border-[var(--border-subtle)] p-2.5">
        <div className="relative flex items-center">
          <Search
            size={13.5}
            className="pointer-events-none absolute left-2.5 text-[var(--text-tertiary)]"
          />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => void setSearchQuery(e.target.value)}
            placeholder="Search library…"
            aria-label="Search notebooks, sections, and boards"
            className="h-7 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] pr-12 pl-7 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-focus)] focus:outline-none"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={clearSearch}
              aria-label="Clear search"
              className="absolute right-1.5 rounded-[4px] p-0.5 text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              <X size={12.5} />
            </button>
          ) : (
            <span className="pointer-events-none absolute right-2">
              <Kbd>Ctrl+K</Kbd>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <div className="relative flex-1" ref={topNewMenuRef}>
            <button
              type="button"
              aria-label="New board or paper"
              aria-haspopup="menu"
              aria-expanded={topNewMenuOpen}
              onClick={() => setTopNewMenuOpen((v) => !v)}
              className="flex w-full items-center justify-center gap-1.5 rounded-[6px] bg-[var(--accent-primary)] px-2.5 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-[var(--accent-primary-hover)]"
            >
              <Plus size={13.5} />
              <span>New</span>
              <ChevronDown size={12} className="ml-0.5 opacity-85" />
            </button>

            {topNewMenuOpen && (
              <div
                role="menu"
                aria-label="Create new canvas"
                className="absolute right-0 left-0 mt-1.5 rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-popover)] p-1 shadow-[var(--shadow-lg)]"
                style={{ zIndex: 'var(--z-popover)' }}
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setTopNewMenuOpen(false);
                    void handleCreateBoard(undefined, null, undefined, undefined, 'infinite');
                  }}
                  className="flex w-full items-start gap-2 rounded-[5px] px-2 py-1.5 text-left transition-colors hover:bg-[var(--surface-hover)]"
                >
                  <Maximize2 size={14} className="mt-0.5 shrink-0 text-[var(--accent-primary)]" />
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-[var(--text-primary)]">
                      New Board
                    </div>
                    <div className="text-[10.5px] leading-tight text-[var(--text-tertiary)]">
                      Infinite whiteboard canvas
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setTopNewMenuOpen(false);
                    void handleCreateBoard(undefined, null, undefined, undefined, 'paper');
                  }}
                  className="mt-0.5 flex w-full items-start gap-2 rounded-[5px] px-2 py-1.5 text-left transition-colors hover:bg-[var(--surface-hover)]"
                >
                  <FileText size={14} className="mt-0.5 shrink-0 text-[var(--accent-primary)]" />
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-[var(--text-primary)]">
                      New Paper
                    </div>
                    <div className="text-[10.5px] leading-tight text-[var(--text-tertiary)]">
                      Fixed-margin notebook page (A4)
                    </div>
                  </div>
                </button>
                {(() => {
                  const targetNb =
                    tree.notebooks.find((n) => n.notebook.id === activeNotebookId)
                      ?.notebook ?? tree.notebooks[0]?.notebook;
                  if (!targetNb) return null;
                  return (
                    <>
                      <div className="my-1 border-t border-[var(--border-subtle)]" />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setTopNewMenuOpen(false);
                          setCreatingBoardWithTemplate({
                            notebook: targetNb,
                            sectionId: null,
                            initialLayoutMode: 'infinite',
                          });
                        }}
                        className="flex w-full items-center gap-2 rounded-[5px] px-2 py-1.5 text-left text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                      >
                        <LayoutTemplate size={13} className="shrink-0" />
                        <span className="truncate">Custom Template &amp; Paper…</span>
                      </button>
                    </>
                  );
                })()}
              </div>
            )}
          </div>
          <IconButton
            label="New Notebook"
            size="md"
            className="border border-[var(--border-default)] bg-[var(--surface-panel)]"
            onClick={() => void handleCreateNotebook()}
          >
            <BookPlus size={14} />
          </IconButton>
        </div>
      </div>

      {/* Scrollable Library Content */}
      <div className="flex-1 overflow-y-auto px-2 py-2.5">
        {searchQuery.trim() ? (
          /* Live Search Results */
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                Search Results
              </span>
              <span className="font-mono-tech text-[10.5px] text-[var(--text-tertiary)]">
                {searching
                  ? '…'
                  : searchResults.length +
                    matchedContainers.notebooks.length +
                    matchedContainers.sections.length}
              </span>
            </div>

            {matchedContainers.notebooks.length > 0 && (
              <div className="space-y-0.5">
                <div className="px-1 text-[10.5px] font-medium text-[var(--text-tertiary)]">
                  Notebooks
                </div>
                {matchedContainers.notebooks.map((nb) => (
                  <button
                    key={nb.id}
                    type="button"
                    onClick={() => {
                      clearSearch();
                      if (collapsedNotebooks[nb.id]) {
                        toggleNotebookCollapsed(nb.id);
                      }
                    }}
                    className="flex w-full items-center gap-2 rounded-[6px] px-2 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                  >
                    <NotebookIconGlyph
                      icon={nb.icon}
                      color={nb.accentColor}
                      size={13.5}
                    />
                    <span className="truncate font-medium">{nb.name}</span>
                  </button>
                ))}
              </div>
            )}

            {matchedContainers.sections.length > 0 && (
              <div className="space-y-0.5">
                <div className="px-1 text-[10.5px] font-medium text-[var(--text-tertiary)]">
                  Sections
                </div>
                {matchedContainers.sections.map(({ section, notebookName }) => (
                  <button
                    key={section.id}
                    type="button"
                    onClick={() => {
                      clearSearch();
                      if (collapsedNotebooks[section.notebookId]) {
                        toggleNotebookCollapsed(section.notebookId);
                      }
                      if (collapsedSections[section.id]) {
                        toggleSectionCollapsed(section.id);
                      }
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Folder
                        size={13}
                        className="shrink-0 text-[var(--text-tertiary)]"
                      />
                      <span className="truncate">{section.name}</span>
                    </span>
                    <span className="truncate text-[10.5px] text-[var(--text-tertiary)]">
                      {notebookName}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {searchResults.length > 0 && (
              <div className="space-y-1">
                <div className="px-1 text-[10.5px] font-medium text-[var(--text-tertiary)]">
                  Boards
                </div>
                {searchResults.map((res) => (
                  <button
                    key={res.board.id}
                    type="button"
                    onClick={() => void openBoard(res.board.id)}
                    className={`flex w-full flex-col gap-0.5 rounded-[6px] px-2 py-1.5 text-left transition-colors ${
                      activeBoardId === res.board.id
                        ? 'bg-[var(--accent-soft)]'
                        : 'hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[12.5px] font-medium text-[var(--text-primary)]">
                        {res.board.title}
                      </span>
                      <span className="rounded-[4px] bg-[var(--surface-subtle)] px-1.5 py-[1px] text-[10px] text-[var(--text-tertiary)]">
                        {res.matchField}
                      </span>
                    </div>
                    <div className="truncate text-[11px] text-[var(--text-tertiary)]">
                      {res.notebookName}
                      {res.sectionName ? ` / ${res.sectionName}` : ''}
                    </div>
                    {res.snippet && res.matchField === 'content' && (
                      <div className="truncate text-[11px] text-[var(--text-secondary)]">
                        {res.snippet}
                      </div>
                    )}
                  </button>
                ))}
              </div>
            )}

            {!searching &&
              searchResults.length === 0 &&
              matchedContainers.notebooks.length === 0 &&
              matchedContainers.sections.length === 0 && (
                <div className="rounded-[8px] border border-dashed border-[var(--border-default)] px-3 py-5 text-center">
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    No matches for "{searchQuery.trim()}"
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      const title = searchQuery.trim();
                      clearSearch();
                      void handleCreateBoard(undefined, null, title);
                    }}
                    className="mt-2.5 inline-flex items-center gap-1 rounded-[5px] bg-[var(--accent-primary)] px-2.5 py-1 text-[11.5px] font-medium text-white hover:bg-[var(--accent-primary-hover)]"
                  >
                    <Plus size={12} />
                    <span>Create "{searchQuery.trim()}"</span>
                  </button>
                </div>
              )}
          </div>
        ) : (
          <div className="space-y-4">
            {/* Favorites */}
            {tree.favorites.length > 0 && (
              <div>
                <button
                  type="button"
                  onClick={toggleFavoritesCollapsed}
                  className="mb-1 flex w-full items-center justify-between px-1 py-0.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
                >
                  <span className="flex items-center gap-1.5">
                    {favoritesCollapsed ? (
                      <ChevronRight size={12} />
                    ) : (
                      <ChevronDown size={12} />
                    )}
                    <Star size={11} className="text-amber-500" />
                    <span>Favorites</span>
                  </span>
                  <span className="font-mono-tech text-[10px]">
                    {tree.favorites.length}
                  </span>
                </button>
                {!favoritesCollapsed && (
                  <div className="space-y-0.5">
                    {tree.favorites.map((b) =>
                      renderBoardRow(b, 'pl-2.5', 'favorites'),
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Recent Boards */}
            {tree.recentBoards.length > 0 && (
              <div>
                <button
                  type="button"
                  onClick={toggleRecentsCollapsed}
                  className="mb-1 flex w-full items-center justify-between px-1 py-0.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
                >
                  <span className="flex items-center gap-1.5">
                    {recentsCollapsed ? (
                      <ChevronRight size={12} />
                    ) : (
                      <ChevronDown size={12} />
                    )}
                    <Clock size={11} />
                    <span>Recent</span>
                  </span>
                  <span className="font-mono-tech text-[10px]">
                    {tree.recentBoards.length}
                  </span>
                </button>
                {!recentsCollapsed && (
                  <div className="space-y-0.5">
                    {tree.recentBoards.map((b) =>
                      renderBoardRow(b, 'pl-2.5', 'recent'),
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Notebooks Tree */}
            <div>
              <div className="mb-1 flex items-center justify-between px-1">
                <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                  Notebooks
                </span>
                <button
                  type="button"
                  onClick={() => void handleCreateNotebook()}
                  title="New Notebook"
                  aria-label="Create notebook"
                  className="rounded-[4px] p-0.5 text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                >
                  <Plus size={13} />
                </button>
              </div>

              {tree.notebooks.length === 0 ? (
                <div className="rounded-[8px] border border-dashed border-[var(--border-default)] px-3 py-5 text-center">
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    Your library is empty.
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleCreateNotebook()}
                    className="mt-2 inline-flex items-center gap-1 rounded-[5px] bg-[var(--accent-primary)] px-2.5 py-1 text-[11.5px] font-medium text-white hover:bg-[var(--accent-primary-hover)]"
                  >
                    <BookPlus size={12} />
                    <span>Create Notebook</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {tree.notebooks.map((nbGroup) => {
                    const { notebook, directBoards, sections } = nbGroup;
                    const isCollapsed = Boolean(collapsedNotebooks[notebook.id]);
                    const isRenamingNb =
                      renaming?.kind === 'notebook' &&
                      renaming.id === notebook.id;
                    const nbDropKey = `nb:${notebook.id}`;
                    const isNbDrop = dropTargetKey === nbDropKey;
                    const isEmpty =
                      directBoards.length === 0 && sections.length === 0;
                    const nbDefaultBg = resolveNotebookDefaultBackground(
                      notebook,
                      defaultBackground,
                    );
                    const nbDefaultPaperBg = resolveNotebookDefaultPaperBackground(
                      notebook,
                      defaultPaperBackground,
                    );
                    const nbDefaultLabel = describeBoardBackground(
                      nbDefaultBg,
                      customBackgroundPresets,
                    );
                    const nbDefaultPaperLabel = describeBoardBackground(
                      nbDefaultPaperBg,
                      customBackgroundPresets,
                    );

                    return (
                      <div key={notebook.id} className="space-y-0.5">
                        {/* Notebook Header (Drop target for direct boards & sections) */}
                        <div
                          onContextMenu={(e) => openNotebookMenu(e, notebook)}
                          onDragOver={(e) => {
                            if (dragPayload) {
                              e.preventDefault();
                              e.dataTransfer.dropEffect = 'move';
                              setDropTargetKey(nbDropKey);
                            }
                          }}
                          onDragLeave={() => {
                            if (dropTargetKey === nbDropKey) {
                              setDropTargetKey(null);
                            }
                          }}
                          onDrop={(e) =>
                            void handleDropOnNotebook(e, notebook.id)
                          }
                          className={`group relative flex items-center justify-between gap-1 rounded-[6px] px-1.5 py-1 transition-colors ${
                            isNbDrop
                              ? 'bg-[var(--accent-soft)] ring-1 ring-[var(--accent-primary)]'
                              : 'hover:bg-[var(--surface-hover)]'
                          }`}
                        >
                          {/* Subtle notebook accent bar */}
                          <span
                            className="absolute top-1.5 bottom-1.5 left-0 w-[2.5px] rounded-full"
                            style={{ backgroundColor: notebook.accentColor }}
                          />

                          {isRenamingNb ? (
                            <div className="flex min-w-0 flex-1 items-center gap-1.5 pl-1">
                              {isCollapsed ? (
                                <ChevronRight
                                  size={13}
                                  className="shrink-0 text-[var(--text-tertiary)]"
                                />
                              ) : (
                                <ChevronDown
                                  size={13}
                                  className="shrink-0 text-[var(--text-tertiary)]"
                                />
                              )}
                              <NotebookIconGlyph
                                icon={notebook.icon}
                                color={notebook.accentColor}
                                size={14}
                                className="shrink-0"
                              />
                              <input
                                type="text"
                                autoFocus
                                value={renaming.value}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) =>
                                  setRenaming({
                                    ...renaming,
                                    value: e.target.value,
                                  })
                                }
                                onBlur={() => void commitRename()}
                                onKeyDown={(e) => {
                                  e.stopPropagation();
                                  if (e.key === 'Enter') void commitRename();
                                  if (e.key === 'Escape') setRenaming(null);
                                }}
                                aria-label="Rename notebook"
                                className="w-full min-w-0 rounded-[4px] border border-[var(--border-focus)] bg-[var(--surface-input)] px-1 text-[12px] font-medium text-[var(--text-primary)] outline-none"
                              />
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => toggleNotebookCollapsed(notebook.id)}
                              className="flex min-w-0 flex-1 items-center gap-1.5 pl-1 text-left"
                            >
                              {isCollapsed ? (
                                <ChevronRight
                                  size={13}
                                  className="shrink-0 text-[var(--text-tertiary)]"
                                />
                              ) : (
                                <ChevronDown
                                  size={13}
                                  className="shrink-0 text-[var(--text-tertiary)]"
                                />
                              )}
                              <NotebookIconGlyph
                                icon={notebook.icon}
                                color={notebook.accentColor}
                                size={14}
                                className="shrink-0"
                              />
                              <span
                                onDoubleClick={(e) => {
                                  e.stopPropagation();
                                  setRenaming({
                                    kind: 'notebook',
                                    id: notebook.id,
                                    value: notebook.name,
                                  });
                                }}
                                title={`${notebook.name} — Board: ${nbDefaultLabel} · Paper: ${nbDefaultPaperLabel}`}
                                className="truncate text-[12.5px] font-medium text-[var(--text-primary)]"
                              >
                                {notebook.name}
                              </span>
                            </button>
                          )}

                          <span
                            className="flex shrink-0 items-center gap-0.5 group-hover:hidden"
                            title={`Board: ${nbDefaultLabel} · Paper: ${nbDefaultPaperLabel}`}
                          >
                            <span
                              className="h-2.5 w-2.5 rounded-[2px] border border-black/20 dark:border-white/25"
                              style={{ backgroundColor: nbDefaultBg.backgroundColor }}
                            />
                            <span
                              className="h-2.5 w-2 rounded-[1.5px] border border-black/25 dark:border-white/30"
                              style={{ backgroundColor: nbDefaultPaperBg.backgroundColor }}
                            />
                          </span>

                          <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex focus-within:flex">
                            <button
                              type="button"
                              title="New board or paper"
                              aria-label={`New board in ${notebook.name}`}
                              onClick={(e) => openNewChoiceMenu(e, notebook, null)}
                              className="rounded-[4px] p-0.5 text-[var(--text-tertiary)] hover:bg-[var(--surface-active)] hover:text-[var(--text-primary)]"
                            >
                              <Plus size={13} />
                            </button>
                            <button
                              type="button"
                              title="Notebook options"
                              aria-label={`Options for ${notebook.name}`}
                              onClick={(e) => openNotebookMenu(e, notebook)}
                              className="rounded-[4px] p-0.5 text-[var(--text-tertiary)] hover:bg-[var(--surface-active)] hover:text-[var(--text-primary)]"
                            >
                              <MoreHorizontal size={13} />
                            </button>
                          </div>
                        </div>

                        {/* Notebook Children: Direct Boards + Optional Sections */}
                        {!isCollapsed && (
                          <div className="space-y-0.5 pl-2">
                            {directBoards.map((board) =>
                              renderBoardRow(board, 'pl-3', 'tree'),
                            )}

                            {sections.map((secGroup) => {
                              const { section, boards } = secGroup;
                              const isSecCollapsed = Boolean(
                                collapsedSections[section.id],
                              );
                              const isRenamingSec =
                                renaming?.kind === 'section' &&
                                renaming.id === section.id;
                              const secDropKey = `sec:${section.id}`;
                              const isSecDrop = dropTargetKey === secDropKey;

                              return (
                                <div key={section.id} className="space-y-0.5">
                                  <div
                                    draggable={!isRenamingSec}
                                    onDragStart={(e) =>
                                      handleSectionDragStart(e, section)
                                    }
                                    onDragEnd={() => {
                                      setDragPayload(null);
                                      setDropTargetKey(null);
                                    }}
                                    onDragOver={(e) => {
                                      if (dragPayload?.kind === 'board') {
                                        e.preventDefault();
                                        e.dataTransfer.dropEffect = 'move';
                                        setDropTargetKey(secDropKey);
                                      }
                                    }}
                                    onDragLeave={() => {
                                      if (dropTargetKey === secDropKey) {
                                        setDropTargetKey(null);
                                      }
                                    }}
                                    onDrop={(e) =>
                                      void handleDropOnSection(
                                        e,
                                        notebook.id,
                                        section.id,
                                      )
                                    }
                                    onContextMenu={(e) =>
                                      openSectionMenu(e, section, boards.length)
                                    }
                                    className={`group flex items-center justify-between gap-1 rounded-[6px] py-1 pr-1.5 pl-2 transition-colors ${
                                      isSecDrop
                                        ? 'bg-[var(--accent-soft)] ring-1 ring-[var(--accent-primary)]'
                                        : 'hover:bg-[var(--surface-hover)]'
                                    }`}
                                  >
                                    {isRenamingSec ? (
                                      <div className="flex min-w-0 flex-1 items-center gap-1.5">
                                        {isSecCollapsed ? (
                                          <ChevronRight
                                            size={12}
                                            className="shrink-0 text-[var(--text-tertiary)]"
                                          />
                                        ) : (
                                          <ChevronDown
                                            size={12}
                                            className="shrink-0 text-[var(--text-tertiary)]"
                                          />
                                        )}
                                        <Folder
                                          size={13}
                                          className="shrink-0 text-[var(--text-tertiary)]"
                                        />
                                        <input
                                          type="text"
                                          autoFocus
                                          value={renaming.value}
                                          onClick={(e) => e.stopPropagation()}
                                          onChange={(e) =>
                                            setRenaming({
                                              ...renaming,
                                              value: e.target.value,
                                            })
                                          }
                                          onBlur={() => void commitRename()}
                                          onKeyDown={(e) => {
                                            e.stopPropagation();
                                            if (e.key === 'Enter') {
                                              void commitRename();
                                            }
                                            if (e.key === 'Escape') {
                                              setRenaming(null);
                                            }
                                          }}
                                          aria-label="Rename section"
                                          className="w-full min-w-0 rounded-[4px] border border-[var(--border-focus)] bg-[var(--surface-input)] px-1 text-[12px] text-[var(--text-primary)] outline-none"
                                        />
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          toggleSectionCollapsed(section.id)
                                        }
                                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                                      >
                                        {isSecCollapsed ? (
                                          <ChevronRight
                                            size={12}
                                            className="shrink-0 text-[var(--text-tertiary)]"
                                          />
                                        ) : (
                                          <ChevronDown
                                            size={12}
                                            className="shrink-0 text-[var(--text-tertiary)]"
                                          />
                                        )}
                                        <Folder
                                          size={13}
                                          className="shrink-0 text-[var(--text-tertiary)]"
                                        />
                                        <span
                                          onDoubleClick={(e) => {
                                            e.stopPropagation();
                                            setRenaming({
                                              kind: 'section',
                                              id: section.id,
                                              value: section.name,
                                            });
                                          }}
                                          className="truncate text-[12px] font-medium text-[var(--text-secondary)]"
                                        >
                                          {section.name}
                                        </span>
                                      </button>
                                    )}

                                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                                      <button
                                        type="button"
                                        title="New board or paper in section"
                                        onClick={(e) => openNewChoiceMenu(e, notebook, section.id)}
                                        className="rounded-[4px] p-0.5 text-[var(--text-tertiary)] hover:bg-[var(--surface-active)] hover:text-[var(--text-primary)]"
                                      >
                                        <Plus size={12.5} />
                                      </button>
                                      <button
                                        type="button"
                                        title="Section options"
                                        onClick={(e) =>
                                          openSectionMenu(
                                            e,
                                            section,
                                            boards.length,
                                          )
                                        }
                                        className="rounded-[4px] p-0.5 text-[var(--text-tertiary)] hover:bg-[var(--surface-active)] hover:text-[var(--text-primary)]"
                                      >
                                        <MoreHorizontal size={12.5} />
                                      </button>
                                    </div>
                                  </div>

                                  {!isSecCollapsed && (
                                    <div className="space-y-0.5">
                                      {boards.length === 0 ? (
                                        <div className="ml-6 flex items-center gap-1.5 py-0.5 text-[11px] text-[var(--text-tertiary)]">
                                          <button
                                            type="button"
                                            onClick={() =>
                                              void handleCreateBoard(
                                                notebook.id,
                                                section.id,
                                                undefined,
                                                undefined,
                                                'infinite',
                                              )
                                            }
                                            className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 hover:bg-[var(--surface-hover)] hover:text-[var(--text-secondary)]"
                                          >
                                            <Plus size={11} />
                                            <span>Board</span>
                                          </button>
                                          <span>·</span>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              void handleCreateBoard(
                                                notebook.id,
                                                section.id,
                                                undefined,
                                                undefined,
                                                'paper',
                                              )
                                            }
                                            className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 hover:bg-[var(--surface-hover)] hover:text-[var(--text-secondary)]"
                                          >
                                            <FileText size={11} />
                                            <span>Paper</span>
                                          </button>
                                        </div>
                                      ) : (
                                        boards.map((board) =>
                                          renderBoardRow(board, 'pl-6', 'tree'),
                                        )
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })}

                            {isEmpty && (
                              <div className="ml-3 flex flex-wrap items-center gap-1 py-1 text-[11px] text-[var(--text-tertiary)]">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleCreateBoard(notebook.id, null, undefined, undefined, 'infinite')
                                  }
                                  className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                                >
                                  <Plus size={11} />
                                  <span>Board</span>
                                </button>
                                <span>·</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleCreateBoard(notebook.id, null, undefined, undefined, 'paper')
                                  }
                                  className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                                >
                                  <FileText size={11} />
                                  <span>Paper</span>
                                </button>
                                <span>·</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleCreateSection(notebook.id)
                                  }
                                  className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-0.5 hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                                >
                                  <FolderPlus size={11} />
                                  <span>Section</span>
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Sidebar Footer */}
      <div className="flex items-center justify-between border-t border-[var(--border-subtle)] px-3 py-2 text-[11px] text-[var(--text-tertiary)]">
        <span className="font-mono-tech">
          {tree.totalBoards} {tree.totalBoards === 1 ? 'board' : 'boards'}
        </span>
        <div className="flex items-center gap-1">
          <IconButton
            label="Import .tessera Board"
            size="xs"
            onClick={onImportNativeBoard}
          >
            <FolderInput size={12.5} />
          </IconButton>
          <IconButton
            label="Backups & Integrity"
            size="xs"
            disabled={!activeBoardId}
            onClick={() => openModal('backups')}
          >
            <Archive size={12.5} />
          </IconButton>
        </div>
      </div>

      {/* Right Resize Handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize library sidebar"
        onMouseDown={() => {
          resizingRef.current = true;
          document.body.style.cursor = 'col-resize';
        }}
        className="absolute top-0 right-0 bottom-0 w-1 cursor-col-resize transition-colors hover:bg-[var(--accent-primary)]/40"
      />

      {/* Context Menu */}
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
        />
      )}

      {/* Create Notebook Modal */}
      {creatingNotebook && (
        <NotebookCreateModal
          defaultName={`Notebook ${tree.notebooks.length + 1}`}
          defaultColor={
            NOTEBOOK_ACCENT_COLORS[
              tree.notebooks.length % NOTEBOOK_ACCENT_COLORS.length
            ]
          }
          appDefaultBackground={defaultBackground}
          appDefaultPaperBackground={defaultPaperBackground}
          customPresets={customBackgroundPresets}
          onClose={() => setCreatingNotebook(false)}
          onCreate={async (
            name,
            icon,
            accentColor,
            chosenDefaultBackground,
            chosenDefaultPaperBackground,
          ) => {
            const nb = await createNotebook({
              name,
              icon,
              accentColor,
              defaultBackground: chosenDefaultBackground,
              defaultPaperBackground: chosenDefaultPaperBackground,
            });
            setCreatingNotebook(false);
            addToast({
              kind: 'success',
              title: `Created notebook "${nb.name}"`,
              description: `Board: ${describeBoardBackground(chosenDefaultBackground, customBackgroundPresets)} · Paper: ${describeBoardBackground(chosenDefaultPaperBackground, customBackgroundPresets)}`,
              durationMs: 2500,
            });
          }}
        />
      )}

      {/* Customize Notebook Icon, Color & Default Board/Paper Templates Dialog */}
      {customizingNotebook && (
        <NotebookCustomizeModal
          notebook={customizingNotebook}
          appDefaultBackground={defaultBackground}
          appDefaultPaperBackground={defaultPaperBackground}
          customPresets={customBackgroundPresets}
          onClose={() => setCustomizingNotebook(null)}
          onSave={async (
            icon,
            accentColor,
            chosenDefaultBackground,
            chosenDefaultPaperBackground,
          ) => {
            await updateNotebook(customizingNotebook.id, {
              icon,
              accentColor,
              defaultBackground: chosenDefaultBackground,
              defaultPaperBackground: chosenDefaultPaperBackground,
            });
            setCustomizingNotebook(null);
            addToast({
              kind: 'success',
              title: `Updated "${customizingNotebook.name}"`,
              description: `Board: ${describeBoardBackground(chosenDefaultBackground, customBackgroundPresets)} · Paper: ${describeBoardBackground(chosenDefaultPaperBackground, customBackgroundPresets)}`,
              durationMs: 2500,
            });
          }}
        />
      )}

      {/* New Board or Paper with Template Override Dialog */}
      {creatingBoardWithTemplate && (
        <NewBoardWithTemplateModal
          notebook={creatingBoardWithTemplate.notebook}
          initialLayoutMode={creatingBoardWithTemplate.initialLayoutMode ?? 'infinite'}
          appDefaultBackground={defaultBackground}
          appDefaultPaperBackground={defaultPaperBackground}
          customPresets={customBackgroundPresets}
          onClose={() => setCreatingBoardWithTemplate(null)}
          onCreate={async (title, chosenBackground, updateNbDefault, layoutMode, paperConfig) => {
            const { notebook, sectionId } = creatingBoardWithTemplate;
            const bgForCreate: BoardBackground =
              layoutMode === 'paper'
                ? {
                    ...chosenBackground,
                    layoutMode: 'paper',
                    paper: paperConfig,
                    marginGuides: true,
                  }
                : stripPaperLayoutFromBackground(chosenBackground);
            if (updateNbDefault) {
              if (layoutMode === 'paper') {
                await updateNotebook(notebook.id, {
                  defaultPaperBackground: normalizePaperTemplateBackground(bgForCreate),
                });
              } else {
                await updateNotebook(notebook.id, {
                  defaultBackground: stripPaperLayoutFromBackground(chosenBackground),
                });
              }
            }
            setCreatingBoardWithTemplate(null);
            await handleCreateBoard(
              notebook.id,
              sectionId,
              title,
              bgForCreate,
              layoutMode,
              layoutMode === 'paper' ? paperConfig : undefined,
            );
          }}
        />
      )}

      {/* Move Board Dialog */}
      {movingBoard && (
        <MoveBoardModal
          board={movingBoard}
          onClose={() => setMovingBoard(null)}
          onMove={async (targetNotebookId, targetSectionId) => {
            await moveBoard({
              boardId: movingBoard.id,
              targetNotebookId,
              targetSectionId,
            });
            setMovingBoard(null);
            addToast({
              kind: 'success',
              title: `Moved "${movingBoard.title}"`,
              durationMs: 2500,
            });
          }}
        />
      )}
    </aside>
  );
}

function TemplatePickerGrid({
  selectedBackground,
  customPresets,
  notebookDefaultBackground,
  previewAsPaper,
  onSelect,
}: {
  selectedBackground: BoardBackground;
  customPresets: readonly BackgroundPreset[];
  notebookDefaultBackground?: BoardBackground;
  previewAsPaper?: PaperLayoutConfig;
  onSelect: (bg: BoardBackground) => void;
}) {
  const allPresets = [...BUILT_IN_BACKGROUND_PRESETS, ...customPresets];
  const compareBg = (a: BoardBackground, b: BoardBackground) =>
    previewAsPaper
      ? areBoardBackgroundSurfacesEqual(a, b)
      : areBoardBackgroundsEqual(a, b);
  const withPreview = (bg: BoardBackground): BoardBackground =>
    previewAsPaper
      ? { ...bg, layoutMode: 'paper', paper: previewAsPaper }
      : bg;

  const matchesAnyPreset = allPresets.some((p) =>
    compareBg(selectedBackground, p.background),
  );
  const notebookDefaultMatchesAnyPreset = notebookDefaultBackground
    ? allPresets.some((p) =>
        compareBg(notebookDefaultBackground, p.background),
      )
    : true;

  return (
    <div className="grid max-h-[210px] grid-cols-2 gap-1.5 overflow-y-auto pr-0.5">
      {notebookDefaultBackground && !notebookDefaultMatchesAnyPreset && (
        <button
          type="button"
          onClick={() => onSelect({ ...notebookDefaultBackground })}
          className={`rounded-[7px] border p-1.5 text-left transition-colors ${
            compareBg(selectedBackground, notebookDefaultBackground)
              ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
              : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] hover:border-[var(--border-strong)]'
          }`}
        >
          <div className="relative">
            <PresetThumbnail bg={withPreview(notebookDefaultBackground)} />
            <span className="pointer-events-none absolute top-1 left-1 rounded-[3px] bg-[var(--surface-elevated)]/90 px-1 py-[1px] text-[9px] font-semibold text-[var(--accent-primary)]">
              Notebook Default
            </span>
          </div>
          <div className="mt-1 flex items-center justify-between gap-1">
            <span className="truncate text-[11px] font-medium text-[var(--text-primary)]">
              {describeBoardBackground(
                previewAsPaper
                  ? stripPaperLayoutFromBackground(notebookDefaultBackground)
                  : notebookDefaultBackground,
                customPresets,
              )}
            </span>
            {compareBg(selectedBackground, notebookDefaultBackground) && (
              <Check size={11} className="shrink-0 text-[var(--accent-primary)]" />
            )}
          </div>
        </button>
      )}
      {!matchesAnyPreset &&
        (!notebookDefaultBackground ||
          !compareBg(selectedBackground, notebookDefaultBackground)) && (
          <button
            type="button"
            onClick={() => onSelect({ ...selectedBackground })}
            className="rounded-[7px] border border-[var(--accent-primary)] bg-[var(--accent-soft)] p-1.5 text-left transition-colors"
          >
            <PresetThumbnail bg={withPreview(selectedBackground)} />
            <div className="mt-1 flex items-center justify-between gap-1">
              <span className="truncate text-[11px] font-medium text-[var(--text-primary)]">
                {describeBoardBackground(
                  previewAsPaper
                    ? stripPaperLayoutFromBackground(selectedBackground)
                    : selectedBackground,
                  customPresets,
                )}
              </span>
              <Check size={11} className="shrink-0 text-[var(--accent-primary)]" />
            </div>
          </button>
        )}
      {allPresets.map((preset) => {
        const isSelected = compareBg(selectedBackground, preset.background);
        const isNbDefault = notebookDefaultBackground
          ? compareBg(preset.background, notebookDefaultBackground)
          : false;
        return (
          <button
            key={preset.id}
            type="button"
            title={preset.description}
            onClick={() => onSelect({ ...preset.background, presetId: preset.id })}
            className={`rounded-[7px] border p-1.5 text-left transition-colors ${
              isSelected
                ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
                : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] hover:border-[var(--border-strong)]'
            }`}
          >
            <div className="relative">
              <PresetThumbnail bg={withPreview(preset.background)} />
              {isNbDefault && (
                <span className="pointer-events-none absolute top-1 left-1 rounded-[3px] bg-[var(--surface-elevated)]/90 px-1 py-[1px] text-[9px] font-semibold text-[var(--accent-primary)]">
                  Default
                </span>
              )}
            </div>
            <div className="mt-1 flex items-center justify-between gap-1">
              <span className="truncate text-[11px] font-medium text-[var(--text-primary)]">
                {preset.name}
              </span>
              {isSelected && (
                <Check size={11} className="shrink-0 text-[var(--accent-primary)]" />
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}

function PaperFormatMiniControls({
  size,
  orientation,
  marginPreset,
  onSizeChange,
  onOrientationChange,
  onMarginPresetChange,
}: {
  size: PaperSizePreset;
  orientation: PaperOrientation;
  marginPreset: PaperMarginPreset | 'custom';
  onSizeChange: (sz: PaperSizePreset) => void;
  onOrientationChange: (ori: PaperOrientation) => void;
  onMarginPresetChange: (mp: PaperMarginPreset) => void;
}) {
  return (
    <div className="space-y-2.5 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-2.5">
      <div className="grid grid-cols-2 gap-2">
        <div>
          <span className="mb-1 block text-[10.5px] font-medium text-[var(--text-secondary)]">
            Paper Size
          </span>
          <div className="grid grid-cols-4 gap-1">
            {(['a4', 'letter', 'b5', 'a5'] as const).map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => onSizeChange(sz)}
                className={`rounded-[4px] border py-1 text-[10.5px] font-medium uppercase transition-colors ${
                  size === sz
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                    : 'border-[var(--border-default)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                {sz}
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className="mb-1 block text-[10.5px] font-medium text-[var(--text-secondary)]">
            Orientation
          </span>
          <div className="grid grid-cols-2 gap-1">
            {(['portrait', 'landscape'] as const).map((ori) => (
              <button
                key={ori}
                type="button"
                onClick={() => onOrientationChange(ori)}
                className={`rounded-[4px] border py-1 text-[10.5px] font-medium capitalize transition-colors ${
                  orientation === ori
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                    : 'border-[var(--border-default)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                {ori}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div>
        <div className="mb-1 flex items-center justify-between">
          <span className="text-[10.5px] font-medium text-[var(--text-secondary)]">
            Margins
          </span>
          {marginPreset === 'custom' && (
            <span className="text-[10px] text-[var(--text-tertiary)]">Custom</span>
          )}
        </div>
        <div className="grid grid-cols-3 gap-1">
          {(['narrow', 'standard', 'wide'] as const).map((mp) => (
            <button
              key={mp}
              type="button"
              onClick={() => onMarginPresetChange(mp)}
              className={`rounded-[4px] border py-1 text-[10.5px] font-medium capitalize transition-colors ${
                marginPreset === mp
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                  : 'border-[var(--border-default)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
              }`}
            >
              {mp}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function NotebookCreateModal({
  defaultName,
  defaultColor,
  appDefaultBackground,
  appDefaultPaperBackground,
  customPresets,
  onClose,
  onCreate,
}: {
  defaultName: string;
  defaultColor: string;
  appDefaultBackground: BoardBackground;
  appDefaultPaperBackground: BoardBackground;
  customPresets: readonly BackgroundPreset[];
  onClose: () => void;
  onCreate: (
    name: string,
    icon: NotebookIcon,
    accentColor: string,
    defaultBackground: BoardBackground,
    defaultPaperBackground: BoardBackground,
  ) => Promise<void>;
}) {
  const [name, setName] = useState(defaultName);
  const [icon, setIcon] = useState<NotebookIcon>('book');
  const [color, setColor] = useState<string>(defaultColor);
  const [templateTab, setTemplateTab] = useState<'board' | 'paper'>('board');
  const [boardTemplateBg, setBoardTemplateBg] = useState<BoardBackground>(() =>
    stripPaperLayoutFromBackground(appDefaultBackground),
  );
  const [paperTemplateBg, setPaperTemplateBg] = useState<BoardBackground>(() =>
    normalizePaperTemplateBackground(appDefaultPaperBackground),
  );
  const paperCfg = paperTemplateBg.paper ?? createPaperLayout();
  const paperMarginPreset = detectPaperMarginPreset(paperCfg.margins);

  const handleSubmit = () => {
    void onCreate(
      name.trim() || defaultName,
      icon,
      color,
      stripPaperLayoutFromBackground(boardTemplateBg),
      normalizePaperTemplateBackground(paperTemplateBg),
    );
  };

  return (
    <div
      className="fixed inset-0 flex items-center justify-center bg-black/45 p-4"
      style={{ zIndex: 'var(--z-modal)' }}
      role="dialog"
      aria-modal="true"
      aria-label="Create Notebook"
    >
      <div className="w-full max-w-[420px] rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--surface-elevated)] shadow-[var(--shadow-lg)]">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
          <div className="flex items-center gap-2">
            <NotebookIconGlyph icon={icon} color={color} size={15} />
            <span className="text-[13px] font-semibold text-[var(--text-primary)]">
              New Notebook
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-[4px] p-1 text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)]"
          >
            <X size={14} />
          </button>
        </div>

        <div className="space-y-4 p-4">
          <label className="block space-y-1">
            <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
              Notebook Name
            </span>
            <input
              type="text"
              autoFocus
              value={name}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSubmit();
                if (e.key === 'Escape') onClose();
              }}
              aria-label="Notebook name"
              className="h-8 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2.5 text-[12.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
            />
          </label>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                Default Templates
              </span>
              <div className="inline-flex rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-subtle)] p-0.5">
                <button
                  type="button"
                  aria-pressed={templateTab === 'board'}
                  onClick={() => setTemplateTab('board')}
                  className={`rounded-[4px] px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                    templateTab === 'board'
                      ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-2xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Board Template
                </button>
                <button
                  type="button"
                  aria-pressed={templateTab === 'paper'}
                  onClick={() => setTemplateTab('paper')}
                  className={`rounded-[4px] px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                    templateTab === 'paper'
                      ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-2xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Paper Template
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-[var(--text-tertiary)]">
              <span>
                Board:{' '}
                <strong className="font-medium text-[var(--text-secondary)]">
                  {describeBoardBackground(boardTemplateBg, customPresets)}
                </strong>
              </span>
              <span>·</span>
              <span>
                Paper:{' '}
                <strong className="font-medium text-[var(--text-secondary)]">
                  {describeBoardBackground(paperTemplateBg, customPresets)}
                </strong>
              </span>
            </div>

            {templateTab === 'board' ? (
              <TemplatePickerGrid
                selectedBackground={boardTemplateBg}
                customPresets={customPresets}
                onSelect={(bg) =>
                  setBoardTemplateBg(stripPaperLayoutFromBackground(bg))
                }
              />
            ) : (
              <div className="space-y-2.5">
                <PaperFormatMiniControls
                  size={paperCfg.size}
                  orientation={paperCfg.orientation}
                  marginPreset={paperMarginPreset}
                  onSizeChange={(sz) =>
                    setPaperTemplateBg((prev) => {
                      const cur = prev.paper ?? createPaperLayout();
                      return normalizePaperTemplateBackground({
                        ...prev,
                        paper: createPaperLayout({
                          size: sz,
                          orientation: cur.orientation,
                          margins: cur.margins,
                        }),
                      });
                    })
                  }
                  onOrientationChange={(ori) =>
                    setPaperTemplateBg((prev) => {
                      const cur = prev.paper ?? createPaperLayout();
                      return normalizePaperTemplateBackground({
                        ...prev,
                        paper: createPaperLayout({
                          size: cur.size,
                          orientation: ori,
                          margins: cur.margins,
                        }),
                      });
                    })
                  }
                  onMarginPresetChange={(mp) =>
                    setPaperTemplateBg((prev) => {
                      const cur = prev.paper ?? createPaperLayout();
                      return normalizePaperTemplateBackground({
                        ...prev,
                        paper: createPaperLayout({
                          size: cur.size,
                          orientation: cur.orientation,
                          margins: { ...PAPER_MARGIN_PRESETS[mp] },
                        }),
                      });
                    })
                  }
                />
                <TemplatePickerGrid
                  selectedBackground={paperTemplateBg}
                  customPresets={customPresets}
                  previewAsPaper={paperCfg}
                  onSelect={(bg) =>
                    setPaperTemplateBg((prev) =>
                      normalizePaperTemplateBackground({
                        ...bg,
                        layoutMode: 'paper',
                        paper: prev.paper ?? createPaperLayout(),
                      }),
                    )
                  }
                />
              </div>
            )}
          </div>

          <div>
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
              Icon &amp; Accent Color
            </div>
            <div className="mb-2.5 grid grid-cols-7 gap-1.5">
              {NOTEBOOK_ICON_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  title={opt.label}
                  onClick={() => setIcon(opt.id)}
                  className={`flex h-8 items-center justify-center rounded-[6px] border transition-colors ${
                    icon === opt.id
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  <NotebookIconGlyph
                    icon={opt.id}
                    color={icon === opt.id ? color : undefined}
                    size={14}
                  />
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {NOTEBOOK_ACCENT_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setColor(hex)}
                  className={`h-5 w-5 rounded-full border transition-transform hover:scale-105 ${
                    color.toLowerCase() === hex.toLowerCase()
                      ? 'border-transparent ring-2 ring-[var(--accent-primary)] ring-offset-2 ring-offset-[var(--surface-elevated)]'
                      : 'border-black/15'
                  }`}
                  style={{ backgroundColor: hex }}
                  title={hex}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 rounded-b-[var(--radius-lg)] border-t border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-4 py-2.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            className="rounded-[6px] bg-[var(--accent-primary)] px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-[var(--accent-primary-hover)]"
          >
            Create Notebook
          </button>
        </div>
      </div>
    </div>
  );
}

function NotebookCustomizeModal({
  notebook,
  appDefaultBackground,
  appDefaultPaperBackground,
  customPresets,
  onClose,
  onSave,
}: {
  notebook: Notebook;
  appDefaultBackground: BoardBackground;
  appDefaultPaperBackground: BoardBackground;
  customPresets: readonly BackgroundPreset[];
  onClose: () => void;
  onSave: (
    icon: NotebookIcon,
    accentColor: string,
    defaultBackground: BoardBackground,
    defaultPaperBackground: BoardBackground,
  ) => Promise<void>;
}) {
  const [icon, setIcon] = useState<NotebookIcon>(notebook.icon);
  const [color, setColor] = useState<string>(notebook.accentColor);
  const [templateTab, setTemplateTab] = useState<'board' | 'paper'>('board');
  const initialDefaultBoardBg = resolveNotebookDefaultBackground(
    notebook,
    appDefaultBackground,
  );
  const initialDefaultPaperBg = resolveNotebookDefaultPaperBackground(
    notebook,
    appDefaultPaperBackground,
  );
  const [boardTemplateBg, setBoardTemplateBg] = useState<BoardBackground>({
    ...initialDefaultBoardBg,
  });
  const [paperTemplateBg, setPaperTemplateBg] = useState<BoardBackground>(() =>
    normalizePaperTemplateBackground(initialDefaultPaperBg),
  );
  const paperCfg = paperTemplateBg.paper ?? createPaperLayout();
  const paperMarginPreset = detectPaperMarginPreset(paperCfg.margins);

  return (
    <div
      className="fixed inset-0 flex items-center justify-center bg-black/45 p-4"
      style={{ zIndex: 'var(--z-modal)' }}
      role="dialog"
      aria-modal="true"
      aria-label={`Customize ${notebook.name}`}
    >
      <div className="w-full max-w-[420px] rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--surface-elevated)] shadow-[var(--shadow-lg)]">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
          <div className="flex items-center gap-2">
            <NotebookIconGlyph icon={icon} color={color} size={15} />
            <span className="text-[13px] font-semibold text-[var(--text-primary)]">
              Customize "{notebook.name}"
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-[4px] p-1 text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)]"
          >
            <X size={14} />
          </button>
        </div>

        <div className="space-y-4 p-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                Default Templates
              </span>
              <div className="inline-flex rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-subtle)] p-0.5">
                <button
                  type="button"
                  aria-pressed={templateTab === 'board'}
                  onClick={() => setTemplateTab('board')}
                  className={`rounded-[4px] px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                    templateTab === 'board'
                      ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-2xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Board Template
                </button>
                <button
                  type="button"
                  aria-pressed={templateTab === 'paper'}
                  onClick={() => setTemplateTab('paper')}
                  className={`rounded-[4px] px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                    templateTab === 'paper'
                      ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-2xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Paper Template
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-[var(--text-tertiary)]">
              <span>
                Board:{' '}
                <strong className="font-medium text-[var(--text-secondary)]">
                  {describeBoardBackground(boardTemplateBg, customPresets)}
                </strong>
              </span>
              <span>·</span>
              <span>
                Paper:{' '}
                <strong className="font-medium text-[var(--text-secondary)]">
                  {describeBoardBackground(paperTemplateBg, customPresets)}
                </strong>
              </span>
            </div>

            {templateTab === 'board' ? (
              <TemplatePickerGrid
                selectedBackground={boardTemplateBg}
                customPresets={customPresets}
                notebookDefaultBackground={initialDefaultBoardBg}
                onSelect={(bg) =>
                  setBoardTemplateBg(stripPaperLayoutFromBackground(bg))
                }
              />
            ) : (
              <div className="space-y-2.5">
                <PaperFormatMiniControls
                  size={paperCfg.size}
                  orientation={paperCfg.orientation}
                  marginPreset={paperMarginPreset}
                  onSizeChange={(sz) =>
                    setPaperTemplateBg((prev) => {
                      const cur = prev.paper ?? createPaperLayout();
                      return normalizePaperTemplateBackground({
                        ...prev,
                        paper: createPaperLayout({
                          size: sz,
                          orientation: cur.orientation,
                          margins: cur.margins,
                        }),
                      });
                    })
                  }
                  onOrientationChange={(ori) =>
                    setPaperTemplateBg((prev) => {
                      const cur = prev.paper ?? createPaperLayout();
                      return normalizePaperTemplateBackground({
                        ...prev,
                        paper: createPaperLayout({
                          size: cur.size,
                          orientation: ori,
                          margins: cur.margins,
                        }),
                      });
                    })
                  }
                  onMarginPresetChange={(mp) =>
                    setPaperTemplateBg((prev) => {
                      const cur = prev.paper ?? createPaperLayout();
                      return normalizePaperTemplateBackground({
                        ...prev,
                        paper: createPaperLayout({
                          size: cur.size,
                          orientation: cur.orientation,
                          margins: { ...PAPER_MARGIN_PRESETS[mp] },
                        }),
                      });
                    })
                  }
                />
                <TemplatePickerGrid
                  selectedBackground={paperTemplateBg}
                  customPresets={customPresets}
                  notebookDefaultBackground={initialDefaultPaperBg}
                  previewAsPaper={paperCfg}
                  onSelect={(bg) =>
                    setPaperTemplateBg((prev) =>
                      normalizePaperTemplateBackground({
                        ...bg,
                        layoutMode: 'paper',
                        paper: prev.paper ?? createPaperLayout(),
                      }),
                    )
                  }
                />
              </div>
            )}
          </div>

          <div>
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
              Icon
            </div>
            <div className="grid grid-cols-7 gap-1.5">
              {NOTEBOOK_ICON_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  title={opt.label}
                  onClick={() => setIcon(opt.id)}
                  className={`flex h-9 items-center justify-center rounded-[6px] border transition-colors ${
                    icon === opt.id
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  <NotebookIconGlyph
                    icon={opt.id}
                    color={icon === opt.id ? color : undefined}
                    size={15}
                  />
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
              Accent Color
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {NOTEBOOK_ACCENT_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setColor(hex)}
                  className={`h-6 w-6 rounded-full border transition-transform hover:scale-105 ${
                    color.toLowerCase() === hex.toLowerCase()
                      ? 'border-transparent ring-2 ring-[var(--accent-primary)] ring-offset-2 ring-offset-[var(--surface-elevated)]'
                      : 'border-black/15'
                  }`}
                  style={{ backgroundColor: hex }}
                  title={hex}
                />
              ))}
              <label
                className="flex h-6 cursor-pointer items-center gap-1 rounded-full border border-[var(--border-default)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
                title="Custom accent color"
              >
                <span className="font-mono-tech">{color.toUpperCase()}</span>
                <input
                  type="color"
                  value={/^#[0-9a-fA-F]{6}$/.test(color) ? color : '#2563EB'}
                  onChange={(e) => setColor(e.target.value)}
                  className="sr-only"
                />
              </label>
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 rounded-b-[var(--radius-lg)] border-t border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-4 py-2.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() =>
              void onSave(
                icon,
                color,
                stripPaperLayoutFromBackground(boardTemplateBg),
                normalizePaperTemplateBackground(paperTemplateBg),
              )
            }
            className="rounded-[6px] bg-[var(--accent-primary)] px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-[var(--accent-primary-hover)]"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

function NewBoardWithTemplateModal({
  notebook,
  initialLayoutMode = 'infinite',
  appDefaultBackground,
  appDefaultPaperBackground,
  customPresets,
  onClose,
  onCreate,
}: {
  notebook: Notebook;
  initialLayoutMode?: CanvasLayoutMode;
  appDefaultBackground: BoardBackground;
  appDefaultPaperBackground: BoardBackground;
  customPresets: readonly BackgroundPreset[];
  onClose: () => void;
  onCreate: (
    title: string,
    background: BoardBackground,
    updateNotebookDefault: boolean,
    layoutMode: CanvasLayoutMode,
    paperConfig: PaperLayoutConfig,
  ) => Promise<void>;
}) {
  const notebookDefaultBoardBg = resolveNotebookDefaultBackground(
    notebook,
    appDefaultBackground,
  );
  const notebookDefaultPaperBg = resolveNotebookDefaultPaperBackground(
    notebook,
    appDefaultPaperBackground,
  );
  const initialPaperCfg = notebookDefaultPaperBg.paper ?? createPaperLayout();

  const [layoutMode, setLayoutMode] = useState<CanvasLayoutMode>(initialLayoutMode);
  const [title, setTitle] = useState(
    initialLayoutMode === 'paper' ? 'Untitled Paper' : 'Untitled Board',
  );
  const [titleTouched, setTitleTouched] = useState(false);
  const [paperSize, setPaperSize] = useState<PaperSizePreset>(initialPaperCfg.size);
  const [orientation, setOrientation] = useState<PaperOrientation>(
    initialPaperCfg.orientation,
  );
  const [marginPreset, setMarginPreset] = useState<PaperMarginPreset | 'custom'>(
    detectPaperMarginPreset(initialPaperCfg.margins),
  );
  const [boardBg, setBoardBg] = useState<BoardBackground>({
    ...notebookDefaultBoardBg,
  });
  const [paperSurfaceBg, setPaperSurfaceBg] = useState<BoardBackground>(() =>
    normalizePaperTemplateBackground(notebookDefaultPaperBg),
  );
  const [updateNbDefault, setUpdateNbDefault] = useState(false);

  const draftPaperConfig = createPaperLayout({
    size: paperSize,
    orientation,
    margins:
      marginPreset === 'custom'
        ? initialPaperCfg.margins
        : { ...PAPER_MARGIN_PRESETS[marginPreset] },
    pageCount: 1,
  });
  const draftPaperFullBg = normalizePaperTemplateBackground({
    ...paperSurfaceBg,
    layoutMode: 'paper',
    paper: draftPaperConfig,
  });

  const isOverride =
    layoutMode === 'paper'
      ? !arePaperTemplatesEqual(draftPaperFullBg, notebookDefaultPaperBg)
      : !areBoardBackgroundsEqual(boardBg, notebookDefaultBoardBg);

  const handleModeChange = (nextMode: CanvasLayoutMode) => {
    setLayoutMode(nextMode);
    if (!titleTouched) {
      setTitle(nextMode === 'paper' ? 'Untitled Paper' : 'Untitled Board');
    }
  };

  const handleSubmit = () => {
    const fallbackTitle = layoutMode === 'paper' ? 'Untitled Paper' : 'Untitled Board';
    void onCreate(
      title.trim() || fallbackTitle,
      layoutMode === 'paper' ? draftPaperFullBg : boardBg,
      isOverride && updateNbDefault,
      layoutMode,
      draftPaperConfig,
    );
  };

  return (
    <div
      className="fixed inset-0 flex items-center justify-center bg-black/45 p-4"
      style={{ zIndex: 'var(--z-modal)' }}
      role="dialog"
      aria-modal="true"
      aria-label="New Board or Paper"
    >
      <div className="w-full max-w-[420px] rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--surface-elevated)] shadow-[var(--shadow-lg)]">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
          <div className="flex items-center gap-2">
            <NotebookIconGlyph
              icon={notebook.icon}
              color={notebook.accentColor}
              size={15}
            />
            <span className="text-[13px] font-semibold text-[var(--text-primary)]">
              {layoutMode === 'paper' ? 'New Paper' : 'New Board'} in "{notebook.name}"
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-[4px] p-1 text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)]"
          >
            <X size={14} />
          </button>
        </div>

        <div className="space-y-3.5 p-4">
          {/* Canvas Format Switcher */}
          <div>
            <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
              Canvas Format
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                aria-pressed={layoutMode === 'infinite'}
                onClick={() => handleModeChange('infinite')}
                className={`flex items-start gap-2 rounded-[7px] border p-2 text-left transition-colors ${
                  layoutMode === 'infinite'
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] hover:border-[var(--border-strong)]'
                }`}
              >
                <Maximize2 size={14} className="mt-0.5 shrink-0 text-[var(--accent-primary)]" />
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-[var(--text-primary)]">
                    Infinite Board
                  </div>
                  <div className="text-[10px] leading-tight text-[var(--text-tertiary)]">
                    Unbounded canvas
                  </div>
                </div>
              </button>
              <button
                type="button"
                aria-pressed={layoutMode === 'paper'}
                onClick={() => handleModeChange('paper')}
                className={`flex items-start gap-2 rounded-[7px] border p-2 text-left transition-colors ${
                  layoutMode === 'paper'
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] hover:border-[var(--border-strong)]'
                }`}
              >
                <FileText size={14} className="mt-0.5 shrink-0 text-[var(--accent-primary)]" />
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-[var(--text-primary)]">
                    Fixed Paper
                  </div>
                  <div className="text-[10px] leading-tight text-[var(--text-tertiary)]">
                    Margins &amp; pages
                  </div>
                </div>
              </button>
            </div>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
              {layoutMode === 'paper' ? 'Paper Title' : 'Board Title'}
            </span>
            <input
              type="text"
              autoFocus
              value={title}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => {
                setTitleTouched(true);
                setTitle(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSubmit();
                if (e.key === 'Escape') onClose();
              }}
              aria-label="Board title"
              className="h-8 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2.5 text-[12.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
            />
          </label>

          {layoutMode === 'paper' && (
            <PaperFormatMiniControls
              size={paperSize}
              orientation={orientation}
              marginPreset={marginPreset}
              onSizeChange={setPaperSize}
              onOrientationChange={setOrientation}
              onMarginPresetChange={setMarginPreset}
            />
          )}

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                {layoutMode === 'paper' ? 'Paper Surface Template' : 'Board Surface Template'}
              </span>
              <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                {describeBoardBackground(
                  layoutMode === 'paper' ? draftPaperFullBg : boardBg,
                  customPresets,
                )}
              </span>
            </div>
            {layoutMode === 'paper' ? (
              <TemplatePickerGrid
                selectedBackground={paperSurfaceBg}
                customPresets={customPresets}
                notebookDefaultBackground={notebookDefaultPaperBg}
                previewAsPaper={draftPaperConfig}
                onSelect={(bg) =>
                  setPaperSurfaceBg(
                    normalizePaperTemplateBackground({
                      ...bg,
                      layoutMode: 'paper',
                      paper: draftPaperConfig,
                    }),
                  )
                }
              />
            ) : (
              <TemplatePickerGrid
                selectedBackground={boardBg}
                customPresets={customPresets}
                notebookDefaultBackground={notebookDefaultBoardBg}
                onSelect={(bg) => setBoardBg(stripPaperLayoutFromBackground(bg))}
              />
            )}
          </div>

          {isOverride && (
            <label className="flex cursor-pointer items-center gap-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-2.5 py-2 text-[11.5px] text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={updateNbDefault}
                onChange={(e) => setUpdateNbDefault(e.target.checked)}
                className="h-3.5 w-3.5 accent-[var(--accent-primary)]"
              />
              <span>
                {layoutMode === 'paper'
                  ? `Also set as default Paper template for "${notebook.name}"`
                  : `Also set as default Board template for "${notebook.name}"`}
              </span>
            </label>
          )}
        </div>

        <div className="flex justify-end gap-2 rounded-b-[var(--radius-lg)] border-t border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-4 py-2.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            className="rounded-[6px] bg-[var(--accent-primary)] px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-[var(--accent-primary-hover)]"
          >
            {layoutMode === 'paper' ? 'Create Paper' : 'Create Board'}
          </button>
        </div>
      </div>
    </div>
  );
}

function MoveBoardModal({
  board,
  onClose,
  onMove,
}: {
  board: BoardMeta;
  onClose: () => void;
  onMove: (
    targetNotebookId: string,
    targetSectionId: string | null,
  ) => Promise<void>;
}) {
  const tree = useLibraryStore((s) => s.tree);
  const [targetNotebookId, setTargetNotebookId] = useState(board.notebookId);
  const [targetSectionId, setTargetSectionId] = useState<string | null>(
    board.sectionId,
  );

  const selectedNb = tree.notebooks.find(
    (n) => n.notebook.id === targetNotebookId,
  );

  return (
    <div
      className="fixed inset-0 flex items-center justify-center bg-black/45 p-4"
      style={{ zIndex: 'var(--z-modal)' }}
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-[380px] rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--surface-elevated)] shadow-[var(--shadow-lg)]">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
          <span className="text-[13px] font-semibold text-[var(--text-primary)]">
            Move "{board.title}"
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-[4px] p-1 text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)]"
          >
            <X size={14} />
          </button>
        </div>

        <div className="space-y-3 p-4">
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">
              Destination Notebook
            </span>
            <select
              value={targetNotebookId}
              onChange={(e) => {
                setTargetNotebookId(e.target.value);
                setTargetSectionId(null);
              }}
              className="h-8 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
            >
              {tree.notebooks.map((n) => (
                <option key={n.notebook.id} value={n.notebook.id}>
                  {n.notebook.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">
              Section (Optional)
            </span>
            <select
              value={targetSectionId ?? '__direct__'}
              onChange={(e) =>
                setTargetSectionId(
                  e.target.value === '__direct__' ? null : e.target.value,
                )
              }
              className="h-8 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
            >
              <option value="__direct__">Direct inside Notebook (no section)</option>
              {selectedNb?.sections.map((s) => (
                <option key={s.section.id} value={s.section.id}>
                  {s.section.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-4 py-2.5 rounded-b-[var(--radius-lg)]">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void onMove(targetNotebookId, targetSectionId)}
            className="rounded-[6px] bg-[var(--accent-primary)] px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-[var(--accent-primary-hover)]"
          >
            Move Board
          </button>
        </div>
      </div>
    </div>
  );
}
