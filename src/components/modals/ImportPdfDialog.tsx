import { FileText, FileUp, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  getPdfPageCount,
  importPdfPagesWithInfo,
  type PdfImportProgress,
} from '../../export';
import { getTesseraAPI, isDesktopRuntime } from '../../services/tesseraClient';
import { getCanvasController } from '../../store/canvasBridge';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { ImportPdfOptions } from '../../types/export';
import {
  NumberField,
  SectionHeader,
  SegmentedControl,
  SliderField,
} from '../common/UiPrimitives';

export function ImportPdfDialog() {
  const activeModal = useWorkspaceStore((s) => s.activeModal);
  const activeDocument = useWorkspaceStore((s) => s.activeDocument);
  const camera = useWorkspaceStore((s) => s.camera);
  const importPdfInitialFile = useWorkspaceStore((s) => s.importPdfInitialFile);
  const closeModal = useWorkspaceStore((s) => s.closeModal);
  const addToast = useWorkspaceStore((s) => s.addToast);

  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [totalPages, setTotalPages] = useState<number>(0);
  const [rangeMode, setRangeMode] = useState<'all' | 'custom'>('all');
  const [fromPage, setFromPage] = useState<number>(1);
  const [toPage, setToPage] = useState<number>(1);
  const [renderScale, setRenderScale] = useState<number>(2.0);
  const [layout, setLayout] = useState<'vertical' | 'horizontal' | 'grid'>(
    'vertical',
  );
  const [gapPx, setGapPx] = useState<number>(36);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<PdfImportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadPdfBuffer = async (bytes: Uint8Array, name: string) => {
    setError(null);
    setPdfBytes(bytes);
    setFileName(name);
    try {
      const count = await getPdfPageCount(bytes);
      setTotalPages(count);
      setFromPage(1);
      setToPage(count);
    } catch (err) {
      setTotalPages(0);
      setError(
        err instanceof Error ? err.message : 'Unable to read PDF page count',
      );
    }
  };

  useEffect(() => {
    if (activeModal === 'importPdf') {
      setProgress(null);
      setError(null);
      if (importPdfInitialFile) {
        void loadPdfBuffer(
          importPdfInitialFile.bytes,
          importPdfInitialFile.fileName,
        );
      } else {
        setPdfBytes(null);
        setFileName('');
        setTotalPages(0);
      }
    }
  }, [activeModal, importPdfInitialFile]);

  useEffect(() => {
    if (activeModal !== 'importPdf') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !importing) closeModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeModal, importing, closeModal]);

  if (activeModal !== 'importPdf' || !activeDocument) return null;

  const handleChooseFile = async () => {
    if (isDesktopRuntime()) {
      const api = getTesseraAPI();
      const paths = await api.dialogs.openFile({
        title: 'Choose PDF Document to Import',
        filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
      });
      if (!paths || paths.length === 0) return;
      const loaded = await api.dialogs.readFileBytes(paths[0]);
      if (loaded) {
        await loadPdfBuffer(loaded.data, loaded.fileName);
      }
    } else {
      fileInputRef.current?.click();
    }
  };

  const handleImport = async () => {
    if (!pdfBytes) return;
    setImporting(true);
    setError(null);

    try {
      let pageRange: 'all' | number[] = 'all';
      if (rangeMode === 'custom' && totalPages > 0) {
        const start = Math.max(1, Math.min(totalPages, Math.round(fromPage)));
        const end = Math.max(start, Math.min(totalPages, Math.round(toPage)));
        const list: number[] = [];
        for (let p = start; p <= end; p++) list.push(p);
        pageRange = list;
      }

      const options: ImportPdfOptions = {
        fileName,
        pageRange,
        renderScale,
        layout,
        gapPx,
      };

      const startPos = { x: camera.x - 280, y: camera.y - 200 };
      const api = getTesseraAPI();
      const result = await importPdfPagesWithInfo(
        pdfBytes,
        fileName || 'document.pdf',
        options,
        startPos,
        api,
        (prog) => setProgress(prog),
      );

      const controller = getCanvasController();
      if (controller && result.objects.length > 0) {
        controller.insertObjects(result.objects, {
          select: true,
          label: `Import PDF (${result.objects.length} pages)`,
        });
        controller.zoomToSelection(48);
      }

      addToast({
        kind: 'success',
        title: `Imported ${result.objects.length} PDF page${result.objects.length === 1 ? '' : 's'}`,
        description: `Original "${result.fileName}" stored locally in Assets.`,
      });
      closeModal();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF import failed');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 flex items-center justify-center bg-black/45 p-4"
      style={{ zIndex: 'var(--z-modal)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tessera-import-pdf-title"
    >
      <div className="w-full max-w-[480px] rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--surface-elevated)] shadow-[var(--shadow-lg)]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <FileText size={16} className="text-[var(--accent-primary)]" />
            <h2
              id="tessera-import-pdf-title"
              className="text-[14px] font-semibold text-[var(--text-primary)]"
            >
              Import PDF Pages onto Board
            </h2>
          </div>
          <button
            type="button"
            disabled={importing}
            onClick={closeModal}
            aria-label="Close import PDF dialog"
            className="rounded-[5px] p-1 text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)]"
          >
            <X size={15} />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (file) {
                const buf = new Uint8Array(await file.arrayBuffer());
                await loadPdfBuffer(buf, file.name);
              }
              e.target.value = '';
            }}
          />

          {/* File Picker */}
          <div className="flex items-center justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3">
            <div className="min-w-0">
              <div className="truncate text-[12.5px] font-medium text-[var(--text-primary)]">
                {fileName || 'No PDF selected'}
              </div>
              <div className="font-mono-tech text-[11px] text-[var(--text-tertiary)]">
                {totalPages > 0
                  ? `${totalPages} ${totalPages === 1 ? 'page' : 'pages'} detected · stored locally`
                  : 'Select a PDF document to render onto your board'}
              </div>
            </div>
            <button
              type="button"
              disabled={importing}
              onClick={() => void handleChooseFile()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-subtle)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              <FileUp size={13} />
              <span>{fileName ? 'Change…' : 'Choose PDF…'}</span>
            </button>
          </div>

          {/* Page Range */}
          <div className="space-y-2">
            <SectionHeader title="Page Range" />
            <SegmentedControl
              size="xs"
              value={rangeMode}
              options={[
                {
                  value: 'all',
                  label: totalPages > 0 ? `All Pages (1–${totalPages})` : 'All Pages',
                },
                { value: 'custom', label: 'Page Range' },
              ]}
              onChange={setRangeMode}
            />

            {rangeMode === 'custom' && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                <NumberField
                  label="From"
                  value={fromPage}
                  min={1}
                  max={Math.max(1, totalPages)}
                  onChange={setFromPage}
                />
                <NumberField
                  label="To"
                  value={toPage}
                  min={fromPage}
                  max={Math.max(1, totalPages)}
                  onChange={setToPage}
                />
              </div>
            )}
          </div>

          {/* Resolution & Arrangement */}
          <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
            <SliderField
              label="Rasterization Quality"
              value={renderScale}
              min={1}
              max={3}
              step={0.5}
              formatValue={(v) => `${v.toFixed(1)}× (${Math.round(v * 72)} DPI)`}
              onChange={setRenderScale}
            />

            <div className="space-y-1.5">
              <span className="text-[11px] text-[var(--text-secondary)]">
                Canvas Arrangement
              </span>
              <SegmentedControl
                size="xs"
                value={layout}
                options={[
                  { value: 'vertical', label: 'Vertical' },
                  { value: 'horizontal', label: 'Horizontal' },
                  { value: 'grid', label: 'Grid' },
                ]}
                onChange={setLayout}
              />
            </div>

            <SliderField
              label="Spacing Between Pages"
              value={gapPx}
              min={12}
              max={120}
              step={4}
              unit=" px"
              onChange={setGapPx}
            />
          </div>

          {progress && (
            <div className="space-y-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="capitalize text-[var(--text-secondary)]">
                  {progress.phase.replace('-', ' ')}…
                </span>
                <span className="font-mono-tech text-[var(--text-primary)]">
                  {progress.currentPage} / {progress.totalPages}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-active)]">
                <div
                  className="h-full bg-[var(--accent-primary)] transition-all"
                  style={{
                    width: `${progress.totalPages > 0 ? Math.round((progress.currentPage / progress.totalPages) * 100) : 25}%`,
                  }}
                />
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-[6px] border border-[var(--status-danger)]/30 bg-[var(--status-danger-soft)] px-3 py-2 text-[11.5px] text-[var(--status-danger)]">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-5 py-3 rounded-b-[var(--radius-lg)]">
          <button
            type="button"
            disabled={importing}
            onClick={closeModal}
            className="rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={importing || !pdfBytes || totalPages === 0}
            onClick={() => void handleImport()}
            className="rounded-[6px] bg-[var(--accent-primary)] px-4 py-1.5 text-[12px] font-medium text-white hover:bg-[var(--accent-primary-hover)] disabled:opacity-50"
          >
            {importing ? 'Importing Pages…' : 'Place on Canvas'}
          </button>
        </div>
      </div>
    </div>
  );
}
