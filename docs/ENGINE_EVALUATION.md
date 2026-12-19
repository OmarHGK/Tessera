# Tessera Technical & Engine Evaluation

> **Scope:** Evaluation of reference infinite-canvas engines, Windows desktop shell feasibility on the local environment, and minimal permissive-licensed npm dependencies to lock Tessera's Phase 1 architecture.

---

## Executive Recommendation (TL;DR)

| Layer | Locked Recommendation | License | Rationale |
| :--- | :--- | :--- | :--- |
| **Canvas Engine** | **Original Tessera 3-Layer HTML5 Canvas 2D Engine** (pure TS) + `rbush` (`^4.0.1`) | MIT | Full ownership of `.tessera` Schema v1, 7 distinct pen tools, structured diagramming, zero copyleft/watermark lock-in, 60–120 FPS at 10k+ strokes. |
| **Desktop Shell** | **Electron (`^45.8.2`)** + Vite + React + TypeScript + Tailwind CSS + **`electron-builder` (`^26.18.0`)** | MIT | Zero Rust/MSVC toolchain blocker, deterministic Chromium 148+ Windows Ink & `desynchronized` canvas support, built-in Node 24 (`node:sqlite`), instant Windows NSIS & portable `.exe` packaging. |
| **Local SQLite** | **Node built-in `node:sqlite` (`DatabaseSync`)** in Electron Main *(fallback: `sql.js` `^1.17.0`)* | MIT | Natively bundled in Electron 40–45 (Node 24) and local Node 26.12.1 (Vitest). Zero C++ compilation, zero `@electron/rebuild` ABI failures, native WAL mode. |
| **Vector PDF Export** | **`pdf-lib` (`^1.17.1`)** + **`@pdf-lib/fontkit` (`^1.1.1`)** + custom SVG serializer | MIT | Pure JS/TS, runs in both Electron Main & Node/Vitest without DOM, true vector paths, custom offline font embedding, exact clipping/tiling for multi-page PDFs. |
| **PDF Import** | **`pdfjs-dist` (`^6.5.438`)** (local `?url` worker) | Apache-2.0 | 100% offline PDF page rasterization at 2x–3x DPI into local PNG/WebP assets via IPC `Uint8Array`. |
| **Ink Stroke Engine** | **Custom Tessera Stroke Engine** (pure TS; optional `perfect-freehand` `^1.2.3` math baseline) | MIT | Supports anisotropic fountain nibs (`tiltX`/`tiltY`), chisel markers/highlighters (single-pass non-self-darkening polygons), graphite pencil grain, and brush dynamics. |
| **Icons & Offline Fonts** | **`lucide-react` (`^1.94.0`)**, **`@fontsource/inter` (`^5.3.2`)**, **`@fontsource/jetbrains-mono` (`^5.3.1`)** | ISC / OFL-1.1 | Minimalist technical aesthetic, 100% locally bundled, zero external network requests. |

---

## 1. Reference Canvas Engine Evaluation

Tessera requires its own identity, `.tessera` document schema, 7-tool Windows Ink handwriting engine, customizable vector paper/grid backgrounds, and Excalidraw-grade structured diagramming. We evaluated three leading engines as technical references and potential dependencies:

| Dimension | Rnote (`flxzt/rnote`) | Excalidraw (`excalidraw/excalidraw`) | tldraw (`tldraw.dev`) |
| :--- | :--- | :--- | :--- |
| **Exact License** | **GPL-3.0-or-later** (strong copyleft) | **MIT** (permissive) | **Custom Source-Available tldraw License** (NOT OSI open source; production requires paid commercial key or Hobby License with mandatory *"Made with tldraw"* watermark) |
| **Core Stack & Rendering** | Rust Cargo workspace (`rnote-engine` decoupled core + `rnote-ui` in GTK4/Libadwaita + `rnote-compose` + `rnote-cli`); renders via Cairo/GTK4 GPU pipelines | TypeScript + React UI shell + **multi-layer HTML5 Canvas 2D** (static scene layer + active/interactive overlay) + `roughjs` (MIT) | TypeScript + React (`@tldraw/editor` signals store + state machine); **hybrid DOM/HTML + SVG/Canvas** renderer |
| **Pen / Pressure / Stroke Algorithms** | High-frequency stylus input (`x, y, pressure, tilt`) modeled via **`kurbo`** (Linebender 2D Bézier geometry); supports solid ribbons, calligraphic/angular pens, and rough/textured noise-modulated brushes | Uses **`perfect-freehand`** (MIT) for pressure/velocity-simulated closed outline polygons; single generic freehand pen + `roughjs` sketchy primitives | Custom spline streamlining & polygon ribbons (same author as `perfect-freehand`); strong camera/snapping/binding ergonomics |
| **Spatial Indexing** | **`rstar`** (R\*-tree, `StrokeKeyTree`) indexing AABBs for O(log n) viewport culling, hit-testing, and selection | Bounding-box spatial index + viewport culling + element caching | Reactive bounds index + aggressive DOM/viewport culling |
| **Compatibility with Tessera** | **Incompatible to embed/port** (GPL-3.0 + Rust/GTK4 stack). | **Do NOT embed app package** (locks into Excalidraw schema, fixed sketchy aesthetic, weak multi-pen ink). | **Hard disqualifier** (commercial license / mandatory watermark; DOM-first rendering degrades under 10k+ handwritten ink strokes). |

