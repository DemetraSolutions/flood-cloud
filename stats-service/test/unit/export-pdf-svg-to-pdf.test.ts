import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { textWidth } from '../../src/export/pdf/fonts.ts';
import { AlphaStates, svgToPdf, type SvgPdfResult } from '../../src/export/pdf/svg-to-pdf.ts';
import { XmlParseError } from '../../src/export/pdf/xml.ts';

const PLACE = { x: 10, y: 20, width: 100, height: 50 };

function draw(body: string, root = 'width="100" height="50" viewBox="0 0 100 50"', alphas = new AlphaStates()): SvgPdfResult {
  return svgToPdf(`<svg ${root}>${body}</svg>`, PLACE, alphas);
}

function lines(result: SvgPdfResult): string[] {
  return result.content.split('\n');
}

describe('svgToPdf: placement', () => {
  it('flips the y axis into the box and clips to it', () => {
    const result = draw('');
    assert.equal(result.content, 'q\n10 20 100 50 re W n\n1 0 0 -1 10 70 cm\nq\nQ\nQ');
    assert.equal(result.skipped, 0);
  });

  it('scales the viewBox to the box and honors its origin', () => {
    const result = svgToPdf('<svg viewBox="5 10 50 25"></svg>', PLACE, new AlphaStates());
    // scale 2, the point (5, 10) of the SVG is the top left corner of the box
    assert.ok(result.content.includes('2 0 0 -2 0 90 cm'));
  });

  it('falls back on width and height, and refuses a document with no size or that is not an SVG', () => {
    assert.ok(svgToPdf('<svg width="200px" height="100"/>', PLACE, new AlphaStates()).content.includes('0.5 0 0 -0.5 10 70 cm'));
    assert.ok(svgToPdf('<svg viewBox="1 2 3" width="10" height="10"/>', PLACE, new AlphaStates()).content.includes('10 0 0 -5 10 70 cm'));
    assert.throws(() => svgToPdf('<svg/>', PLACE, new AlphaStates()), /no size/);
    assert.throws(() => svgToPdf('<svg viewBox="0 0 0 5"/>', PLACE, new AlphaStates()), /no size/);
    assert.throws(() => svgToPdf('<html/>', PLACE, new AlphaStates()), /not an SVG/);
    assert.throws(() => svgToPdf('<svg', PLACE, new AlphaStates()), XmlParseError);
  });
});

