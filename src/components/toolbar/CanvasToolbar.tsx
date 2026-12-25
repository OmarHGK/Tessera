import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Brush,
  ChevronUp,
  Circle,
  CircleDot,
  Copy,
  Diamond,
  Eraser,
  FileCode2,
  FileImage,
  FileText,
  Frame,
  Group,
  Hand,
  Hexagon,
  Highlighter,
  Image as ImageIcon,
  ImagePlus,
  Lasso,
  Lock,
  Minus,
  MousePointer2,
  Palette,
  Pen,
  Pencil,
  PenLine,
  PenTool,
  Shapes,
  Spline,
  Square,
  Trash2,
  Triangle,
  Type,
  Ungroup,
  Unlock,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getCanvasController } from '../../store/canvasBridge';
import { useSettingsStore } from '../../store/settingsStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type {
  CanvasObject,
  ConnectorStyle,
  DiagramNodeKind,
  InkToolPreset,
  ShapeKind,
} from '../../types/document';
import {
  DEFAULT_COLOR_SWATCHES,
  DEFAULT_PEN_PINNED_COLORS,
  isInkTool,
} from '../../types/tools';
import { PenPinnedColorsEditor } from '../common/PenPinnedColorsEditor';
import { Kbd, SegmentedControl, SliderField } from '../common/UiPrimitives';
import { copySelectionAsPng, copySelectionAsSvg } from '../../utils/clipboardExport';

export const PEN_META: readonly {
  id: InkToolPreset;
  label: string;
  shortLabel: string;
  shortcut: string;
  description: string;
  icon: LucideIcon;
}[] = [
  {
    id: 'ballpoint',
    label: 'Ballpoint Pen',
    shortLabel: 'Ballpoint',
    shortcut: '1',
    description: 'Crisp isotropic daily writing nib',
    icon: Pen,
  },
  {
    id: 'fountain',
    label: 'Fountain Pen',
    shortLabel: 'Fountain',
    shortcut: '2',
    description: 'Calligraphic tilt-sensitive elliptical nib',
    icon: PenTool,
  },
  {
    id: 'pencil',
    label: 'Graphite Pencil',
    shortLabel: 'Pencil',
    shortcut: '3',
    description: 'Textured paper-grain shading pencil',
    icon: Pencil,
  },
  {
    id: 'mechanical-pencil',
    label: 'Mechanical Pencil',
    shortLabel: 'Mech 0.5',
    shortcut: '4',
    description: 'Fine constant-width technical drafting lead',
    icon: PenLine,
  },
  {
    id: 'marker',
    label: 'Chisel Marker',
    shortLabel: 'Marker',
    shortcut: '5',
    description: 'Solid bold felt-tip without self-overlap',
    icon: PenTool,
  },
  {
    id: 'highlighter',
    label: 'Highlighter',
    shortLabel: 'Highlight',
    shortcut: '6',
    description: 'Translucent multiply chisel highlighter',
    icon: Highlighter,
  },
  {
    id: 'brush',
    label: 'Brush Pen',
    shortLabel: 'Brush',
    shortcut: '7',
    description: 'Expressive high-dynamic-range tapered ribbon',
    icon: Brush,
  },
];

const SHAPE_OPTIONS: readonly {
  kind: ShapeKind;
  label: string;
  icon: LucideIcon;
}[] = [
  { kind: 'rectangle', label: 'Rectangle', icon: Square },
  { kind: 'rounded-rectangle', label: 'Rounded Rect', icon: Square },
  { kind: 'circle', label: 'Circle', icon: Circle },
  { kind: 'ellipse', label: 'Ellipse', icon: Circle },
  { kind: 'diamond', label: 'Diamond', icon: Diamond },
  { kind: 'triangle', label: 'Triangle', icon: Triangle },
  { kind: 'polygon', label: 'Polygon', icon: Hexagon },
];

const NODE_OPTIONS: readonly { kind: DiagramNodeKind; label: string }[] = [
  { kind: 'process', label: 'Process' },
  { kind: 'decision', label: 'Decision' },
  { kind: 'terminal', label: 'Terminal' },
  { kind: 'data', label: 'Data I/O' },
  { kind: 'database', label: 'Database' },
  { kind: 'document', label: 'Document' },
  { kind: 'card', label: 'Card' },
  { kind: 'note', label: 'Note' },
];

