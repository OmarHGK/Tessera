# Tessera Architecture & Phase 2 Ownership Guide

> **"Think without boundaries."**
> Local-first, infinite-canvas Windows desktop visual workspace unifying Windows Ink handwriting, structured technical diagramming, customizable paper/grid surfaces, notebook/section/board library management, and true vector exports.

---

## 1. Locked Technical Stack

Informed by local Windows environment inspection and [`docs/ENGINE_EVALUATION.md`](./ENGINE_EVALUATION.md), Tessera locks the following permissive-licensed (MIT / Apache-2.0 / ISC / SIL OFL-1.1), zero-toolchain-blocker stack:

| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| **Desktop Shell** | **Electron (`^45.8.2`)** + **`electron-builder` (`^26.18.0`)** | Native Chromium 148+ Windows Ink (`pressure`, `tiltX/Y`, `getCoalescedPoints`, `desynchronized: true` 2D canvas), bundled Node 24, NSIS installer + portable `.exe` on Windows without Rust/MSVC blockers. |
| **Frontend Runtime** | **Vite 6** (`base: './'`) + **React 19** + **TypeScript 5.8** (`strict: true`) + **Tailwind CSS v4** + **Zustand 5** | Instant HMR, deterministic offline `file://` asset loading, crisp token-driven UI, zero unnecessary runtime bloat. |
| **Canvas Engine** | **Original 3-Layer HTML5 Canvas 2D Engine** + **`rbush` (`^4.0.1`)** | 100% ownership of `.tessera` Schema v1, 7 physical pen models, 60–120 FPS viewport-culled rendering at 10k+ strokes, zero copyleft/watermark constraints. |
| **Local Storage** | **Node built-in `node:sqlite` (`DatabaseSync`)** in Electron Main + **Atomic `.tessera` JSON files** | Native SQLite speed + WAL mode in both Electron Main (Node 24) and Vitest (Node 26) with zero native C++ rebuilds or ABI mismatches. |
| **Vector Export** | **`pdf-lib` (`^1.17.1`)** + **`@pdf-lib/fontkit` (`^1.1.1`)** + **Custom SVG Serializer** | Runs identically in Renderer and headless Node/Vitest; supports fit-to-page, exact multi-page tiling (`q/re/W/n/cm/Q`), and offline `.woff`/`.ttf` font embedding. |
| **PDF Import** | **`pdfjs-dist` (`^6.5.438`)** (local Vite `?url` worker) | 100% offline page rasterization into local PNG/WebP assets stored under `Tessera/Assets/`. |
| **Icons & Fonts** | **`lucide-react`**, **`@fontsource/inter`**, **`@fontsource/jetbrains-mono`** | Minimalist technical visual language, locally bundled for 100% offline execution. |

### Critical Packaging & Build Rules
- **`pnpm-workspace.yaml` (`nodeLinker: hoisted` & `allowBuilds`)** is committed at the root so `pnpm` v12 produces a flat `node_modules` tree compatible with `electron-builder` ASAR packing and allows `esbuild` / `electron` builds cleanly.
- **`scripts/build-electron.mjs`** bundles `electron/main.ts` → `dist-electron/main.cjs` and `electron/preload.ts` → `dist-electron/preload.cjs` as CommonJS with `external: ['electron', 'node:sqlite']`.
- **`vite.config.ts`** uses `base: './'` for packaged `file://` resolution.

---

## 2. Phase 2 Directory Ownership Boundaries (Zero Collisions)

Phase 2 parallel workers operate strictly within their assigned directories and build exclusively against the read-only contracts established in Phase 1.

