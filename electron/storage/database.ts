/**
 * Tessera SQLite Metadata & Search Index (`node:sqlite` `DatabaseSync`)
 *
 * Manages notebooks, sections, boards, assets, backups, and FTS5 full-text
 * search (with automatic LIKE fallback if FTS5 is unavailable).
 */

import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type {
  BackgroundType,
  BoardBackground,
  CanvasLayoutMode,
} from '../../src/types/document';
import type { ImportedAssetInfo } from '../../src/types/export';
import type { BackupEntry } from '../../src/types/ipc';
import type {
  BoardMeta,
  LibrarySearchMatchField,
  LibrarySearchQuery,
  LibrarySearchResult,
  Notebook,
  NotebookIcon,
  Section,
} from '../../src/types/library';
import { normalizePaperTemplateBackground } from '../../src/utils/paperLayout';
import { validateNotebookDefaultBackground } from './validation';

export interface StoredAssetRecord extends ImportedAssetInfo {
  sha256: string | null;
  createdAt: string;
}

export interface BoardRowWithContext {
  board: BoardMeta;
  contentText: string;
  notebookName: string;
  sectionName: string | null;
}

function asString(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : fallback;
}

function asNullableString(val: unknown): string | null {
  return typeof val === 'string' ? val : null;
}

function asNumber(val: unknown, fallback = 0): number {
  if (typeof val === 'number') return val;
  if (typeof val === 'bigint') return Number(val);
  return fallback;
}

function parseTagsJson(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((t): t is string => typeof t === 'string');
    }
    return [];
  } catch {
    return [];
  }
}

function parseDefaultBackgroundJson(raw: unknown): BoardBackground | undefined {
  if (typeof raw !== 'string' || raw.trim().length === 0) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return validateNotebookDefaultBackground(parsed);
  } catch {
    return undefined;
  }
}

function parseDefaultPaperBackgroundJson(
  raw: unknown,
): BoardBackground | undefined {
  const parsed = parseDefaultBackgroundJson(raw);
  return parsed ? normalizePaperTemplateBackground(parsed) : undefined;
}

function mapNotebookRow(row: Record<string, unknown>): Notebook {
  const defaultBackground = parseDefaultBackgroundJson(
    row.default_background_json,
  );
  const defaultPaperBackground = parseDefaultPaperBackgroundJson(
    row.default_paper_background_json,
  );
  return {
    id: asString(row.id),
    name: asString(row.name),
    icon: (asString(row.icon, 'book') as NotebookIcon),
    accentColor: asString(row.accent_color, '#2563EB'),
    ...(defaultBackground ? { defaultBackground } : {}),
    ...(defaultPaperBackground ? { defaultPaperBackground } : {}),
    sortOrder: asNumber(row.sort_order),
    collapsed: asNumber(row.collapsed) !== 0,
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
  };
}

function mapSectionRow(row: Record<string, unknown>): Section {
  const accentColor = asNullableString(row.accent_color);
  return {
    id: asString(row.id),
    notebookId: asString(row.notebook_id),
    name: asString(row.name),
    ...(accentColor !== null ? { accentColor } : {}),
    sortOrder: asNumber(row.sort_order),
    collapsed: asNumber(row.collapsed) !== 0,
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
  };
}

function mapBoardRow(row: Record<string, unknown>): BoardMeta {
  const thumbnailPath = asNullableString(row.thumbnail_path);
  const checksum = asNullableString(row.checksum);
  const fileSizeBytes =
    row.file_size_bytes === null || row.file_size_bytes === undefined
      ? undefined
      : asNumber(row.file_size_bytes);

  return {
    id: asString(row.id),
    notebookId: asString(row.notebook_id),
    sectionId: asNullableString(row.section_id),
    title: asString(row.title),
    filePath: asString(row.file_path),
    favorite: asNumber(row.favorite) !== 0,
    sortOrder: asNumber(row.sort_order),
    backgroundType: asString(row.background_type, 'dotted') as BackgroundType,
    backgroundColor: asString(row.background_color, '#F7F7F5'),
    layoutMode:
      asString(row.layout_mode, 'infinite') === 'paper' ? 'paper' : 'infinite',
    ...(thumbnailPath !== null ? { thumbnailPath } : {}),
    objectCount: asNumber(row.object_count),
    tags: parseTagsJson(row.tags_json),
    createdAt: asString(row.created_at),
    updatedAt: asString(row.updated_at),
    lastOpenedAt: asNullableString(row.last_opened_at),
    ...(checksum !== null ? { checksum } : {}),
    ...(fileSizeBytes !== undefined ? { fileSizeBytes } : {}),
  };
}

