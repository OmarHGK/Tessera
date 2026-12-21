import { Check, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { InkToolPreset } from '../../types/document';
import {
  arePenPinnedColorsDefault,
  DEFAULT_COLOR_SWATCHES,
  MAX_PEN_PINNED_COLORS,
  MIN_PEN_PINNED_COLORS,
  normalizeHexColor,
} from '../../types/tools';

const FALLBACK_ADD_PALETTE: readonly string[] = [
  ...DEFAULT_COLOR_SWATCHES,
  '#0EA5E9',
  '#EC4899',
  '#10B981',
  '#F97316',
  '#8B5CF6',
  '#14B8A6',
];

/**
 * Picks a sensible default hex color when the user clicks "+" to add a pinned slot:
 * prefers the active pen color if not already pinned; otherwise chooses the first
 * unused palette swatch.
 */
export function pickNextColorToPin(
  activeColor: string,
  pinnedColors: readonly string[],
): string {
  const existing = new Set(pinnedColors.map((c) => c.toUpperCase()));
  const normalizedActive = normalizeHexColor(activeColor);
  if (normalizedActive && !existing.has(normalizedActive)) {
    return normalizedActive;
  }
  for (const candidate of FALLBACK_ADD_PALETTE) {
    const normalized = normalizeHexColor(candidate);
    if (normalized && !existing.has(normalized)) {
      return normalized;
    }
  }
  return normalizedActive ?? '#2563EB';
}

export interface PenPinnedColorsEditorProps {
  penTool: InkToolPreset;
  penLabel: string;
  activeColor: string;
  pinnedColors: readonly string[];
  initialSlotIndex?: number;
  compact?: boolean;
  onSelectActiveColor: (color: string) => void;
  onUpdateSlot: (index: number, color: string) => void;
  onAddSlot: (color: string) => void;
  onRemoveSlot: (index: number) => void;
  onReset: () => void;
  onClose?: () => void;
}

export function PenPinnedColorsEditor({
  penTool,
  penLabel,
  activeColor,
  pinnedColors,
  initialSlotIndex = 0,
  compact = false,
  onSelectActiveColor,
  onUpdateSlot,
  onAddSlot,
  onRemoveSlot,
  onReset,
  onClose,
}: PenPinnedColorsEditorProps) {
  const [selectedSlot, setSelectedSlot] = useState<number>(() =>
    Math.max(0, Math.min(initialSlotIndex, Math.max(0, pinnedColors.length - 1))),
  );

  // Sync selected slot when switching pen instruments or explicitly targeting a slot
  useEffect(() => {
    const clamped = Math.max(
      0,
      Math.min(initialSlotIndex, Math.max(0, pinnedColors.length - 1)),
    );
    setSelectedSlot(clamped);
  }, [penTool, initialSlotIndex]);

  const safeIndex = Math.max(
    0,
    Math.min(selectedSlot, Math.max(0, pinnedColors.length - 1)),
  );
  const currentSlotColor =
    normalizeHexColor(pinnedColors[safeIndex]) ?? '#1C2430';

  const [hexDraft, setHexDraft] = useState(currentSlotColor);
  const [hexFocused, setHexFocused] = useState(false);
  const skipNextBlurCommitRef = useRef(false);

  useEffect(() => {
    if (!hexFocused) {
      setHexDraft(currentSlotColor);
    }
  }, [currentSlotColor, hexFocused]);

  const isDefault = arePenPinnedColorsDefault(penTool, pinnedColors);
  const canAdd = pinnedColors.length < MAX_PEN_PINNED_COLORS;
  const canRemove = pinnedColors.length > MIN_PEN_PINNED_COLORS;
  const isActiveSlot =
    activeColor.toUpperCase() === currentSlotColor.toUpperCase();

  const commitHexDraft = (rawInput: string) => {
    const trimmed = rawInput.trim();
    const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
    const normalized = normalizeHexColor(withHash);
    if (normalized) {
      onUpdateSlot(safeIndex, normalized);
      setHexDraft(normalized);
    } else {
      setHexDraft(currentSlotColor);
    }
  };

  const handleAdd = () => {
    if (!canAdd) return;
    const nextColor = pickNextColorToPin(activeColor, pinnedColors);
    const nextIndex = pinnedColors.length;
    onAddSlot(nextColor);
    setSelectedSlot(nextIndex);
  };

  const handleRemove = () => {
    if (!canRemove) return;
    const nextLength = pinnedColors.length - 1;
    onRemoveSlot(safeIndex);
    setSelectedSlot(Math.max(0, Math.min(safeIndex, nextLength - 1)));
  };

  const handleReset = () => {
    onReset();
    setSelectedSlot(0);
  };

  return (
    <div
      className={`space-y-2.5 ${
        compact
          ? 'rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-2.5'
          : ''
      }`}
      data-testid="pen-pinned-colors-editor"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
            {penLabel} Pinned
          </span>
          <span className="font-mono-tech rounded-[4px] bg-[var(--surface-panel)] px-1 py-[1px] text-[9.5px] text-[var(--text-tertiary)]">
            {pinnedColors.length}/{MAX_PEN_PINNED_COLORS}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={isDefault}
            onClick={handleReset}
            aria-label={`Reset ${penLabel} pinned colors`}
            title={
              isDefault
                ? 'Already using default pinned colors'
                : `Reset ${penLabel} pinned colors to defaults`
            }
            className="inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] disabled:pointer-events-none disabled:opacity-40"
          >
            <RotateCcw size={10.5} />
            <span>Reset</span>
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Done editing pinned colors"
              title="Done"
              className="inline-flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      {/* Swatch Slots Strip + Add Slot Button */}
      <div className="flex flex-wrap items-center gap-1.5">
        {pinnedColors.map((hex, index) => {
          const isSelected = index === safeIndex;
          const matchesActive = activeColor.toUpperCase() === hex.toUpperCase();
          return (
            <button
              key={`${penTool}-slot-${index}`}
              type="button"
              aria-label={`Edit pinned slot ${index + 1} (${hex})`}
              aria-pressed={isSelected}
              title={`Slot ${index + 1}: ${hex}`}
              onClick={() => setSelectedSlot(index)}
              className={`relative inline-flex h-5 w-5 items-center justify-center rounded-[5px] border transition-transform hover:scale-105 ${
                isSelected
                  ? 'border-transparent ring-2 ring-[var(--accent-primary)] ring-offset-1 ring-offset-[var(--surface-panel)]'
                  : 'border-black/15 dark:border-white/15'
              }`}
              style={{ backgroundColor: hex }}
            >
              {matchesActive && (
                <span
                  className="h-1.5 w-1.5 rounded-full bg-white shadow-[0_0_2px_rgba(0,0,0,0.8)]"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}

        <button
          type="button"
          disabled={!canAdd}
          onClick={handleAdd}
          aria-label={`Add pinned color for ${penLabel}`}
          title={
            canAdd
              ? 'Add pinned color'
              : `Maximum of ${MAX_PEN_PINNED_COLORS} pinned colors reached`
          }
          className="inline-flex h-5 w-5 items-center justify-center rounded-[5px] border border-dashed border-[var(--border-strong)] bg-[var(--surface-panel)] text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] disabled:pointer-events-none disabled:opacity-40"
        >
          <Plus size={11} />
        </button>
      </div>

      {/* Selected Slot Editor Controls */}
      <div className="flex items-center justify-between gap-2 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-2 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <label
            className="relative h-5 w-5 shrink-0 cursor-pointer overflow-hidden rounded-[4px] border border-[var(--border-strong)]"
            style={{ backgroundColor: currentSlotColor }}
            title={`Pick color for slot ${safeIndex + 1}`}
          >
            <input
              type="color"
              value={currentSlotColor}
              aria-label={`Pinned slot ${safeIndex + 1} color picker`}
              onChange={(e) => onUpdateSlot(safeIndex, e.target.value)}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </label>

          <input
            type="text"
            value={hexDraft}
            aria-label="Pinned slot hex value"
            onFocus={() => setHexFocused(true)}
            onChange={(e) => {
              const next = e.target.value;
              setHexDraft(next);
              const trimmed = next.trim();
              if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
                onUpdateSlot(safeIndex, trimmed.toUpperCase());
              }
            }}
            onBlur={() => {
              setHexFocused(false);
              if (skipNextBlurCommitRef.current) {
                skipNextBlurCommitRef.current = false;
                setHexDraft(currentSlotColor);
                return;
              }
              commitHexDraft(hexDraft);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.currentTarget.blur();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                skipNextBlurCommitRef.current = true;
                setHexDraft(currentSlotColor);
                e.currentTarget.blur();
              }
            }}
            className="font-mono-tech w-[68px] rounded-[4px] border border-[var(--border-subtle)] bg-[var(--surface-input)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
          />
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {isActiveSlot ? (
            <span className="inline-flex items-center gap-0.5 rounded-[4px] bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-primary)]">
              <Check size={10} />
              <span>Active</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => onSelectActiveColor(currentSlotColor)}
              aria-label={`Apply slot ${safeIndex + 1} color to ${penLabel}`}
              title="Use this color now"
              className="rounded-[4px] border border-[var(--border-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              Use
            </button>
          )}

          <button
            type="button"
            disabled={!canRemove}
            onClick={handleRemove}
            aria-label={`Remove pinned color slot ${safeIndex + 1}`}
            title={
              canRemove
                ? `Remove slot ${safeIndex + 1}`
                : `Keep at least ${MIN_PEN_PINNED_COLORS} pinned color`
            }
            className="inline-flex h-5 w-5 items-center justify-center rounded-[4px] text-[var(--text-tertiary)] transition-colors hover:bg-[var(--status-danger-soft)] hover:text-[var(--status-danger)] disabled:pointer-events-none disabled:opacity-35"
          >
            <Trash2 size={11.5} />
          </button>
        </div>
      </div>
    </div>
  );
}
