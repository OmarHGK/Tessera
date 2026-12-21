import { BookmarkCheck, Check, ImagePlus, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { getTesseraAPI } from '../../services/tesseraClient';
import { getCanvasController } from '../../store/canvasBridge';
import { useLibraryStore } from '../../store/libraryStore';
import { useSettingsStore } from '../../store/settingsStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import {
  BUILT_IN_BACKGROUND_PRESETS,
  type BackgroundPreset,
  type BackgroundTexture,
  type BackgroundType,
  type BoardBackground,
} from '../../types/document';
import {
  areBoardBackgroundsEqual,
  describeBoardBackground,
  resolveNotebookDefaultBackground,
} from '../../utils/documentFactory';
import { NotebookIconGlyph } from '../common/NotebookIconGlyph';
import {
  ColorSwatchPicker,
  SectionHeader,
  SegmentedControl,
  SliderField,
  ToggleRow,
} from '../common/UiPrimitives';

const SURFACE_BG_SWATCHES = [
  '#FAF9F7',
  '#FFFFFF',
  '#FFFDF8',
  '#F3F6EE',
  '#F7F7F5',
  '#F1F5F9',
  '#162130',
  '#1C1E22',
  '#141A18',
  '#231F20',
];

const BACKGROUND_TYPES: readonly { id: BackgroundType; label: string }[] = [
  { id: 'blank', label: 'Blank' },
  { id: 'ruled', label: 'Ruled' },
  { id: 'narrow-ruled', label: 'Narrow Ruled' },
  { id: 'graph', label: 'Graph' },
  { id: 'dotted', label: 'Dotted' },
  { id: 'isometric', label: 'Isometric' },
  { id: 'hexagonal', label: 'Hexagonal' },
  { id: 'engineering', label: 'Engineering' },
  { id: 'blueprint', label: 'Blueprint' },
  { id: 'image', label: 'Custom Image' },
];

const TEXTURE_OPTIONS: readonly { id: BackgroundTexture; label: string }[] = [
  { id: 'none', label: 'None (Crisp)' },
  { id: 'paper-subtle', label: 'Subtle Paper' },
  { id: 'cotton', label: 'Cotton Rag' },
  { id: 'drafting', label: 'Drafting Vellum' },
  { id: 'blueprint-grain', label: 'Blueprint Grain' },
];

export function PresetThumbnail({
  bg,
  className = 'h-9 w-full',
}: {
  bg: BoardBackground;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 64 36"
      preserveAspectRatio="none"
      className={`${className} rounded-[4px] border border-black/15 dark:border-white/15`}
      aria-hidden="true"
    >
      <rect width="64" height="36" fill={bg.backgroundColor} />
      {bg.gridVisible && bg.type === 'ruled' && (
        <g stroke={bg.gridColor} strokeOpacity={Math.max(0.35, bg.gridOpacity)} strokeWidth="0.75">
          <line x1="0" y1="9" x2="64" y2="9" />
          <line x1="0" y1="18" x2="64" y2="18" />
          <line x1="0" y1="27" x2="64" y2="27" />
        </g>
      )}
      {bg.gridVisible && bg.type === 'narrow-ruled' && (
        <g stroke={bg.gridColor} strokeOpacity={Math.max(0.35, bg.gridOpacity)} strokeWidth="0.6">
          {[6, 12, 18, 24, 30].map((y) => (
            <line key={y} x1="0" y1={y} x2="64" y2={y} />
          ))}
        </g>
      )}
      {bg.gridVisible &&
        (bg.type === 'graph' ||
          bg.type === 'engineering' ||
          bg.type === 'blueprint') && (
          <g stroke={bg.gridColor} strokeOpacity={Math.max(0.35, bg.gridOpacity)} strokeWidth="0.6">
            {[8, 16, 24, 32, 40, 48, 56].map((x) => (
              <line key={`vx-${x}`} x1={x} y1="0" x2={x} y2="36" />
            ))}
            {[9, 18, 27].map((y) => (
              <line key={`hy-${y}`} x1="0" y1={y} x2="64" y2={y} />
            ))}
          </g>
        )}
      {bg.gridVisible && bg.type === 'dotted' && (
        <g fill={bg.gridColor} fillOpacity={Math.max(0.45, bg.gridOpacity)}>
          {[10, 22, 34, 46, 58].map((x) =>
            [9, 18, 27].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1" />),
          )}
        </g>
      )}
      {bg.gridVisible && (bg.type === 'isometric' || bg.type === 'hexagonal') && (
        <g stroke={bg.gridColor} strokeOpacity={Math.max(0.35, bg.gridOpacity)} strokeWidth="0.6">
          <line x1="0" y1="18" x2="32" y2="0" />
          <line x1="0" y1="36" x2="64" y2="0" />
          <line x1="32" y1="36" x2="64" y2="18" />
          <line x1="0" y1="18" x2="32" y2="36" />
          <line x1="0" y1="0" x2="64" y2="36" />
          <line x1="32" y1="0" x2="64" y2="18" />
        </g>
      )}
      {bg.marginGuides && (
        <line
          x1="14"
          y1="0"
          x2="14"
          y2="36"
          stroke={bg.marginColor}
          strokeOpacity={0.75}
          strokeWidth="0.8"
        />
      )}
    </svg>
  );
}