function mapAssetRow(row: Record<string, unknown>): StoredAssetRecord {
  return {
    assetId: asString(row.id),
    fileName: asString(row.file_name),
    mimeType: asString(row.mime_type, 'application/octet-stream'),
    width: asNumber(row.width),
    height: asNumber(row.height),
    byteSize: asNumber(row.byte_size),
    relativePath: asString(row.relative_path),
    sha256: asNullableString(row.sha256),
    createdAt: asString(row.created_at),
  };
}

function mapBackupRow(row: Record<string, unknown>): BackupEntry {
  const reason = asString(row.reason, 'manual');
  const safeReason: BackupEntry['reason'] =
    reason === 'auto' || reason === 'pre-recovery' ? reason : 'manual';
  return {
    id: asString(row.id),
    boardId: asString(row.board_id),
    boardTitle: asString(row.board_title),
    reason: safeReason,
    filePath: asString(row.file_path),
    fileSizeBytes: asNumber(row.file_size_bytes),
    checksum: asString(row.checksum),
    createdAt: asString(row.created_at),
  };
}

function buildSafeFtsQuery(rawQuery: string): string | null {
  const tokens = rawQuery.match(/[\p{L}\p{N}_]+/gu);
  if (!tokens || tokens.length === 0) {
    return null;
  }
  return tokens.map((token) => `"${token.replace(/"/g, '""')}"*`).join(' ');
}

function extractContextSnippet(text: string, query: string, maxLen = 120): string {
  const lower = text.toLowerCase();
  const qLower = query.toLowerCase();
  const idx = lower.indexOf(qLower);
  if (idx < 0) {
    return text.length > maxLen ? `${text.slice(0, maxLen).trimEnd()}…` : text;
  }
  const half = Math.floor((maxLen - query.length) / 2);
  const start = Math.max(0, idx - half);
  const end = Math.min(text.length, idx + query.length + half);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return `${prefix}${text.slice(start, end).trim()}${suffix}`;
}

export class StorageDatabase {
  private db: DatabaseSync;
  private fts5Enabled = false;

  constructor(private readonly dbPath: string) {
    this.db = new DatabaseSync(dbPath, {
      enableForeignKeyConstraints: true,
      timeout: 5000,
    });
    this.initialize();
  }

  get isOpen(): boolean {
    return this.db.isOpen;
  }

  get isFts5Enabled(): boolean {
    return this.fts5Enabled;
  }

  get path(): string {
    return this.dbPath;
  }

  private initialize(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
    `);

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notebooks (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        icon TEXT NOT NULL DEFAULT 'book',
        accent_color TEXT NOT NULL DEFAULT '#2563EB',
        default_background_json TEXT,
        default_paper_background_json TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0,
        collapsed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sections (
        id TEXT PRIMARY KEY,
        notebook_id TEXT NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        accent_color TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0,
        collapsed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sections_notebook
        ON sections(notebook_id, sort_order);

      CREATE TABLE IF NOT EXISTS boards (
        id TEXT PRIMARY KEY,
        notebook_id TEXT NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
        section_id TEXT REFERENCES sections(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        file_path TEXT NOT NULL,
        favorite INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        background_type TEXT NOT NULL DEFAULT 'dotted',
        background_color TEXT NOT NULL DEFAULT '#F7F7F5',
        layout_mode TEXT NOT NULL DEFAULT 'infinite',
        thumbnail_path TEXT,
        object_count INTEGER NOT NULL DEFAULT 0,
        tags_json TEXT NOT NULL DEFAULT '[]',
        content_text TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_opened_at TEXT,
        checksum TEXT,
        file_size_bytes INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_boards_notebook_section
        ON boards(notebook_id, section_id, sort_order);
      CREATE INDEX IF NOT EXISTS idx_boards_favorite
        ON boards(favorite, updated_at);
      CREATE INDEX IF NOT EXISTS idx_boards_last_opened
        ON boards(last_opened_at);

      CREATE TABLE IF NOT EXISTS assets (
        id TEXT PRIMARY KEY,
        file_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        width INTEGER NOT NULL DEFAULT 0,
        height INTEGER NOT NULL DEFAULT 0,
        byte_size INTEGER NOT NULL DEFAULT 0,
        relative_path TEXT NOT NULL,
        sha256 TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS backups (
        id TEXT PRIMARY KEY,
        board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
        board_title TEXT NOT NULL,
        reason TEXT NOT NULL,
        file_path TEXT NOT NULL,
        file_size_bytes INTEGER NOT NULL DEFAULT 0,
        checksum TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_backups_board_created
        ON backups(board_id, created_at DESC);
    `);

