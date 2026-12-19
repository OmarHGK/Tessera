import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { getTesseraAPI } from '../../services/tesseraClient';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { BackupEntry, IntegrityCheckResult } from '../../types/ipc';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function BackupsDialog() {
  const activeModal = useWorkspaceStore((s) => s.activeModal);
  const activeDocument = useWorkspaceStore((s) => s.activeDocument);
  const closeModal = useWorkspaceStore((s) => s.closeModal);
  const openBoard = useWorkspaceStore((s) => s.openBoard);
  const flushSave = useWorkspaceStore((s) => s.flushSave);
  const openConfirmDialog = useWorkspaceStore((s) => s.openConfirmDialog);
  const addToast = useWorkspaceStore((s) => s.addToast);

  const [integrity, setIntegrity] = useState<IntegrityCheckResult | null>(null);
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);

  const loadData = useCallback(async () => {
    if (!activeDocument) return;
    setLoading(true);
    try {
      const api = getTesseraAPI();
      const [intRes, listRes] = await Promise.all([
        api.board.verifyIntegrity(activeDocument.id),
        api.board.listBackups(activeDocument.id),
      ]);
      setIntegrity(intRes);
      setBackups(listRes);
    } catch (err) {
      addToast({
        kind: 'error',
        title: 'Failed to inspect backups',
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    } finally {
      setLoading(false);
    }
  }, [activeDocument, addToast]);

  useEffect(() => {
    if (activeModal === 'backups' && activeDocument) {
      void loadData();
    }
  }, [activeModal, activeDocument, loadData]);

  useEffect(() => {
    if (activeModal !== 'backups') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeModal, closeModal]);

  if (activeModal !== 'backups' || !activeDocument) return null;

  const handleCreateSnapshot = async () => {
    setCreating(true);
    try {
      await flushSave();
      await getTesseraAPI().board.createBackup(activeDocument.id, 'manual');
      addToast({
        kind: 'success',
        title: 'Backup snapshot created',
        durationMs: 3000,
      });
      await loadData();
    } catch (err) {
      addToast({
        kind: 'error',
        title: 'Backup failed',
        description: err instanceof Error ? err.message : 'Unable to create snapshot',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleRestore = (entry: BackupEntry) => {
    openConfirmDialog({
      title: 'Restore backup snapshot?',
      message: `Restore "${entry.boardTitle}" to the snapshot from ${new Date(entry.createdAt).toLocaleString()}? A safety backup of the current version is automatically saved first.`,
      confirmLabel: 'Restore Snapshot',
      onConfirm: async () => {
        try {
          const result = await getTesseraAPI().board.restoreBackup(entry.id);
          await openBoard(result.document.id);
          addToast({
            kind: 'success',
            title: 'Backup restored',
            description: result.recoveryMessage,
          });
          closeModal();
        } catch (err) {
          addToast({
            kind: 'error',
            title: 'Restore failed',
            description:
              err instanceof Error ? err.message : 'Unable to restore backup',
          });
        }
      },
    });
  };

  const isHealthy =
    integrity &&
    integrity.exists &&
    integrity.validJson &&
    integrity.schemaValid &&
    integrity.checksumValid;

  return (
    <div
      className="fixed inset-0 flex items-center justify-center bg-black/45 p-4"
      style={{ zIndex: 'var(--z-modal)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tessera-backups-title"
    >
      <div className="flex max-h-[82vh] w-full max-w-[560px] flex-col rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--surface-elevated)] shadow-[var(--shadow-lg)]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Archive size={16} className="text-[var(--accent-primary)]" />
            <h2
              id="tessera-backups-title"
              className="text-[14px] font-semibold text-[var(--text-primary)]"
            >
              Backups & File Integrity
            </h2>
          </div>
          <button
            type="button"
            onClick={closeModal}
            aria-label="Close backups dialog"
            className="rounded-[5px] p-1 text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X size={15} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Integrity Verification Card */}
          <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                {isHealthy ? (
                  <ShieldCheck
                    size={18}
                    className="mt-0.5 shrink-0 text-[var(--status-success)]"
                  />
                ) : (
                  <AlertTriangle
                    size={18}
                    className="mt-0.5 shrink-0 text-[var(--status-warning)]"
                  />
                )}
                <div>
                  <div className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                    {activeDocument.title}
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-[var(--text-secondary)]">
                    {loading
                      ? 'Verifying SHA-256 checksum & schema…'
                      : isHealthy
                        ? 'Schema v1 valid and SHA-256 checksum verified on disk.'
                        : integrity?.error ??
                          'File verification detected an inconsistency. You can restore a verified snapshot below.'}
                  </div>
                  {integrity?.actualChecksum && (
                    <div className="font-mono-tech mt-1 text-[10.5px] text-[var(--text-tertiary)]">
                      SHA-256: {integrity.actualChecksum.slice(0, 24)}…
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => void loadData()}
                disabled={loading}
                className="inline-flex items-center gap-1 rounded-[5px] border border-[var(--border-default)] bg-[var(--surface-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
              >
                <RefreshCw size={11.5} className={loading ? 'animate-spin' : ''} />
                <span>Re-verify</span>
              </button>
            </div>
          </div>

          {/* Backups List */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                Saved Snapshots ({backups.length})
              </span>
              <button
                type="button"
                disabled={creating}
                onClick={() => void handleCreateSnapshot()}
                className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--accent-primary)] px-2.5 py-1 text-[11.5px] font-medium text-white hover:bg-[var(--accent-primary-hover)] disabled:opacity-50"
              >
                <Plus size={12.5} />
                <span>{creating ? 'Creating…' : 'Create Snapshot'}</span>
              </button>
            </div>

            {backups.length === 0 ? (
              <div className="rounded-[var(--radius-md)] border border-dashed border-[var(--border-default)] px-4 py-7 text-center">
                <p className="text-[12px] text-[var(--text-secondary)]">
                  No backup snapshots exist for this board yet.
                </p>
                <p className="mt-1 text-[11px] text-[var(--text-tertiary)]">
                  Automatic rolling backups are created according to your Backup
                  Settings, or you can capture a manual snapshot anytime.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)]">
                {backups.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <CheckCircle2
                          size={13}
                          className="shrink-0 text-[var(--status-success)]"
                        />
                        <span className="text-[12px] font-medium text-[var(--text-primary)]">
                          {new Date(entry.createdAt).toLocaleString()}
                        </span>
                        <span className="rounded-[4px] bg-[var(--surface-subtle)] px-1.5 py-[1px] text-[10px] font-medium uppercase tracking-wide text-[var(--text-secondary)]">
                          {entry.reason}
                        </span>
                      </div>
                      <div className="font-mono-tech mt-0.5 flex items-center gap-3 pl-5 text-[10.5px] text-[var(--text-tertiary)]">
                        <span>{formatBytes(entry.fileSizeBytes)}</span>
                        <span>SHA: {entry.checksum.slice(0, 12)}</span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleRestore(entry)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-[5px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                    >
                      <RotateCcw size={12} />
                      <span>Restore</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex justify-end border-t border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-5 py-3 rounded-b-[var(--radius-lg)]">
          <button
            type="button"
            onClick={closeModal}
            className="rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
