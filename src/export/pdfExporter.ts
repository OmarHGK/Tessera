/**
 * True Vector PDF Exporter & Live Pagination Preview Renderer
 *
 * Powered by `pdf-lib` + `@pdf-lib/fontkit` with locally bundled `.woff` fonts.
 * Preserves vector fidelity for ink stroke polygons, shapes, lines, arrows,
 * routed connectors, diagram nodes, containers, real selectable PDF text,
 * embedded PNG/JPEG images, and vector background grids/margins.
 * Supports both `'fit-to-page'` and `'tile-pages'` across multiple pages with
 * exact clip rects and transformation matrices so tiled pages never bleed into
 * page margins.
 */

import {
  LineCapStyle,
  LineJoinStyle,
  PDFDocument,
  PDFName,
  appendBezierCurve,
  clip,
  closePath,
  concatTransformationMatrix,
  endPath,
  fill,
  fillAndStroke,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  restoreDashPattern,
  rgb,
  setDashPattern,
  setFillingRgbColor,
  setGraphicsState,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingRgbColor,
  stroke,
  type PDFImage,
  type PDFOperator,
  type PDFPage,
} from 'pdf-lib';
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
import type { PdfExportOptions, PdfPreviewInfo } from '../types/export';
import { renderBoardTo2DCanvas } from './canvasRenderer';
import {
  isDarkColor,
  isVisibleColor,
  parseCssColor,
  type RgbaColor,
} from './color';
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
  polygonToPathCommands,
  wrapTextLines,
  type PathCommand,
} from './geometry';
import { MM_TO_PT, computePdfPreviewInfo } from './pagination';
import {
  embedTesseraFonts,
  sanitizeTextForPdfFont,
  selectPdfFont,
  type PdfFontSet,
} from './pdfFonts';
import {
  assetToDataUrl,
  resolveAssetSafely,
  type AssetResolver,
  type ResolvedAsset,
} from './types';

// ---------------------------------------------------------------------------
// PDF Graphics State (Opacity & Blend Mode) Cache per Page
// ---------------------------------------------------------------------------

type PdfBlendMode = 'Normal' | 'Multiply' | 'Screen';

class PageGraphicsStatePool {
  private readonly map = new Map<string, PDFName>();
  private counter = 0;

  constructor(
    private readonly pdfDoc: PDFDocument,
    private readonly page: PDFPage,
  ) {}

  getStateName(
    fillAlpha: number,
    strokeAlpha: number,
    blendMode: PdfBlendMode = 'Normal',
  ): PDFName | null {
    const ca = Math.max(0, Math.min(1, Number(fillAlpha.toFixed(3))));
    const CA = Math.max(0, Math.min(1, Number(strokeAlpha.toFixed(3))));
    if (ca >= 0.999 && CA >= 0.999 && blendMode === 'Normal') {
      return null;
    }
    const key = `${ca}:${CA}:${blendMode}`;
    const existing = this.map.get(key);
    if (existing) return existing;

    const gsRef = this.pdfDoc.context.register(
      this.pdfDoc.context.obj(
        blendMode !== 'Normal'
          ? {
              Type: PDFName.of('ExtGState'),
              ca,
              CA,
              BM: PDFName.of(blendMode),
            }
          : {
              Type: PDFName.of('ExtGState'),
              ca,
              CA,
            },
      ),
    );
    const name = PDFName.of(`TGS${++this.counter}`);
    this.page.node.setExtGState(name, gsRef);
    this.map.set(key, name);
    return name;
  }
}

// ---------------------------------------------------------------------------
// Path IR -> PDF Operators
// ---------------------------------------------------------------------------

function pathCommandsToPdfOperators(
  commands: readonly PathCommand[],
  offsetX = 0,
  offsetY = 0,
): PDFOperator[] {
  const ops: PDFOperator[] = [];
  let curX = 0;
  let curY = 0;

  for (const cmd of commands) {
    switch (cmd.type) {
      case 'M': {
        curX = cmd.x + offsetX;
        curY = cmd.y + offsetY;
        ops.push(moveTo(curX, curY));
        break;
      }
      case 'L': {
        curX = cmd.x + offsetX;
        curY = cmd.y + offsetY;
        ops.push(lineTo(curX, curY));
        break;
      }
      case 'C': {
        const x = cmd.x + offsetX;
        const y = cmd.y + offsetY;
        ops.push(
          appendBezierCurve(
            cmd.cp1x + offsetX,
            cmd.cp1y + offsetY,
            cmd.cp2x + offsetX,
            cmd.cp2y + offsetY,
            x,
            y,
          ),
        );
        curX = x;
        curY = y;
        break;
      }
      case 'Q': {
        // Exact quadratic-to-cubic Bezier degree elevation
        const cpx = cmd.cpx + offsetX;
        const cpy = cmd.cpy + offsetY;
        const x = cmd.x + offsetX;
        const y = cmd.y + offsetY;
        const cp1x = curX + (2 / 3) * (cpx - curX);
        const cp1y = curY + (2 / 3) * (cpy - curY);
        const cp2x = x + (2 / 3) * (cpx - x);
        const cp2y = y + (2 / 3) * (cpy - y);
        ops.push(appendBezierCurve(cp1x, cp1y, cp2x, cp2y, x, y));
        curX = x;
        curY = y;
        break;
      }
      case 'Z': {
        ops.push(closePath());
        break;
      }
    }
  }
  return ops;
}

function paintPathPdf(
  page: PDFPage,
  gsPool: PageGraphicsStatePool,
  commands: readonly PathCommand[],
  opts: {
    fillColor?: RgbaColor | null;
    strokeColor?: RgbaColor | null;
    strokeWidth?: number;
    dash?: number[];
    opacity?: number;
    blendMode?: PdfBlendMode;
    offsetX?: number;
    offsetY?: number;
  },
): void {
  if (commands.length === 0) return;
  const baseOpacity = opts.opacity ?? 1;
  const hasFill = Boolean(opts.fillColor && opts.fillColor.a * baseOpacity > 0.001);
  const hasStroke = Boolean(
    opts.strokeColor &&
      opts.strokeColor.a * baseOpacity > 0.001 &&
      (opts.strokeWidth ?? 0) > 0,
  );
  if (!hasFill && !hasStroke) return;

  const ops: PDFOperator[] = [pushGraphicsState()];
  const fillAlpha = hasFill ? opts.fillColor!.a * baseOpacity : 1;
  const strokeAlpha = hasStroke ? opts.strokeColor!.a * baseOpacity : 1;
  const gsName = gsPool.getStateName(
    fillAlpha,
    strokeAlpha,
    opts.blendMode ?? 'Normal',
  );
  if (gsName) {
    ops.push(setGraphicsState(gsName));
  }

  if (hasFill) {
    const fc = opts.fillColor!;
    ops.push(setFillingRgbColor(fc.r, fc.g, fc.b));
  }
  if (hasStroke) {
    const sc = opts.strokeColor!;
    ops.push(setStrokingRgbColor(sc.r, sc.g, sc.b));
    ops.push(setLineWidth(opts.strokeWidth!));
    ops.push(setLineCap(LineCapStyle.Round));
    ops.push(setLineJoin(LineJoinStyle.Round));
    if (opts.dash && opts.dash.length > 0) {
      ops.push(setDashPattern(opts.dash, 0));
    } else {
      ops.push(restoreDashPattern());
    }
  }

  ops.push(...pathCommandsToPdfOperators(commands, opts.offsetX ?? 0, opts.offsetY ?? 0));

  if (hasFill && hasStroke) {
    ops.push(fillAndStroke());
  } else if (hasFill) {
    ops.push(fill());
  } else {
    ops.push(stroke());
  }

  ops.push(popGraphicsState());
  page.pushOperators(...ops);
}

