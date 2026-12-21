/**
 * Pure Canvas 2D Board Renderer for Export & Live PDF Preview
 *
 * Renders any BoardDocument (background surface + all 10 object types) into
 * an arbitrary CanvasRenderingContext2D using the shared geometry projection
 * module so PNG exports and live PDF previews stay visually consistent with
 * SVG and PDF vector outputs.
 */

import type {
  ArrowObject,
  BoardBackground,
  BoardDocument,
  Bounds,
  CanvasObject,
  ConnectorObject,
  ContainerObject,
  DiagramNodeObject,
  ImageObject,
  InkObject,
  LineObject,
  ObjectLabel,
  Point,
  ShapeObject,
  TextObject,
} from '../types/document';
import { isDarkColor, isVisibleColor, parseCssColor } from './color';
import {
  buildArrowheadGeometry,
  buildDiagramNodeGeometry,
  buildInkOutlineLocalDetailed,
  buildRoundedRectPath,
  buildShapePathCommands,
  computeBackgroundPrimitives,
  computeConnectorRoute,
  computeLineGeometryLocal,
  getDashArray,
  getRenderableObjects,
  isMonospaceFont,
  wrapTextLines,
  type PathCommand,
} from './geometry';

export interface RenderBoard2DOptions {
  includeBackground: boolean;
  transparentBackground?: boolean;
  selectedIds?: string[];
  loadedImages?: ReadonlyMap<string, CanvasImageSource>;
}

function applyPathCommands(
  ctx: CanvasRenderingContext2D,
  commands: readonly PathCommand[],
  offsetX = 0,
  offsetY = 0,
): void {
  ctx.beginPath();
  for (const cmd of commands) {
    switch (cmd.type) {
      case 'M':
        ctx.moveTo(cmd.x + offsetX, cmd.y + offsetY);
        break;
      case 'L':
        ctx.lineTo(cmd.x + offsetX, cmd.y + offsetY);
        break;
      case 'C':
        ctx.bezierCurveTo(
          cmd.cp1x + offsetX,
          cmd.cp1y + offsetY,
          cmd.cp2x + offsetX,
          cmd.cp2y + offsetY,
          cmd.x + offsetX,
          cmd.y + offsetY,
        );
        break;
      case 'Q':
        ctx.quadraticCurveTo(
          cmd.cpx + offsetX,
          cmd.cpy + offsetY,
          cmd.x + offsetX,
          cmd.y + offsetY,
        );
        break;
      case 'Z':
        ctx.closePath();
        break;
    }
  }
}

