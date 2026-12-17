import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { ConfigError, loadConfig } from '../../src/config.ts';
import { memoryActivityLog, memoryRateLimitMount } from '../helpers/activity.ts';
import { validEnv } from '../helpers/app.ts';
import { defineRoute, mountRoutes } from '../../src/shared/http/routes.ts';
import { createPasswordRecheck } from '../../src/shared/security/password-recheck.ts';
import { MAX_ALLOWLIST_ENTRIES, ipAllowed, parseAllowlistEntry } from '../../src/shared/security/ip-allowlist.ts';
import { INTEGRATOR_PERMISSIONS, isIntegratorPermission } from '../../src/shared/security/rbac/integrator-permissions.ts';
import { requireIntegratorPermission } from '../../src/shared/security/scope/integrator-guards.ts';
import { SECRET_PREFIXES, generateSecret, parseSecret } from '../../src/shared/security/secrets.ts';
import { frozenSet } from '../../src/shared/security/frozen.ts';
import { redact } from '../../src/shared/logging/logger.ts';
import { partnerTokenUrlOf } from '../../src/modules/partner/partner.urls.ts';
import { assertionSignatureIsValid, assertionTimesAreValid } from '../../src/modules/partner/partner.assertion.ts';
import { ObjectId } from 'mongodb';
import { AppError } from '../../src/shared/http/errors.ts';
import { Secret } from '../../src/shared/security/secret.ts';

describe('the allowlist of addresses', () => {
  it('reads an address or a CIDR range of either family and nothing else', () => {
    assert.deepEqual(parseAllowlistEntry('203.0.113.7'), { address: '203.0.113.7', family: 'ipv4', prefix: 32 });
    assert.deepEqual(parseAllowlistEntry('203.0.113.0/24'), { address: '203.0.113.0', family: 'ipv4', prefix: 24 });
    assert.deepEqual(parseAllowlistEntry('2001:db8::/32'), { address: '2001:db8::', family: 'ipv6', prefix: 32 });
    assert.deepEqual(parseAllowlistEntry('::1'), { address: '::1', family: 'ipv6', prefix: 128 });
    for (const bad of ['', 'localhost', '203.0.113.0/33', '2001:db8::/129', '1.2.3', '999.1.1.1', '1.2.3.4/', '1.2.3.4/x', '1.2.3.4 ']) {
      assert.equal(parseAllowlistEntry(bad), null, bad);
    }
    assert.equal(MAX_ALLOWLIST_ENTRIES, 20);
  });

  it('allows everything without a list and checks the client address against the list otherwise', () => {
    assert.equal(ipAllowed(null, undefined), true);
    assert.equal(ipAllowed(['203.0.113.0/24'], '203.0.113.9'), true);
    assert.equal(ipAllowed(['203.0.113.0/24'], '203.0.114.9'), false);
    assert.equal(ipAllowed(['203.0.113.0/24'], '2001:db8::1'), false);
    assert.equal(ipAllowed(['2001:db8::/32'], '2001:db8::1'), true);
    assert.equal(ipAllowed(['2001:db8::/32'], '203.0.113.9'), false);
    assert.equal(ipAllowed(['203.0.113.0/24'], '::ffff:203.0.113.9'), true);
    assert.equal(ipAllowed(['203.0.113.0/24'], undefined), false);
    assert.equal(ipAllowed(['203.0.113.0/24'], 'not-an-ip'), false);
    // An entry that cannot be read never widens the list (and an empty list allows nobody).
    assert.equal(ipAllowed(['garbage'], '203.0.113.9'), false);
    assert.equal(ipAllowed([], '203.0.113.9'), false);
  });
});