// ---------------------------------------------------------------------------
// Real Selectable PDF Text Helper (under World Y-Down CTM)
// ---------------------------------------------------------------------------

function drawWrappedTextPdf(
  page: PDFPage,
  fonts: PdfFontSet,
  params: {
    text: string;
    x: number;
    y: number;
    maxWidth: number;
    maxHeight?: number;
    fontFamily?: string;
    fontSize: number;
    fontWeight?: number;
    fontStyle?: 'normal' | 'italic';
    color: string;
    align: 'left' | 'center' | 'right';
    verticalAlign?: 'top' | 'middle' | 'bottom';
    lineHeight?: number;
    opacity?: number;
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
    fontWeight = 400,
    fontStyle = 'normal',
    color,
    align,
    verticalAlign = 'top',
    lineHeight = 1.35,
    opacity = 1,
  } = params;
  if (!text.trim()) return;

  const parsedColor = parseCssColor(color);
  if (!parsedColor || parsedColor.a * opacity <= 0.001) return;

  const font = selectPdfFont(fonts, fontFamily, fontWeight, fontStyle);
  const safeText = sanitizeTextForPdfFont(text, font);
  const isMono = isMonospaceFont(fontFamily);

  const lines = wrapTextLines(
    safeText,
    maxWidth,
    fontSize,
    (str) => {
      try {
        return font.widthOfTextAtSize(sanitizeTextForPdfFont(str, font), fontSize);
      } catch {
        return str.length * fontSize * 0.55;
      }
    },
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

  const finalOpacity = Math.max(0, Math.min(1, parsedColor.a * opacity));
  const pdfRgb = rgb(parsedColor.r, parsedColor.g, parsedColor.b);

  for (let i = 0; i < lines.length; i++) {
    const line = sanitizeTextForPdfFont(lines[i], font);
    if (!line) continue;

    let lineWidth = 0;
    try {
      lineWidth = font.widthOfTextAtSize(line, fontSize);
    } catch {
      lineWidth = line.length * fontSize * 0.55;
    }

    let drawX = x;
    if (align === 'center') {
      drawX = x + (maxWidth - lineWidth) / 2;
    } else if (align === 'right') {
      drawX = x + maxWidth - lineWidth;
    }

    const baselineY = startY + i * linePx + fontSize * 0.82;

    // Locally un-flip Y at the baseline position so PDF text draws right-side up
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(1, 0, 0, -1, drawX, baselineY),
    );
    page.drawText(line, {
      x: 0,
      y: 0,
      size: fontSize,
      font,
      color: pdfRgb,
      opacity: finalOpacity,
    });
    page.pushOperators(popGraphicsState());
  }
}

function drawLabelPdf(
  page: PDFPage,
  gsPool: PageGraphicsStatePool,
  fonts: PdfFontSet,
  label: ObjectLabel | undefined,
  center: Point,
  maxWidth: number,
  opacity: number,
  pillBg?: string,
): void {
  if (!label || !label.text.trim()) return;
  const fontSize = label.fontSize ?? 13;
  const fontFamily = label.fontFamily ?? 'Inter, sans-serif';
  const fontWeight = label.fontWeight ?? 500;
  const color = label.color ?? '#1E293B';
  const font = selectPdfFont(fonts, fontFamily, fontWeight);
  const safeText = sanitizeTextForPdfFont(label.text, font);
  const lines = wrapTextLines(
    safeText,
    maxWidth,
    fontSize,
    (s) => font.widthOfTextAtSize(sanitizeTextForPdfFont(s, font), fontSize),
    isMonospaceFont(fontFamily),
  );
  const linePx = fontSize * 1.3;
  const totalH = lines.length * linePx;
  const widest = Math.min(
    maxWidth,
    Math.max(
      ...lines.map((l) =>
        font.widthOfTextAtSize(sanitizeTextForPdfFont(l, font), fontSize),
      ),
    ) + 16,
  );

  if (pillBg && isVisibleColor(pillBg)) {
    paintPathPdf(
      page,
      gsPool,
      buildRoundedRectPath(
        center.x - widest / 2,
        center.y - totalH / 2 - 3,
        widest,
        totalH + 6,
        4,
      ),
      {
        fillColor: parseCssColor(pillBg),
        opacity: opacity * 0.92,
      },
    );
  }

  drawWrappedTextPdf(page, fonts, {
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
    opacity,
  });
}

function drawArrowheadPdf(
  page: PDFPage,
  gsPool: PageGraphicsStatePool,
  tip: Point,
  angleRad: number,
  style: ArrowObject['endArrowhead'],
  strokeColor: RgbaColor | null,
  strokeWidth: number,
  opacity: number,
): void {
  const geom = buildArrowheadGeometry(tip, angleRad, style, strokeWidth);
  if (!geom || !strokeColor) return;
  paintPathPdf(page, gsPool, geom.commands, {
    fillColor: geom.filled ? strokeColor : null,
    strokeColor: geom.stroked ? strokeColor : null,
    strokeWidth: geom.stroked ? strokeWidth : 0,
    opacity,
  });
}

function drawEmbeddedImagePdf(
  page: PDFPage,
  pdfImage: PDFImage,
  x: number,
  y: number,
  width: number,
  height: number,
  opacity: number,
  clipCommands?: PathCommand[],
  crop?: Bounds,
): void {
  page.pushOperators(pushGraphicsState());
  const hasCrop = Boolean(crop && crop.width > 0 && crop.height > 0);
  if (clipCommands && clipCommands.length > 0) {
    page.pushOperators(...pathCommandsToPdfOperators(clipCommands), clip(), endPath());
  } else if (hasCrop) {
    page.pushOperators(
      ...pathCommandsToPdfOperators(buildRoundedRectPath(x, y, width, height, 0)),
      clip(),
      endPath(),
    );
  }

  let drawX = x;
  let drawY = y;
  let drawW = width;
  let drawH = height;
  if (hasCrop && crop) {
    drawW = width / crop.width;
    drawH = height / crop.height;
    drawX = x - crop.x * drawW;
    drawY = y - crop.y * drawH;
  }

  // Un-flip Y so image bottom-left (0,0) lands at world (drawX, drawY + drawH)
  page.pushOperators(concatTransformationMatrix(1, 0, 0, -1, drawX, drawY + drawH));
  page.drawImage(pdfImage, {
    x: 0,
    y: 0,
    width: drawW,
    height: drawH,
    opacity,
  });
  page.pushOperators(popGraphicsState());
}

// ---------------------------------------------------------------------------
// Object Renderers in World CTM
// ---------------------------------------------------------------------------