### Architectural Patterns to Adopt in Tessera's Original Engine
1. **From Rnote:** Strict engine/UI separation (`src/engine/` pure TypeScript, zero React imports), **R-tree spatial index (`rbush`)** for viewport culling/hit-testing/eraser queries, and distinct physical pen models (solid, anisotropic calligraphic, textured graphite).
2. **From Excalidraw:** **3-layer HTML5 Canvas 2D pipeline**:
   - **Layer 1 (Background Canvas):** Procedural world-space paper/grid/dot/isometric/hex/engineering/blueprint/image backgrounds — redrawn only when camera or background settings change.
   - **Layer 2 (Static Scene Canvas):** Viewport-culled committed objects (`ink`, `shape`, `node`, `connector`, `text`, `image`, `container`), with dirty-region or offscreen tile caching when stroke count scales.
   - **Layer 3 (Interactive / Live-Ink Overlay Canvas):** Dedicated `{ desynchronized: true }` 2D context for active stylus strokes, selection handles, snapping guides, lasso, connector rubber-banding, and eraser trail — keeping active ink latency minimal without redrawing the static scene.
3. **From tldraw:** Clean tool finite-state machine, deterministic world ↔ screen camera transforms, port-based connector binding/snapping UX, and decoupled command/history architecture.

---

## 2. Desktop Shell Feasibility on This Windows Machine

### Observed Local Environment
Verified directly on this machine:
- **Node.js:** `v26.12.1` (includes built-in `node:sqlite`)
- **pnpm:** `12.29.0`
- **Git:** `2.54.0.windows.1`
- **Edge WebView2 Runtime:** Present (`C:\Program Files (x86)\Microsoft\EdgeWebView\Application`)
- **Rust / Cargo:** **Not installed** (`cargo` absent)
- **MSVC `cl.exe`:** **Not on default PATH** (VS installed, but native C++/Rust builds require toolchain setup and SDK wiring)

### Electron (`^45.8.2`) vs. Installing Rust + Tauri v2

| Criterion | Electron (`45.8.2`) + Vite + React + TS + `electron-builder` | Rust + Tauri v2 (WebView2) |
| :--- | :--- | :--- |
| **Setup & Build Risk on This Machine** | **Zero blockers.** Installs via `pnpm`; prebuilt Windows binary; no Rust or C++ compiler needed (with `node:sqlite`). | **High friction.** Requires installing `rustup`/Cargo, configuring MSVC `link.exe`/Windows SDK, compiling 200–400 Rust crates on first build, plus WiX/NSIS integration. |
| **Windows Ink `PointerEvent` Support** | **Full native Chromium 148+ support:** `pointerType`, `pressure` (`0..1`), `tiltX`/`tiltY` (`-90..90`), `buttons === 32` eraser/barrel masks, `getCoalescedPoints()` (120–240Hz styluses), `getPredictedPoints()`. | Same Blink Pointer Events engine via WebView2, **but** WebView2 runs as a hosted child HWND; improper composition hosting or host message interception can degrade latency or break DirectComposition fast paths. |
| **`desynchronized: true` 2D Canvas** | **Works reliably out of the box** — Electron owns its top-level Chromium Aura/DirectComposition HWND directly, shaving 1–2 frames off ink latency. | Sensitive to host window layering/DirectComposition `CoreWebView2CompositionController` alignment; prone to fallback to slower compositor path. |
| **Runtime Determinism** | **Pinned Chromium + Node 24** bundled inside app — identical rendering/font/API behavior across all Windows 10/11 machines. | Depends on user's installed Edge WebView2 version (potential rendering/API drift). |
| **Windows Packaging (`.exe` + Installer)** | **`electron-builder` (`26.18.0`, MIT)** builds real Windows **NSIS installer** (`nsis`), **portable `.exe`** (`portable`), and unpacked `.exe` (`dir`) with one command. | Requires Rust release build + NSIS/WiX bundling. |
| **Footprint Tradeoff** | Larger installer (~80–110 MB) and ~120–180 MB baseline RAM — fully acceptable for a local-first desktop visual workspace. | Smaller installer (~10–20 MB), lower idle RAM. |

