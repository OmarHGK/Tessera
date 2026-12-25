# Tessera

**Think without boundaries.**

Tessera is a local-first, infinite-canvas Windows desktop visual workspace uniting Windows Ink handwriting, structured technical diagramming, customizable paper & drafting surfaces, notebook/section/board organization, and true vector exports — with zero cloud lock-in and 100% offline execution.

---

## Key Features

### Infinite Canvas & Windows Ink Engine (`src/engine/`)
- **Three-layer HTML5 Canvas 2D renderer:**
  1. **Background layer** — zoom-adaptive procedural rendering for all 10 surface types (`blank`, `ruled`, `narrow-ruled`, `graph`, `dotted`, `isometric`, `hexagonal`, `engineering`, `blueprint`, `image`), margin guides, and subtle paper grain textures.
  2. **Static scene layer** — `rbush` R-tree spatial index for O(log n) viewport culling, hit-testing, marquee/lasso selection, and stroke erasing across 10,000+ strokes.
  3. **Live-ink & interactive overlay** — `{ desynchronized: true }` 2D context capturing `PointerEvent.getCoalescedPoints()` (`pressure`, `tiltX`, `tiltY`, `timestamp`), palm rejection, stylus-only drawing mode, touch pan/pinch, transform handles, and smart alignment snap guides.
- **7 distinct pen tools** stored as editable vector ink objects (never rasterized): `Ballpoint`, `Fountain` (anisotropic calligraphic nib modulated by tilt & nib angle), `Pencil` (tilt-responsive paper-grain graphite), `Mechanical Pencil`, `Marker` (non-self-darkening single polygon), `Highlighter` (wide translucent single polygon with `multiply`/`screen` blending), and `Brush`.
- **Structured diagramming & unified objects:** Shapes (`rectangle`, `rounded-rectangle`, `circle`, `ellipse`, `diamond`, `triangle`, `polygon`), Lines & Arrows (7 arrowhead styles), 8 Diagram Node kinds (`process`, `decision`, `terminal`, `data`, `database`, `document`, `card`, `note`), port-bound auto-routing Connectors (`straight`, `elbow`, `curved` that stay attached and dynamically reroute when nodes move), inline-editable Text blocks, Images / Screenshots / PDF Pages, Containers, and Groups.
- **Command-based reversible Undo/Redo:** Minimal delta commands (`Add`, `Delete`, `Transform`, `Update`, `Reorder`, `Group`, `Ungroup`, `UpdateBackground`, `Batch`) keeping connected objects and connectors synchronized atomically.

### Local-First Library & Atomic Storage (`electron/storage/`)
- **Hierarchical workspace:** Notebooks (custom Lucide icons & accent colors), optional Sections, and Boards (either directly inside a Notebook or organized within a Section), with drag-and-drop moves, Favorites, Recents, and instant full-text search (`Ctrl+K`).
- **SQLite metadata index + atomic `.tessera` files:** Uses Electron/Node's built-in `node:sqlite` (`DatabaseSync` in WAL mode with FTS5 full-text search and graceful fallback) paired with atomic temp-file → `fsync` → `rename` persistence and SHA-256 checksums.
- **Crash recovery & backups:** Rolling checksummed backups in `Backups/<boardId>/`, integrity verification, automatic corruption preservation (`corrupt-<timestamp>.tessera`) and recovery from the newest valid backup, plus full storage-location migration.
- **100% local assets:** Images, clipboard screenshots, and rasterized PDF pages are stored under `Assets/` and streamed locally via Electron's `tessera-asset://` custom protocol.

### Export, Import & Theme Independence (`src/export/`, `src/components/`)
- **True vector PDF export (`pdf-lib` + `@pdf-lib/fontkit`):** Fit-to-page and multi-page tiling across `A4`, `A3`, `Letter`, `Legal`, and custom mm sizes, portrait/landscape/auto orientation, configurable margins, crop marks, page numbers, offline embedded Inter & JetBrains Mono fonts, and live visual pagination preview.
- **Editable SVG, High-DPI PNG & Batch export:** Export entire boards, selected regions, or viewports; batch-export boards, sections, or entire notebooks (including merged multi-board PDFs); import/export native `.tessera` files.
- **Image, Screenshot & PDF import:** Paste screenshots (`Ctrl+V`), drag-and-drop images/PDFs onto the canvas, or import multi-page PDFs (`pdfjs-dist` with local offline worker) in vertical, horizontal, or grid layouts.
- **Strict Theme Independence:** App Light/Dark/System UI themes style only workspace chrome and never overwrite per-board canvas surfaces (6 built-in presets: *Minimal Whiteboard*, *Mathematics*, *Engineering*, *Lecture Notes*, *Brainstorming*, *Dark Blueprint* + custom user-saved presets).

---

## Prerequisites

- **Windows 10 / 11 (x64)**
- **Node.js `>= 22.12`** (verified with Node `v26.12.1`; includes built-in `node:sqlite`)
- **pnpm `>= 10`** (verified with pnpm `12.29.0`; configured via `pnpm-workspace.yaml` with `nodeLinker: hoisted` for `electron-builder` ASAR compatibility)