function drawBackgroundPdf(
  page: PDFPage,
  gsPool: PageGraphicsStatePool,
  bg: BoardBackground,
  tileRect: Bounds,
  bgImage: PDFImage | null,
): void {
  const bgColor = parseCssColor(bg.backgroundColor) ?? { r: 1, g: 1, b: 1, a: 1 };
  paintPathPdf(
    page,
    gsPool,
    buildRoundedRectPath(tileRect.x, tileRect.y, tileRect.width, tileRect.height, 0),
    { fillColor: bgColor },
  );

  if (bgImage) {
    const opacity = bg.backgroundImageOpacity ?? 1;
    const mode = bg.backgroundImageMode ?? 'cover';
    const iw = bgImage.width || 512;
    const ih = bgImage.height || 512;
    if (mode === 'tile') {
      const startX = Math.floor(tileRect.x / iw) * iw;
      const startY = Math.floor(tileRect.y / ih) * ih;
      for (let ty = startY; ty < tileRect.y + tileRect.height; ty += ih) {
        for (let tx = startX; tx < tileRect.x + tileRect.width; tx += iw) {
          drawEmbeddedImagePdf(page, bgImage, tx, ty, iw, ih, opacity);
        }
      }
    } else {
      const scale =
        mode === 'contain'
          ? Math.min(tileRect.width / iw, tileRect.height / ih)
          : mode === 'center'
            ? 1
            : Math.max(tileRect.width / iw, tileRect.height / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      const dx = tileRect.x + (tileRect.width - dw) / 2;
      const dy = tileRect.y + (tileRect.height - dh) / 2;
      drawEmbeddedImagePdf(page, bgImage, dx, dy, dw, dh, opacity);
    }
  }

  const prims = computeBackgroundPrimitives(bg, tileRect);
  if (prims.lines.length > 0) {
    // Batch grid lines with identical style into single path operations for compact PDFs
    const groups = new Map<
      string,
      { color: RgbaColor; opacity: number; width: number; ops: PDFOperator[] }
    >();
    for (const line of prims.lines) {
      const parsed = parseCssColor(line.color);
      if (!parsed || parsed.a * line.opacity <= 0.001) continue;
      const key = `${line.color}|${line.opacity.toFixed(3)}|${line.width.toFixed(3)}`;
      let group = groups.get(key);
      if (!group) {
        group = { color: parsed, opacity: line.opacity, width: line.width, ops: [] };
        groups.set(key, group);
      }
      group.ops.push(moveTo(line.x1, line.y1), lineTo(line.x2, line.y2));
    }
    for (const group of groups.values()) {
      const ops: PDFOperator[] = [pushGraphicsState()];
      const gsName = gsPool.getStateName(1, group.color.a * group.opacity);
      if (gsName) ops.push(setGraphicsState(gsName));
      ops.push(
        setStrokingRgbColor(group.color.r, group.color.g, group.color.b),
        setLineWidth(group.width),
        setLineCap(LineCapStyle.Butt),
        restoreDashPattern(),
        ...group.ops,
        stroke(),
        popGraphicsState(),
      );
      page.pushOperators(...ops);
    }
  }

  if (prims.dots.length > 0) {
    // Batch dots by color/opacity for compact PDF streams
    const first = prims.dots[0];
    const dotColor = parseCssColor(first.color);
    if (dotColor) {
      const ops: PDFOperator[] = [pushGraphicsState()];
      const gsName = gsPool.getStateName(dotColor.a * first.opacity, 1);
      if (gsName) ops.push(setGraphicsState(gsName));
      ops.push(setFillingRgbColor(dotColor.r, dotColor.g, dotColor.b));
      for (const dot of prims.dots) {
        const k = dot.r * 0.5522847498;
        ops.push(
          moveTo(dot.cx, dot.cy - dot.r),
          appendBezierCurve(dot.cx + k, dot.cy - dot.r, dot.cx + dot.r, dot.cy - k, dot.cx + dot.r, dot.cy),
          appendBezierCurve(dot.cx + dot.r, dot.cy + k, dot.cx + k, dot.cy + dot.r, dot.cx, dot.cy + dot.r),
          appendBezierCurve(dot.cx - k, dot.cy + dot.r, dot.cx - dot.r, dot.cy + k, dot.cx - dot.r, dot.cy),
          appendBezierCurve(dot.cx - dot.r, dot.cy - k, dot.cx - k, dot.cy - dot.r, dot.cx, dot.cy - dot.r),
          closePath(),
        );
      }
      ops.push(fill(), popGraphicsState());
      page.pushOperators(...ops);
    }
  }

  for (const path of prims.paths) {
    paintPathPdf(page, gsPool, path.commands, {
      strokeColor: parseCssColor(path.color),
      strokeWidth: path.width,
      opacity: path.opacity,
    });
  }
}

function renderObjectToPdfPage(
  page: PDFPage,
  gsPool: PageGraphicsStatePool,
  fonts: PdfFontSet,
  obj: CanvasObject,
  effectiveOpacity: number,
  allObjects: Record<string, CanvasObject>,
  embeddedImages: ReadonlyMap<string, PDFImage>,
  bgIsDark: boolean,
  pillBg: string,
): void {
  const hasRotation = obj.type !== 'connector' && Math.abs(obj.rotation) > 1e-6;
  if (hasRotation) {
    const cx = obj.x + obj.width / 2;
    const cy = obj.y + obj.height / 2;
    const cos = Math.cos(obj.rotation);
    const sin = Math.sin(obj.rotation);
    // T(cx, cy) * R(rot) * T(-cx, -cy)
    const tx = cx - cx * cos + cy * sin;
    const ty = cy - cx * sin - cy * cos;
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(cos, sin, -sin, cos, tx, ty),
    );
  }

  switch (obj.type) {
    case 'ink': {
      const inkObj: InkObject = obj;
      const { polygon: localPoly, meanSampleOpacity } =
        buildInkOutlineLocalDetailed(inkObj);
      if (localPoly.length >= 2) {
        const isHighlighter = inkObj.toolPreset === 'highlighter';
        let blendMode: PdfBlendMode = 'Normal';
        let finalOpacity = effectiveOpacity;

        if (isHighlighter) {
          if (bgIsDark) {
            blendMode = 'Screen';
            finalOpacity = Math.min(0.45, Math.max(0.24, effectiveOpacity));
          } else if (inkObj.blendMode !== 'normal') {
            blendMode = 'Multiply';
          }
        } else if (inkObj.toolPreset === 'marker') {
          if (inkObj.blendMode === 'multiply' && !bgIsDark) {
            blendMode = 'Multiply';
          }
        } else {
          if (inkObj.blendMode === 'multiply' && !bgIsDark) {
            blendMode = 'Multiply';
          }
          finalOpacity = Math.max(0.08, Math.min(1, effectiveOpacity * meanSampleOpacity));
        }

        paintPathPdf(page, gsPool, polygonToPathCommands(localPoly, true), {
          fillColor: parseCssColor(inkObj.color),
          opacity: finalOpacity,
          blendMode,
          offsetX: inkObj.x,
          offsetY: inkObj.y,
        });
      }
      break;
    }

    case 'shape': {
      const shapeObj: ShapeObject = obj;
      paintPathPdf(page, gsPool, buildShapePathCommands(shapeObj), {
        fillColor: parseCssColor(shapeObj.fill),
        strokeColor: parseCssColor(shapeObj.stroke),
        strokeWidth: shapeObj.strokeWidth,
        dash: getDashArray(shapeObj.strokeStyle, shapeObj.strokeWidth),
        opacity: effectiveOpacity,
        offsetX: shapeObj.x,
        offsetY: shapeObj.y,
      });
      if (shapeObj.label && shapeObj.label.text.trim()) {
        const labelWithContrast: ObjectLabel = shapeObj.label.color
          ? shapeObj.label
          : {
              ...shapeObj.label,
              color:
                isVisibleColor(shapeObj.fill) && isDarkColor(shapeObj.fill)
                  ? '#F8FAFC'
                  : '#1E293B',
            };
        drawLabelPdf(
          page,
          gsPool,
          fonts,
          labelWithContrast,
          { x: shapeObj.x + shapeObj.width / 2, y: shapeObj.y + shapeObj.height / 2 },
          Math.max(24, shapeObj.width - 16),
          effectiveOpacity,
        );
      }
      break;
    }

    case 'line':
    case 'arrow': {
      const lineObj: LineObject | ArrowObject = obj;
      const route = computeLineGeometryLocal(lineObj);
      const strokeColor = parseCssColor(lineObj.stroke);
      paintPathPdf(page, gsPool, route.commands, {
        strokeColor,
        strokeWidth: lineObj.strokeWidth,
        dash: getDashArray(lineObj.strokeStyle, lineObj.strokeWidth),
        opacity: effectiveOpacity,
        offsetX: lineObj.x,
        offsetY: lineObj.y,
      });
      drawArrowheadPdf(
        page,
        gsPool,
        { x: lineObj.x + route.startPoint.x, y: lineObj.y + route.startPoint.y },
        route.startAngle,
        lineObj.startArrowhead,
        strokeColor,
        lineObj.strokeWidth,
        effectiveOpacity,
      );
      drawArrowheadPdf(
        page,
        gsPool,
        { x: lineObj.x + route.endPoint.x, y: lineObj.y + route.endPoint.y },
        route.endAngle,
        lineObj.endArrowhead,
        strokeColor,
        lineObj.strokeWidth,
        effectiveOpacity,
      );
      if (lineObj.label && lineObj.label.text.trim()) {
        drawLabelPdf(
          page,
          gsPool,
          fonts,
          lineObj.label,
          { x: lineObj.x + route.midPoint.x, y: lineObj.y + route.midPoint.y },
          180,
          effectiveOpacity,
          pillBg,
        );
      }
      break;
    }

    case 'connector': {
      const connObj: ConnectorObject = obj;
      const route = computeConnectorRoute(connObj, allObjects);
      const strokeColor = parseCssColor(connObj.stroke);
      paintPathPdf(page, gsPool, route.commands, {
        strokeColor,
        strokeWidth: connObj.strokeWidth,
        dash: getDashArray(connObj.strokeStyle, connObj.strokeWidth),
        opacity: effectiveOpacity,
      });
      drawArrowheadPdf(
        page,
        gsPool,
        route.startPoint,
        route.startAngle,
        connObj.startArrow,
        strokeColor,
        connObj.strokeWidth,
        effectiveOpacity,
      );
      drawArrowheadPdf(
        page,
        gsPool,
        route.endPoint,
        route.endAngle,
        connObj.endArrow,
        strokeColor,
        connObj.strokeWidth,
        effectiveOpacity,
      );
      if (connObj.label && connObj.label.text.trim()) {
        drawLabelPdf(
          page,
          gsPool,
          fonts,
          connObj.label,
          route.midPoint,
          200,
          effectiveOpacity,
          pillBg,
        );
      }
      break;
    }

    case 'node': {
      const nodeObj: DiagramNodeObject = obj;
      const geom = buildDiagramNodeGeometry(nodeObj);
      const sw = nodeObj.strokeWidth ?? 1.5;

      // Fill body
      paintPathPdf(page, gsPool, geom.bodyPath, {
        fillColor: parseCssColor(nodeObj.fill),
        opacity: effectiveOpacity,
        offsetX: nodeObj.x,
        offsetY: nodeObj.y,
      });

      // Clipped header band
      if (geom.headerBand && isVisibleColor(nodeObj.headerColor)) {
        page.pushOperators(
          pushGraphicsState(),
          ...pathCommandsToPdfOperators(geom.bodyPath, nodeObj.x, nodeObj.y),
          clip(),
          endPath(),
        );
        paintPathPdf(
          page,
          gsPool,
          buildRoundedRectPath(
            nodeObj.x + geom.headerBand.x,
            nodeObj.y + geom.headerBand.y,
            geom.headerBand.width,
            geom.headerBand.height,
            0,
          ),
          {
            fillColor: parseCssColor(nodeObj.headerColor),
            opacity: effectiveOpacity,
          },
        );
        page.pushOperators(popGraphicsState());
      }

      // Outline stroke
      paintPathPdf(page, gsPool, geom.bodyPath, {
        strokeColor: parseCssColor(nodeObj.stroke),
        strokeWidth: sw,
        opacity: effectiveOpacity,
        offsetX: nodeObj.x,
        offsetY: nodeObj.y,
      });

      if (geom.accentPaths) {
        for (const acc of geom.accentPaths) {
          paintPathPdf(page, gsPool, acc, {
            strokeColor: parseCssColor(nodeObj.stroke),
            strokeWidth: sw,
            opacity: effectiveOpacity,
            offsetX: nodeObj.x,
            offsetY: nodeObj.y,
          });
        }
      }

      if (geom.foldTriangle) {
        paintPathPdf(page, gsPool, geom.foldTriangle, {
          fillColor: parseCssColor(nodeObj.headerColor),
          strokeColor: parseCssColor(nodeObj.stroke),
          strokeWidth: sw * 0.85,
          opacity: effectiveOpacity * 0.45,
          offsetX: nodeObj.x,
          offsetY: nodeObj.y,
        });
      }

      const textColor =
        nodeObj.textColor ?? (isDarkColor(nodeObj.fill) ? '#F1F5F9' : '#1E293B');
      const headerTextColor =
        geom.headerBand && geom.headerBand.height >= 20
          ? isDarkColor(nodeObj.headerColor)
            ? '#FFFFFF'
            : '#0F172A'
          : textColor;

      if (geom.headerBand && geom.headerBand.height >= 20) {
        drawWrappedTextPdf(page, fonts, {
          text: nodeObj.title,
          x: nodeObj.x + 10,
          y: nodeObj.y + 2,
          maxWidth: Math.max(12, nodeObj.width - 20),
          maxHeight: geom.headerBand.height - 4,
          fontFamily: 'Inter, sans-serif',
          fontSize: 13,
          fontWeight: 600,
          color: headerTextColor,
          align: 'left',
          verticalAlign: 'middle',
          opacity: effectiveOpacity,
        });

        let cursorY = nodeObj.y + geom.headerBand.height + 8;
        if (nodeObj.subtitle) {
          drawWrappedTextPdf(page, fonts, {
            text: nodeObj.subtitle,
            x: nodeObj.x + 10,
            y: cursorY,
            maxWidth: Math.max(12, nodeObj.width - 20),
            fontFamily: 'Inter, sans-serif',
            fontSize: 11,
            fontWeight: 500,
            color: textColor,
            align: 'left',
            opacity: effectiveOpacity,
          });
          cursorY += 18;
        }
        if (nodeObj.body) {
          drawWrappedTextPdf(page, fonts, {
            text: nodeObj.body,
            x: nodeObj.x + 10,
            y: cursorY,
            maxWidth: Math.max(12, nodeObj.width - 20),
            fontFamily: 'Inter, sans-serif',
            fontSize: 12,
            fontWeight: 400,
            color: textColor,
            align: 'left',
            opacity: effectiveOpacity,
          });
        }
      } else if (geom.centerText) {
        const combined = [nodeObj.title, nodeObj.subtitle, nodeObj.body]
          .filter(Boolean)
          .join('\n');
        drawWrappedTextPdf(page, fonts, {
          text: combined,
          x: nodeObj.x + geom.textInset.x,
          y: nodeObj.y + geom.textInset.y,
          maxWidth: geom.textInset.width,
          maxHeight: geom.textInset.height,
          fontFamily: 'Inter, sans-serif',
          fontSize: 13,
          fontWeight: 600,
          color: textColor,
          align: 'center',
          verticalAlign: 'middle',
          opacity: effectiveOpacity,
        });
      } else {
        const subtleTextColor = isDarkColor(nodeObj.fill) ? '#94A3B8' : '#525866';
        let cursorY = nodeObj.y + geom.textInset.y;
        if (nodeObj.title) {
          drawWrappedTextPdf(page, fonts, {
            text: nodeObj.title,
            x: nodeObj.x + geom.textInset.x,
            y: cursorY,
            maxWidth: geom.textInset.width,
            fontFamily: 'Inter, sans-serif',
            fontSize: 13,
            fontWeight: 600,
            color: textColor,
            align: 'left',
            opacity: effectiveOpacity,
          });
          cursorY += 20;
        }
        if (nodeObj.subtitle) {
          drawWrappedTextPdf(page, fonts, {
            text: nodeObj.subtitle,
            x: nodeObj.x + geom.textInset.x,
            y: cursorY,
            maxWidth: geom.textInset.width,
            fontFamily: 'Inter, sans-serif',
            fontSize: 11,
            fontWeight: 500,
            color: subtleTextColor,
            align: 'left',
            opacity: effectiveOpacity,
          });
          cursorY += 16;
        }
        if (nodeObj.body) {
          drawWrappedTextPdf(page, fonts, {
            text: nodeObj.body,
            x: nodeObj.x + geom.textInset.x,
            y: cursorY,
            maxWidth: geom.textInset.width,
            fontFamily: 'Inter, sans-serif',
            fontSize: 12,
            fontWeight: 400,
            color: subtleTextColor,
            align: 'left',
            opacity: effectiveOpacity,
          });
        }
      }
      break;
    }

    case 'container': {
      const contObj: ContainerObject = obj;
      const r = contObj.cornerRadius ?? 10;
      const sw = contObj.strokeWidth ?? 1.5;

      paintPathPdf(
        page,
        gsPool,
        buildRoundedRectPath(contObj.x, contObj.y, contObj.width, contObj.height, r),
        {
          fillColor: parseCssColor(contObj.fill),
          strokeColor: parseCssColor(contObj.stroke),
          strokeWidth: sw,
          dash: getDashArray(contObj.strokeStyle, sw),
          opacity: effectiveOpacity,
        },
      );

      const headerH = 32;
      if (contObj.headerColor && isVisibleColor(contObj.headerColor)) {
        page.pushOperators(
          pushGraphicsState(),
          ...pathCommandsToPdfOperators(
            buildRoundedRectPath(contObj.x, contObj.y, contObj.width, contObj.height, r),
          ),
          clip(),
          endPath(),
        );
        paintPathPdf(
          page,
          gsPool,
          buildRoundedRectPath(
            contObj.x,
            contObj.y,
            contObj.width,
            Math.min(headerH, contObj.height),
            0,
          ),
          {
            fillColor: parseCssColor(contObj.headerColor),
            opacity: effectiveOpacity * 0.16,
          },
        );
        page.pushOperators(popGraphicsState());
      }

      const titleColor = isDarkColor(contObj.fill) ? '#F1F5F9' : '#0F172A';
      if (contObj.title) {
        drawWrappedTextPdf(page, fonts, {
          text: contObj.title,
          x: contObj.x + 12,
          y: contObj.y + 6,
          maxWidth: Math.max(20, contObj.width - 24),
          maxHeight: headerH - 8,
          fontFamily: 'Inter, sans-serif',
          fontSize: 13,
          fontWeight: 600,
          color: titleColor,
          align: 'left',
          verticalAlign: 'middle',
          opacity: effectiveOpacity,
        });
      }
      if (contObj.subtitle) {
        drawWrappedTextPdf(page, fonts, {
          text: contObj.subtitle,
          x: contObj.x + 12,
          y: contObj.y + headerH + 2,
          maxWidth: Math.max(20, contObj.width - 24),
          fontFamily: 'Inter, sans-serif',
          fontSize: 11,
          fontWeight: 400,
          color: titleColor,
          align: 'left',
          opacity: effectiveOpacity,
        });
      }
      break;
    }

    case 'text': {
      const textObj: TextObject = obj;
      const r = textObj.borderRadius ?? 4;
      if (isVisibleColor(textObj.backgroundColor) || isVisibleColor(textObj.borderColor)) {
        paintPathPdf(
          page,
          gsPool,
          buildRoundedRectPath(textObj.x, textObj.y, textObj.width, textObj.height, r),
          {
            fillColor: parseCssColor(textObj.backgroundColor),
            strokeColor: parseCssColor(textObj.borderColor),
            strokeWidth: isVisibleColor(textObj.borderColor) ? 1 : 0,
            opacity: effectiveOpacity,
          },
        );
      }

      const pad = Math.max(0, textObj.padding);
      drawWrappedTextPdf(page, fonts, {
        text: textObj.content,
        x: textObj.x + pad,
        y: textObj.y + pad,
        maxWidth: Math.max(12, textObj.width - pad * 2),
        maxHeight: Math.max(textObj.fontSize, textObj.height - pad * 2),
        fontFamily: textObj.fontFamily,
        fontSize: textObj.fontSize || 16,
        fontWeight: textObj.fontWeight || 400,
        fontStyle: textObj.fontStyle ?? 'normal',
        color: textObj.color || '#0F172A',
        align: textObj.align,
        verticalAlign: textObj.verticalAlign ?? 'top',
        lineHeight: textObj.lineHeight ?? 1.4,
        opacity: effectiveOpacity,
      });
      break;
    }

    case 'image': {
      const imgObj: ImageObject = obj;
      const embedded = embeddedImages.get(imgObj.assetId);
      const r = imgObj.borderRadius ?? 0;
      const clipCmds =
        r > 0
          ? buildRoundedRectPath(imgObj.x, imgObj.y, imgObj.width, imgObj.height, r)
          : undefined;

      if (embedded) {
        drawEmbeddedImagePdf(
          page,
          embedded,
          imgObj.x,
          imgObj.y,
          imgObj.width,
          imgObj.height,
          effectiveOpacity,
          clipCmds,
          imgObj.crop,
        );
      } else {
        paintPathPdf(
          page,
          gsPool,
          buildRoundedRectPath(imgObj.x, imgObj.y, imgObj.width, imgObj.height, r),
          {
            fillColor: parseCssColor('#F1F5F9'),
            strokeColor: parseCssColor('#CBD5E1'),
            strokeWidth: 1,
            opacity: effectiveOpacity,
          },
        );
      }

      if (imgObj.borderColor && isVisibleColor(imgObj.borderColor) && (imgObj.borderWidth ?? 1) > 0) {
        paintPathPdf(
          page,
          gsPool,
          buildRoundedRectPath(imgObj.x, imgObj.y, imgObj.width, imgObj.height, r),
          {
            strokeColor: parseCssColor(imgObj.borderColor),
            strokeWidth: imgObj.borderWidth ?? 1,
            opacity: effectiveOpacity,
          },
        );
      }

      if (imgObj.caption && imgObj.caption.trim()) {
        drawWrappedTextPdf(page, fonts, {
          text: imgObj.caption,
          x: imgObj.x,
          y: imgObj.y + imgObj.height + 6,
          maxWidth: Math.max(40, imgObj.width),
          fontFamily: 'Inter, sans-serif',
          fontSize: 12,
          fontWeight: 400,
          color: '#64748B',
          align: 'center',
          opacity: effectiveOpacity,
        });
      }
      break;
    }

    case 'group':
      break;
  }

  if (hasRotation) {
    page.pushOperators(popGraphicsState());
  }
}