| Owner | Writable Directories & Files | Read-Only Dependencies | Integration Contract |
| :--- | :--- | :--- | :--- |
| **Phase 1 Contracts** *(Frozen)* | `src/types/*`, `src/styles/*`, `src/services/*`, `src/utils/documentFactory.ts`, `electron/main.ts`, `electron/preload.ts`, `electron/types.ts`, root configs | — | Do **not** modify during Phase 2 without coordinator sign-off. |
| **`storage`** | `electron/storage/*`, `tests/storage/*` | `electron/types.ts`, `src/types/*`, `src/utils/documentFactory.ts` | Must export `createStorageService(options: StorageServiceInitOptions): Promise<StorageService>` from `electron/storage/index.ts`. |
| **`canvas-engine`** | `src/engine/*`, `tests/engine/*` | `src/types/*`, `src/styles/tokens.css`, `src/utils/documentFactory.ts` | Exports pure TS engine + React `<CanvasViewport />` component and imperative `CanvasController` from `src/engine/index.ts`. |
| **`export-import`** | `src/export/*`, `tests/export/*` | `src/types/*`, `src/services/tesseraClient.ts`, `src/engine/*` *(optional stroke/path helpers)* | Exports PDF/PNG/SVG/Batch exporters, `computePdfPreviewInfo`, and Image/PDF importers from `src/export/index.ts`. |
| **`workspace-ui`** | `src/App.tsx`, `src/store/*`, `src/components/*`, `tests/ui/*` | `src/types/*`, `src/styles/*`, `src/services/*`, `src/engine/index.ts`, `src/export/index.ts` | Composes the full desktop workspace around `getTesseraAPI()`, `src/engine`, and `src/export`. |

---

## 3. Data Flow & Process Architecture

