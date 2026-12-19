import { useEffect, useState, type ReactNode } from 'react';
import { DEFAULT_COLOR_SWATCHES } from '../../types/tools';

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="font-mono-tech inline-flex items-center rounded-[4px] border border-[var(--border-default)] bg-[var(--surface-subtle)] px-1.5 py-[1px] text-[10px] font-medium leading-tight text-[var(--text-secondary)]">
      {children}
    </kbd>
  );
}

interface IconButtonProps {
  label: string;
  shortcut?: string;
  active?: boolean;
  disabled?: boolean;
  danger?: boolean;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}

export function IconButton({
  label,
  shortcut,
  active = false,
  disabled = false,
  danger = false,
  size = 'sm',
  className = '',
  onClick,
  children,
}: IconButtonProps) {
  const sizeClass =
    size === 'xs'
      ? 'h-6 w-6 rounded-[5px]'
      : size === 'md'
        ? 'h-8 w-8 rounded-[6px]'
        : 'h-7 w-7 rounded-[6px]';

  const toneClass = active
    ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] border border-[var(--accent-border)]'
    : danger
      ? 'text-[var(--text-secondary)] hover:bg-[var(--status-danger-soft)] hover:text-[var(--status-danger)] border border-transparent'
      : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] border border-transparent';

  return (
    <button
      type="button"
      title={shortcut ? `${label} (${shortcut})` : label}
      aria-label={label}
      aria-pressed={active || undefined}
      disabled={disabled}
      onClick={onClick}
      className={`app-no-drag inline-flex shrink-0 items-center justify-center transition-colors duration-100 disabled:pointer-events-none disabled:opacity-40 ${sizeClass} ${toneClass} ${className}`}
    >
      {children}
    </button>
  );
}

export function SectionHeader({
  title,
  right,
}: {
  title: string;
  right?: ReactNode;
}) {
  return (
    <div className="mb-2 flex items-center justify-between">
      <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
        {title}
      </span>
      {right}
    </div>
  );
}

interface SliderFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  formatValue?: (val: number) => string;
  onChange: (value: number) => void;
}

export function SliderField({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  formatValue,
  onChange,
}: SliderFieldProps) {
  const display = formatValue
    ? formatValue(value)
    : `${Number.isInteger(step) ? Math.round(value) : value.toFixed(step < 0.1 ? 2 : 1)}${unit}`;

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-[var(--text-secondary)]">{label}</span>
        <span className="font-mono-tech text-[11px] text-[var(--text-primary)]">
          {display}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[var(--surface-active)] accent-[var(--accent-primary)]"
      />
    </div>
  );
}

interface NumberFieldProps {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  onChange: (value: number) => void;
}

export function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  onChange,
}: NumberFieldProps) {
  return (
    <label className="flex items-center gap-1.5 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-input)] px-2 py-1 focus-within:border-[var(--border-focus)]">
      <span className="text-[10px] font-medium uppercase tracking-wide text-[var(--text-tertiary)]">
        {label}
      </span>
      <input
        type="number"
        value={Number.isFinite(value) ? Number(value.toFixed(1)) : 0}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const parsed = parseFloat(e.target.value);
          if (!Number.isNaN(parsed)) {
            const clamped =
              min !== undefined && parsed < min
                ? min
                : max !== undefined && parsed > max
                  ? max
                  : parsed;
            onChange(clamped);
          }
        }}
        className="font-mono-tech w-full min-w-0 bg-transparent text-right text-[11px] text-[var(--text-primary)] outline-none"
      />
      {unit && (
        <span className="font-mono-tech text-[10px] text-[var(--text-tertiary)]">
          {unit}
        </span>
      )}
    </label>
  );
}

interface ColorSwatchPickerProps {
  label?: string;
  value: string;
  allowTransparent?: boolean;
  swatches?: readonly string[];
  onChange: (color: string) => void;
}