// ---------------------------------------------------------------------------
// Image Embedding Helper (PNG / JPEG)
// ---------------------------------------------------------------------------

function isPngBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  );
}

function isJpegBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

async function transcodeAssetToPngBytes(
  asset: ResolvedAsset,
): Promise<Uint8Array | null> {
  if (typeof document === 'undefined') return null;
  try {
    let source: CanvasImageSource | null = null;
    let width = 0;
    let height = 0;

    if (typeof createImageBitmap === 'function' && typeof Blob !== 'undefined') {
      try {
        const copy = new Uint8Array(asset.data);
        const blob = new Blob([copy.buffer], {
          type: asset.mimeType || 'image/png',
        });
        const bmp = await createImageBitmap(blob);
        source = bmp;
        width = bmp.width;
        height = bmp.height;
      } catch {
        source = null;
      }
    }

    if (!source && typeof Image !== 'undefined') {
      const img = await new Promise<HTMLImageElement | null>((resolve) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => resolve(null);
        el.src = assetToDataUrl(asset);
      });
      if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
        source = img;
        width = img.naturalWidth;
        height = img.naturalHeight;
      }
    }

    if (!source || width <= 0 || height <= 0) return null;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, width, height);
    if ('close' in source && typeof source.close === 'function') {
      source.close();
    }

    if (typeof canvas.toBlob === 'function') {
      const pngBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png'),
      );
      if (pngBlob) {
        return new Uint8Array(await pngBlob.arrayBuffer());
      }
    }
    const dataUrl = canvas.toDataURL('image/png');
    const base64 = dataUrl.split(',')[1] ?? '';
    if (!base64) return null;
    const binary = atob(base64);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

