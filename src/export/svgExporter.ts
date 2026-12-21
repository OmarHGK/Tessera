/**
 * True Vector Editable SVG Exporter
 *
 * Serializes a BoardDocument (or selected region) into clean, standards-compliant,
 * editable SVG preserving optional vector grid backgrounds, margin guides,
 * variable-width ink polygons, geometric shapes, lines/arrows, routed connectors,
 * structured diagram nodes & containers, wrapped text, and embedded images.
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
import type { SvgExportOptions } from '../types/export';
import { isDarkColor, isVisibleColor, parseCssColor, rgbaToHex } from './color';
import {
  buildArrowheadGeometry,
  buildDiagramNodeGeometry,
  buildInkOutlineLocalDetailed,
  buildRegularPolygonPoints,
  buildShapePathCommands,
  computeBackgroundPrimitives,
  computeConnectorRoute,
  computeLineGeometryLocal,
  formatNum,
  getDashArray,
  getRenderableObjects,
  isMonospaceFont,
  pathCommandsToSvgD,
  polygonToPathCommands,
  wrapTextLines,
} from './geometry';
import { computeExportBounds } from './pagination';
import {
  assetToDataUrl,
  resolveAssetSafely,
  type AssetResolver,
  type ResolvedAsset,
} from './types';

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function colorAttrs(
  cssColor: string | null | undefined,
  kind: 'fill' | 'stroke',
): string {
  const parsed = parseCssColor(cssColor);
  if (!parsed || parsed.a <= 0.001) {
    return `${kind}="none"`;
  }
  const hex = rgbaToHex(parsed);
  if (parsed.a < 0.999) {
    return `${kind}="${hex}" ${kind}-opacity="${formatNum(parsed.a, 3)}"`;
  }
  return `${kind}="${hex}"`;
}

function dashAttr(dash: number[]): string {
  return dash.length > 0
    ? ` stroke-dasharray="${dash.map((d) => formatNum(d)).join(' ')}"`
    : '';
}

function rotationTransform(obj: CanvasObject): string {
  if (Math.abs(obj.rotation) < 1e-6) return '';
  const deg = (obj.rotation * 180) / Math.PI;
  const cx = obj.x + obj.width / 2;
  const cy = obj.y + obj.height / 2;
  return ` transform="rotate(${formatNum(deg, 3)} ${formatNum(cx)} ${formatNum(cy)})"`;
}

function renderWrappedSvgText(params: {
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
}): string {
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

  if (!text.trim()) return '';

  const isMono = isMonospaceFont(fontFamily);
  const lines = wrapTextLines(text, maxWidth, fontSize, undefined, isMono);
  const linePx = fontSize * lineHeight;
  const blockH = lines.length * linePx;

  let startY = y + fontSize * 0.85;
  if (maxHeight !== undefined) {
    if (verticalAlign === 'middle') {
      startY = y + (maxHeight - blockH) / 2 + fontSize * 0.85;
    } else if (verticalAlign === 'bottom') {
      startY = y + maxHeight - blockH + fontSize * 0.85;
    }
  }

  let anchorX = x;
  let textAnchor = 'start';
  if (align === 'center') {
    anchorX = x + maxWidth / 2;
    textAnchor = 'middle';
  } else if (align === 'right') {
    anchorX = x + maxWidth;
    textAnchor = 'end';
  }

  const tspans = lines
    .map(
      (line, idx) =>
        `<tspan x="${formatNum(anchorX)}" y="${formatNum(startY + idx * linePx)}">${escapeXml(line || ' ')}</tspan>`,
    )
    .join('');

  const styleAttr = fontStyle === 'italic' ? ' font-style="italic"' : '';
  return `<text font-family="${escapeXml(fontFamily)}" font-size="${formatNum(fontSize)}" font-weight="${fontWeight}"${styleAttr} ${colorAttrs(color, 'fill')} text-anchor="${textAnchor}">${tspans}</text>`;
}

function renderObjectLabel(
  label: ObjectLabel | undefined,
  center: Point,
  maxWidth: number,
  bgFill?: string,
): string {
  if (!label || !label.text.trim()) return '';
  const fontSize = label.fontSize ?? 13;
  const fontFamily = label.fontFamily ?? 'Inter, sans-serif';
  const fontWeight = label.fontWeight ?? 500;
  const color = label.color ?? '#1E293B';
  const lines = wrapTextLines(label.text, maxWidth, fontSize, undefined, isMonospaceFont(fontFamily));
  const linePx = fontSize * 1.3;
  const totalH = lines.length * linePx;
  const approxW = Math.min(
    maxWidth,
    Math.max(...lines.map((l) => l.length * fontSize * 0.56)) + 16,
  );

  const parts: string[] = [];
  if (bgFill && isVisibleColor(bgFill)) {
    parts.push(
      `<rect x="${formatNum(center.x - approxW / 2)}" y="${formatNum(center.y - totalH / 2 - 3)}" width="${formatNum(approxW)}" height="${formatNum(totalH + 6)}" rx="4" ${colorAttrs(bgFill, 'fill')} fill-opacity="0.92" />`,
    );
  }
  parts.push(
    renderWrappedSvgText({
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
    }),
  );
  return parts.join('');
}

function renderArrowheadSvg(
  tip: Point,
  angleRad: number,
  style: ArrowObject['endArrowhead'],
  stroke: string,
  strokeWidth: number,
): string {
  const geom = buildArrowheadGeometry(tip, angleRad, style, strokeWidth);
  if (!geom) return '';
  const d = pathCommandsToSvgD(geom.commands);
  const fillPart = geom.filled ? colorAttrs(stroke, 'fill') : 'fill="none"';
  const strokePart = geom.stroked
    ? `${colorAttrs(stroke, 'stroke')} stroke-width="${formatNum(strokeWidth)}" stroke-linecap="round" stroke-linejoin="round"`
    : 'stroke="none"';
  return `<path d="${d}" ${fillPart} ${strokePart} />`;
}

function renderInkSvg(obj: InkObject, bgIsDark: boolean): string {
  const { polygon: localPoly, meanSampleOpacity } = buildInkOutlineLocalDetailed(obj);
  if (localPoly.length === 0) return '';
  const worldPoly = localPoly.map((pt) => ({ x: obj.x + pt.x, y: obj.y + pt.y }));
  const d = pathCommandsToSvgD(polygonToPathCommands(worldPoly, true));
  const isHighlighter = obj.toolPreset === 'highlighter';
  const useMultiply =
    (obj.blendMode === 'multiply' || isHighlighter) &&
    obj.blendMode !== 'normal' &&
    !bgIsDark;
  const blendAttr = useMultiply ? ' style="mix-blend-mode:multiply"' : '';
  const extraOpacity =
    !isHighlighter && obj.toolPreset !== 'marker' && meanSampleOpacity < 0.999
      ? ` opacity="${formatNum(meanSampleOpacity, 3)}"`
      : '';
  return `<path d="${d}" ${colorAttrs(obj.color, 'fill')} stroke="none"${extraOpacity}${blendAttr} />`;
}

function renderShapeSvg(obj: ShapeObject): string {
  const dash = getDashArray(obj.strokeStyle, obj.strokeWidth);
  const commonStyle = `${colorAttrs(obj.fill, 'fill')} ${colorAttrs(obj.stroke, 'stroke')} stroke-width="${formatNum(obj.strokeWidth)}"${dashAttr(dash)} stroke-linejoin="round" stroke-linecap="round"`;
  const parts: string[] = [];

  switch (obj.shapeKind) {
    case 'rectangle':
      parts.push(
        `<rect x="${formatNum(obj.x)}" y="${formatNum(obj.y)}" width="${formatNum(obj.width)}" height="${formatNum(obj.height)}" ${commonStyle} />`,
      );
      break;
    case 'rounded-rectangle': {
      const r = Math.max(0, Math.min(obj.cornerRadius > 0 ? obj.cornerRadius : 10, obj.width / 2, obj.height / 2));
      parts.push(
        `<rect x="${formatNum(obj.x)}" y="${formatNum(obj.y)}" width="${formatNum(obj.width)}" height="${formatNum(obj.height)}" rx="${formatNum(r)}" ry="${formatNum(r)}" ${commonStyle} />`,
      );
      break;
    }
    case 'circle': {
      const r = Math.min(obj.width, obj.height) / 2;
      parts.push(
        `<circle cx="${formatNum(obj.x + obj.width / 2)}" cy="${formatNum(obj.y + obj.height / 2)}" r="${formatNum(r)}" ${commonStyle} />`,
      );
      break;
    }
    case 'ellipse':
      parts.push(
        `<ellipse cx="${formatNum(obj.x + obj.width / 2)}" cy="${formatNum(obj.y + obj.height / 2)}" rx="${formatNum(obj.width / 2)}" ry="${formatNum(obj.height / 2)}" ${commonStyle} />`,
      );
      break;
    case 'diamond': {
      const pts = [
        `${formatNum(obj.x + obj.width / 2)},${formatNum(obj.y)}`,
        `${formatNum(obj.x + obj.width)},${formatNum(obj.y + obj.height / 2)}`,
        `${formatNum(obj.x + obj.width / 2)},${formatNum(obj.y + obj.height)}`,
        `${formatNum(obj.x)},${formatNum(obj.y + obj.height / 2)}`,
      ].join(' ');
      parts.push(`<polygon points="${pts}" ${commonStyle} />`);
      break;
    }
    case 'triangle': {
      const pts = [
        `${formatNum(obj.x + obj.width / 2)},${formatNum(obj.y)}`,
        `${formatNum(obj.x + obj.width)},${formatNum(obj.y + obj.height)}`,
        `${formatNum(obj.x)},${formatNum(obj.y + obj.height)}`,
      ].join(' ');
      parts.push(`<polygon points="${pts}" ${commonStyle} />`);
      break;
    }
    case 'polygon': {
      const localPts = buildRegularPolygonPoints(
        obj.width,
        obj.height,
        obj.polygonSides ?? 6,
      );
      const pts = localPts
        .map((p) => `${formatNum(obj.x + p.x)},${formatNum(obj.y + p.y)}`)
        .join(' ');
      parts.push(`<polygon points="${pts}" ${commonStyle} />`);
      break;
    }
    default: {
      const cmds = buildShapePathCommands(obj);
      const d = pathCommandsToSvgD(cmds);
      parts.push(
        `<path d="${d}" transform="translate(${formatNum(obj.x)} ${formatNum(obj.y)})" ${commonStyle} />`,
      );
      break;
    }
  }

  if (obj.label && obj.label.text.trim()) {
    parts.push(
      renderObjectLabel(
        obj.label,
        { x: obj.x + obj.width / 2, y: obj.y + obj.height / 2 },
        Math.max(24, obj.width - 16),
      ),
    );
  }

  return parts.join('');
}

function renderLineOrArrowSvg(
  obj: LineObject | ArrowObject,
  boardBgColor: string,
): string {
  const route = computeLineGeometryLocal(obj);
  const dash = getDashArray(obj.strokeStyle, obj.strokeWidth);
  const strokeStyle = `fill="none" ${colorAttrs(obj.stroke, 'stroke')} stroke-width="${formatNum(obj.strokeWidth)}"${dashAttr(dash)} stroke-linecap="round" stroke-linejoin="round"`;
  const parts: string[] = [];

  const sx = obj.x + route.startPoint.x;
  const sy = obj.y + route.startPoint.y;
  const ex = obj.x + route.endPoint.x;
  const ey = obj.y + route.endPoint.y;

  if (obj.controlPoint) {
    const cx = obj.x + obj.controlPoint.x;
    const cy = obj.y + obj.controlPoint.y;
    parts.push(
      `<path d="M${formatNum(sx)} ${formatNum(sy)} Q${formatNum(cx)} ${formatNum(cy)} ${formatNum(ex)} ${formatNum(ey)}" ${strokeStyle} />`,
    );
  } else {
    parts.push(
      `<line x1="${formatNum(sx)}" y1="${formatNum(sy)}" x2="${formatNum(ex)}" y2="${formatNum(ey)}" ${strokeStyle} />`,
    );
  }

  const startHead = renderArrowheadSvg(
    { x: sx, y: sy },
    route.startAngle,
    obj.startArrowhead,
    obj.stroke,
    obj.strokeWidth,
  );
  if (startHead) parts.push(startHead);

  const endHead = renderArrowheadSvg(
    { x: ex, y: ey },
    route.endAngle,
    obj.endArrowhead,
    obj.stroke,
    obj.strokeWidth,
  );
  if (endHead) parts.push(endHead);

  if (obj.label && obj.label.text.trim()) {
    parts.push(
      renderObjectLabel(
        obj.label,
        { x: obj.x + route.midPoint.x, y: obj.y + route.midPoint.y },
        180,
        boardBgColor,
      ),
    );
  }

  return parts.join('');
}

function renderConnectorSvg(
  obj: ConnectorObject,
  allObjects: Record<string, CanvasObject>,
  boardBgColor: string,
): string {
  const route = computeConnectorRoute(obj, allObjects);
  const dash = getDashArray(obj.strokeStyle, obj.strokeWidth);
  const d = pathCommandsToSvgD(route.commands);
  const parts: string[] = [
    `<path d="${d}" fill="none" ${colorAttrs(obj.stroke, 'stroke')} stroke-width="${formatNum(obj.strokeWidth)}"${dashAttr(dash)} stroke-linecap="round" stroke-linejoin="round" />`,
  ];

  const startHead = renderArrowheadSvg(
    route.startPoint,
    route.startAngle,
    obj.startArrow,
    obj.stroke,
    obj.strokeWidth,
  );
  if (startHead) parts.push(startHead);

  const endHead = renderArrowheadSvg(
    route.endPoint,
    route.endAngle,
    obj.endArrow,
    obj.stroke,
    obj.strokeWidth,
  );
  if (endHead) parts.push(endHead);

  if (obj.label && obj.label.text.trim()) {
    parts.push(
      renderObjectLabel(obj.label, route.midPoint, 200, boardBgColor),
    );
  }

  return parts.join('');
}

function renderDiagramNodeSvg(
  obj: DiagramNodeObject,
  defs: string[],
  clipCounter: { next: number },
): string {
  const geom = buildDiagramNodeGeometry(obj);
  const strokeWidth = obj.strokeWidth ?? 1.5;
  const bodyD = pathCommandsToSvgD(geom.bodyPath);
  const parts: string[] = [];

  parts.push(
    `<g data-node-kind="${escapeXml(obj.nodeKind)}" transform="translate(${formatNum(obj.x)} ${formatNum(obj.y)})">`,
  );

  // Body fill & stroke
  parts.push(
    `<path d="${bodyD}" ${colorAttrs(obj.fill, 'fill')} ${colorAttrs(obj.stroke, 'stroke')} stroke-width="${formatNum(strokeWidth)}" stroke-linejoin="round" />`,
  );

  // Clipped header band
  if (geom.headerBand && isVisibleColor(obj.headerColor)) {
    const clipId = `node-clip-${++clipCounter.next}`;
    defs.push(`<clipPath id="${clipId}"><path d="${bodyD}" /></clipPath>`);
    parts.push(
      `<rect x="${formatNum(geom.headerBand.x)}" y="${formatNum(geom.headerBand.y)}" width="${formatNum(geom.headerBand.width)}" height="${formatNum(geom.headerBand.height)}" ${colorAttrs(obj.headerColor, 'fill')} clip-path="url(#${clipId})" />`,
    );
    // Re-stroke body outline cleanly over header band edge
    parts.push(
      `<path d="${bodyD}" fill="none" ${colorAttrs(obj.stroke, 'stroke')} stroke-width="${formatNum(strokeWidth)}" stroke-linejoin="round" />`,
    );
  }

  if (geom.accentPaths) {
    for (const acc of geom.accentPaths) {
      parts.push(
        `<path d="${pathCommandsToSvgD(acc)}" fill="none" ${colorAttrs(obj.stroke, 'stroke')} stroke-width="${formatNum(strokeWidth)}" />`,
      );
    }
  }

  if (geom.foldTriangle) {
    parts.push(
      `<path d="${pathCommandsToSvgD(geom.foldTriangle)}" ${colorAttrs(obj.headerColor, 'fill')} fill-opacity="0.35" ${colorAttrs(obj.stroke, 'stroke')} stroke-width="${formatNum(strokeWidth * 0.85)}" stroke-linejoin="round" />`,
    );
  }

  const textColor = obj.textColor ?? (isDarkColor(obj.fill) ? '#F1F5F9' : '#1E293B');
  const headerTextColor =
    geom.headerBand && geom.headerBand.height >= 20
      ? isDarkColor(obj.headerColor)
        ? '#FFFFFF'
        : '#0F172A'
      : textColor;

  if (geom.headerBand && geom.headerBand.height >= 20) {
    // Title sits inside header band
    parts.push(
      renderWrappedSvgText({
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
      }),
    );

    let cursorY = geom.headerBand.height + 8;
    if (obj.subtitle) {
      parts.push(
        renderWrappedSvgText({
          text: obj.subtitle,
          x: 10,
          y: cursorY,
          maxWidth: Math.max(12, obj.width - 20),
          fontFamily: 'Inter, sans-serif',
          fontSize: 11,
          fontWeight: 500,
          color: textColor,
          align: 'left',
        }),
      );
      cursorY += 18;
    }
    if (obj.body) {
      parts.push(
        renderWrappedSvgText({
          text: obj.body,
          x: 10,
          y: cursorY,
          maxWidth: Math.max(12, obj.width - 20),
          fontFamily: 'Inter, sans-serif',
          fontSize: 12,
          fontWeight: 400,
          color: textColor,
          align: 'left',
        }),
      );
    }
  } else {
    const combined = [obj.title, obj.subtitle, obj.body].filter(Boolean).join('\n');
    parts.push(
      renderWrappedSvgText({
        text: combined,
        x: geom.textInset.x,
        y: geom.textInset.y,
        maxWidth: geom.textInset.width,
        maxHeight: geom.textInset.height,
        fontFamily: 'Inter, sans-serif',
        fontSize: 13,
        fontWeight: 600,
        color: textColor,
        align: geom.centerText ? 'center' : 'left',
        verticalAlign: geom.centerText ? 'middle' : 'top',
      }),
    );
  }

  parts.push('</g>');
  return parts.join('');
}

function renderContainerSvg(obj: ContainerObject): string {
  const r = obj.cornerRadius ?? 10;
  const sw = obj.strokeWidth ?? 1.5;
  const dash = getDashArray(obj.strokeStyle, sw);
  const parts: string[] = [];

  parts.push(
    `<rect x="${formatNum(obj.x)}" y="${formatNum(obj.y)}" width="${formatNum(obj.width)}" height="${formatNum(obj.height)}" rx="${formatNum(r)}" ry="${formatNum(r)}" ${colorAttrs(obj.fill, 'fill')} ${colorAttrs(obj.stroke, 'stroke')} stroke-width="${formatNum(sw)}"${dashAttr(dash)} />`,
  );

  const headerH = 32;
  if (obj.headerColor && isVisibleColor(obj.headerColor)) {
    parts.push(
      `<rect x="${formatNum(obj.x)}" y="${formatNum(obj.y)}" width="${formatNum(obj.width)}" height="${formatNum(Math.min(headerH, obj.height))}" rx="${formatNum(r)}" ry="${formatNum(r)}" ${colorAttrs(obj.headerColor, 'fill')} fill-opacity="0.16" />`,
    );
  }

  const titleColor = isDarkColor(obj.fill) ? '#F1F5F9' : '#0F172A';
  if (obj.title) {
    parts.push(
      renderWrappedSvgText({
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
      }),
    );
  }
  if (obj.subtitle) {
    parts.push(
      renderWrappedSvgText({
        text: obj.subtitle,
        x: obj.x + 12,
        y: obj.y + headerH + 2,
        maxWidth: Math.max(20, obj.width - 24),
        fontFamily: 'Inter, sans-serif',
        fontSize: 11,
        fontWeight: 400,
        color: titleColor,
        align: 'left',
      }),
    );
  }

  return parts.join('');
}

function renderTextSvg(obj: TextObject): string {
  const parts: string[] = [];
  const hasBg = isVisibleColor(obj.backgroundColor);
  const hasBorder = isVisibleColor(obj.borderColor);
  const r = obj.borderRadius ?? 4;

  if (hasBg || hasBorder) {
    parts.push(
      `<rect x="${formatNum(obj.x)}" y="${formatNum(obj.y)}" width="${formatNum(obj.width)}" height="${formatNum(obj.height)}" rx="${formatNum(r)}" ry="${formatNum(r)}" ${hasBg ? colorAttrs(obj.backgroundColor, 'fill') : 'fill="none"'} ${hasBorder ? `${colorAttrs(obj.borderColor, 'stroke')} stroke-width="1"` : 'stroke="none"'} />`,
    );
  }

  const pad = Math.max(0, obj.padding);
  parts.push(
    renderWrappedSvgText({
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
    }),
  );

  return parts.join('');
}

function renderImageSvg(
  obj: ImageObject,
  embedImages: boolean,
  asset: ResolvedAsset | null,
  defs: string[],
  clipCounter: { next: number },
): string {
  const parts: string[] = [];
  const href =
    embedImages && asset
      ? assetToDataUrl(asset)
      : `tessera-asset://${encodeURIComponent(obj.assetId)}`;

  const r = obj.borderRadius ?? 0;
  let clipAttr = '';
  if (r > 0) {
    const clipId = `img-clip-${++clipCounter.next}`;
    defs.push(
      `<clipPath id="${clipId}"><rect x="${formatNum(obj.x)}" y="${formatNum(obj.y)}" width="${formatNum(obj.width)}" height="${formatNum(obj.height)}" rx="${formatNum(r)}" ry="${formatNum(r)}" /></clipPath>`,
    );
    clipAttr = ` clip-path="url(#${clipId})"`;
  }

  parts.push(
    `<image x="${formatNum(obj.x)}" y="${formatNum(obj.y)}" width="${formatNum(obj.width)}" height="${formatNum(obj.height)}" href="${escapeXml(href)}" preserveAspectRatio="none"${clipAttr} />`,
  );

  if (obj.borderColor && isVisibleColor(obj.borderColor) && (obj.borderWidth ?? 1) > 0) {
    parts.push(
      `<rect x="${formatNum(obj.x)}" y="${formatNum(obj.y)}" width="${formatNum(obj.width)}" height="${formatNum(obj.height)}" rx="${formatNum(r)}" ry="${formatNum(r)}" fill="none" ${colorAttrs(obj.borderColor, 'stroke')} stroke-width="${formatNum(obj.borderWidth ?? 1)}" />`,
    );
  }

  if (obj.caption && obj.caption.trim()) {
    parts.push(
      renderWrappedSvgText({
        text: obj.caption,
        x: obj.x,
        y: obj.y + obj.height + 6,
        maxWidth: Math.max(40, obj.width),
        fontFamily: 'Inter, sans-serif',
        fontSize: 12,
        fontWeight: 400,
        color: '#64748B',
        align: 'center',
      }),
    );
  }

  return parts.join('');
}

function renderBackgroundSvg(
  bg: BoardBackground,
  bounds: Bounds,
  bgAsset: ResolvedAsset | null,
  embedImages: boolean,
  defs: string[],
): string {
  const parts: string[] = [];
  parts.push(`<g id="board-background" clip-path="url(#tessera-export-clip)">`);
  parts.push(
    `<rect x="${formatNum(bounds.x)}" y="${formatNum(bounds.y)}" width="${formatNum(bounds.width)}" height="${formatNum(bounds.height)}" ${colorAttrs(bg.backgroundColor, 'fill')} />`,
  );

  if (bg.backgroundImageAssetId && (bgAsset || !embedImages)) {
    const href =
      embedImages && bgAsset
        ? assetToDataUrl(bgAsset)
        : `tessera-asset://${encodeURIComponent(bg.backgroundImageAssetId)}`;
    const opacity = bg.backgroundImageOpacity ?? 1;
    const mode = bg.backgroundImageMode ?? 'cover';
    if (mode === 'tile') {
      defs.push(
        `<pattern id="tessera-bg-tile" patternUnits="userSpaceOnUse" width="512" height="512"><image href="${escapeXml(href)}" width="512" height="512" preserveAspectRatio="xMidYMid slice" /></pattern>`,
      );
      parts.push(
        `<rect x="${formatNum(bounds.x)}" y="${formatNum(bounds.y)}" width="${formatNum(bounds.width)}" height="${formatNum(bounds.height)}" fill="url(#tessera-bg-tile)" opacity="${formatNum(opacity, 3)}" />`,
      );
    } else {
      const ratio =
        mode === 'contain'
          ? 'xMidYMid meet'
          : mode === 'center'
            ? 'xMidYMid meet'
            : 'xMidYMid slice';
      parts.push(
        `<image x="${formatNum(bounds.x)}" y="${formatNum(bounds.y)}" width="${formatNum(bounds.width)}" height="${formatNum(bounds.height)}" href="${escapeXml(href)}" preserveAspectRatio="${ratio}" opacity="${formatNum(opacity, 3)}" />`,
      );
    }
  }

  const prims = computeBackgroundPrimitives(bg, bounds);
  if (prims.lines.length > 0 || prims.dots.length > 0 || prims.paths.length > 0) {
    parts.push(`<g class="tessera-grid" data-background-type="${escapeXml(bg.type)}">`);
    for (const line of prims.lines) {
      parts.push(
        `<line x1="${formatNum(line.x1)}" y1="${formatNum(line.y1)}" x2="${formatNum(line.x2)}" y2="${formatNum(line.y2)}" ${colorAttrs(line.color, 'stroke')} stroke-opacity="${formatNum(line.opacity, 3)}" stroke-width="${formatNum(line.width)}" />`,
      );
    }
    for (const dot of prims.dots) {
      parts.push(
        `<circle cx="${formatNum(dot.cx)}" cy="${formatNum(dot.cy)}" r="${formatNum(dot.r)}" ${colorAttrs(dot.color, 'fill')} fill-opacity="${formatNum(dot.opacity, 3)}" />`,
      );
    }
    for (const path of prims.paths) {
      parts.push(
        `<path d="${pathCommandsToSvgD(path.commands)}" fill="none" ${colorAttrs(path.color, 'stroke')} stroke-opacity="${formatNum(path.opacity, 3)}" stroke-width="${formatNum(path.width)}" />`,
      );
    }
    parts.push('</g>');
  }

  parts.push('</g>');
  return parts.join('');
}

/**
 * Exports a BoardDocument (or selected region) to a clean, standards-compliant,
 * editable vector SVG string.
 */
