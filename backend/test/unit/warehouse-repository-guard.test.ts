import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

/**
 * The repository of the movements of the warehouse (steps MG1 and MG2) never inserts or deletes a movement, and changes an existing one only inside `floodCloud`, the container this backend owns. On the products it writes only what the warehouse owns: the cost record
 * (`lastAveragePrice`, as a whole) and the suppliers of a product (`suppliers`, with targeted updates).
 */
describe('the repository of the movements of the warehouse', () => {
  it('only reads, and writes only the floodCloud of an existing movement and the costs and the suppliers of a product', async () => {
    const text = (await readFile(new URL('../../src/modules/warehouse/warehouse.repository.ts', import.meta.url), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    assert.equal(/\.(?:insert|delete|replace|bulkWrite|findOneAnd)|\$(?:out|merge)/.test(text), false);
    const updates = [...text.matchAll(/(\w+\([^)]*\)|\w+)\.updateOne\((.*)\)/g)];
    const onMovements = updates.filter(([, receiver]) => receiver!.startsWith('movements'));
    const onProducts = updates.filter(([, receiver]) => !receiver!.startsWith('movements'));
    assert.equal(onMovements.length, 3);
    assert.equal(onProducts.length, 4);
    for (const [line] of onMovements) {
      const sets = [...line.matchAll(/'([A-Za-z.]+)': /g)].map((match) => match[1]!);
      assert.ok(sets.length > 0 && sets.every((key) => key.startsWith('floodCloud.')), line);
    }
    for (const [line] of onProducts) {
      assert.ok(/lastAveragePrice|suppliers|\$set: set \}/.test(line) && !/quantity|\$inc/.test(line), line);
    }
  });
});
