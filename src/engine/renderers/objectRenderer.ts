/**
 * Tessera Unified Canvas 2D Object & Board Renderer
 *
 * Renders all 10 CanvasObject types (`ink`, `text`, `shape`, `line`, `arrow`,
 * `node`, `connector`, `image`, `container`, `group`) plus full board rendering
 * (`renderBoardToCanvas`) for Layer 2 Scene, Minimap, and PNG/PDF previews.
 */

import type {
  ArrowheadStyle,
  ArrowObject,
  BoardDocument,
  Camera,
  CanvasObject,
  ConnectorObject,
  ContainerObject,
  DiagramNodeObject,
  ImageObject,
  LineObject,
  ObjectLabel,
  Point,
  ShapeObject,
  StrokeStyle,
  TextObject,
} from '../../types/document';
import { getEffectivePaperLayout, getPaperPageRects } from '../../utils/paperLayout';
import { renderBackgroundToCanvas } from '../backgroundRenderer';
import { computeConnectorRoute } from '../connectors';
import { isDarkColor, renderInkStrokeToCanvas } from '../strokes/strokeRenderer';
import type {
  ObjectRenderContext,
  RenderBoardOptions,
  ViewportSize,
} from '../types';

// ---------------------------------------------------------------------------
// Shared Drawing Primitives
// ---------------------------------------------------------------------------

function applyStrokeDash(
  ctx: CanvasRenderingContext2D,
  style: StrokeStyle,
  strokeWidth: number,
): void {
  const sw = Math.max(1, strokeWidth);
  if (style === 'dashed') {
    ctx.setLineDash([sw * 4, sw * 2.5]);
  } else if (style === 'dotted') {
    ctx.setLineDash([sw, sw * 2.2]);
  } else {
    ctx.setLineDash([]);
  }
}

function isVisibleFill(fill: string | null | undefined): fill is string {
  if (!fill) return false;
  const f = fill.trim().toLowerCase();
  return f !== '' && f !== 'none' && f !== 'transparent';
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, w * 0.5, h * 0.5));
  ctx.beginPath();
  if (r < 0.25) {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

/**
 * Word-wraps multiline text to fit within `maxWidth` using `ctx.measureText`.
 */
export function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  if (!text) return [''];
  const paragraphs = text.split(/\r?\n/);
  if (!Number.isFinite(maxWidth) || maxWidth <= 4) {
    return paragraphs;
  }

  const lines: string[] = [];
  for (const para of paragraphs) {
    if (para.length === 0) {
      lines.push('');
      continue;
    }
    const words = para.split(/(\s+)/);
    let current = '';

    for (const token of words) {
      if (!token) continue;
      const candidate = current + token;
      const measured = ctx.measureText(candidate).width;
      if (measured <= maxWidth || current.length === 0) {
        if (measured > maxWidth && current.length === 0 && token.trim().length > 1) {
          // Break overly long word by character
          let chunk = '';
          for (const ch of token) {
            if (ctx.measureText(chunk + ch).width > maxWidth && chunk.length > 0) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        } else {
          current = candidate;
        }
      } else {
        lines.push(current.trimEnd());
        current = token.trimStart();
      }
    }

    if (current.length > 0 || para.length === 0) {
      lines.push(current.trimEnd());
    }
  }

  return lines.length > 0 ? lines : [''];
}

/**
 * Renders any of the 7 `ArrowheadStyle` markers anchored at `tip`, oriented
 * along `angleRad` (the direction the arrowhead points into).
 */
export function renderArrowhead(
  ctx: CanvasRenderingContext2D,
  tip: Point,
  angleRad: number,
  style: ArrowheadStyle,
  size: number,
  color: string,
  strokeWidth: number,
): void {
  if (style === 'none') return;

  const s = Math.max(7, size);
  ctx.save();
  ctx.translate(tip.x, tip.y);
  ctx.rotate(angleRad);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(1.25, strokeWidth);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);

  switch (style) {
    case 'arrow': {
      ctx.beginPath();
      ctx.moveTo(-s, -s * 0.48);
      ctx.lineTo(0, 0);
      ctx.lineTo(-s, s * 0.48);
      ctx.stroke();
      break;
    }
    case 'filled-arrow': {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-s, -s * 0.44);
      ctx.lineTo(-s * 0.78, 0);
      ctx.lineTo(-s, s * 0.44);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'triangle': {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-s, -s * 0.48);
      ctx.lineTo(-s, s * 0.48);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'diamond': {
      const half = s * 0.55;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-half, -half * 0.58);
      ctx.lineTo(-half * 2, 0);
      ctx.lineTo(-half, half * 0.58);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'circle': {
      const r = s * 0.36;
      ctx.beginPath();
      ctx.arc(-r, 0, r, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'bar': {
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.5);
      ctx.lineTo(0, s * 0.5);
      ctx.stroke();
      break;
    }
  }

  ctx.restore();
}

function drawPillLabel(
  ctx: CanvasRenderingContext2D,
  center: Point,
  label: ObjectLabel,
  surfaceBg?: string,
): void {
  const text = label.text.trim();
  if (!text) return;

  const fontSize = label.fontSize ?? 12;
  const fontWeight = label.fontWeight ?? 500;
  const fontFamily = label.fontFamily || 'Inter, sans-serif';
  const darkSurface = surfaceBg ? isDarkColor(surfaceBg) : false;

  ctx.save();
  ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
  const lines = text.split(/\r?\n/);
  const lineH = fontSize * 1.35;
  let maxW = 0;
  for (const line of lines) {
    maxW = Math.max(maxW, ctx.measureText(line).width);
  }

  const padX = 8;
  const padY = 4;
  const boxW = maxW + padX * 2;
  const boxH = lines.length * lineH + padY * 2;
  const bx = center.x - boxW * 0.5;
  const by = center.y - boxH * 0.5;

  traceRoundedRect(ctx, bx, by, boxW, boxH, 6);
  ctx.fillStyle = darkSurface ? 'rgba(22, 33, 48, 0.92)' : 'rgba(255, 255, 255, 0.94)';
  ctx.fill();
  ctx.strokeStyle = darkSurface ? 'rgba(122, 166, 214, 0.35)' : 'rgba(148, 163, 184, 0.45)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = label.color || (darkSurface ? '#E2E8F0' : '#1E293B');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const startY = by + padY + lineH * 0.5;
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], center.x, startY + i * lineH);
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Individual Object Renderers
// ---------------------------------------------------------------------------

