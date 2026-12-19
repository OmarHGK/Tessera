import { useEffect } from 'react';
import { importImageToBoard } from '../../export';
import { getTesseraAPI } from '../../services/tesseraClient';
import { getCanvasController } from '../../store/canvasBridge';
import { useLibraryStore } from '../../store/libraryStore';
import { useSettingsStore } from '../../store/settingsStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { ToolId } from '../../types/tools';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return false;
}

interface UseKeyboardShortcutsOptions {
  searchInputRef: React.RefObject<HTMLInputElement | null>;
}

export function useKeyboardShortcuts({
  searchInputRef,
}: UseKeyboardShortcutsOptions): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const ws = useWorkspaceStore.getState();

      // Always allow Ctrl+S save & Ctrl+K search even from non-modal inputs
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && key === 'k') {
        e.preventDefault();
        if (!ws.sidebarOpen) ws.setSidebarOpen(true);
        requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
        return;
      }

      if (mod && key === 's') {
        e.preventDefault();
        void ws.flushSave();
        return;
      }

      // Skip shortcuts when a modal is open or user is typing in an input / inline canvas editor
      if (
        ws.activeModal !== null ||
        ws.confirmDialog !== null ||
        ws.inlineEditingObjectId !== null ||
        isEditableTarget(e.target)
      ) {
        return;
      }

      const controller = getCanvasController();

      // Focus mode
      if (e.key === 'F11') {
        e.preventDefault();
        ws.toggleFocusMode();
        return;
      }

      // Modifier shortcuts
      if (mod) {
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          controller?.undo();
          return;
        }
        if (key === 'y' || (key === 'z' && e.shiftKey)) {
          e.preventDefault();
          controller?.redo();
          return;
        }
        if (key === 'c') {
          if (ws.selectedObjectIds.length > 0) {
            e.preventDefault();
            controller?.copySelected();
          }
          return;
        }
        if (key === 'd') {
          e.preventDefault();
          controller?.duplicateSelected();
          return;
        }
        if (key === 'a') {
          e.preventDefault();
          controller?.selectAll();
          return;
        }
        if (key === 'g' && !e.shiftKey) {
          e.preventDefault();
          controller?.groupSelected();
          return;
        }
        if (key === 'g' && e.shiftKey) {
          e.preventDefault();
          controller?.ungroupSelected();
          return;
        }
        if (key === 'n' && !e.shiftKey) {
          e.preventDefault();
          void (async () => {
            const lib = useLibraryStore.getState();
            let nbId =
              lib.activeNotebookId ?? lib.tree.notebooks[0]?.notebook.id;
            if (!nbId) {
              const nb = await lib.createNotebook({
                name: 'Workspace',
                icon: 'compass',
                accentColor: '#2563EB',
              });
              nbId = nb.id;
            }
            const defaultBg =
              useSettingsStore.getState().settings.defaultBackground;
            const meta = await lib.createBoard({
              notebookId: nbId,
              sectionId: lib.activeSectionId,
              title: 'Untitled Board',
              background: { ...defaultBg },
            });
            await useWorkspaceStore.getState().openBoard(meta.id);
          })();
          return;
        }
        if (key === 'e') {
          e.preventDefault();
          if (ws.activeDocument) {
            ws.openExportModal({ initialTab: 'pdf' });
          }
          return;
        }
        if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          controller?.zoomIn();
          return;
        }
        if (e.key === '-') {
          e.preventDefault();
          controller?.zoomOut();
          return;
        }
        if (e.key === '0') {
          e.preventDefault();
          controller?.resetView();
          return;
        }
        if (e.key === '1') {
          e.preventDefault();
          controller?.fitToContent();
          return;
        }
        if (e.code === 'Backslash' || e.key === '\\' || e.key === '|') {
          e.preventDefault();
          if (e.shiftKey) {
            ws.toggleInspector();
          } else {
            ws.toggleSidebar();
          }
          return;
        }
        return;
      }

      // Shift+1 / Shift+2 zoom helpers
      if (e.shiftKey && !e.altKey) {
        if (e.code === 'Digit1' || e.key === '!') {
          e.preventDefault();
          controller?.fitToContent();
          return;
        }
        if (e.code === 'Digit2' || e.key === '@') {
          e.preventDefault();
          controller?.zoomToSelection();
          return;
        }
      }

      if (e.altKey) return;

      // Single-key tool & canvas shortcuts
      const toolKeyMap: Record<string, ToolId> = {
        v: 'select',
        h: 'hand',
        l: 'lasso',
        e: 'eraser',
        p: 'ballpoint',
        '1': 'ballpoint',
        '2': 'fountain',
        '3': 'pencil',
        '4': 'mechanical-pencil',
        m: 'marker',
        '5': 'marker',
        '6': 'highlighter',
        b: 'brush',
        '7': 'brush',
        t: 'text',
        r: 'shape',
        i: 'line',
        a: 'arrow',
        c: 'connector',
        n: 'node',
        f: 'container',
      };

      const matchedTool = toolKeyMap[key];
      if (matchedTool) {
        e.preventDefault();
        ws.setActiveTool(matchedTool);
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (ws.selectedObjectIds.length > 0) {
          e.preventDefault();
          controller?.deleteSelected();
        }
        return;
      }

      if (e.key === ']') {
        if (ws.selectedObjectIds.length > 0) {
          e.preventDefault();
          controller?.bringForward();
        }
        return;
      }

      if (e.key === '[') {
        if (ws.selectedObjectIds.length > 0) {
          e.preventDefault();
          controller?.sendBackward();
        }
        return;
      }

      if (e.key === 'Escape') {
        if (ws.selectedObjectIds.length > 0) {
          controller?.clearSelection();
        } else if (ws.toolState.activeTool !== 'select') {
          ws.setActiveTool('select');
        }
      }
    };

    // Global Paste listener: supports pasting OS screenshots/images AND internal canvas objects
    const onPaste = async (e: ClipboardEvent) => {
      const ws = useWorkspaceStore.getState();
      if (
        !ws.activeDocument ||
        ws.activeModal !== null ||
        ws.confirmDialog !== null ||
        ws.inlineEditingObjectId !== null ||
        isEditableTarget(e.target)
      ) {
        return;
      }

      const items = e.clipboardData?.items;
      if (items) {
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (item.type.startsWith('image/')) {
            const file = item.getAsFile();
            if (!file) continue;
            e.preventDefault();
            try {
              const bytes = new Uint8Array(await file.arrayBuffer());
              const ext = item.type.split('/')[1] || 'png';
              const api = getTesseraAPI();
              const imgObj = await importImageToBoard(
                bytes,
                item.type,
                file.name || `screenshot-${Date.now()}.${ext}`,
                { x: ws.camera.x, y: ws.camera.y },
                api,
                'screenshot',
              );
              const controller = getCanvasController();
              controller?.insertObjects([imgObj], {
                select: true,
                label: 'Paste Screenshot',
              });
              ws.addToast({
                kind: 'success',
                title: 'Pasted image from clipboard',
                durationMs: 2500,
              });
            } catch (err) {
              ws.addToast({
                kind: 'error',
                title: 'Failed to paste image',
                description:
                  err instanceof Error ? err.message : 'Unsupported image data',
              });
            }
            return;
          }
        }
      }

      // Fallback: paste internal canvas objects
      const pasted = getCanvasController()?.paste();
      if (pasted && pasted.length > 0) {
        e.preventDefault();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('paste', onPaste);
    };
  }, [searchInputRef]);
}