async function embedAssetInPdf(
  pdfDoc: PDFDocument,
  asset: ResolvedAsset,
): Promise<PDFImage | null> {
  const rawBytes = asset.data;
  if (!rawBytes || rawBytes.byteLength === 0) return null;
  const bytes =
    rawBytes instanceof Uint8Array
      ? rawBytes.byteOffset === 0 && rawBytes.byteLength === rawBytes.buffer.byteLength
        ? rawBytes
        : rawBytes.slice()
      : new Uint8Array(rawBytes);
  const mime = (asset.mimeType || '').toLowerCase();

  try {
    if (isPngBytes(bytes) || mime === 'image/png') {
      return await pdfDoc.embedPng(bytes);
    }
    if (isJpegBytes(bytes) || mime === 'image/jpeg' || mime === 'image/jpg') {
      return await pdfDoc.embedJpg(bytes);
    }
    // Transcode WebP / GIF / BMP / SVG to PNG in browser/Electron renderer
    const transcoded = await transcodeAssetToPngBytes({
      ...asset,
      data: bytes,
    });
    if (transcoded && isPngBytes(transcoded)) {
      return await pdfDoc.embedPng(transcoded);
    }
  } catch {
    return null;
  }
  return null;
}

function drawCropMarks(
  page: PDFPage,
  pageWidthPt: number,
  pageHeightPt: number,
  marginPt: number,
): void {
  if (marginPt < 6) return;
  const markLen = Math.min(10, marginPt * 0.65);
  const gap = 3;
  const left = marginPt;
  const right = pageWidthPt - marginPt;
  const bottom = marginPt;
  const top = pageHeightPt - marginPt;

  const ops: PDFOperator[] = [
    pushGraphicsState(),
    setStrokingRgbColor(0.45, 0.48, 0.55),
    setLineWidth(0.5),
    // Bottom-left
    moveTo(left - gap - markLen, bottom),
    lineTo(left - gap, bottom),
    moveTo(left, bottom - gap - markLen),
    lineTo(left, bottom - gap),
    // Bottom-right
    moveTo(right + gap, bottom),
    lineTo(right + gap + markLen, bottom),
    moveTo(right, bottom - gap - markLen),
    lineTo(right, bottom - gap),
    // Top-left
    moveTo(left - gap - markLen, top),
    lineTo(left - gap, top),
    moveTo(left, top + gap),
    lineTo(left, top + gap + markLen),
    // Top-right
    moveTo(right + gap, top),
    lineTo(right + gap + markLen, top),
    moveTo(right, top + gap),
    lineTo(right, top + gap + markLen),
    stroke(),
    popGraphicsState(),
  ];
  page.pushOperators(...ops);
}