export function ColorSwatchPicker({
  label,
  value,
  allowTransparent = false,
  swatches = DEFAULT_COLOR_SWATCHES,
  onChange,
}: ColorSwatchPickerProps) {
  const isTransparent = value === 'transparent' || value === 'none' || !value;
  const safeHex =
    value && /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#1C2430';
  const formattedValue = isTransparent ? 'none' : value.toUpperCase();

  const [hexDraft, setHexDraft] = useState(formattedValue);
  const [hexFocused, setHexFocused] = useState(false);

  useEffect(() => {
    if (!hexFocused) {
      setHexDraft(formattedValue);
    }
  }, [formattedValue, hexFocused]);

  const commitHexDraft = (rawInput: string) => {
    const raw = rawInput.trim();
    if (
      allowTransparent &&
      (raw.toLowerCase() === 'none' || raw.toLowerCase() === 'transparent')
    ) {
      onChange('transparent');
      setHexDraft('none');
      return;
    }
    const normalized = raw.startsWith('#') ? raw : `#${raw}`;
    if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(normalized)) {
      onChange(normalized.toUpperCase());
      setHexDraft(normalized.toUpperCase());
    } else {
      setHexDraft(formattedValue);
    }
  };

  return (
    <div className="space-y-1.5">
      {label && (
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-[var(--text-secondary)]">
            {label}
          </span>
          <div className="flex items-center gap-1.5">
            <label
              className="relative h-4 w-4 cursor-pointer overflow-hidden rounded-[4px] border border-[var(--border-strong)]"
              style={{
                background: isTransparent
                  ? 'repeating-conic-gradient(#cbd5e1 0% 25%, transparent 0% 50%) 50% / 8px 8px'
                  : value,
              }}
              title="Pick custom color"
            >
              <input
                type="color"
                value={safeHex}
                onChange={(e) => onChange(e.target.value)}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </label>
            <input
              type="text"
              value={hexDraft}
              onFocus={() => setHexFocused(true)}
              onChange={(e) => {
                const next = e.target.value;
                setHexDraft(next);
                const trimmed = next.trim();
                if (
                  allowTransparent &&
                  (trimmed.toLowerCase() === 'none' ||
                    trimmed.toLowerCase() === 'transparent')
                ) {
                  onChange('transparent');
                } else if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
                  onChange(trimmed.toUpperCase());
                }
              }}
              onBlur={() => {
                setHexFocused(false);
                commitHexDraft(hexDraft);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.currentTarget.blur();
                } else if (e.key === 'Escape') {
                  setHexDraft(formattedValue);
                  e.currentTarget.blur();
                }
              }}
              className="font-mono-tech w-[68px] rounded-[4px] border border-[var(--border-subtle)] bg-[var(--surface-input)] px-1.5 py-0.5 text-[10px] text-[var(--text-primary)] outline-none focus:border-[var(--border-focus)]"
              aria-label={label ? `${label} hex color` : 'Hex color'}
            />
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {allowTransparent && (
          <button
            type="button"
            title="No Fill / Transparent"
            onClick={() => onChange('transparent')}
            className={`h-5 w-5 rounded-[5px] border transition-transform hover:scale-105 ${
              isTransparent
                ? 'ring-2 ring-[var(--accent-primary)] ring-offset-1 ring-offset-[var(--surface-panel)]'
                : 'border-[var(--border-strong)]'
            }`}
            style={{
              background:
                'linear-gradient(135deg, transparent 44%, #c81e1e 45%, #c81e1e 55%, transparent 56%), var(--surface-input)',
            }}
          />
        )}
        {swatches.map((hex) => {
          const active = value.toLowerCase() === hex.toLowerCase();
          return (
            <button
              key={hex}
              type="button"
              title={hex}
              onClick={() => onChange(hex)}
              className={`h-5 w-5 rounded-[5px] border transition-transform hover:scale-105 ${
                active
                  ? 'border-transparent ring-2 ring-[var(--accent-primary)] ring-offset-1 ring-offset-[var(--surface-panel)]'
                  : 'border-black/15 dark:border-white/15'
              }`}
              style={{ backgroundColor: hex }}
            />
          );
        })}
      </div>
    </div>
  );
}

interface ToggleRowProps {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

export function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: ToggleRowProps) {
  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <div className="min-w-0">
        <div className="text-[12px] font-medium text-[var(--text-primary)]">
          {label}
        </div>
        {description && (
          <div className="text-[11px] text-[var(--text-tertiary)]">
            {description}
          </div>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-150 ${
          checked
            ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]'
            : 'border-[var(--border-strong)] bg-[var(--surface-subtle)]'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform duration-150 ${
            checked ? 'translate-x-[17px]' : 'translate-x-[2px]'
          }`}
        />
      </button>
    </div>
  );
}

interface SegmentedControlProps<T extends string> {
  value: T;
  options: readonly { value: T; label: string; icon?: ReactNode }[];
  onChange: (value: T) => void;
  size?: 'xs' | 'sm';
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  size = 'sm',
}: SegmentedControlProps<T>) {
  return (
    <div className="inline-flex w-full rounded-[6px] border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-0.5">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`flex flex-1 items-center justify-center gap-1 rounded-[5px] font-medium transition-all ${
              size === 'xs' ? 'px-1.5 py-1 text-[11px]' : 'px-2 py-1 text-[11.5px]'
            } ${
              active
                ? 'bg-[var(--surface-panel)] text-[var(--text-primary)] shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