function drawWrappedText2D(
  ctx: CanvasRenderingContext2D,
  params: {
    text: string;
    x: number;
    y: number;
    maxWidth: number;
    maxHeight?: number;
    fontFamily: string;
    fontSize: number;
    fontWeight: number;
    fontStyle?: 'normal' | 'italic';
    color: string;
    align: 'left' | 'center' | 'right';
    verticalAlign?: 'top' | 'middle' | 'bottom';
    lineHeight?: number;
  },
): void {
  const {
    text,
    x,
    y,
    maxWidth,
    maxHeight,
    fontFamily,
    fontSize,
    fontWeight,
    fontStyle = 'normal',
    color,
    align,
    verticalAlign = 'top',
    lineHeight = 1.35,
  } = params;
  if (!text.trim()) return;

  ctx.save();
  ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px ${fontFamily}`;
  ctx.fillStyle = color;
  ctx.textBaseline = 'top';
  ctx.textAlign = align;

  const isMono = isMonospaceFont(fontFamily);
  const lines = wrapTextLines(
    text,
    maxWidth,
    fontSize,
    (s) => ctx.measureText(s).width,
    isMono,
  );
  const linePx = fontSize * lineHeight;
  const blockH = lines.length * linePx;

  let startY = y;
  if (maxHeight !== undefined) {
    if (verticalAlign === 'middle') {
      startY = y + (maxHeight - blockH) / 2;
    } else if (verticalAlign === 'bottom') {
      startY = y + maxHeight - blockH;
    }
  }

  let anchorX = x;
  if (align === 'center') anchorX = x + maxWidth / 2;
  else if (align === 'right') anchorX = x + maxWidth;

  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], anchorX, startY + i * linePx);
  }
  ctx.restore();
}

function drawLabel2D(
  ctx: CanvasRenderingContext2D,
  label: ObjectLabel | undefined,
  center: Point,
  maxWidth: number,
  pillBg?: string,
): void {
  if (!label || !label.text.trim()) return;
  const fontSize = label.fontSize ?? 13;
  const fontFamily = label.fontFamily ?? 'Inter, sans-serif';
  const fontWeight = label.fontWeight ?? 500;
  const color = label.color ?? '#1E293B';

  ctx.save();
  ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`;
  const lines = wrapTextLines(
    label.text,
    maxWidth,
    fontSize,
    (s) => ctx.measureText(s).width,
    isMonospaceFont(fontFamily),
  );
  const linePx = fontSize * 1.3;
  const totalH = lines.length * linePx;
  const widest = Math.min(
    maxWidth,
    Math.max(...lines.map((l) => ctx.measureText(l).width)) + 16,
  );

  if (pillBg && isVisibleColor(pillBg)) {
    ctx.globalAlpha *= 0.92;
    ctx.fillStyle = pillBg;
    applyPathCommands(
      ctx,
      buildRoundedRectPath(
        center.x - widest / 2,
        center.y - totalH / 2 - 3,
        widest,
        totalH + 6,
        4,
      ),
    );
    ctx.fill();
  }
  ctx.restore();

  drawWrappedText2D(ctx, {
    text: label.text,
    x: center.x - maxWidth / 2,
    y: center.y - totalH / 2,
    maxWidth,
    maxHeight: totalH,
    fontFamily,
    fontSize,
    fontWeight,
    color,
    align: label.align ?? 'center',
    verticalAlign: 'middle',
    lineHeight: 1.3,
  });
}

function drawArrowhead2D(
  ctx: CanvasRenderingContext2D,
  tip: Point,
  angleRad: number,
  style: ArrowObject['endArrowhead'],
  stroke: string,
  strokeWidth: number,
): void {
  const geom = buildArrowheadGeometry(tip, angleRad, style, strokeWidth);
  if (!geom) return;
  ctx.save();
  ctx.setLineDash([]);
  applyPathCommands(ctx, geom.commands);
  if (geom.filled) {
    ctx.fillStyle = stroke;
    ctx.fill();
  }
  if (geom.stroked) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = strokeWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
  ctx.restore();
}

