import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MCP_HIDDEN_USER, MCP_MAX_TEXT, cleanData, cleanText, withoutCustomerFields, withoutHiddenUsers } from '../../src/modules/mcp/mcp.clean.ts';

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

describe('withoutHiddenUsers', () => {
  it('gives every hidden user the id `__hidden__` and no label or flag, for the four user dimensions, at any depth, and leaves the others as they are', () => {
    const input = {
      rows: [
        { operator: 'o1', operatorLabel: 'Ann', operatorHidden: true, revenue: 1 },
        { tableUser: 't1', tableUserLabel: 'Bob', tableUserHidden: true },
        { deliveryUser: 'd1', deliveryUserLabel: 'Cy', deliveryUserHidden: true },
        { sentBy: 's1', sentByLabel: 'Di', sentByHidden: true },
        { operator: 'o2', operatorLabel: 'Eve', revenue: 2 },
        { operator: 'o3', operatorLabel: 'Fay', operatorHidden: false },
        { operatorHidden: true, operatorLabel: 'Gil' },
        { nested: { deep: [{ operator: 'o4', operatorHidden: true, operatorLabel: 'Hal' }] } },
      ],
      n: 5,
      text: 'x',
      nothing: null,
    };
    const copy = withoutHiddenUsers(input);
    assert.deepEqual(copy, {
      rows: [
        { operator: MCP_HIDDEN_USER, revenue: 1 },
        { tableUser: MCP_HIDDEN_USER },
        { deliveryUser: MCP_HIDDEN_USER },
        { sentBy: MCP_HIDDEN_USER },
        { operator: 'o2', operatorLabel: 'Eve', revenue: 2 },
        { operator: 'o3', operatorLabel: 'Fay', operatorHidden: false },
        {},
        { nested: { deep: [{ operator: MCP_HIDDEN_USER }] } },
      ],
      n: 5,
      text: 'x',
      nothing: null,
    });
    assert.equal(JSON.stringify(input).includes('o1'), true, 'the input is not changed');
    assert.equal(withoutHiddenUsers('text'), 'text');
    assert.equal(withoutHiddenUsers(null), null);
  });

  it('hides the hidden rows of the advanced report: the key and the label go, the flag goes', () => {
    assert.deepEqual(withoutHiddenUsers({ rows: [{ key: 'u1', label: 'Ann', hidden: true, values: { revenue: 1 } }, { key: 'u2', label: 'Bob', values: {} }, { hidden: true, label: 'Cy' }, { key: 'k', hidden: false }] }), {
      rows: [{ key: MCP_HIDDEN_USER, values: { revenue: 1 } }, { key: 'u2', label: 'Bob', values: {} }, { hidden: true, label: 'Cy' }, { key: 'k', hidden: false }],
    });
  });

  it('stops where cleanData stops: what is nested deeper than 32 levels is returned as it is (and dropped by cleanData after it)', () => {
    let nested: unknown = { operator: 'x', operatorHidden: true };
    for (let level = 0; level < 40; level += 1) {
      nested = [nested];
    }
    let walk: unknown = cleanData(withoutHiddenUsers(nested));
    let depth = 0;
    while (Array.isArray(walk)) {
      walk = walk[0];
      depth += 1;
    }
    assert.deepEqual([depth, walk], [32, null]);
  });
});

describe('withoutCustomerFields', () => {
  it('takes out customer, customerLabel and customers at any depth, in objects and in lists, and keeps everything else as it is', () => {
    const dirty = {
      meta: { filters: { customers: 2, operators: 1 }, places: [{ id: 'p', customer: 'x' }] },
      results: { q: { rows: [{ customer: 'c1', customerLabel: 'Mario', revenue: 3, customersCount: 2, customerId: 'kept: another name' }, { place: 'p', nested: [[{ customers: ['a'], n: null, ok: true, s: 'text' }]] }] } },
    };
    assert.deepEqual(withoutCustomerFields(dirty), {
      meta: { filters: { operators: 1 }, places: [{ id: 'p' }] },
      results: { q: { rows: [{ revenue: 3, customersCount: 2, customerId: 'kept: another name' }, { place: 'p', nested: [[{ n: null, ok: true, s: 'text' }]] }] } },
    });
    // a copy: what it was given is not changed
    assert.equal(Object.hasOwn(dirty.results.q.rows[0]!, 'customer'), true);
    // scalars and null go through
    assert.deepEqual([withoutCustomerFields('x'), withoutCustomerFields(5), withoutCustomerFields(null), withoutCustomerFields(true), withoutCustomerFields(undefined)], ['x', 5, null, true, undefined]);
  });

  it('is closed in doubt: what is nested deeper than the cleaning reaches is null, never the value as it is', () => {
    let nested: unknown = { customer: 'secret', label: 'bottom' };
    for (let level = 0; level < 40; level += 1) {
      nested = [nested];
    }
    let walk: unknown = withoutCustomerFields(nested);
    let depth = 0;
    while (Array.isArray(walk)) {
      walk = walk[0];
      depth += 1;
    }
    assert.deepEqual([depth, walk], [32, null]);
    let objects: unknown = { customer: 'secret' };
    for (let level = 0; level < 40; level += 1) {
      objects = { next: objects };
    }
    assert.equal(JSON.stringify(withoutCustomerFields(objects)).includes('secret'), false);
  });
});
