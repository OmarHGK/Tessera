import { Keyboard, Settings2, X } from 'lucide-react';
import { useEffect } from 'react';
import { useSettingsStore } from '../../store/settingsStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { ShortcutAction } from '../../types/settings';
import { Kbd } from '../common/UiPrimitives';

interface ShortcutGroup {
  title: string;
  items: Array<{ action: ShortcutAction; label: string }>;
}

const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: 'Drawing & Tools',
    items: [
      { action: 'tool.select', label: 'Select' },
      { action: 'tool.hand', label: 'Hand / Pan' },
      { action: 'tool.lasso', label: 'Lasso Select' },
      { action: 'tool.eraser', label: 'Eraser' },
      { action: 'tool.laser', label: 'Laser Pointer' },
      { action: 'tool.ballpoint', label: 'Ballpoint Pen' },
      { action: 'tool.fountain', label: 'Fountain Pen' },
      { action: 'tool.pencil', label: 'Graphite Pencil' },
      { action: 'tool.mechanical-pencil', label: 'Mechanical Pencil' },
      { action: 'tool.marker', label: 'Chisel Marker' },
      { action: 'tool.highlighter', label: 'Highlighter' },
      { action: 'tool.brush', label: 'Brush Pen' },
      { action: 'tool.text', label: 'Text Block' },
      { action: 'tool.shape', label: 'Shape' },
      { action: 'tool.line', label: 'Line' },
      { action: 'tool.arrow', label: 'Arrow' },
      { action: 'tool.connector', label: 'Connector' },
      { action: 'tool.node', label: 'Diagram Node' },
      { action: 'tool.container', label: 'Container Frame' },
    ],
  },
  {
    title: 'Editing',
    items: [
      { action: 'edit.undo', label: 'Undo' },
      { action: 'edit.redo', label: 'Redo' },
      { action: 'edit.copy', label: 'Copy Selection' },
      { action: 'edit.paste', label: 'Paste / Screenshot' },
      { action: 'edit.duplicate', label: 'Duplicate' },
      { action: 'edit.delete', label: 'Delete Selection' },
      { action: 'edit.selectAll', label: 'Select All' },
      { action: 'edit.group', label: 'Group' },
      { action: 'edit.ungroup', label: 'Ungroup' },
    ],
  },
  {
    title: 'View & Workspace',
    items: [
      { action: 'view.zoomIn', label: 'Zoom In' },
      { action: 'view.zoomOut', label: 'Zoom Out' },
      { action: 'view.zoomReset', label: 'Reset Zoom (100%)' },
      { action: 'view.fitContent', label: 'Fit Content' },
      { action: 'view.toggleSidebar', label: 'Toggle Library Sidebar' },
      { action: 'view.toggleInspector', label: 'Toggle Inspector' },
      { action: 'view.focusMode', label: 'Focus Mode' },
    ],
  },
  {
    title: 'File & Search',
    items: [
      { action: 'file.newBoard', label: 'New Board' },
      { action: 'file.save', label: 'Save Immediately' },
      { action: 'file.export', label: 'Export Dialog' },
      { action: 'file.search', label: 'Search Library' },
    ],
  },
];

const GESTURES: Array<{ label: string; combo: string }> = [
  { label: 'Flip stylus tail / hold barrel button', combo: 'Temp Eraser' },
  { label: 'Hold while dragging canvas', combo: 'Space + Drag' },
  { label: 'Fit all content', combo: 'Shift+1' },
  { label: 'Zoom to selection', combo: 'Shift+2' },
  { label: 'Send backward / bring forward', combo: '[ / ]' },
  { label: 'Toggle shortcuts cheatsheet', combo: '?' },
];

export function ShortcutsModal() {
  const activeModal = useWorkspaceStore((s) => s.activeModal);
  const closeModal = useWorkspaceStore((s) => s.closeModal);
  const openSettingsModal = useWorkspaceStore((s) => s.openSettingsModal);
  const shortcuts = useSettingsStore((s) => s.settings.shortcuts);

  useEffect(() => {
    if (activeModal !== 'shortcuts') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === '?') {
        e.preventDefault();
        closeModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeModal, closeModal]);

  if (activeModal !== 'shortcuts') return null;

  return (
    <div
      className="fixed inset-0 flex items-center justify-center bg-black/40 p-6 backdrop-blur-[2px]"
      style={{ zIndex: 'var(--z-modal)' }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) closeModal();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard Shortcuts"
        className="tessera-float flex max-h-[82vh] w-full max-w-[780px] flex-col overflow-hidden rounded-[var(--radius-lg)]"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-[7px] bg-[var(--accent-soft)] text-[var(--accent-primary)]">
              <Keyboard size={15} />
            </div>
            <div>
              <h2 className="text-[14px] font-semibold tracking-tight text-[var(--text-primary)]">
                Keyboard Shortcuts
              </h2>
              <p className="text-[11px] text-[var(--text-tertiary)]">
                Showing your active bindings from Settings
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openSettingsModal('shortcuts')}
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              <Settings2 size={12.5} />
              <span>Customize Shortcuts…</span>
            </button>
            <button
              type="button"
              aria-label="Close shortcuts dialog"
              onClick={closeModal}
              className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto p-5 md:grid-cols-2">
          {SHORTCUT_GROUPS.map((group) => (
            <div
              key={group.title}
              className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)]"
            >
              <div className="border-b border-[var(--border-subtle)] px-3.5 py-2 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                {group.title}
              </div>
              <div className="divide-y divide-[var(--border-subtle)]">
                {group.items.map((item) => (
                  <div
                    key={item.action}
                    className="flex items-center justify-between px-3.5 py-1.5 text-[12px]"
                  >
                    <span className="text-[var(--text-secondary)]">
                      {item.label}
                    </span>
                    <Kbd>{shortcuts[item.action]}</Kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}

          <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] md:col-span-2">
            <div className="border-b border-[var(--border-subtle)] px-3.5 py-2 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
              Windows Ink &amp; Canvas Gestures
            </div>
            <div className="grid grid-cols-1 divide-y divide-[var(--border-subtle)] sm:grid-cols-2 sm:divide-y-0">
              {GESTURES.map((g) => (
                <div
                  key={g.label}
                  className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3.5 py-1.5 text-[12px]"
                >
                  <span className="text-[var(--text-secondary)]">{g.label}</span>
                  <Kbd>{g.combo}</Kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