describe('svgToPdf: shapes and painting', () => {
  it('fills a rectangle', () => {
    const { content, skipped } = draw('<rect x="1" y="2" width="3" height="4" fill="#ff0000"/>');
    assert.ok(content.includes('q\n1 0 0 rg\n1 2 m\n4 2 l\n4 6 l\n1 6 l\nh\nf\nQ'));
    assert.equal(skipped, 0);
  });

  it('chooses the operator from fill, stroke and the fill rule', () => {
    const fill = '<rect width="1" height="1"';
    assert.ok(draw(`${fill} fill="red" stroke="blue"/>`).content.includes('\nh\nB\nQ'));
    assert.ok(draw(`${fill} stroke="blue" fill="none"/>`).content.includes('\nh\nS\nQ'));
    assert.ok(draw(`${fill} fill="red" fill-rule="evenodd"/>`).content.includes('\nh\nf*\nQ'));
    assert.ok(draw(`${fill} fill="red" stroke="blue" fill-rule="evenodd"/>`).content.includes('\nh\nB*\nQ'));
    assert.ok(draw(`${fill} fill="red" fill-rule="nonzero"/>`).content.includes('\nh\nf\nQ'));
  });

  it('draws nothing when there is nothing visible to paint', () => {
    for (const body of [
      '<rect width="1" height="1" fill="none"/>',
      '<rect width="1" height="1" fill="transparent"/>',
      '<rect width="1" height="1" fill="rgba(0,0,0,0)"/>',
      '<rect width="1" height="1" fill-opacity="0"/>',
      '<rect width="1" height="1" opacity="0"/>',
      '<rect width="1" height="1" fill="none" stroke="red" stroke-width="0"/>',
      '<rect width="1" height="1" fill="none" stroke="red" stroke-opacity="0"/>',
      '<rect width="0" height="1"/>',
      '<rect width="1" height="-1"/>',
      '<circle r="0"/>',
      '<ellipse rx="1" ry="0"/>',
      '<path/>',
      '<path d=""/>',
      '<polyline points=""/>',
      '<line x1="0" y1="0" x2="1" y2="1" fill="red"/>',
    ]) {
      const result = draw(body);
      assert.equal(result.content, 'q\n10 20 100 50 re W n\n1 0 0 -1 10 70 cm\nq\nQ\nQ', body);
      assert.equal(result.skipped, 0, body);
    }
  });

  it('draws a rounded rectangle, a circle, an ellipse and a line', () => {
    const rounded = draw('<rect width="10" height="10" rx="2" fill="red"/>').content;
    assert.equal(rounded.split('\n').filter((l) => l.endsWith(' c')).length, 4);
    const ry = draw('<rect width="10" height="10" ry="2" fill="red"/>').content;
    assert.equal(ry, rounded);
    const circle = draw('<circle cx="5" cy="5" r="2" fill="red"/>').content;
    assert.ok(circle.includes('7 5 m'));
    assert.equal(circle.split('\n').filter((l) => l.endsWith(' c')).length, 4);
    assert.ok(draw('<ellipse cx="5" cy="5" rx="3" ry="2" fill="red"/>').content.includes('8 5 m'));
    assert.ok(draw('<line x1="1" y1="2" x2="3" y2="4" stroke="blue"/>').content.includes('0 0 1 RG\n1 w 0 J 0 j\n[] 0 d\n1 2 m\n3 4 l\nS'));
  });

  it('draws polylines and polygons and counts invalid points as skipped', () => {
    assert.ok(draw('<polyline points="0 0 5 5 10 0" fill="none" stroke="red"/>').content.includes('0 0 m\n5 5 l\n10 0 l\nS'));
    assert.ok(draw('<polygon points="0,0 5,5 10,0" fill="red"/>').content.includes('10 0 l\nh\nf'));
    assert.equal(draw('<polygon points="0 0 x" fill="red"/>').skipped, 1);
    assert.equal(draw('<polyline fill="red"/>').skipped, 0);
  });

  it('draws paths with arcs as curves and counts a broken path as skipped but keeps its start', () => {
    const arc = draw('<path d="M0 0A1 1 0 0 1 2 0" fill="none" stroke="red"/>').content;
    assert.equal(arc.split('\n').filter((l) => l.endsWith(' c')).length, 2);
    const broken = draw('<path d="M0 0L5 5L6" fill="none" stroke="red"/>');
    assert.ok(broken.content.includes('0 0 m\n5 5 l\nS'));
    assert.equal(broken.skipped, 1);
  });

  it('reads colors in every form', () => {
    assert.ok(draw('<rect width="1" height="1" fill="rgb(0,128,255)"/>').content.includes('0 0.502 1 rg'));
    assert.ok(draw('<rect width="1" height="1" fill="#0f0"/>').content.includes('0 1 0 rg'));
    assert.ok(draw('<rect width="1" height="1" fill="navy"/>').content.includes('0 0 0.502 rg'));
    assert.ok(draw('<rect width="1" height="1"/>').content.includes('0 0 0 rg'));
    assert.ok(draw('<rect width="1" height="1" style="fill:#ff0000"/>').content.includes('1 0 0 rg'));
    assert.ok(draw('<rect width="1" height="1" fill="blue" style="fill:#ff0000"/>').content.includes('1 0 0 rg'));
  });

  it('inherits fill, stroke and opacity from groups', () => {
    const { content } = draw('<g fill="red" stroke="blue" stroke-width="3" opacity="0.5"><rect width="1" height="1"/><rect width="1" height="1" fill="inherit"/></g>');
    assert.equal(content.split('\n').filter((l) => l === '/GS1 gs').length, 2);
    assert.equal(content.split('\n').filter((l) => l === '3 w 0 J 0 j').length, 2);
    assert.equal(content.split('\n').filter((l) => l === 'B').length, 2);
  });

  it('counts a paint it cannot use as skipped', () => {
    assert.equal(draw('<rect width="1" height="1" fill="currentColor"/>').skipped, 1);
    assert.equal(draw('<rect width="1" height="1" fill="none" stroke="url(#g)"/>').skipped, 1);
    assert.equal(draw('<rect width="1" height="1" fill="none" stroke="what"/>').skipped, 1);
    assert.equal(draw('<rect width="1" height="1" fill="url(#missing)"/>').skipped, 1);
  });
});

