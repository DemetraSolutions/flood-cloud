import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const CRM = new URL('../../src/crm/', import.meta.url);
const source = (name: string): string => readFileSync(new URL(name, CRM), 'utf8');
/** What a file imports, as written (type imports included). */
const importsOf = (name: string): string[] => [...source(name).matchAll(/from '([^']+)'/g)].map((match) => match[1] as string).sort();

/**
 * The trends are made for a client that must never learn who a customer is, so what they may import is a CLOSED list: a new import is a decision made here, not by accident. Nothing of the directory,
 * the card, the birthdays list, the previews (which have samples with names), the files, the cursor or the text of names is on it.
 */
test('the arithmetic of the anonymity imports nothing but exact decimals', () => {
  assert.deepEqual(importsOf('anonymity.ts'), ['../semantic/decimal.ts', '../semantic/decimal.ts']);
});

test('the trends import a closed list of modules, none of which reads or shows a name', () => {
  assert.deepEqual(
    [...new Set(importsOf('trends.ts'))],
    [
      '../http/errors.ts',
      '../semantic/decimal.ts',
      '../semantic/scope.ts',
      './anonymity.ts',
      './contacts.ts',
      './dates.ts',
      './overview.ts',
      './profile.ts',
      './rfm.ts',
      './scan.ts',
      './service.ts',
      './tag-run.ts',
      './tagging.ts',
      './trends-schema.ts',
    ],
  );
});

test('the trends never use the name of a customer, the sample of a preview, the earned candidates', () => {
  for (const file of ['trends.ts', 'anonymity.ts', 'trends-schema.ts']) {
    const text = source(file);
    for (const forbidden of [/\bnameOf\b/, /\bnameKey\b/, /\bdisplayName\b/, /\bnormalizeName\b/, /\.earned\(/, /\.answer\(/, /\bcandidatesOf\b/, /\bsample\b/i, /\bcrm_customer_tags\b/]) {
      assert.ok(!forbidden.test(text), `${file} uses ${String(forbidden)}`);
    }
  }
  // a candidate of the evaluation has no name
  assert.match(source('trends.ts'), /name: null/);
});
