import { useSettingsStore } from '../../store/settingsStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type {
  ConnectorStyle,
  DiagramNodeKind,
  InkToolPreset,
  ShapeKind,
  StrokeStyle,
} from '../../types/document';
import { isInkTool } from '../../types/tools';
import { PressureCurveEditor } from '../common/PressureCurveEditor';
import {
  ColorSwatchPicker,
  SectionHeader,
  SegmentedControl,
  SliderField,
  ToggleRow,
} from '../common/UiPrimitives';
import { PEN_META } from '../toolbar/CanvasToolbar';

export function ToolInspector() {
  const toolState = useWorkspaceStore((s) => s.toolState);
  const lastPenDiagnostic = useWorkspaceStore((s) => s.lastPenDiagnostic);
  const setActiveTool = useWorkspaceStore((s) => s.setActiveTool);
  const updatePenSettings = useWorkspaceStore((s) => s.updatePenSettings);
  const updateEraserSettings = useWorkspaceStore((s) => s.updateEraserSettings);
  const updateShapeDefaults = useWorkspaceStore((s) => s.updateShapeDefaults);
  const updateConnectorDefaults = useWorkspaceStore(
    (s) => s.updateConnectorDefaults,
  );
  const updateNodeDefaults = useWorkspaceStore((s) => s.updateNodeDefaults);
  const updateTextDefaults = useWorkspaceStore((s) => s.updateTextDefaults);
  const updateLineDefaults = useWorkspaceStore((s) => s.updateLineDefaults);
  const updateArrowDefaults = useWorkspaceStore((s) => s.updateArrowDefaults);
  const updateContainerDefaults = useWorkspaceStore(
    (s) => s.updateContainerDefaults,
  );

  const canvasDefaults = useSettingsStore((s) => s.settings.canvasDefaults);
  const updateSettings = useSettingsStore((s) => s.updateSettings);

  const { activeTool } = toolState;

  // Eraser inspector
  if (activeTool === 'eraser') {
    return (
      <div className="space-y-4">
        <SectionHeader title="Eraser Settings" />
        <SegmentedControl
          size="xs"
          value={toolState.eraser.mode}
          options={[
            { value: 'stroke', label: 'Stroke' },
            { value: 'object', label: 'Object' },
          ]}
          onChange={(mode) => updateEraserSettings({ mode })}
        />
        <SliderField
          label="Hit Radius"
          value={toolState.eraser.size}
          min={6}
          max={64}
          step={2}
          unit="px"
          onChange={(size) => updateEraserSettings({ size })}
        />
        <ToggleRow
          label="Ink Strokes Only"
          description="Keep shapes, nodes, and text untouched while erasing ink."
          checked={toolState.eraser.eraseInkOnly}
          onChange={(eraseInkOnly) => updateEraserSettings({ eraseInkOnly })}
        />
      </div>
    );
  }

  // Shape creation defaults
  if (activeTool === 'shape') {
    const s = toolState.shape;
    return (
      <div className="space-y-3">
        <SectionHeader title="Shape Defaults" />
        <label className="block space-y-1">
          <span className="text-[11px] text-[var(--text-secondary)]">Kind</span>
          <select
            value={s.shapeKind}
            onChange={(e) =>
              updateShapeDefaults({ shapeKind: e.target.value as ShapeKind })
            }
            className="h-7 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2 text-[12px] text-[var(--text-primary)] outline-none"
          >
            <option value="rectangle">Rectangle</option>
            <option value="rounded-rectangle">Rounded Rectangle</option>
            <option value="circle">Circle</option>
            <option value="ellipse">Ellipse</option>
            <option value="diamond">Diamond</option>
            <option value="triangle">Triangle</option>
            <option value="polygon">Polygon</option>
          </select>
        </label>
        {s.shapeKind === 'polygon' && (
          <SliderField
            label="Sides"
            value={s.polygonSides}
            min={3}
            max={12}
            step={1}
            onChange={(polygonSides) => updateShapeDefaults({ polygonSides })}
          />
        )}
        <ColorSwatchPicker
          label="Fill"
          value={s.fill}
          allowTransparent
          onChange={(fill) => updateShapeDefaults({ fill })}
        />
        <ColorSwatchPicker
          label="Stroke"
          value={s.stroke}
          allowTransparent
          onChange={(stroke) => updateShapeDefaults({ stroke })}
        />
        <SliderField
          label="Stroke Width"
          value={s.strokeWidth}
          min={0}
          max={12}
          step={0.5}
          unit="px"
          onChange={(strokeWidth) => updateShapeDefaults({ strokeWidth })}
        />
        <SegmentedControl
          size="xs"
          value={s.strokeStyle}
          options={[
            { value: 'solid', label: 'Solid' },
            { value: 'dashed', label: 'Dashed' },
            { value: 'dotted', label: 'Dotted' },
          ]}
          onChange={(strokeStyle: StrokeStyle) =>
            updateShapeDefaults({ strokeStyle })
          }
        />
      </div>
    );
  }

  // Connector creation defaults
  if (activeTool === 'connector') {
    const c = toolState.connector;
    return (
      <div className="space-y-3">
        <SectionHeader title="Connector Defaults" />
        <SegmentedControl
          size="xs"
          value={c.connectorStyle}
          options={[
            { value: 'straight', label: 'Straight' },
            { value: 'elbow', label: 'Elbow' },
            { value: 'curved', label: 'Curved' },
          ]}
          onChange={(connectorStyle: ConnectorStyle) =>
            updateConnectorDefaults({ connectorStyle })
          }
        />
        <ColorSwatchPicker
          label="Stroke"
          value={c.stroke}
          onChange={(stroke) => updateConnectorDefaults({ stroke })}
        />
        <SliderField
          label="Stroke Width"
          value={c.strokeWidth}
          min={1}
          max={8}
          step={0.5}
          unit="px"
          onChange={(strokeWidth) => updateConnectorDefaults({ strokeWidth })}
        />
        <SegmentedControl
          size="xs"
          value={c.strokeStyle}
          options={[
            { value: 'solid', label: 'Solid' },
            { value: 'dashed', label: 'Dashed' },
            { value: 'dotted', label: 'Dotted' },
          ]}
          onChange={(strokeStyle: StrokeStyle) =>
            updateConnectorDefaults({ strokeStyle })
          }
        />
      </div>
    );
  }

  // Diagram Node defaults
  if (activeTool === 'node') {
    const n = toolState.node;
    return (
      <div className="space-y-3">
        <SectionHeader title="Node Defaults" />
        <label className="block space-y-1">
          <span className="text-[11px] text-[var(--text-secondary)]">Kind</span>
          <select
            value={n.nodeKind}
            onChange={(e) =>
              updateNodeDefaults({ nodeKind: e.target.value as DiagramNodeKind })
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
        <ColorSwatchPicker
          label="Header Accent"
          value={n.headerColor}
          onChange={(headerColor) => updateNodeDefaults({ headerColor })}
        />
        <ColorSwatchPicker
          label="Card Fill"
          value={n.fill}
          onChange={(fill) => updateNodeDefaults({ fill })}
        />
        <ColorSwatchPicker
          label="Border"
          value={n.stroke}
          onChange={(stroke) => updateNodeDefaults({ stroke })}
        />
      </div>
    );
  }

  // Text defaults
  if (activeTool === 'text') {
    const t = toolState.text;
    return (
      <div className="space-y-3">
        <SectionHeader title="Text Tool Defaults" />
        <SliderField
          label="Font Size"
          value={t.fontSize}
          min={10}
          max={48}
          step={1}
          unit="px"
          onChange={(fontSize) => updateTextDefaults({ fontSize })}
        />
        <ColorSwatchPicker
          label="Text Color"
          value={t.color}
          onChange={(color) => updateTextDefaults({ color })}
        />
        <ColorSwatchPicker
          label="Background"
          value={t.backgroundColor ?? 'transparent'}
          allowTransparent
          onChange={(bg) =>
            updateTextDefaults({
              backgroundColor: bg === 'transparent' ? null : bg,
            })
          }
        />
      </div>
    );
  }

  // Line / Arrow defaults
  if (activeTool === 'line' || activeTool === 'arrow') {
    const current = activeTool === 'arrow' ? toolState.arrow : toolState.line;
    const updater =
      activeTool === 'arrow' ? updateArrowDefaults : updateLineDefaults;
    return (
      <div className="space-y-3">
        <SectionHeader
          title={activeTool === 'arrow' ? 'Arrow Defaults' : 'Line Defaults'}
        />
        <ColorSwatchPicker
          label="Stroke"
          value={current.stroke}
          onChange={(stroke) => updater({ stroke })}
        />
        <SliderField
          label="Stroke Width"
          value={current.strokeWidth}
          min={1}
          max={12}
          step={0.5}
          unit="px"
          onChange={(strokeWidth) => updater({ strokeWidth })}
        />
        <SegmentedControl
          size="xs"
          value={current.strokeStyle}
          options={[
            { value: 'solid', label: 'Solid' },
            { value: 'dashed', label: 'Dashed' },
            { value: 'dotted', label: 'Dotted' },
          ]}
          onChange={(strokeStyle: StrokeStyle) => updater({ strokeStyle })}
        />
      </div>
    );
  }

  // Container defaults
  if (activeTool === 'container') {
    const c = toolState.container;
    return (
      <div className="space-y-3">
        <SectionHeader title="Container Defaults" />
        <ColorSwatchPicker
          label="Fill"
          value={c.fill}
          allowTransparent
          onChange={(fill) => updateContainerDefaults({ fill })}
        />
        <ColorSwatchPicker
          label="Border"
          value={c.stroke}
          onChange={(stroke) => updateContainerDefaults({ stroke })}
        />
        <SliderField
          label="Padding"
          value={c.padding}
          min={8}
          max={64}
          step={4}
          unit="px"
          onChange={(padding) => updateContainerDefaults({ padding })}
        />
      </div>
    );
  }

  // Default: 7-Pen Drawing Inspector (active ink tool or lastInkTool)
  const penTool: InkToolPreset = isInkTool(activeTool)
    ? activeTool
    : toolState.lastInkTool;
  const pen = toolState.pens[penTool];
  const nibAngleDeg = Math.round(((pen.nibAngle ?? 0) * 180) / Math.PI);

  return (
    <div className="space-y-4">
      {/* 7-Pen Switcher */}
      <div>
        <SectionHeader title="Pen Instrument" />
        <div className="grid grid-cols-2 gap-1">
          {PEN_META.map((item) => {
            const Icon = item.icon;
            const selected = penTool === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTool(item.id)}
                className={`flex items-center gap-1.5 rounded-[6px] border px-2 py-1.5 text-left text-[11.5px] transition-colors ${
                  selected
                    ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] font-medium text-[var(--accent-primary)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon size={13} className="shrink-0" />
                <span className="truncate">{item.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Color & Stroke Geometry */}
      <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
        <ColorSwatchPicker
          label="Ink Color"
          value={pen.color}
          onChange={(color) => updatePenSettings(penTool, { color })}
        />

        <SliderField
          label="Stroke Width"
          value={pen.size}
          min={0.5}
          max={penTool === 'highlighter' ? 48 : 28}
          step={0.5}
          unit="px"
          onChange={(size) => updatePenSettings(penTool, { size })}
        />

        <SliderField
          label="Min Width Ratio"
          value={Math.round(pen.minWidthRatio * 100)}
          min={5}
          max={100}
          step={5}
          unit="%"
          onChange={(pct) =>
            updatePenSettings(penTool, { minWidthRatio: pct / 100 })
          }
        />

        <SliderField
          label="Opacity"
          value={Math.round(pen.opacity * 100)}
          min={10}
          max={100}
          step={2}
          unit="%"
          onChange={(pct) => updatePenSettings(penTool, { opacity: pct / 100 })}
        />
      </div>

      {/* Dynamics: Smoothing, Streamline, Taper, Nib Angle, Texture */}
      <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
        <SectionHeader title="Stroke Dynamics" />

        <SliderField
          label="Smoothing"
          value={Math.round(pen.smoothing * 100)}
          min={0}
          max={100}
          step={5}
          unit="%"
          onChange={(pct) =>
            updatePenSettings(penTool, { smoothing: pct / 100 })
          }
        />

        <SliderField
          label="Stabilization"
          value={Math.round(pen.streamline * 100)}
          min={0}
          max={100}
          step={5}
          unit="%"
          onChange={(pct) =>
            updatePenSettings(penTool, { streamline: pct / 100 })
          }
        />

        <div className="grid grid-cols-2 gap-3">
          <SliderField
            label="Taper In"
            value={Math.round(pen.taper.start * 100)}
            min={0}
            max={100}
            step={5}
            unit="%"
            onChange={(pct) =>
              updatePenSettings(penTool, {
                taper: { ...pen.taper, start: pct / 100 },
              })
            }
          />
          <SliderField
            label="Taper Out"
            value={Math.round(pen.taper.end * 100)}
            min={0}
            max={100}
            step={5}
            unit="%"
            onChange={(pct) =>
              updatePenSettings(penTool, {
                taper: { ...pen.taper, end: pct / 100 },
              })
            }
          />
        </div>

        {(penTool === 'fountain' || penTool === 'marker') && (
          <SliderField
            label="Nib Angle"
            value={nibAngleDeg}
            min={-90}
            max={90}
            step={5}
            unit="°"
            onChange={(deg) =>
              updatePenSettings(penTool, { nibAngle: (deg * Math.PI) / 180 })
            }
          />
        )}

        {(penTool === 'pencil' ||
          penTool === 'mechanical-pencil' ||
          penTool === 'brush') && (
          <SliderField
            label="Graphite Grain"
            value={Math.round(pen.textureIntensity * 100)}
            min={0}
            max={100}
            step={5}
            unit="%"
            onChange={(pct) =>
              updatePenSettings(penTool, { textureIntensity: pct / 100 })
            }
          />
        )}
      </div>

      {/* Pressure & Stylus Sensitivity */}
      <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
        <SectionHeader title="Windows Ink & Stylus" />

        <ToggleRow
          label="Pressure Sensitivity"
          checked={pen.pressureEnabled}
          onChange={(pressureEnabled) =>
            updatePenSettings(penTool, { pressureEnabled })
          }
        />

        {pen.pressureEnabled && (
          <PressureCurveEditor
            curve={pen.pressureCurve}
            liveInputPressure={
              lastPenDiagnostic && lastPenDiagnostic.pointerType === 'pen'
                ? lastPenDiagnostic.pressure
                : null
            }
            compact
            onChange={(pressureCurve) =>
              updatePenSettings(penTool, { pressureCurve })
            }
          />
        )}

        <ToggleRow
          label="Tilt Sensitivity"
          description="Modulate nib width & shading with stylus tilt."
          checked={pen.tiltEnabled}
          onChange={(tiltEnabled) => updatePenSettings(penTool, { tiltEnabled })}
        />

        <ToggleRow
          label="Palm Rejection"
          checked={canvasDefaults.palmRejection}
          onChange={(palmRejection) =>
            void updateSettings({ canvasDefaults: { palmRejection } })
          }
        />

        <ToggleRow
          label="Stylus-Only Drawing"
          description="Touch pans/pinches while pen writes."
          checked={canvasDefaults.stylusOnlyDrawing}
          onChange={(stylusOnlyDrawing) =>
            void updateSettings({ canvasDefaults: { stylusOnlyDrawing } })
          }
        />
      </div>
    </div>
  );
}
