/**
 * OS Clipboard Export Helpers (PNG & SVG)
 *
 * Exports the currently selected canvas objects directly to the system
 * clipboard so users can paste diagrams or handwriting into external apps
 * (Word, PowerPoint, Notion, Slack, Figma, etc.).
 */

import {
  createApiAssetResolver,
  exportBoardToPng,
  exportBoardToSvg,
} from '../export';
import { getTesseraAPI } from '../services/tesseraClient';
import { useWorkspaceStore } from '../store/workspaceStore';
import type { BoardDocument } from '../types/document';

export async function copySelectionAsPng(
  doc: BoardDocument,
  selectedIds: readonly string[],
): Promise<boolean> {
  if (selectedIds.length === 0) return false;
  const ws = useWorkspaceStore.getState();
  try {
    const api = getTesseraAPI();
    const ids = [...selectedIds];
    const pngBytes = await exportBoardToPng(
      doc,
      {
        format: 'png',
        scope: 'selected-region',
        selectedObjectIds: ids,
        scale: 2,
        includeBackground: false,
        transparentBackground: true,
        paddingPx: 16,
      },
      ids,
      createApiAssetResolver(api),
    );
    await api.system.writeClipboardPng(pngBytes);
    ws.addToast({
      kind: 'success',
      title: 'Copied selection as PNG',
      durationMs: 2200,
    });
    return true;
  } catch (err) {
    ws.addToast({
      kind: 'error',
      title: 'Failed to copy selection as PNG',
      description: err instanceof Error ? err.message : 'Clipboard error',
    });
    return false;
  }
}

export async function copySelectionAsSvg(
  doc: BoardDocument,
  selectedIds: readonly string[],
): Promise<boolean> {
  if (selectedIds.length === 0) return false;
  const ws = useWorkspaceStore.getState();
  try {
    const api = getTesseraAPI();
    const ids = [...selectedIds];
    const svg = await exportBoardToSvg(
      doc,
      {
        format: 'svg',
        scope: 'selected-region',
        selectedObjectIds: ids,
        includeBackground: false,
        embedImages: true,
        prettyPrint: true,
        paddingPx: 16,
      },
      ids,
      createApiAssetResolver(api),
    );
    await api.system.writeClipboardText(svg);
    ws.addToast({
      kind: 'success',
      title: 'Copied selection as SVG',
      durationMs: 2200,
    });
    return true;
  } catch (err) {
    ws.addToast({
      kind: 'error',
      title: 'Failed to copy selection as SVG',
      description: err instanceof Error ? err.message : 'Clipboard error',
    });
    return false;
  }
}
