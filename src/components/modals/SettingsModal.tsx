import {
  CheckCircle2,
  Download,
  FolderOpen,
  Grid3x3,
  HardDrive,
  Keyboard,
  Monitor,
  Moon,
  Palette,
  PenTool,
  RotateCcw,
  Search,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { getTesseraAPI } from '../../services/tesseraClient';
import { useSettingsStore } from '../../store/settingsStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import {
  BUILT_IN_BACKGROUND_PRESETS,
  PAPER_MARGIN_PRESETS,
  type InkToolPreset,
  type PaperMarginPreset,
  type PaperOrientation,
  type PaperSizePreset,
} from '../../types/document';
import type { ExportFormat, PdfOrientation, PdfPaperSize } from '../../types/export';
import {
  DEFAULT_SHORTCUTS,
  type AppTheme,
  type ShapeDetectionMode,
  type ShortcutAction,
} from '../../types/settings';
import {
  formatKeyboardEventToCombo,
  normalizeComboForComparison,
} from '../../utils/shortcuts';
import {
  createPaperLayout,
  detectPaperMarginPreset,
  normalizePaperTemplateBackground,
  stripPaperLayoutFromBackground,
} from '../../utils/paperLayout';
import { PressureCurveEditor } from '../common/PressureCurveEditor';
import {
  Kbd,
  SectionHeader,
  SegmentedControl,
  SliderField,
  ToggleRow,
} from '../common/UiPrimitives';
import { PEN_META } from '../toolbar/CanvasToolbar';

type SettingsSection =
  | 'appearance'
  | 'canvas'
  | 'drawing'
  | 'storage'
  | 'export'
  | 'shortcuts';

const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  'tool.select': 'Select Tool',
  'tool.hand': 'Hand / Pan Tool',
  'tool.lasso': 'Freeform Lasso Select',
  'tool.eraser': 'Eraser Tool',
  'tool.laser': 'Laser Pointer',
  'tool.ballpoint': 'Ballpoint Pen',
  'tool.fountain': 'Fountain Pen',
  'tool.pencil': 'Graphite Pencil',
  'tool.mechanical-pencil': 'Mechanical Pencil',
  'tool.marker': 'Chisel Marker',
  'tool.highlighter': 'Highlighter',
  'tool.brush': 'Brush Pen',
  'tool.text': 'Text Block Tool',
  'tool.shape': 'Geometric Shape Tool',
  'tool.line': 'Line Tool',
  'tool.arrow': 'Arrow Tool',
  'tool.connector': 'Smart Connector Tool',
  'tool.node': 'Diagram Node Tool',
  'tool.container': 'Container Frame Tool',
  'edit.undo': 'Undo',
  'edit.redo': 'Redo',
  'edit.copy': 'Copy Selection',
  'edit.paste': 'Paste / Paste Clipboard Image',
  'edit.duplicate': 'Duplicate Selection',
  'edit.delete': 'Delete Selection',
  'edit.selectAll': 'Select All Objects',
  'edit.group': 'Group Selected Objects',
  'edit.ungroup': 'Ungroup Selection',
  'view.zoomIn': 'Zoom In',
  'view.zoomOut': 'Zoom Out',
  'view.zoomReset': 'Reset Zoom to 100%',
  'view.fitContent': 'Fit Board Content',
  'view.toggleSidebar': 'Toggle Library Sidebar',
  'view.toggleInspector': 'Toggle Right Inspector',
  'view.focusMode': 'Toggle Focus Mode',
  'file.newBoard': 'Create New Board',
  'file.save': 'Save Board Immediately',
  'file.export': 'Open Export Dialog',
  'file.search': 'Focus Library Search',
};

interface LiveStylusState {
  pointerType: string;
  pressure: number;
  tiltX: number;
  tiltY: number;
  twist: number;
  coalesced: number;
  active: boolean;
}

