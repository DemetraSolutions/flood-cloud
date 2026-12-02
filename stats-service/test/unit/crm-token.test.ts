import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TokenRejectedError, createTokenVerifier } from '../../src/auth/internal-token.ts';
import { TEST_KEYS } from '../helpers/env.ts';
import { hexId, signToken } from '../helpers/keys.ts';
import type { TokenParts } from '../helpers/keys.ts';

const NOW = 1_800_000_000_000;
const verifier = () => createTokenVerifier({ keys: new Map([['k1', TEST_KEYS.publicKey]]), clusters: new Set(['cluster0']), now: () => NOW });
const crm = { contactData: true, margin: false, profilingMonths: 12 };
const crmCtx = (extra: Record<string, unknown> = {}): TokenParts => ({ nowSeconds: NOW / 1000, ctx: { family: 'crm', crm, ...extra } });

function check(parts: TokenParts): ReturnType<ReturnType<typeof verifier>['verify']> {
  const { token, method, target, body } = signToken(TEST_KEYS, { nowSeconds: NOW / 1000, ...parts });
  return verifier().verify({ authorization: `Bearer ${token}`, method, target, rawBody: Buffer.from(body) });
}

function rejected(parts: TokenParts, reason: RegExp): void {
  assert.throws(
    () => check(parts),
    (error: unknown) => error instanceof TokenRejectedError && reason.test(error.reason),
  );
}

test('a crm token carries its three inclusions, frozen; a stats token has none', () => {
  const context = check(crmCtx());
  assert.equal(context.family, 'crm');
  assert.deepEqual(context.crm, crm);
  assert.ok(Object.isFrozen(context.crm));
  assert.deepEqual(check(crmCtx({ crm: { contactData: false, margin: true, profilingMonths: 36 }, actor: { kind: 'user', id: hexId('b'), role: 'PA' } })).crm, { contactData: false, margin: true, profilingMonths: 36 });
  const stats = check({ nowSeconds: NOW / 1000 });
  assert.equal(stats.family, 'stats');
  assert.equal(stats.crm, null);
});

test('the family is exact: unknown, missing, and the crm key present only for crm', () => {
  rejected({ ctx: { family: 'other' } }, /family/);
  rejected({ ctx: { family: 5 } }, /family/);
  rejected({ omitPayload: [], ctx: { family: undefined } }, /family/);
  // a stats token with a crm key, a crm token without one
  rejected({ ctx: { family: 'stats', crm } }, /ctx/);
  rejected({ ctx: { family: 'crm' } }, /ctx has missing/);
});

test('the crm inclusions are validated exactly', () => {
  rejected(crmCtx({ crm: null }), /ctx.crm is not an object/);
  rejected(crmCtx({ crm: { ...crm, extra: 1 } }), /ctx.crm/);
  rejected(crmCtx({ crm: { contactData: true, margin: false } }), /ctx.crm/);
  rejected(crmCtx({ crm: { ...crm, contactData: 'yes' } }), /booleans/);
  rejected(crmCtx({ crm: { ...crm, margin: 1 } }), /booleans/);
  for (const months of [0, 37, 1.5, '12', null, Number.NaN]) {
    rejected(crmCtx({ crm: { ...crm, profilingMonths: months } }), /profilingMonths/);
  }
  assert.equal(check(crmCtx({ crm: { ...crm, profilingMonths: 1 } })).crm?.profilingMonths, 1);
});

test('a crm token is for a user of role SA, CA or PA, and never has UM', () => {
  for (const role of ['PSA', 'D', 'E']) {
    rejected(crmCtx({ actor: { kind: 'user', id: hexId('b'), role } }), /role|SA, CA or PA/);
  }
  rejected(crmCtx({ actor: { kind: 'mcp', id: hexId('b'), role: 'SA' } }), /SA, CA or PA/);
  rejected(crmCtx({ um: true }), /UM/);
  for (const role of ['SA', 'CA', 'PA']) {
    assert.equal(check(crmCtx({ actor: { kind: 'user', id: hexId('b'), role } })).actor.role, role);
  }
});