function drawBackground2D(
  ctx: CanvasRenderingContext2D,
  bg: BoardBackground,
  bounds: Bounds,
  loadedImages?: ReadonlyMap<string, CanvasImageSource>,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(bounds.x, bounds.y, bounds.width, bounds.height);
  ctx.clip();

  ctx.fillStyle = bg.backgroundColor || '#FFFFFF';
  ctx.fillRect(bounds.x, bounds.y, bounds.width, bounds.height);

  if (bg.backgroundImageAssetId && loadedImages) {
    const img = loadedImages.get(bg.backgroundImageAssetId);
    if (img) {
      ctx.save();
      ctx.globalAlpha = bg.backgroundImageOpacity ?? 1;
      const mode = bg.backgroundImageMode ?? 'cover';
      const iw = 'naturalWidth' in img ? (img.naturalWidth as number) : (img as HTMLCanvasElement).width || 512;
      const ih = 'naturalHeight' in img ? (img.naturalHeight as number) : (img as HTMLCanvasElement).height || 512;
      if (mode === 'tile' && iw > 0 && ih > 0) {
        const pattern = ctx.createPattern(img, 'repeat');
        if (pattern) {
          ctx.fillStyle = pattern;
          ctx.fillRect(bounds.x, bounds.y, bounds.width, bounds.height);
        }
      } else if (iw > 0 && ih > 0) {
        const scale =
          mode === 'contain'
            ? Math.min(bounds.width / iw, bounds.height / ih)
            : mode === 'center'
              ? 1
              : Math.max(bounds.width / iw, bounds.height / ih);
        const dw = iw * scale;
        const dh = ih * scale;
        const dx = bounds.x + (bounds.width - dw) / 2;
        const dy = bounds.y + (bounds.height - dh) / 2;
        ctx.drawImage(img, dx, dy, dw, dh);
      }
      ctx.restore();
    }
  }

  const prims = computeBackgroundPrimitives(bg, bounds);
  for (const line of prims.lines) {
    ctx.save();
    ctx.strokeStyle = line.color;
    ctx.globalAlpha = line.opacity;
    ctx.lineWidth = line.width;
    ctx.beginPath();
    ctx.moveTo(line.x1, line.y1);
    ctx.lineTo(line.x2, line.y2);
    ctx.stroke();
    ctx.restore();
  }

  for (const dot of prims.dots) {
    ctx.save();
    ctx.fillStyle = dot.color;
    ctx.globalAlpha = dot.opacity;
    ctx.beginPath();
    ctx.arc(dot.cx, dot.cy, dot.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  for (const path of prims.paths) {
    ctx.save();
    ctx.strokeStyle = path.color;
    ctx.globalAlpha = path.opacity;
    ctx.lineWidth = path.width;
    applyPathCommands(ctx, path.commands);
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

function drawInk2D(
  ctx: CanvasRenderingContext2D,
  obj: InkObject,
  bgIsDark: boolean,
): void {
  const { polygon: poly, meanSampleOpacity } = buildInkOutlineLocalDetailed(obj);
  if (poly.length < 2) return;
  ctx.save();
  const isHighlighter = obj.toolPreset === 'highlighter';
  if (isHighlighter) {
    if (bgIsDark) {
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = Math.min(0.45, Math.max(0.24, ctx.globalAlpha));
    } else if (obj.blendMode !== 'normal') {
      ctx.globalCompositeOperation = 'multiply';
    }
  } else if (obj.toolPreset === 'marker') {
    if (obj.blendMode === 'multiply' && !bgIsDark) {
      ctx.globalCompositeOperation = 'multiply';
    }
  } else {
    if (obj.blendMode === 'multiply' && !bgIsDark) {
      ctx.globalCompositeOperation = 'multiply';
    }
    ctx.globalAlpha = Math.max(0.08, Math.min(1, ctx.globalAlpha * meanSampleOpacity));
  }
  ctx.fillStyle = obj.color;
  ctx.beginPath();
  ctx.moveTo(obj.x + poly[0].x, obj.y + poly[0].y);
  for (let i = 1; i < poly.length; i++) {
    ctx.lineTo(obj.x + poly[i].x, obj.y + poly[i].y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawShape2D(ctx: CanvasRenderingContext2D, obj: ShapeObject): void {
  const cmds = buildShapePathCommands(obj);
  ctx.save();
  applyPathCommands(ctx, cmds, obj.x, obj.y);
  if (isVisibleColor(obj.fill)) {
    ctx.fillStyle = obj.fill;
    ctx.fill();
  }
  if (isVisibleColor(obj.stroke) && obj.strokeWidth > 0) {
    ctx.strokeStyle = obj.stroke;
    ctx.lineWidth = obj.strokeWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash(getDashArray(obj.strokeStyle, obj.strokeWidth));
    ctx.stroke();
  }
  ctx.restore();

  if (obj.label && obj.label.text.trim()) {
    const labelWithContrast: ObjectLabel = obj.label.color
      ? obj.label
      : {
          ...obj.label,
          color:
            isVisibleColor(obj.fill) && isDarkColor(obj.fill)
              ? '#F8FAFC'
              : '#1E293B',
        };
    drawLabel2D(
      ctx,
      labelWithContrast,
      { x: obj.x + obj.width / 2, y: obj.y + obj.height / 2 },
      Math.max(24, obj.width - 16),
    );
  }
}

function drawLineOrArrow2D(
  ctx: CanvasRenderingContext2D,
  obj: LineObject | ArrowObject,
  pillBg: string,
): void {
  const route = computeLineGeometryLocal(obj);
  ctx.save();
  applyPathCommands(ctx, route.commands, obj.x, obj.y);
  ctx.strokeStyle = obj.stroke;
  ctx.lineWidth = obj.strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash(getDashArray(obj.strokeStyle, obj.strokeWidth));
  ctx.stroke();
  ctx.restore();

  drawArrowhead2D(
    ctx,
    { x: obj.x + route.startPoint.x, y: obj.y + route.startPoint.y },
    route.startAngle,
    obj.startArrowhead,
    obj.stroke,
    obj.strokeWidth,
  );
  drawArrowhead2D(
    ctx,
    { x: obj.x + route.endPoint.x, y: obj.y + route.endPoint.y },
    route.endAngle,
    obj.endArrowhead,
    obj.stroke,
    obj.strokeWidth,
  );

  if (obj.label && obj.label.text.trim()) {
    drawLabel2D(
      ctx,
      obj.label,
      { x: obj.x + route.midPoint.x, y: obj.y + route.midPoint.y },
      180,
      pillBg,
    );
  }
}

function drawConnector2D(
  ctx: CanvasRenderingContext2D,
  obj: ConnectorObject,
  allObjects: Record<string, CanvasObject>,
  pillBg: string,
): void {
  const route = computeConnectorRoute(obj, allObjects);
  ctx.save();
  applyPathCommands(ctx, route.commands);
  ctx.strokeStyle = obj.stroke;
  ctx.lineWidth = obj.strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash(getDashArray(obj.strokeStyle, obj.strokeWidth));
  ctx.stroke();
  ctx.restore();

  drawArrowhead2D(
    ctx,
    route.startPoint,
    route.startAngle,
    obj.startArrow,
    obj.stroke,
    obj.strokeWidth,
  );
  drawArrowhead2D(
    ctx,
    route.endPoint,
    route.endAngle,
    obj.endArrow,
    obj.stroke,
    obj.strokeWidth,
  );

  if (obj.label && obj.label.text.trim()) {
    drawLabel2D(ctx, obj.label, route.midPoint, 200, pillBg);
  }
}

function drawDiagramNode2D(
  ctx: CanvasRenderingContext2D,
  obj: DiagramNodeObject,
): void {
  const geom = buildDiagramNodeGeometry(obj);
  const sw = obj.strokeWidth ?? 1.5;

  ctx.save();
  ctx.translate(obj.x, obj.y);

  applyPathCommands(ctx, geom.bodyPath);
  if (isVisibleColor(obj.fill)) {
    ctx.fillStyle = obj.fill;
    ctx.fill();
  }

  if (geom.headerBand && isVisibleColor(obj.headerColor)) {
    ctx.save();
    applyPathCommands(ctx, geom.bodyPath);
    ctx.clip();
    ctx.fillStyle = obj.headerColor;
    ctx.fillRect(
      geom.headerBand.x,
      geom.headerBand.y,
      geom.headerBand.width,
      geom.headerBand.height,
    );
    ctx.restore();
  }

  if (isVisibleColor(obj.stroke) && sw > 0) {
    applyPathCommands(ctx, geom.bodyPath);
    ctx.strokeStyle = obj.stroke;
    ctx.lineWidth = sw;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }

  if (geom.accentPaths) {
    ctx.strokeStyle = obj.stroke;
    ctx.lineWidth = sw;
    for (const acc of geom.accentPaths) {
      applyPathCommands(ctx, acc);
      ctx.stroke();
    }
  }

  if (geom.foldTriangle) {
    ctx.save();
    applyPathCommands(ctx, geom.foldTriangle);
    const hdr = parseCssColor(obj.headerColor);
    if (hdr) {
      ctx.fillStyle = `rgba(${Math.round(hdr.r * 255)},${Math.round(hdr.g * 255)},${Math.round(hdr.b * 255)},0.35)`;
      ctx.fill();
    }
    ctx.strokeStyle = obj.stroke;
    ctx.lineWidth = sw * 0.85;
    ctx.stroke();
    ctx.restore();
  }

  const textColor =
    obj.textColor ?? (isDarkColor(obj.fill) ? '#F1F5F9' : '#1E293B');
  const headerTextColor =
    geom.headerBand && geom.headerBand.height >= 20
      ? isDarkColor(obj.headerColor)
        ? '#FFFFFF'
        : '#0F172A'
      : textColor;

  if (geom.headerBand && geom.headerBand.height >= 20) {
    drawWrappedText2D(ctx, {
      text: obj.title,
      x: 10,
      y: 2,
      maxWidth: Math.max(12, obj.width - 20),
      maxHeight: geom.headerBand.height - 4,
      fontFamily: 'Inter, sans-serif',
      fontSize: 13,
      fontWeight: 600,
      color: headerTextColor,
      align: 'left',
      verticalAlign: 'middle',
    });

    let cursorY = geom.headerBand.height + 8;
    if (obj.subtitle) {
      drawWrappedText2D(ctx, {
        text: obj.subtitle,
        x: 10,
        y: cursorY,
        maxWidth: Math.max(12, obj.width - 20),
        fontFamily: 'Inter, sans-serif',
        fontSize: 11,
        fontWeight: 500,
        color: textColor,
        align: 'left',
      });
      cursorY += 18;
    }
    if (obj.body) {
      drawWrappedText2D(ctx, {
        text: obj.body,
        x: 10,
        y: cursorY,
        maxWidth: Math.max(12, obj.width - 20),
        fontFamily: 'Inter, sans-serif',
        fontSize: 12,
        fontWeight: 400,
        color: textColor,
        align: 'left',
      });
    }
  } else if (geom.centerText) {
    const combined = [obj.title, obj.subtitle, obj.body]
      .filter(Boolean)
      .join('\n');
    drawWrappedText2D(ctx, {
      text: combined,
      x: geom.textInset.x,
      y: geom.textInset.y,
      maxWidth: geom.textInset.width,
      maxHeight: geom.textInset.height,
      fontFamily: 'Inter, sans-serif',
      fontSize: 13,
      fontWeight: 600,
      color: textColor,
      align: 'center',
      verticalAlign: 'middle',
    });
  } else {
    const subtleTextColor = isDarkColor(obj.fill) ? '#94A3B8' : '#525866';
    let cursorY = geom.textInset.y;
    if (obj.title) {
      drawWrappedText2D(ctx, {
        text: obj.title,
        x: geom.textInset.x,
        y: cursorY,
        maxWidth: geom.textInset.width,
        fontFamily: 'Inter, sans-serif',
        fontSize: 13,
        fontWeight: 600,
        color: textColor,
        align: 'left',
      });
      cursorY += 20;
    }
    if (obj.subtitle) {
      drawWrappedText2D(ctx, {
        text: obj.subtitle,
        x: geom.textInset.x,
        y: cursorY,
        maxWidth: geom.textInset.width,
        fontFamily: 'Inter, sans-serif',
        fontSize: 11,
        fontWeight: 500,
        color: subtleTextColor,
        align: 'left',
      });
      cursorY += 16;
    }
    if (obj.body) {
      drawWrappedText2D(ctx, {
        text: obj.body,
        x: geom.textInset.x,
        y: cursorY,
        maxWidth: geom.textInset.width,
        fontFamily: 'Inter, sans-serif',
        fontSize: 12,
        fontWeight: 400,
        color: subtleTextColor,
        align: 'left',
      });
    }
  }

  ctx.restore();
}

function drawContainer2D(
  ctx: CanvasRenderingContext2D,
  obj: ContainerObject,
): void {
  const r = obj.cornerRadius ?? 10;
  const sw = obj.strokeWidth ?? 1.5;

  ctx.save();
  applyPathCommands(ctx, buildRoundedRectPath(obj.x, obj.y, obj.width, obj.height, r));
  if (isVisibleColor(obj.fill)) {
    ctx.fillStyle = obj.fill;
    ctx.fill();
  }
  if (isVisibleColor(obj.stroke) && sw > 0) {
    ctx.strokeStyle = obj.stroke;
    ctx.lineWidth = sw;
    ctx.setLineDash(getDashArray(obj.strokeStyle, sw));
    ctx.stroke();
  }

  const headerH = 32;
  if (obj.headerColor && isVisibleColor(obj.headerColor)) {
    ctx.save();
    ctx.setLineDash([]);
    ctx.globalAlpha *= 0.16;
    ctx.fillStyle = obj.headerColor;
    applyPathCommands(
      ctx,
      buildRoundedRectPath(obj.x, obj.y, obj.width, Math.min(headerH, obj.height), r),
    );
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  const titleColor = isDarkColor(obj.fill) ? '#F1F5F9' : '#0F172A';
  if (obj.title) {
    drawWrappedText2D(ctx, {
      text: obj.title,
      x: obj.x + 12,
      y: obj.y + 6,
      maxWidth: Math.max(20, obj.width - 24),
      maxHeight: headerH - 8,
      fontFamily: 'Inter, sans-serif',
      fontSize: 13,
      fontWeight: 600,
      color: titleColor,
      align: 'left',
      verticalAlign: 'middle',
    });
  }
  if (obj.subtitle) {
    drawWrappedText2D(ctx, {
      text: obj.subtitle,
      x: obj.x + 12,
      y: obj.y + headerH + 2,
      maxWidth: Math.max(20, obj.width - 24),
      fontFamily: 'Inter, sans-serif',
      fontSize: 11,
      fontWeight: 400,
      color: titleColor,
      align: 'left',
    });
  }
}

function drawText2D(ctx: CanvasRenderingContext2D, obj: TextObject): void {
  const hasBg = isVisibleColor(obj.backgroundColor);
  const hasBorder = isVisibleColor(obj.borderColor);
  const r = obj.borderRadius ?? 4;

  if (hasBg || hasBorder) {
    ctx.save();
    applyPathCommands(ctx, buildRoundedRectPath(obj.x, obj.y, obj.width, obj.height, r));
    if (hasBg && obj.backgroundColor) {
      ctx.fillStyle = obj.backgroundColor;
      ctx.fill();
    }
    if (hasBorder && obj.borderColor) {
      ctx.strokeStyle = obj.borderColor;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
  }

  const pad = Math.max(0, obj.padding);
  drawWrappedText2D(ctx, {
    text: obj.content,
    x: obj.x + pad,
    y: obj.y + pad,
    maxWidth: Math.max(12, obj.width - pad * 2),
    maxHeight: Math.max(obj.fontSize, obj.height - pad * 2),
    fontFamily: obj.fontFamily || 'Inter, sans-serif',
    fontSize: obj.fontSize || 16,
    fontWeight: obj.fontWeight || 400,
    fontStyle: obj.fontStyle ?? 'normal',
    color: obj.color || '#0F172A',
    align: obj.align,
    verticalAlign: obj.verticalAlign ?? 'top',
    lineHeight: obj.lineHeight ?? 1.4,
  });
}

function drawImage2D(
  ctx: CanvasRenderingContext2D,
  obj: ImageObject,
  loadedImages?: ReadonlyMap<string, CanvasImageSource>,
): void {
  const img = loadedImages?.get(obj.assetId);
  const r = obj.borderRadius ?? 0;

  ctx.save();
  if (r > 0) {
    applyPathCommands(ctx, buildRoundedRectPath(obj.x, obj.y, obj.width, obj.height, r));
    ctx.clip();
  }

  if (img) {
    const crop = obj.crop;
    if (crop && crop.width > 0 && crop.height > 0) {
      const iw =
        'naturalWidth' in img
          ? (img.naturalWidth as number)
          : (img as HTMLCanvasElement).width || obj.naturalWidth || 1;
      const ih =
        'naturalHeight' in img
          ? (img.naturalHeight as number)
          : (img as HTMLCanvasElement).height || obj.naturalHeight || 1;
      ctx.drawImage(
        img,
        crop.x * iw,
        crop.y * ih,
        crop.width * iw,
        crop.height * ih,
        obj.x,
        obj.y,
        obj.width,
        obj.height,
      );
    } else {
      ctx.drawImage(img, obj.x, obj.y, obj.width, obj.height);
    }
  } else {
    // Clean neutral placeholder frame when image bitmap is unavailable in preview
    ctx.fillStyle = '#F1F5F9';
    ctx.fillRect(obj.x, obj.y, obj.width, obj.height);
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1;
    ctx.strokeRect(obj.x + 0.5, obj.y + 0.5, Math.max(0, obj.width - 1), Math.max(0, obj.height - 1));
  }
  ctx.restore();

  if (obj.borderColor && isVisibleColor(obj.borderColor) && (obj.borderWidth ?? 1) > 0) {
    ctx.save();
    applyPathCommands(ctx, buildRoundedRectPath(obj.x, obj.y, obj.width, obj.height, r));
    ctx.strokeStyle = obj.borderColor;
    ctx.lineWidth = obj.borderWidth ?? 1;
    ctx.stroke();
    ctx.restore();
  }

  if (obj.caption && obj.caption.trim()) {
    drawWrappedText2D(ctx, {
      text: obj.caption,
      x: obj.x,
      y: obj.y + obj.height + 6,
      maxWidth: Math.max(40, obj.width),
      fontFamily: 'Inter, sans-serif',
      fontSize: 12,
      fontWeight: 400,
      color: '#64748B',
      align: 'center',
    });
  }
}

/**
 * Renders a BoardDocument in world coordinates clipped to `bounds`.
 * Caller is responsible for setting up any world-to-canvas transform on `ctx`
 * before calling this function.
 */
export function renderBoardTo2DCanvas(
  ctx: CanvasRenderingContext2D,
  doc: BoardDocument,
  bounds: Bounds,
  options: RenderBoard2DOptions,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(bounds.x, bounds.y, bounds.width, bounds.height);
  ctx.clip();

  if (options.includeBackground && !options.transparentBackground) {
    drawBackground2D(ctx, doc.background, bounds, options.loadedImages);
  } else if (!options.transparentBackground) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(bounds.x, bounds.y, bounds.width, bounds.height);
  }

  const bgIsDark =
    options.includeBackground &&
    !options.transparentBackground &&
    isDarkColor(doc.background.backgroundColor);
  const pillBg =
    options.includeBackground && !options.transparentBackground
      ? doc.background.backgroundColor
      : '#FFFFFF';

  const entries = getRenderableObjects(doc, options.selectedIds);
  for (const { object, effectiveOpacity } of entries) {
    ctx.save();
    ctx.globalAlpha *= effectiveOpacity;
    if (object.type !== 'connector' && Math.abs(object.rotation) > 1e-6) {
      const cx = object.x + object.width / 2;
      const cy = object.y + object.height / 2;
      ctx.translate(cx, cy);
      ctx.rotate(object.rotation);
      ctx.translate(-cx, -cy);
    }

    switch (object.type) {
      case 'ink':
        drawInk2D(ctx, object, bgIsDark);
        break;
      case 'shape':
        drawShape2D(ctx, object);
        break;
      case 'line':
      case 'arrow':
        drawLineOrArrow2D(ctx, object, pillBg);
        break;
      case 'connector':
        drawConnector2D(ctx, object, doc.objects, pillBg);
        break;
      case 'node':
        drawDiagramNode2D(ctx, object);
        break;
      case 'container':
        drawContainer2D(ctx, object);
        break;
      case 'text':
        drawText2D(ctx, object);
        break;
      case 'image':
        drawImage2D(ctx, object, options.loadedImages);
        break;
      case 'group':
        break;
    }

    ctx.restore();
  }

  ctx.restore();
}