// ---------------------------------------------------------------------------
// Core Board-to-PDF-Document Appender (shared by Single & Merged Batch PDF)
// ---------------------------------------------------------------------------

async function appendBoardPagesToPdf(
  pdfDoc: PDFDocument,
  fonts: PdfFontSet,
  doc: BoardDocument,
  options: PdfExportOptions,
  selectedIds: string[] | undefined,
  assetResolver: AssetResolver | undefined,
  globalImageCache: Map<string, PDFImage | null>,
): Promise<number> {
  const effectiveSelectedIds = selectedIds ?? options.selectedObjectIds;
  const info = computePdfPreviewInfo(doc, options, effectiveSelectedIds);

  const hasExplicitBounds = Boolean(
    options.customBounds &&
      (options.scope === 'selected-region' || options.scope === 'viewport') &&
      options.customBounds.width > 0 &&
      options.customBounds.height > 0,
  );
  const filterIds =
    options.scope === 'selected-region' &&
    effectiveSelectedIds &&
    effectiveSelectedIds.length > 0 &&
    !hasExplicitBounds
      ? effectiveSelectedIds
      : undefined;

  const entries = getRenderableObjects(doc, filterIds);

  // Resolve and embed referenced PNG/JPEG assets
  const neededAssetIds = new Set<string>();
  if (options.includeBackground && doc.background.backgroundImageAssetId) {
    neededAssetIds.add(doc.background.backgroundImageAssetId);
  }
  for (const { object } of entries) {
    if (object.type === 'image') {
      neededAssetIds.add(object.assetId);
    }
  }

  for (const assetId of neededAssetIds) {
    if (globalImageCache.has(assetId)) continue;
    const resolved = await resolveAssetSafely(assetId, assetResolver);
    const embedded = resolved ? await embedAssetInPdf(pdfDoc, resolved) : null;
    globalImageCache.set(assetId, embedded);
  }

  const embeddedImages = new Map<string, PDFImage>();
  for (const [k, v] of globalImageCache.entries()) {
    if (v) embeddedImages.set(k, v);
  }

  const pageWidthPt = info.pageWidthMm * MM_TO_PT;
  const pageHeightPt = info.pageHeightMm * MM_TO_PT;
  const maxMarginMm = Math.min(info.pageWidthMm, info.pageHeightMm) * 0.4;
  const marginMm = Math.max(
    0,
    Math.min(Number.isFinite(options.marginMm) ? options.marginMm : 0, maxMarginMm),
  );
  const marginPt = marginMm * MM_TO_PT;
  const printableWidthPt = Math.max(1, pageWidthPt - marginPt * 2);
  const printableHeightPt = Math.max(1, pageHeightPt - marginPt * 2);

  const bgIsDark =
    options.includeBackground && isDarkColor(doc.background.backgroundColor);
  const pillBg = options.includeBackground
    ? doc.background.backgroundColor
    : '#FFFFFF';
  const bgPdfImage =
    options.includeBackground && doc.background.backgroundImageAssetId
      ? (embeddedImages.get(doc.background.backgroundImageAssetId) ?? null)
      : null;

  for (let pageIdx = 0; pageIdx < info.pageRects.length; pageIdx++) {
    const tileRect = info.pageRects[pageIdx];
    const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
    page.setMediaBox(0, 0, pageWidthPt, pageHeightPt);
    page.setCropBox(0, 0, pageWidthPt, pageHeightPt);
    const gsPool = new PageGraphicsStatePool(pdfDoc, page);

    const scale = Math.min(
      printableWidthPt / Math.max(1, tileRect.width),
      printableHeightPt / Math.max(1, tileRect.height),
    );
    const drawnWidthPt = tileRect.width * scale;
    const drawnHeightPt = tileRect.height * scale;
    const offsetXPt = marginPt + (printableWidthPt - drawnWidthPt) / 2;
    const offsetYPt = marginPt + (printableHeightPt - drawnHeightPt) / 2;
    const tx = offsetXPt - tileRect.x * scale;
    const ty = pageHeightPt - offsetYPt + tileRect.y * scale;

    // Full-bleed background fill when margin === 0 so there is never a subpixel seam
    if (options.includeBackground && marginPt <= 0.001) {
      const bgColor = parseCssColor(doc.background.backgroundColor) ?? {
        r: 1,
        g: 1,
        b: 1,
        a: 1,
      };
      page.pushOperators(
        pushGraphicsState(),
        setFillingRgbColor(bgColor.r, bgColor.g, bgColor.b),
        rectangle(0, 0, pageWidthPt, pageHeightPt),
        fill(),
        popGraphicsState(),
      );
    }

    // Strict clip to printable margin box + world-to-PDF affine transform
    page.pushOperators(
      pushGraphicsState(),
      rectangle(marginPt, marginPt, printableWidthPt, printableHeightPt),
      clip(),
      endPath(),
      concatTransformationMatrix(scale, 0, 0, -scale, tx, ty),
    );

    if (options.includeBackground) {
      drawBackgroundPdf(page, gsPool, doc.background, tileRect, bgPdfImage);
    }

    for (const { object, effectiveOpacity } of entries) {
      renderObjectToPdfPage(
        page,
        gsPool,
        fonts,
        object,
        effectiveOpacity,
        doc.objects,
        embeddedImages,
        bgIsDark,
        pillBg,
      );
    }

    page.pushOperators(popGraphicsState());

    if (options.showCropMarks) {
      drawCropMarks(page, pageWidthPt, pageHeightPt, marginPt);
    }

    if (options.showPageNumbers) {
      const label = `${pageIdx + 1} / ${info.pageCount}`;
      const footerSize = 8.5;
      const textWidth = fonts.monoRegular.widthOfTextAtSize(label, footerSize);
      const footerY = Math.max(6, marginPt * 0.42);
      page.drawText(label, {
        x: (pageWidthPt - textWidth) / 2,
        y: footerY,
        size: footerSize,
        font: fonts.monoRegular,
        color: rgb(0.42, 0.46, 0.52),
      });
    }
  }

  return info.pageCount;
}