describe('the permissions of the integrators', () => {
  it('are a closed catalog of three', () => {
    assert.deepEqual([...INTEGRATOR_PERMISSIONS], ['tableBills:read', 'tablePayments:read', 'tablePayments:write']);
    assert.equal(isIntegratorPermission('tableBills:read'), true);
    assert.equal(isIntegratorPermission('places:read'), false);
    assert.equal(isIntegratorPermission(5), false);
  });

  it('are required by the guard from the maximum of the principal; a route with null asks none; no principal is 401', () => {
    const run = (permission: Parameters<typeof requireIntegratorPermission>[0], max?: string[]) => {
      let passed = false;
      requireIntegratorPermission(permission)({} as never, { locals: max === undefined ? {} : { integrator: { maxPermissions: frozenSet(max) } } } as never, () => void (passed = true));
      return passed;
    };
    assert.equal(run('tableBills:read', ['tableBills:read']), true);
    assert.equal(run(null, []), true);
    assert.throws(() => run('tablePayments:write', ['tableBills:read']), { code: 'FORBIDDEN' });
    assert.throws(() => run(null), { code: 'UNAUTHENTICATED' });
  });
});

describe('the prefix of the access tokens of the integrators', () => {
  it('is fc_iat_, 43 characters of body, and no other prefix accepts it', () => {
    const token = generateSecret('fc_iat_');
    assert.match(token, /^fc_iat_[A-Za-z0-9_-]{43}$/);
    assert.equal(parseSecret(token, 'fc_iat_'), token);
    for (const other of SECRET_PREFIXES.filter((prefix) => prefix !== 'fc_iat_')) {
      assert.equal(parseSecret(token, other), null, other);
      assert.equal(parseSecret(generateSecret(other), 'fc_iat_'), null, other);
    }
  });

  it('is redacted from the logs, wherever it is, and so is the assertion field', () => {
    const token = generateSecret('fc_iat_');
    const value = JSON.stringify(redact({ note: `DPoP ${token}`, nested: { list: [token] }, client_assertion: 'a.b.c', clientAssertion: 'a.b.c', ok: 'fine' }));
    assert.equal(value.includes(token), false);
    assert.equal(value.includes('a.b.c'), false);
    assert.ok(value.includes('fine'));
  });
});

