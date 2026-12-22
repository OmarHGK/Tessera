import { create } from 'zustand';
import { getTesseraAPI } from '../services/tesseraClient';
import type { BoardBackground } from '../types/document';
import {
  normalizePaperTemplateBackground,
  stripPaperLayoutFromBackground,
} from '../utils/paperLayout';
import type {
  BoardMeta,
  CreateBoardInput,
  CreateNotebookInput,
  CreateSectionInput,
  DuplicateBoardInput,
  LibrarySearchResult,
  LibraryTree,
  MoveBoardInput,
  MoveSectionInput,
  Notebook,
  Section,
  UpdateBoardInput,
  UpdateNotebookInput,
  UpdateSectionInput,
} from '../types/library';

const EMPTY_TREE: LibraryTree = {
  notebooks: [],
  favorites: [],
  recentBoards: [],
  totalBoards: 0,
};

export interface LibraryStoreState {
  tree: LibraryTree;
  loading: boolean;
  error: string | null;

  activeNotebookId: string | null;
  activeSectionId: string | null;
  activeBoardId: string | null;

  searchQuery: string;
  searchResults: LibrarySearchResult[];
  searching: boolean;

  favoritesCollapsed: boolean;
  recentsCollapsed: boolean;
  collapsedNotebooks: Record<string, boolean>;
  collapsedSections: Record<string, boolean>;

  loadTree: () => Promise<LibraryTree>;
  setActiveBoardContext: (boardMeta: BoardMeta | null) => void;

  // Notebook actions
  createNotebook: (input: CreateNotebookInput) => Promise<Notebook>;
  updateNotebook: (id: string, patch: UpdateNotebookInput) => Promise<Notebook>;
  setNotebookDefaultBackground: (
    notebookId: string,
    defaultBackground: BoardBackground | null,
  ) => Promise<Notebook>;
  setNotebookDefaultPaperBackground: (
    notebookId: string,
    defaultPaperBackground: BoardBackground | null,
  ) => Promise<Notebook>;
  deleteNotebook: (id: string) => Promise<void>;
  reorderNotebooks: (orderedIds: string[]) => Promise<void>;
  toggleNotebookCollapsed: (notebookId: string) => void;

  // Section actions
  createSection: (input: CreateSectionInput) => Promise<Section>;
  updateSection: (id: string, patch: UpdateSectionInput) => Promise<Section>;
  deleteSection: (id: string, moveBoardsToNotebook?: boolean) => Promise<void>;
  moveSection: (input: MoveSectionInput) => Promise<Section>;
  toggleSectionCollapsed: (sectionId: string) => void;

  // Board actions
  createBoard: (input: CreateBoardInput) => Promise<BoardMeta>;
  updateBoardMeta: (id: string, patch: UpdateBoardInput) => Promise<BoardMeta>;
  patchBoardMetaInTree: (boardId: string, patch: Partial<BoardMeta>) => void;
  duplicateBoard: (input: DuplicateBoardInput) => Promise<BoardMeta>;
  deleteBoard: (id: string) => Promise<void>;
  moveBoard: (input: MoveBoardInput) => Promise<BoardMeta>;
  toggleFavorite: (boardId: string) => Promise<BoardMeta>;

  // Search & sidebar sections
  setSearchQuery: (query: string) => Promise<void>;
  clearSearch: () => void;
  toggleFavoritesCollapsed: () => void;
  toggleRecentsCollapsed: () => void;

  // Helpers
  findNotebook: (notebookId: string) => Notebook | null;
  findBoardMeta: (boardId: string) => BoardMeta | null;
  getBoardBreadcrumb: (
    boardId: string,
  ) => { notebook: Notebook | null; section: Section | null; board: BoardMeta | null };
  getAllBoards: () => BoardMeta[];
}