describe('svgToPdf: stroke parameters and opacity', () => {
  it('writes the width, caps, joins and dashes', () => {
    const base = '<path d="M0 0L1 1" fill="none" stroke="red"';
    assert.ok(draw(`${base} stroke-width="2.5" stroke-linecap="round" stroke-linejoin="bevel"/>`).content.includes('2.5 w 1 J 2 j\n[] 0 d'));
    assert.ok(draw(`${base} stroke-linecap="square" stroke-linejoin="round"/>`).content.includes('1 w 2 J 1 j'));
    assert.ok(draw(`${base} stroke-linecap="butt" stroke-linejoin="miter"/>`).content.includes('1 w 0 J 0 j'));
    assert.ok(draw(`${base} stroke-dasharray="4 2"/>`).content.includes('[4 2] 0 d'));
    assert.ok(draw(`${base} stroke-dasharray="4,2,1"/>`).content.includes('[4 2 1] 0 d'));
    assert.ok(draw(`<g stroke-dasharray="4 2">${base} stroke-dasharray="none"/></g>`).content.includes('[] 0 d'));
    assert.ok(draw(`<g stroke-dasharray="4 2">${base} stroke-dasharray="-1 2"/></g>`).content.includes('[4 2] 0 d'));
    assert.ok(draw(`${base} stroke-dasharray="x"/>`).content.includes('[] 0 d'));
  });

  it('turns opacities into graphics states shared by name', () => {
    const alphas = new AlphaStates();
    const one = draw('<rect width="1" height="1" fill-opacity="0.5" stroke="red" stroke-opacity="0.25"/>', undefined, alphas);
    assert.ok(one.content.includes('/GS1 gs'));
    const two = draw('<rect width="1" height="1" fill="rgba(0,0,0,0.5)" stroke="red" stroke-opacity="0.25"/><rect width="1" height="1" opacity="50%"/>', undefined, alphas);
    assert.ok(two.content.includes('/GS1 gs'));
    assert.ok(two.content.includes('/GS2 gs'));
    assert.deepEqual(alphas.entries, [
      { name: 'GS1', fill: 0.5, stroke: 0.25 },
      { name: 'GS2', fill: 0.5, stroke: 1 },
    ]);
    assert.equal(alphas.name(0.501, 0.25), 'GS1');
  });

  it('has no graphics state for a fully opaque drawing', () => {
    const alphas = new AlphaStates();
    draw('<rect width="1" height="1" fill="red" opacity="1" fill-opacity="bad"/>', undefined, alphas);
    assert.deepEqual(alphas.entries, []);
  });
});

