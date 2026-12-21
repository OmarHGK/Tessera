/**
 * Tessera Library Hierarchy Contract
 *
 * READ-ONLY CONTRACT for Phase 2 workers.
 * Defines Notebooks, optional Sections, Boards (either direct under a Notebook
 * or inside a Section), favorites, recents, drag-and-drop move operations, and search.
 */

import type {
  BackgroundType,
  BoardBackground,
  CanvasLayoutMode,
  PaperLayoutConfig,
} from './document';

export type NotebookIcon =
  | 'book'
  | 'compass'
  | 'cpu'
  | 'layers'
  | 'sigma'
  | 'pen-tool'
  | 'folder'
  | 'flask'
  | 'globe'
  | 'code'
  | 'grid'
  | 'bookmark'
  | 'drafting-compass'
  | 'network';

export interface Notebook {
  id: string;
  name: string;
  icon: NotebookIcon;
  accentColor: string;
  /** Default board surface template applied to newly created boards in this notebook. */
  defaultBackground?: BoardBackground;
  /** Default fixed-margin paper template applied to newly created papers in this notebook. */
  defaultPaperBackground?: BoardBackground;
  sortOrder: number;
  collapsed?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Section {
  id: string;
  notebookId: string;
  name: string;
  accentColor?: string;
  sortOrder: number;
  collapsed?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BoardMeta {
  id: string;
  notebookId: string;
  /** Null when the board lives directly inside the notebook without a section. */
  sectionId: string | null;
  title: string;
  /** Path relative to the active Tessera storage root (e.g. `Library/<nb>/<board>.tessera`). */
  filePath: string;
  favorite: boolean;
  sortOrder: number;
  backgroundType: BackgroundType;
  backgroundColor: string;
  layoutMode?: CanvasLayoutMode;
  thumbnailPath?: string | null;
  objectCount: number;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  lastOpenedAt: string | null;
  checksum?: string;
  fileSizeBytes?: number;
}

export interface SectionWithBoards {
  section: Section;
  boards: BoardMeta[];
}

export interface NotebookWithChildren {
  notebook: Notebook;
  sections: SectionWithBoards[];
  /** Boards stored directly inside the notebook (sectionId === null). */
  directBoards: BoardMeta[];
}

export interface LibraryTree {
  notebooks: NotebookWithChildren[];
  favorites: BoardMeta[];
  recentBoards: BoardMeta[];
  totalBoards: number;
}

// ---------------------------------------------------------------------------
// CRUD & Drag-and-Drop Move Inputs
// ---------------------------------------------------------------------------

export interface CreateNotebookInput {
  name: string;
  icon?: NotebookIcon;
  accentColor?: string;
  /** Optional explicit default board template for boards created inside this notebook. */
  defaultBackground?: BoardBackground;
  /** Optional preset ID to initialize this notebook's default board template. */
  defaultPresetId?: string;
  /** Optional explicit default fixed-margin paper template for papers created inside this notebook. */
  defaultPaperBackground?: BoardBackground;
  /** Optional preset ID to initialize this notebook's default paper template. */
  defaultPaperPresetId?: string;
}

export interface UpdateNotebookInput {
  name?: string;
  icon?: NotebookIcon;
  accentColor?: string;
  /** Set/update the notebook's default board template, or pass null to inherit app default. */
  defaultBackground?: BoardBackground | null;
  /** Set/update the notebook's default paper template, or pass null to inherit app default. */
  defaultPaperBackground?: BoardBackground | null;
  collapsed?: boolean;
  sortOrder?: number;
}

export interface ReorderNotebooksInput {
  orderedIds: string[];
}

export interface CreateSectionInput {
  notebookId: string;
  name: string;
  accentColor?: string;
}

export interface UpdateSectionInput {
  name?: string;
  accentColor?: string;
  collapsed?: boolean;
  sortOrder?: number;
}

export interface MoveSectionInput {
  sectionId: string;
  targetNotebookId: string;
  targetSortOrder?: number;
}

export interface CreateBoardInput {
  notebookId: string;
  sectionId?: string | null;
  title: string;
  background?: Partial<BoardBackground>;
  presetId?: string;
  layoutMode?: CanvasLayoutMode;
  paper?: Partial<PaperLayoutConfig>;
  tags?: string[];
}

export interface UpdateBoardInput {
  title?: string;
  favorite?: boolean;
  tags?: string[];
  sortOrder?: number;
}

export interface DuplicateBoardInput {
  boardId: string;
  newTitle?: string;
  targetNotebookId?: string;
  targetSectionId?: string | null;
}

export interface MoveBoardInput {
  boardId: string;
  targetNotebookId: string;
  /** Set to null to place the board directly under the target notebook. */
  targetSectionId: string | null;
  targetSortOrder?: number;
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

export interface LibrarySearchQuery {
  query: string;
  notebookId?: string;
  sectionId?: string | null;
  favoritesOnly?: boolean;
  tags?: string[];
  limit?: number;
}

export type LibrarySearchMatchField = 'title' | 'tag' | 'content' | 'notebook' | 'section';

export interface LibrarySearchResult {
  board: BoardMeta;
  notebookName: string;
  sectionName: string | null;
  matchField: LibrarySearchMatchField;
  snippet?: string;
  score: number;
}