```
┌────────────────────────────────────────────────────────────────────────────┐
│ Electron Renderer Process (React 19 + Zustand + 3-Layer Canvas 2D)         │
│                                                                            │
│  workspace-ui (src/components/*, src/store/*)                              │
│     │                     │                         │                      │
│     ▼                     ▼                         ▼                      │
│  canvas-engine         export-import          getTesseraAPI()              │
│  (src/engine/*)        (src/export/*)         (window.tessera / browser)   │
│  - 60-120fps render    - pdf-lib vector PDF   - Library CRUD & Search      │
│  - Windows Ink input   - PNG / SVG / Batch    - Board Load / Save / Backup │
│  - RBush spatial idx   - pdfjs-dist import    - Assets / Settings / Dialogs│
│  - Undo/Redo commands                               │                      │
└─────────────────────────────────────────────────────┼──────────────────────┘
                                                      │ Typed IPC (`IPC_CHANNELS`)
                                                      │ via `contextBridge` preload
┌─────────────────────────────────────────────────────┼──────────────────────┐
│ Electron Main Process (electron/main.ts)                                   │
│                                                                            │
│  - BrowserWindow (frameless, contextIsolation: true, sandbox: true)        │
│  - Custom protocol `tessera-asset://<assetId>` (zero-copy local streaming) │
│  - Native OS File Dialogs, Atomic Export Writer, Explorer Reveal           │
│                               │                                            │
│                               ▼                                            │
│  StorageService (electron/storage/index.ts)                                │
│  - node:sqlite (`DatabaseSync`, WAL mode): Notebooks, Sections, Boards,    │
│    Favorites, Recents, Full-Text Search, Backups & Assets metadata         │
│  - Atomic FS Persistence: `.tmp` → `fsync` → `rename` for `.tessera` files │
│  - SHA-256 checksum verification + automatic backup recovery on corruption │
└────────────────────────────────────────────────────────────────────────────┘
```

### Browser / Playwright Fallback
When running outside Electron (`pnpm dev:web`, Vitest, or Playwright browser tests), `getTesseraAPI()` (`src/services/tesseraClient.ts`) automatically instantiates `createBrowserTesseraAPI()` (`src/services/browserBridge.ts`) and mounts it on `window.tessera`. All UI flows, canvas editing, and exports work identically without desktop stubs.

---

## 4. Document Model (Schema v1) & Coordinate System

Defined in [`src/types/document.ts`](../src/types/document.ts):

- **World Space:** Right-handed 2D logical CSS pixels at zoom `1.0` (`+X` right, `+Y` down).
- **Camera (`{ x, y, zoom }`):** `(x, y)` is the **world coordinate anchored at the center of the viewport**. Resizing windows or collapsing sidebars never causes visual jumps:
  ```
  screenX = (worldX - camera.x) * camera.zoom + viewportWidth / 2
  screenY = (worldY - camera.y) * camera.zoom + viewportHeight / 2
  ```
- **Coordinate Space Rules for Objects:**
  - Every `CanvasObject` stores its unrotated world bounding box `(x, y, width, height)` and center-anchored `rotation` (radians).
  - **`ink` (`points`)** and **`line` / `arrow` (`startPoint`, `endPoint`, `controlPoint`)** store points in **local coordinates relative to `(x, y)`**, making O(1) drag-translation instant without rewriting point arrays.
  - **`connector` (`source.point`, `target.point`, `waypoints`)** store coordinates in **world space** (and keep `rotation === 0`) so connectors dynamically re-route when bound objects move.
- **Unified 10-Type Object Union:** `ink`, `text`, `shape`, `line`, `arrow`, `node`, `connector`, `image`, `container`, `group`.
- **Theme Independence:** App Light/Dark themes (`[data-theme='light'|'dark']` in `src/styles/tokens.css`) style ONLY workspace chrome. Board backgrounds (`BoardBackground` + 6 built-in `BUILT_IN_BACKGROUND_PRESETS` + user custom presets) are per-board document properties rendered inside the canvas viewport.

---

## 5. Three-Layer Canvas Rendering & Windows Ink Architecture

Implemented in `src/engine/*` (pure TypeScript core + thin React `<CanvasViewport />` wrapper):

1. **Layer 1 — Background Canvas:** Renders `BoardBackground` (`blank`, `ruled`, `narrow-ruled`, `graph`, `dotted`, `isometric`, `hexagonal`, `engineering`, `blueprint`, `image`), adaptive zoom-scaled grid subdivisions, margin guides, and subtle procedural paper grain. Redraws **only** when camera or background settings change.
2. **Layer 2 — Static Scene Canvas:** Uses an **`rbush` R-tree** indexing every object's world AABB for O(log n) viewport culling, pointer hit-testing, marquee/lasso selection, and stroke-eraser queries. Renders visible objects bottom-to-top following `objectOrder` and layer visibility/opacity.
3. **Layer 3 — Live-Ink & Interactive Overlay Canvas:** Uses `getContext('2d', { desynchronized: true })` to bypass compositor frame buffering during Windows Ink drawing. Captures `e.getCoalescedPoints?.() ?? [e]` on `pointermove` (`touch-action: none`) for 120–240Hz styluses. Renders active in-progress strokes, selection boxes, rotation/resize handles, smart alignment guides, port highlight anchors, and eraser trails without triggering Layer 1/2 redraws.
4. **7 Distinct Pen Models (`src/engine/strokes/`):**
   - `ballpoint` — crisp isotropic nib, tight pressure response, subtle taper.
   - `fountain` — anisotropic elliptical calligraphic nib modulated by `nibAngle` + `tiltX`/`tiltY`, strong thin-up / thick-down contrast.
   - `pencil` — tilt-responsive graphite shading clipped to a cached procedural paper-grain `CanvasPattern`.
   - `mechanical-pencil` — constant fine technical drafting width with subtle graphite pressure opacity.
   - `marker` — semi-opaque chisel felt-tip filled as a single closed polygon per stroke (no self-darkening overlaps).
   - `highlighter` — wide translucent flat chisel rendered as a single closed polygon with `multiply` blending on light backgrounds.
   - `brush` — expressive high-dynamic-range pressure + velocity + tilt tapered spline ribbon.

---

## 6. Local-First Storage Layout & Reliability

Managed by `electron/storage/*` under the user-configured storage root (default: `%USERPROFILE%\Documents\Tessera`, bootstrap pointer stored in Electron `userData/bootstrap.json`):

```text
Tessera/
├── tessera.db                # node:sqlite (DatabaseSync, PRAGMA journal_mode = WAL)
│                             # Tables: notebooks, sections, boards, board_fts, assets, backups
├── Library/
│   └── <notebook-slug-or-id>/
│       ├── <board-id>.tessera        # Direct board under notebook (Schema v1 JSON)
│       └── <section-slug-or-id>/
│           └── <board-id>.tessera    # Board inside section
├── Assets/
│   └── <asset-id>.<ext>              # Local images, pasted screenshots, rasterized PDF pages, source PDFs
├── Backups/
│   └── <board-id>/
│       └── <timestamp>-<reason>.tessera  # Rolling checksummed backups (configurable retention)
└── Settings/
    └── settings.json                 # Persistent AppSettings (Schema v1 JSON)
```

### Atomic Persistence & Corruption Recovery Protocol
1. **Atomic Save:** Serialize `BoardDocument` → compute SHA-256 hex digest (`metadata.checksum`) → write to `<target>.<pid>.<ts>.tmp` → `fileHandle.sync()` (`fsync`) → atomic `fs.rename(tmp, target)` → update `boards` & `board_fts` rows inside a SQLite transaction.
2. **Load & Auto-Recovery:** Read `.tessera` file → parse JSON → validate `schemaVersion === 1` → verify SHA-256 checksum against SQLite metadata. If corrupt or unreadable, automatically copy the corrupt file to `Backups/<boardId>/corrupt-<ts>.tessera`, locate the newest valid backup in `Backups/<boardId>/`, restore it, and return `{ recoveredFromBackup: true, recoveryMessage }`.
3. **Storage Relocation:** Changing `storageLocation` in Settings copies/verifies the entire directory tree to the new folder, updates `bootstrap.json`, re-opens SQLite at the new location, and keeps old files intact until verification succeeds.

---

## 7. Command History (Undo / Redo) Design

Implemented inside `src/engine/history/` so every canvas mutation is deterministic, reversible, and debounced cleanly into autosave:

- **Command Interface:**
  ```ts
  export interface CanvasCommand {
    readonly id: string;
    readonly label: string;
    readonly timestamp: number;
    execute(doc: BoardDocument): BoardDocument;
    undo(doc: BoardDocument): BoardDocument;
    canMerge?(next: CanvasCommand): boolean;
    merge?(next: CanvasCommand): CanvasCommand;
  }
  ```
- **Transaction Coalescing:** Continuous interactions (dragging objects, resizing/rotating handles, typing in a text block, dragging a slider in the Inspector) emit live preview updates and commit **one** grouped `BatchCommand` on pointer-up / blur.
- **Connector Synchronization:** Moving or deleting an object bound to one or more `ConnectorObject`s bundles the connector endpoint/routing updates inside the same `BatchCommand`, so Undo/Redo restores both objects and live connections atomically.
- **Autosave Hook:** Every committed command marks the active board dirty and schedules a debounced save (default `1200ms`, flushed immediately on board switch, `Ctrl+S`, or window close).

---

## 8. Export & Import Architecture

Implemented in `src/export/*`:

- **Shared Vector Projection Layer:** Converts `BoardDocument` objects (ink outline polygons, Bezier curves, geometric shapes, diagram nodes, routed connectors, arrowheads, text labels, embedded images, and background grids/margins) into a neutral vector IR consumed by both the **SVG Serializer** and **`pdf-lib` PDF Writer**.
- **PDF Pagination & Live Preview (`computePdfPreviewInfo`):** Pure math computing `pageWidthMm`, `pageHeightMm`, `resolvedOrientation`, `columns`, `rows`, and world-space `pageRects: Bounds[]` for both `fit-to-page` and `tile-pages` modes across `A4`, `A3`, `Letter`, `Legal`, and custom mm sizes. Used both to draw live dashed page-grid previews in the Export dialog and to drive `pdf-lib` clipping/transform operators.
- **Offline Font Embedding:** Embeds bundled `.woff` files from `@fontsource/inter` and `@fontsource/jetbrains-mono` via `@pdf-lib/fontkit` (avoiding `.woff2`, which `fontkit` v1.1.1 does not parse).
- **PDF Page Import:** Uses `pdfjs-dist` with local Vite `?url` worker bundling (`pdfjs-dist/build/pdf.worker.min.mjs?url`) to render selected pages into crisp local PNG assets via `window.tessera.assets.importFromBuffer(...)`, inserting `ImageObject`s (`kind: 'pdf-page'`) arranged vertically, horizontally, or in a grid.
