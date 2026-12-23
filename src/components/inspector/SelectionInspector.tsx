import {
  AlignCenter,
  AlignCenterVertical,
  AlignEndVertical,
  AlignLeft,
  AlignRight,
  AlignStartVertical,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Copy,
  Group,
  Lock,
  Shapes,
  Trash2,
  Ungroup,
  Unlock,
} from 'lucide-react';
import { getCanvasController } from '../../store/canvasBridge';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type {
  ArrowheadStyle,
  CanvasObject,
  ConnectorStyle,
  DiagramNodeKind,
  ShapeKind,
  StrokeStyle,
  TextAlign,
} from '../../types/document';
import {
  ColorSwatchPicker,
  IconButton,
  NumberField,
  SectionHeader,
  SegmentedControl,
  SliderField,
} from '../common/UiPrimitives';

const ARROWHEAD_OPTIONS: readonly { value: ArrowheadStyle; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'filled-arrow', label: 'Filled Arrow' },
  { value: 'arrow', label: 'Open Arrow' },
  { value: 'triangle', label: 'Triangle' },
  { value: 'diamond', label: 'Diamond' },
  { value: 'circle', label: 'Circle' },
  { value: 'bar', label: 'Bar' },
];

export function SelectionInspector() {
  const activeDocument = useWorkspaceStore((s) => s.activeDocument);
  const selectedObjectIds = useWorkspaceStore((s) => s.selectedObjectIds);

  if (!activeDocument || selectedObjectIds.length === 0) {
    return (
      <div className="px-3 py-8 text-center">
        <p className="text-[12px] font-medium text-[var(--text-secondary)]">
          No objects selected
        </p>
        <p className="mt-1 text-[11px] text-[var(--text-tertiary)]">
          Select one or more items on the canvas with the Select or Lasso tool
          to inspect and edit their properties.
        </p>
      </div>
    );
  }

  const objects: CanvasObject[] = selectedObjectIds
    .map((id) => activeDocument.objects[id])
    .filter((o): o is CanvasObject => Boolean(o));

  if (objects.length === 0) return null;

  const primary = objects[0];
  const isSingle = objects.length === 1;
  const anyLocked = objects.some((o) => o.locked);
  const anyGroup = objects.some((o) => o.type === 'group');
  const anyUnlockedInk = objects.some((o) => o.type === 'ink' && !o.locked);

  const handleConvertToShape = () => {
    const converted = getCanvasController()?.convertInkToShapes() ?? [];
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

  const patchSelected = (
    patch: Partial<CanvasObject> | ((obj: CanvasObject) => Partial<CanvasObject>),
    label = 'Update Property',
  ) => {
    const controller = getCanvasController();
    const map: Record<string, Partial<CanvasObject>> = {};
    for (const obj of objects) {
      map[obj.id] = typeof patch === 'function' ? patch(obj) : patch;
    }
    if (controller) {
      controller.updateObjects(map, { label });
    } else {
      // Pure store fallback if canvas controller not mounted (e.g. unit tests)
      const nextObjects = { ...activeDocument.objects };
      for (const [id, p] of Object.entries(map)) {
        const cur = nextObjects[id];
        if (cur) {
          nextObjects[id] = {
            ...cur,
            ...p,
            updatedAt: new Date().toISOString(),
          } as CanvasObject;
        }
      }
      useWorkspaceStore
        .getState()
        .applyDocumentChange({ ...activeDocument, objects: nextObjects });
    }
  };

  // Align & Distribute helpers
  const alignSelection = (
    edge: 'left' | 'center-h' | 'right' | 'top' | 'middle-v' | 'bottom',
  ) => {
    if (objects.length < 2) return;
    const minX = Math.min(...objects.map((o) => o.x));
    const maxX = Math.max(...objects.map((o) => o.x + o.width));
    const minY = Math.min(...objects.map((o) => o.y));
    const maxY = Math.max(...objects.map((o) => o.y + o.height));
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    patchSelected((o) => {
      if (o.locked) return {};
      switch (edge) {
        case 'left':
          return { x: minX };
        case 'center-h':
          return { x: centerX - o.width / 2 };
        case 'right':
          return { x: maxX - o.width };
        case 'top':
          return { y: minY };
        case 'middle-v':
          return { y: centerY - o.height / 2 };
        case 'bottom':
          return { y: maxY - o.height };
      }
    }, 'Align Objects');
  };

  const distributeSelection = (axis: 'h' | 'v') => {
    if (objects.length < 3) return;
    const sorted = [...objects].sort((a, b) =>
      axis === 'h' ? a.x - b.x : a.y - b.y,
    );
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const totalSpan =
      axis === 'h'
        ? last.x + last.width - first.x
        : last.y + last.height - first.y;
    const totalSize = sorted.reduce(
      (sum, o) => sum + (axis === 'h' ? o.width : o.height),
      0,
    );
    const gap = (totalSpan - totalSize) / (sorted.length - 1);

    const nextPos = new Map<string, number>();
    let cursor = axis === 'h' ? first.x : first.y;
    for (const o of sorted) {
      nextPos.set(o.id, cursor);
      cursor += (axis === 'h' ? o.width : o.height) + gap;
    }

    patchSelected((o) => {
      if (o.locked) return {};
      const pos = nextPos.get(o.id);
      if (pos === undefined) return {};
      return axis === 'h' ? { x: pos } : { y: pos };
    }, 'Distribute Objects');
  };

  const rotationDeg = Math.round(((primary.rotation ?? 0) * 180) / Math.PI);

  return (
    <div className="space-y-4">
      {/* Header & Quick Actions */}
      <div>
        <SectionHeader
          title={isSingle ? primary.type : `${objects.length} Objects`}
          right={
            <div className="flex items-center gap-0.5">
              <IconButton
                label="Duplicate"
                shortcut="Ctrl+D"
                size="xs"
                onClick={() => getCanvasController()?.duplicateSelected()}
              >
                <Copy size={12.5} />
              </IconButton>
              {objects.length >= 2 && (
                <IconButton
                  label="Group"
                  shortcut="Ctrl+G"
                  size="xs"
                  onClick={() => getCanvasController()?.groupSelected()}
                >
                  <Group size={12.5} />
                </IconButton>
              )}
              {anyGroup && (
                <IconButton
                  label="Ungroup"
                  shortcut="Ctrl+Shift+G"
                  size="xs"
                  onClick={() => getCanvasController()?.ungroupSelected()}
                >
                  <Ungroup size={12.5} />
                </IconButton>
              )}
              <IconButton
                label={anyLocked ? 'Unlock' : 'Lock'}
                size="xs"
                active={anyLocked}
                onClick={() =>
                  getCanvasController()?.toggleLockSelected(!anyLocked)
                }
              >
                {anyLocked ? <Unlock size={12.5} /> : <Lock size={12.5} />}
              </IconButton>
              <IconButton
                label="Delete"
                shortcut="Del"
                size="xs"
                danger
                onClick={() => getCanvasController()?.deleteSelected()}
              >
                <Trash2 size={12.5} />
              </IconButton>
            </div>
          }
        />

        {/* Transform & Geometry */}
        <div className="grid grid-cols-2 gap-1.5">
          <NumberField
            label="X"
            value={primary.x}
            onChange={(x) => patchSelected({ x }, 'Move Object')}
          />
          <NumberField
            label="Y"
            value={primary.y}
            onChange={(y) => patchSelected({ y }, 'Move Object')}
          />
          <NumberField
            label="W"
            value={primary.width}
            min={1}
            onChange={(width) => patchSelected({ width }, 'Resize Object')}
          />
          <NumberField
            label="H"
            value={primary.height}
            min={1}
            onChange={(height) => patchSelected({ height }, 'Resize Object')}
          />
        </div>

        <div className="mt-2 grid grid-cols-2 gap-1.5">
          <NumberField
            label="Rot"
            value={rotationDeg}
            min={-360}
            max={360}
            unit="°"
            onChange={(deg) =>
              patchSelected({ rotation: (deg * Math.PI) / 180 }, 'Rotate Object')
            }
          />
          <NumberField
            label="Op"
            value={Math.round(primary.opacity * 100)}
            min={5}
            max={100}
            unit="%"
            onChange={(pct) =>
              patchSelected({ opacity: pct / 100 }, 'Change Opacity')
            }
          />
        </div>
      </div>

      {/* Layer Order & Multi-Object Alignment */}
      <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
        <SectionHeader title="Arrange" />
        <div className="flex items-center justify-between gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-1">
          <IconButton
            label="Send to Back"
            size="xs"
            onClick={() => getCanvasController()?.sendToBack()}
          >
            <ArrowDownToLine size={13} />
          </IconButton>
          <IconButton
            label="Send Backward"
            shortcut="["
            size="xs"
            onClick={() => getCanvasController()?.sendBackward()}
          >
            <ArrowDown size={13} />
          </IconButton>
          <IconButton
            label="Bring Forward"
            shortcut="]"
            size="xs"
            onClick={() => getCanvasController()?.bringForward()}
          >
            <ArrowUp size={13} />
          </IconButton>
          <IconButton
            label="Bring to Front"
            size="xs"
            onClick={() => getCanvasController()?.bringToFront()}
          >
            <ArrowUpToLine size={13} />
          </IconButton>
        </div>

        {objects.length >= 2 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-1">
              <IconButton
                label="Align Left"
                size="xs"
                onClick={() => alignSelection('left')}
              >
                <AlignLeft size={13} />
              </IconButton>
              <IconButton
                label="Align Horizontal Center"
                size="xs"
                onClick={() => alignSelection('center-h')}
              >
                <AlignCenter size={13} />
              </IconButton>
              <IconButton
                label="Align Right"
                size="xs"
                onClick={() => alignSelection('right')}
              >
                <AlignRight size={13} />
              </IconButton>
              <span className="h-3.5 w-px bg-[var(--border-default)]" />
              <IconButton
                label="Align Top"
                size="xs"
                onClick={() => alignSelection('top')}
              >
                <AlignStartVertical size={13} />
              </IconButton>
              <IconButton
                label="Align Vertical Middle"
                size="xs"
                onClick={() => alignSelection('middle-v')}
              >
                <AlignCenterVertical size={13} />
              </IconButton>
              <IconButton
                label="Align Bottom"
                size="xs"
                onClick={() => alignSelection('bottom')}
              >
                <AlignEndVertical size={13} />
              </IconButton>
            </div>
            {objects.length >= 3 && (
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => distributeSelection('h')}
                  className="rounded-[5px] border border-[var(--border-default)] bg-[var(--surface-panel)] py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                >
                  Distribute H
                </button>
                <button
                  type="button"
                  onClick={() => distributeSelection('v')}
                  className="rounded-[5px] border border-[var(--border-default)] bg-[var(--surface-panel)] py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                >
                  Distribute V
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Type-Specific Properties (Primary Selection) */}
      {primary.type === 'ink' && (
        <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
          <SectionHeader
            title="Ink Stroke"
            right={
              <span className="font-mono-tech text-[10.5px] text-[var(--text-tertiary)]">
                {primary.toolPreset}
              </span>
            }
          />
          <ColorSwatchPicker
            label="Stroke Color"
            value={primary.color}
            onChange={(color) =>
              patchSelected({ color } as Partial<CanvasObject>, 'Ink Color')
            }
          />
          <SliderField
            label="Max Width"
            value={primary.maxWidth}
            min={0.5}
            max={40}
            step={0.5}
            unit="px"
            onChange={(maxWidth) =>
              patchSelected(
                { maxWidth, minWidth: Math.min(primary.minWidth, maxWidth) } as Partial<CanvasObject>,
                'Ink Width',
              )
            }
          />
          <SliderField
            label="Smoothing"
            value={Math.round(primary.smoothing * 100)}
            min={0}
            max={100}
            step={5}
            unit="%"
            onChange={(pct) =>
              patchSelected({ smoothing: pct / 100 } as Partial<CanvasObject>)
            }
          />
          <div className="font-mono-tech text-[10.5px] text-[var(--text-tertiary)]">
            {primary.points.length} raw stylus samples preserved
          </div>
        </div>
      )}

      {primary.type === 'shape' && (
        <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
          <SectionHeader title="Shape Style" />

          <label className="block space-y-1">
            <span className="text-[11px] text-[var(--text-secondary)]">
              Geometry
            </span>
            <select
              value={primary.shapeKind}
              onChange={(e) =>
                patchSelected({
                  shapeKind: e.target.value as ShapeKind,
                } as Partial<CanvasObject>)
              }
              className="h-7 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
            >
              <option value="rectangle">Rectangle</option>
              <option value="rounded-rectangle">Rounded Rectangle</option>
              <option value="circle">Circle</option>
              <option value="ellipse">Ellipse</option>
              <option value="diamond">Diamond</option>
              <option value="triangle">Triangle</option>
              <option value="polygon">Regular Polygon</option>
            </select>
          </label>

          {primary.shapeKind === 'polygon' && (
            <SliderField
              label="Polygon Sides"
              value={primary.polygonSides ?? 6}
              min={3}
              max={12}
              step={1}
              onChange={(polygonSides) =>
                patchSelected({ polygonSides } as Partial<CanvasObject>)
              }
            />
          )}

          {(primary.shapeKind === 'rectangle' ||
            primary.shapeKind === 'rounded-rectangle') && (
            <SliderField
              label="Corner Radius"
              value={primary.cornerRadius}
              min={0}
              max={48}
              step={1}
              unit="px"
              onChange={(cornerRadius) =>
                patchSelected({ cornerRadius } as Partial<CanvasObject>)
              }
            />
          )}

          <ColorSwatchPicker
            label="Fill"
            value={primary.fill}
            allowTransparent
            onChange={(fill) =>
              patchSelected({ fill } as Partial<CanvasObject>, 'Shape Fill')
            }
          />
          <ColorSwatchPicker
            label="Stroke"
            value={primary.stroke}
            allowTransparent
            onChange={(stroke) =>
              patchSelected({ stroke } as Partial<CanvasObject>, 'Shape Stroke')
            }
          />
          <SliderField
            label="Stroke Width"
            value={primary.strokeWidth}
            min={0}
            max={12}
            step={0.5}
            unit="px"
            onChange={(strokeWidth) =>
              patchSelected({ strokeWidth } as Partial<CanvasObject>)
            }
          />
          <SegmentedControl
            size="xs"
            value={primary.strokeStyle}
            options={[
              { value: 'solid', label: 'Solid' },
              { value: 'dashed', label: 'Dashed' },
              { value: 'dotted', label: 'Dotted' },
            ]}
            onChange={(strokeStyle: StrokeStyle) =>
              patchSelected({ strokeStyle } as Partial<CanvasObject>)
            }
          />

          <label className="block space-y-1">
            <span className="text-[11px] text-[var(--text-secondary)]">
              Label
            </span>
            <input
              type="text"
              value={primary.label?.text ?? ''}
              placeholder="Add centered label…"
              onChange={(e) =>
                patchSelected({
                  label: e.target.value
                    ? { ...(primary.label ?? {}), text: e.target.value }
                    : undefined,
                } as Partial<CanvasObject>)
              }
              className="h-7 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
            />
          </label>
        </div>
      )}

      {primary.type === 'text' && (
        <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
          <SectionHeader title="Typography" />

          <label className="block space-y-1">
            <span className="text-[11px] text-[var(--text-secondary)]">
              Content
            </span>
            <textarea
              rows={3}
              value={primary.content}
              onChange={(e) =>
                patchSelected({ content: e.target.value } as Partial<CanvasObject>)
              }
              className="w-full resize-y rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] p-2 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
            />
          </label>

          <div className="grid grid-cols-2 gap-1.5">
            <label className="block space-y-1">
              <span className="text-[10.5px] text-[var(--text-tertiary)]">
                Font
              </span>
              <select
                value={primary.fontFamily}
                onChange={(e) =>
                  patchSelected({
                    fontFamily: e.target.value,
                  } as Partial<CanvasObject>)
                }
                className="h-7 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-1.5 text-[11.5px] text-[var(--text-primary)] outline-none"
              >
                <option value="Inter">Inter</option>
                <option value="JetBrains Mono">JetBrains Mono</option>
                <option value="Georgia">Georgia</option>
                <option value="system-ui">System Sans</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-[10.5px] text-[var(--text-tertiary)]">
                Weight
              </span>
              <select
                value={primary.fontWeight}
                onChange={(e) =>
                  patchSelected({
                    fontWeight: Number(e.target.value),
                  } as Partial<CanvasObject>)
                }
                className="h-7 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-1.5 text-[11.5px] text-[var(--text-primary)] outline-none"
              >
                <option value={400}>Regular</option>
                <option value={500}>Medium</option>
                <option value={600}>Semibold</option>
                <option value={700}>Bold</option>
              </select>
            </label>
          </div>

          <SliderField
            label="Font Size"
            value={primary.fontSize}
            min={10}
            max={72}
            step={1}
            unit="px"
            onChange={(fontSize) =>
              patchSelected({ fontSize } as Partial<CanvasObject>)
            }
          />

          <SegmentedControl
            size="xs"
            value={primary.align}
            options={[
              { value: 'left', label: 'Left' },
              { value: 'center', label: 'Center' },
              { value: 'right', label: 'Right' },
            ]}
            onChange={(align: TextAlign) =>
              patchSelected({ align } as Partial<CanvasObject>)
            }
          />

          <ColorSwatchPicker
            label="Text Color"
            value={primary.color}
            onChange={(color) =>
              patchSelected({ color } as Partial<CanvasObject>)
            }
          />

          <ColorSwatchPicker
            label="Background"
            value={primary.backgroundColor ?? 'transparent'}
            allowTransparent
            onChange={(bg) =>
              patchSelected({
                backgroundColor: bg === 'transparent' ? null : bg,
              } as Partial<CanvasObject>)
            }
          />
        </div>
      )}

      {(primary.type === 'line' || primary.type === 'arrow') && (
        <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
          <SectionHeader title={primary.type === 'arrow' ? 'Arrow' : 'Line'} />
          <ColorSwatchPicker
            label="Stroke"
            value={primary.stroke}
            onChange={(stroke) =>
              patchSelected({ stroke } as Partial<CanvasObject>)
            }
          />
          <SliderField
            label="Stroke Width"
            value={primary.strokeWidth}
            min={1}
            max={12}
            step={0.5}
            unit="px"
            onChange={(strokeWidth) =>
              patchSelected({ strokeWidth } as Partial<CanvasObject>)
            }
          />
          <SegmentedControl
            size="xs"
            value={primary.strokeStyle}
            options={[
              { value: 'solid', label: 'Solid' },
              { value: 'dashed', label: 'Dashed' },
              { value: 'dotted', label: 'Dotted' },
            ]}
            onChange={(strokeStyle: StrokeStyle) =>
              patchSelected({ strokeStyle } as Partial<CanvasObject>)
            }
          />
          <div className="grid grid-cols-2 gap-1.5">
            <label className="block space-y-1">
              <span className="text-[10.5px] text-[var(--text-tertiary)]">
                Start Head
              </span>
              <select
                value={primary.startArrowhead}
                onChange={(e) =>
                  patchSelected({
                    startArrowhead: e.target.value as ArrowheadStyle,
                  } as Partial<CanvasObject>)
                }
                className="h-7 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-1.5 text-[11px] text-[var(--text-primary)] outline-none"
              >
                {ARROWHEAD_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-[10.5px] text-[var(--text-tertiary)]">
                End Head
              </span>
              <select
                value={primary.endArrowhead}
                onChange={(e) =>
                  patchSelected({
                    endArrowhead: e.target.value as ArrowheadStyle,
                  } as Partial<CanvasObject>)
                }
                className="h-7 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-1.5 text-[11px] text-[var(--text-primary)] outline-none"
              >
                {ARROWHEAD_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
      )}

      {primary.type === 'node' && (
        <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
          <SectionHeader title="Diagram Node" />
          <label className="block space-y-1">
            <span className="text-[11px] text-[var(--text-secondary)]">
              Node Kind
            </span>
            <select
              value={primary.nodeKind}
              onChange={(e) =>
                patchSelected({
                  nodeKind: e.target.value as DiagramNodeKind,
                } as Partial<CanvasObject>)
              }
              className="h-7 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2 text-[12px] text-[var(--text-primary)] outline-none"
            >
              <option value="process">Process</option>
              <option value="decision">Decision</option>
              <option value="terminal">Terminal</option>
              <option value="data">Data I/O</option>
              <option value="database">Database</option>
              <option value="document">Document</option>
              <option value="card">Card</option>
              <option value="note">Note</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-[var(--text-secondary)]">
              Title
            </span>
            <input
              type="text"
              value={primary.title}
              onChange={(e) =>
                patchSelected({ title: e.target.value } as Partial<CanvasObject>)
              }
              className="h-7 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-[var(--text-secondary)]">
              Body / Details
            </span>
            <textarea
              rows={2}
              value={primary.body ?? ''}
              onChange={(e) =>
                patchSelected({ body: e.target.value } as Partial<CanvasObject>)
              }
              className="w-full resize-y rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] p-2 text-[11.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
            />
          </label>

          <ColorSwatchPicker
            label="Header Accent"
            value={primary.headerColor}
            onChange={(headerColor) =>
              patchSelected({ headerColor } as Partial<CanvasObject>)
            }
          />
          <ColorSwatchPicker
            label="Fill"
            value={primary.fill}
            onChange={(fill) =>
              patchSelected({ fill } as Partial<CanvasObject>)
            }
          />
          <ColorSwatchPicker
            label="Border"
            value={primary.stroke}
            onChange={(stroke) =>
              patchSelected({ stroke } as Partial<CanvasObject>)
            }
          />
        </div>
      )}

      {primary.type === 'connector' && (
        <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
          <SectionHeader title="Connector" />
          <SegmentedControl
            size="xs"
            value={primary.connectorStyle}
            options={[
              { value: 'straight', label: 'Straight' },
              { value: 'elbow', label: 'Elbow' },
              { value: 'curved', label: 'Curved' },
            ]}
            onChange={(connectorStyle: ConnectorStyle) =>
              patchSelected({ connectorStyle } as Partial<CanvasObject>)
            }
          />
          <ColorSwatchPicker
            label="Stroke"
            value={primary.stroke}
            onChange={(stroke) =>
              patchSelected({ stroke } as Partial<CanvasObject>)
            }
          />
          <SliderField
            label="Stroke Width"
            value={primary.strokeWidth}
            min={1}
            max={10}
            step={0.5}
            unit="px"
            onChange={(strokeWidth) =>
              patchSelected({ strokeWidth } as Partial<CanvasObject>)
            }
          />
          <SegmentedControl
            size="xs"
            value={primary.strokeStyle}
            options={[
              { value: 'solid', label: 'Solid' },
              { value: 'dashed', label: 'Dashed' },
              { value: 'dotted', label: 'Dotted' },
            ]}
            onChange={(strokeStyle: StrokeStyle) =>
              patchSelected({ strokeStyle } as Partial<CanvasObject>)
            }
          />
          <div className="grid grid-cols-2 gap-1.5">
            <label className="block space-y-1">
              <span className="text-[10.5px] text-[var(--text-tertiary)]">
                Start Arrow
              </span>
              <select
                value={primary.startArrow}
                onChange={(e) =>
                  patchSelected({
                    startArrow: e.target.value as ArrowheadStyle,
                  } as Partial<CanvasObject>)
                }
                className="h-7 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-1.5 text-[11px] text-[var(--text-primary)] outline-none"
              >
                {ARROWHEAD_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-[10.5px] text-[var(--text-tertiary)]">
                End Arrow
              </span>
              <select
                value={primary.endArrow}
                onChange={(e) =>
                  patchSelected({
                    endArrow: e.target.value as ArrowheadStyle,
                  } as Partial<CanvasObject>)
                }
                className="h-7 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-1.5 text-[11px] text-[var(--text-primary)] outline-none"
              >
                {ARROWHEAD_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="block space-y-1">
            <span className="text-[11px] text-[var(--text-secondary)]">
              Connector Label
            </span>
            <input
              type="text"
              value={primary.label?.text ?? ''}
              placeholder="Optional pill label…"
              onChange={(e) =>
                patchSelected({
                  label: e.target.value
                    ? { ...(primary.label ?? {}), text: e.target.value }
                    : undefined,
                } as Partial<CanvasObject>)
              }
              className="h-7 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
            />
          </label>
        </div>
      )}

      {primary.type === 'container' && (
        <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
          <SectionHeader title="Spatial Container" />
          <label className="block space-y-1">
            <span className="text-[11px] text-[var(--text-secondary)]">
              Title
            </span>
            <input
              type="text"
              value={primary.title}
              onChange={(e) =>
                patchSelected({ title: e.target.value } as Partial<CanvasObject>)
              }
              className="h-7 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2 text-[12px] text-[var(--text-primary)] outline-none"
            />
          </label>
          <ColorSwatchPicker
            label="Fill"
            value={primary.fill}
            allowTransparent
            onChange={(fill) =>
              patchSelected({ fill } as Partial<CanvasObject>)
            }
          />
          <ColorSwatchPicker
            label="Stroke"
            value={primary.stroke}
            onChange={(stroke) =>
              patchSelected({ stroke } as Partial<CanvasObject>)
            }
          />
          <SliderField
            label="Padding"
            value={primary.padding}
            min={8}
            max={64}
            step={4}
            unit="px"
            onChange={(padding) =>
              patchSelected({ padding } as Partial<CanvasObject>)
            }
          />
        </div>
      )}

      {primary.type === 'image' && (
        <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
          <SectionHeader
            title={primary.kind === 'pdf-page' ? 'PDF Page' : 'Image'}
            right={
              <span className="font-mono-tech text-[10.5px] text-[var(--text-tertiary)]">
                {primary.naturalWidth}×{primary.naturalHeight}
                {primary.pageNumber ? ` · p.${primary.pageNumber}` : ''}
              </span>
            }
          />
          <label className="block space-y-1">
            <span className="text-[11px] text-[var(--text-secondary)]">
              Caption
            </span>
            <input
              type="text"
              value={primary.caption ?? ''}
              placeholder="Optional caption…"
              onChange={(e) =>
                patchSelected({ caption: e.target.value } as Partial<CanvasObject>)
              }
              className="h-7 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2 text-[12px] text-[var(--text-primary)] outline-none"
            />
          </label>
          <SliderField
            label="Corner Radius"
            value={primary.borderRadius ?? 0}
            min={0}
            max={32}
            step={1}
            unit="px"
            onChange={(borderRadius) =>
              patchSelected({ borderRadius } as Partial<CanvasObject>)
            }
          />
        </div>
      )}
      {anyUnlockedInk && (
        <div className="border-t border-[var(--border-subtle)] pt-3">
          <button
            type="button"
            onClick={handleConvertToShape}
            className="flex w-full items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent-primary)]"
          >
            <Shapes size={13} />
            <span>Convert to Shape</span>
          </button>
        </div>
      )}
    </div>
  );
}