export function SettingsModal() {
  const activeModal = useWorkspaceStore((s) => s.activeModal);
  const settingsInitialSection = useWorkspaceStore(
    (s) => s.settingsInitialSection,
  );
  const closeModal = useWorkspaceStore((s) => s.closeModal);
  const autosaveDebounceMs = useWorkspaceStore((s) => s.autosaveDebounceMs);
  const setAutosaveDebounceMs = useWorkspaceStore(
    (s) => s.setAutosaveDebounceMs,
  );
  const lastInkTool = useWorkspaceStore((s) => s.toolState.lastInkTool);
  const setActiveTool = useWorkspaceStore((s) => s.setActiveTool);
  const setSidebarWidth = useWorkspaceStore((s) => s.setSidebarWidth);
  const openConfirmDialog = useWorkspaceStore((s) => s.openConfirmDialog);
  const addToast = useWorkspaceStore((s) => s.addToast);

  const settings = useSettingsStore((s) => s.settings);
  const migratingStorage = useSettingsStore((s) => s.migratingStorage);
  const updateSettings = useSettingsStore((s) => s.updateSettings);
  const setTheme = useSettingsStore((s) => s.setTheme);
  const resetSettings = useSettingsStore((s) => s.resetSettings);
  const changeStorageLocation = useSettingsStore(
    (s) => s.changeStorageLocation,
  );

  const [section, setSection] = useState<SettingsSection>('appearance');
  const [shortcutFilter, setShortcutFilter] = useState('');
  const [recordingAction, setRecordingAction] = useState<ShortcutAction | null>(null);
  const [cleaningAssets, setCleaningAssets] = useState(false);
  const [cleanResult, setCleanResult] = useState<string | null>(null);
  const [migrationMessage, setMigrationMessage] = useState<string | null>(null);
  const [stylusDiag, setStylusDiag] = useState<LiveStylusState>({
    pointerType: 'none',
    pressure: 0,
    tiltX: 0,
    tiltY: 0,
    twist: 0,
    coalesced: 0,
    active: false,
  });

  useEffect(() => {
    if (activeModal === 'settings') {
      const valid: SettingsSection[] = [
        'appearance',
        'canvas',
        'drawing',
        'storage',
        'export',
        'shortcuts',
      ];
      if (
        settingsInitialSection &&
        valid.includes(settingsInitialSection as SettingsSection)
      ) {
        setSection(settingsInitialSection as SettingsSection);
      } else {
        setSection('appearance');
      }
      setCleanResult(null);
      setMigrationMessage(null);
      setRecordingAction(null);
    }
  }, [activeModal, settingsInitialSection]);

  useEffect(() => {
    if (activeModal !== 'settings') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (recordingAction) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') {
          setRecordingAction(null);
          return;
        }
        const combo = formatKeyboardEventToCombo(e);
        if (!combo) return;
        const normalized = normalizeComboForComparison(combo);
        const conflict = (Object.keys(SHORTCUT_LABELS) as ShortcutAction[]).find(
          (a) =>
            a !== recordingAction &&
            normalizeComboForComparison(settings.shortcuts[a]) === normalized,
        );
        void updateSettings({ shortcuts: { [recordingAction]: combo } });
        setRecordingAction(null);
        if (conflict) {
          addToast({
            kind: 'warning',
            title: `Shortcut "${combo}" already assigned`,
            description: `Also used by "${SHORTCUT_LABELS[conflict]}".`,
            durationMs: 4500,
          });
        }
        return;
      }
      if (e.key === 'Escape') closeModal();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [activeModal, closeModal, recordingAction, settings.shortcuts, updateSettings, addToast]);

  const filteredShortcuts = useMemo(() => {
    const q = shortcutFilter.trim().toLowerCase();
    return (Object.keys(SHORTCUT_LABELS) as ShortcutAction[])
      .map((action) => ({
        action,
        label: SHORTCUT_LABELS[action],
        combo: settings.shortcuts[action],
      }))
      .filter(
        (item) =>
          !q ||
          item.label.toLowerCase().includes(q) ||
          item.combo.toLowerCase().includes(q) ||
          item.action.toLowerCase().includes(q),
      );
  }, [shortcutFilter, settings.shortcuts]);

  if (activeModal !== 'settings') return null;

  const handleChangeStorageLocation = async () => {
    const api = getTesseraAPI();
    const picked = await api.dialogs.selectDirectory({
      title: 'Choose New Tessera Storage Folder',
      defaultPath: settings.storageLocation || undefined,
    });
    if (!picked) return;

    setMigrationMessage(null);
    try {
      const res = await changeStorageLocation(picked, true);
      const msg = `Migrated ${res.migratedFiles} files to ${res.storageLocation}`;
      setMigrationMessage(msg);
      addToast({
        kind: 'success',
        title: 'Storage location updated',
        description: msg,
        durationMs: 6000,
      });
    } catch (err) {
      addToast({
        kind: 'error',
        title: 'Storage migration failed',
        description: err instanceof Error ? err.message : 'Unable to migrate',
      });
    }
  };

  const handleOpenStorageExplorer = async () => {
    if (!settings.storageLocation) return;
    await getTesseraAPI().dialogs.revealInExplorer(settings.storageLocation);
  };

  const handleCleanUnusedAssets = async () => {
    setCleaningAssets(true);
    setCleanResult(null);
    try {
      const res = await getTesseraAPI().assets.deleteUnused();
      const kb = (res.freedBytes / 1024).toFixed(1);
      const msg =
        res.deletedCount === 0
          ? 'All local assets are actively referenced — nothing to clean.'
          : `Removed ${res.deletedCount} unused asset${res.deletedCount === 1 ? '' : 's'} (${kb} KB freed).`;
      setCleanResult(msg);
      addToast({ kind: 'info', title: 'Asset cleanup complete', description: msg });
    } catch (err) {
      addToast({
        kind: 'error',
        title: 'Asset cleanup failed',
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    } finally {
      setCleaningAssets(false);
    }
  };

  const handleResetAll = () => {
    openConfirmDialog({
      title: 'Reset all settings to defaults?',
      message:
        'This resets appearance, canvas, drawing, export, and shortcut preferences to Tessera defaults. Your notebooks, boards, and backups are not affected.',
      confirmLabel: 'Reset Settings',
      destructive: true,
      onConfirm: async () => {
        await resetSettings();
        addToast({ kind: 'info', title: 'Settings restored to defaults' });
      },
    });
  };

  const navItems: {
    id: SettingsSection;
    label: string;
    icon: React.ReactNode;
  }[] = [
    { id: 'appearance', label: 'Appearance', icon: <Palette size={14} /> },
    { id: 'canvas', label: 'Canvas & Zoom', icon: <Grid3x3 size={14} /> },
    { id: 'drawing', label: 'Drawing & Pen', icon: <PenTool size={14} /> },
    { id: 'storage', label: 'Storage & Backups', icon: <HardDrive size={14} /> },
    { id: 'export', label: 'Export Preferences', icon: <Download size={14} /> },
    { id: 'shortcuts', label: 'Shortcuts', icon: <Keyboard size={14} /> },
  ];

  const allBgPresets = [
    ...BUILT_IN_BACKGROUND_PRESETS,
    ...settings.customBackgroundPresets,
  ];

  return (
    <div
      className="fixed inset-0 flex items-center justify-center bg-black/45 p-4"
      style={{ zIndex: 'var(--z-modal)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tessera-settings-title"
    >
      <div className="flex h-[min(84vh,640px)] w-full max-w-[820px] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--surface-elevated)] shadow-[var(--shadow-lg)]">
        {/* Left Navigation Rail */}
        <nav
          aria-label="Settings sections"
          className="flex w-[204px] shrink-0 flex-col justify-between border-r border-[var(--border-subtle)] bg-[var(--surface-sidebar)] p-3"
        >
          <div>
            <h2
              id="tessera-settings-title"
              className="px-2 pb-3 text-[13.5px] font-semibold text-[var(--text-primary)]"
            >
              Settings
            </h2>
            <div className="space-y-0.5">
              {navItems.map((item) => {
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    className={`flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-[12.5px] font-medium transition-colors ${
                      active
                        ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={handleResetAll}
            className="flex items-center gap-1.5 rounded-[6px] px-2.5 py-1.5 text-[11.5px] text-[var(--text-tertiary)] hover:bg-[var(--status-danger-soft)] hover:text-[var(--status-danger)]"
          >
            <RotateCcw size={12.5} />
            <span>Reset to Defaults</span>
          </button>
        </nav>

        {/* Right Section Content */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-6 py-3.5">
            <span className="text-[13.5px] font-semibold text-[var(--text-primary)]">
              {navItems.find((n) => n.id === section)?.label}
            </span>
            <button
              type="button"
              onClick={closeModal}
              aria-label="Close settings"
              className="rounded-[5px] p-1 text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              <X size={15} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-5">
            {/* 1. APPEARANCE */}
            {section === 'appearance' && (
              <div className="space-y-5">
                <div>
                  <SectionHeader title="Workspace Theme" />
                  <p className="mb-3 text-[11.5px] text-[var(--text-secondary)]">
                    Controls Tessera's desktop chrome only. Each board renders
                    its own independent paper, grid, or blueprint surface.
                  </p>
                  <SegmentedControl
                    value={settings.appTheme}
                    options={[
                      { value: 'light', label: 'Light', icon: <Sun size={13} /> },
                      { value: 'dark', label: 'Dark', icon: <Moon size={13} /> },
                      {
                        value: 'system',
                        label: 'System',
                        icon: <Monitor size={13} />,
                      },
                    ]}
                    onChange={(t: AppTheme) => void setTheme(t)}
                  />
                </div>

                <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
                  <SectionHeader title="Sidebar & Layout" />
                  <ToggleRow
                    label="Open Library Sidebar on Startup"
                    checked={settings.sidebarBehavior.defaultOpen}
                    onChange={(defaultOpen) =>
                      void updateSettings({ sidebarBehavior: { defaultOpen } })
                    }
                  />
                  <ToggleRow
                    label="Auto-collapse Panels in Focus Mode"
                    checked={settings.sidebarBehavior.autoCollapseInFocusMode}
                    onChange={(autoCollapseInFocusMode) =>
                      void updateSettings({
                        sidebarBehavior: { autoCollapseInFocusMode },
                      })
                    }
                  />
                  <SliderField
                    label="Default Sidebar Width"
                    value={settings.sidebarBehavior.width}
                    min={220}
                    max={380}
                    step={8}
                    unit="px"
                    onChange={(width) => {
                      setSidebarWidth(width);
                      void updateSettings({ sidebarBehavior: { width } });
                    }}
                  />
                  <SliderField
                    label="Recent Boards Shown"
                    value={settings.sidebarBehavior.showRecentCount}
                    min={3}
                    max={12}
                    step={1}
                    onChange={(showRecentCount) =>
                      void updateSettings({
                        sidebarBehavior: { showRecentCount },
                      })
                    }
                  />
                </div>
              </div>
            )}

            {/* 2. CANVAS & ZOOM */}
            {section === 'canvas' && (
              <div className="space-y-5">
                <div className="space-y-3">
                  <SectionHeader title="Default New Board Surface" />
                  <label className="block space-y-1">
                    <span className="text-[11.5px] text-[var(--text-secondary)]">
                      Preset applied when creating a new infinite board
                    </span>
                    <select
                      aria-label="Default new board surface"
                      value={settings.defaultBackground.presetId ?? 'brainstorming'}
                      onChange={(e) => {
                        const found = allBgPresets.find(
                          (p) => p.id === e.target.value,
                        );
                        if (found) {
                          void updateSettings({
                            defaultBackground: stripPaperLayoutFromBackground(
                              found.background,
                            ),
                          });
                        }
                      }}
                      className="h-8 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2.5 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
                    >
                      {allBgPresets.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.background.type})
                        </option>
                      ))}
                    </select>
                  </label>

                  {(() => {
                    const paperDefault = normalizePaperTemplateBackground(
                      settings.defaultPaperBackground,
                    );
                    const paperCfg = paperDefault.paper ?? createPaperLayout();
                    const marginPreset = detectPaperMarginPreset(paperCfg.margins);
                    return (
                      <div className="space-y-2.5 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-3">
                        <SectionHeader title="Default New Paper Surface" />
                        <label className="block space-y-1">
                          <span className="text-[11.5px] text-[var(--text-secondary)]">
                            Preset applied when creating a new fixed-margin paper
                          </span>
                          <select
                            aria-label="Default new paper surface"
                            value={paperDefault.presetId ?? 'lecture-notes'}
                            onChange={(e) => {
                              const found = allBgPresets.find(
                                (p) => p.id === e.target.value,
                              );
                              if (found) {
                                void updateSettings({
                                  defaultPaperBackground:
                                    normalizePaperTemplateBackground({
                                      ...found.background,
                                      layoutMode: 'paper',
                                      paper: paperCfg,
                                    }),
                                });
                              }
                            }}
                            className="h-8 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2.5 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
                          >
                            {allBgPresets.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} ({p.background.type})
                              </option>
                            ))}
                          </select>
                        </label>
                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <span className="mb-1 block text-[10.5px] font-medium text-[var(--text-secondary)]">
                              Paper Size
                            </span>
                            <select
                              aria-label="Default paper size"
                              value={paperCfg.size}
                              onChange={(e) =>
                                void updateSettings({
                                  defaultPaperBackground:
                                    normalizePaperTemplateBackground({
                                      ...paperDefault,
                                      paper: createPaperLayout({
                                        size: e.target.value as PaperSizePreset,
                                        orientation: paperCfg.orientation,
                                        margins: paperCfg.margins,
                                      }),
                                    }),
                                })
                              }
                              className="h-7 w-full rounded-[5px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2 text-[11.5px] uppercase text-[var(--text-primary)] outline-none"
                            >
                              <option value="a4">A4</option>
                              <option value="letter">Letter</option>
                              <option value="b5">B5</option>
                              <option value="a5">A5</option>
                            </select>
                          </div>
                          <div>
                            <span className="mb-1 block text-[10.5px] font-medium text-[var(--text-secondary)]">
                              Orientation
                            </span>
                            <select
                              aria-label="Default paper orientation"
                              value={paperCfg.orientation}
                              onChange={(e) =>
                                void updateSettings({
                                  defaultPaperBackground:
                                    normalizePaperTemplateBackground({
                                      ...paperDefault,
                                      paper: createPaperLayout({
                                        size: paperCfg.size,
                                        orientation: e.target
                                          .value as PaperOrientation,
                                        margins: paperCfg.margins,
                                      }),
                                    }),
                                })
                              }
                              className="h-7 w-full rounded-[5px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2 text-[11.5px] text-[var(--text-primary)] outline-none"
                            >
                              <option value="portrait">Portrait</option>
                              <option value="landscape">Landscape</option>
                            </select>
                          </div>
                          <div>
                            <span className="mb-1 block text-[10.5px] font-medium text-[var(--text-secondary)]">
                              Margins
                            </span>
                            <select
                              aria-label="Default paper margins"
                              value={marginPreset === 'custom' ? 'standard' : marginPreset}
                              onChange={(e) => {
                                const mp = e.target.value as PaperMarginPreset;
                                void updateSettings({
                                  defaultPaperBackground:
                                    normalizePaperTemplateBackground({
                                      ...paperDefault,
                                      paper: createPaperLayout({
                                        size: paperCfg.size,
                                        orientation: paperCfg.orientation,
                                        margins: { ...PAPER_MARGIN_PRESETS[mp] },
                                      }),
                                    }),
                                });
                              }}
                              className="h-7 w-full rounded-[5px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2 text-[11.5px] text-[var(--text-primary)] outline-none"
                            >
                              <option value="narrow">Narrow</option>
                              <option value="standard">Standard</option>
                              <option value="wide">Wide</option>
                            </select>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  <div className="space-y-1">
                    <SliderField
                      label="Auto-Save Interval"
                      value={Math.max(10, Math.round(autosaveDebounceMs / 1000))}
                      min={10}
                      max={180}
                      step={5}
                      unit="s"
                      onChange={(sec) => {
                        setAutosaveDebounceMs(sec * 1000);
                        void updateSettings({
                          backupSettings: { autosaveIntervalSeconds: sec },
                        });
                      }}
                    />
                    <p className="text-[11px] text-[var(--text-tertiary)]">
                      Saves on a fixed interval only after pausing writing for 4
                      seconds.
                    </p>
                  </div>

                  <ToggleRow
                    label="Snap to Grid"
                    checked={settings.canvasDefaults.snapToGrid}
                    onChange={(snapToGrid) =>
                      void updateSettings({ canvasDefaults: { snapToGrid } })
                    }
                  />
                  <ToggleRow
                    label="Snap to Objects & Smart Guides"
                    checked={settings.canvasDefaults.showSmartGuides}
                    onChange={(showSmartGuides) =>
                      void updateSettings({
                        canvasDefaults: {
                          showSmartGuides,
                          snapToObjects: showSmartGuides,
                        },
                      })
                    }
                  />
                  <ToggleRow
                    label="Show World Coordinates HUD"
                    checked={settings.canvasDefaults.showCoordinates}
                    onChange={(showCoordinates) =>
                      void updateSettings({
                        canvasDefaults: { showCoordinates },
                      })
                    }
                  />
                </div>

                <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
                  <SectionHeader title="Zoom & Viewport Navigation" />
                  <SliderField
                    label="Wheel Zoom Sensitivity"
                    value={settings.zoomBehavior.wheelZoomSensitivity}
                    min={0.4}
                    max={2.2}
                    step={0.1}
                    unit="×"
                    onChange={(wheelZoomSensitivity) =>
                      void updateSettings({
                        zoomBehavior: { wheelZoomSensitivity },
                      })
                    }
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <SliderField
                      label="Min Zoom"
                      value={Math.round(settings.zoomBehavior.minZoom * 100)}
                      min={2}
                      max={25}
                      step={1}
                      unit="%"
                      onChange={(pct) =>
                        void updateSettings({
                          zoomBehavior: { minZoom: pct / 100 },
                        })
                      }
                    />
                    <SliderField
                      label="Max Zoom"
                      value={Math.round(settings.zoomBehavior.maxZoom * 100)}
                      min={400}
                      max={3200}
                      step={100}
                      unit="%"
                      onChange={(pct) =>
                        void updateSettings({
                          zoomBehavior: { maxZoom: pct / 100 },
                        })
                      }
                    />
                  </div>
                  <ToggleRow
                    label="Smooth Animated Zoom"
                    checked={settings.zoomBehavior.smoothZoom}
                    onChange={(smoothZoom) =>
                      void updateSettings({ zoomBehavior: { smoothZoom } })
                    }
                  />
                  <ToggleRow
                    label="Zoom Toward Cursor"
                    checked={settings.zoomBehavior.zoomToCursor}
                    onChange={(zoomToCursor) =>
                      void updateSettings({ zoomBehavior: { zoomToCursor } })
                    }
                  />
                </div>
              </div>
            )}

            {/* 3. DRAWING & PEN + LIVE HARDWARE DIAGNOSTICS */}
            {section === 'drawing' && (
              <div className="space-y-5">
                <div className="space-y-3">
                  <SectionHeader title="Windows Ink & Stylus Input" />
                  <label className="block space-y-1">
                    <span className="text-[11.5px] text-[var(--text-secondary)]">
                      Active Pen Preset
                    </span>
                    <select
                      value={lastInkTool}
                      onChange={(e) =>
                        setActiveTool(e.target.value as InkToolPreset)
                      }
                      className="h-8 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2.5 text-[12px] text-[var(--text-primary)] outline-none"
                    >
                      {PEN_META.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label} — {p.description}
                        </option>
                      ))}
                    </select>
                  </label>

                  <ToggleRow
                    label="Palm Rejection"
                    description="Suppresses accidental touch input while stylus is active."
                    checked={settings.canvasDefaults.palmRejection}
                    onChange={(palmRejection) =>
                      void updateSettings({ canvasDefaults: { palmRejection } })
                    }
                  />
                  <ToggleRow
                    label="Stylus-Only Drawing Mode"
                    description="Only pen/stylus creates strokes; touch gestures pan and pinch-zoom."
                    checked={settings.canvasDefaults.stylusOnlyDrawing}
                    onChange={(stylusOnlyDrawing) =>
                      void updateSettings({
                        canvasDefaults: { stylusOnlyDrawing },
                      })
                    }
                  />
                  <ToggleRow
                    label="Enable Stylus Tilt (tiltX / tiltY)"
                    checked={settings.pressureSensitivity.enableTilt}
                    onChange={(enableTilt) =>
                      void updateSettings({
                        pressureSensitivity: { enableTilt },
                      })
                    }
                  />
                  <ToggleRow
                    label="High-Frequency Coalesced Pointer Events"
                    description="Uses getCoalescedPoints() for 120–240Hz Windows Ink tablets."
                    checked={settings.pressureSensitivity.useCoalescedEvents}
                    onChange={(useCoalescedEvents) =>
                      void updateSettings({
                        pressureSensitivity: { useCoalescedEvents },
                      })
                    }
                  />

                  <div className="space-y-1.5 pt-1">
                    <div className="text-[12px] font-medium text-[var(--text-primary)]">
                      Auto-Detect Shapes
                    </div>
                    <SegmentedControl
                      size="sm"
                      value={settings.canvasDefaults.shapeDetectionMode ?? 'hold'}
                      options={[
                        { value: 'off', label: 'Off' },
                        { value: 'hold', label: 'Draw & Hold' },
                        { value: 'auto', label: 'Auto' },
                      ]}
                      onChange={(shapeDetectionMode: ShapeDetectionMode) =>
                        void updateSettings({
                          canvasDefaults: { shapeDetectionMode },
                        })
                      }
                    />
                    <p className="text-[11px] text-[var(--text-tertiary)]">
                      {(settings.canvasDefaults.shapeDetectionMode ?? 'hold') === 'auto'
                        ? 'Instantly converts recognized freehand shapes, lines, and arrows on release (skips highlighter).'
                        : (settings.canvasDefaults.shapeDetectionMode ?? 'hold') === 'hold'
                          ? 'Pause briefly at the end of a stroke to preview and snap into a clean geometric shape.'
                          : 'Disables automatic shape recognition during drawing.'}
                    </p>
                  </div>
                </div>

                <div className="border-t border-[var(--border-subtle)] pt-4">
                  <PressureCurveEditor
                    curve={settings.pressureSensitivity.globalCurve}
                    liveInputPressure={
                      stylusDiag.active ? stylusDiag.pressure : null
                    }
                    onChange={(globalCurve) =>
                      void updateSettings({
                        pressureSensitivity: { globalCurve },
                      })
                    }
                  />
                </div>

                {/* Live Hardware Pen Diagnostics Pad */}
                <div className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
                  <SectionHeader title="Hardware Stylus Diagnostics" />
                  <div
                    className="tessera-canvas-surface flex h-24 flex-col items-center justify-center rounded-[var(--radius-md)] border border-dashed border-[var(--border-strong)] bg-[var(--surface-input)] text-center transition-colors hover:border-[var(--accent-primary)]"
                    onPointerDown={(e) => {
                      try {
                        e.currentTarget.setPointerCapture?.(e.pointerId);
                      } catch {
                        // Ignore synthetic or non-active pointer IDs
                      }
                      const coalesced =
                        typeof e.nativeEvent.getCoalescedEvents === 'function'
                          ? e.nativeEvent.getCoalescedEvents().length
                          : 1;
                      setStylusDiag({
                        pointerType: e.pointerType,
                        pressure: e.pressure,
                        tiltX: e.tiltX,
                        tiltY: e.tiltY,
                        twist: e.twist,
                        coalesced,
                        active: true,
                      });
                    }}
                    onPointerMove={(e) => {
                      if (!stylusDiag.active && e.pointerType !== 'pen') return;
                      const coalesced =
                        typeof e.nativeEvent.getCoalescedEvents === 'function'
                          ? e.nativeEvent.getCoalescedEvents().length
                          : 1;
                      setStylusDiag({
                        pointerType: e.pointerType,
                        pressure: e.pressure,
                        tiltX: e.tiltX,
                        tiltY: e.tiltY,
                        twist: e.twist,
                        coalesced,
                        active: e.buttons > 0 || e.pressure > 0,
                      });
                    }}
                    onPointerUp={(e) => {
                      try {
                        e.currentTarget.releasePointerCapture?.(e.pointerId);
                      } catch {
                        // Ignore if pointer capture was not active
                      }
                      setStylusDiag((prev) => ({ ...prev, active: false }));
                    }}
                  >
                    <div className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                      Press or glide your stylus / pointer here to verify Windows
                      Ink telemetry
                    </div>
                    <div className="font-mono-tech mt-2 flex flex-wrap justify-center gap-3 text-[11px] text-[var(--text-primary)]">
                      <span>type: {stylusDiag.pointerType}</span>
                      <span>pressure: {stylusDiag.pressure.toFixed(3)}</span>
                      <span>
                        tilt: ({stylusDiag.tiltX}°, {stylusDiag.tiltY}°)
                      </span>
                      <span>samples: {stylusDiag.coalesced}</span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 4. STORAGE & BACKUPS */}
            {section === 'storage' && (
              <div className="space-y-5">
                <div className="space-y-2.5">
                  <SectionHeader title="Local Storage Directory" />
                  <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-input)] px-3 py-2 font-mono-tech text-[11.5px] break-all text-[var(--text-primary)]">
                    {settings.storageLocation || 'Default Documents/Tessera'}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={migratingStorage}
                      onClick={() => void handleChangeStorageLocation()}
                      className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--accent-primary)] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[var(--accent-primary-hover)] disabled:opacity-50"
                    >
                      <HardDrive size={13} />
                      <span>
                        {migratingStorage
                          ? 'Migrating Library…'
                          : 'Change Storage Location…'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleOpenStorageExplorer()}
                      className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                    >
                      <FolderOpen size={13} />
                      <span>Open in Explorer</span>
                    </button>
                  </div>

                  {migrationMessage && (
                    <div className="flex items-center gap-2 rounded-[6px] bg-[var(--status-success-soft)] px-3 py-2 text-[11.5px] text-[var(--status-success)]">
                      <CheckCircle2 size={14} />
                      <span>{migrationMessage}</span>
                    </div>
                  )}
                </div>

                <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
                  <SectionHeader title="Rolling Backups" />
                  <ToggleRow
                    label="Automatic Rolling Backups"
                    checked={settings.backupSettings.autoBackupEnabled}
                    onChange={(autoBackupEnabled) =>
                      void updateSettings({
                        backupSettings: { autoBackupEnabled },
                      })
                    }
                  />
                  <SliderField
                    label="Auto-Backup Interval"
                    value={settings.backupSettings.autoBackupIntervalMinutes}
                    min={5}
                    max={60}
                    step={5}
                    unit=" min"
                    onChange={(autoBackupIntervalMinutes) =>
                      void updateSettings({
                        backupSettings: { autoBackupIntervalMinutes },
                      })
                    }
                  />
                  <SliderField
                    label="Retention Count per Board"
                    value={settings.backupSettings.maxBackupsPerBoard}
                    min={3}
                    max={30}
                    step={1}
                    unit=" copies"
                    onChange={(maxBackupsPerBoard) =>
                      void updateSettings({
                        backupSettings: { maxBackupsPerBoard },
                      })
                    }
                  />
                  <ToggleRow
                    label="Create Safety Backup on App Close"
                    checked={settings.backupSettings.backupOnClose}
                    onChange={(backupOnClose) =>
                      void updateSettings({
                        backupSettings: { backupOnClose },
                      })
                    }
                  />
                </div>

                <div className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
                  <SectionHeader title="Asset Maintenance" />
                  <p className="text-[11.5px] text-[var(--text-secondary)]">
                    Scans all local boards and deletes orphaned images or PDF
                    caches no longer referenced by any board.
                  </p>
                  <button
                    type="button"
                    disabled={cleaningAssets}
                    onClick={() => void handleCleanUnusedAssets()}
                    className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
                  >
                    <Trash2 size={13} />
                    <span>
                      {cleaningAssets
                        ? 'Scanning Assets…'
                        : 'Clean Unused Assets'}
                    </span>
                  </button>
                  {cleanResult && (
                    <div className="text-[11.5px] text-[var(--text-secondary)]">
                      {cleanResult}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 5. EXPORT PREFERENCES */}
            {section === 'export' && (
              <div className="space-y-4">
                <SectionHeader title="Default Export Settings" />

                <label className="block space-y-1">
                  <span className="text-[11.5px] text-[var(--text-secondary)]">
                    Default Format
                  </span>
                  <select
                    value={settings.exportPreferences.defaultFormat}
                    onChange={(e) =>
                      void updateSettings({
                        exportPreferences: {
                          defaultFormat: e.target.value as ExportFormat,
                        },
                      })
                    }
                    className="h-8 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2.5 text-[12px] text-[var(--text-primary)] outline-none"
                  >
                    <option value="pdf">Vector PDF (.pdf)</option>
                    <option value="png">High-DPI Image (.png)</option>
                    <option value="svg">Editable Vector (.svg)</option>
                    <option value="tessera">Tessera Backup (.tessera)</option>
                  </select>
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="text-[11.5px] text-[var(--text-secondary)]">
                      Default PDF Paper Size
                    </span>
                    <select
                      value={settings.exportPreferences.defaultPdfPaperSize}
                      onChange={(e) =>
                        void updateSettings({
                          exportPreferences: {
                            defaultPdfPaperSize: e.target.value as PdfPaperSize,
                          },
                        })
                      }
                      className="h-8 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2.5 text-[12px] text-[var(--text-primary)] outline-none"
                    >
                      <option value="A4">A4 (210 × 297 mm)</option>
                      <option value="A3">A3 (297 × 420 mm)</option>
                      <option value="Letter">US Letter</option>
                      <option value="Legal">US Legal</option>
                      <option value="custom">Custom (mm)</option>
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-[11.5px] text-[var(--text-secondary)]">
                      Default Orientation
                    </span>
                    <select
                      value={settings.exportPreferences.defaultPdfOrientation}
                      onChange={(e) =>
                        void updateSettings({
                          exportPreferences: {
                            defaultPdfOrientation: e.target
                              .value as PdfOrientation,
                          },
                        })
                      }
                      className="h-8 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2.5 text-[12px] text-[var(--text-primary)] outline-none"
                    >
                      <option value="auto">Auto (Match Content)</option>
                      <option value="portrait">Portrait</option>
                      <option value="landscape">Landscape</option>
                    </select>
                  </label>
                </div>

                <SliderField
                  label="Default PNG Export Scale"
                  value={settings.exportPreferences.defaultPngScale}
                  min={1}
                  max={4}
                  step={1}
                  unit="×"
                  onChange={(defaultPngScale) =>
                    void updateSettings({
                      exportPreferences: { defaultPngScale },
                    })
                  }
                />

                <ToggleRow
                  label="Include Board Background by Default"
                  checked={settings.exportPreferences.defaultIncludeBackground}
                  onChange={(defaultIncludeBackground) =>
                    void updateSettings({
                      exportPreferences: { defaultIncludeBackground },
                    })
                  }
                />
              </div>
            )}

            {/* 6. KEYBOARD SHORTCUTS */}
            {section === 'shortcuts' && (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search
                      size={13.5}
                      className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[var(--text-tertiary)]"
                    />
                    <input
                      type="text"
                      value={shortcutFilter}
                      onChange={(e) => setShortcutFilter(e.target.value)}
                      placeholder="Filter keyboard shortcuts…"
                      className="h-8 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] pr-3 pl-8 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setRecordingAction(null);
                      void updateSettings({
                        shortcuts: { ...DEFAULT_SHORTCUTS },
                      });
                    }}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-2.5 text-[11.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    <RotateCcw size={12.5} />
                    <span>Reset to Defaults</span>
                  </button>
                </div>

                <p className="text-[11px] text-[var(--text-tertiary)]">
                  Click any binding to record a new shortcut. Press{' '}
                  <Kbd>Esc</Kbd> to cancel. Press <Kbd>?</Kbd> on the canvas
                  anytime for the cheatsheet.
                </p>

                <div className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)]">
                  {filteredShortcuts.map((item) => {
                    const isRecording = recordingAction === item.action;
                    const normalized = normalizeComboForComparison(item.combo);
                    const hasDuplicate = (
                      Object.keys(SHORTCUT_LABELS) as ShortcutAction[]
                    ).some(
                      (a) =>
                        a !== item.action &&
                        normalizeComboForComparison(settings.shortcuts[a]) ===
                          normalized,
                    );
                    return (
                      <button
                        key={item.action}
                        type="button"
                        onClick={() =>
                          setRecordingAction(isRecording ? null : item.action)
                        }
                        className={`flex w-full items-center justify-between px-3.5 py-2 text-left text-[12px] transition-colors ${
                          isRecording
                            ? 'bg-[var(--accent-soft)]'
                            : 'hover:bg-[var(--surface-hover)]'
                        }`}
                      >
                        <span className="flex items-center gap-2 text-[var(--text-primary)]">
                          <span>{item.label}</span>
                          {hasDuplicate && !isRecording && (
                            <span className="rounded-[4px] bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                              Duplicate
                            </span>
                          )}
                        </span>
                        {isRecording ? (
                          <span className="animate-pulse rounded-[5px] border border-[var(--accent-border)] bg-[var(--surface-elevated)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-primary)]">
                            Press keys…
                          </span>
                        ) : (
                          <Kbd>{item.combo}</Kbd>
                        )}
                      </button>
                    );
                  })}
                  {filteredShortcuts.length === 0 && (
                    <div className="px-4 py-6 text-center text-[12px] text-[var(--text-tertiary)]">
                      No matching shortcuts.
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