describe('svgToPdf: transforms and clipping', () => {
  it('applies the transform of a group and of an element', () => {
    const { content, skipped } = draw('<g transform="translate(5 6)"><rect width="1" height="1" transform="scale(2)" fill="red"/></g>');
    assert.ok(content.includes('q\n1 0 0 1 5 6 cm\nq\n2 0 0 2 0 0 cm'));
    assert.equal(skipped, 0);
  });

  it('counts a transform it cannot read as skipped and goes on without it', () => {
    const result = draw('<g transform="wobble(1)"><rect width="1" height="1" transform="x" fill="red"/><text transform="y">a</text></g>');
    assert.equal(result.skipped, 3);
    assert.ok(!result.content.includes(' cm\nq\n1 0 0 rg'));
  });

  it('clips with the path of a clipPath, in the space of the element, children transforms included', () => {
    const defs = '<defs><clipPath id="c1"><path d="M0 0L9 0L9 9Z"/><rect x="1" y="1" width="2" height="2" transform="translate(10 10)"/></clipPath></defs>';
    const { content, skipped } = draw(`${defs}<g clip-path="url(#c1)" transform="translate(1 1)"><rect width="1" height="1" fill="red"/></g>`);
    assert.ok(content.includes('q\n1 0 0 1 1 1 cm\n0 0 m\n9 0 l\n9 9 l\nh\n11 11 m\n13 11 l\n13 13 l\n11 13 l\nh\nW n'));
    assert.equal(skipped, 0);
  });

  it('clips a shape and a text directly', () => {
    const defs = '<defs><clipPath id="c1"><circle cx="5" cy="5" r="5"/></clipPath><clipPath id="c2"><rect width="3" height="3"/></clipPath></defs>';
    const result = draw(`${defs}<rect width="1" height="1" fill="red" clip-path="url(#c1)"/><text clip-path="url(#c2)">x</text>`);
    assert.equal(lines(result).filter((l) => l === 'W n').length, 2);
  });

  it('clips to nothing for a clipPath with no shape, and counts a missing or unusable reference as skipped', () => {
    assert.ok(draw('<defs><clipPath id="e"><g/></clipPath></defs><g clip-path="url(#e)"/>').content.includes('0 0 0 0 re\nW n'));
    assert.equal(draw('<g clip-path="url(#nope)"/>').skipped, 1);
    assert.equal(draw('<g clip-path="junk"/>').skipped, 1);
    assert.equal(draw('<g clip-path="none"/>').skipped, 0);
  });
});

