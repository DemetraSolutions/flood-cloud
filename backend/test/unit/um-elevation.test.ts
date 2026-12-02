import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isUmActive } from '../../src/shared/security/um-elevation.ts';

describe('isUmActive', () => {
  const now = Date.parse('2026-11-30T10:00:00.000Z');

  it('is active only while the end of the elevation is in the future', () => {
    assert.equal(isUmActive(new Date(now + 1), now), true);
    assert.equal(isUmActive(new Date(now), now), false, 'the instant of the end is already over');
    assert.equal(isUmActive(new Date(now - 1), now), false);
  });

  it('is not active for a session that never had one', () => {
    assert.equal(isUmActive(null, now), false);
    assert.equal(isUmActive(undefined, now), false);
  });
});
