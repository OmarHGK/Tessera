import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Clipboard,
  Copy,
  Download,
  FileCode2,
  Group,
  Image as ImageIcon,
  Lock,
  Maximize,
  RotateCcw,
  Scan,
  Shapes,
  Trash2,
  Ungroup,
  Unlock,
} from 'lucide-react';
import type { CanvasContextMenuEvent } from '../../engine';
import { getCanvasController } from '../../store/canvasBridge';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { copySelectionAsPng, copySelectionAsSvg } from '../../utils/clipboardExport';
import { ContextMenu, type ContextMenuItem } from '../common/ContextMenu';

interface CanvasContextMenuProps {
  event: CanvasContextMenuEvent | null;
  onClose: () => void;
}

export function CanvasContextMenu({ event, onClose }: CanvasContextMenuProps) {
  const activeDocument = useWorkspaceStore((s) => s.activeDocument);
  const openExportModal = useWorkspaceStore((s) => s.openExportModal);

  if (!event || !activeDocument) return null;

  const controller = getCanvasController();
  const hasSelection = event.selectedIds.length > 0;
  const selectedObjects = event.selectedIds
    .map((id) => activeDocument.objects[id])
    .filter(Boolean);
  const anyLocked = selectedObjects.some((o) => o.locked);
  const anyGroup = selectedObjects.some((o) => o.type === 'group');
  const anyUnlockedInk = selectedObjects.some(
    (o) => o.type === 'ink' && !o.locked,
  );

  const handleConvertToShape = () => {
    const converted = controller?.convertInkToShapes() ?? [];
    if (converted.length === 0) {
      useWorkspaceStore.getState().addToast({
        kind: 'info',
        title: 'No geometric shapes detected',
        description:
          'Try selecting a clearer line, arrow, circle, rectangle, triangle, or polygon stroke.',
        durationMs: 3000,
      });
    }
  };

  const items: ContextMenuItem[] = hasSelection
    ? [
        {
          id: 'copy',
          label: 'Copy',
          icon: <Copy size={13} />,
          shortcut: 'Ctrl+C',
          onSelect: () => controller?.copySelected(),
        },
        {
          id: 'copy-png',
          label: 'Copy as PNG',
          icon: <ImageIcon size={13} />,
          onSelect: () => void copySelectionAsPng(activeDocument, event.selectedIds),
        },
        {
          id: 'copy-svg',
          label: 'Copy as SVG',
          icon: <FileCode2 size={13} />,
          onSelect: () => void copySelectionAsSvg(activeDocument, event.selectedIds),
        },
        {
          id: 'duplicate',
          label: 'Duplicate',
          icon: <Copy size={13} />,
          shortcut: 'Ctrl+D',
          onSelect: () => controller?.duplicateSelected(),
        },
        {
          id: 'paste',
          label: 'Paste Here',
          icon: <Clipboard size={13} />,
          shortcut: 'Ctrl+V',
          onSelect: () => controller?.paste(event.worldPoint),
        },
        { id: 'div-1', divider: true },
        ...(event.selectedIds.length >= 2
          ? [
              {
                id: 'group',
                label: 'Group',
                icon: <Group size={13} />,
                shortcut: 'Ctrl+G',
                onSelect: () => controller?.groupSelected(),
              },
            ]
          : []),
        ...(anyGroup
          ? [
              {
                id: 'ungroup',
                label: 'Ungroup',
                icon: <Ungroup size={13} />,
                shortcut: 'Ctrl+Shift+G',
                onSelect: () => controller?.ungroupSelected(),
              },
            ]
          : []),
        ...(anyUnlockedInk
          ? [
              {
                id: 'convert-to-shape',
                label: 'Convert to Shape',
                icon: <Shapes size={13} />,
                onSelect: handleConvertToShape,
              },
            ]
          : []),
        {
          id: 'lock',
          label: anyLocked ? 'Unlock' : 'Lock',
          icon: anyLocked ? <Unlock size={13} /> : <Lock size={13} />,
          onSelect: () => controller?.toggleLockSelected(!anyLocked),
        },
        { id: 'div-2', divider: true },
        {
          id: 'front',
          label: 'Bring to Front',
          icon: <ArrowUpToLine size={13} />,
          onSelect: () => controller?.bringToFront(),
        },
        {
          id: 'forward',
          label: 'Bring Forward',
          icon: <ArrowUp size={13} />,
          shortcut: ']',
          onSelect: () => controller?.bringForward(),
        },
        {
          id: 'backward',
          label: 'Send Backward',
          icon: <ArrowDown size={13} />,
          shortcut: '[',
          onSelect: () => controller?.sendBackward(),
        },
        {
          id: 'back',
          label: 'Send to Back',
          icon: <ArrowDownToLine size={13} />,
          onSelect: () => controller?.sendToBack(),
        },
        { id: 'div-3', divider: true },
        {
          id: 'zoom-sel',
          label: 'Zoom to Selection',
          icon: <Scan size={13} />,
          shortcut: 'Shift+2',
          onSelect: () => controller?.zoomToSelection(),
        },
        {
          id: 'export-sel',
          label: 'Export Selection…',
          icon: <Download size={13} />,
          onSelect: () =>
            openExportModal({
              initialTab: 'pdf',
              scope: 'selected-region',
            }),
        },
        { id: 'div-4', divider: true },
        {
          id: 'delete',
          label: 'Delete',
          icon: <Trash2 size={13} />,
          shortcut: 'Del',
          danger: true,
          onSelect: () => controller?.deleteSelected(),
        },
      ]
    : [
        {
          id: 'paste',
          label: 'Paste Here',
          icon: <Clipboard size={13} />,
          shortcut: 'Ctrl+V',
          onSelect: () => controller?.paste(event.worldPoint),
        },
        {
          id: 'select-all',
          label: 'Select All',
          shortcut: 'Ctrl+A',
          onSelect: () => controller?.selectAll(),
        },
        { id: 'div-1', divider: true },
        {
          id: 'fit',
          label: 'Fit to Content',
          icon: <Maximize size={13} />,
          shortcut: 'Shift+1',
          onSelect: () => controller?.fitToContent(),
        },
        {
          id: 'reset',
          label: 'Reset View (100%)',
          icon: <RotateCcw size={13} />,
          shortcut: 'Ctrl+0',
          onSelect: () => controller?.resetView(),
        },
      ];

  return (
    <ContextMenu
      x={event.clientX}
      y={event.clientY}
      items={items}
      onClose={onClose}
    />
  );
}