### Verdict & Mandatory Implementation Notes for `@architect`
**Lock Electron (`^45.8.2`) + Vite + React + TypeScript + Tailwind CSS + `electron-builder` (`^26.18.0`).**

Critical configuration rules to avoid Windows/pnpm pitfalls:
1. **`.npmrc` for `pnpm` + `electron-builder`:** `pnpm`'s default symlinked `.pnpm` layout breaks `electron-builder`'s ASAR dependency tracer. Commit a root `.npmrc` **before** `pnpm install`:
   ```ini
   node-linker=hoisted
   shamefully-hoist=true
   ```
2. **Offline `file://` Asset Loading:** Set `base: './'` in `vite.config.ts` so packaged Electron builds resolve JS, CSS, `@fontsource` fonts, and the `pdfjs-dist` worker cleanly offline.
3. **Low-Latency Windows Ink Pipeline:**
   - Apply `touch-action: none; user-select: none;` to the canvas container so Windows/Chromium never delays `pointerdown`/`pointermove` waiting for OS touch gestures.
   - Use `canvas.getContext('2d', { desynchronized: true })` on the live-ink overlay canvas.
   - Always iterate `e.getCoalescedPoints?.() ?? [e]` inside `pointermove`.
   - Keep all active inking math, spatial queries, and rendering strictly inside the Renderer process; persist committed document snapshots asynchronously/debounced over IPC.

---

## 3. Permissive-Licensed Library Recommendations

Every recommended package is MIT, Apache-2.0, ISC, or SIL OFL-1.1 — verified against npm registry metadata.

### 3.1 Local SQLite Persistence (Windows + Electron ABI Reliability)

| Option | Version & License | Pros | Cons / Risks | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **Built-in `node:sqlite` (`DatabaseSync`)** | Built into Electron 40–45 (Node 24) & local Node 26.12.1 (MIT) | **Zero npm deps, zero native C++ build, zero ABI mismatch**, native C SQLite speed, WAL mode (`PRAGMA journal_mode = WAL`), transactions, identical API in Electron Main & Vitest. (The Electron 37.2.0 regression `#47671` was fixed in PR `#47706`.) | Keep usage strictly in Electron Main (single-threaded); avoid multi-worker concurrent read contention (`#56351`). | **RECOMMENDED PRIMARY** |
| **`sql.js`** | `1.17.0` (MIT) | Pure WASM, zero native compilation, runs anywhere. | Holds full DB in RAM; requires serializing entire DB (`db.export()`) + atomic file write on every mutation; no WAL mode. | **Drop-in Backup** (only if a packaging edge case blocks `node:sqlite`) |
| **`better-sqlite3`** | `13.2.0` (MIT) | Mature synchronous API. | Native C++ addon requiring `node-gyp` + MSVC + `@electron/rebuild` against Electron 45's ABI while Vitest runs on Node 26 ABI (dual-ABI rebuild pain). | **Avoid** |

**Storage Pattern:** Use `node:sqlite` (`DatabaseSync`) in Electron Main for the Library metadata index (notebooks, sections, boards, favorites, recents, full-text search) + atomic filesystem writes (write `.tmp` → `fsync` → atomic `rename`) for `.tessera` JSON board documents and checksummed backups. Expose a clean typed repository interface so the browser/Playwright fallback adapter can swap in `IndexedDB`/`localStorage` seamlessly.

---

### 3.2 True Vector PDF Export