export function SurfaceInspector() {
  const activeDocument = useWorkspaceStore((s) => s.activeDocument);
  const activeBoardMeta = useWorkspaceStore((s) => s.activeBoardMeta);
  const updateActiveBoardBackground = useWorkspaceStore(
    (s) => s.updateActiveBoardBackground,
  );
  const setActiveBoardBackground = useWorkspaceStore(
    (s) => s.setActiveBoardBackground,
  );
  const addToast = useWorkspaceStore((s) => s.addToast);

  const tree = useLibraryStore((s) => s.tree);
  const setNotebookDefaultBackground = useLibraryStore(
    (s) => s.setNotebookDefaultBackground,
  );

  const appDefaultBackground = useSettingsStore(
    (s) => s.settings.defaultBackground,
  );
  const customPresets = useSettingsStore(
    (s) => s.settings.customBackgroundPresets,
  );
  const addCustomBackgroundPreset = useSettingsStore(
    (s) => s.addCustomBackgroundPreset,
  );
  const deleteCustomBackgroundPreset = useSettingsStore(
    (s) => s.deleteCustomBackgroundPreset,
  );

  const [savingPreset, setSavingPreset] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [updatingNotebookDefault, setUpdatingNotebookDefault] = useState(false);
  const bgFileInputRef = useRef<HTMLInputElement | null>(null);

  const parentNotebook = useMemo(() => {
    if (!activeDocument) return null;
    if (activeBoardMeta?.notebookId) {
      const byId = tree.notebooks.find(
        (n) => n.notebook.id === activeBoardMeta.notebookId,
      );
      if (byId) return byId.notebook;
    }
    for (const group of tree.notebooks) {
      if (group.directBoards.some((b) => b.id === activeDocument.id)) {
        return group.notebook;
      }
      if (
        group.sections.some((sec) =>
          sec.boards.some((b) => b.id === activeDocument.id),
        )
      ) {
        return group.notebook;
      }
    }
    return null;
  }, [activeDocument, activeBoardMeta?.notebookId, tree.notebooks]);

  if (!activeDocument) {
    return (
      <div className="px-3 py-8 text-center text-[12px] text-[var(--text-tertiary)]">
        Open a board to customize its canvas surface.
      </div>
    );
  }

  const bg = activeDocument.background;
  const notebookDefaultBg = resolveNotebookDefaultBackground(
    parentNotebook,
    appDefaultBackground,
  );
  const matchesNotebookDefault = areBoardBackgroundsEqual(
    bg,
    notebookDefaultBg,
  );
  const notebookDefaultLabel = describeBoardBackground(
    notebookDefaultBg,
    customPresets,
  );
  const currentBoardLabel = describeBoardBackground(bg, customPresets);

  const handleSetAsNotebookDefault = async () => {
    if (!parentNotebook || updatingNotebookDefault) return;
    setUpdatingNotebookDefault(true);
    try {
      await setNotebookDefaultBackground(parentNotebook.id, { ...bg });
      addToast({
        kind: 'success',
        title: `Default template updated for "${parentNotebook.name}"`,
        description: `New boards in "${parentNotebook.name}" will use ${currentBoardLabel}.`,
        durationMs: 3000,
      });
    } catch (err) {
      addToast({
        kind: 'error',
        title: 'Unable to update notebook default',
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    } finally {
      setUpdatingNotebookDefault(false);
    }
  };

  const handleResetToNotebookDefault = () => {
    const controller = getCanvasController();
    if (controller) {
      controller.updateBackground(
        { ...notebookDefaultBg },
        { label: 'Reset to Notebook Default', replace: true },
      );
    } else {
      setActiveBoardBackground({ ...notebookDefaultBg });
    }
  };

  const commitBackgroundPatch = (patch: Partial<BoardBackground>, label = 'Surface Update') => {
    const controller = getCanvasController();
    if (controller) {
      controller.updateBackground(patch, { label, replace: false });
    } else {
      updateActiveBoardBackground(patch);
    }
  };

  const applyPreset = (preset: BackgroundPreset) => {
    const controller = getCanvasController();
    // Applying a preset updates ONLY board.background — NEVER alters canvas objects!
    if (controller) {
      controller.updateBackground(
        { ...preset.background, presetId: preset.id },
        { label: `Apply ${preset.name}`, replace: true },
      );
    } else {
      setActiveBoardBackground({ ...preset.background, presetId: preset.id });
    }
  };

  const handleSaveCustomPreset = async () => {
    const trimmed = presetName.trim();
    if (!trimmed) return;
    const saved = await addCustomBackgroundPreset(
      trimmed,
      `${bg.type} surface (${bg.backgroundColor})`,
      bg,
    );
    commitBackgroundPatch({ presetId: saved.id }, 'Link Custom Preset');
    setPresetName('');
    setSavingPreset(false);
    addToast({
      kind: 'success',
      title: `Saved preset "${saved.name}"`,
      durationMs: 2500,
    });
  };

  const handleUploadBgImage = async (file: File) => {
    try {
      const buffer = new Uint8Array(await file.arrayBuffer());
      const info = await getTesseraAPI().assets.importFromBuffer({
        data: buffer,
        fileName: file.name,
        mimeType: file.type || 'image/png',
      });
      commitBackgroundPatch(
        {
          type: 'image',
          backgroundImageAssetId: info.assetId,
          backgroundImageMode: bg.backgroundImageMode ?? 'contain',
          backgroundImageOpacity: bg.backgroundImageOpacity ?? 1,
        },
        'Set Background Image',
      );
      addToast({
        kind: 'success',
        title: 'Applied custom background image',
        durationMs: 2500,
      });
    } catch (err) {
      addToast({
        kind: 'error',
        title: 'Failed to load background image',
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    }
  };

  const allPresets = [...BUILT_IN_BACKGROUND_PRESETS, ...customPresets];

  return (
    <div className="space-y-4">
      {/* Notebook Default Template Status & Controls */}
      {parentNotebook && (
        <div
          aria-label="Notebook default template"
          className="space-y-2.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <NotebookIconGlyph
                icon={parentNotebook.icon}
                color={parentNotebook.accentColor}
                size={13}
                className="shrink-0"
              />
              <span className="truncate text-[11.5px] font-semibold text-[var(--text-primary)]">
                {parentNotebook.name}
              </span>
            </div>
            <span
              className={`shrink-0 rounded-[4px] px-1.5 py-0.5 text-[10px] font-medium ${
                matchesNotebookDefault
                  ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                  : 'border border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
              }`}
            >
              {matchesNotebookDefault ? 'Notebook Default' : 'Board Override'}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <PresetThumbnail bg={notebookDefaultBg} className="h-8 w-14 shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-[10.5px] text-[var(--text-tertiary)]">
                Default for new boards
              </div>
              <div className="truncate text-[11.5px] font-medium text-[var(--text-primary)]">
                {notebookDefaultLabel}
              </div>
            </div>
          </div>

          {!matchesNotebookDefault ? (
            <div className="space-y-1.5 pt-0.5">
              <p className="text-[10.5px] leading-snug text-[var(--text-tertiary)]">
                This board uses <span className="font-medium text-[var(--text-secondary)]">{currentBoardLabel}</span>. Other boards and new boards in this notebook remain unaffected.
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={updatingNotebookDefault}
                  onClick={() => void handleSetAsNotebookDefault()}
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-[5px] bg-[var(--accent-primary)] px-2 py-1 text-[11px] font-medium text-white transition-colors hover:bg-[var(--accent-primary-hover)] disabled:opacity-60"
                >
                  <BookmarkCheck size={12} />
                  <span>Set as Notebook Default</span>
                </button>
                <button
                  type="button"
                  onClick={handleResetToNotebookDefault}
                  title={`Reset this board back to ${notebookDefaultLabel}`}
                  className="inline-flex items-center justify-center gap-1 rounded-[5px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                >
                  <RotateCcw size={11} />
                  <span>Reset</span>
                </button>
              </div>
            </div>
          ) : (
            <p className="text-[10.5px] leading-snug text-[var(--text-tertiary)]">
              Changes below apply only to this board unless saved as the notebook default.
            </p>
          )}
        </div>
      )}

      {/* Independent Surface Note + Presets */}
      <div>
        <SectionHeader
          title="Surface Presets"
          right={
            <button
              type="button"
              onClick={() => setSavingPreset((v) => !v)}
              className="inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--accent-primary)] hover:bg-[var(--accent-soft)]"
            >
              <Plus size={11} />
              <span>Save Current</span>
            </button>
          }
        />

        {savingPreset && (
          <div className="mb-2.5 flex items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-subtle)] p-1.5">
            <input
              type="text"
              autoFocus
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="Preset name…"
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleSaveCustomPreset();
                if (e.key === 'Escape') setSavingPreset(false);
              }}
              className="h-6 min-w-0 flex-1 rounded-[4px] border border-[var(--border-default)] bg-[var(--surface-input)] px-1.5 text-[11.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
            />
            <button
              type="button"
              onClick={() => void handleSaveCustomPreset()}
              className="rounded-[4px] bg-[var(--accent-primary)] px-2 py-1 text-[11px] font-medium text-white hover:bg-[var(--accent-primary-hover)]"
            >
              Save
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-1.5">
          {allPresets.map((preset) => {
            const isActive =
              bg.presetId === preset.id ||
              areBoardBackgroundsEqual(bg, preset.background);
            const isNotebookDefaultPreset =
              Boolean(parentNotebook) &&
              areBoardBackgroundsEqual(preset.background, notebookDefaultBg);
            return (
              <div
                key={preset.id}
                className={`group relative rounded-[7px] border p-1.5 transition-colors ${
                  isActive
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] hover:border-[var(--border-strong)]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => applyPreset(preset)}
                  title={
                    isNotebookDefaultPreset
                      ? `${preset.description} (Notebook default)`
                      : preset.description
                  }
                  className="block w-full text-left"
                >
                  <div className="relative">
                    <PresetThumbnail bg={preset.background} />
                    {isNotebookDefaultPreset && (
                      <span className="pointer-events-none absolute top-1 left-1 rounded-[3px] bg-[var(--surface-elevated)]/90 px-1 py-[1px] text-[9px] font-semibold tracking-tight text-[var(--accent-primary)] shadow-2xs">
                        Default
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-1">
                    <span className="truncate text-[11px] font-medium text-[var(--text-primary)]">
                      {preset.name}
                    </span>
                    {isActive && (
                      <Check
                        size={11}
                        className="shrink-0 text-[var(--accent-primary)]"
                      />
                    )}
                  </div>
                </button>
                {preset.category === 'custom' && (
                  <button
                    type="button"
                    title="Delete custom preset"
                    aria-label={`Delete preset ${preset.name}`}
                    onClick={() => void deleteCustomBackgroundPreset(preset.id)}
                    className="absolute top-2 right-2 rounded-[4px] bg-[var(--surface-elevated)]/90 p-0.5 text-[var(--text-tertiary)] opacity-0 shadow-xs transition-opacity hover:text-[var(--status-danger)] group-hover:opacity-100"
                  >
                    <Trash2 size={11} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Pattern Type */}
      <div className="space-y-2.5 border-t border-[var(--border-subtle)] pt-3">
        <SectionHeader title="Pattern Type" />
        <div className="grid grid-cols-2 gap-1">
          {BACKGROUND_TYPES.map((t) => {
            const active = bg.type === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() =>
                  commitBackgroundPatch({
                    type: t.id,
                    gridVisible: t.id === 'blank' ? false : true,
                    presetId: undefined,
                  })
                }
                className={`rounded-[5px] border px-2 py-1 text-left text-[11.5px] transition-colors ${
                  active
                    ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] font-medium text-[var(--accent-primary)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Custom Image Upload Controls */}
        {bg.type === 'image' && (
          <div className="space-y-2.5 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-2.5">
            <input
              ref={bgFileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleUploadBgImage(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => bgFileInputRef.current?.click()}
              className="flex w-full items-center justify-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] py-1.5 text-[11.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              <ImagePlus size={13} />
              <span>
                {bg.backgroundImageAssetId
                  ? 'Replace Background Image…'
                  : 'Choose Background Image…'}
              </span>
            </button>
            <SegmentedControl
              size="xs"
              value={bg.backgroundImageMode ?? 'contain'}
              options={[
                { value: 'tile', label: 'Tile' },
                { value: 'contain', label: 'Fit' },
                { value: 'cover', label: 'Fill' },
                { value: 'center', label: '1:1' },
              ]}
              onChange={(backgroundImageMode) =>
                commitBackgroundPatch({ backgroundImageMode })
              }
            />
            <SliderField
              label="Image Opacity"
              value={Math.round((bg.backgroundImageOpacity ?? 1) * 100)}
              min={10}
              max={100}
              step={5}
              unit="%"
              onChange={(pct) =>
                commitBackgroundPatch({ backgroundImageOpacity: pct / 100 })
              }
            />
          </div>
        )}
      </div>

      {/* Surface & Grid Fine Controls */}
      <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
        <SectionHeader title="Surface & Grid" />

        <ColorSwatchPicker
          label="Canvas Color"
          value={bg.backgroundColor}
          swatches={SURFACE_BG_SWATCHES}
          onChange={(backgroundColor) =>
            commitBackgroundPatch({ backgroundColor, presetId: undefined })
          }
        />

        <ToggleRow
          label="Show Pattern / Grid"
          checked={bg.gridVisible}
          onChange={(gridVisible) => commitBackgroundPatch({ gridVisible })}
        />

        {bg.gridVisible && bg.type !== 'blank' && (
          <div className="space-y-2.5">
            <ColorSwatchPicker
              label="Grid Color"
              value={bg.gridColor}
              onChange={(gridColor) =>
                commitBackgroundPatch({ gridColor, presetId: undefined })
              }
            />

            <SliderField
              label="Grid Opacity"
              value={Math.round(bg.gridOpacity * 100)}
              min={5}
              max={100}
              step={2}
              unit="%"
              onChange={(pct) =>
                commitBackgroundPatch({ gridOpacity: pct / 100 })
              }
            />

            <SliderField
              label="Grid Spacing"
              value={bg.gridSpacing}
              min={10}
              max={80}
              step={2}
              unit="px"
              onChange={(gridSpacing) => commitBackgroundPatch({ gridSpacing })}
            />

            <SliderField
              label="Line / Dot Thickness"
              value={bg.gridThickness}
              min={0.5}
              max={4}
              step={0.25}
              unit="px"
              onChange={(gridThickness) =>
                commitBackgroundPatch({ gridThickness })
              }
            />

            <SliderField
              label="Major Grid Interval"
              value={bg.majorGridInterval}
              min={0}
              max={10}
              step={1}
              formatValue={(v) => (v <= 1 ? 'Off' : `Every ${v}`)}
              onChange={(majorGridInterval) =>
                commitBackgroundPatch({ majorGridInterval })
              }
            />
          </div>
        )}

        <ToggleRow
          label="Margin Guide"
          description="Vertical drafting / notebook rule."
          checked={bg.marginGuides}
          onChange={(marginGuides) => commitBackgroundPatch({ marginGuides })}
        />

        {bg.marginGuides && (
          <div className="space-y-2.5">
            <ColorSwatchPicker
              label="Margin Color"
              value={bg.marginColor}
              onChange={(marginColor) => commitBackgroundPatch({ marginColor })}
            />
            <SliderField
              label="Margin Offset X"
              value={bg.marginOffset ?? -380}
              min={-900}
              max={900}
              step={20}
              unit="px"
              onChange={(marginOffset) =>
                commitBackgroundPatch({ marginOffset })
              }
            />
          </div>
        )}

        <label className="block space-y-1">
          <span className="text-[11px] text-[var(--text-secondary)]">
            Paper Texture
          </span>
          <select
            value={bg.texture}
            onChange={(e) =>
              commitBackgroundPatch({
                texture: e.target.value as BackgroundTexture,
              })
            }
            className="h-7 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
          >
            {TEXTURE_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}
