import {
  Archive,
  CheckCircle2,
  Download,
  FileCode2,
  FileImage,
  FileText,
  FolderOpen,
  Layers,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  assetToDataUrl,
  computePdfPreviewInfo,
  createApiAssetResolver,
  exportBatchFromLibrary,
  exportBoardToPdf,
  exportBoardToPng,
  exportBoardToSvg,
  exportNativeBoard,
  renderPdfPreview,
  sanitizeExportFileName,
  triggerBrowserDownload,
  type BatchExportProgress,
  type ExtendedBatchExportOptions,
} from '../../export';
import { getTesseraAPI, isDesktopRuntime } from '../../services/tesseraClient';
import { useLibraryStore } from '../../store/libraryStore';
import { useSettingsStore } from '../../store/settingsStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type {
  ExportFormat,
  ExportScope,
  PdfExportOptions,
  PdfLayoutMode,
  PdfOrientation,
  PdfPaperSize,
  PngExportOptions,
  SvgExportOptions,
} from '../../types/export';
import {
  NumberField,
  SectionHeader,
  SegmentedControl,
  SliderField,
  ToggleRow,
} from '../common/UiPrimitives';

type ExportTab = 'pdf' | 'png' | 'svg' | 'batch' | 'tessera';

export function ExportDialog() {
  const activeModal = useWorkspaceStore((s) => s.activeModal);
  const exportModalContext = useWorkspaceStore((s) => s.exportModalContext);
  const activeDocument = useWorkspaceStore((s) => s.activeDocument);
  const camera = useWorkspaceStore((s) => s.camera);
  const selectedObjectIds = useWorkspaceStore((s) => s.selectedObjectIds);

  const exportDoc = useMemo(
    () =>
      activeDocument && activeModal === 'export'
        ? { ...activeDocument, camera }
        : activeDocument,
    [activeDocument, activeModal, camera],
  );
  const closeModal = useWorkspaceStore((s) => s.closeModal);
  const flushSave = useWorkspaceStore((s) => s.flushSave);
  const addToast = useWorkspaceStore((s) => s.addToast);

  const tree = useLibraryStore((s) => s.tree);
  const getAllBoards = useLibraryStore((s) => s.getAllBoards);
  const exportPrefs = useSettingsStore((s) => s.settings.exportPreferences);

  const [tab, setTab] = useState<ExportTab>('pdf');

  // Shared scope
  const [scope, setScope] = useState<ExportScope>('entire-board');

  // PDF options — default to Microsoft Whiteboard-style full-bleed zero-margin single page
  const [layoutMode, setLayoutMode] = useState<PdfLayoutMode>('whiteboard');
  const [paperSize, setPaperSize] = useState<PdfPaperSize>(
    exportPrefs.defaultPdfPaperSize,
  );
  const [customWidthMm, setCustomWidthMm] = useState(210);
  const [customHeightMm, setCustomHeightMm] = useState(297);
  const [orientation, setOrientation] = useState<PdfOrientation>(
    exportPrefs.defaultPdfOrientation,
  );
  const [marginMm, setMarginMm] = useState(0);
  const [tileScale, setTileScale] = useState(1.0);
  const [tileOverlapMm, setTileOverlapMm] = useState(0);
  const [includeBgPdf, setIncludeBgPdf] = useState(
    exportPrefs.defaultIncludeBackground,
  );
  const [showPageNumbers, setShowPageNumbers] = useState(false);
  const [showCropMarks, setShowCropMarks] = useState(false);

  // PNG options
  const [pngScale, setPngScale] = useState(exportPrefs.defaultPngScale);
  const [pngTransparent, setPngTransparent] = useState(false);
  const [pngIncludeBg, setPngIncludeBg] = useState(
    exportPrefs.defaultIncludeBackground,
  );
  const [pngPadding, setPngPadding] = useState(32);

  // SVG options
  const [svgIncludeBg, setSvgIncludeBg] = useState(
    exportPrefs.defaultIncludeBackground,
  );
  const [svgEmbedImages, setSvgEmbedImages] = useState(true);
  const [svgPadding, setSvgPadding] = useState(24);

  // Batch options
  const [batchTarget, setBatchTarget] = useState<
    'boards' | 'section' | 'notebook'
  >('notebook');
  const [batchNotebookId, setBatchNotebookId] = useState('');
  const [batchSectionId, setBatchSectionId] = useState('');
  const [batchBoardIds, setBatchBoardIds] = useState<string[]>([]);
  const [batchFormat, setBatchFormat] = useState<ExportFormat>('pdf');
  const [batchMergePdf, setBatchMergePdf] = useState(true);
  const [batchOutputDir, setBatchOutputDir] = useState('');
  const [batchProgress, setBatchProgress] =
    useState<BatchExportProgress | null>(null);

  const [exporting, setExporting] = useState(false);
  const [resultMessage, setResultMessage] = useState<string | null>(null);
  const [previewImages, setPreviewImages] = useState<
    ReadonlyMap<string, CanvasImageSource>
  >(() => new Map());
  const previewBitmapsRef = useRef<ImageBitmap[]>([]);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Initialize dialog state when opened
  useEffect(() => {
    if (activeModal !== 'export') return;
    setResultMessage(null);
    setBatchProgress(null);

    const ctx = exportModalContext;
    if (ctx?.initialTab) {
      setTab(ctx.initialTab);
    } else {
      setTab(exportPrefs.defaultFormat);
    }
    if (ctx?.scope) {
      setScope(ctx.scope);
    } else {
      setScope('entire-board');
    }

    const firstNb = tree.notebooks[0]?.notebook.id ?? '';
    setBatchTarget(ctx?.batchTarget ?? 'notebook');
    setBatchNotebookId(ctx?.batchNotebookId ?? firstNb);
    setBatchSectionId(ctx?.batchSectionId ?? '');
    if (ctx?.batchBoardIds && ctx.batchBoardIds.length > 0) {
      setBatchBoardIds(ctx.batchBoardIds);
    } else if (activeDocument) {
      setBatchBoardIds([activeDocument.id]);
    } else {
      setBatchBoardIds([]);
    }
  }, [
    activeModal,
    exportModalContext,
    exportPrefs.defaultFormat,
    tree.notebooks,
    activeDocument,
  ]);

  useEffect(() => {
    if (activeModal !== 'export') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !exporting) closeModal();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeModal, exporting, closeModal]);

  const pdfOptions = useMemo<PdfExportOptions>(
    () => ({
      format: 'pdf',
      scope:
        scope === 'selected-region' && selectedObjectIds.length === 0
          ? 'entire-board'
          : scope,
      selectedObjectIds,
      layoutMode,
      paperSize,
      customWidthMm,
      customHeightMm,
      orientation,
      includeBackground: includeBgPdf,
      marginMm,
      tileScale,
      tileOverlapMm,
      showPageNumbers,
      showCropMarks,
      title: activeDocument?.title,
    }),
    [
      scope,
      selectedObjectIds,
      layoutMode,
      paperSize,
      customWidthMm,
      customHeightMm,
      orientation,
      includeBgPdf,
      marginMm,
      tileScale,
      tileOverlapMm,
      showPageNumbers,
      showCropMarks,
      activeDocument?.title,
    ],
  );

  const pdfPreviewInfo = useMemo(() => {
    if (!exportDoc || activeModal !== 'export') return null;
    return computePdfPreviewInfo(exportDoc, pdfOptions, selectedObjectIds);
  }, [exportDoc, activeModal, pdfOptions, selectedObjectIds]);

  // Stable sorted list of referenced image asset IDs so autosave or non-image edits
  // never tear down or re-decode preview bitmaps unnecessarily.
  const previewAssetIdsKey = useMemo(() => {
    if (activeModal !== 'export' || tab !== 'pdf' || !activeDocument) return '';
    const ids = new Set<string>();
    if (activeDocument.background.backgroundImageAssetId) {
      ids.add(activeDocument.background.backgroundImageAssetId);
    }
    for (const obj of Object.values(activeDocument.objects)) {
      if (obj.visible && obj.type === 'image' && obj.assetId) {
        ids.add(obj.assetId);
      }
    }
    return Array.from(ids).sort().join('\0');
  }, [activeModal, tab, activeDocument]);

  // Close any remaining ImageBitmaps strictly on component unmount.
  useEffect(() => {
    return () => {
      for (const bmp of previewBitmapsRef.current) {
        try {
          bmp.close();
        } catch {
          // Ignore already-closed bitmaps
        }
      }
      previewBitmapsRef.current = [];
    };
  }, []);

  // Resolve and decode board image assets (images, screenshots, imported PDF pages, background image)
  // so the Live Page Preview matches the actual exported PDF rather than showing grey boxes.
  // Old ImageBitmaps are closed ONLY after state is swapped so `renderPdfPreview` never reads a detached bitmap.
  useEffect(() => {
    const closeBitmaps = (bitmaps: ImageBitmap[]) => {
      for (const bmp of bitmaps) {
        try {
          bmp.close();
        } catch {
          // Ignore already-closed bitmaps
        }
      }
    };

    if (!previewAssetIdsKey) {
      const stale = previewBitmapsRef.current;
      previewBitmapsRef.current = [];
      setPreviewImages((prev) => (prev.size === 0 ? prev : new Map()));
      if (stale.length > 0) {
        // Defer closing until after React commits the empty map
        queueMicrotask(() => closeBitmaps(stale));
      }
      return;
    }

    const assetIds = previewAssetIdsKey.split('\0');
    let cancelled = false;
    const newlyDecodedBitmaps: ImageBitmap[] = [];
    const resolver = createApiAssetResolver(getTesseraAPI());

    const decodeAll = async () => {
      const loaded = new Map<string, CanvasImageSource>();
      await Promise.all(
        assetIds.map(async (id) => {
          try {
            const resolved = await resolver(id);
            if (!resolved || cancelled) return;
            if (
              typeof createImageBitmap === 'function' &&
              typeof Blob !== 'undefined'
            ) {
              try {
                const copy = new Uint8Array(resolved.data);
                const blob = new Blob([copy.buffer], {
                  type: resolved.mimeType || 'image/png',
                });
                const bmp = await createImageBitmap(blob);
                if (cancelled) {
                  bmp.close();
                  return;
                }
                newlyDecodedBitmaps.push(bmp);
                loaded.set(id, bmp);
                return;
              } catch {
                // Fall back to HTMLImageElement below
              }
            }
            if (typeof Image !== 'undefined') {
              const img = await new Promise<HTMLImageElement | null>((resolve) => {
                const el = new Image();
                el.onload = () => resolve(el);
                el.onerror = () => resolve(null);
                el.src = assetToDataUrl(resolved);
              });
              if (img && !cancelled) {
                loaded.set(id, img);
              }
            }
          } catch {
            // Skip unreadable asset cleanly
          }
        }),
      );
      if (cancelled) {
        closeBitmaps(newlyDecodedBitmaps);
        return;
      }
      const previousBitmaps = previewBitmapsRef.current;
      previewBitmapsRef.current = newlyDecodedBitmaps;
      setPreviewImages(loaded);
      if (previousBitmaps.length > 0) {
        queueMicrotask(() => closeBitmaps(previousBitmaps));
      }
    };

    void decodeAll();
    return () => {
      cancelled = true;
    };
  }, [previewAssetIdsKey]);

  // Live PDF preview canvas render
  useEffect(() => {
    if (activeModal !== 'export' || tab !== 'pdf' || !exportDoc) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const cssW = 360;
    const cssH = 380;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    try {
      renderPdfPreview(
        canvas,
        exportDoc,
        pdfOptions,
        selectedObjectIds,
        previewImages,
      );
    } catch {
      // Safe guard in jsdom environments without full 2D canvas
    }
  }, [activeModal, tab, exportDoc, pdfOptions, selectedObjectIds, previewImages]);

  if (activeModal !== 'export') return null;

  const allBoards = getAllBoards();
  const hasSelection = selectedObjectIds.length > 0;
  const allSections = tree.notebooks.flatMap((n) =>
    n.sections.map((s) => ({
      section: s.section,
      notebookName: n.notebook.name,
      boardCount: s.boards.length,
    })),
  );

  const saveSingleFile = async (
    data: Uint8Array | string,
    defaultFileName: string,
    filterName: string,
    extension: string,
    mimeType: string,
  ): Promise<string | null> => {
    const api = getTesseraAPI();
    if (isDesktopRuntime()) {
      const savePath = await api.dialogs.saveFile({
        title: `Export ${filterName}`,
        defaultFileName,
        filters: [{ name: filterName, extensions: [extension] }],
      });
      if (!savePath) return null;
      const res = await api.dialogs.writeExportFile(savePath, data);
      if (!res.success) {
        throw new Error(res.error ?? 'Failed to write export file');
      }
      return savePath;
    }

    // Browser runtime download fallback
    triggerBrowserDownload(data, defaultFileName, mimeType);
    return defaultFileName;
  };

  const handleRunExport = async () => {
    setExporting(true);
    setResultMessage(null);
    const api = getTesseraAPI();
    const assetResolver = createApiAssetResolver(api);

    try {
      if (tab === 'batch') {
        let outputDir = batchOutputDir;
        if (isDesktopRuntime() && !outputDir) {
          const picked = await api.dialogs.selectDirectory({
            title: 'Select Output Folder for Batch Export',
          });
          if (!picked) {
            setExporting(false);
            return;
          }
          outputDir = picked;
          setBatchOutputDir(picked);
        }

        const batchOpts: ExtendedBatchExportOptions = {
          target: batchTarget,
          boardIds: batchTarget === 'boards' ? batchBoardIds : undefined,
          sectionId: batchTarget === 'section' ? batchSectionId : undefined,
          notebookId: batchTarget === 'notebook' ? batchNotebookId : undefined,
          format: batchFormat,
          outputDirectory: outputDir || 'exports',
          mergeIntoSinglePdf: batchFormat === 'pdf' && batchMergePdf,
          combinePdfPages: batchFormat === 'pdf' && batchMergePdf,
          pdfOptions: {
            format: 'pdf',
            layoutMode,
            paperSize,
            customWidthMm,
            customHeightMm,
            orientation,
            includeBackground: includeBgPdf,
            marginMm,
            tileScale,
            tileOverlapMm,
            showPageNumbers,
            showCropMarks,
          },
          pngOptions: {
            format: 'png',
            scale: pngScale,
            dpi: pngScale * 96,
            transparentBackground: pngTransparent,
            includeBackground: pngIncludeBg,
            paddingPx: pngPadding,
          },
          svgOptions: {
            format: 'svg',
            includeBackground: svgIncludeBg,
            embedImages: svgEmbedImages,
            paddingPx: svgPadding,
          },
        };

        await flushSave();
        const res = await exportBatchFromLibrary(batchOpts, api, (progress) => {
          setBatchProgress(progress);
        });
        if (!res.success) {
          throw new Error(res.error ?? 'Batch export failed');
        }
        const count = res.outputPaths?.length ?? (res.outputPath ? 1 : 0);
        const msg = res.outputPath
          ? `Exported to ${res.outputPath}`
          : `Exported ${count} file${count === 1 ? '' : 's'} cleanly.`;
        setResultMessage(msg);
        addToast({ kind: 'success', title: 'Batch export complete', description: msg });
        setExporting(false);
        return;
      }

      if (!exportDoc) {
        throw new Error('No active board to export');
      }

      const baseName = sanitizeExportFileName(exportDoc.title, 'tessera-board');

      if (tab === 'pdf') {
        const bytes = await exportBoardToPdf(
          exportDoc,
          pdfOptions,
          selectedObjectIds,
          assetResolver,
        );
        const saved = await saveSingleFile(
          bytes,
          `${baseName}.pdf`,
          'PDF Document',
          'pdf',
          'application/pdf',
        );
        if (saved) {
          const msg = `Exported ${pdfPreviewInfo?.pageCount ?? 1}-page vector PDF (${(bytes.byteLength / 1024).toFixed(1)} KB)`;
          setResultMessage(msg);
          addToast({ kind: 'success', title: 'PDF exported', description: msg });
        }
      } else if (tab === 'png') {
        const pngOpts: PngExportOptions = {
          format: 'png',
          scope:
            scope === 'selected-region' && !hasSelection
              ? 'entire-board'
              : scope,
          selectedObjectIds,
          scale: pngScale,
          dpi: pngScale * 96,
          transparentBackground: pngTransparent,
          includeBackground: pngTransparent ? false : pngIncludeBg,
          paddingPx: pngPadding,
        };
        const bytes = await exportBoardToPng(
          exportDoc,
          pngOpts,
          selectedObjectIds,
          assetResolver,
        );
        const saved = await saveSingleFile(
          bytes,
          `${baseName}.png`,
          'PNG Image',
          'png',
          'image/png',
        );
        if (saved) {
          const msg = `Exported ${pngScale}× PNG (${(bytes.byteLength / 1024).toFixed(1)} KB)`;
          setResultMessage(msg);
          addToast({ kind: 'success', title: 'PNG exported', description: msg });
        }
      } else if (tab === 'svg') {
        const svgOpts: SvgExportOptions = {
          format: 'svg',
          scope:
            scope === 'selected-region' && !hasSelection
              ? 'entire-board'
              : scope,
          selectedObjectIds,
          includeBackground: svgIncludeBg,
          embedImages: svgEmbedImages,
          paddingPx: svgPadding,
          prettyPrint: true,
        };
        const svgString = await exportBoardToSvg(
          exportDoc,
          svgOpts,
          selectedObjectIds,
          assetResolver,
        );
        const saved = await saveSingleFile(
          svgString,
          `${baseName}.svg`,
          'SVG Vector Graphic',
          'svg',
          'image/svg+xml',
        );
        if (saved) {
          const msg = `Exported editable SVG (${(svgString.length / 1024).toFixed(1)} KB)`;
          setResultMessage(msg);
          addToast({ kind: 'success', title: 'SVG exported', description: msg });
        }
      } else if (tab === 'tessera') {
        await flushSave();
        const json = exportNativeBoard(exportDoc, true);
        const saved = await saveSingleFile(
          json,
          `${baseName}.tessera`,
          'Tessera Board Archive',
          'tessera',
          'application/json',
        );
        if (saved) {
          const msg = `Saved native .tessera backup (${(json.length / 1024).toFixed(1)} KB)`;
          setResultMessage(msg);
          addToast({
            kind: 'success',
            title: 'Native backup exported',
            description: msg,
          });
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export failed';
      addToast({ kind: 'error', title: 'Export error', description: msg });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 flex items-center justify-center bg-black/45 p-4"
      style={{ zIndex: 'var(--z-modal)' }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tessera-export-title"
    >
      <div className="flex max-h-[88vh] w-full max-w-[820px] flex-col overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border-default)] bg-[var(--surface-elevated)] shadow-[var(--shadow-lg)]">
        {/* Header + Format Tabs */}
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface-sidebar)] px-5 py-3">
          <div className="flex items-center gap-2">
            <Download size={16} className="text-[var(--accent-primary)]" />
            <h2
              id="tessera-export-title"
              className="text-[14px] font-semibold text-[var(--text-primary)]"
            >
              Export Workspace
            </h2>
          </div>
          <button
            type="button"
            disabled={exporting}
            onClick={closeModal}
            aria-label="Close export dialog"
            className="rounded-[5px] p-1 text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X size={15} />
          </button>
        </div>

        {/* Primary Formats on Left, Secondary .tessera Backup on Right */}
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-sidebar)] px-5 pb-2">
          <div className="flex items-center gap-1">
            {(
              [
                { id: 'pdf', label: 'Vector PDF', icon: <FileText size={13} /> },
                { id: 'png', label: 'PNG Image', icon: <FileImage size={13} /> },
                { id: 'svg', label: 'Editable SVG', icon: <FileCode2 size={13} /> },
                { id: 'batch', label: 'Batch Export', icon: <Layers size={13} /> },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setResultMessage(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
                  tab === item.id
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              setTab('tessera');
              setResultMessage(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1.5 text-[11.5px] font-medium transition-colors ${
              tab === 'tessera'
                ? 'bg-[var(--surface-active)] text-[var(--text-primary)]'
                : 'text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-secondary)]'
            }`}
          >
            <Archive size={12.5} />
            <span>.tessera Backup</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {/* PDF TAB with Live Visual Page Preview */}
          {tab === 'pdf' && activeDocument && (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-[1fr_290px]">
              {/* Live Visual Page Preview */}
              <div className="flex flex-col rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-canvas-shell)] p-3">
                <div className="mb-2 flex items-center justify-between text-[11px]">
                  <span className="font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
                    Live Page Preview
                  </span>
                  {pdfPreviewInfo && (
                    <span className="font-mono-tech text-[var(--text-secondary)]">
                      {pdfPreviewInfo.pageCount}{' '}
                      {pdfPreviewInfo.pageCount === 1 ? 'page' : 'pages'} (
                      {pdfPreviewInfo.columns}×{pdfPreviewInfo.rows}) ·{' '}
                      {Math.round(pdfPreviewInfo.pageWidthMm)}×
                      {Math.round(pdfPreviewInfo.pageHeightMm)} mm ·{' '}
                      {pdfPreviewInfo.resolvedOrientation}
                    </span>
                  )}
                </div>
                <div className="flex flex-1 items-center justify-center overflow-hidden rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-app)] p-2">
                  <canvas
                    ref={previewCanvasRef}
                    style={{ width: 360, height: 380 }}
                    className="max-w-full rounded-[4px]"
                  />
                </div>
              </div>

              {/* PDF Controls */}
              <div className="space-y-3.5">
                <SectionHeader title="Scope" />
                <SegmentedControl
                  size="xs"
                  value={scope}
                  options={[
                    { value: 'entire-board', label: 'Entire Board' },
                    {
                      value: 'selected-region',
                      label: hasSelection
                        ? `Selection (${selectedObjectIds.length})`
                        : 'Selection',
                    },
                  ]}
                  onChange={(next) => {
                    if (next === 'selected-region' && !hasSelection) return;
                    setScope(next);
                  }}
                />

                <SectionHeader title="Page Layout" />
                <SegmentedControl
                  size="xs"
                  value={layoutMode}
                  options={[
                    { value: 'whiteboard', label: 'Whiteboard' },
                    { value: 'fit-to-page', label: 'Fit Paper' },
                    { value: 'tile-pages', label: 'Tile Pages' },
                  ]}
                  onChange={setLayoutMode}
                />

                {layoutMode === 'whiteboard' ? (
                  <p className="rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-2.5 py-1.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                    Single full-bleed page sized to match your board content with
                    no wasted margins.
                  </p>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block space-y-1">
                        <span className="text-[11px] text-[var(--text-secondary)]">
                          Paper Size
                        </span>
                        <select
                          value={paperSize}
                          onChange={(e) =>
                            setPaperSize(e.target.value as PdfPaperSize)
                          }
                          className="h-7 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2 text-[11.5px] text-[var(--text-primary)] outline-none"
                        >
                          <option value="A4">A4</option>
                          <option value="A3">A3</option>
                          <option value="Letter">Letter</option>
                          <option value="Legal">Legal</option>
                          <option value="custom">Custom (mm)</option>
                        </select>
                      </label>

                      <label className="block space-y-1">
                        <span className="text-[11px] text-[var(--text-secondary)]">
                          Orientation
                        </span>
                        <select
                          value={orientation}
                          onChange={(e) =>
                            setOrientation(e.target.value as PdfOrientation)
                          }
                          className="h-7 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2 text-[11.5px] text-[var(--text-primary)] outline-none"
                        >
                          <option value="auto">Auto</option>
                          <option value="portrait">Portrait</option>
                          <option value="landscape">Landscape</option>
                        </select>
                      </label>
                    </div>

                    {paperSize === 'custom' && (
                      <div className="grid grid-cols-2 gap-2">
                        <NumberField
                          label="W"
                          value={customWidthMm}
                          min={50}
                          max={1200}
                          unit="mm"
                          onChange={setCustomWidthMm}
                        />
                        <NumberField
                          label="H"
                          value={customHeightMm}
                          min={50}
                          max={1200}
                          unit="mm"
                          onChange={setCustomHeightMm}
                        />
                      </div>
                    )}
                  </>
                )}

                <SliderField
                  label="Page Margins"
                  value={marginMm}
                  min={0}
                  max={35}
                  step={1}
                  unit=" mm"
                  onChange={setMarginMm}
                />

                {layoutMode === 'tile-pages' && (
                  <div className="space-y-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-2.5">
                    <SliderField
                      label="Tile Scale"
                      value={tileScale}
                      min={0.25}
                      max={2.0}
                      step={0.05}
                      unit="×"
                      onChange={setTileScale}
                    />
                    <SliderField
                      label="Tile Overlap"
                      value={tileOverlapMm}
                      min={0}
                      max={20}
                      step={2}
                      unit=" mm"
                      onChange={setTileOverlapMm}
                    />
                  </div>
                )}

                <div className="space-y-1 border-t border-[var(--border-subtle)] pt-2">
                  <ToggleRow
                    label="Include Board Background"
                    checked={includeBgPdf}
                    onChange={setIncludeBgPdf}
                  />
                  <ToggleRow
                    label="Show Page Numbers"
                    checked={showPageNumbers}
                    onChange={setShowPageNumbers}
                  />
                  <ToggleRow
                    label="Show Crop Marks"
                    checked={showCropMarks}
                    onChange={setShowCropMarks}
                  />
                </div>
              </div>
            </div>
          )}

          {/* PNG TAB */}
          {tab === 'png' && activeDocument && (
            <div className="mx-auto max-w-[460px] space-y-4">
              <SectionHeader title="PNG Raster Export" />
              <SegmentedControl
                value={scope}
                options={[
                  { value: 'entire-board', label: 'Entire Board' },
                  {
                    value: 'selected-region',
                    label: hasSelection
                      ? `Selected Objects (${selectedObjectIds.length})`
                      : 'Selection (none)',
                  },
                ]}
                onChange={(next) => {
                  if (next === 'selected-region' && !hasSelection) return;
                  setScope(next);
                }}
              />

              <SliderField
                label="Resolution Scale"
                value={pngScale}
                min={1}
                max={4}
                step={1}
                formatValue={(v) => `${v}× (${v * 96} DPI)`}
                onChange={setPngScale}
              />

              <SliderField
                label="Outer Padding"
                value={pngPadding}
                min={0}
                max={120}
                step={8}
                unit=" px"
                onChange={setPngPadding}
              />

              <ToggleRow
                label="Transparent Background"
                description="Omit board fill and grid for clean compositing."
                checked={pngTransparent}
                onChange={setPngTransparent}
              />

              {!pngTransparent && (
                <ToggleRow
                  label="Include Board Surface Pattern & Grid"
                  checked={pngIncludeBg}
                  onChange={setPngIncludeBg}
                />
              )}
            </div>
          )}

          {/* SVG TAB */}
          {tab === 'svg' && activeDocument && (
            <div className="mx-auto max-w-[460px] space-y-4">
              <SectionHeader title="Editable Vector SVG" />
              <SegmentedControl
                value={scope}
                options={[
                  { value: 'entire-board', label: 'Entire Board' },
                  {
                    value: 'selected-region',
                    label: hasSelection
                      ? `Selected Objects (${selectedObjectIds.length})`
                      : 'Selection (none)',
                  },
                ]}
                onChange={(next) => {
                  if (next === 'selected-region' && !hasSelection) return;
                  setScope(next);
                }}
              />

              <SliderField
                label="Outer Padding"
                value={svgPadding}
                min={0}
                max={120}
                step={8}
                unit=" px"
                onChange={setSvgPadding}
              />

              <ToggleRow
                label="Include Vector Board Background & Grid"
                checked={svgIncludeBg}
                onChange={setSvgIncludeBg}
              />

              <ToggleRow
                label="Embed Placed Images & PDF Pages"
                description="Inlines local assets as data URIs for standalone sharing."
                checked={svgEmbedImages}
                onChange={setSvgEmbedImages}
              />
            </div>
          )}

          {/* BATCH EXPORT TAB */}
          {tab === 'batch' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="space-y-3">
                  <SectionHeader title="What to Export" />
                  <SegmentedControl
                    size="xs"
                    value={batchTarget}
                    options={[
                      { value: 'notebook', label: 'Notebook' },
                      { value: 'section', label: 'Section' },
                      { value: 'boards', label: 'Pick Boards' },
                    ]}
                    onChange={setBatchTarget}
                  />

                  {batchTarget === 'notebook' && (
                    <select
                      value={batchNotebookId}
                      onChange={(e) => setBatchNotebookId(e.target.value)}
                      className="h-8 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2.5 text-[12px] text-[var(--text-primary)] outline-none"
                    >
                      {tree.notebooks.map((n) => {
                        const nbCount =
                          n.directBoards.length +
                          n.sections.reduce(
                            (sum, s) => sum + s.boards.length,
                            0,
                          );
                        return (
                          <option key={n.notebook.id} value={n.notebook.id}>
                            {n.notebook.name} ({nbCount}{' '}
                            {nbCount === 1 ? 'board' : 'boards'})
                          </option>
                        );
                      })}
                    </select>
                  )}

                  {batchTarget === 'section' && (
                    <select
                      value={batchSectionId}
                      onChange={(e) => setBatchSectionId(e.target.value)}
                      className="h-8 w-full rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2.5 text-[12px] text-[var(--text-primary)] outline-none"
                    >
                      <option value="">Choose a section…</option>
                      {allSections.map((item) => (
                        <option
                          key={item.section.id}
                          value={item.section.id}
                        >
                          {item.notebookName} / {item.section.name} (
                          {item.boardCount})
                        </option>
                      ))}
                    </select>
                  )}

                  {batchTarget === 'boards' && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[var(--text-secondary)]">
                          {batchBoardIds.length} of {allBoards.length} selected
                        </span>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setBatchBoardIds(allBoards.map((b) => b.id))
                            }
                            className="text-[var(--accent-primary)] hover:underline"
                          >
                            Select All
                          </button>
                          <button
                            type="button"
                            onClick={() => setBatchBoardIds([])}
                            className="text-[var(--text-tertiary)] hover:underline"
                          >
                            Clear
                          </button>
                        </div>
                      </div>
                      <div className="max-h-[180px] divide-y divide-[var(--border-subtle)] overflow-y-auto rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-panel)]">
                        {allBoards.map((board) => {
                          const checked = batchBoardIds.includes(board.id);
                          return (
                            <label
                              key={board.id}
                              className="flex cursor-pointer items-center gap-2 px-2.5 py-1.5 text-[12px] hover:bg-[var(--surface-hover)]"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setBatchBoardIds((prev) => [
                                      ...prev,
                                      board.id,
                                    ]);
                                  } else {
                                    setBatchBoardIds((prev) =>
                                      prev.filter((id) => id !== board.id),
                                    );
                                  }
                                }}
                                className="accent-[var(--accent-primary)]"
                              />
                              <span className="truncate text-[var(--text-primary)]">
                                {board.title}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-3">
                  <SectionHeader title="Output Format" />
                  <SegmentedControl
                    size="xs"
                    value={batchFormat}
                    options={[
                      { value: 'pdf', label: 'PDF' },
                      { value: 'png', label: 'PNG' },
                      { value: 'svg', label: 'SVG' },
                      { value: 'tessera', label: '.tessera' },
                    ]}
                    onChange={setBatchFormat}
                  />

                  {batchFormat === 'pdf' && (
                    <ToggleRow
                      label="Combine into Single Multi-Page PDF"
                      description="Merges every board in the batch into one vector PDF."
                      checked={batchMergePdf}
                      onChange={setBatchMergePdf}
                    />
                  )}

                  {isDesktopRuntime() && (
                    <div className="space-y-1.5 pt-1">
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        Output Folder
                      </span>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          readOnly
                          value={batchOutputDir || 'Prompt on export…'}
                          className="font-mono-tech h-7 flex-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-input)] px-2 text-[11px] text-[var(--text-secondary)]"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const dir =
                              await getTesseraAPI().dialogs.selectDirectory({
                                title: 'Select Output Folder',
                              });
                            if (dir) setBatchOutputDir(dir);
                          }}
                          className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-2 text-[11.5px] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                        >
                          <FolderOpen size={12.5} />
                          <span>Browse</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {batchProgress && (
                <div className="space-y-1.5 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <span className="font-medium text-[var(--text-primary)]">
                      {batchProgress.phase === 'done'
                        ? 'Batch export complete'
                        : `${batchProgress.phase}: ${batchProgress.currentBoardTitle ?? ''}`}
                    </span>
                    <span className="font-mono-tech text-[var(--text-secondary)]">
                      {batchProgress.completed} / {batchProgress.total}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-active)]">
                    <div
                      className="h-full bg-[var(--accent-primary)] transition-all"
                      style={{
                        width: `${batchProgress.total > 0 ? Math.round((batchProgress.completed / batchProgress.total) * 100) : 100}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* SECONDARY NATIVE .TESSERA BACKUP TAB */}
          {tab === 'tessera' && activeDocument && (
            <div className="mx-auto max-w-[460px] space-y-3 rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
                <Archive size={15} className="text-[var(--text-secondary)]" />
                <span>Native Tessera Document Backup (.tessera)</span>
              </div>
              <p className="text-[12px] leading-relaxed text-[var(--text-secondary)]">
                Saves a standalone Schema v1 JSON archive of "
                {activeDocument.title}" preserving raw stylus pressure/tilt
                arrays, connectors, diagram nodes, layers, and background
                settings for archival transfer or offline backup.
              </p>
              <div className="font-mono-tech rounded-[6px] bg-[var(--surface-subtle)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
                Schema v{activeDocument.schemaVersion} ·{' '}
                {Object.keys(activeDocument.objects).length} objects · Surface:{' '}
                {activeDocument.background.type}
              </div>
            </div>
          )}

          {resultMessage && (
            <div className="mt-4 flex items-center gap-2 rounded-[6px] bg-[var(--status-success-soft)] px-3 py-2 text-[12px] text-[var(--status-success)]">
              <CheckCircle2 size={14} />
              <span>{resultMessage}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-5 py-3">
          <span className="text-[11px] text-[var(--text-tertiary)]">
            {tab === 'pdf'
              ? '100% local vector PDF — selectable text & crisp strokes'
              : tab === 'svg'
                ? 'Editable vector SVG compatible with Illustrator, Figma & Inkscape'
                : tab === 'png'
                  ? 'High-DPI raster export rendered cleanly from world coordinates'
                  : tab === 'batch'
                    ? 'Exports multiple boards locally without cloud uploads'
                    : 'Portable Schema v1 archival format'}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={exporting}
              onClick={closeModal}
              className="rounded-[6px] border border-[var(--border-default)] bg-[var(--surface-panel)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
            >
              Close
            </button>
            <button
              type="button"
              disabled={
                exporting ||
                (tab !== 'batch' && !activeDocument) ||
                (tab === 'batch' &&
                  batchTarget === 'boards' &&
                  batchBoardIds.length === 0) ||
                (tab === 'batch' && batchTarget === 'section' && !batchSectionId)
              }
              onClick={() => void handleRunExport()}
              className="inline-flex items-center gap-1.5 rounded-[6px] bg-[var(--accent-primary)] px-4 py-1.5 text-[12px] font-medium text-white hover:bg-[var(--accent-primary-hover)] disabled:opacity-50"
            >
              <Download size={13.5} />
              <span>
                {exporting
                  ? 'Exporting…'
                  : tab === 'batch'
                    ? 'Run Batch Export'
                    : `Export ${tab.toUpperCase()}`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