| Option | Version & License | Pros | Cons / Caveats | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **`pdf-lib` + `@pdf-lib/fontkit`** | `1.17.1` (MIT) + `1.1.1` (MIT) | Pure TS/JS; runs identically in Electron Main, Renderer, & headless Vitest (no DOM needed). Native PDF vector paths (`drawSvgPath` for cubic/quadratic Béziers & ink polygons), native shapes, `embedPng`/`embedJpg`, custom font embedding, exact page dimensions (A4/A3/Letter/custom mm, portrait/landscape), and deterministic **multi-page tiling** via PDF graphics operators (`q`, `re`, `W`, `n`, `cm`, `Q`) + `ExtGState` alpha. | Bottom-left Y-axis inversion (`y_pdf = pageH - y`); clipping/tiling and global alpha need a small (~50 LOC) `pushOperators`/`ExtGState` helper; **`@pdf-lib/fontkit` v1.1.1 supports `.ttf`/`.otf`/`.woff` (NOT `.woff2`)**. | **RECOMMENDED PRIMARY** |
| **`jspdf` + `svg2pdf.js`** | `4.2.1` (MIT) + `2.9.0` (MIT; peer `jspdf ^4`) | Auto-converts SVG DOM trees including CSS opacity & blend modes into PDF vectors. | Requires live browser SVG DOM (cannot run in Electron Main or headless Node tests without browser mocks); custom font embedding requires base64 VFS scripts. | Secondary option only if DOM-driven SVG→PDF is preferred |
| **Custom Raw PDF Writer** | N/A | Full control. | Unnecessary effort for TrueType subsetting, FlateDecode compression, PNG alpha masks, and PDF 1.7 xref generation. | **Avoid** |

**Implementation Tip:** Share one pure-TS vector projection module between Tessera's **SVG Exporter** (editable `.svg`) and **PDF Exporter** (`pdf-lib`). For offline font embedding in `pdf-lib`, bundle `.woff` (or `.ttf`) font files from `@fontsource/inter/files/*-latin-*-normal.woff?url` rather than `.woff2`.

---

### 3.3 PDF Document Import onto Canvas

- **Recommended:** **`pdfjs-dist` (`^6.5.438`, Apache-2.0)**
- **Offline Architecture:**
  1. Bundle the worker locally via Vite's `?url` suffix (zero CDN):
     ```ts
     import * as pdfjsLib from 'pdfjs-dist';
     import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
     pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
     ```
  2. Read user-chosen `.pdf` files in Electron Main via `fs.promises.readFile`, pass `Uint8Array` over IPC, and open with `pdfjsLib.getDocument({ data, useSystemFonts: true })`.
  3. Render selected page(s) to an offscreen HTML5 Canvas at configurable DPI (default `2x` / ~192 DPI, up to `3x` for dense diagrams), encode as PNG/WebP, persist to `Tessera/Assets/`, and insert as `image` objects (`kind: 'pdf-page'`, `sourcePdfAssetId`, `pageNumber`).

---

### 3.4 Icons & Offline-Bundled Fonts

- **Icons:** **`lucide-react` (`^1.94.0`, ISC)** — peer-compatible with React 18 & 19; tree-shakeable 1.5px stroke SVG icons ideal for Tessera's minimalist technical aesthetic.
- **UI & Canvas Fonts (100% Offline):**
  - **`@fontsource/inter` (`^5.3.2`, SIL OFL-1.1)** — UI chrome, headings, body text, canvas labels.
  - **`@fontsource/jetbrains-mono` (`^5.3.1`, SIL OFL-1.1)** — coordinates, zoom %, hex codes, technical/monospace notes.
  - Import weights (`400`, `500`, `600`) directly in `src/main.tsx` so Vite bundles them into `dist/assets/` with zero external requests.

---

### 3.5 Pressure-Sensitive Stroke Engine (7 Pen Tools) & Spatial Indexing

#### Stroke Outline Generation: Custom Tessera Stroke Engine (with MIT ribbon math)
- **Why not rely solely on `perfect-freehand` (`1.2.3`, MIT)?**
  `perfect-freehand` assumes an **isotropic circular nib** driven purely by pressure/velocity. It lacks native `tiltX`/`tiltY` or directional nib-angle anisotropy (required for a true **fountain pen** and **chisel marker/highlighter**) and has no graphite grain model for **pencils**.
