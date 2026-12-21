import { Grid3x3, PenTool, SlidersHorizontal } from 'lucide-react';
import { useEffect, useRef } from 'react';
import {
  useWorkspaceStore,
  type InspectorTab,
} from '../../store/workspaceStore';
import { SelectionInspector } from './SelectionInspector';
import { SurfaceInspector } from './SurfaceInspector';
import { ToolInspector } from './ToolInspector';

export function InspectorPanel() {
  const inspectorOpen = useWorkspaceStore((s) => s.inspectorOpen);
  const inspectorWidth = useWorkspaceStore((s) => s.inspectorWidth);
  const inspectorTab = useWorkspaceStore((s) => s.inspectorTab);
  const selectedObjectIds = useWorkspaceStore((s) => s.selectedObjectIds);

  const setInspectorTab = useWorkspaceStore((s) => s.setInspectorTab);
  const setInspectorWidth = useWorkspaceStore((s) => s.setInspectorWidth);

  const resizingRef = useRef(false);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!resizingRef.current) return;
      setInspectorWidth(window.innerWidth - e.clientX);
    };
    const onUp = () => {
      if (!resizingRef.current) return;
      resizingRef.current = false;
      document.body.style.cursor = '';
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [setInspectorWidth]);

  if (!inspectorOpen) return null;

  const tabs: { id: InspectorTab; label: string; icon: React.ReactNode }[] = [
    {
      id: 'selection',
      label:
        selectedObjectIds.length > 0
          ? `Item (${selectedObjectIds.length})`
          : 'Item',
      icon: <SlidersHorizontal size={12.5} />,
    },
    { id: 'tool', label: 'Tool', icon: <PenTool size={12.5} /> },
    { id: 'surface', label: 'Surface', icon: <Grid3x3 size={12.5} /> },
  ];

  return (
    <aside
      aria-label="Properties Inspector"
      style={{ width: inspectorWidth, zIndex: 'var(--z-sidebar)' }}
      className="relative flex h-full shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--surface-panel)] select-none"
    >
      {/* Left Resize Handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize inspector panel"
        onMouseDown={() => {
          resizingRef.current = true;
          document.body.style.cursor = 'col-resize';
        }}
        className="absolute top-0 bottom-0 left-0 w-1 cursor-col-resize transition-colors hover:bg-[var(--accent-primary)]/40"
      />

      {/* Inspector Mode Tabs */}
      <div className="flex shrink-0 items-center border-b border-[var(--border-subtle)] bg-[var(--surface-sidebar)] px-2 pt-1.5">
        {tabs.map((tab) => {
          const active = inspectorTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setInspectorTab(tab.id)}
              className={`relative flex flex-1 items-center justify-center gap-1.5 rounded-t-[6px] px-2 py-1.5 text-[11.5px] font-medium transition-colors ${
                active
                  ? 'border border-b-0 border-[var(--border-subtle)] bg-[var(--surface-panel)] text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {tab.icon}
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Scrollable Inspector Content */}
      <div className="flex-1 overflow-y-auto p-3">
        {inspectorTab === 'selection' && <SelectionInspector />}
        {inspectorTab === 'tool' && <ToolInspector />}
        {inspectorTab === 'surface' && <SurfaceInspector />}
      </div>
    </aside>
  );
}
