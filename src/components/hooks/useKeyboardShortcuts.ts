import { useEffect } from 'react';
import { importImageToBoard } from '../../export';
import { getTesseraAPI } from '../../services/tesseraClient';
import { getCanvasController } from '../../store/canvasBridge';
import { useLibraryStore } from '../../store/libraryStore';
import { useSettingsStore } from '../../store/settingsStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { ShortcutAction } from '../../types/settings';
import type { ToolId } from '../../types/tools';
import {
  findMatchingShortcutAction,
  matchesShortcutEvent,
} from '../../utils/shortcuts';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return false;
}

const TOOL_ACTION_MAP: Partial<Record<ShortcutAction, ToolId>> = {
  'tool.select': 'select',
  'tool.hand': 'hand',
  'tool.lasso': 'lasso',
  'tool.eraser': 'eraser',
  'tool.laser': 'laser',
  'tool.ballpoint': 'ballpoint',
  'tool.fountain': 'fountain',
  'tool.pencil': 'pencil',
  'tool.mechanical-pencil': 'mechanical-pencil',
  'tool.marker': 'marker',
  'tool.highlighter': 'highlighter',
  'tool.brush': 'brush',
  'tool.text': 'text',
  'tool.shape': 'shape',
  'tool.line': 'line',
  'tool.arrow': 'arrow',
  'tool.connector': 'connector',
  'tool.node': 'node',
  'tool.container': 'container',
};

interface UseKeyboardShortcutsOptions {
  searchInputRef: React.RefObject<HTMLInputElement | null>;
}

export function useKeyboardShortcuts({
  searchInputRef,
}: UseKeyboardShortcutsOptions): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const ws = useWorkspaceStore.getState();
      const shortcuts = useSettingsStore.getState().settings.shortcuts;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      // Always allow search & save shortcuts even from non-modal inputs
      if (matchesShortcutEvent(e, shortcuts['file.search'])) {
        e.preventDefault();
        if (!ws.sidebarOpen) ws.setSidebarOpen(true);
        requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
        return;
      }

      if (matchesShortcutEvent(e, shortcuts['file.save'])) {
        e.preventDefault();
        void Promise.allSettled([ws.flushSave(), ws.flushPendingSettings()]);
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

      // `?` opens the live Keyboard Shortcuts cheatsheet
      if (e.key === '?' && !mod && !e.altKey) {
        e.preventDefault();
        ws.openModal('shortcuts');
        return;
      }

      const controller = getCanvasController();
      const matchedAction = findMatchingShortcutAction(e, shortcuts);

      if (matchedAction) {
        // Keep `edit.paste` unhandled so the native `paste` listener fires cleanly
        if (matchedAction === 'edit.paste') {
          return;
        }

        const matchedTool = TOOL_ACTION_MAP[matchedAction];
        if (matchedTool) {
          e.preventDefault();
          ws.setActiveTool(matchedTool);
          return;
        }

        switch (matchedAction) {
          case 'edit.undo':
            e.preventDefault();
            controller?.undo();
            return;
          case 'edit.redo':
            e.preventDefault();
            controller?.redo();
            return;
          case 'edit.copy':
            if (ws.selectedObjectIds.length > 0) {
              e.preventDefault();
              controller?.copySelected();
            }
            return;
          case 'edit.duplicate':
            e.preventDefault();
            controller?.duplicateSelected();
            return;
          case 'edit.delete':
            if (ws.selectedObjectIds.length > 0) {
              e.preventDefault();
              controller?.deleteSelected();
            }
            return;
          case 'edit.selectAll':
            e.preventDefault();
            controller?.selectAll();
            return;
          case 'edit.group':
            e.preventDefault();
            controller?.groupSelected();
            return;
          case 'edit.ungroup':
            e.preventDefault();
            controller?.ungroupSelected();
            return;
          case 'view.zoomIn':
            e.preventDefault();
            controller?.zoomIn();
            return;
          case 'view.zoomOut':
            e.preventDefault();
            controller?.zoomOut();
            return;
          case 'view.zoomReset':
            e.preventDefault();
            controller?.resetView();
            return;
          case 'view.fitContent':
            e.preventDefault();
            controller?.fitToContent();
            return;
          case 'view.toggleSidebar':
            e.preventDefault();
            ws.toggleSidebar();
            return;
          case 'view.toggleInspector':
            e.preventDefault();
            ws.toggleInspector();
            return;
          case 'view.focusMode':
            e.preventDefault();
            ws.toggleFocusMode();
            return;
          case 'file.newBoard':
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
              const meta = await lib.createBoard({
                notebookId: nbId,
                sectionId: lib.activeSectionId,
                title: 'Untitled Board',
              });
              await useWorkspaceStore.getState().openBoard(meta.id);
            })();
            return;
          case 'file.export':
            e.preventDefault();
            if (ws.activeDocument) {
              ws.openExportModal({ initialTab: 'pdf' });
            }
            return;
        }
      }

      // Secondary non-conflicting fallbacks
      if (mod) {
        if (key === 'z' && e.shiftKey) {
          e.preventDefault();
          controller?.redo();
          return;
        }
        if (key === 'e' && !e.shiftKey) {
          e.preventDefault();
          if (ws.activeDocument) {
            ws.openExportModal({ initialTab: 'pdf' });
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

      // Legacy single-key pen aliases (only when unbound by user shortcuts)
      const legacyPenAliases: Record<string, ToolId> = {
        p: 'ballpoint',
        m: 'marker',
        b: 'brush',
      };
      const legacyTool = legacyPenAliases[key];
      if (legacyTool) {
        e.preventDefault();
        ws.setActiveTool(legacyTool);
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