describe('svgToPdf: text', () => {
  const place = (text: string, extra = ''): string => `<text x="10" y="20" style="font-size:10px" ${extra}>${text}</text>`;

  it('draws Helvetica text upright under the flipped axis', () => {
    const { content } = draw(place('Hi', 'fill="#ff0000"'));
    assert.ok(content.includes('BT\n/F1 10 Tf\n1 0 0 rg\n1 0 0 -1 10 20 Tm\n(Hi) Tj\nET'));
  });

  it('draws bold text and reads the size and weight from attributes or style', () => {
    assert.ok(draw(place('a', 'font-weight="bold"')).content.includes('/F2 10 Tf'));
    assert.ok(draw('<text style="font-size:8px;font-weight:700">a</text>').content.includes('/F2 8 Tf'));
    assert.ok(draw('<text font-size="9" font-weight="bolder">a</text>').content.includes('/F2 9 Tf'));
    assert.ok(draw('<text font-weight="normal">a</text>').content.includes('/F1 16 Tf'));
    assert.ok(draw('<g font-weight="bold"><text font-weight="400">a</text></g>').content.includes('/F1 16 Tf'));
  });

  it('anchors the text by its width', () => {
    const width = textWidth('Total', 'regular', 10);
    const at = (anchor: string): string => draw(place('Total', `text-anchor="${anchor}"`)).content;
    assert.ok(at('start').includes('1 0 0 -1 10 20 Tm'));
    assert.ok(at('middle').includes(`1 0 0 -1 ${(10 - width / 2).toFixed(3).replace(/\.?0+$/, '')} 20 Tm`));
    assert.ok(at('end').includes(`1 0 0 -1 ${(10 - width).toFixed(3).replace(/\.?0+$/, '')} 20 Tm`));
    assert.ok(draw(`<g text-anchor="end">${place('Total')}</g>`).content.includes(`1 0 0 -1 ${(10 - width).toFixed(3).replace(/\.?0+$/, '')} 20 Tm`));
    assert.ok(at('bogus').includes('1 0 0 -1 10 20 Tm'));
  });

  it('moves the baseline for dominant-baseline', () => {
    const at = (baseline: string): string => draw(place('a', `dominant-baseline="${baseline}"`)).content;
    assert.ok(at('central').includes('10 23.5 Tm'));
    assert.ok(at('middle').includes('10 22.6 Tm'));
    assert.ok(at('hanging').includes('10 27.2 Tm'));
    assert.ok(at('text-before-edge').includes('10 29 Tm'));
    assert.ok(at('ideographic').includes('10 17.9 Tm'));
    assert.ok(at('alphabetic').includes('10 20 Tm'));
    assert.ok(draw(place('a')).content.includes('10 20 Tm'));
  });

  it('escapes the text, writes WinAnsi bytes and collapses white space', () => {
    assert.ok(draw(place('a (b)\n\t c &amp; €')).content.includes('(a \\(b\\) c & \\200) Tj'));
    assert.ok(draw(place('  spaced   out  ')).content.includes('(spaced out) Tj'));
  });

  it('draws nothing for an empty text and uses the opacity of the fill', () => {
    assert.ok(!draw(place('   ')).content.includes('BT'));
    assert.ok(!draw('<text/>').content.includes('BT'));
    const alphas = new AlphaStates();
    assert.ok(draw(place('a', 'fill-opacity="0.5"'), undefined, alphas).content.includes('/GS1 gs'));
  });

  it('draws tspans at their own position, the pen moving on after each run', () => {
    const wide = textWidth('ab', 'regular', 10);
    const { content, skipped } = draw(
      '<text x="1" y="2" style="font-size:10px" dominant-baseline="central">ab<tspan dx="3" dy="4">cd</tspan><tspan x="50" y="60" font-weight="bold" dominant-baseline="hanging">ef</tspan>tail<tspan> </tspan></text>',
    );
    assert.equal(skipped, 0);
    const tm = content.split('\n').filter((l) => l.endsWith(' Tm'));
    assert.equal(tm.length, 4);
    assert.equal(tm[0], '1 0 0 -1 1 5.5 Tm');
    assert.equal(tm[1], `1 0 0 -1 ${(1 + wide + 3).toFixed(3).replace(/\.?0+$/, '')} 9.5 Tm`);
    assert.equal(tm[2], '1 0 0 -1 50 67.2 Tm');
    assert.ok(content.includes('/F2 10 Tf'));
    assert.ok(tm[3]?.startsWith('1 0 0 -1 '));
  });

  it('counts a child that is not text as skipped, and a text with a paint it cannot use', () => {
    assert.equal(draw('<text>a<rect/>b</text>').skipped, 1);
    assert.ok(draw('<text><tspan>a<tspan>b</tspan></tspan></text>').content.includes('(ab) Tj'));
    assert.equal(draw('<text fill="url(#nope)">a</text>').skipped, 1);
    assert.equal(draw('<text fill="none">a</text>').skipped, 0);
    assert.ok(!draw('<text fill="none">a</text>').content.includes('BT'));
  });

  it('does not paint a gradient on text', () => {
    const defs = '<defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs>';
    const result = draw(`${defs}<text fill="url(#g)">a</text>`);
    assert.equal(result.skipped, 1);
    assert.ok(!result.content.includes('BT'));
  });
});