- **Recommended Design (~300 LOC pure TS in `src/engine/strokes/`):**
  Build a unified, deterministic stroke pipeline taking raw `StrokePoint[]` (`{ x, y, pressure, tiltX, tiltY, timestamp }`) → **One-Euro / exponential smoothing** → **configurable pressure curve (`gamma`, `min`, `max` + velocity simulation when `pointerType === 'mouse'`)** → **tool-specific outline polygon & render profile**:

| Pen Tool | Nib Geometry & Pressure/Tilt Model | Rendering & Compositing Behavior |
| :--- | :--- | :--- |
| **1. Ballpoint** | Isotropic circular nib; tight pressure band (`0.75x–1.15x`), subtle entry/exit taper, minimal smoothing. | Crisp solid vector fill (`opacity: 1.0`). |
| **2. Fountain** | **Anisotropic elliptical/calligraphic nib** (fixed nib angle `~40°` modulated by `tiltX`/`tiltY`), wide dynamic pressure (`0.3x–1.45x`) producing thin upstrokes and rich downstrokes. | Smooth closed quadratic-midpoint vector polygon (`opacity: 1.0`). |
| **3. Pencil** | Pressure controls both width & graphite darkness; **tilt shading** widens stroke smoothly when `hypot(tiltX, tiltY) > 35°`. | Filled vector ribbon clipped to a **procedural cached offscreen noise/paper-grain `CanvasPattern`** (zero external bitmaps; clean stipple/opacity fallback in SVG/PDF export). |
| **4. Mechanical Pencil** | Constant fine drafting diameter (`0.9x–1.05x`), crisp endpoints, subtle pressure-driven opacity (`0.70–0.95`). | Sharp vector ribbon with ultra-fine subtle grain. |
| **5. Marker** | Mild chisel/felt-tip nib with rounded-square caps, low pressure variance (`0.85x–1.15x`). | Semi-opaque (`0.85–0.92`) filled as **one continuous closed polygon** per stroke so self-intersections inside a single stroke never double-darken, while separate strokes layer naturally. |
| **6. Highlighter** | Wide rectangular/chisel nib (angled flat tip), translucent (`0.30–0.40`). | Single closed polygon per stroke with `multiply` blend on light backgrounds (`screen`/translucent on dark backgrounds) — prevents dark overlap blobs on corners. |
| **7. Brush Pen** | High-dynamic-range flexible tip (`0.15x–2.2x` width from pressure + velocity + tilt), expressive organic taper at start and end. | Smooth Catmull-Rom / quadratic spline closed vector polygon. |

*(Note: `perfect-freehand` `^1.2.3` (MIT) can optionally be installed as a 3 KB helper for ballpoint/brush baseline polygons if desired, or all 7 tools can share the custom anisotropic/isotropic ribbon generator with zero runtime stroke dependency.)*

#### Spatial Indexing & Optional Diagram Helpers
- **`rbush` (`^4.0.1`, MIT) + `@types/rbush` (`^4.0.0`, MIT):** Fast, zero-dependency 2D R-tree for viewport culling, pointer hit-testing, marquee/lasso selection, and stroke-eraser intersection tests.
- **`roughjs` (`^4.6.6`, MIT) *(optional)*:** Only needed if Tessera exposes an optional "sketchy/hand-drawn" stroke toggle on diagram shapes; core technical diagramming shapes (`rectangle`, `diamond`, `node`, `connector`) should render crisp vector geometry natively on Canvas 2D.

---

## 4. Summary Package List for `@architect`

**Runtime Dependencies:**
- `react`, `react-dom` (MIT)
- `lucide-react` (`^1.94.0`, ISC)
- `@fontsource/inter` (`^5.3.2`, OFL-1.1)
- `@fontsource/jetbrains-mono` (`^5.3.1`, OFL-1.1)
- `rbush` (`^4.0.1`, MIT)
- `pdf-lib` (`^1.17.1`, MIT) + `@pdf-lib/fontkit` (`^1.1.1`, MIT)
- `pdfjs-dist` (`^6.5.438`, Apache-2.0)
- *(No SQLite npm package required — use Electron/Node built-in `node:sqlite` `DatabaseSync`!)*

**Dev / Build Dependencies:**
- `electron` (`^45.8.2`, MIT)
- `electron-builder` (`^26.18.0`, MIT)
- `vite`, `@vitejs/plugin-react`, `typescript`, `tailwindcss`, `vitest`, `@types/rbush` (`^4.0.0`)