describe('the settings of the partner API', () => {
  it('have defaults and refuse what is outside the bounds', () => {
    const config = loadConfig(validEnv());
    assert.deepEqual([config.partnerApiDefaultRateLimitPerMinute, config.partnerApiDefaultDailyQuota, config.rateLimitPartnerGroupPerMinute, config.rateLimitUnauthenticatedPartnerPerIp, config.rateLimitPartnerTokenPerIp, config.rateLimitPartnerTokenPerIntegrator, config.rateLimitIntegratorAdminPerUser], [60, 10_000, 60, 300, 60, 30, 20]);
    const custom = loadConfig(validEnv({ PARTNER_API_DEFAULT_RATE_LIMIT_PER_MINUTE: '6000', PARTNER_API_DEFAULT_DAILY_QUOTA: '10000000', RATE_LIMIT_PARTNER_GROUP_PER_MINUTE: '5', RATE_LIMIT_UNAUTHENTICATED_PARTNER_PER_IP: '6', RATE_LIMIT_PARTNER_TOKEN_PER_IP: '7', RATE_LIMIT_PARTNER_TOKEN_PER_INTEGRATOR: '8', RATE_LIMIT_INTEGRATOR_ADMIN_PER_USER: '9' }));
    assert.deepEqual([custom.partnerApiDefaultRateLimitPerMinute, custom.partnerApiDefaultDailyQuota, custom.rateLimitPartnerGroupPerMinute, custom.rateLimitUnauthenticatedPartnerPerIp, custom.rateLimitPartnerTokenPerIp, custom.rateLimitPartnerTokenPerIntegrator, custom.rateLimitIntegratorAdminPerUser], [6000, 10_000_000, 5, 6, 7, 8, 9]);
    assert.deepEqual([config.rateLimitPartnerCodeMissPerIntegrator, config.rateLimitPartnerCodeMissPerKid], [600, 120]);
    assert.deepEqual([loadConfig(validEnv({ RATE_LIMIT_PARTNER_CODE_MISS_PER_INTEGRATOR: '7', RATE_LIMIT_PARTNER_CODE_MISS_PER_KID: '3' })).rateLimitPartnerCodeMissPerIntegrator], [7]);
    for (const [variable, bad] of [
      ['PARTNER_API_DEFAULT_RATE_LIMIT_PER_MINUTE', '0'],
      ['PARTNER_API_DEFAULT_RATE_LIMIT_PER_MINUTE', '6001'],
      ['PARTNER_API_DEFAULT_DAILY_QUOTA', '0'],
      ['PARTNER_API_DEFAULT_DAILY_QUOTA', '10000001'],
      ['RATE_LIMIT_PARTNER_GROUP_PER_MINUTE', '0'],
      ['RATE_LIMIT_UNAUTHENTICATED_PARTNER_PER_IP', '0'],
      ['RATE_LIMIT_PARTNER_TOKEN_PER_IP', '0'],
      ['RATE_LIMIT_PARTNER_TOKEN_PER_INTEGRATOR', '0'],
      ['RATE_LIMIT_PARTNER_CODE_MISS_PER_INTEGRATOR', '0'],
      ['RATE_LIMIT_PARTNER_CODE_MISS_PER_KID', '0'],
      ['RATE_LIMIT_INTEGRATOR_ADMIN_PER_USER', '0'],
      ['PARTNER_API_DEFAULT_DAILY_QUOTA', 'many'],
    ] as const) {
      assert.throws(() => loadConfig(validEnv({ [variable]: bad })), (error: unknown) => error instanceof ConfigError && error.issues.some((issue) => issue.variable === variable));
    }
  });

  it('have defaults for the payments of the tables, can be changed and refuse what is outside the bounds', () => {
    const config = loadConfig(validEnv());
    assert.deepEqual([config.rateLimitTablePaymentsWritePerIntegrator, config.rateLimitTablePaymentsPerIntegratorPlace, config.rateLimitTablePaymentsPerPlace, config.tablePaymentsMaxAmountCents, config.rateLimitTablePaymentsReadPerIntegrator], [120, 60, 240, 500_000, 600]);
    const custom = loadConfig(validEnv({ RATE_LIMIT_TABLE_PAYMENTS_WRITE_PER_INTEGRATOR: '7', RATE_LIMIT_TABLE_PAYMENTS_PER_INTEGRATOR_PLACE: '8', RATE_LIMIT_TABLE_PAYMENTS_PER_PLACE: '9', TABLE_PAYMENTS_MAX_AMOUNT_CENTS: '12345', RATE_LIMIT_TABLE_PAYMENTS_READ_PER_INTEGRATOR: '5' }));
    assert.deepEqual([custom.rateLimitTablePaymentsWritePerIntegrator, custom.rateLimitTablePaymentsPerIntegratorPlace, custom.rateLimitTablePaymentsPerPlace, custom.tablePaymentsMaxAmountCents, custom.rateLimitTablePaymentsReadPerIntegrator], [7, 8, 9, 12_345, 5]);
    for (const [variable, bad] of [['RATE_LIMIT_TABLE_PAYMENTS_WRITE_PER_INTEGRATOR', '0'], ['RATE_LIMIT_TABLE_PAYMENTS_PER_INTEGRATOR_PLACE', '0'], ['RATE_LIMIT_TABLE_PAYMENTS_PER_PLACE', '0'], ['RATE_LIMIT_TABLE_PAYMENTS_READ_PER_INTEGRATOR', '0'], ['TABLE_PAYMENTS_MAX_AMOUNT_CENTS', '99'], ['TABLE_PAYMENTS_MAX_AMOUNT_CENTS', '100000001'], ['TABLE_PAYMENTS_MAX_AMOUNT_CENTS', 'x']] as const) {
      assert.throws(() => loadConfig(validEnv({ [variable]: bad })), (error: unknown) => error instanceof ConfigError && error.issues.some((issue) => issue.variable === variable), `${variable}=${bad}`);
    }
  });

  it('derive the token URL from the public base URL alone', () => {
    assert.equal(partnerTokenUrlOf('https://api.example.test/api'), 'https://api.example.test/api/partner/v1/oauth/token');
  });
});