    // Backward-compatible migration: add default_background_json to legacy notebooks tables
    const notebookColumns = this.db
      .prepare('PRAGMA table_info(notebooks)')
      .all();
    const hasDefaultBgColumn = notebookColumns.some(
      (col) => asString(col.name) === 'default_background_json',
    );
    if (!hasDefaultBgColumn) {
      this.db.exec(
        'ALTER TABLE notebooks ADD COLUMN default_background_json TEXT',
      );
    }

    // Backward-compatible migration: add default_paper_background_json to legacy notebooks tables
    const hasDefaultPaperBgColumn = notebookColumns.some(
      (col) => asString(col.name) === 'default_paper_background_json',
    );
    if (!hasDefaultPaperBgColumn) {
      this.db.exec(
        'ALTER TABLE notebooks ADD COLUMN default_paper_background_json TEXT',
      );
    }

    // Backward-compatible migration: add layout_mode to legacy boards tables
    const boardColumns = this.db.prepare('PRAGMA table_info(boards)').all();
    const hasLayoutModeColumn = boardColumns.some(
      (col) => asString(col.name) === 'layout_mode',
    );
    if (!hasLayoutModeColumn) {
      this.db.exec(
        "ALTER TABLE boards ADD COLUMN layout_mode TEXT NOT NULL DEFAULT 'infinite'",
      );
    }

    try {
      this.db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS board_fts USING fts5(
          board_id UNINDEXED,
          title,
          tags,
          content,
          notebook_name,
          section_name,
          tokenize = 'unicode61'
        );
      `);
      this.fts5Enabled = true;
    } catch {
      this.fts5Enabled = false;
    }

    this.setMeta('schema_version', '2');
  }

  runInTransaction<T>(fn: () => T): T {
    if (this.db.isTransaction) {
      return fn();
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      if (this.db.isTransaction) {
        this.db.exec('ROLLBACK');
      }
      throw err;
    }
  }

  checkpoint(): void {
    if (this.db.isOpen) {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    }
  }

  quickCheck(): boolean {
    const row = this.db.prepare('PRAGMA quick_check').get();
    if (!row) return false;
    const firstVal = Object.values(row)[0];
    return firstVal === 'ok';
  }

  close(): void {
    if (!this.db.isOpen) return;
    try {
      this.checkpoint();
    } catch {
      // Proceed to close even if checkpoint fails on read-only/closing db
    }
    this.db.close();
  }

  // -------------------------------------------------------------------------
  // Schema Meta
  // -------------------------------------------------------------------------

  getMeta(key: string): string | null {
    const row = this.db
      .prepare('SELECT value FROM schema_meta WHERE key = ?')
      .get(key);
    return row ? asNullableString(row.value) : null;
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO schema_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, value);
  }

  // -------------------------------------------------------------------------
  // Notebooks
  // -------------------------------------------------------------------------

  listNotebooks(): Notebook[] {
    const rows = this.db
      .prepare('SELECT * FROM notebooks ORDER BY sort_order ASC, created_at ASC')
      .all();
    return rows.map(mapNotebookRow);
  }

  getNotebook(id: string): Notebook | null {
    const row = this.db.prepare('SELECT * FROM notebooks WHERE id = ?').get(id);
    return row ? mapNotebookRow(row) : null;
  }

  getNextNotebookSortOrder(): number {
    const row = this.db
      .prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM notebooks')
      .get();
    return asNumber(row?.next_order, 0);
  }

  insertNotebook(notebook: Notebook): void {
    this.db
      .prepare(
        `INSERT INTO notebooks (id, name, icon, accent_color, default_background_json, default_paper_background_json, sort_order, collapsed, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        notebook.id,
        notebook.name,
        notebook.icon,
        notebook.accentColor,
        notebook.defaultBackground
          ? JSON.stringify(notebook.defaultBackground)
          : null,
        notebook.defaultPaperBackground
          ? JSON.stringify(notebook.defaultPaperBackground)
          : null,
        notebook.sortOrder,
        notebook.collapsed ? 1 : 0,
        notebook.createdAt,
        notebook.updatedAt,
      );
  }

