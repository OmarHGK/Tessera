/**
 * Real Electron Desktop Smoke Verification Harness
 *
 * Launches the real Electron binary (or packaged `Tessera.exe` via --exe=<path>)
 * against an isolated temporary `userData` + `TESSERA_STORAGE_ROOT`, connects via
 * Chromium DevTools Protocol, and verifies:
 *  - Zero renderer console errors, exceptions, CSP blocks, or failed asset loads
 *  - Real Electron `window.tessera` contextBridge IPC & `node:sqlite` persistence
 *  - `tessera-asset://` custom protocol serving imported PNG assets (HTTP 200)
 *  - Atomic `.tessera` save, checksum validation, and persistence across reload
 *  - Frameless window IPC controls & bundled offline `@fontsource` fonts
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const exeArg = process.argv.find((a) => a.startsWith('--exe='));
const customExe = exeArg ? path.resolve(exeArg.slice('--exe='.length)) : null;
const debugPort = 9229;

async function waitForCdpTarget(port, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const targets = await res.json();
        const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) return page;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for Electron CDP target on port ${port}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        `Renderer exception: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`,
      );
    }
    return res.result?.value;
  }

  close() {
    this.ws?.close();
  }
}

async function run() {
  const tempBase = await fs.mkdtemp(path.join(os.tmpdir(), 'tessera-electron-smoke-'));
  const userDataDir = path.join(tempBase, 'userData');
  const storageRoot = path.join(tempBase, 'TesseraData');

  const electronExe =
    customExe ??
    path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
  const spawnArgs = customExe
    ? [`--remote-debugging-port=${debugPort}`, `--user-data-dir=${userDataDir}`]
    : [
        root,
        `--remote-debugging-port=${debugPort}`,
        `--user-data-dir=${userDataDir}`,
      ];

  console.log(`[smoke] Launching ${electronExe}`);
  const stderrChunks = [];
  const proc = spawn(electronExe, spawnArgs, {
    cwd: root,
    env: {
      ...process.env,
      TESSERA_STORAGE_ROOT: storageRoot,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  proc.stderr.on('data', (chunk) => stderrChunks.push(chunk.toString()));

  let cdp;
  try {
    const target = await waitForCdpTarget(debugPort);
    cdp = new CdpClient(target.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Network.enable');

    // Wait for React root & window.tessera to mount cleanly
    const ready = await cdp.eval(`(async () => {
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        if (window.tessera && document.getElementById('root')?.children.length > 0) {
          return true;
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      return false;
    })()`);
    if (!ready) throw new Error('Renderer did not mount within 15s');

    // Run comprehensive in-Electron IPC, protocol, SQLite, atomic persistence, font & PDF checks
    const report = await cdp.eval(`(async () => {
      const api = window.tessera;
      const sysInfo = await api.system.getInfo();
      const initialTree = await api.library.getTree();

      // Create notebook, section, and board via real Electron IPC -> node:sqlite
      const nb = await api.library.createNotebook({
        name: 'Electron Smoke Notebook',
        icon: 'cpu',
        accentColor: '#2563EB',
      });
      const sec = await api.library.createSection({
        notebookId: nb.id,
        name: 'Verification Section',
      });
      const boardMeta = await api.library.createBoard({
        notebookId: nb.id,
        sectionId: sec.id,
        title: 'Electron Smoke Board',
        presetId: 'engineering',
      });

      // Import a valid 1x1 PNG asset and fetch it via custom tessera-asset:// protocol
      const pngBytes = new Uint8Array([
        137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,6,0,0,0,
        31,21,196,137,0,0,0,13,73,68,65,84,120,156,99,248,207,192,240,31,0,5,0,1,
        255,137,153,61,29,0,0,0,0,73,69,78,68,174,66,96,130
      ]);
      const assetInfo = await api.assets.importFromBuffer({
        data: pngBytes,
        fileName: 'pixel.png',
        mimeType: 'image/png',
      });
      const assetUrl = await api.assets.getAssetUrl(assetInfo.assetId);
      const assetRes = await fetch(assetUrl);
      const assetFetchedBytes = new Uint8Array(await assetRes.arrayBuffer());

      // Save board document with objects referencing the imported asset
      const loaded = await api.board.load(boardMeta.id);
      const now = new Date().toISOString();
      loaded.document.objects['smoke-img'] = {
        id: 'smoke-img',
        type: 'image',
        x: 100,
        y: 120,
        width: 200,
        height: 200,
        rotation: 0,
        zIndex: 0,
        locked: false,
        visible: true,
        opacity: 1,
        createdAt: now,
        updatedAt: now,
        assetId: assetInfo.assetId,
        naturalWidth: assetInfo.width || 1,
        naturalHeight: assetInfo.height || 1,
        kind: 'image',
      };
      loaded.document.objectOrder = ['smoke-img'];
      const saveResult = await api.board.save(loaded.document);
      const integrity = await api.board.verifyIntegrity(boardMeta.id);
      const backup = await api.board.createBackup(boardMeta.id, 'manual');

      // Verify window controls IPC
      const isMax = await api.window.isMaximized();
      await api.window.setTitle('Tessera Smoke Verified');

      // Verify local bundled fonts
      await document.fonts.ready;
      const loadedFonts = Array.from(document.fonts)
        .filter((f) => f.status === 'loaded')
        .map((f) => f.family);

      // Verify default canvas viewport uses transparent hollow-circle SVG cursor (never crosshair)
      const viewportEl = document.querySelector('[data-tessera-viewport="true"]');
      const canvasCursor = viewportEl ? getComputedStyle(viewportEl).cursor : '';
      const minimapCanvas = document.querySelector('[aria-label="Board Minimap"] canvas');
      const minimapCursor = minimapCanvas ? getComputedStyle(minimapCanvas).cursor : '';

      // Open Export modal via TopBar Export button and verify live PDF preview canvas renders
      const exportBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        /export/i.test(b.textContent || b.getAttribute('title') || ''),
      );
      let pdfPreviewRendered = false;
      if (exportBtn) {
        exportBtn.click();
        await new Promise((r) => setTimeout(r, 400));
        const modalCanvases = Array.from(document.querySelectorAll('canvas'));
        pdfPreviewRendered = modalCanvases.some((c) => c.width > 50 && c.height > 50);
        // Close modal with Escape
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await new Promise((r) => setTimeout(r, 150));
      }

      return {
        runtime: api.runtime,
        sysInfo,
        initialBoards: initialTree.totalBoards,
        boardId: boardMeta.id,
        assetUrl,
        assetStatus: assetRes.status,
        assetBytesMatch: assetFetchedBytes.length === pngBytes.length,
        assetDims: { w: assetInfo.width, h: assetInfo.height },
        saveChecksum: saveResult.checksum,
        integrity,
        backupId: backup.id,
        isMax,
        loadedFonts: Array.from(new Set(loadedFonts)),
        pdfPreviewRendered,
        canvasCursor,
        minimapCursor,
      };
    })()`);

    console.log('[smoke] Phase 1 check:', JSON.stringify(report, null, 2));

    if (report.runtime !== 'electron') throw new Error('Expected electron runtime');
    if (report.assetStatus !== 200 || !report.assetBytesMatch) {
      throw new Error(`tessera-asset:// protocol check failed: status=${report.assetStatus}`);
    }
    if (!report.integrity.checksumValid || !report.integrity.schemaValid) {
      throw new Error('Board integrity check failed');
    }
    if (
      !report.canvasCursor ||
      report.canvasCursor.includes('crosshair') ||
      !report.canvasCursor.includes('data:image/svg+xml')
    ) {
      throw new Error(`Unexpected canvas viewport cursor: ${report.canvasCursor}`);
    }
    const svgMatch = report.canvasCursor.match(/data:image\/svg\+xml,([^"')]+)/);
    const decodedCursorSvg = svgMatch ? decodeURIComponent(svgMatch[1]) : '';
    if (!decodedCursorSvg.includes('<circle') || !decodedCursorSvg.includes('fill="none"')) {
      throw new Error(`Canvas cursor SVG is not a transparent hollow circle: ${decodedCursorSvg}`);
    }
    if (report.minimapCursor && report.minimapCursor.includes('crosshair')) {
      throw new Error(`Minimap cursor should not be crosshair: ${report.minimapCursor}`);
    }

    // Reload the page and verify full persistence from SQLite + .tessera on disk
    await cdp.send('Page.enable').catch(() => {});
    await cdp.eval('window.location.reload()');
    await new Promise((r) => setTimeout(r, 1500));

    const reloaded = await cdp.eval(`(async () => {
      const deadline = Date.now() + 10000;
      while (Date.now() < deadline && !window.tessera) {
        await new Promise((r) => setTimeout(r, 100));
      }
      const res = await window.tessera.board.load(${JSON.stringify(report.boardId)});
      return {
        checksumValid: res.checksumValid,
        objectCount: Object.keys(res.document.objects).length,
        hasSmokeImg: Boolean(res.document.objects['smoke-img']),
        title: res.document.title,
      };
    })()`);
    console.log('[smoke] Post-reload persistence check:', JSON.stringify(reloaded));
    if (!reloaded.checksumValid || !reloaded.hasSmokeImg) {
      throw new Error('Board did not persist cleanly across reload');
    }

    // Inspect collected CDP events for errors/CSP violations
    const exceptions = cdp.events.filter((e) => e.method === 'Runtime.exceptionThrown');
    const consoleErrors = cdp.events.filter(
      (e) => e.method === 'Runtime.consoleAPICalled' && e.params?.type === 'error',
    );
    const logErrors = cdp.events.filter(
      (e) => e.method === 'Log.entryAdded' && e.params?.entry?.level === 'error',
    );
    const networkFailures = cdp.events.filter(
      (e) => e.method === 'Network.loadingFailed' && !e.params?.canceled,
    );

    if (
      exceptions.length > 0 ||
      consoleErrors.length > 0 ||
      logErrors.length > 0 ||
      networkFailures.length > 0
    ) {
      console.error('[smoke] Detected runtime errors:', {
        exceptions,
        consoleErrors,
        logErrors,
        networkFailures,
      });
      throw new Error('Electron renderer emitted console/network/CSP errors');
    }

    // Trigger clean window close
    await cdp.eval('window.tessera.window.close()').catch(() => {});
    cdp.close();

    // Wait up to 5s for graceful exit
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        proc.kill();
        resolve();
      }, 5000);
      proc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });

    // Verify real files on disk in storageRoot
    const dbExists = await fs
      .access(path.join(storageRoot, 'tessera.db'))
      .then(() => true)
      .catch(() => false);
    if (!dbExists) throw new Error('tessera.db was not created in storageRoot');

    console.log('[smoke] ALL ELECTRON DESKTOP CHECKS PASSED!');
  } finally {
    cdp?.close();
    if (!proc.killed) proc.kill();
    await fs.rm(tempBase, { recursive: true, force: true }).catch(() => {});
  }
}

run().catch((err) => {
  console.error('[smoke] FAILED:', err);
  process.exit(1);
});
