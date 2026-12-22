import { useEffect, useRef, type ReactNode } from 'react';
import { Kbd } from './UiPrimitives';

export interface ContextMenuItem {
  id: string;
  label?: string;
  icon?: ReactNode;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  divider?: boolean;
  onSelect?: () => void;
}

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
}

export function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleClickOutside = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('pointerdown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  // Keep menu within viewport boundaries
  const menuWidth = 216;
  const approxHeight = items.length * 30 + 16;
  const maxX =
    typeof window !== 'undefined' ? window.innerWidth - menuWidth - 8 : x;
  const maxY =
    typeof window !== 'undefined' ? window.innerHeight - approxHeight - 8 : y;
  const left = Math.max(8, Math.min(x, maxX));
  const top = Math.max(8, Math.min(y, maxY));

  return (
    <div
      ref={menuRef}
      role="menu"
      style={{ left, top, zIndex: 'var(--z-popover)' }}
      className="fixed min-w-[208px] rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-popover)] py-1 shadow-[var(--shadow-lg)]"
    >
      {items.map((item) => {
        if (item.divider) {
          return (
            <div
              key={item.id}
              className="my-1 border-t border-[var(--border-subtle)]"
              role="separator"
            />
          );
        }
        return (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              if (item.disabled) return;
              onClose();
              item.onSelect?.();
            }}
            className={`flex w-full items-center justify-between gap-3 px-2.5 py-1.5 text-left text-[12px] transition-colors disabled:pointer-events-none disabled:opacity-40 ${
              item.danger
                ? 'text-[var(--status-danger)] hover:bg-[var(--status-danger-soft)]'
                : 'text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
            }`}
          >
            <span className="flex items-center gap-2 truncate">
              {item.icon && (
                <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center opacity-80">
                  {item.icon}
                </span>
              )}
              <span className="truncate">{item.label}</span>
            </span>
            {item.shortcut && <Kbd>{item.shortcut}</Kbd>}
          </button>
        );
      })}
    </div>
  );
}