  updateNotebook(notebook: Notebook): void {
    this.db
      .prepare(
        `UPDATE notebooks
         SET name = ?, icon = ?, accent_color = ?, default_background_json = ?, default_paper_background_json = ?, sort_order = ?, collapsed = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        notebook.name,
        notebook.icon,
        notebook.accentColor,
        notebook.defaultBackground
          ? JSON.stringify(notebook.defaultBackground)
          : null,
        notebook.defaultPaperBackground
          ? JSON.stringify(notebook.defaultPaperBackground)
          : null,
        notebook.sortOrder,
        notebook.collapsed ? 1 : 0,
        notebook.updatedAt,
        notebook.id,
      );
  }

  deleteNotebook(id: string): void {
    this.runInTransaction(() => {
      const boards = this.listBoardsByNotebook(id);
      for (const board of boards) {
        this.deleteBoardFts(board.id);
      }
      this.db.prepare('DELETE FROM notebooks WHERE id = ?').run(id);
    });
  }

  reorderNotebooks(orderedIds: string[], updatedAt: string): void {
    this.runInTransaction(() => {
      const stmt = this.db.prepare(
        'UPDATE notebooks SET sort_order = ?, updated_at = ? WHERE id = ?',
      );
      orderedIds.forEach((id, index) => {
        stmt.run(index, updatedAt, id);
      });
    });
  }

  // -------------------------------------------------------------------------
  // Sections
  // -------------------------------------------------------------------------

  listSections(): Section[] {
    const rows = this.db
      .prepare('SELECT * FROM sections ORDER BY sort_order ASC, created_at ASC')
      .all();
    return rows.map(mapSectionRow);
  }

  getSection(id: string): Section | null {
    const row = this.db.prepare('SELECT * FROM sections WHERE id = ?').get(id);
    return row ? mapSectionRow(row) : null;
  }

  getNextSectionSortOrder(notebookId: string): number {
    const row = this.db
      .prepare(
        'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM sections WHERE notebook_id = ?',
      )
      .get(notebookId);
    return asNumber(row?.next_order, 0);
  }

  insertSection(section: Section): void {
    this.db
      .prepare(
        `INSERT INTO sections (id, notebook_id, name, accent_color, sort_order, collapsed, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        section.id,
        section.notebookId,
        section.name,
        section.accentColor ?? null,
        section.sortOrder,
        section.collapsed ? 1 : 0,
        section.createdAt,
        section.updatedAt,
      );
  }

  updateSection(section: Section): void {
    this.db
      .prepare(
        `UPDATE sections
         SET notebook_id = ?, name = ?, accent_color = ?, sort_order = ?, collapsed = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        section.notebookId,
        section.name,
        section.accentColor ?? null,
        section.sortOrder,
        section.collapsed ? 1 : 0,
        section.updatedAt,
        section.id,
      );
  }

  deleteSectionRow(id: string): void {
    this.db.prepare('DELETE FROM sections WHERE id = ?').run(id);
  }

  // -------------------------------------------------------------------------
  // Boards
  // -------------------------------------------------------------------------

  listBoards(): BoardMeta[] {
    const rows = this.db
      .prepare('SELECT * FROM boards ORDER BY sort_order ASC, created_at ASC')
      .all();
    return rows.map(mapBoardRow);
  }

  listBoardsByNotebook(notebookId: string): BoardMeta[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM boards WHERE notebook_id = ? ORDER BY sort_order ASC, created_at ASC',
      )
      .all(notebookId);
    return rows.map(mapBoardRow);
  }

  listBoardsBySection(sectionId: string): BoardMeta[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM boards WHERE section_id = ? ORDER BY sort_order ASC, created_at ASC',
      )
      .all(sectionId);
    return rows.map(mapBoardRow);
  }

  getBoard(id: string): BoardMeta | null {
    const row = this.db.prepare('SELECT * FROM boards WHERE id = ?').get(id);
    return row ? mapBoardRow(row) : null;
  }

  getBoardContentText(id: string): string | null {
    const row = this.db
      .prepare('SELECT content_text FROM boards WHERE id = ?')
      .get(id);
    return row ? asString(row.content_text) : null;
  }

  getNextBoardSortOrder(notebookId: string, sectionId: string | null): number {
    if (sectionId === null) {
      const row = this.db
        .prepare(
          'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM boards WHERE notebook_id = ? AND section_id IS NULL',
        )
        .get(notebookId);
      return asNumber(row?.next_order, 0);
    }
    const row = this.db
      .prepare(
        'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM boards WHERE notebook_id = ? AND section_id = ?',
      )
      .get(notebookId, sectionId);
    return asNumber(row?.next_order, 0);
  }

  insertBoard(meta: BoardMeta, contentText = ''): void {
    this.runInTransaction(() => {
      const layoutMode: CanvasLayoutMode =
        meta.layoutMode === 'paper' ? 'paper' : 'infinite';
      this.db
        .prepare(
          `INSERT INTO boards (
            id, notebook_id, section_id, title, file_path, favorite, sort_order,
            background_type, background_color, layout_mode, thumbnail_path, object_count,
            tags_json, content_text, created_at, updated_at, last_opened_at,
            checksum, file_size_bytes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          meta.id,
          meta.notebookId,
          meta.sectionId,
          meta.title,
          meta.filePath,
          meta.favorite ? 1 : 0,
          meta.sortOrder,
          meta.backgroundType,
          meta.backgroundColor,
          layoutMode,
          meta.thumbnailPath ?? null,
          meta.objectCount,
          JSON.stringify(meta.tags ?? []),
          contentText,
          meta.createdAt,
          meta.updatedAt,
          meta.lastOpenedAt,
          meta.checksum ?? null,
          meta.fileSizeBytes ?? null,
        );
      this.syncBoardFts(meta.id);
    });
  }

