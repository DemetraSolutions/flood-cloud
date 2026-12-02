import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MCP_MAX_TEXT, cleanData, cleanText } from '../../src/modules/mcp/mcp.clean.ts';

describe('cleanText', () => {
  it('removes the controls, the line breaks, the bidirectional overrides and the zero-width characters, and nothing else', () => {
    assert.equal(cleanText('Bar\u202Eevil\ncafe\r\tx\u200Bz\u0000\u0085\u2028\uFEFF end'), 'Barevilcafexz end');
    assert.equal(cleanText('Caffè Città €'), 'Caffè Città €');
    assert.equal(cleanText(''), '');
  });

  it('cuts at 200 characters without splitting a surrogate pair', () => {
    assert.equal(cleanText('x'.repeat(500)).length, MCP_MAX_TEXT);
    const cut = cleanText(`${'x'.repeat(199)}\u{1F600}`);
    assert.equal(cut, 'x'.repeat(199));
    assert.equal(cut.isWellFormed(), true);
  });
});

describe('cleanData', () => {
  it('cleans every string at any depth, keeps the other scalars and the keys, and drops what is not JSON or too deep', () => {
    const dirty = { a: 'x\u202E', list: ['y\n', { deep: 'z\u200B', n: 1, ok: true, nothing: null }], long: 'w'.repeat(300), fn: () => 1, undef: undefined, 'k\u202E': 'kept key' };
    const clean = cleanData(dirty) as Record<string, unknown>;
    assert.deepEqual(clean['a'], 'x');
    assert.deepEqual(clean['list'], ['y', { deep: 'z', n: 1, ok: true, nothing: null }]);
    assert.equal((clean['long'] as string).length, 200);
    assert.deepEqual([clean['fn'], clean['undef']], [null, null]);
    assert.equal(clean['k\u202E'], 'kept key');
    let nested: unknown = 'bottom';
    for (let level = 0; level < 40; level += 1) {
      nested = [nested];
    }
    let walk: unknown = cleanData(nested);
    let depth = 0;
    while (Array.isArray(walk)) {
      walk = walk[0];
      depth += 1;
    }
    assert.deepEqual([depth, walk], [32, null]);
  });
});