// ---------------------------------------------------------------------------
// Public PDF Exporters & Live Preview Helper
// ---------------------------------------------------------------------------

/**
 * Exports a single BoardDocument to a true vector PDF (`Uint8Array`).
 */
export async function exportBoardToPdf(
  doc: BoardDocument,
  options: PdfExportOptions,
  selectedIds?: string[],
  assetResolver?: AssetResolver,
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(options.title || doc.title || 'Tessera Board');
  pdfDoc.setCreator('Tessera — Think without boundaries');
  pdfDoc.setProducer('Tessera Vector PDF Engine (pdf-lib)');
  pdfDoc.setCreationDate(new Date());

  const fonts = await embedTesseraFonts(pdfDoc);
  const imageCache = new Map<string, PDFImage | null>();

  await appendBoardPagesToPdf(
    pdfDoc,
    fonts,
    doc,
    options,
    selectedIds,
    assetResolver,
    imageCache,
  );

  return pdfDoc.save();
}

/**
 * Merges multiple BoardDocuments into a single multi-page vector PDF.
 */
export async function exportBoardsToMergedPdf(
  docs: BoardDocument[],
  options: Omit<PdfExportOptions, 'scope' | 'selectedObjectIds' | 'customBounds'>,
  assetResolver?: AssetResolver,
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(
    options.title ||
      (docs.length === 1 ? docs[0].title : `Tessera Export (${docs.length} boards)`),
  );
  pdfDoc.setCreator('Tessera — Think without boundaries');
  pdfDoc.setProducer('Tessera Vector PDF Engine (pdf-lib)');
  pdfDoc.setCreationDate(new Date());

  const fonts = await embedTesseraFonts(pdfDoc);
  const imageCache = new Map<string, PDFImage | null>();
  let totalPages = 0;

  for (const doc of docs) {
    const pagesAdded = await appendBoardPagesToPdf(
      pdfDoc,
      fonts,
      doc,
      {
        ...options,
        scope: 'entire-board',
      },
      undefined,
      assetResolver,
      imageCache,
    );
    totalPages += pagesAdded;
  }

  const bytes = await pdfDoc.save();
  return { bytes, pageCount: totalPages };
}

/**
 * Renders a crisp interactive PDF pagination preview onto an HTMLCanvasElement
 * showing the board content, simulated paper sheets with margins, dashed
 * multi-page tile grid overlay, and page numbers.
 */