  updateBoard(
    meta: BoardMeta,
    contentText?: string,
    options?: { skipFtsSync?: boolean },
  ): void {
    this.runInTransaction(() => {
      const layoutMode: CanvasLayoutMode =
        meta.layoutMode === 'paper' ? 'paper' : 'infinite';
      if (contentText !== undefined) {
        this.db
          .prepare(
            `UPDATE boards SET
              notebook_id = ?, section_id = ?, title = ?, file_path = ?,
              favorite = ?, sort_order = ?, background_type = ?, background_color = ?,
              layout_mode = ?, thumbnail_path = ?, object_count = ?, tags_json = ?, content_text = ?,
              updated_at = ?, last_opened_at = ?, checksum = ?, file_size_bytes = ?
             WHERE id = ?`,
          )
          .run(
            meta.notebookId,
            meta.sectionId,
            meta.title,
            meta.filePath,
            meta.favorite ? 1 : 0,
            meta.sortOrder,
            meta.backgroundType,
            meta.backgroundColor,
            layoutMode,
            meta.thumbnailPath ?? null,
            meta.objectCount,
            JSON.stringify(meta.tags ?? []),
            contentText,
            meta.updatedAt,
            meta.lastOpenedAt,
            meta.checksum ?? null,
            meta.fileSizeBytes ?? null,
            meta.id,
          );
      } else {
        this.db
          .prepare(
            `UPDATE boards SET
              notebook_id = ?, section_id = ?, title = ?, file_path = ?,
              favorite = ?, sort_order = ?, background_type = ?, background_color = ?,
              layout_mode = ?, thumbnail_path = ?, object_count = ?, tags_json = ?,
              updated_at = ?, last_opened_at = ?, checksum = ?, file_size_bytes = ?
             WHERE id = ?`,
          )
          .run(
            meta.notebookId,
            meta.sectionId,
            meta.title,
            meta.filePath,
            meta.favorite ? 1 : 0,
            meta.sortOrder,
            meta.backgroundType,
            meta.backgroundColor,
            layoutMode,
            meta.thumbnailPath ?? null,
            meta.objectCount,
            JSON.stringify(meta.tags ?? []),
            meta.updatedAt,
            meta.lastOpenedAt,
            meta.checksum ?? null,
            meta.fileSizeBytes ?? null,
            meta.id,
          );
      }
      if (!options?.skipFtsSync) {
        this.syncBoardFts(meta.id);
      }
    });
  }

  updateBoardLastOpened(boardId: string, lastOpenedAt: string): void {
    this.db
      .prepare('UPDATE boards SET last_opened_at = ? WHERE id = ?')
      .run(lastOpenedAt, boardId);
  }

  updateBoardThumbnail(boardId: string, thumbnailPath: string): void {
    this.db
      .prepare('UPDATE boards SET thumbnail_path = ? WHERE id = ?')
      .run(thumbnailPath, boardId);
  }

  deleteBoard(id: string): void {
    this.runInTransaction(() => {
      this.deleteBoardFts(id);
      this.db.prepare('DELETE FROM boards WHERE id = ?').run(id);
    });
  }