export async function exportBoardToSvg(
  doc: BoardDocument,
  options: SvgExportOptions,
  selectedIds?: string[],
  assetResolver?: AssetResolver,
): Promise<string> {
  const effectiveSelectedIds = selectedIds ?? options.selectedObjectIds;
  const hasExplicitBounds = Boolean(
    options.customBounds &&
      (options.scope === 'selected-region' || options.scope === 'viewport') &&
      options.customBounds.width > 0 &&
      options.customBounds.height > 0,
  );

  const bounds = computeExportBounds(
    doc,
    options.scope,
    effectiveSelectedIds,
    hasExplicitBounds ? 0 : options.paddingPx ?? 24,
    options.customBounds,
  );

  const filterIds =
    options.scope === 'selected-region' &&
    effectiveSelectedIds &&
    effectiveSelectedIds.length > 0 &&
    !hasExplicitBounds
      ? effectiveSelectedIds
      : undefined;

  const entries = getRenderableObjects(doc, filterIds);

  // Pre-resolve referenced image assets in parallel
  const assetIds = new Set<string>();
  if (options.includeBackground && doc.background.backgroundImageAssetId) {
    assetIds.add(doc.background.backgroundImageAssetId);
  }
  for (const { object } of entries) {
    if (object.type === 'image') {
      assetIds.add(object.assetId);
    }
  }

  const assetMap = new Map<string, ResolvedAsset | null>();
  if (options.embedImages && assetIds.size > 0) {
    await Promise.all(
      Array.from(assetIds).map(async (id) => {
        const resolved = await resolveAssetSafely(id, assetResolver);
        assetMap.set(id, resolved);
      }),
    );
  }

  const defs: string[] = [
    `<clipPath id="tessera-export-clip"><rect x="${formatNum(bounds.x)}" y="${formatNum(bounds.y)}" width="${formatNum(bounds.width)}" height="${formatNum(bounds.height)}" /></clipPath>`,
  ];
  const clipCounter = { next: 0 };
  const bgIsDark = options.includeBackground && isDarkColor(doc.background.backgroundColor);
  const labelPillColor = options.includeBackground
    ? doc.background.backgroundColor
    : '#FFFFFF';

  const bodyParts: string[] = [];

  if (options.includeBackground) {
    const bgAsset = doc.background.backgroundImageAssetId
      ? (assetMap.get(doc.background.backgroundImageAssetId) ?? null)
      : null;
    bodyParts.push(
      renderBackgroundSvg(
        doc.background,
        bounds,
        bgAsset,
        options.embedImages,
        defs,
      ),
    );
  }

  bodyParts.push('<g id="board-objects" clip-path="url(#tessera-export-clip)">');

  for (const { object, effectiveOpacity } of entries) {
    let inner = '';
    switch (object.type) {
      case 'ink':
        inner = renderInkSvg(object, bgIsDark);
        break;
      case 'shape':
        inner = renderShapeSvg(object);
        break;
      case 'line':
      case 'arrow':
        inner = renderLineOrArrowSvg(object, labelPillColor);
        break;
      case 'connector':
        inner = renderConnectorSvg(object, doc.objects, labelPillColor);
        break;
      case 'node':
        inner = renderDiagramNodeSvg(object, defs, clipCounter);
        break;
      case 'container':
        inner = renderContainerSvg(object);
        break;
      case 'text':
        inner = renderTextSvg(object);
        break;
      case 'image':
        inner = renderImageSvg(
          object,
          options.embedImages,
          assetMap.get(object.assetId) ?? null,
          defs,
          clipCounter,
        );
        break;
      case 'group':
        break;
    }

    if (!inner) continue;
    const opAttr =
      effectiveOpacity < 0.999
        ? ` opacity="${formatNum(effectiveOpacity, 3)}"`
        : '';
    const rotAttr = object.type === 'connector' ? '' : rotationTransform(object);
    bodyParts.push(
      `<g data-object-id="${escapeXml(object.id)}" data-object-type="${escapeXml(object.type)}"${opAttr}${rotAttr}>${inner}</g>`,
    );
  }

  bodyParts.push('</g>');

  const nl = options.prettyPrint ? '\n' : '';
  const indent = options.prettyPrint ? '  ' : '';

  const svg = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${formatNum(bounds.width)}" height="${formatNum(bounds.height)}" viewBox="${formatNum(bounds.x)} ${formatNum(bounds.y)} ${formatNum(bounds.width)} ${formatNum(bounds.height)}">`,
    `${indent}<title>${escapeXml(doc.title || 'Tessera Board')}</title>`,
    `${indent}<defs>${defs.join(nl)}</defs>`,
    `${indent}${bodyParts.join(nl + indent)}`,
    `</svg>`,
  ].join(nl);

  return svg;
}
