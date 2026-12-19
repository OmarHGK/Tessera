import { describe, expect, it } from 'vitest';
import { createBrowserTesseraAPI } from '../../src/services/browserBridge';
import {
  BUILT_IN_BACKGROUND_PRESETS,
  DOCUMENT_SCHEMA_VERSION,
  INK_TOOLS,
  IPC_CHANNELS,
  PDF_PAPER_DIMENSIONS_MM,
} from '../../src/types';
import { createEmptyBoardDocument } from '../../src/utils/documentFactory';

describe('Tessera Phase 1 Contracts & Browser Bridge', () => {
  it('defines all 6 built-in background presets and 7 pen tools', () => {
    expect(BUILT_IN_BACKGROUND_PRESETS).toHaveLength(6);
    expect(INK_TOOLS).toHaveLength(7);
    expect(PDF_PAPER_DIMENSIONS_MM.A4).toEqual({ width: 210, height: 297 });
    expect(Object.keys(IPC_CHANNELS).length).toBeGreaterThan(35);
  });

  it('creates a valid Schema v1 BoardDocument from a preset', () => {
    const doc = createEmptyBoardDocument({
      title: 'Thermodynamics Notes',
      presetId: 'engineering',
      tags: ['physics'],
    });
    expect(doc.schemaVersion).toBe(DOCUMENT_SCHEMA_VERSION);
    expect(doc.title).toBe('Thermodynamics Notes');
    expect(doc.background.type).toBe('engineering');
    expect(doc.layers).toHaveLength(1);
    expect(doc.metadata.tags).toEqual(['physics']);
  });

  it('supports full Library and Board lifecycle in browser fallback bridge', async () => {
    const api = createBrowserTesseraAPI({ persist: false });
    const initialTree = await api.library.getTree();
    expect(initialTree.notebooks.length).toBe(1);
    expect(initialTree.totalBoards).toBe(1);

    const nb = await api.library.createNotebook({
      name: 'Systems Architecture',
      icon: 'cpu',
      accentColor: '#0F766E',
    });
    const sec = await api.library.createSection({
      notebookId: nb.id,
      name: 'Distributed Storage',
    });
    const board = await api.library.createBoard({
      notebookId: nb.id,
      sectionId: sec.id,
      title: 'Raft Consensus Sketch',
      presetId: 'dark-blueprint',
    });

    const loaded = await api.board.load(board.id);
    expect(loaded.checksumValid).toBe(true);
    expect(loaded.document.background.type).toBe('blueprint');

    // Move board directly under notebook (sectionId = null)
    const moved = await api.library.moveBoard({
      boardId: board.id,
      targetNotebookId: nb.id,
      targetSectionId: null,
    });
    expect(moved.sectionId).toBeNull();

    const searchResults = await api.library.search({ query: 'Raft' });
    expect(searchResults).toHaveLength(1);
    expect(searchResults[0].board.id).toBe(board.id);

    // Verify nested DeepPartial<AppSettings> updates on interface-typed settings
    const updatedSettings = await api.settings.update({
      sidebarBehavior: { inspectorOpen: false },
      canvasDefaults: { snapToGrid: true },
      penDefaults: { fountain: { size: 4.5, taper: { end: 0.5 } } },
    });
    expect(updatedSettings.sidebarBehavior.inspectorOpen).toBe(false);
    expect(updatedSettings.canvasDefaults.snapToGrid).toBe(true);
    expect(updatedSettings.penDefaults.fountain.size).toBe(4.5);
    expect(updatedSettings.penDefaults.fountain.taper.end).toBe(0.5);
  });
});