export function renderPdfPreview(
  canvas: HTMLCanvasElement,
  doc: BoardDocument,
  options: PdfExportOptions,
  selectedIds?: string[],
  imageCache?: ReadonlyMap<string, CanvasImageSource>,
): PdfPreviewInfo {
  const effectiveSelectedIds = selectedIds ?? options.selectedObjectIds;
  const info = computePdfPreviewInfo(doc, options, effectiveSelectedIds);

  const ctx = canvas.getContext('2d');
  if (!ctx) return info;

  const cw = Math.max(1, canvas.width);
  const ch = Math.max(1, canvas.height);

  // Union of all page rects + content bounds for framing
  let minX = info.contentBounds.x;
  let minY = info.contentBounds.y;
  let maxX = info.contentBounds.x + info.contentBounds.width;
  let maxY = info.contentBounds.y + info.contentBounds.height;

  const maxMarginMm = Math.min(info.pageWidthMm, info.pageHeightMm) * 0.4;
  const marginMm = Math.max(
    0,
    Math.min(Number.isFinite(options.marginMm) ? options.marginMm : 0, maxMarginMm),
  );
  const printableW = Math.max(1, info.pageWidthMm - marginMm * 2);
  const printableH = Math.max(1, info.pageHeightMm - marginMm * 2);

  // Detect HiDPI scale so overlays stay crisp on 150%/200% Windows scaling
  const cssW =
    typeof canvas.style?.width === 'string' && parseFloat(canvas.style.width) > 0
      ? parseFloat(canvas.style.width)
      : cw;
  const uiScale = Math.max(1, Math.min(3, cw / Math.max(1, cssW)));

  const outerPageRects: Bounds[] = info.pageRects.map((rect) => {
    const padX = marginMm > 0 ? (rect.width / printableW) * marginMm : 0;
    const padY = marginMm > 0 ? (rect.height / printableH) * marginMm : 0;
    const outer = {
      x: rect.x - padX,
      y: rect.y - padY,
      width: rect.width + padX * 2,
      height: rect.height + padY * 2,
    };
    if (outer.x < minX) minX = outer.x;
    if (outer.y < minY) minY = outer.y;
    if (outer.x + outer.width > maxX) maxX = outer.x + outer.width;
    if (outer.y + outer.height > maxY) maxY = outer.y + outer.height;
    return outer;
  });

  const unionW = Math.max(1, maxX - minX);
  const unionH = Math.max(1, maxY - minY);
  const framePad = Math.min(cw, ch) * 0.06;
  const scale = Math.min(
    (cw - framePad * 2) / unionW,
    (ch - framePad * 2) / unionH,
  );

  const offsetX = (cw - unionW * scale) / 2 - minX * scale;
  const offsetY = (ch - unionH * scale) / 2 - minY * scale;

  // Theme-aware technical preview backdrop (respects app Light/Dark chrome independently of board surface)
  const isDarkUi =
    typeof document !== 'undefined' &&
    document.documentElement?.dataset?.theme === 'dark';
  const backdropFill = isDarkUi ? '#141517' : '#E5E7EB';
  const backdropDot = isDarkUi
    ? 'rgba(148, 163, 184, 0.14)'
    : 'rgba(100, 116, 139, 0.14)';
  const sheetShadow = isDarkUi
    ? 'rgba(0, 0, 0, 0.45)'
    : 'rgba(15, 23, 42, 0.16)';
  const sheetBorder = isDarkUi ? '#3E4451' : '#94A3B8';
  const tileStroke = isDarkUi ? '#5B8EF4' : '#2563EB';
  const badgeFill = isDarkUi
    ? 'rgba(59, 130, 246, 0.92)'
    : 'rgba(37, 99, 235, 0.9)';

  ctx.save();
  ctx.clearRect(0, 0, cw, ch);
  ctx.fillStyle = backdropFill;
  ctx.fillRect(0, 0, cw, ch);

  // Subtle backdrop dot pattern
  ctx.fillStyle = backdropDot;
  const dotStep = Math.round(16 * uiScale);
  const dotSize = 1.5 * uiScale;
  for (let y = dotStep; y < ch; y += dotStep) {
    for (let x = dotStep; x < cw; x += dotStep) {
      ctx.fillRect(x, y, dotSize, dotSize);
    }
  }

  // Draw paper sheets with drop shadow
  for (const outer of outerPageRects) {
    const sx = outer.x * scale + offsetX;
    const sy = outer.y * scale + offsetY;
    const sw = outer.width * scale;
    const sh = outer.height * scale;

    ctx.save();
    ctx.shadowColor = sheetShadow;
    ctx.shadowBlur = 10 * uiScale;
    ctx.shadowOffsetY = 3 * uiScale;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(sx, sy, sw, sh);
    ctx.restore();
  }

  // Render board clipped inside each page's printable area
  const hasExplicitBounds = Boolean(
    options.customBounds &&
      (options.scope === 'selected-region' || options.scope === 'viewport') &&
      options.customBounds.width > 0 &&
      options.customBounds.height > 0,
  );
  const filterIds =
    options.scope === 'selected-region' &&
    effectiveSelectedIds &&
    effectiveSelectedIds.length > 0 &&
    !hasExplicitBounds
      ? effectiveSelectedIds
      : undefined;

  for (const tileRect of info.pageRects) {
    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);
    renderBoardTo2DCanvas(ctx, doc, tileRect, {
      includeBackground: options.includeBackground,
      transparentBackground: false,
      selectedIds: filterIds,
      loadedImages: imageCache,
    });
    ctx.restore();
  }

  // Crisp page border + optional margin/tile grid overlays (clean full-bleed for single zero-margin page)
  const showGuides = info.pageCount > 1 || marginMm > 0.01;
  for (let i = 0; i < info.pageRects.length; i++) {
    const tile = info.pageRects[i];
    const outer = outerPageRects[i];

    // Outer paper sheet border
    ctx.save();
    ctx.strokeStyle = sheetBorder;
    ctx.lineWidth = Math.max(1, uiScale);
    ctx.strokeRect(
      outer.x * scale + offsetX + 0.5,
      outer.y * scale + offsetY + 0.5,
      outer.width * scale - 1,
      outer.height * scale - 1,
    );

    if (showGuides) {
      // Printable tile dashed boundary
      const tx = tile.x * scale + offsetX;
      const ty = tile.y * scale + offsetY;
      const tw = tile.width * scale;
      const th = tile.height * scale;
      ctx.strokeStyle = tileStroke;
      ctx.lineWidth = 1.25 * uiScale;
      ctx.setLineDash([5 * uiScale, 4 * uiScale]);
      ctx.strokeRect(tx, ty, tw, th);
      ctx.setLineDash([]);

      // Page number badge (shown when tiled or when margins are shown)
      const badgeLabel = info.pageCount > 1 ? `${i + 1}` : `1 / 1`;
      ctx.font = `600 ${Math.round(11 * uiScale)}px "JetBrains Mono", monospace`;
      const textW = ctx.measureText(badgeLabel).width;
      const bw = Math.max(22 * uiScale, textW + 10 * uiScale);
      const bh = 18 * uiScale;
      const bx = tx + 6 * uiScale;
      const by = ty + 6 * uiScale;

      ctx.fillStyle = badgeFill;
      ctx.beginPath();
      const r = 4 * uiScale;
      ctx.moveTo(bx + r, by);
      ctx.lineTo(bx + bw - r, by);
      ctx.quadraticCurveTo(bx + bw, by, bx + bw, by + r);
      ctx.lineTo(bx + bw, by + bh - r);
      ctx.quadraticCurveTo(bx + bw, by + bh, bx + bw - r, by + bh);
      ctx.lineTo(bx + r, by + bh);
      ctx.quadraticCurveTo(bx, by + bh, bx, by + bh - r);
      ctx.lineTo(bx, by + r);
      ctx.quadraticCurveTo(bx, by, bx + r, by);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badgeLabel, bx + bw / 2, by + bh / 2 + 0.5);
    }
    ctx.restore();
  }

  ctx.restore();
  return info;
}
