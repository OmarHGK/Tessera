/**
 * Tessera Application Settings Contract (Schema v1)
 *
 * READ-ONLY CONTRACT for Phase 2 workers.
 * All settings persist locally in `Tessera/Settings/settings.json`.
 * Note: App UI theme (`light | dark | system`) is strictly independent from
 * per-board canvas backgrounds (`BoardBackground`).
 */

import type {
  BackgroundPreset,
  BoardBackground,
  InkToolPreset,
  PressureCurve,
} from './document';
import { DEFAULT_BOARD_BACKGROUND, DEFAULT_PAPER_BACKGROUND } from './document';
import type { ExportFormat, PdfOrientation, PdfPaperSize } from './export';
import type {
  PenPinnedColorsMap,
  PenToolSettings,
  PersistedToolDefaults,
} from './tools';
import {
  createDefaultPenPinnedColors,
  DEFAULT_PEN_SETTINGS,
  DEFAULT_PERSISTED_TOOL_DEFAULTS,
  DEFAULT_PRESSURE_CURVE,
} from './tools';

export const SETTINGS_SCHEMA_VERSION = 1 as const;

export type AppTheme = 'light' | 'dark' | 'system';

export type ShortcutAction =
  | 'tool.select'
  | 'tool.hand'
  | 'tool.lasso'
  | 'tool.eraser'
  | 'tool.laser'
  | 'tool.ballpoint'
  | 'tool.fountain'
  | 'tool.pencil'
  | 'tool.mechanical-pencil'
  | 'tool.marker'
  | 'tool.highlighter'
  | 'tool.brush'
  | 'tool.text'
  | 'tool.shape'
  | 'tool.line'
  | 'tool.arrow'
  | 'tool.connector'
  | 'tool.node'
  | 'tool.container'
  | 'edit.undo'
  | 'edit.redo'
  | 'edit.copy'
  | 'edit.paste'
  | 'edit.duplicate'
  | 'edit.delete'
  | 'edit.selectAll'
  | 'edit.group'
  | 'edit.ungroup'
  | 'view.zoomIn'
  | 'view.zoomOut'
  | 'view.zoomReset'
  | 'view.fitContent'
  | 'view.toggleSidebar'
  | 'view.toggleInspector'
  | 'view.focusMode'
  | 'file.newBoard'
  | 'file.save'
  | 'file.export'
  | 'file.search';

export type ShortcutMap = Record<ShortcutAction, string>;

export type ShapeDetectionMode = 'off' | 'hold' | 'auto';

export interface CanvasDefaultSettings {
  snapToGrid: boolean;
  snapToObjects: boolean;
  showSmartGuides: boolean;
  showMinimap: boolean;
  showCoordinates: boolean;
  palmRejection: boolean;
  /** When enabled, active stylus draws while single-finger touch pans/pinch-zooms. */
  stylusOnlyDrawing: boolean;
  /** Controls automatic geometric shape detection from freehand ink strokes. */
  shapeDetectionMode: ShapeDetectionMode;
  renderQuality: 'balanced' | 'high';
  hardwareAcceleration: boolean;
}

export interface PressureSensitivitySettings {
  globalCurve: PressureCurve;
  enableTilt: boolean;
  useCoalescedEvents: boolean;
  usePredictedPoints: boolean;
  smoothingStrength: number;
}

export interface BackupSettings {
  autoBackupEnabled: boolean;
  autoBackupIntervalMinutes: number;
  maxBackupsPerBoard: number;
  backupOnClose: boolean;
  autosaveIntervalSeconds?: number;
}

export interface ExportPreferences {
  defaultFormat: ExportFormat;
  defaultPdfPaperSize: PdfPaperSize;
  defaultPdfOrientation: PdfOrientation;
  defaultPngScale: number;
  defaultIncludeBackground: boolean;
  lastExportDirectory: string | null;
}

export interface SidebarBehaviorSettings {
  defaultOpen: boolean;
  width: number;
  inspectorOpen: boolean;
  inspectorWidth: number;
  showRecentCount: number;
  autoCollapseInFocusMode: boolean;
}

export interface ZoomBehaviorSettings {
  wheelZoomSensitivity: number;
  invertZoomDirection: boolean;
  zoomToCursor: boolean;
  minZoom: number;
  maxZoom: number;
  doubleClickZoomStep: number;
  smoothZoom: boolean;
}