  // -------------------------------------------------------------------------
  // FTS5 Sync & Search
  // -------------------------------------------------------------------------

  private getBoardWithContext(boardId: string): BoardRowWithContext | null {
    const row = this.db
      .prepare(
        `SELECT b.*, n.name AS notebook_name, s.name AS section_name
         FROM boards b
         JOIN notebooks n ON n.id = b.notebook_id
         LEFT JOIN sections s ON s.id = b.section_id
         WHERE b.id = ?`,
      )
      .get(boardId);
    if (!row) return null;
    return {
      board: mapBoardRow(row),
      contentText: asString(row.content_text),
      notebookName: asString(row.notebook_name),
      sectionName: asNullableString(row.section_name),
    };
  }

  syncBoardFts(boardId: string): void {
    if (!this.fts5Enabled) return;
    this.db.prepare('DELETE FROM board_fts WHERE board_id = ?').run(boardId);
    const ctx = this.getBoardWithContext(boardId);
    if (!ctx) return;
    this.db
      .prepare(
        `INSERT INTO board_fts (board_id, title, tags, content, notebook_name, section_name)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        ctx.board.id,
        ctx.board.title,
        ctx.board.tags.join(' '),
        ctx.contentText,
        ctx.notebookName,
        ctx.sectionName ?? '',
      );
  }

  deleteBoardFts(boardId: string): void {
    if (!this.fts5Enabled) return;
    this.db.prepare('DELETE FROM board_fts WHERE board_id = ?').run(boardId);
  }

  syncNotebookBoardsFts(notebookId: string): void {
    if (!this.fts5Enabled) return;
    const boards = this.listBoardsByNotebook(notebookId);
    for (const board of boards) {
      this.syncBoardFts(board.id);
    }
  }

  syncSectionBoardsFts(sectionId: string): void {
    if (!this.fts5Enabled) return;
    const boards = this.listBoardsBySection(sectionId);
    for (const board of boards) {
      this.syncBoardFts(board.id);
    }
  }

  rebuildFtsIndex(): void {
    if (!this.fts5Enabled) return;
    this.runInTransaction(() => {
      this.db.exec('DELETE FROM board_fts');
      const rows = this.db
        .prepare(
          `SELECT b.id, b.title, b.tags_json, b.content_text,
                  n.name AS notebook_name, s.name AS section_name
           FROM boards b
           JOIN notebooks n ON n.id = b.notebook_id
           LEFT JOIN sections s ON s.id = b.section_id`,
        )
        .all();
      const insertStmt = this.db.prepare(
        `INSERT INTO board_fts (board_id, title, tags, content, notebook_name, section_name)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      for (const row of rows) {
        insertStmt.run(
          asString(row.id),
          asString(row.title),
          parseTagsJson(row.tags_json).join(' '),
          asString(row.content_text),
          asString(row.notebook_name),
          asString(row.section_name),
        );
      }
    });
  }

  searchBoards(query: LibrarySearchQuery): LibrarySearchResult[] {
    const trimmed = query.query.trim();
    const qLower = trimmed.toLowerCase();

    const whereClauses: string[] = [];
    const params: SQLInputValue[] = [];

    if (query.notebookId) {
      whereClauses.push('b.notebook_id = ?');
      params.push(query.notebookId);
    }
    if (query.sectionId === null) {
      whereClauses.push('b.section_id IS NULL');
    } else if (typeof query.sectionId === 'string') {
      whereClauses.push('b.section_id = ?');
      params.push(query.sectionId);
    }
    if (query.favoritesOnly) {
      whereClauses.push('b.favorite = 1');
    }

    const filterSql =
      whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    // Empty text query: return filtered boards ordered by most recently updated
    if (!trimmed) {
      const rows = this.db
        .prepare(
          `SELECT b.*, n.name AS notebook_name, s.name AS section_name
           FROM boards b
           JOIN notebooks n ON n.id = b.notebook_id
           LEFT JOIN sections s ON s.id = b.section_id
           ${filterSql}
           ORDER BY b.updated_at DESC`,
        )
        .all(...params);

      const results: LibrarySearchResult[] = [];
      for (const row of rows) {
        const board = mapBoardRow(row);
        if (!matchesTagFilter(board.tags, query.tags)) continue;
        results.push({
          board,
          notebookName: asString(row.notebook_name),
          sectionName: asNullableString(row.section_name),
          matchField: 'title',
          snippet: board.title,
          score: 1,
        });
      }
      return query.limit ? results.slice(0, query.limit) : results;
    }

    // Collect candidate rows via FTS5 (when available) + LIKE substring fallback
    const candidates = new Map<
      string,
      { ctx: BoardRowWithContext; ftsBoost: number }
    >();

    const ftsQuery = this.fts5Enabled ? buildSafeFtsQuery(trimmed) : null;
    if (ftsQuery) {
      try {
        const ftsWhere =
          whereClauses.length > 0
            ? `WHERE board_fts MATCH ? AND ${whereClauses.join(' AND ')}`
            : 'WHERE board_fts MATCH ?';
        const ftsRows = this.db
          .prepare(
            `SELECT b.*, n.name AS notebook_name, s.name AS section_name,
                    bm25(board_fts, 0.0, 10.0, 6.0, 4.0, 2.0, 2.0) AS rank_score
             FROM board_fts
             JOIN boards b ON b.id = board_fts.board_id
             JOIN notebooks n ON n.id = b.notebook_id
             LEFT JOIN sections s ON s.id = b.section_id
             ${ftsWhere}
             ORDER BY rank_score ASC`,
          )
          .all(ftsQuery, ...params);

        for (const row of ftsRows) {
          const board = mapBoardRow(row);
          if (!matchesTagFilter(board.tags, query.tags)) continue;
          const rank = asNumber(row.rank_score, 0);
          // bm25 is more negative for better matches
          const boost = Math.max(0, Math.min(25, -rank));
          candidates.set(board.id, {
            ctx: {
              board,
              contentText: asString(row.content_text),
              notebookName: asString(row.notebook_name),
              sectionName: asNullableString(row.section_name),
            },
            ftsBoost: boost,
          });
        }
      } catch {
        // Fall back seamlessly to LIKE query below
      }
    }

    // Substring LIKE search handles mid-word substrings & special symbols
    const escapedLike = `%${qLower.replace(/[\\%_]/g, '\\$&')}%`;
    const likeCondition = `(
      LOWER(b.title) LIKE ? ESCAPE '\\' OR
      LOWER(b.tags_json) LIKE ? ESCAPE '\\' OR
      LOWER(b.content_text) LIKE ? ESCAPE '\\' OR
      LOWER(n.name) LIKE ? ESCAPE '\\' OR
      LOWER(COALESCE(s.name, '')) LIKE ? ESCAPE '\\'
    )`;
    const likeWhere =
      whereClauses.length > 0
        ? `WHERE ${likeCondition} AND ${whereClauses.join(' AND ')}`
        : `WHERE ${likeCondition}`;

    const likeRows = this.db
      .prepare(
        `SELECT b.*, n.name AS notebook_name, s.name AS section_name
         FROM boards b
         JOIN notebooks n ON n.id = b.notebook_id
         LEFT JOIN sections s ON s.id = b.section_id
         ${likeWhere}`,
      )
      .all(
        escapedLike,
        escapedLike,
        escapedLike,
        escapedLike,
        escapedLike,
        ...params,
      );

    for (const row of likeRows) {
      const board = mapBoardRow(row);
      if (candidates.has(board.id)) continue;
      if (!matchesTagFilter(board.tags, query.tags)) continue;
      candidates.set(board.id, {
        ctx: {
          board,
          contentText: asString(row.content_text),
          notebookName: asString(row.notebook_name),
          sectionName: asNullableString(row.section_name),
        },
        ftsBoost: 0,
      });
    }

    const queryTokens = (trimmed.match(/[\p{L}\p{N}_]+/gu) ?? [trimmed]).map(
      (t) => t.toLowerCase(),
    );

    const results: LibrarySearchResult[] = [];
    for (const { ctx, ftsBoost } of candidates.values()) {
      const scored = scoreBoardMatch(ctx, qLower, queryTokens, ftsBoost);
      results.push(scored);
    }

    results.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.board.updatedAt.localeCompare(a.board.updatedAt);
    });

    return query.limit ? results.slice(0, query.limit) : results;
  }

  // -------------------------------------------------------------------------
  // Assets
  // -------------------------------------------------------------------------

  insertAsset(asset: StoredAssetRecord): void {
    this.db
      .prepare(
        `INSERT INTO assets (id, file_name, mime_type, width, height, byte_size, relative_path, sha256, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        asset.assetId,
        asset.fileName,
        asset.mimeType,
        asset.width,
        asset.height,
        asset.byteSize,
        asset.relativePath,
        asset.sha256,
        asset.createdAt,
      );
  }

  getAsset(assetId: string): StoredAssetRecord | null {
    const exact = this.db
      .prepare('SELECT * FROM assets WHERE id = ?')
      .get(assetId);
    if (exact) return mapAssetRow(exact);

    // Fallback for lowercased URL hostnames from `tessera-asset://<id>`
    const ci = this.db
      .prepare('SELECT * FROM assets WHERE id = ? COLLATE NOCASE')
      .get(assetId);
    return ci ? mapAssetRow(ci) : null;
  }

  listAssets(): StoredAssetRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM assets ORDER BY created_at DESC')
      .all();
    return rows.map(mapAssetRow);
  }

  deleteAsset(assetId: string): void {
    this.db.prepare('DELETE FROM assets WHERE id = ?').run(assetId);
  }

  // -------------------------------------------------------------------------
  // Backups
  // -------------------------------------------------------------------------

  insertBackup(entry: BackupEntry): void {
    this.db
      .prepare(
        `INSERT INTO backups (id, board_id, board_title, reason, file_path, file_size_bytes, checksum, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.id,
        entry.boardId,
        entry.boardTitle,
        entry.reason,
        entry.filePath,
        entry.fileSizeBytes,
        entry.checksum,
        entry.createdAt,
      );
  }

  getBackup(backupId: string): BackupEntry | null {
    const row = this.db
      .prepare('SELECT * FROM backups WHERE id = ?')
      .get(backupId);
    return row ? mapBackupRow(row) : null;
  }

  listBackups(boardId?: string): BackupEntry[] {
    const rows = boardId
      ? this.db
          .prepare(
            'SELECT * FROM backups WHERE board_id = ? ORDER BY created_at DESC, rowid DESC',
          )
          .all(boardId)
      : this.db
          .prepare('SELECT * FROM backups ORDER BY created_at DESC, rowid DESC')
          .all();
    return rows.map(mapBackupRow);
  }

  deleteBackup(backupId: string): void {
    this.db.prepare('DELETE FROM backups WHERE id = ?').run(backupId);
  }
}

function matchesTagFilter(boardTags: string[], requiredTags?: string[]): boolean {
  if (!requiredTags || requiredTags.length === 0) return true;
  const lowerSet = new Set(boardTags.map((t) => t.toLowerCase()));
  return requiredTags.every((t) => lowerSet.has(t.toLowerCase()));
}

function scoreBoardMatch(
  ctx: BoardRowWithContext,
  qLower: string,
  tokens: string[],
  ftsBoost: number,
): LibrarySearchResult {
  const { board, contentText, notebookName, sectionName } = ctx;
  const titleLower = board.title.toLowerCase();
  const contentLower = contentText.toLowerCase();
  const nbLower = notebookName.toLowerCase();
  const secLower = (sectionName ?? '').toLowerCase();

  let matchField: LibrarySearchMatchField = 'content';
  let snippet: string | undefined;
  let baseScore = 30;

  const hasAnyToken = (haystack: string): boolean =>
    haystack.includes(qLower) || tokens.some((tok) => haystack.includes(tok));

  if (titleLower.includes(qLower)) {
    matchField = 'title';
    snippet = board.title;
    baseScore = titleLower === qLower ? 120 : titleLower.startsWith(qLower) ? 110 : 100;
  } else if (tokens.every((tok) => titleLower.includes(tok))) {
    matchField = 'title';
    snippet = board.title;
    baseScore = 95;
  } else {
    const matchedTag = board.tags.find((t) => hasAnyToken(t.toLowerCase()));
    if (matchedTag) {
      matchField = 'tag';
      snippet = `#${matchedTag}`;
      baseScore = 85;
    } else if (contentText && hasAnyToken(contentLower)) {
      matchField = 'content';
      const firstMatch = contentLower.includes(qLower)
        ? qLower
        : (tokens.find((tok) => contentLower.includes(tok)) ?? qLower);
      snippet = extractContextSnippet(contentText, firstMatch);
      baseScore = 70;
    } else if (sectionName && hasAnyToken(secLower)) {
      matchField = 'section';
      snippet = sectionName;
      baseScore = 55;
    } else if (hasAnyToken(nbLower)) {
      matchField = 'notebook';
      snippet = notebookName;
      baseScore = 45;
    } else {
      matchField = 'title';
      snippet = board.title;
      baseScore = 35;
    }
  }

  return {
    board,
    notebookName,
    sectionName,
    matchField,
    snippet,
    score: Math.round((baseScore + ftsBoost) * 100) / 100,
  };
}