export const useLibraryStore = create<LibraryStoreState>((set, get) => ({
  tree: EMPTY_TREE,
  loading: false,
  error: null,

  activeNotebookId: null,
  activeSectionId: null,
  activeBoardId: null,

  searchQuery: '',
  searchResults: [],
  searching: false,

  favoritesCollapsed: false,
  recentsCollapsed: false,
  collapsedNotebooks: {},
  collapsedSections: {},

  loadTree: async () => {
    set({ loading: true, error: null });
    try {
      const api = getTesseraAPI();
      const tree = await api.library.getTree();
      const prevCollapsedNb = get().collapsedNotebooks;
      const prevCollapsedSec = get().collapsedSections;

      const nextCollapsedNb: Record<string, boolean> = { ...prevCollapsedNb };
      const nextCollapsedSec: Record<string, boolean> = { ...prevCollapsedSec };

      for (const nbGroup of tree.notebooks) {
        if (nextCollapsedNb[nbGroup.notebook.id] === undefined) {
          nextCollapsedNb[nbGroup.notebook.id] = Boolean(
            nbGroup.notebook.collapsed,
          );
        }
        for (const secGroup of nbGroup.sections) {
          if (nextCollapsedSec[secGroup.section.id] === undefined) {
            nextCollapsedSec[secGroup.section.id] = Boolean(
              secGroup.section.collapsed,
            );
          }
        }
      }

      set({
        tree,
        loading: false,
        collapsedNotebooks: nextCollapsedNb,
        collapsedSections: nextCollapsedSec,
      });

      // Keep search results fresh if search is active
      const currentQuery = get().searchQuery.trim();
      if (currentQuery) {
        const results = await api.library.search({ query: currentQuery });
        set({ searchResults: results });
      }

      return tree;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to load Tessera library';
      set({ loading: false, error: message });
      throw err;
    }
  },

  setActiveBoardContext: (boardMeta) => {
    if (!boardMeta) {
      set({
        activeBoardId: null,
        activeSectionId: null,
      });
      return;
    }
    set((state) => ({
      activeBoardId: boardMeta.id,
      activeNotebookId: boardMeta.notebookId,
      activeSectionId: boardMeta.sectionId,
      // Auto-expand parent notebook and section when opening a board
      collapsedNotebooks: {
        ...state.collapsedNotebooks,
        [boardMeta.notebookId]: false,
      },
      collapsedSections: boardMeta.sectionId
        ? { ...state.collapsedSections, [boardMeta.sectionId]: false }
        : state.collapsedSections,
    }));
  },

  createNotebook: async (input) => {
    const api = getTesseraAPI();
    const notebook = await api.library.createNotebook(input);
    await get().loadTree();
    set((state) => ({
      activeNotebookId: notebook.id,
      collapsedNotebooks: { ...state.collapsedNotebooks, [notebook.id]: false },
    }));
    return notebook;
  },

  updateNotebook: async (id, patch) => {
    const api = getTesseraAPI();
    const updated = await api.library.updateNotebook(id, patch);
    await get().loadTree();
    return updated;
  },

  setNotebookDefaultBackground: async (notebookId, defaultBackground) => {
    return get().updateNotebook(notebookId, {
      defaultBackground: defaultBackground
        ? stripPaperLayoutFromBackground(defaultBackground)
        : null,
    });
  },

  setNotebookDefaultPaperBackground: async (
    notebookId,
    defaultPaperBackground,
  ) => {
    return get().updateNotebook(notebookId, {
      defaultPaperBackground: defaultPaperBackground
        ? normalizePaperTemplateBackground(defaultPaperBackground)
        : null,
    });
  },

  deleteNotebook: async (id) => {
    const api = getTesseraAPI();
    await api.library.deleteNotebook(id);
    await get().loadTree();
    if (get().activeNotebookId === id) {
      set({
        activeNotebookId: get().tree.notebooks[0]?.notebook.id ?? null,
        activeSectionId: null,
        activeBoardId: null,
      });
    }
  },

  reorderNotebooks: async (orderedIds) => {
    const api = getTesseraAPI();
    await api.library.reorderNotebooks({ orderedIds });
    await get().loadTree();
  },

  toggleNotebookCollapsed: (notebookId) => {
    const next = !get().collapsedNotebooks[notebookId];
    set((state) => ({
      collapsedNotebooks: {
        ...state.collapsedNotebooks,
        [notebookId]: next,
      },
    }));
    void getTesseraAPI()
      .library.updateNotebook(notebookId, { collapsed: next })
      .catch(() => {});
  },

  createSection: async (input) => {
    const api = getTesseraAPI();
    const section = await api.library.createSection(input);
    await get().loadTree();
    set((state) => ({
      collapsedNotebooks: {
        ...state.collapsedNotebooks,
        [input.notebookId]: false,
      },
      collapsedSections: {
        ...state.collapsedSections,
        [section.id]: false,
      },
    }));
    return section;
  },

  updateSection: async (id, patch) => {
    const api = getTesseraAPI();
    const section = await api.library.updateSection(id, patch);
    await get().loadTree();
    return section;
  },

  deleteSection: async (id, moveBoardsToNotebook = false) => {
    const api = getTesseraAPI();
    await api.library.deleteSection(id, moveBoardsToNotebook);
    await get().loadTree();
    if (get().activeSectionId === id) {
      set({ activeSectionId: null });
    }
  },

  moveSection: async (input) => {
    const api = getTesseraAPI();
    const section = await api.library.moveSection(input);
    await get().loadTree();
    return section;
  },

  toggleSectionCollapsed: (sectionId) => {
    const next = !get().collapsedSections[sectionId];
    set((state) => ({
      collapsedSections: {
        ...state.collapsedSections,
        [sectionId]: next,
      },
    }));
    void getTesseraAPI()
      .library.updateSection(sectionId, { collapsed: next })
      .catch(() => {});
  },

  createBoard: async (input) => {
    const api = getTesseraAPI();
    const board = await api.library.createBoard(input);
    await get().loadTree();
    set((state) => ({
      activeBoardId: board.id,
      activeNotebookId: board.notebookId,
      activeSectionId: board.sectionId,
      collapsedNotebooks: {
        ...state.collapsedNotebooks,
        [board.notebookId]: false,
      },
      collapsedSections: board.sectionId
        ? { ...state.collapsedSections, [board.sectionId]: false }
        : state.collapsedSections,
    }));
    return board;
  },

  updateBoardMeta: async (id, patch) => {
    const api = getTesseraAPI();
    const updated = await api.library.updateBoardMeta(id, patch);
    await get().loadTree();
    return updated;
  },

  duplicateBoard: async (input) => {
    const api = getTesseraAPI();
    const dup = await api.library.duplicateBoard(input);
    await get().loadTree();
    return dup;
  },

  deleteBoard: async (id) => {
    const api = getTesseraAPI();
    await api.library.deleteBoard(id);
    await get().loadTree();
    if (get().activeBoardId === id) {
      set({ activeBoardId: null });
    }
  },

  moveBoard: async (input) => {
    const api = getTesseraAPI();
    const moved = await api.library.moveBoard(input);
    await get().loadTree();
    if (get().activeBoardId === moved.id) {
      set({
        activeNotebookId: moved.notebookId,
        activeSectionId: moved.sectionId,
      });
    }
    return moved;
  },

  toggleFavorite: async (boardId) => {
    const api = getTesseraAPI();
    const updated = await api.library.toggleFavorite(boardId);
    await get().loadTree();
    return updated;
  },

  patchBoardMetaInTree: (boardId, patch) => {
    set((state) => {
      let changed = false;
      const patchIfMatch = (b: BoardMeta): BoardMeta => {
        if (b.id !== boardId) return b;
        changed = true;
        return { ...b, ...patch };
      };

      const notebooks = state.tree.notebooks.map((nb) => {
        let nbChanged = false;
        const directBoards = nb.directBoards.map((b) => {
          const next = patchIfMatch(b);
          if (next !== b) nbChanged = true;
          return next;
        });
        const sections = nb.sections.map((sec) => {
          let secChanged = false;
          const boards = sec.boards.map((b) => {
            const next = patchIfMatch(b);
            if (next !== b) secChanged = true;
            return next;
          });
          if (!secChanged) return sec;
          nbChanged = true;
          return { ...sec, boards };
        });
        if (!nbChanged) return nb;
        return { ...nb, directBoards, sections };
      });

      const favorites = state.tree.favorites.map(patchIfMatch);
      const recentBoards = state.tree.recentBoards.map(patchIfMatch);
      if (!changed) return {};
      return {
        tree: {
          ...state.tree,
          notebooks,
          favorites,
          recentBoards,
        },
      };
    });
  },

  setSearchQuery: async (query) => {
    set({ searchQuery: query });
    const trimmed = query.trim();
    if (!trimmed) {
      set({ searchResults: [], searching: false });
      return;
    }
    set({ searching: true });
    try {
      const api = getTesseraAPI();
      const results = await api.library.search({ query: trimmed, limit: 50 });
      // Guard against stale async search responses
      if (get().searchQuery === query) {
        set({ searchResults: results, searching: false });
      }
    } catch {
      if (get().searchQuery === query) {
        set({ searchResults: [], searching: false });
      }
    }
  },

  clearSearch: () => {
    set({ searchQuery: '', searchResults: [], searching: false });
  },

  toggleFavoritesCollapsed: () => {
    set((state) => ({ favoritesCollapsed: !state.favoritesCollapsed }));
  },

  toggleRecentsCollapsed: () => {
    set((state) => ({ recentsCollapsed: !state.recentsCollapsed }));
  },

  findNotebook: (notebookId) => {
    const { tree } = get();
    return tree.notebooks.find((n) => n.notebook.id === notebookId)?.notebook ?? null;
  },

  findBoardMeta: (boardId) => {
    const { tree } = get();
    for (const nb of tree.notebooks) {
      for (const b of nb.directBoards) {
        if (b.id === boardId) return b;
      }
      for (const sec of nb.sections) {
        for (const b of sec.boards) {
          if (b.id === boardId) return b;
        }
      }
    }
    return null;
  },

  getBoardBreadcrumb: (boardId) => {
    const { tree } = get();
    for (const nb of tree.notebooks) {
      for (const b of nb.directBoards) {
        if (b.id === boardId) {
          return { notebook: nb.notebook, section: null, board: b };
        }
      }
      for (const sec of nb.sections) {
        for (const b of sec.boards) {
          if (b.id === boardId) {
            return { notebook: nb.notebook, section: sec.section, board: b };
          }
        }
      }
    }
    return { notebook: null, section: null, board: null };
  },

  getAllBoards: () => {
    const { tree } = get();
    const boards: BoardMeta[] = [];
    for (const nb of tree.notebooks) {
      boards.push(...nb.directBoards);
      for (const sec of nb.sections) {
        boards.push(...sec.boards);
      }
    }
    return boards;
  },
}));
