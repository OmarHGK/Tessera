/**
 * Tessera Root Application Shell — Phase 1 Scaffold Placeholder
 *
 * OWNED BY PHASE 2 WORKER: `workspace-ui`
 * Replace this minimal shell with the complete Tessera workspace:
 * frameless titlebar, collapsible Library sidebar (notebooks/sections/boards +
 * drag-and-drop + search + favorites + recents), floating tool dock, 7-pen palette,
 * CanvasViewport integration (`src/engine`), contextual inspector, background presets,
 * export/print preview dialog (`src/export`), settings modal, and focus mode.
 */

import { useEffect, useState } from 'react';
import { getTesseraAPI } from './services/tesseraClient';
import type { SystemInfo } from './types/ipc';

export default function App() {
  const [info, setInfo] = useState<SystemInfo | null>(null);

  useEffect(() => {
    void getTesseraAPI()
      .system.getInfo()
      .then((res) => setInfo(res));
  }, []);

  return (
    <div className="flex h-screen w-screen flex-col bg-[var(--surface-app)] text-[var(--text-primary)]">
      <header className="app-drag flex h-[var(--titlebar-height)] items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface-sidebar)] px-4">
        <div className="flex items-center gap-2.5">
          <img src="./tessera-icon.svg" alt="Tessera" className="h-5 w-5" />
          <span className="text-[13px] font-semibold tracking-tight">Tessera</span>
          <span className="text-[12px] text-[var(--text-tertiary)]">
            Think without boundaries
          </span>
        </div>
        <div className="app-no-drag font-mono-tech text-[11px] text-[var(--text-tertiary)]">
          {info ? `${info.runtime} · v${info.appVersion}` : 'Initializing…'}
        </div>
      </header>
      <main className="flex flex-1 items-center justify-center bg-[var(--surface-canvas-shell)]">
        <div className="tessera-float rounded-[var(--radius-lg)] px-6 py-5 text-center">
          <h1 className="text-[15px] font-semibold tracking-tight">
            Tessera Workspace Ready
          </h1>
          <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
            Phase 1 scaffold and contracts verified.
          </p>
        </div>
      </main>
    </div>
  );
}
