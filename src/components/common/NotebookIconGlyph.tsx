import {
  Book,
  Bookmark,
  Code2,
  Compass,
  Cpu,
  DraftingCompass,
  FlaskConical,
  Folder,
  Globe,
  Grid3x3,
  Layers,
  Network,
  PenTool,
  Sigma,
  type LucideIcon,
} from 'lucide-react';
import type { NotebookIcon } from '../../types/library';

export const NOTEBOOK_ICON_MAP: Record<NotebookIcon, LucideIcon> = {
  book: Book,
  compass: Compass,
  cpu: Cpu,
  layers: Layers,
  sigma: Sigma,
  'pen-tool': PenTool,
  folder: Folder,
  flask: FlaskConical,
  globe: Globe,
  code: Code2,
  grid: Grid3x3,
  bookmark: Bookmark,
  'drafting-compass': DraftingCompass,
  network: Network,
};

export const NOTEBOOK_ICON_OPTIONS: readonly {
  id: NotebookIcon;
  label: string;
}[] = [
  { id: 'compass', label: 'Compass' },
  { id: 'book', label: 'Notebook' },
  { id: 'drafting-compass', label: 'Drafting' },
  { id: 'sigma', label: 'Mathematics' },
  { id: 'cpu', label: 'Engineering' },
  { id: 'layers', label: 'Layers' },
  { id: 'pen-tool', label: 'Sketching' },
  { id: 'network', label: 'Systems' },
  { id: 'code', label: 'Software' },
  { id: 'flask', label: 'Research' },
  { id: 'grid', label: 'Grid' },
  { id: 'folder', label: 'Archive' },
  { id: 'globe', label: 'General' },
  { id: 'bookmark', label: 'Reference' },
];

export const NOTEBOOK_ACCENT_COLORS: readonly string[] = [
  '#2563EB', // Architectural Cobalt
  '#0F766E', // Drafting Teal
  '#15803D', // Studio Pine
  '#B45309', // Warm Ochre
  '#C2410C', // Terracotta
  '#BE123C', // Precision Crimson
  '#6D28D9', // Editorial Violet
  '#475569', // Technical Slate
];

interface NotebookIconGlyphProps {
  icon: NotebookIcon;
  color?: string;
  size?: number;
  className?: string;
}

export function NotebookIconGlyph({
  icon,
  color,
  size = 14,
  className,
}: NotebookIconGlyphProps) {
  const IconComp = NOTEBOOK_ICON_MAP[icon] ?? Book;
  return (
    <IconComp
      size={size}
      strokeWidth={1.75}
      style={color ? { color } : undefined}
      className={className}
      aria-hidden="true"
    />
  );
}
