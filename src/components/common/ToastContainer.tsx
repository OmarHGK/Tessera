import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Info,
  X,
  XCircle,
} from 'lucide-react';
import { useWorkspaceStore } from '../../store/workspaceStore';

export function ToastContainer() {
  const toasts = useWorkspaceStore((s) => s.toasts);
  const dismissToast = useWorkspaceStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed right-4 bottom-4 flex w-[340px] max-w-[calc(100vw-32px)] flex-col gap-2"
      style={{ zIndex: 'var(--z-toast)' }}
      aria-live="polite"
    >
      {toasts.map((toast) => {
        const icon =
          toast.kind === 'success' ? (
            <CheckCircle2
              size={15}
              className="mt-0.5 shrink-0 text-[var(--status-success)]"
            />
          ) : toast.kind === 'warning' ? (
            <AlertTriangle
              size={15}
              className="mt-0.5 shrink-0 text-[var(--status-warning)]"
            />
          ) : toast.kind === 'error' ? (
            <XCircle
              size={15}
              className="mt-0.5 shrink-0 text-[var(--status-danger)]"
            />
          ) : (
            <Info
              size={15}
              className="mt-0.5 shrink-0 text-[var(--accent-primary)]"
            />
          );

        return (
          <div
            key={toast.id}
            role="status"
            className="pointer-events-auto flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--surface-elevated)] px-3.5 py-2.5 shadow-[var(--shadow-lg)]"
          >
            {icon}
            <div className="min-w-0 flex-1">
              <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                {toast.title}
              </div>
              {toast.description && (
                <div className="mt-0.5 text-[11.5px] leading-snug text-[var(--text-secondary)]">
                  {toast.description}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
              className="rounded-[4px] p-0.5 text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              <X size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function CrashRecoveryBanner() {
  const recoveryNotice = useWorkspaceStore((s) => s.recoveryNotice);
  const dismissRecoveryNotice = useWorkspaceStore(
    (s) => s.dismissRecoveryNotice,
  );
  const openModal = useWorkspaceStore((s) => s.openModal);

  if (!recoveryNotice) return null;

  return (
    <div
      role="alert"
      className="flex items-center justify-between gap-3 border-b border-[var(--status-warning)]/30 bg-[var(--status-warning-soft)] px-4 py-2 text-[12px]"
    >
      <div className="flex min-w-0 items-center gap-2">
        <AlertTriangle
          size={15}
          className="shrink-0 text-[var(--status-warning)]"
        />
        <span className="font-medium text-[var(--text-primary)]">
          Crash Recovery Active:
        </span>
        <span className="truncate text-[var(--text-secondary)]">
          {recoveryNotice.message}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => openModal('backups')}
          className="inline-flex items-center gap-1.5 rounded-[5px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
        >
          <Archive size={12} />
          <span>View Backups</span>
        </button>
        <button
          type="button"
          onClick={dismissRecoveryNotice}
          aria-label="Dismiss recovery banner"
          className="rounded-[5px] p-1 text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
