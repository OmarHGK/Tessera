import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { createStorageService } from '../../electron/storage';
import type { StorageService } from '../../electron/types';
import {
  BUILT_IN_BACKGROUND_PRESETS,
  DEFAULT_NODE_PORTS,
  type BoardBackground,
  type ConnectorObject,
  type ContainerObject,
  type DiagramNodeObject,
  type GroupObject,
  type ImageObject,
  type ShapeObject,
  type TextObject,
} from '../../src/types/document';

const tempDirs: string[] = [];
const openServices: StorageService[] = [];

async function createTempEnv(): Promise<{
  rootDir: string;
  storageRoot: string;
  userDataPath: string;
}> {
  const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tessera-lib-'));
  tempDirs.push(rootDir);
  return {
    rootDir,
    storageRoot: path.join(rootDir, 'TesseraData'),
    userDataPath: path.join(rootDir, 'UserData'),
  };
}

async function openStorage(
  storageRoot: string,
  userDataPath: string,
): Promise<StorageService> {
  const svc = await createStorageService({
    defaultStorageRoot: storageRoot,
    userDataPath,
  });
  openServices.push(svc);
  return svc;
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

afterEach(async () => {
  while (openServices.length > 0) {
    const svc = openServices.pop();
    if (svc) {
      await svc.close().catch(() => {});
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
});

describe('Tessera Storage — Directory Layout, Library CRUD, Moves & Search', () => {
  it('initializes clean directory layout, seeds Workspace + Welcome Canvas on disk, and cleans stale .tmp files', async () => {
    const { storageRoot, userDataPath } = await createTempEnv();

    // Plant a stale .tmp file before startup to verify cleanup
    const staleTmp = path.join(storageRoot, 'Library', 'stale.12345.tmp');
    await fs.mkdir(path.dirname(staleTmp), { recursive: true });
    await fs.writeFile(staleTmp, 'partial crash output', 'utf8');

    const svc = await openStorage(storageRoot, userDataPath);

    expect(svc.getStorageLocation()).toBe(path.resolve(storageRoot));
    expect(await fileExists(staleTmp)).toBe(false);
    expect(await fileExists(path.join(storageRoot, 'tessera.db'))).toBe(true);
    expect(await fileExists(path.join(storageRoot, 'Library'))).toBe(true);
    expect(await fileExists(path.join(storageRoot, 'Assets'))).toBe(true);
    expect(await fileExists(path.join(storageRoot, 'Backups'))).toBe(true);
    expect(await fileExists(path.join(storageRoot, 'Settings', 'settings.json'))).toBe(true);

    const tree = await svc.library.getTree();
    expect(tree.notebooks).toHaveLength(1);
    expect(tree.notebooks[0].notebook.name).toBe('Workspace');
    expect(tree.notebooks[0].directBoards).toHaveLength(1);
    expect(tree.notebooks[0].directBoards[0].title).toBe('Welcome Canvas');
    expect(tree.totalBoards).toBe(1);

    const welcomeMeta = tree.notebooks[0].directBoards[0];
    const welcomeFile = path.join(storageRoot, welcomeMeta.filePath);
    expect(await fileExists(welcomeFile)).toBe(true);

    const loaded = await svc.board.load(welcomeMeta.id);
    expect(loaded.checksumValid).toBe(true);
    expect(loaded.recoveredFromBackup).toBe(false);
    expect(loaded.document.title).toBe('Welcome Canvas');

    // Restarting on same storage root must NOT re-seed duplicates
    await svc.close();
    const restarted = await openStorage(storageRoot, userDataPath);
    const restartedTree = await restarted.library.getTree();
    expect(restartedTree.notebooks).toHaveLength(1);
    expect(restartedTree.totalBoards).toBe(1);
    expect(restartedTree.notebooks[0].directBoards[0].id).toBe(welcomeMeta.id);
  });

  it('supports notebook CRUD, reordering, and cascading deletion', async () => {
    const { storageRoot, userDataPath } = await createTempEnv();
    const svc = await openStorage(storageRoot, userDataPath);

    const nbA = await svc.library.createNotebook({
      name: 'Systems Design',
      icon: 'cpu',
      accentColor: '#0F766E',
    });
    const nbB = await svc.library.createNotebook({
      name: 'Linear Algebra',
      icon: 'sigma',
      accentColor: '#7C3AED',
    });

    const updatedA = await svc.library.updateNotebook(nbA.id, {
      name: 'Distributed Systems',
      collapsed: true,
      icon: 'network',
      accentColor: '#0284C7',
    });
    expect(updatedA.name).toBe('Distributed Systems');
    expect(updatedA.collapsed).toBe(true);
    expect(updatedA.icon).toBe('network');
    expect(updatedA.accentColor).toBe('#0284C7');

    const treeBefore = await svc.library.getTree();
    const defaultNbId = treeBefore.notebooks[0].notebook.id;
    await svc.library.reorderNotebooks({
      orderedIds: [nbB.id, nbA.id, defaultNbId],
    });

    const treeReordered = await svc.library.getTree();
    expect(treeReordered.notebooks.map((n) => n.notebook.id)).toEqual([
      nbB.id,
      nbA.id,
      defaultNbId,
    ]);

    const sec = await svc.library.createSection({
      notebookId: nbA.id,
      name: 'Consensus',
    });
    const board = await svc.library.createBoard({
      notebookId: nbA.id,
      sectionId: sec.id,
      title: 'Paxos Notes',
    });
    const boardAbsPath = path.join(storageRoot, board.filePath);
    expect(await fileExists(boardAbsPath)).toBe(true);

    await svc.library.deleteNotebook(nbA.id);
    expect(await fileExists(boardAbsPath)).toBe(false);
    expect(await fileExists(path.join(storageRoot, 'Library', nbA.id))).toBe(false);

    const treeAfter = await svc.library.getTree();
    expect(treeAfter.notebooks.some((n) => n.notebook.id === nbA.id)).toBe(false);
  });

  it('supports direct boards, section boards, physical moveBoard, moveSection, and deleteSection modes', async () => {
    const { storageRoot, userDataPath } = await createTempEnv();
    const svc = await openStorage(storageRoot, userDataPath);

    const nb1 = await svc.library.createNotebook({ name: 'Architecture' });
    const nb2 = await svc.library.createNotebook({ name: 'Archive' });

    const sec1 = await svc.library.createSection({
      notebookId: nb1.id,
      name: 'Backend',
      accentColor: '#1D4ED8',
    });
    const sec2 = await svc.library.createSection({
      notebookId: nb1.id,
      name: 'Frontend',
    });

    // Direct board under nb1
    const directBoard = await svc.library.createBoard({
      notebookId: nb1.id,
      title: 'Overview Map',
      presetId: 'engineering',
    });
    expect(directBoard.sectionId).toBeNull();
    expect(directBoard.filePath).toBe(`Library/${nb1.id}/${directBoard.id}.tessera`);
    expect(await fileExists(path.join(storageRoot, directBoard.filePath))).toBe(true);

    // Section board inside sec1
    const secBoard = await svc.library.createBoard({
      notebookId: nb1.id,
      sectionId: sec1.id,
      title: 'Storage Engine',
      presetId: 'dark-blueprint',
    });
    expect(secBoard.sectionId).toBe(sec1.id);
    expect(secBoard.filePath).toBe(
      `Library/${nb1.id}/${sec1.id}/${secBoard.id}.tessera`,
    );
    const oldSecBoardAbs = path.join(storageRoot, secBoard.filePath);
    expect(await fileExists(oldSecBoardAbs)).toBe(true);

    // Move secBoard from sec1 to sec2 -> physically moves file on disk
    const movedToSec2 = await svc.library.moveBoard({
      boardId: secBoard.id,
      targetNotebookId: nb1.id,
      targetSectionId: sec2.id,
      targetSortOrder: 0,
    });
    expect(movedToSec2.sectionId).toBe(sec2.id);
    expect(movedToSec2.filePath).toBe(
      `Library/${nb1.id}/${sec2.id}/${secBoard.id}.tessera`,
    );
    expect(await fileExists(oldSecBoardAbs)).toBe(false);
    expect(await fileExists(path.join(storageRoot, movedToSec2.filePath))).toBe(true);

    // Move directBoard into sec2 and then move entire sec2 to nb2
    await svc.library.moveBoard({
      boardId: directBoard.id,
      targetNotebookId: nb1.id,
      targetSectionId: sec2.id,
    });
    const movedSection = await svc.library.moveSection({
      sectionId: sec2.id,
      targetNotebookId: nb2.id,
    });
    expect(movedSection.notebookId).toBe(nb2.id);

    const treeAfterMoveSec = await svc.library.getTree();
    const nb2Node = treeAfterMoveSec.notebooks.find((n) => n.notebook.id === nb2.id);
    expect(nb2Node?.sections).toHaveLength(1);
    expect(nb2Node?.sections[0].boards).toHaveLength(2);

    for (const b of nb2Node?.sections[0].boards ?? []) {
      expect(b.notebookId).toBe(nb2.id);
      expect(b.filePath).toBe(`Library/${nb2.id}/${sec2.id}/${b.id}.tessera`);
      expect(await fileExists(path.join(storageRoot, b.filePath))).toBe(true);
      const loaded = await svc.board.load(b.id);
      expect(loaded.checksumValid).toBe(true);
    }

    // deleteSection with moveBoardsToNotebook = true promotes boards to direct boards
    await svc.library.deleteSection(sec2.id, true);
    const treePromoted = await svc.library.getTree();
    const nb2Promoted = treePromoted.notebooks.find((n) => n.notebook.id === nb2.id);
    expect(nb2Promoted?.sections).toHaveLength(0);
    expect(nb2Promoted?.directBoards).toHaveLength(2);
    for (const b of nb2Promoted?.directBoards ?? []) {
      expect(b.sectionId).toBeNull();
      expect(b.filePath).toBe(`Library/${nb2.id}/${b.id}.tessera`);
      expect(await fileExists(path.join(storageRoot, b.filePath))).toBe(true);
    }

    // deleteSection with moveBoardsToNotebook = false cascades deletion
    const boardToDelete = await svc.library.createBoard({
      notebookId: nb1.id,
      sectionId: sec1.id,
      title: 'Temporary Scratch',
    });
    const tempAbs = path.join(storageRoot, boardToDelete.filePath);
    expect(await fileExists(tempAbs)).toBe(true);

    await svc.library.deleteSection(sec1.id, false);
    expect(await fileExists(tempAbs)).toBe(false);
    await expect(svc.board.load(boardToDelete.id)).rejects.toThrow(/not found/i);
  });

  it('deep-clones boards on duplicateBoard with fresh UUIDs and remapped internal references', async () => {
    const { storageRoot, userDataPath } = await createTempEnv();
    const svc = await openStorage(storageRoot, userDataPath);

    const nb = await svc.library.createNotebook({ name: 'Diagrams' });
    const srcMeta = await svc.library.createBoard({
      notebookId: nb.id,
      title: 'Service Mesh',
      tags: ['infra', 'mesh'],
    });

    const loadedSrc = await svc.board.load(srcMeta.id);
    const now = new Date().toISOString();

    const node1: DiagramNodeObject = {
      id: 'node-api',
      type: 'node',
      x: 100,
      y: 100,
      width: 180,
      height: 90,
      rotation: 0,
      zIndex: 0,
      locked: false,
      visible: true,
      opacity: 1,
      groupId: 'grp-1',
      containerId: 'cnt-1',
      createdAt: now,
      updatedAt: now,
      nodeKind: 'process',
      title: 'API Gateway',
      body: 'Handles auth and routing',
      headerColor: '#2563EB',
      fill: '#FFFFFF',
      stroke: '#CBD5E1',
      ports: [...DEFAULT_NODE_PORTS],
    };

    const node2: DiagramNodeObject = {
      ...node1,
      id: 'node-db',
      x: 420,
      zIndex: 1,
      nodeKind: 'database',
      title: 'SQLite Store',
      body: 'Local WAL storage',
    };

    const connector: ConnectorObject = {
      id: 'conn-1',
      type: 'connector',
      x: 280,
      y: 145,
      width: 140,
      height: 1,
      rotation: 0,
      zIndex: 2,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: now,
      updatedAt: now,
      connectorStyle: 'elbow',
      source: { objectId: 'node-api', port: 'right', point: { x: 280, y: 145 } },
      target: { objectId: 'node-db', port: 'left', point: { x: 420, y: 145 } },
      startArrow: 'none',
      endArrow: 'filled-arrow',
      stroke: '#334155',
      strokeWidth: 2,
      strokeStyle: 'solid',
      label: { text: 'WAL writes' },
    };

    const container: ContainerObject = {
      id: 'cnt-1',
      type: 'container',
      x: 60,
      y: 60,
      width: 600,
      height: 220,
      rotation: 0,
      zIndex: 3,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: now,
      updatedAt: now,
      title: 'Core Runtime',
      fill: '#F8FAFC',
      stroke: '#94A3B8',
      padding: 20,
      childIds: ['node-api', 'node-db'],
    };

    const group: GroupObject = {
      id: 'grp-1',
      type: 'group',
      x: 100,
      y: 100,
      width: 500,
      height: 90,
      rotation: 0,
      zIndex: 4,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: now,
      updatedAt: now,
      name: 'Data Path',
      childIds: ['node-api', 'node-db'],
    };

    loadedSrc.document.objects = {
      [node1.id]: node1,
      [node2.id]: node2,
      [connector.id]: connector,
      [container.id]: container,
      [group.id]: group,
    };
    loadedSrc.document.objectOrder = [
      node1.id,
      node2.id,
      connector.id,
      container.id,
      group.id,
    ];
    await svc.board.save(loadedSrc.document);

    const dupMeta = await svc.library.duplicateBoard({
      boardId: srcMeta.id,
      newTitle: 'Service Mesh v2',
    });
    expect(dupMeta.id).not.toBe(srcMeta.id);
    expect(dupMeta.title).toBe('Service Mesh v2');
    expect(dupMeta.objectCount).toBe(5);

    const loadedDup = await svc.board.load(dupMeta.id);
    expect(loadedDup.checksumValid).toBe(true);

    const srcIds = new Set(Object.keys(loadedSrc.document.objects));
    const dupObjects = Object.values(loadedDup.document.objects);
    expect(dupObjects).toHaveLength(5);

    // Every cloned object must have a brand-new UUID
    for (const obj of dupObjects) {
      expect(srcIds.has(obj.id)).toBe(false);
    }

    const dupApi = dupObjects.find(
      (o): o is DiagramNodeObject => o.type === 'node' && o.title === 'API Gateway',
    );
    const dupDb = dupObjects.find(
      (o): o is DiagramNodeObject => o.type === 'node' && o.title === 'SQLite Store',
    );
    const dupConn = dupObjects.find(
      (o): o is ConnectorObject => o.type === 'connector',
    );
    const dupContainer = dupObjects.find(
      (o): o is ContainerObject => o.type === 'container',
    );
    const dupGroup = dupObjects.find(
      (o): o is GroupObject => o.type === 'group',
    );

    expect(dupApi && dupDb && dupConn && dupContainer && dupGroup).toBeTruthy();
    expect(dupConn?.source.objectId).toBe(dupApi?.id);
    expect(dupConn?.target.objectId).toBe(dupDb?.id);
    expect(dupContainer?.childIds).toEqual([dupApi?.id, dupDb?.id]);
    expect(dupGroup?.childIds).toEqual([dupApi?.id, dupDb?.id]);
    expect(dupApi?.containerId).toBe(dupContainer?.id);
    expect(dupApi?.groupId).toBe(dupGroup?.id);
  });

  it('tracks favorites, recents, and executes FTS5 + substring search across titles, tags, content, notebooks, and sections', async () => {
    const { storageRoot, userDataPath } = await createTempEnv();
    const svc = await openStorage(storageRoot, userDataPath);

    const nbPhysics = await svc.library.createNotebook({ name: 'Quantum Mechanics' });
    const secThermo = await svc.library.createSection({
      notebookId: nbPhysics.id,
      name: 'Statistical Ensembles',
    });

    const board1 = await svc.library.createBoard({
      notebookId: nbPhysics.id,
      sectionId: secThermo.id,
      title: 'Boltzmann Entropy Derivation',
      tags: ['thermodynamics', 'exam-prep'],
    });
    const board2 = await svc.library.createBoard({
      notebookId: nbPhysics.id,
      title: 'Wavefunction Collapse Sketch',
      tags: ['quantum'],
    });

    // Add rich object content to board1 for full-text content indexing
    const loaded1 = await svc.board.load(board1.id);
    const now = new Date().toISOString();
    const textObj: TextObject = {
      id: 'txt-1',
      type: 'text',
      x: 0,
      y: 0,
      width: 300,
      height: 80,
      rotation: 0,
      zIndex: 0,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: now,
      updatedAt: now,
      content: 'Partition function Z sums over microstates with canonical Hamiltonian',
      fontFamily: 'Inter',
      fontSize: 16,
      fontWeight: 400,
      align: 'left',
      color: '#111827',
      backgroundColor: null,
      padding: 8,
      autoHeight: true,
    };
    const shapeObj: ShapeObject = {
      id: 'shp-1',
      type: 'shape',
      x: 50,
      y: 120,
      width: 140,
      height: 80,
      rotation: 0,
      zIndex: 1,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: now,
      updatedAt: now,
      shapeKind: 'rectangle',
      fill: '#FFFFFF',
      stroke: '#1E293B',
      strokeWidth: 2,
      strokeStyle: 'solid',
      cornerRadius: 6,
      label: { text: 'Phase Space Volume' },
    };
    const imgObj: ImageObject = {
      id: 'img-1',
      type: 'image',
      x: 240,
      y: 120,
      width: 200,
      height: 150,
      rotation: 0,
      zIndex: 2,
      locked: false,
      visible: true,
      opacity: 1,
      createdAt: now,
      updatedAt: now,
      assetId: 'asset-dummy',
      naturalWidth: 200,
      naturalHeight: 150,
      kind: 'image',
      caption: 'Gibbs paradox illustration',
    };
    loaded1.document.objects = {
      [textObj.id]: textObj,
      [shapeObj.id]: shapeObj,
      [imgObj.id]: imgObj,
    };
    loaded1.document.objectOrder = [textObj.id, shapeObj.id, imgObj.id];
    await svc.board.save(loaded1.document);

    // Favorites & recents tracking
    const fav1 = await svc.library.toggleFavorite(board1.id);
    expect(fav1.favorite).toBe(true);
    await new Promise((r) => setTimeout(r, 15));
    await svc.library.recordBoardOpened(board2.id);

    const tree = await svc.library.getTree();
    expect(tree.favorites.some((b) => b.id === board1.id)).toBe(true);
    expect(tree.recentBoards[0].id).toBe(board2.id);

    // Search by title
    const byTitle = await svc.library.search({ query: 'Boltzmann' });
    expect(byTitle[0].board.id).toBe(board1.id);
    expect(byTitle[0].matchField).toBe('title');

    // Search by tag
    const byTag = await svc.library.search({ query: 'exam-prep' });
    expect(byTag[0].board.id).toBe(board1.id);
    expect(byTag[0].matchField).toBe('tag');

    // Search by extracted object text content
    const byContent = await svc.library.search({ query: 'Hamiltonian' });
    expect(byContent).toHaveLength(1);
    expect(byContent[0].board.id).toBe(board1.id);
    expect(byContent[0].matchField).toBe('content');
    expect(byContent[0].snippet).toContain('Hamiltonian');

    // Search by image caption & shape label
    const byCaption = await svc.library.search({ query: 'Gibbs paradox' });
    expect(byCaption[0].board.id).toBe(board1.id);
    expect(byCaption[0].matchField).toBe('content');

    // Search by section name
    const bySection = await svc.library.search({ query: 'Ensembles' });
    expect(bySection[0].board.id).toBe(board1.id);
    expect(bySection[0].matchField).toBe('section');

    // Search by notebook name + filter direct boards only (sectionId: null)
    const directOnly = await svc.library.search({
      query: 'Quantum Mechanics',
      sectionId: null,
    });
    expect(directOnly).toHaveLength(1);
    expect(directOnly[0].board.id).toBe(board2.id);

    // Rename notebook and verify FTS index refreshes automatically
    await svc.library.updateNotebook(nbPhysics.id, { name: 'Theoretical Physics' });
    const byRenamedNb = await svc.library.search({ query: 'Theoretical Physics' });
    expect(byRenamedNb).toHaveLength(2);

    // Update board meta syncs title & tags to disk without breaking checksum
    await svc.library.updateBoardMeta(board2.id, {
      title: 'Schrodinger Equation Notes',
      tags: ['quantum', 'pde'],
    });
    const integrityAfterMeta = await svc.board.verifyIntegrity(board2.id);
    expect(integrityAfterMeta.checksumValid).toBe(true);
    const loaded2 = await svc.board.load(board2.id);
    expect(loaded2.document.title).toBe('Schrodinger Equation Notes');
    expect(loaded2.document.metadata.tags).toEqual(['quantum', 'pde']);

    // Special punctuation / FTS operators must never crash search
    const specialSearch = await svc.library.search({
      query: 'NOT (foo:bar) "unclosed * ^ ---',
    });
    expect(Array.isArray(specialSearch)).toBe(true);
  });

  it('persists per-notebook default board templates across reload, inherits on new boards, isolates per-board overrides, and protects referenced assets', async () => {
    const { storageRoot, userDataPath } = await createTempEnv();
    const svc = await openStorage(storageRoot, userDataPath);

    const engineeringBg = BUILT_IN_BACKGROUND_PRESETS.find(
      (p) => p.id === 'engineering',
    )!.background;
    const customTemplate: BoardBackground = {
      ...engineeringBg,
      type: 'isometric',
      backgroundColor: '#F5F2E9',
      gridColor: '#546E7A',
      gridOpacity: 0.3,
      gridSpacing: 34,
      gridThickness: 1.25,
      majorGridInterval: 4,
      marginGuides: true,
      marginColor: '#B45309',
      marginOffset: -320,
      texture: 'drafting',
      presetId: undefined,
    };

    // 1. Create notebook with explicit custom default template & another via defaultPresetId
    const isoNb = await svc.library.createNotebook({
      name: 'Mechanical CAD',
      icon: 'drafting-compass',
      accentColor: '#0F766E',
      defaultBackground: customTemplate,
    });
    expect(isoNb.defaultBackground).toMatchObject({
      type: 'isometric',
      backgroundColor: '#F5F2E9',
      gridSpacing: 34,
      marginOffset: -320,
      texture: 'drafting',
    });

    const mathNb = await svc.library.createNotebook({
      name: 'Calculus',
      icon: 'sigma',
      defaultPresetId: 'mathematics',
    });
    expect(mathNb.defaultBackground?.type).toBe('graph');
    expect(mathNb.defaultBackground?.presetId).toBe('mathematics');

    // 2. Reload storage service from disk and verify defaultBackground persisted in SQLite
    await svc.close();
    const reloaded = await openStorage(storageRoot, userDataPath);
    const treeAfterReload = await reloaded.library.getTree();
    const reloadedIsoNb = treeAfterReload.notebooks.find(
      (n) => n.notebook.id === isoNb.id,
    )?.notebook;
    expect(reloadedIsoNb?.defaultBackground).toEqual(isoNb.defaultBackground);

    // 3. New direct board and section board automatically inherit notebook's default template
    const sec = await reloaded.library.createSection({
      notebookId: isoNb.id,
      name: 'Assemblies',
    });
    const directBoard = await reloaded.library.createBoard({
      notebookId: isoNb.id,
      title: 'Gearbox Layout',
    });
    const sectionBoard = await reloaded.library.createBoard({
      notebookId: isoNb.id,
      sectionId: sec.id,
      title: 'Shaft Tolerances',
    });

    const loadedDirect = await reloaded.board.load(directBoard.id);
    const loadedSection = await reloaded.board.load(sectionBoard.id);
    expect(loadedDirect.document.background).toEqual(isoNb.defaultBackground);
    expect(loadedSection.document.background).toEqual(isoNb.defaultBackground);

    // 4. Explicit per-board override at creation does NOT alter other boards or notebook default
    const overrideBoard = await reloaded.library.createBoard({
      notebookId: isoNb.id,
      title: 'Quick Dark Sketch',
      presetId: 'dark-blueprint',
    });
    const loadedOverride = await reloaded.board.load(overrideBoard.id);
    expect(loadedOverride.document.background.type).toBe('blueprint');
    expect(loadedOverride.document.background.backgroundColor).toBe('#162130');

    // Also test overriding an existing board's background on save without affecting siblings/notebook default
    const lectureBg = BUILT_IN_BACKGROUND_PRESETS.find(
      (p) => p.id === 'lecture-notes',
    )!.background;
    await reloaded.board.save({
      ...loadedDirect.document,
      background: { ...lectureBg },
    });
    expect((await reloaded.board.load(sectionBoard.id)).document.background).toEqual(
      isoNb.defaultBackground,
    );

    // Subsequent board still inherits isoNb's default template
    const stillInherited = await reloaded.library.createBoard({
      notebookId: isoNb.id,
      title: 'Bracket Sketch',
    });
    expect((await reloaded.board.load(stillInherited.id)).document.background).toEqual(
      isoNb.defaultBackground,
    );

    // 5. Update notebook's default template: existing boards keep their templates; new boards inherit the new default
    const darkBlueprintBg = BUILT_IN_BACKGROUND_PRESETS.find(
      (p) => p.id === 'dark-blueprint',
    )!.background;
    const updatedNb = await reloaded.library.updateNotebook(isoNb.id, {
      defaultBackground: darkBlueprintBg,
    });
    expect(updatedNb.defaultBackground?.type).toBe('blueprint');

    // Existing boards unaffected
    expect((await reloaded.board.load(sectionBoard.id)).document.background.type).toBe(
      'isometric',
    );
    expect((await reloaded.board.load(directBoard.id)).document.background.type).toBe(
      'ruled',
    );

    // New board inherits updated default template
    const afterUpdateBoard = await reloaded.library.createBoard({
      notebookId: isoNb.id,
      title: 'Blueprint Schematic',
    });
    expect(
      (await reloaded.board.load(afterUpdateBoard.id)).document.background,
    ).toMatchObject({
      type: 'blueprint',
      backgroundColor: '#162130',
      presetId: 'dark-blueprint',
    });

    // 6. Notebook default background image asset must be protected from unused-asset cleanup
    const fakePng = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const importedAsset = await reloaded.assets.importFromBuffer({
      data: fakePng,
      fileName: 'grid-paper.png',
      mimeType: 'image/png',
    });
    await reloaded.library.updateNotebook(mathNb.id, {
      defaultBackground: {
        ...engineeringBg,
        type: 'image',
        backgroundImageAssetId: importedAsset.assetId,
        backgroundImageMode: 'tile',
        backgroundImageOpacity: 0.85,
      },
    });
    const cleanup = await reloaded.assets.deleteUnused();
    expect(cleanup.deletedCount).toBe(0);
    expect(await reloaded.assets.readAsBuffer(importedAsset.assetId)).not.toBeNull();
  });

  it('migrates legacy SQLite databases lacking default_background_json and falls back gracefully to app default', async () => {
    const { storageRoot, userDataPath } = await createTempEnv();
    await fs.mkdir(path.join(storageRoot, 'Library', 'legacy-nb'), {
      recursive: true,
    });
    await fs.mkdir(path.join(storageRoot, 'Settings'), { recursive: true });

    // Construct a legacy schema v1 SQLite database WITHOUT the default_background_json column
    const dbPath = path.join(storageRoot, 'tessera.db');
    const legacyDb = new DatabaseSync(dbPath);
    const now = new Date().toISOString();
    legacyDb.exec(`
      CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO schema_meta (key, value) VALUES ('schema_version', '1'), ('seeded', '1');
      CREATE TABLE notebooks (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        icon TEXT NOT NULL DEFAULT 'book',
        accent_color TEXT NOT NULL DEFAULT '#2563EB',
        sort_order INTEGER NOT NULL DEFAULT 0,
        collapsed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO notebooks (id, name, icon, accent_color, sort_order, collapsed, created_at, updated_at)
      VALUES ('legacy-nb', 'Legacy Notes', 'book', '#2563EB', 0, 0, '${now}', '${now}');
    `);
    legacyDb.close();

    // Open with StorageService -> must migrate seamlessly without crashing
    const svc = await openStorage(storageRoot, userDataPath);
    const tree = await svc.library.getTree();
    const legacyNb = tree.notebooks.find((n) => n.notebook.id === 'legacy-nb')?.notebook;
    expect(legacyNb).toBeTruthy();
    expect(legacyNb?.name).toBe('Legacy Notes');
    expect(legacyNb?.defaultBackground).toBeUndefined();

    // Creating a board in the legacy notebook falls back to app settings.defaultBackground
    const appSettings = await svc.settings.get();
    const legacyBoard = await svc.library.createBoard({
      notebookId: 'legacy-nb',
      title: 'Board In Legacy Notebook',
    });
    const loadedLegacyBoard = await svc.board.load(legacyBoard.id);
    expect(loadedLegacyBoard.document.background).toEqual(
      appSettings.defaultBackground,
    );

    // Updating the migrated notebook's default template now persists cleanly
    const mathBg = BUILT_IN_BACKGROUND_PRESETS.find(
      (p) => p.id === 'mathematics',
    )!.background;
    const migratedUpdated = await svc.library.updateNotebook('legacy-nb', {
      defaultBackground: mathBg,
    });
    expect(migratedUpdated.defaultBackground?.type).toBe('graph');

    const newBoardAfterUpdate = await svc.library.createBoard({
      notebookId: 'legacy-nb',
      title: 'Graph Board After Migration',
    });
    expect(
      (await svc.board.load(newBoardAfterUpdate.id)).document.background.type,
    ).toBe('graph');
  });

  it('persists layout_mode for Paper boards in SQLite and migrates legacy boards tables', async () => {
    const { storageRoot, userDataPath } = await createTempEnv();
    await fs.mkdir(path.join(storageRoot, 'Library', 'legacy-paper-nb'), {
      recursive: true,
    });
    await fs.mkdir(path.join(storageRoot, 'Settings'), { recursive: true });

    const dbPath = path.join(storageRoot, 'tessera.db');
    const legacyDb = new DatabaseSync(dbPath);
    const now = new Date().toISOString();
    legacyDb.exec(`
      CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO schema_meta (key, value) VALUES ('schema_version', '1'), ('seeded', '1');
      CREATE TABLE notebooks (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        icon TEXT NOT NULL DEFAULT 'book',
        accent_color TEXT NOT NULL DEFAULT '#2563EB',
        default_background_json TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0,
        collapsed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE boards (
        id TEXT PRIMARY KEY,
        notebook_id TEXT NOT NULL REFERENCES notebooks(id) ON DELETE CASCADE,
        section_id TEXT,
        title TEXT NOT NULL,
        file_path TEXT NOT NULL,
        favorite INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        background_type TEXT NOT NULL DEFAULT 'dotted',
        background_color TEXT NOT NULL DEFAULT '#F7F7F5',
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
      INSERT INTO notebooks (id, name, icon, accent_color, sort_order, collapsed, created_at, updated_at)
      VALUES ('legacy-paper-nb', 'Notes', 'book', '#2563EB', 0, 0, '${now}', '${now}');
      INSERT INTO boards (id, notebook_id, title, file_path, created_at, updated_at)
      VALUES ('legacy-b1', 'legacy-paper-nb', 'Old Infinite', 'Library/legacy-paper-nb/legacy-b1.tessera', '${now}', '${now}');
    `);
    legacyDb.close();

    const svc = await openStorage(storageRoot, userDataPath);
    const tree1 = await svc.library.getTree();
    const oldMeta = tree1.notebooks[0].directBoards.find((b) => b.id === 'legacy-b1');
    expect(oldMeta?.layoutMode).toBe('infinite');

    const paperMeta = await svc.library.createBoard({
      notebookId: 'legacy-paper-nb',
      title: 'Calculus Sheet',
      layoutMode: 'paper',
      paper: { size: 'a4', pageCount: 2 },
    });
    expect(paperMeta.layoutMode).toBe('paper');

    await svc.close();
    const reopened = await openStorage(storageRoot, userDataPath);
    const tree2 = await reopened.library.getTree();
    const reloadedPaper = tree2.notebooks[0].directBoards.find((b) => b.id === paperMeta.id);
    expect(reloadedPaper?.layoutMode).toBe('paper');

    const loadedDoc = await reopened.board.load(paperMeta.id);
    expect(loadedDoc.checksumValid).toBe(true);
    expect(loadedDoc.document.background.layoutMode).toBe('paper');
    expect(loadedDoc.document.background.paper?.size).toBe('a4');
    expect(loadedDoc.document.background.paper?.pageCount).toBe(2);
  });

  it('persists separate default_background_json and default_paper_background_json per notebook, protects paper template assets, and migrates legacy DBs', async () => {
    const { storageRoot, userDataPath } = await createTempEnv();
    await fs.mkdir(path.join(storageRoot, 'Library', 'legacy-sep-nb'), {
      recursive: true,
    });
    await fs.mkdir(path.join(storageRoot, 'Settings'), { recursive: true });

    const dbPath = path.join(storageRoot, 'tessera.db');
    const legacyDb = new DatabaseSync(dbPath);
    const now = new Date().toISOString();
    legacyDb.exec(`
      CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO schema_meta (key, value) VALUES ('schema_version', '1'), ('seeded', '1');
      CREATE TABLE notebooks (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        icon TEXT NOT NULL DEFAULT 'book',
        accent_color TEXT NOT NULL DEFAULT '#2563EB',
        default_background_json TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0,
        collapsed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO notebooks (id, name, icon, accent_color, sort_order, collapsed, created_at, updated_at)
      VALUES ('legacy-sep-nb', 'Legacy', 'book', '#2563EB', 0, 0, '${now}', '${now}');
    `);
    legacyDb.close();

    const svc = await openStorage(storageRoot, userDataPath);
    const settings = await svc.settings.get();
    const tree1 = await svc.library.getTree();
    const legacyNb = tree1.notebooks.find((n) => n.notebook.id === 'legacy-sep-nb')?.notebook;
    expect(legacyNb?.defaultPaperBackground).toBeUndefined();

    // Legacy notebook falls back to app settings.defaultPaperBackground for new papers
    const fallbackPaper = await svc.library.createBoard({
      notebookId: 'legacy-sep-nb',
      title: 'Fallback Paper',
      layoutMode: 'paper',
    });
    expect((await svc.board.load(fallbackPaper.id)).document.background).toMatchObject({
      layoutMode: 'paper',
      type: settings.defaultPaperBackground.type,
    });

    // Create notebook with distinct board & paper templates
    const blueprint = BUILT_IN_BACKGROUND_PRESETS.find((p) => p.id === 'dark-blueprint')!.background;
    const engineering = BUILT_IN_BACKGROUND_PRESETS.find((p) => p.id === 'engineering')!.background;
    const nb = await svc.library.createNotebook({
      name: 'Separate Templates NB',
      defaultBackground: blueprint,
      defaultPaperBackground: {
        ...engineering,
        layoutMode: 'paper',
        paper: {
          size: 'letter',
          orientation: 'landscape',
          width: 1056,
          height: 816,
          margins: { top: 44, right: 36, bottom: 44, left: 52 },
          pageCount: 4, // must normalize to 1 when stored as a template
          pageGap: 40,
        },
      },
    });
    expect(nb.defaultBackground?.type).toBe('blueprint');
    expect(nb.defaultPaperBackground?.layoutMode).toBe('paper');
    expect(nb.defaultPaperBackground?.paper?.pageCount).toBe(1);

    await svc.close();
    const reopened = await openStorage(storageRoot, userDataPath);
    const reloadedNb = (await reopened.library.getTree()).notebooks.find(
      (n) => n.notebook.id === nb.id,
    )?.notebook;
    expect(reloadedNb?.defaultBackground?.type).toBe('blueprint');
    expect(reloadedNb?.defaultPaperBackground?.type).toBe('engineering');
    expect(reloadedNb?.defaultPaperBackground?.paper?.size).toBe('letter');
    expect(reloadedNb?.defaultPaperBackground?.paper?.orientation).toBe('landscape');
    expect(reloadedNb?.defaultPaperBackground?.paper?.pageCount).toBe(1);

    const newBoard = await reopened.library.createBoard({
      notebookId: nb.id,
      title: 'Infinite Board',
      layoutMode: 'infinite',
    });
    const newPaper = await reopened.library.createBoard({
      notebookId: nb.id,
      title: 'Fixed Paper',
      layoutMode: 'paper',
    });
    expect((await reopened.board.load(newBoard.id)).document.background.type).toBe('blueprint');
    expect((await reopened.board.load(newBoard.id)).document.background.layoutMode).toBeUndefined();
    expect((await reopened.board.load(newPaper.id)).document.background).toMatchObject({
      layoutMode: 'paper',
      type: 'engineering',
      paper: { size: 'letter', orientation: 'landscape', pageCount: 1 },
    });

    // Protect background image assets referenced only by defaultPaperBackground
    const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const asset = await reopened.assets.importFromBuffer({
      data: fakePng,
      fileName: 'paper-bg.png',
      mimeType: 'image/png',
    });
    await reopened.library.updateNotebook(nb.id, {
      defaultPaperBackground: {
        ...engineering,
        type: 'image',
        layoutMode: 'paper',
        backgroundImageAssetId: asset.assetId,
        backgroundImageMode: 'contain',
        backgroundImageOpacity: 0.9,
      },
    });
    const cleanup = await reopened.assets.deleteUnused();
    expect(cleanup.deletedCount).toBe(0);
    expect(await reopened.assets.readAsBuffer(asset.assetId)).not.toBeNull();
  });
});