export interface AppSettings {
  schemaVersion: typeof SETTINGS_SCHEMA_VERSION;
  appTheme: AppTheme;
  canvasDefaults: CanvasDefaultSettings;
  penDefaults: Record<InkToolPreset, PenToolSettings>;
  toolDefaults: PersistedToolDefaults;
  penPinnedColors: PenPinnedColorsMap;
  pressureSensitivity: PressureSensitivitySettings;
  defaultBackground: BoardBackground;
  defaultPaperBackground: BoardBackground;
  customBackgroundPresets: BackgroundPreset[];
  shortcuts: ShortcutMap;
  /** Absolute path to the local Tessera storage root (empty string = platform default). */
  storageLocation: string;
  backupSettings: BackupSettings;
  exportPreferences: ExportPreferences;
  sidebarBehavior: SidebarBehaviorSettings;
  zoomBehavior: ZoomBehaviorSettings;
  lastOpenedBoardId: string | null;
  welcomeDismissed: boolean;
}

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  'tool.select': 'V',
  'tool.hand': 'H',
  'tool.lasso': 'L',
  'tool.eraser': 'E',
  'tool.laser': 'K',
  'tool.ballpoint': '1',
  'tool.fountain': '2',
  'tool.pencil': '3',
  'tool.mechanical-pencil': '4',
  'tool.marker': '5',
  'tool.highlighter': '6',
  'tool.brush': '7',
  'tool.text': 'T',
  'tool.shape': 'R',
  'tool.line': 'I',
  'tool.arrow': 'A',
  'tool.connector': 'C',
  'tool.node': 'N',
  'tool.container': 'F',
  'edit.undo': 'Ctrl+Z',
  'edit.redo': 'Ctrl+Y',
  'edit.copy': 'Ctrl+C',
  'edit.paste': 'Ctrl+V',
  'edit.duplicate': 'Ctrl+D',
  'edit.delete': 'Delete',
  'edit.selectAll': 'Ctrl+A',
  'edit.group': 'Ctrl+G',
  'edit.ungroup': 'Ctrl+Shift+G',
  'view.zoomIn': 'Ctrl+=',
  'view.zoomOut': 'Ctrl+-',
  'view.zoomReset': 'Ctrl+0',
  'view.fitContent': 'Ctrl+1',
  'view.toggleSidebar': 'Ctrl+\\',
  'view.toggleInspector': 'Ctrl+Shift+\\',
  'view.focusMode': 'F11',
  'file.newBoard': 'Ctrl+N',
  'file.save': 'Ctrl+S',
  'file.export': 'Ctrl+Shift+E',
  'file.search': 'Ctrl+K',
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  schemaVersion: SETTINGS_SCHEMA_VERSION,
  appTheme: 'system',
  canvasDefaults: {
    snapToGrid: false,
    snapToObjects: true,
    showSmartGuides: true,
    showMinimap: true,
    showCoordinates: false,
    palmRejection: true,
    stylusOnlyDrawing: false,
    shapeDetectionMode: 'hold',
    renderQuality: 'high',
    hardwareAcceleration: true,
  },
  penDefaults: DEFAULT_PEN_SETTINGS,
  toolDefaults: DEFAULT_PERSISTED_TOOL_DEFAULTS,
  penPinnedColors: createDefaultPenPinnedColors(),
  pressureSensitivity: {
    globalCurve: DEFAULT_PRESSURE_CURVE,
    enableTilt: true,
    useCoalescedEvents: true,
    usePredictedPoints: false,
    smoothingStrength: 0.45,
  },
  defaultBackground: DEFAULT_BOARD_BACKGROUND,
  defaultPaperBackground: DEFAULT_PAPER_BACKGROUND,
  customBackgroundPresets: [],
  shortcuts: DEFAULT_SHORTCUTS,
  storageLocation: '',
  backupSettings: {
    autoBackupEnabled: true,
    autoBackupIntervalMinutes: 15,
    maxBackupsPerBoard: 10,
    backupOnClose: true,
    autosaveIntervalSeconds: 30,
  },
  exportPreferences: {
    defaultFormat: 'pdf',
    defaultPdfPaperSize: 'A4',
    defaultPdfOrientation: 'auto',
    defaultPngScale: 2,
    defaultIncludeBackground: true,
    lastExportDirectory: null,
  },
  sidebarBehavior: {
    defaultOpen: true,
    width: 264,
    inspectorOpen: true,
    inspectorWidth: 276,
    showRecentCount: 6,
    autoCollapseInFocusMode: true,
  },
  zoomBehavior: {
    wheelZoomSensitivity: 1.0,
    invertZoomDirection: false,
    zoomToCursor: true,
    minZoom: 0.05,
    maxZoom: 16.0,
    doubleClickZoomStep: 1.5,
    smoothZoom: true,
  },
  lastOpenedBoardId: null,
  welcomeDismissed: false,
};