describe('the routes of the partner surface', () => {
  const integratorRoute = (overrides: Record<string, unknown> = {}) => defineRoute({ method: 'GET', path: '/me', auth: { kind: 'integrator', permission: null }, handler: () => undefined, ...overrides } as never);
  const options = (extra: Record<string, unknown> = {}) => ({ allowedAuth: ['integrator'] as const, authenticate: () => undefined, rateLimit: memoryRateLimitMount(), ...extra }) as never;
  const message = (routes: ReturnType<typeof integratorRoute>[], mount: object) => {
    try {
      mountRoutes(express.Router(), routes, mount as never);
    } catch (error) {
      return (error as Error).message;
    }
    return assert.fail('expected mountRoutes to throw');
  };

  it('mounts a route with a permission of the catalog or an explicit null', () => {
    mountRoutes(express.Router(), [integratorRoute(), integratorRoute({ path: '/bills', auth: { kind: 'integrator', permission: 'tableBills:read' } })], options());
  });

  it('refuses a missing or foreign permission, extra fields, a missing authentication or rate limit', () => {
    assert.match(message([integratorRoute({ auth: { kind: 'integrator' } })], options()), /integrator route declares a permission/);
    assert.match(message([integratorRoute({ auth: { kind: 'integrator', permission: 'places:read' } })], options()), /integrator route declares a permission/);
    assert.match(message([integratorRoute({ auth: { kind: 'integrator', permission: null, group: true } })], options()), /nothing but its kind, its permission, singleUseProof and readOnly/);
    assert.match(message([integratorRoute()], options({ authenticate: undefined })), /needs an authenticate middleware/);
    assert.match(message([integratorRoute()], options({ rateLimit: undefined })), /needs the rateLimit dependencies/);
    assert.match(message([integratorRoute({ auth: { kind: 'integrator', permission: null, singleUseProof: false } })], options()), /singleUseProof and readOnly are true or absent/);
    assert.match(message([integratorRoute({ auth: { kind: 'integrator', permission: null, readOnly: false } })], options()), /singleUseProof and readOnly are true or absent/);
    assert.match(message([integratorRoute({ method: 'POST', auth: { kind: 'integrator', permission: null, singleUseProof: true, readOnly: true } })], options()), /singleUseProof or readOnly, not both/);
  });

  it('makes every route that is not a GET say whether it writes (singleUseProof) or only reads (readOnly), and marks the single-use ones before the authentication', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      assert.match(message([integratorRoute({ method })], options()), /not a GET declares singleUseProof \(it writes\) or readOnly \(it only reads\)/);
    }
    const seen: unknown[] = [];
    const router = express.Router();
    mountRoutes(
      router,
      [
        integratorRoute({ method: 'POST', path: '/write', auth: { kind: 'integrator', permission: null, singleUseProof: true }, handler: (_req: unknown, res: express.Response) => res.end() }),
        integratorRoute({ method: 'POST', path: '/lookup', auth: { kind: 'integrator', permission: null, readOnly: true }, handler: (_req: unknown, res: express.Response) => res.end() }),
        integratorRoute({ path: '/read', handler: (_req: unknown, res: express.Response) => res.end() }),
      ],
      options({
        authenticate: (_req: unknown, res: express.Response, next: () => void) => {
          seen.push(res.locals.singleUseProof);
          res.locals.integrator = { integratorId: new ObjectId(), maxPermissions: new Set() } as never;
          next();
        },
      }),
    );
    const server = await new Promise<import('node:http').Server>((resolve) => {
      const listening = express().use(router).listen(0, () => resolve(listening));
    });
    try {
      const base = `http://127.0.0.1:${String((server.address() as { port: number }).port)}`;
      const post = (path: string) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      await fetch(`${base}/read`);
      await post('/lookup');
      await post('/write');
      assert.deepEqual(seen, [undefined, undefined, true]);
    } finally {
      server.close();
    }
  });

  it('is refused by every surface that does not allow the kind', () => {
    for (const allowedAuth of [['user'], ['apiKey'], ['anonymous'], ['user', 'store']]) {
      assert.match(message([integratorRoute()], options({ allowedAuth })), /integrator/);
    }
  });
});