---

## Quick Start

```powershell
# 1. Install dependencies
pnpm install

# 2. Run the full desktop app (Vite dev server + Electron shell)
pnpm dev

# Optional: Run the web/browser runtime only (uses built-in localStorage fallback bridge)
pnpm dev:web
```

---

## Scripts

| Command | Description |
| :--- | :--- |
| `pnpm dev` | Builds Electron main/preload, starts Vite dev server, and launches Electron desktop app. |
| `pnpm dev:web` | Starts Vite dev server in browser mode (`http://127.0.0.1:5173`) using `src/services/browserBridge.ts`. |
| `pnpm typecheck` | Runs strict TypeScript checks for both renderer (`tsconfig.json`) and Electron main/preload (`tsconfig.node.json`). |
| `pnpm build` | Builds production renderer (`dist/`) and Electron CJS bundles (`dist-electron/{main,preload}.cjs`). |
| `pnpm test` | Runs the complete Vitest suite (22 test files, **146/146 tests passing** across `tests/contracts`, `tests/storage`, `tests/engine`, `tests/export`, `tests/ui`). |
| `pnpm package:dir` | Builds an unpacked Windows desktop executable in `release/win-unpacked/Tessera.exe`. |
| `pnpm package:win` | Builds production Windows artifacts in `release/`: NSIS installer (`release/Tessera-0.1.8-x64-Setup.exe`), standalone portable executable (`release/Tessera-0.1.8-x64-Portable.exe`), and unpacked executable (`release/win-unpacked/Tessera.exe`). |

---

## Architecture Overview

See [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) for the complete architecture, coordinate system, storage protocol, and module boundaries, and [`docs/ENGINE_EVALUATION.md`](./docs/ENGINE_EVALUATION.md) for the technology evaluation.

```text
Tessera/
├── electron/
│   ├── main.ts                 # Frameless BrowserWindow, tessera-asset:// protocol, native dialogs, IPC
│   ├── preload.ts              # Typed contextBridge (`window.tessera`) with contextIsolation & sandbox
│   ├── types.ts                # StorageService delegation contract
│   └── storage/                # node:sqlite DB, atomic .tessera I/O, backups, recovery, assets, settings
├── src/
│   ├── types/                  # Versioned Schema v1 contracts (document, library, tools, settings, export, ipc)
│   ├── styles/                 # Light/Dark minimalist design tokens & global styles
│   ├── services/               # Runtime bridge selector & browser fallback adapter
│   ├── engine/                 # 3-layer Canvas 2D renderer, RBush index, 7-pen engine, connectors, history
│   ├── export/                 # Vector PDF (pdf-lib), SVG, high-DPI PNG, batch export, PDF/image import
│   ├── store/                  # Zustand stores (workspace, library, settings, canvas bridge)
│   └── components/             # TopBar, Library Sidebar, Floating Toolbar, Inspector, Modals, HUD
├── build/                      # Generated icon.png (512x512) & multi-size icon.ico (16–256px)
├── scripts/                    # Electron esbuild bundler, dev runner, icon generator
└── tests/                      # Automated Vitest suites for contracts, storage, engine, export, and UI
```

### Local User Data Layout
By default, Tessera stores all user data locally under `%USERPROFILE%\Documents\Tessera` (customizable in **Settings → Storage & Backups**):

```text
Documents/Tessera/
├── tessera.db                  # SQLite metadata & search index (WAL mode)
├── Library/<notebookId>/       # Atomic Schema v1 `.tessera` board files
├── Assets/                     # Local images, screenshots, rasterized PDF pages & thumbnails
├── Backups/<boardId>/          # Rolling checksummed backups & preserved corrupt copies
└── Settings/settings.json      # Persistent AppSettings
```

---

## Known Limitations & Verification Notes

- **Physical Stylus Hardware Verification:** Automated verification exercises the full `PointerEvent` pipeline (`pointerType: 'pen'`, `pressure`, `tiltX`, `tiltY`, `getCoalescedPoints`, palm rejection, and stylus-only mode) via deterministic simulated Windows Ink events. Validation on physical Wacom, Surface Pen, Huion, or XP-Pen digitizers should be performed on target hardware to fine-tune preferred default pressure curves.
- **Pencil Grain in Vector Exports:** On the live Canvas 2D viewport, the `Pencil` and `Mechanical Pencil` tools render with a procedural paper-grain `CanvasPattern`. In exported SVG and PDF files, pencil strokes serialize as clean pressure-modulated vector polygons with translucent graphite opacity so exported documents remain crisp, lightweight, and infinitely scalable.
- **Code Signing:** Local `pnpm package:win` builds produce unsigned NSIS and portable Windows executables suitable for local installation and distribution; Windows SmartScreen requires an EV/OV code-signing certificate for signed public releases.
- **Browser Fallback Mode (`pnpm dev:web`):** Running without Electron persists workspace data to `localStorage`, which has browser storage quota limits compared to the desktop app's native SQLite + filesystem storage.
