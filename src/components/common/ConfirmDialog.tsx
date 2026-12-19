import { AlertTriangle, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useWorkspaceStore } from '../../store/workspaceStore';

export function ConfirmDialog() {
  const dialog = useWorkspaceStore((s) => s.confirmDialog);
  const closeConfirmDialog = useWorkspaceStore((s) => s.closeConfirmDialog);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!dialog) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        closeConfirmDialog();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dialog, busy, closeConfirmDialog]);

  if (!dialog) return null;

  const runAction = async (fn: () => Promise<void> | void) => {
    setBusy(true);
    try {
      await fn();
      closeConfirmDialog();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 flex items-center justify-center bg-black/45 p-4"
      style={{ zIndex: 'var(--z-modal)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tessera-confirm-title"
    >
      <div className="w-full max-w-[420px] rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--surface-elevated)] shadow-[var(--shadow-lg)]">
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            {dialog.destructive && (
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--status-danger-soft)] text-[var(--status-danger)]">
                <AlertTriangle size={16} />
              </div>
            )}
            <h2
              id="tessera-confirm-title"
              className="text-[14px] font-semibold text-[var(--text-primary)]"
            >
              {dialog.title}
            </h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={closeConfirmDialog}
            aria-label="Close dialog"
            className="rounded-[5px] p-1 text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X size={15} />
          </button>
        </div>

        <div className="px-5 py-4 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
          {dialog.message}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-5 py-3 rounded-b-[var(--radius-lg)]">
          <button
            type="button"
            disabled={busy}
            onClick={closeConfirmDialog}
            className="rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
          >
            {dialog.cancelLabel ?? 'Cancel'}
          </button>

          {dialog.secondaryActionLabel && dialog.onSecondaryAction && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void runAction(dialog.onSecondaryAction!)}
              className="rounded-[6px] border border-[var(--border-strong)] bg-[var(--surface-panel)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-50"
            >
              {dialog.secondaryActionLabel}
            </button>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={() => void runAction(dialog.onConfirm)}
            className={`rounded-[6px] px-3.5 py-1.5 text-[12px] font-medium text-white transition-colors disabled:opacity-50 ${
              dialog.destructive
                ? 'bg-[var(--status-danger)] hover:opacity-90'
                : 'bg-[var(--accent-primary)] hover:bg-[var(--accent-primary-hover)]'
            }`}
          >
            {busy ? 'Working…' : dialog.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