describe('svgToPdf: gradients', () => {
  const gradient = (attrs: string, stops: string): string => `<defs><linearGradient id="g" ${attrs}>${stops}</linearGradient></defs>`;
  const stops = '<stop offset="0%" stop-color="rgb(255,0,0)"/><stop offset="100%" stop-color="#0000ff"/>';

  it('paints a bounding box gradient as strips under the clip of the shape', () => {
    const { content, skipped } = draw(`${gradient('x1="0" y1="0" x2="0" y2="1"', stops)}<rect x="10" y="20" width="30" height="40" fill="url(#g)"/>`);
    assert.equal(skipped, 0);
    assert.ok(content.includes('W n\nq\n30 0 0 40 10 20 cm\n'));
    const fills = lines({ content, skipped }).filter((l) => l.endsWith(' l f'));
    assert.equal(fills.length, 48);
    const colors = lines({ content, skipped }).filter((l) => l.endsWith(' rg'));
    assert.equal(colors[0], '0.99 0 0.01 rg');
    assert.equal(colors[47], '0.01 0 0.99 rg');
  });

  it('keeps the stroke of a shape filled with a gradient', () => {
    const { content } = draw(`${gradient('', stops)}<rect width="3" height="3" fill="url(#g)" stroke="red" fill-rule="evenodd" fill-opacity="0.5"/>`);
    assert.ok(content.includes('W* n'));
    assert.ok(content.includes('/GS1 gs'));
    assert.ok(content.includes('1 0 0 RG\n1 w 0 J 0 j\n[] 0 d\n0 0 m'));
    assert.ok(content.endsWith('S\nQ\nQ\nQ'));
  });

  it('paints a user space gradient with percentages, offsets in order and stops it cannot read left out', () => {
    const odd = '<stop offset="50%" stop-color="red"/><stop offset="0.2" stop-color="blue"/><stop offset="2" stop-color="bogus"/><stop offset="x"/>';
    const { content, skipped } = draw(`${gradient('gradientUnits="userSpaceOnUse" x1="0%" y1="0" x2="100" y2="0"', odd)}<path d="M0 0H10V10H0Z" fill="url(#g)"/>`);
    assert.equal(skipped, 0);
    assert.equal(lines({ content, skipped }).filter((l) => l.endsWith(' l f')).length, 48);
    assert.ok(!content.includes(' cm\n0 0 0 rg'));
  });

  it('paints the last color when the gradient vector has no length', () => {
    const { content } = draw(`${gradient('x1="0.5" y1="0.5" x2="0.5" y2="0.5"', stops)}<rect x="1" y="1" width="4" height="4" fill="url(#g)"/>`);
    assert.ok(content.includes('0 0 1 rg\n0 0 6 6 re f'));
  });

  it('works with a single stop and a stop offset past the end', () => {
    const one = draw(`${gradient('', '<stop stop-color="red"/>')}<rect width="2" height="2" fill="url(#g)"/>`);
    assert.ok(one.content.includes('1 0 0 rg'));
    const early = draw(`${gradient('', '<stop offset="0.3" stop-color="red"/>')}<rect width="2" height="2" fill="url(#g)"/>`);
    assert.ok(early.content.includes('1 0 0 rg'));
  });

  it('counts what it cannot draw as skipped', () => {
    assert.equal(draw(`${gradient('', '')}<rect width="2" height="2" fill="url(#g)"/>`).skipped, 1);
    assert.equal(draw(`${gradient('', '<stop stop-color="nope"/>')}<rect width="2" height="2" fill="url(#g)"/>`).skipped, 1);
    assert.equal(draw(`${gradient('gradientTransform="rotate(45)"', stops)}<rect width="2" height="2" fill="url(#g)"/>`).skipped, 1);
    assert.equal(draw(`${gradient('', stops)}<line x1="0" y1="0" x2="0" y2="0" fill="url(#g)" stroke="red"/>`).skipped, 0);
    const flat = draw(`${gradient('', stops)}<polyline points="0 0 5 0" fill="url(#g)"/>`);
    assert.equal(flat.skipped, 1);
    assert.equal(draw('<defs><radialGradient id="r"/></defs><rect width="2" height="2" fill="url(#r)"/>').skipped, 1);
    assert.equal(draw(`${gradient('', stops)}<rect width="2" height="2" fill="url(#g)" fill-opacity="0"/>`).skipped, 0);
  });

  it('draws the gradient of a curved path from the points of its curves', () => {
    const { content } = draw(`${gradient('', stops)}<circle cx="5" cy="5" r="4" fill="url(#g)"/>`);
    assert.ok(content.includes('8 0 0 8 1 1 cm'));
  });
});

describe('svgToPdf: what it leaves out', () => {
  it('ignores definitions, styles and titles without counting them', () => {
    const result = draw('<title>t</title><desc>d</desc><metadata/><style><![CDATA[.a:hover{fill:red}]]></style><defs><filter id="f"/></defs>');
    assert.equal(result.skipped, 0);
  });

  it('counts unsupported elements, and never throws on them', () => {
    const result = draw('<image href="x"/><foreignObject><div/></foreignObject><use href="#a"/><mask/><g><pattern/></g>');
    assert.equal(result.skipped, 5);
  });

  it('draws a nested svg like a group', () => {
    assert.ok(draw('<svg><rect width="1" height="1" fill="red"/></svg>').content.includes('1 0 0 rg'));
  });
});