describe('the check of the password of a user', () => {
  it('is NOT_FOUND for a user that is gone, before anything is verified', async () => {
    const recheck = createPasswordRecheck({
      users: { findLoginRecordById: async () => null },
      credentials: { find: () => assert.fail('credentials were read') } as never,
      activityLog: memoryActivityLog(),
      pepper: new Secret('x'.repeat(16)),
    });
    await assert.rejects(() => recheck({ userId: new ObjectId(), role: 'PSA', groupId: null }, 'whatever', { requestId: 'r', ip: null, userAgent: null }), (error) => error instanceof AppError && error.status === 404);
  });
});

describe('the checks of an assertion', () => {
  it('accepts a lifetime of at most 60 seconds, an end in the future and an issue time within the skew', () => {
    const now = 1_000_000;
    assert.equal(assertionTimesAreValid({ exp: now + 60, iat: now }, now), true);
    assert.equal(assertionTimesAreValid({ exp: now + 61, iat: now }, now), false);
    assert.equal(assertionTimesAreValid({ exp: now, iat: now - 5 }, now), false);
    assert.equal(assertionTimesAreValid({ exp: now + 60, iat: now + 60 }, now), true);
    assert.equal(assertionTimesAreValid({ exp: now + 60, iat: now + 61 }, now), false);
    assert.equal(assertionTimesAreValid({ exp: now + 10, iat: now + 11 }, now), false, 'issued after it ends');
    assert.equal(assertionTimesAreValid({ exp: now + 10, iat: now - 120 }, now), true);
    assert.equal(assertionTimesAreValid({ exp: now + 10, iat: now - 121 }, now), false, 'issued too long ago');
  });

  it('never verifies against a key that is not a point of the curve', () => {
    const garbage = { jwk: { kty: 'EC', crv: 'P-256', x: 'AAAA', y: 'AAAA' } } as never;
    assert.equal(assertionSignatureIsValid({ signed: Buffer.from('a.b'), signature: Buffer.alloc(64) }, garbage), false);
  });
});

describe('the actor of a request of an integrator', () => {
  it('is the integrator, by its id, before any other principal', async () => {
    const { responseActorOf } = await import('../../src/shared/activity-log/actor.ts');
    const integratorId = new ObjectId();
    assert.deepEqual(responseActorOf({ locals: { integrator: { integratorId } } } as never), { kind: 'integrator', id: integratorId });
  });
});

describe('the router of the partner surface without a security policy', () => {
  it('is on: an unknown route is a 404, not a 503; with the switch off it is a 503', async () => {
    const { createPartnerRouter } = await import('../../src/modules/partner/partner.router.ts');
    const { createRateLimitRules } = await import('../../src/shared/security/rate-limit/rules.ts');
    const { testConfig } = await import('../helpers/app.ts');
    const build = (securityPolicy: { get: () => Promise<{ partnerApi: string }> } | undefined) => {
      const app = express();
      app.use(createPartnerRouter({ module: { token: async () => true, routes: [], authenticate: () => undefined }, rateLimit: memoryRateLimitMount(), rules: createRateLimitRules(testConfig()), securityPolicy: securityPolicy as never }));
      app.use((error: { status?: number }, _req: unknown, res: { status: (code: number) => { end: () => void } }, _next: unknown) => res.status(error.status ?? 500).end());
      return app;
    };
    const statusOf = async (app: express.Express) => {
      const server = app.listen(0);
      try {
        const { port } = server.address() as { port: number };
        return (await fetch(`http://127.0.0.1:${String(port)}/nothing`)).status;
      } finally {
        server.close();
      }
    };
    assert.equal(await statusOf(build(undefined)), 404);
    assert.equal(await statusOf(build({ get: async () => ({ partnerApi: 'disabled' }) })), 503);
  });
});