const CONNECTOR_OPTIONS: readonly { style: ConnectorStyle; label: string }[] = [
  { style: 'straight', label: 'Straight' },
  { style: 'elbow', label: 'Elbow' },
  { style: 'curved', label: 'Curved' },
];

const LASER_COLOR_PRESETS: readonly { color: string; label: string }[] = [
  { color: '#EF4444', label: 'Red' },
  { color: '#3B82F6', label: 'Blue' },
  { color: '#22C55E', label: 'Green' },
  { color: '#F59E0B', label: 'Amber' },
  { color: '#A855F7', label: 'Violet' },
];

type OpenPopover =
  | 'pen'
  | 'penColors'
  | 'eraser'
  | 'laser'
  | 'shape'
  | 'connector'
  | 'node'
  | 'insert'
  | null;

interface CanvasToolbarProps {
  onImportImage: () => void;
  onImportPdf: () => void;
}

export function CanvasToolbar({
  onImportImage,
  onImportPdf,
}: CanvasToolbarProps) {
  const activeDocument = useWorkspaceStore((s) => s.activeDocument);
  const toolState = useWorkspaceStore((s) => s.toolState);
  const selectedObjectIds = useWorkspaceStore((s) => s.selectedObjectIds);

  const setActiveTool = useWorkspaceStore((s) => s.setActiveTool);
  const updatePenSettings = useWorkspaceStore((s) => s.updatePenSettings);
  const updateEraserSettings = useWorkspaceStore((s) => s.updateEraserSettings);
  const updateLaserSettings = useWorkspaceStore((s) => s.updateLaserSettings);
  const updateShapeDefaults = useWorkspaceStore((s) => s.updateShapeDefaults);
  const updateConnectorDefaults = useWorkspaceStore(
    (s) => s.updateConnectorDefaults,
  );
  const updateNodeDefaults = useWorkspaceStore((s) => s.updateNodeDefaults);

  const laserShortcut = useSettingsStore(
    (s) => s.settings.shortcuts['tool.laser'] ?? 'K',
  );

  const updatePenPinnedColor = useSettingsStore((s) => s.updatePenPinnedColor);
  const addPenPinnedColor = useSettingsStore((s) => s.addPenPinnedColor);
  const removePenPinnedColor = useSettingsStore((s) => s.removePenPinnedColor);
  const resetPenPinnedColors = useSettingsStore((s) => s.resetPenPinnedColors);
  const shapeDetectionMode = useSettingsStore(
    (s) => s.settings.canvasDefaults.shapeDetectionMode ?? 'hold',
  );
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  const [openPopover, setOpenPopover] = useState<OpenPopover>(null);
  const [editingSlotIndex, setEditingSlotIndex] = useState(0);
  const dockRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (dockRef.current && !dockRef.current.contains(e.target as Node)) {
        setOpenPopover(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) setOpenPopover(null);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  if (!activeDocument) return null;

  const { activeTool, lastInkTool } = toolState;
  const currentInkTool: InkToolPreset = isInkTool(activeTool)
    ? activeTool
    : lastInkTool;
  const activePen = toolState.pens[currentInkTool];
  const activePenPinnedColors =
    toolState.penPinnedColors?.[currentInkTool] ??
    DEFAULT_PEN_PINNED_COLORS[currentInkTool];
  const activePenMeta =
    PEN_META.find((p) => p.id === currentInkTool) ?? PEN_META[0];
  const ActivePenIcon = activePenMeta.icon;

  // Selected objects metadata for contextual selection bar
  const selectedObjects: CanvasObject[] = selectedObjectIds
    .map((id) => activeDocument.objects[id])
    .filter((o): o is CanvasObject => Boolean(o));

  const anyLocked = selectedObjects.some((o) => o.locked);
  const anyGroup = selectedObjects.some((o) => o.type === 'group');
  const canGroup = selectedObjects.length >= 2;

  const applyQuickColorToSelection = (color: string) => {
    const controller = getCanvasController();
    if (!controller || selectedObjects.length === 0) return;
    const patches: Record<string, Partial<CanvasObject>> = {};
    for (const obj of selectedObjects) {
      if (obj.type === 'ink' || obj.type === 'text') {
        patches[obj.id] = { color } as Partial<CanvasObject>;
      } else if (obj.type === 'node') {
        patches[obj.id] = { headerColor: color } as Partial<CanvasObject>;
      } else if (
        obj.type === 'shape' ||
        obj.type === 'line' ||
        obj.type === 'arrow' ||
        obj.type === 'connector' ||
        obj.type === 'container'
      ) {
        patches[obj.id] = { stroke: color } as Partial<CanvasObject>;
      }
    }
    if (Object.keys(patches).length > 0) {
      controller.updateObjects(patches, { label: 'Change Color' });
    }
  };

  const togglePopover = (p: Exclude<OpenPopover, null>) => {
    setOpenPopover((prev) => (prev === p ? null : p));
  };

  const toolBtnClass = (active: boolean) =>
    `relative inline-flex h-8 w-8 items-center justify-center rounded-[7px] transition-colors duration-100 ${
      active
        ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] ring-1 ring-[var(--accent-border)]'
        : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
    }`;

  return (
    <div
      ref={dockRef}
      className="pointer-events-none absolute bottom-4 left-1/2 flex -translate-x-1/2 flex-col items-center gap-2"
      style={{ zIndex: 'var(--z-floating-toolbar)' }}
    >
      {/* Contextual Floating Bar: Selection actions OR Active Tool quick settings */}
      {selectedObjects.length > 0 ? (
        <div
          className="tessera-float pointer-events-auto flex items-center gap-1 rounded-[var(--radius-md)] px-2 py-1"
          role="toolbar"
          aria-label="Selection quick actions"
        >
          <span className="font-mono-tech mr-1 rounded-[4px] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
            {selectedObjects.length}
          </span>

          {/* Quick color swatches */}
          <div className="flex items-center gap-1 px-1">
            {DEFAULT_COLOR_SWATCHES.slice(0, 6).map((hex) => (
              <button
                key={hex}
                type="button"
                title={`Apply ${hex}`}
                onClick={() => applyQuickColorToSelection(hex)}
                className="h-4 w-4 rounded-full border border-black/15 transition-transform hover:scale-110"
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>

          <span className="mx-0.5 h-4 w-px bg-[var(--border-subtle)]" />

          <button
            type="button"
            title="Duplicate (Ctrl+D)"
            onClick={() => getCanvasController()?.duplicateSelected()}
            className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <Copy size={13} />
          </button>

          <button
            type="button"
            title="Copy as PNG"
            aria-label="Copy selection as PNG"
            onClick={() => void copySelectionAsPng(activeDocument, selectedObjectIds)}
            className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <ImageIcon size={13} />
          </button>

          <button
            type="button"
            title="Copy as SVG"
            aria-label="Copy selection as SVG"
            onClick={() => void copySelectionAsSvg(activeDocument, selectedObjectIds)}
            className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <FileCode2 size={13} />
          </button>

          {canGroup && (
            <button
              type="button"
              title="Group Selection (Ctrl+G)"
              onClick={() => getCanvasController()?.groupSelected()}
              className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              <Group size={13} />
            </button>
          )}

          {anyGroup && (
            <button
              type="button"
              title="Ungroup (Ctrl+Shift+G)"
              onClick={() => getCanvasController()?.ungroupSelected()}
              className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              <Ungroup size={13} />
            </button>
          )}

          <button
            type="button"
            title={anyLocked ? 'Unlock Selection' : 'Lock Selection'}
            onClick={() => getCanvasController()?.toggleLockSelected(!anyLocked)}
            className={`inline-flex h-6 w-6 items-center justify-center rounded-[5px] ${
              anyLocked
                ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            {anyLocked ? <Unlock size={13} /> : <Lock size={13} />}
          </button>

          <button
            type="button"
            title="Bring Forward (])"
            onClick={() => getCanvasController()?.bringForward()}
            className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <ArrowUp size={13} />
          </button>

          <button
            type="button"
            title="Send Backward ([)"
            onClick={() => getCanvasController()?.sendBackward()}
            className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <ArrowDown size={13} />
          </button>

          <span className="mx-0.5 h-4 w-px bg-[var(--border-subtle)]" />

          <button
            type="button"
            title="Delete Selection (Del)"
            onClick={() => getCanvasController()?.deleteSelected()}
            className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--status-danger)] hover:bg-[var(--status-danger-soft)]"
          >
            <Trash2 size={13} />
          </button>
        </div>
      ) : isInkTool(activeTool) ? (
        <div className="pointer-events-auto relative flex flex-col items-center">
          {openPopover === 'penColors' && (
            <div className="tessera-float absolute bottom-full left-1/2 mb-2 w-[264px] -translate-x-1/2 rounded-[var(--radius-md)] p-2.5">
              <PenPinnedColorsEditor
                penTool={currentInkTool}
                penLabel={activePenMeta.shortLabel}
                activeColor={activePen.color}
                pinnedColors={activePenPinnedColors}
                initialSlotIndex={editingSlotIndex}
                onSelectActiveColor={(color) =>
                  updatePenSettings(currentInkTool, { color })
                }
                onUpdateSlot={(index, color) => {
                  void updatePenPinnedColor(currentInkTool, index, color);
                }}
                onAddSlot={(color) => {
                  void addPenPinnedColor(currentInkTool, color);
                }}
                onRemoveSlot={(index) => {
                  void removePenPinnedColor(currentInkTool, index);
                }}
                onReset={() => {
                  void resetPenPinnedColors(currentInkTool);
                }}
                onClose={() => setOpenPopover(null)}
              />
            </div>
          )}

          <div
            className="tessera-float flex items-center gap-2 rounded-[var(--radius-md)] px-2.5 py-1"
            data-testid="ink-quick-bar"
          >
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">
              {activePenMeta.shortLabel}
            </span>
            <div className="flex items-center gap-1">
              {activePenPinnedColors.map((hex, index) => (
                <button
                  key={`${currentInkTool}-${index}`}
                  type="button"
                  title={`${hex} — click to select, right-click to edit`}
                  aria-label={`Select ${activePenMeta.shortLabel} pinned color ${hex}`}
                  aria-pressed={
                    activePen.color.toLowerCase() === hex.toLowerCase()
                  }
                  onClick={() =>
                    updatePenSettings(currentInkTool, { color: hex })
                  }
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setEditingSlotIndex(index);
                    setOpenPopover('penColors');
                  }}
                  className={`h-4 w-4 rounded-full border transition-transform hover:scale-110 ${
                    activePen.color.toLowerCase() === hex.toLowerCase()
                      ? 'border-transparent ring-2 ring-[var(--accent-primary)] ring-offset-1 ring-offset-[var(--surface-panel)]'
                      : 'border-black/15'
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
              <button
                type="button"
                title={`Edit ${activePenMeta.shortLabel} pinned colors`}
                aria-label={`Edit ${activePenMeta.shortLabel} pinned colors`}
                aria-pressed={openPopover === 'penColors'}
                onClick={() => {
                  const activeIdx = activePenPinnedColors.findIndex(
                    (c) => c.toLowerCase() === activePen.color.toLowerCase(),
                  );
                  setEditingSlotIndex(activeIdx >= 0 ? activeIdx : 0);
                  togglePopover('penColors');
                }}
                className={`ml-0.5 inline-flex h-5 w-5 items-center justify-center rounded-[5px] transition-colors ${
                  openPopover === 'penColors'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] ring-1 ring-[var(--accent-border)]'
                    : 'text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Palette size={11.5} />
              </button>
            </div>
            <span className="h-3.5 w-px bg-[var(--border-subtle)]" />
            <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
              <input
                type="range"
                min={0.5}
                max={currentInkTool === 'highlighter' ? 40 : 24}
                step={0.5}
                value={activePen.size}
                onChange={(e) =>
                  updatePenSettings(currentInkTool, {
                    size: parseFloat(e.target.value),
                  })
                }
                aria-label="Pen stroke size"
                className="h-1 w-16 cursor-pointer accent-[var(--accent-primary)]"
              />
              <span className="font-mono-tech w-9 text-right text-[10.5px] text-[var(--text-primary)]">
                {activePen.size.toFixed(1)}px
              </span>
            </label>
            <span className="h-3.5 w-px bg-[var(--border-subtle)]" />
            <button
              type="button"
              aria-label="Auto-detect shapes"
              aria-pressed={shapeDetectionMode === 'auto'}
              title={
                shapeDetectionMode === 'auto'
                  ? 'Auto-detect shapes: On (click to switch to Draw & Hold)'
                  : shapeDetectionMode === 'hold'
                    ? 'Auto-detect shapes: Draw & Hold (click to switch to Auto)'
                    : 'Auto-detect shapes: Off (click to switch to Auto)'
              }
              onClick={() => {
                void updateSettings({
                  canvasDefaults: {
                    shapeDetectionMode:
                      shapeDetectionMode === 'auto' ? 'hold' : 'auto',
                  },
                });
              }}
              className={`inline-flex h-5 items-center gap-1 rounded-[5px] px-1.5 text-[10.5px] font-medium transition-colors ${
                shapeDetectionMode === 'auto'
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] ring-1 ring-[var(--accent-border)]'
                  : 'text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Shapes size={12.5} />
              <span>Auto</span>
            </button>
          </div>
        </div>
      ) : activeTool === 'connector' ? (
        <div className="tessera-float pointer-events-auto flex items-center gap-1.5 rounded-[var(--radius-md)] px-2 py-1">
          <span className="px-1 text-[11px] text-[var(--text-tertiary)]">
            Route
          </span>
          {CONNECTOR_OPTIONS.map((opt) => (
            <button
              key={opt.style}
              type="button"
              onClick={() =>
                updateConnectorDefaults({ connectorStyle: opt.style })
              }
              className={`rounded-[5px] px-2 py-0.5 text-[11px] font-medium transition-colors ${
                toolState.connector.connectorStyle === opt.style
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      ) : null}

      {/* Main Floating Toolbar Dock */}
      <div
        role="toolbar"
        aria-label="Canvas Tools"
        className="tessera-float pointer-events-auto relative flex items-center gap-1 rounded-[var(--radius-lg)] px-2 py-1.5"
      >
        {/* Group 1: Selection & Navigation */}
        <button
          type="button"
          title="Select (V)"
          aria-label="Select tool"
          aria-pressed={activeTool === 'select'}
          onClick={() => {
            setActiveTool('select');
            setOpenPopover(null);
          }}
          className={toolBtnClass(activeTool === 'select')}
        >
          <MousePointer2 size={15.5} />
        </button>

        <button
          type="button"
          title="Hand / Pan (H or Space)"
          aria-label="Hand tool"
          aria-pressed={activeTool === 'hand'}
          onClick={() => {
            setActiveTool('hand');
            setOpenPopover(null);
          }}
          className={toolBtnClass(activeTool === 'hand')}
        >
          <Hand size={15.5} />
        </button>

        <button
          type="button"
          title="Freeform Lasso Select (L)"
          aria-label="Lasso selection tool"
          aria-pressed={activeTool === 'lasso'}
          onClick={() => {
            setActiveTool('lasso');
            setOpenPopover(null);
          }}
          className={toolBtnClass(activeTool === 'lasso')}
        >
          <Lasso size={15.5} />
        </button>

        {/* Eraser with quick popover */}
        <div className="relative flex items-center">
          <button
            type="button"
            title={`Eraser (${toolState.eraser.mode === 'stroke' ? 'Stroke' : 'Object'}) (E)`}
            aria-label="Eraser tool"
            aria-pressed={activeTool === 'eraser'}
            onClick={() => {
              if (activeTool === 'eraser') {
                togglePopover('eraser');
              } else {
                setActiveTool('eraser');
                setOpenPopover(null);
              }
            }}
            className={toolBtnClass(activeTool === 'eraser')}
          >
            <Eraser size={15.5} />
            <ChevronUp
              size={8}
              className="absolute right-0.5 bottom-0.5 opacity-60"
            />
          </button>

          {openPopover === 'eraser' && (
            <div className="tessera-float absolute bottom-full left-0 mb-2.5 w-[228px] rounded-[var(--radius-md)] p-3">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                Eraser Mode
              </div>
              <SegmentedControl
                size="xs"
                value={toolState.eraser.mode}
                options={[
                  { value: 'stroke', label: 'Stroke' },
                  { value: 'object', label: 'Whole Object' },
                ]}
                onChange={(mode) => updateEraserSettings({ mode })}
              />
              <div className="mt-3">
                <SliderField
                  label="Eraser Radius"
                  value={toolState.eraser.size}
                  min={6}
                  max={64}
                  step={2}
                  unit="px"
                  onChange={(size) => updateEraserSettings({ size })}
                />
              </div>
              <label className="mt-2.5 flex cursor-pointer items-center justify-between text-[11.5px] text-[var(--text-secondary)]">
                <span>Erase ink &amp; drawn figures only</span>
                <input
                  type="checkbox"
                  checked={toolState.eraser.eraseInkOnly}
                  onChange={(e) =>
                    updateEraserSettings({ eraseInkOnly: e.target.checked })
                  }
                  className="accent-[var(--accent-primary)]"
                />
              </label>
            </div>
          )}
        </div>

        {/* Fading Laser Pointer with quick popover */}
        <div className="relative flex items-center">
          <button
            type="button"
            title={`Laser Pointer (${laserShortcut})`}
            aria-label="Laser pointer tool"
            aria-pressed={activeTool === 'laser'}
            onClick={() => {
              if (activeTool === 'laser') {
                togglePopover('laser');
              } else {
                setActiveTool('laser');
                setOpenPopover(null);
              }
            }}
            className={toolBtnClass(activeTool === 'laser')}
          >
            <CircleDot
              size={15.5}
              style={
                activeTool === 'laser'
                  ? { color: toolState.laser.color }
                  : undefined
              }
            />
            <ChevronUp
              size={8}
              className="absolute right-0.5 bottom-0.5 opacity-60"
            />
          </button>

          {openPopover === 'laser' && (
            <div className="tessera-float absolute bottom-full left-0 mb-2.5 w-[224px] rounded-[var(--radius-md)] p-3">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                Laser Pointer
              </div>
              <div className="mb-3 flex items-center gap-1.5">
                {LASER_COLOR_PRESETS.map((preset) => {
                  const selected =
                    toolState.laser.color.toUpperCase() ===
                    preset.color.toUpperCase();
                  return (
                    <button
                      key={preset.color}
                      type="button"
                      title={preset.label}
                      aria-label={`Laser color ${preset.label}`}
                      onClick={() =>
                        updateLaserSettings({ color: preset.color })
                      }
                      className={`h-5 w-5 rounded-full border transition-transform hover:scale-110 ${
                        selected
                          ? 'ring-2 ring-[var(--accent-primary)] ring-offset-1 ring-offset-[var(--surface-panel)] border-white'
                          : 'border-black/15'
                      }`}
                      style={{ backgroundColor: preset.color }}
                    />
                  );
                })}
              </div>
              <div className="space-y-2.5">
                <SliderField
                  label="Dot Size"
                  value={toolState.laser.size}
                  min={3}
                  max={16}
                  step={1}
                  unit="px"
                  onChange={(size) => updateLaserSettings({ size })}
                />
                <SliderField
                  label="Fade Duration"
                  value={toolState.laser.fadeDurationMs}
                  min={400}
                  max={2500}
                  step={100}
                  unit="ms"
                  onChange={(fadeDurationMs) =>
                    updateLaserSettings({ fadeDurationMs })
                  }
                />
              </div>
            </div>
          )}
        </div>

        <span className="mx-1 h-5 w-px bg-[var(--border-subtle)]" />

        {/* Group 2: 7-Pen Drawing Switcher */}
        <div className="relative flex items-center">
          <button
            type="button"
            title={`${activePenMeta.label} (${activePenMeta.shortcut}) — click again for all 7 pens`}
            aria-label="Drawing pen switcher"
            aria-pressed={isInkTool(activeTool)}
            onClick={() => {
              if (isInkTool(activeTool)) {
                togglePopover('pen');
              } else {
                setActiveTool(currentInkTool);
                setOpenPopover(null);
              }
            }}
            className={`relative inline-flex h-8 items-center gap-1.5 rounded-[7px] px-2 transition-colors ${
              isInkTool(activeTool)
                ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] ring-1 ring-[var(--accent-border)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            <ActivePenIcon size={15} />
            <span
              className="h-2.5 w-2.5 rounded-full border border-black/20"
              style={{ backgroundColor: activePen.color }}
            />
            <ChevronUp size={10} className="opacity-65" />
          </button>

          {openPopover === 'pen' && (
            <div className="tessera-float absolute bottom-full left-1/2 mb-2.5 w-[292px] -translate-x-1/2 rounded-[var(--radius-md)] p-2.5">
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                  Drawing Instruments
                </span>
                <span className="font-mono-tech text-[10px] text-[var(--text-tertiary)]">
                  Keys 1–7
                </span>
              </div>
              <div className="space-y-1">
                {PEN_META.map((pen) => {
                  const PenIcon = pen.icon;
                  const settings = toolState.pens[pen.id];
                  const selected = activeTool === pen.id;
                  const strokePreviewH = Math.max(
                    1.5,
                    Math.min(10, settings.size * 0.65),
                  );
                  return (
                    <button
                      key={pen.id}
                      type="button"
                      onClick={() => {
                        setActiveTool(pen.id);
                        setOpenPopover(null);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-left transition-colors ${
                        selected
                          ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <PenIcon
                          size={14}
                          className={
                            selected
                              ? 'text-[var(--accent-primary)]'
                              : 'text-[var(--text-tertiary)]'
                          }
                        />
                        <div className="min-w-0">
                          <div className="text-[12px] font-medium leading-tight">
                            {pen.label}
                          </div>
                          <div className="truncate text-[10.5px] text-[var(--text-tertiary)]">
                            {pen.description}
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <svg
                          width="36"
                          height="14"
                          viewBox="0 0 36 14"
                          aria-hidden="true"
                        >
                          <path
                            d="M 2 9 Q 12 3, 18 7 T 34 6"
                            fill="none"
                            stroke={settings.color}
                            strokeOpacity={settings.opacity}
                            strokeWidth={strokePreviewH}
                            strokeLinecap="round"
                          />
                        </svg>
                        <Kbd>{pen.shortcut}</Kbd>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <span className="mx-1 h-5 w-px bg-[var(--border-subtle)]" />

        {/* Group 3: Diagramming & Structured Objects */}
        <button
          type="button"
          title="Text Block (T)"
          aria-label="Text tool"
          aria-pressed={activeTool === 'text'}
          onClick={() => {
            setActiveTool('text');
            setOpenPopover(null);
          }}
          className={toolBtnClass(activeTool === 'text')}
        >
          <Type size={15.5} />
        </button>

        {/* Shapes Popover */}
        <div className="relative">
          <button
            type="button"
            title="Shapes (R)"
            aria-label="Shape tool"
            aria-pressed={activeTool === 'shape'}
            onClick={() => {
              if (activeTool === 'shape') {
                togglePopover('shape');
              } else {
                setActiveTool('shape');
                setOpenPopover(null);
              }
            }}
            className={toolBtnClass(activeTool === 'shape')}
          >
            <Shapes size={15.5} />
            <ChevronUp
              size={8}
              className="absolute right-0.5 bottom-0.5 opacity-60"
            />
          </button>

          {openPopover === 'shape' && (
            <div className="tessera-float absolute bottom-full left-1/2 mb-2.5 w-[216px] -translate-x-1/2 rounded-[var(--radius-md)] p-2">
              <div className="mb-1.5 px-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                Geometric Shapes
              </div>
              <div className="grid grid-cols-2 gap-1">
                {SHAPE_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = toolState.shape.shapeKind === opt.kind;
                  return (
                    <button
                      key={opt.kind}
                      type="button"
                      onClick={() => {
                        updateShapeDefaults({ shapeKind: opt.kind });
                        setActiveTool('shape');
                        setOpenPopover(null);
                      }}
                      className={`flex items-center gap-1.5 rounded-[5px] px-2 py-1.5 text-[11.5px] transition-colors ${
                        active
                          ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent-primary)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Icon size={13} />
                      <span className="truncate">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          title="Line (I)"
          aria-label="Line tool"
          aria-pressed={activeTool === 'line'}
          onClick={() => {
            setActiveTool('line');
            setOpenPopover(null);
          }}
          className={toolBtnClass(activeTool === 'line')}
        >
          <Minus size={15.5} />
        </button>

        <button
          type="button"
          title="Arrow (A)"
          aria-label="Arrow tool"
          aria-pressed={activeTool === 'arrow'}
          onClick={() => {
            setActiveTool('arrow');
            setOpenPopover(null);
          }}
          className={toolBtnClass(activeTool === 'arrow')}
        >
          <ArrowUpRight size={15.5} />
        </button>

        {/* Connector Popover */}
        <div className="relative">
          <button
            type="button"
            title="Smart Connector (C)"
            aria-label="Connector tool"
            aria-pressed={activeTool === 'connector'}
            onClick={() => {
              if (activeTool === 'connector') {
                togglePopover('connector');
              } else {
                setActiveTool('connector');
                setOpenPopover(null);
              }
            }}
            className={toolBtnClass(activeTool === 'connector')}
          >
            <Spline size={15.5} />
            <ChevronUp
              size={8}
              className="absolute right-0.5 bottom-0.5 opacity-60"
            />
          </button>

          {openPopover === 'connector' && (
            <div className="tessera-float absolute bottom-full left-1/2 mb-2.5 w-[176px] -translate-x-1/2 rounded-[var(--radius-md)] p-2">
              <div className="mb-1.5 px-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                Connector Routing
              </div>
              <div className="space-y-0.5">
                {CONNECTOR_OPTIONS.map((opt) => (
                  <button
                    key={opt.style}
                    type="button"
                    onClick={() => {
                      updateConnectorDefaults({ connectorStyle: opt.style });
                      setActiveTool('connector');
                      setOpenPopover(null);
                    }}
                    className={`flex w-full items-center justify-between rounded-[5px] px-2 py-1.5 text-[12px] ${
                      toolState.connector.connectorStyle === opt.style
                        ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Diagram Node Popover */}
        <div className="relative">
          <button
            type="button"
            title="Diagram Node (N)"
            aria-label="Diagram Node tool"
            aria-pressed={activeTool === 'node'}
            onClick={() => {
              if (activeTool === 'node') {
                togglePopover('node');
              } else {
                setActiveTool('node');
                setOpenPopover(null);
              }
            }}
            className={toolBtnClass(activeTool === 'node')}
          >
            <Workflow size={15.5} />
            <ChevronUp
              size={8}
              className="absolute right-0.5 bottom-0.5 opacity-60"
            />
          </button>

          {openPopover === 'node' && (
            <div className="tessera-float absolute bottom-full left-1/2 mb-2.5 w-[212px] -translate-x-1/2 rounded-[var(--radius-md)] p-2">
              <div className="mb-1.5 px-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                Diagram Nodes
              </div>
              <div className="grid grid-cols-2 gap-1">
                {NODE_OPTIONS.map((opt) => (
                  <button
                    key={opt.kind}
                    type="button"
                    onClick={() => {
                      updateNodeDefaults({ nodeKind: opt.kind });
                      setActiveTool('node');
                      setOpenPopover(null);
                    }}
                    className={`rounded-[5px] px-2 py-1.5 text-left text-[11.5px] transition-colors ${
                      toolState.node.nodeKind === opt.kind
                        ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          title="Spatial Container Frame (F)"
          aria-label="Container tool"
          aria-pressed={activeTool === 'container'}
          onClick={() => {
            setActiveTool('container');
            setOpenPopover(null);
          }}
          className={toolBtnClass(activeTool === 'container')}
        >
          <Frame size={15.5} />
        </button>

        {/* Insert Image / PDF Popover */}
        <div className="relative">
          <button
            type="button"
            title="Insert Image or PDF Pages"
            aria-label="Insert media"
            aria-pressed={activeTool === 'image'}
            onClick={() => togglePopover('insert')}
            className={toolBtnClass(
              activeTool === 'image' || openPopover === 'insert',
            )}
          >
            <ImagePlus size={15.5} />
          </button>

          {openPopover === 'insert' && (
            <div className="tessera-float absolute right-0 bottom-full mb-2.5 w-[204px] rounded-[var(--radius-md)] py-1">
              <button
                type="button"
                onClick={() => {
                  setOpenPopover(null);
                  onImportImage();
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
              >
                <FileImage size={13.5} className="text-[var(--text-secondary)]" />
                <span>Insert Image File…</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenPopover(null);
                  onImportPdf();
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
              >
                <FileText size={13.5} className="text-[var(--text-secondary)]" />
                <span>Import PDF Pages…</span>
              </button>
              <div className="my-1 border-t border-[var(--border-subtle)]" />
              <button
                type="button"
                onClick={() => {
                  setActiveTool('image');
                  setOpenPopover(null);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              >
                <ImagePlus size={13} />
                <span>Click-to-Place Image Tool</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
