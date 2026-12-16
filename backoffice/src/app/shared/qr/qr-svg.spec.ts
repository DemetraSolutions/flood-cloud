import { MAX_QR_BYTES, encodeQr } from './qr-encoder';
import { QUIET_ZONE, qrDrawing, qrSvgMarkup } from './qr-svg';

const URL_TEXT = 'https://pay.example/t/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';

describe('qrDrawing', () => {
  it('draws the dark modules as rectangles inside the quiet zone', () => {
    const symbol = encodeQr(URL_TEXT);
    const drawing = qrDrawing(URL_TEXT);
    expect(drawing).not.toBeNull();
    expect(drawing?.side).toBe(symbol.modules.length + 2 * QUIET_ZONE);
    const dark = symbol.modules.flat().filter(Boolean).length;
    const covered = [...(drawing?.path ?? '').matchAll(/h(\d+)v1/g)].reduce(
      (sum, match) => sum + Number(match[1]),
      0,
    );
    expect(covered).toBe(dark);
  });

  it('gives nothing for a text that does not fit', () => {
    expect(qrDrawing('x'.repeat(MAX_QR_BYTES + 1))).toBeNull();
  });
});

describe('qrSvgMarkup', () => {
  it('builds a standalone SVG with a white background and one black path', () => {
    const svg = qrSvgMarkup(URL_TEXT) as string;
    expect(svg.startsWith('<?xml')).toBe(true);
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('fill="#fff"');
    expect(svg).toContain('fill="#000"');
    expect(svg.match(/<path /g)).toHaveLength(1);
    expect(svg).not.toContain('<script');
    expect(svg).not.toContain(URL_TEXT);
  });

  it('gives nothing for a text that does not fit', () => {
    expect(qrSvgMarkup('x'.repeat(MAX_QR_BYTES + 1))).toBeNull();
  });
});
