import { describe, expect, it } from 'vitest';
import { exportBoardToSvg, type AssetResolver } from '../../src/export';
import type { BackgroundType } from '../../src/types';
import { TINY_PNG_BYTES, createRichTestDocument } from './fixtures';

const mockAssetResolver: AssetResolver = async (assetId) => {
  if (assetId === 'asset-sample-png') {
    return {
      data: TINY_PNG_BYTES,
      mimeType: 'image/png',
      fileName: 'snapshot.png',
    };
  }
  return null;
};

describe('True Vector SVG Exporter', () => {
  it('exports all object types as clean editable vectors with embedded image data URIs', async () => {
    const doc = createRichTestDocument('Architecture & Ink <v1>', 'engineering');
    const svg = await exportBoardToSvg(
      doc,
      {
        format: 'svg',
        scope: 'entire-board',
        includeBackground: true,
        embedImages: true,
        paddingPx: 24,
        prettyPrint: true,
      },
      undefined,
      mockAssetResolver,
    );

    // XML declaration, valid SVG root, escaped title
    expect(svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('<title>Architecture &amp; Ink &lt;v1&gt;</title>');
    expect(svg).toContain('viewBox="');

    // Background & vector grid present
    expect(svg).toContain('id="board-background"');
    expect(svg).toContain('class="tessera-grid"');
    expect(svg).toContain('data-background-type="engineering"');

    // Ink strokes (including highlighter multiply blend mode)
    expect(svg).toContain('data-object-id="ink-1"');
    expect(svg).toContain('data-object-type="ink"');
    expect(svg).toContain('mix-blend-mode:multiply');

    // Geometric shapes & polygons
    expect(svg).toContain('data-object-id="shape-1"');
    expect(svg).toContain('<rect ');
    expect(svg).toContain('<polygon ');

    // Lines, arrows, and routed connectors + labels
    expect(svg).toContain('data-object-id="line-1"');
    expect(svg).toContain('<line ');
    expect(svg).toContain('data-object-id="arrow-1"');
    expect(svg).toContain('data-object-id="conn-1"');
    expect(svg).toContain('autosave -&gt; disk');

    // Structured diagram nodes & containers
    expect(svg).toContain('data-node-kind="process"');
    expect(svg).toContain('data-node-kind="database"');
    expect(svg).toContain('data-node-kind="decision"');
    expect(svg).toContain('data-object-type="container"');
    expect(svg).toContain('Core Pipeline');

    // Text elements with font family and tspan lines
    expect(svg).toContain('<text ');
    expect(svg).toContain('JetBrains Mono');
    expect(svg).toContain('<tspan ');

    // Embedded base64 PNG image
    expect(svg).toContain('<image ');
    expect(svg).toContain('data:image/png;base64,');
    expect(svg.trim().endsWith('</svg>')).toBe(true);
  });

  it('omits background completely when includeBackground is false (transparent SVG)', async () => {
    const doc = createRichTestDocument('Transparent Export', 'graph');
    const svg = await exportBoardToSvg(
      doc,
      {
        format: 'svg',
        scope: 'entire-board',
        includeBackground: false,
        embedImages: false,
        paddingPx: 16,
      },
      undefined,
      mockAssetResolver,
    );

    expect(svg).not.toContain('id="board-background"');
    expect(svg).not.toContain('class="tessera-grid"');
    // Non-embedded images reference tessera-asset:// protocol
    expect(svg).toContain('tessera-asset://asset-sample-png');
  });

  it('supports exporting only selected-region objects', async () => {
    const doc = createRichTestDocument();
    const svg = await exportBoardToSvg(
      doc,
      {
        format: 'svg',
        scope: 'selected-region',
        includeBackground: false,
        embedImages: false,
        paddingPx: 12,
      },
      ['text-1'],
    );

    expect(svg).toContain('data-object-id="text-1"');
    expect(svg).not.toContain('data-object-id="node-1"');
    expect(svg).not.toContain('data-object-id="ink-1"');
  });

  it.each<BackgroundType>([
    'ruled',
    'narrow-ruled',
    'graph',
    'dotted',
    'isometric',
    'hexagonal',
    'engineering',
    'blueprint',
  ])('renders vector background grid for %s surface', async (bgType) => {
    const doc = createRichTestDocument(`Surface ${bgType}`, bgType);
    const svg = await exportBoardToSvg(doc, {
      format: 'svg',
      scope: 'entire-board',
      includeBackground: true,
      embedImages: false,
      paddingPx: 16,
    });

    expect(svg).toContain(`data-background-type="${bgType}"`);
    if (bgType === 'dotted') {
      expect(svg).toContain('<circle ');
    } else if (bgType === 'hexagonal') {
      expect(svg).toContain('<path ');
    } else {
      expect(svg).toContain('<line ');
    }
  });
});