function applyObjectTransform(
  ctx: CanvasRenderingContext2D,
  obj: CanvasObject,
): void {
  if (obj.rotation !== 0) {
    const cx = obj.x + obj.width * 0.5;
    const cy = obj.y + obj.height * 0.5;
    ctx.translate(cx, cy);
    ctx.rotate(obj.rotation);
    ctx.translate(-obj.width * 0.5, -obj.height * 0.5);
  } else {
    ctx.translate(obj.x, obj.y);
  }
}

function renderTextObject(
  ctx: CanvasRenderingContext2D,
  obj: TextObject,
  isEditing: boolean,
): void {
  ctx.save();
  applyObjectTransform(ctx, obj);

  const radius = obj.borderRadius ?? 6;
  if (isVisibleFill(obj.backgroundColor)) {
    traceRoundedRect(ctx, 0, 0, obj.width, obj.height, radius);
    ctx.fillStyle = obj.backgroundColor;
    ctx.fill();
  }
  if (isVisibleFill(obj.borderColor)) {
    traceRoundedRect(ctx, 0, 0, obj.width, obj.height, radius);
    ctx.strokeStyle = obj.borderColor;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  if (!isEditing && obj.content) {
    const pad = Math.max(0, obj.padding ?? 8);
    const innerW = Math.max(8, obj.width - pad * 2);
    const innerH = Math.max(8, obj.height - pad * 2);
    const fontStyle = obj.fontStyle ?? 'normal';
    const fontWeight = obj.fontWeight || 400;
    const fontSize = Math.max(8, obj.fontSize || 16);
    const fontFamily = obj.fontFamily || 'Inter, sans-serif';
    const lineHeight = fontSize * (obj.lineHeight ?? 1.4);

    ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px ${fontFamily}`;
    ctx.fillStyle = obj.color || '#1C2430';
    ctx.textBaseline = 'top';
    ctx.textAlign = obj.align || 'left';

    const lines = wrapTextLines(ctx, obj.content, innerW);
    const totalTextH = lines.length * lineHeight;

    let startY = pad;
    if (obj.verticalAlign === 'middle') {
      startY = pad + Math.max(0, (innerH - totalTextH) * 0.5);
    } else if (obj.verticalAlign === 'bottom') {
      startY = pad + Math.max(0, innerH - totalTextH);
    }

    const textX =
      obj.align === 'center'
        ? pad + innerW * 0.5
        : obj.align === 'right'
          ? pad + innerW
          : pad;

    ctx.beginPath();
    ctx.rect(0, 0, obj.width, Math.max(obj.height, totalTextH + pad * 2));
    ctx.clip();

    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], textX, startY + i * lineHeight);
    }
  }

  ctx.restore();
}

function traceShapePath(
  ctx: CanvasRenderingContext2D,
  obj: ShapeObject,
): void {
  const w = obj.width;
  const h = obj.height;
  const cx = w * 0.5;
  const cy = h * 0.5;

  switch (obj.shapeKind) {
    case 'rectangle': {
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      break;
    }
    case 'rounded-rectangle': {
      traceRoundedRect(ctx, 0, 0, w, h, obj.cornerRadius ?? 8);
      break;
    }
    case 'circle': {
      const r = Math.min(w, h) * 0.5;
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(0.5, r), 0, Math.PI * 2);
      break;
    }
    case 'ellipse': {
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.max(0.5, cx), Math.max(0.5, cy), 0, 0, Math.PI * 2);
      break;
    }
    case 'diamond': {
      ctx.beginPath();
      ctx.moveTo(cx, 0);
      ctx.lineTo(w, cy);
      ctx.lineTo(cx, h);
      ctx.lineTo(0, cy);
      ctx.closePath();
      break;
    }
    case 'triangle': {
      ctx.beginPath();
      ctx.moveTo(cx, 0);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      break;
    }
    case 'polygon': {
      const sides = Math.max(3, Math.min(24, Math.floor(obj.polygonSides ?? 6)));
      ctx.beginPath();
      for (let i = 0; i < sides; i++) {
        const angle = -Math.PI * 0.5 + (i / sides) * Math.PI * 2;
        const px = cx + Math.cos(angle) * cx;
        const py = cy + Math.sin(angle) * cy;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      break;
    }
  }
}

function renderShapeObject(
  ctx: CanvasRenderingContext2D,
  obj: ShapeObject,
  isEditing: boolean,
): void {
  ctx.save();
  applyObjectTransform(ctx, obj);

  traceShapePath(ctx, obj);

  if (isVisibleFill(obj.fill)) {
    ctx.fillStyle = obj.fill;
    ctx.fill();
  }
  if (obj.strokeWidth > 0 && isVisibleFill(obj.stroke)) {
    ctx.strokeStyle = obj.stroke;
    ctx.lineWidth = obj.strokeWidth;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    applyStrokeDash(ctx, obj.strokeStyle, obj.strokeWidth);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (!isEditing && obj.label?.text) {
    const pad = Math.min(16, Math.min(obj.width, obj.height) * 0.14);
    const maxW = Math.max(16, obj.width - pad * 2);
    const fontSize = obj.label.fontSize ?? 14;
    const fontWeight = obj.label.fontWeight ?? 500;
    const fontFamily = obj.label.fontFamily || 'Inter, sans-serif';
    const lineH = fontSize * 1.35;

    ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
    ctx.fillStyle =
      obj.label.color ||
      (isVisibleFill(obj.fill) && isDarkColor(obj.fill) ? '#F8FAFC' : '#1E293B');
    ctx.textAlign = obj.label.align ?? 'center';
    ctx.textBaseline = 'middle';

    const lines = wrapTextLines(ctx, obj.label.text, maxW);
    const totalH = lines.length * lineH;
    const startY = obj.height * 0.5 - totalH * 0.5 + lineH * 0.5;
    const x =
      ctx.textAlign === 'left'
        ? pad
        : ctx.textAlign === 'right'
          ? obj.width - pad
          : obj.width * 0.5;

    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], x, startY + i * lineH);
    }
  }

  ctx.restore();
}

function renderLineOrArrowObject(
  ctx: CanvasRenderingContext2D,
  obj: LineObject | ArrowObject,
  context: ObjectRenderContext,
  isEditing: boolean,
): void {
  ctx.save();
  applyObjectTransform(ctx, obj);

  const s = obj.startPoint;
  const e = obj.endPoint;
  const c = obj.controlPoint;

  ctx.strokeStyle = obj.stroke;
  ctx.lineWidth = Math.max(1, obj.strokeWidth);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  applyStrokeDash(ctx, obj.strokeStyle, obj.strokeWidth);

  ctx.beginPath();
  ctx.moveTo(s.x, s.y);
  if (c) {
    ctx.quadraticCurveTo(c.x, c.y, e.x, e.y);
  } else {
    ctx.lineTo(e.x, e.y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  const arrowSize = Math.max(9, obj.strokeWidth * 4.5);
  const startAngle = c
    ? Math.atan2(s.y - c.y, s.x - c.x)
    : Math.atan2(s.y - e.y, s.x - e.x);
  const endAngle = c
    ? Math.atan2(e.y - c.y, e.x - c.x)
    : Math.atan2(e.y - s.y, e.x - s.x);

  if (obj.startArrowhead !== 'none') {
    renderArrowhead(ctx, s, startAngle, obj.startArrowhead, arrowSize, obj.stroke, obj.strokeWidth);
  }
  if (obj.endArrowhead !== 'none') {
    renderArrowhead(ctx, e, endAngle, obj.endArrowhead, arrowSize, obj.stroke, obj.strokeWidth);
  }

  if (!isEditing && obj.label?.text) {
    const mid: Point = c
      ? {
          x: 0.25 * s.x + 0.5 * c.x + 0.25 * e.x,
          y: 0.25 * s.y + 0.5 * c.y + 0.25 * e.y,
        }
      : { x: (s.x + e.x) * 0.5, y: (s.y + e.y) * 0.5 };
    drawPillLabel(ctx, mid, obj.label, context.backgroundColor);
  }

  ctx.restore();
}

function renderDiagramNodeObject(
  ctx: CanvasRenderingContext2D,
  obj: DiagramNodeObject,
  isEditing: boolean,
): void {
  ctx.save();
  applyObjectTransform(ctx, obj);

  const w = obj.width;
  const h = obj.height;
  const r = obj.cornerRadius ?? 8;
  const sw = obj.strokeWidth ?? 1.5;
  const fill = obj.fill || '#FFFFFF';
  const stroke = obj.stroke || '#CBD5E1';
  const header = obj.headerColor || '#2563EB';
  const textColor = obj.textColor || (isDarkColor(fill) ? '#F1F5F9' : '#17191C');
  const subtleTextColor = isDarkColor(fill) ? '#94A3B8' : '#525866';

  ctx.lineWidth = sw;
  ctx.lineJoin = 'round';

  // Silhouette & header styling per semantic DiagramNodeKind (all 8 kinds)
  let contentTop = 10;
  let contentLeft = 14;
  let contentRight = w - 14;
  let centeredLayout = false;

  switch (obj.nodeKind) {
    case 'decision': {
      centeredLayout = true;
      ctx.beginPath();
      ctx.moveTo(w * 0.5, 0);
      ctx.lineTo(w, h * 0.5);
      ctx.lineTo(w * 0.5, h);
      ctx.lineTo(0, h * 0.5);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = header;
      ctx.lineWidth = Math.max(1.75, sw);
      ctx.stroke();

      // Crisp inner diamond corner accent
      ctx.beginPath();
      ctx.moveTo(w * 0.5, 5);
      ctx.lineTo(w * 0.5 + 8, 13);
      ctx.lineTo(w * 0.5, 21);
      ctx.lineTo(w * 0.5 - 8, 13);
      ctx.closePath();
      ctx.fillStyle = header;
      ctx.globalAlpha = 0.18;
      ctx.fill();
      ctx.globalAlpha = 1;
      contentLeft = w * 0.2;
      contentRight = w * 0.8;
      break;
    }

    case 'terminal': {
      centeredLayout = true;
      traceRoundedRect(ctx, 0, 0, w, h, h * 0.5);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = header;
      ctx.lineWidth = Math.max(1.75, sw);
      ctx.stroke();
      break;
    }

    case 'data': {
      const skew = Math.min(24, w * 0.14);
      ctx.beginPath();
      ctx.moveTo(skew, 0);
      ctx.lineTo(w, 0);
      ctx.lineTo(w - skew, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.stroke();

      // Left slanted accent edge
      ctx.beginPath();
      ctx.moveTo(skew, 0);
      ctx.lineTo(skew + 6, 0);
      ctx.lineTo(6, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fillStyle = header;
      ctx.fill();

      contentLeft = skew + 12;
      contentRight = w - skew - 8;
      break;
    }

    case 'database': {
      const capRy = Math.min(14, h * 0.16);
      // Cylinder body
      ctx.beginPath();
      ctx.moveTo(0, capRy);
      ctx.lineTo(0, h - capRy);
      ctx.ellipse(w * 0.5, h - capRy, w * 0.5, capRy, 0, Math.PI, 0, true);
      ctx.lineTo(w, capRy);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.stroke();

      // Top ellipse cap
      ctx.beginPath();
      ctx.ellipse(w * 0.5, capRy, w * 0.5, capRy, 0, 0, Math.PI * 2);
      ctx.fillStyle = header;
      ctx.globalAlpha = 0.16;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = header;
      ctx.stroke();

      contentTop = capRy * 2 + 8;
      break;
    }

    case 'document': {
      const wave = Math.min(14, h * 0.14);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(w, 0);
      ctx.lineTo(w, h - wave);
      ctx.bezierCurveTo(w * 0.72, h - wave * 2.2, w * 0.28, h + wave * 0.6, 0, h - wave * 0.7);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.stroke();

      // Top accent bar
      ctx.fillStyle = header;
      ctx.fillRect(0, 0, w, 4);
      contentTop = 12;
      break;
    }

    case 'note': {
      const fold = Math.min(18, Math.min(w, h) * 0.22);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(w - fold, 0);
      ctx.lineTo(w, fold);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.stroke();

      // Folded corner triangle
      ctx.beginPath();
      ctx.moveTo(w - fold, 0);
      ctx.lineTo(w - fold, fold);
      ctx.lineTo(w, fold);
      ctx.closePath();
      ctx.fillStyle = header;
      ctx.globalAlpha = 0.22;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = stroke;
      ctx.stroke();

      contentRight = w - fold - 8;
      break;
    }

    case 'card': {
      const headerH = Math.min(34, h * 0.4);
      traceRoundedRect(ctx, 0, 0, w, h, r);
      ctx.fillStyle = fill;
      ctx.fill();

      // Colored header band clipped inside card silhouette
      ctx.save();
      traceRoundedRect(ctx, 0, 0, w, h, r);
      ctx.clip();
      ctx.fillStyle = header;
      ctx.fillRect(0, 0, w, headerH);
      ctx.restore();

      traceRoundedRect(ctx, 0, 0, w, h, r);
      ctx.strokeStyle = stroke;
      ctx.stroke();

      if (!isEditing) {
        ctx.fillStyle = isDarkColor(header) ? '#FFFFFF' : '#17191C';
        ctx.font = '600 13px Inter, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(obj.title || 'Card', 12, headerH * 0.5, Math.max(10, w - 24));

        if (obj.body) {
          ctx.fillStyle = subtleTextColor;
          ctx.font = '400 12px Inter, sans-serif';
          ctx.textBaseline = 'top';
          const bodyLines = wrapTextLines(ctx, obj.body, Math.max(16, w - 24));
          const maxLines = Math.max(1, Math.floor((h - headerH - 16) / 17));
          for (let i = 0; i < Math.min(bodyLines.length, maxLines); i++) {
            ctx.fillText(bodyLines[i], 12, headerH + 10 + i * 17);
          }
        }
      }

      ctx.restore();
      return;
    }

    case 'process':
    default: {
      traceRoundedRect(ctx, 0, 0, w, h, r);
      ctx.fillStyle = fill;
      ctx.fill();

      // Clean left structural accent stripe
      ctx.save();
      traceRoundedRect(ctx, 0, 0, w, h, r);
      ctx.clip();
      ctx.fillStyle = header;
      ctx.fillRect(0, 0, 4, h);
      ctx.restore();

      traceRoundedRect(ctx, 0, 0, w, h, r);
      ctx.strokeStyle = stroke;
      ctx.stroke();
      contentLeft = 14;
      break;
    }
  }

  // Render title, subtitle, and body for non-card node kinds
  if (!isEditing) {
    const innerW = Math.max(16, contentRight - contentLeft);
    ctx.save();
    ctx.beginPath();
    ctx.rect(contentLeft - 2, 4, innerW + 4, Math.max(8, h - 8));
    ctx.clip();

    if (centeredLayout) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = textColor;
      ctx.font = '600 13px Inter, sans-serif';
      const titleLines = wrapTextLines(ctx, obj.title || obj.nodeKind, innerW);
      const lh = 17;
      const startY = h * 0.5 - ((titleLines.length - 1) * lh) * 0.5;
      for (let i = 0; i < titleLines.length; i++) {
        ctx.fillText(titleLines[i], w * 0.5, startY + i * lh);
      }
    } else {
      let y = contentTop;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = textColor;
      ctx.font = '600 13px Inter, sans-serif';
      const titleLines = wrapTextLines(ctx, obj.title || 'Node', innerW);
      for (const line of titleLines.slice(0, 2)) {
        ctx.fillText(line, contentLeft, y);
        y += 18;
      }
      if (obj.subtitle) {
        ctx.fillStyle = header;
        ctx.font = '500 11px Inter, sans-serif';
        ctx.fillText(obj.subtitle, contentLeft, y, innerW);
        y += 15;
      }
      if (obj.body) {
        y += 2;
        ctx.fillStyle = subtleTextColor;
        ctx.font = '400 12px Inter, sans-serif';
        const bodyLines = wrapTextLines(ctx, obj.body, innerW);
        for (const line of bodyLines) {
          if (y + 14 > h - 8) break;
          ctx.fillText(line, contentLeft, y);
          y += 16;
        }
      }
    }

    ctx.restore();
  }

  ctx.restore();
}

function renderConnectorObject(
  ctx: CanvasRenderingContext2D,
  obj: ConnectorObject,
  context: ObjectRenderContext,
  isEditing: boolean,
): void {
  const route = computeConnectorRoute(obj, context.objects);
  if (route.points.length < 2) return;

  ctx.save();
  ctx.strokeStyle = obj.stroke || '#475569';
  ctx.lineWidth = Math.max(1, obj.strokeWidth || 2);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  applyStrokeDash(ctx, obj.strokeStyle, obj.strokeWidth);

  ctx.beginPath();
  if (route.style === 'curved' && route.bezierSegments && route.bezierSegments.length > 0) {
    const first = route.bezierSegments[0][0];
    ctx.moveTo(first.x, first.y);
    for (const [, c1, c2, p3] of route.bezierSegments) {
      ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, p3.x, p3.y);
    }
  } else {
    ctx.moveTo(route.points[0].x, route.points[0].y);
    for (let i = 1; i < route.points.length; i++) {
      ctx.lineTo(route.points[i].x, route.points[i].y);
    }
  }
  ctx.stroke();
  ctx.setLineDash([]);

  const arrowSize = Math.max(9, obj.strokeWidth * 4.5);
  if (obj.startArrow !== 'none') {
    renderArrowhead(
      ctx,
      route.start,
      route.startAngle,
      obj.startArrow,
      arrowSize,
      obj.stroke,
      obj.strokeWidth,
    );
  }
  if (obj.endArrow !== 'none') {
    renderArrowhead(
      ctx,
      route.end,
      route.endAngle,
      obj.endArrow,
      arrowSize,
      obj.stroke,
      obj.strokeWidth,
    );
  }

  if (!isEditing && obj.label?.text) {
    drawPillLabel(ctx, route.labelPosition, obj.label, context.backgroundColor);
  }

  ctx.restore();
}

function renderImageObject(
  ctx: CanvasRenderingContext2D,
  obj: ImageObject,
  context: ObjectRenderContext,
): void {
  ctx.save();
  applyObjectTransform(ctx, obj);

  const w = obj.width;
  const h = obj.height;
  const r = obj.borderRadius ?? 4;
  const img = context.resolveImage?.(obj.assetId) ?? null;

  ctx.save();
  traceRoundedRect(ctx, 0, 0, w, h, r);
  ctx.clip();

  if (img) {
    const natW =
      'naturalWidth' in img && img.naturalWidth > 0 ? img.naturalWidth : img.width;
    const natH =
      'naturalHeight' in img && img.naturalHeight > 0 ? img.naturalHeight : img.height;
    if (obj.crop && natW > 0 && natH > 0) {
      ctx.drawImage(
        img,
        obj.crop.x * natW,
        obj.crop.y * natH,
        obj.crop.width * natW,
        obj.crop.height * natH,
        0,
        0,
        w,
        h,
      );
    } else {
      ctx.drawImage(img, 0, 0, w, h);
    }
  } else {
    // Clean technical placeholder while loading or when asset is missing
    ctx.fillStyle = '#F1F5F9';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(w, h);
    ctx.moveTo(w, 0);
    ctx.lineTo(0, h);
    ctx.stroke();

    ctx.fillStyle = '#64748B';
    ctx.font = '500 12px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label =
      obj.kind === 'pdf-page' && obj.pageNumber
        ? `PDF Page ${obj.pageNumber}`
        : obj.caption || 'Image Asset';
    ctx.fillText(label, w * 0.5, h * 0.5, Math.max(16, w - 16));
  }

  ctx.restore();

  if (obj.borderColor && (obj.borderWidth ?? 1) > 0) {
    traceRoundedRect(ctx, 0, 0, w, h, r);
    ctx.strokeStyle = obj.borderColor;
    ctx.lineWidth = obj.borderWidth ?? 1;
    ctx.stroke();
  } else if (obj.kind === 'pdf-page') {
    traceRoundedRect(ctx, 0, 0, w, h, r);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  if (obj.caption) {
    ctx.fillStyle = '#64748B';
    ctx.font = '500 11px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(obj.caption, 2, h + 6, w);
  }

  ctx.restore();
}

function renderContainerObject(
  ctx: CanvasRenderingContext2D,
  obj: ContainerObject,
  isEditing: boolean,
): void {
  ctx.save();
  applyObjectTransform(ctx, obj);

  const w = obj.width;
  const h = obj.collapsed ? 36 : obj.height;
  const r = obj.cornerRadius ?? 12;
  const sw = obj.strokeWidth ?? 1.5;

  traceRoundedRect(ctx, 0, 0, w, h, r);
  if (isVisibleFill(obj.fill)) {
    ctx.fillStyle = obj.fill;
    ctx.fill();
  }

  // Subtle header tint bar
  const headerH = Math.min(34, h);
  ctx.save();
  traceRoundedRect(ctx, 0, 0, w, h, r);
  ctx.clip();
  ctx.fillStyle = obj.headerColor || 'rgba(148, 163, 184, 0.14)';
  ctx.fillRect(0, 0, w, headerH);
  ctx.restore();

  // Frame border
  if (sw > 0 && isVisibleFill(obj.stroke)) {
    traceRoundedRect(ctx, 0, 0, w, h, r);
    ctx.strokeStyle = obj.stroke;
    ctx.lineWidth = sw;
    applyStrokeDash(ctx, obj.strokeStyle ?? 'dashed', sw);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (!isEditing) {
    ctx.fillStyle = '#334155';
    ctx.font = '600 12px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(obj.title || 'Frame', 12, headerH * 0.5, Math.max(20, w - 24));
  }

  ctx.restore();
}

// ---------------------------------------------------------------------------
// Public Unified Object & Board Renderers
// ---------------------------------------------------------------------------

/**
 * Renders any single `CanvasObject` in WORLD space onto `ctx` (assuming camera
 * transform is already applied by caller).
 */
export function renderObjectToCanvas(
  ctx: CanvasRenderingContext2D,
  obj: CanvasObject,
  context: ObjectRenderContext,
): void {
  if (!obj.visible || obj.type === 'group') return;

  const isEditing = context.editingObjectId === obj.id;
  ctx.save();
  ctx.globalAlpha = ctx.globalAlpha * Math.max(0, Math.min(1, obj.opacity ?? 1));

  switch (obj.type) {
    case 'ink':
      renderInkStrokeToCanvas(ctx, obj, {
        backgroundColor: context.backgroundColor,
        quality: context.quality,
      });
      break;
    case 'text':
      renderTextObject(ctx, obj, isEditing);
      break;
    case 'shape':
      renderShapeObject(ctx, obj, isEditing);
      break;
    case 'line':
    case 'arrow':
      renderLineOrArrowObject(ctx, obj, context, isEditing);
      break;
    case 'node':
      renderDiagramNodeObject(ctx, obj, isEditing);
      break;
    case 'connector':
      renderConnectorObject(ctx, obj, context, isEditing);
      break;
    case 'image':
      renderImageObject(ctx, obj, context);
      break;
    case 'container':
      renderContainerObject(ctx, obj, isEditing);
      break;
  }

  ctx.restore();
}

/**
 * Renders a full `BoardDocument` (optional background + all visible/non-culled
 * objects in `objectOrder`) onto `ctx` using relative transforms so HiDPI and
 * scaled PNG/PDF export canvases render cleanly.
 */
export function renderBoardToCanvas(
  ctx: CanvasRenderingContext2D,
  doc: BoardDocument,
  camera: Camera,
  viewport: ViewportSize,
  options?: RenderBoardOptions,
): void {
  if (viewport.width <= 0 || viewport.height <= 0) return;

  const includeBackground = options?.includeBackground ?? true;
  const transparent = options?.transparent ?? false;

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, viewport.width, viewport.height);
  ctx.clip();

  const paper = getEffectivePaperLayout(doc.background);
  if (includeBackground && !transparent) {
    renderBackgroundToCanvas(ctx, doc.background, camera, viewport, {
      resolveImage: options?.resolveImage,
    });
  } else if (!transparent) {
    if (paper) {
      const darkPaper = isDarkColor(doc.background.backgroundColor || '#FAF9F7');
      ctx.fillStyle = darkPaper ? '#0C121B' : '#E6E8EC';
      ctx.fillRect(0, 0, viewport.width, viewport.height);
      const pages = getPaperPageRects(paper);
      ctx.fillStyle = doc.background.backgroundColor || '#FAF9F7';
      ctx.strokeStyle = darkPaper ? 'rgba(148,163,184,0.3)' : 'rgba(15,23,42,0.18)';
      ctx.lineWidth = 1;
      for (const p of pages) {
        const sx = (p.sheet.x - camera.x) * camera.zoom + viewport.width * 0.5;
        const sy = (p.sheet.y - camera.y) * camera.zoom + viewport.height * 0.5;
        const sw = p.sheet.width * camera.zoom;
        const sh = p.sheet.height * camera.zoom;
        ctx.fillRect(sx, sy, sw, sh);
        ctx.strokeRect(sx, sy, sw, sh);
      }
    } else {
      ctx.fillStyle = doc.background.backgroundColor || '#FAF9F7';
      ctx.fillRect(0, 0, viewport.width, viewport.height);
    }
  }

  // Transform into world space relative to caller's transform
  ctx.translate(viewport.width * 0.5, viewport.height * 0.5);
  ctx.scale(camera.zoom, camera.zoom);
  ctx.translate(-camera.x, -camera.y);

  if (paper) {
    const pages = getPaperPageRects(paper);
    ctx.beginPath();
    for (const p of pages) {
      ctx.rect(p.sheet.x, p.sheet.y, p.sheet.width, p.sheet.height);
    }
    ctx.clip();
  }

  const layerMap = new Map(doc.layers.map((l) => [l.id, l]));
  const renderContext: ObjectRenderContext = {
    objects: doc.objects,
    backgroundColor: doc.background.backgroundColor,
    resolveImage: options?.resolveImage,
    quality: options?.quality ?? 'high',
    editingObjectId: options?.editingObjectId ?? null,
  };

  const order =
    doc.objectOrder.length > 0 ? doc.objectOrder : Object.keys(doc.objects);

  for (let i = 0; i < order.length; i++) {
    const id = order[i];
    if (options?.visibleIds && !options.visibleIds.has(id)) continue;
    if (options?.excludeIds && options.excludeIds.has(id)) continue;

    const obj = doc.objects[id];
    if (!obj || !obj.visible || obj.type === 'group') continue;

    const layer = obj.layerId ? layerMap.get(obj.layerId) : undefined;
    if (layer && !layer.visible) continue;

    if (layer && layer.opacity < 1) {
      ctx.save();
      ctx.globalAlpha = layer.opacity;
      renderObjectToCanvas(ctx, obj, renderContext);
      ctx.restore();
    } else {
      renderObjectToCanvas(ctx, obj, renderContext);
    }
  }

  ctx.restore();
}
