import { fakeIntegrator } from '../../../testing/integrators';
import {
  buildCreateBody,
  buildPatch,
  chosenMaxPermissions,
  IntegratorModel,
  limitIssue,
  needsPassword,
  toIntegratorModel,
  tooManyAddresses,
} from './integrator-model';

function model(overrides: Partial<IntegratorModel> = {}): IntegratorModel {
  return { ...toIntegratorModel(fakeIntegrator()), ...overrides };
}

describe('toIntegratorModel', () => {
  it('is empty for a new integrator', () => {
    expect(toIntegratorModel(null)).toEqual({
      name: '',
      legalName: '',
      securityContact: '',
      termsVersion: '',
      permissions: {
        'tableBills:read': false,
        'tablePayments:read': false,
        'tablePayments:write': false,
      },
      addresses: '',
      perMinute: '',
      perDay: '',
      password: '',
    });
  });

  it('shows what an integrator has', () => {
    expect(toIntegratorModel(fakeIntegrator({ ipAllowlist: ['1.1.1.1', '2.2.2.2'] }))).toEqual({
      name: 'Flood Pay',
      legalName: 'Flood S.r.l.',
      securityContact: 'sicurezza@example.com',
      termsVersion: '2026-12',
      permissions: {
        'tableBills:read': true,
        'tablePayments:read': true,
        'tablePayments:write': false,
      },
      addresses: '1.1.1.1\n2.2.2.2',
      perMinute: '120',
      perDay: '50000',
      password: '',
    });
  });

  it('leaves empty what an integrator does not have', () => {
    const empty = toIntegratorModel(fakeIntegrator({ ipAllowlist: null, limits: null }));
    expect(empty.addresses).toBe('');
    expect(empty.perMinute).toBe('');
    expect(empty.perDay).toBe('');
  });
});

describe('chosenMaxPermissions', () => {
  it('follows the order of the catalog', () => {
    expect(
      chosenMaxPermissions(
        model({
          permissions: {
            'tableBills:read': false,
            'tablePayments:read': true,
            'tablePayments:write': true,
          },
        }),
      ),
    ).toEqual(['tablePayments:read', 'tablePayments:write']);
  });
});

describe('buildCreateBody', () => {
  it('sends trimmed data, the permissions and the password', () => {
    const body = buildCreateBody({
      ...toIntegratorModel(null),
      name: ' Qodeup ',
      legalName: ' Qodeup S.r.l. ',
      securityContact: ' s@example.com ',
      termsVersion: ' 2026-12 ',
      permissions: {
        'tableBills:read': true,
        'tablePayments:read': false,
        'tablePayments:write': false,
      },
      password: 'Secret-1',
    });
    expect(body).toEqual({
      name: 'Qodeup',
      legalName: 'Qodeup S.r.l.',
      securityContact: 's@example.com',
      termsVersion: '2026-12',
      maxPermissions: ['tableBills:read'],
      password: 'Secret-1',
    });
  });

  it('adds the allowlist and the limits only when given', () => {
    const body = buildCreateBody(
      model({ addresses: '1.1.1.1, 2.2.2.2', perMinute: '10', perDay: '100', password: 'p' }),
    );
    expect(body['ipAllowlist']).toEqual(['1.1.1.1', '2.2.2.2']);
    expect(body['limits']).toEqual({ perMinute: 10, perDay: 100 });
  });

  it('adds the limits when only one is given', () => {
    const body = buildCreateBody(model({ perMinute: '', perDay: '100' }));
    expect(body['limits']).toEqual({ perMinute: 0, perDay: 100 });
  });
});

describe('needsPassword', () => {
  const item = fakeIntegrator();

  it('is not needed when nothing of the access changes', () => {
    expect(needsPassword(model({ name: 'Other', perMinute: '5', perDay: '9' }), item)).toBe(false);
  });

  it('is needed when the permissions change, even to restrict them', () => {
    expect(
      needsPassword(
        model({
          permissions: {
            'tableBills:read': true,
            'tablePayments:read': false,
            'tablePayments:write': false,
          },
        }),
        item,
      ),
    ).toBe(true);
    expect(
      needsPassword(
        model({
          permissions: {
            'tableBills:read': true,
            'tablePayments:read': true,
            'tablePayments:write': true,
          },
        }),
        item,
      ),
    ).toBe(true);
  });

  it('is needed when the allowlist changes, also to remove or add it', () => {
    expect(needsPassword(model({ addresses: '9.9.9.9' }), item)).toBe(true);
    expect(needsPassword(model({ addresses: '' }), item)).toBe(true);
    expect(needsPassword(model({ addresses: '203.0.113.0/24\n1.1.1.1' }), item)).toBe(true);
    expect(needsPassword(model({ addresses: '' }), fakeIntegrator({ ipAllowlist: null }))).toBe(
      false,
    );
    expect(needsPassword(model(), fakeIntegrator({ ipAllowlist: null }))).toBe(true);
  });
});

describe('buildPatch', () => {
  const item = fakeIntegrator();

  it('is empty when nothing changed', () => {
    expect(buildPatch(model(), item)).toEqual({});
  });

  it('contains only the changed texts, trimmed, and no password', () => {
    expect(buildPatch(model({ name: ' New name ', termsVersion: '2027-01' }), item)).toEqual({
      name: 'New name',
      termsVersion: '2027-01',
    });
    expect(
      buildPatch(model({ legalName: 'Other', securityContact: 'a@example.com' }), item),
    ).toEqual({ legalName: 'Other', securityContact: 'a@example.com' });
  });

  it('carries the permissions and the password when the permissions change', () => {
    const patch = buildPatch(
      model({
        permissions: {
          'tableBills:read': false,
          'tablePayments:read': true,
          'tablePayments:write': true,
        },
        password: 'Secret-1',
      }),
      item,
    );
    expect(patch).toEqual({
      maxPermissions: ['tablePayments:read', 'tablePayments:write'],
      password: 'Secret-1',
    });
  });

  it('sends null to remove the allowlist, with the password', () => {
    expect(buildPatch(model({ addresses: '', password: 'p' }), item)).toEqual({
      ipAllowlist: null,
      password: 'p',
    });
  });

  it('sends the new allowlist', () => {
    expect(buildPatch(model({ addresses: '1.1.1.1', password: 'p' }), item)).toEqual({
      ipAllowlist: ['1.1.1.1'],
      password: 'p',
    });
  });

  it('sends the limits when they change, in either value', () => {
    expect(buildPatch(model({ perMinute: '5' }), item)).toEqual({
      limits: { perMinute: 5, perDay: 50000 },
    });
    expect(buildPatch(model({ perDay: '7' }), item)).toEqual({
      limits: { perMinute: 120, perDay: 7 },
    });
  });

  it('sends null to go back to the default limits', () => {
    expect(buildPatch(model({ perMinute: '', perDay: '' }), item)).toEqual({ limits: null });
  });

  it('sends limits where there were none', () => {
    expect(
      buildPatch(model({ perMinute: '5', perDay: '9' }), fakeIntegrator({ limits: null })),
    ).toEqual({ limits: { perMinute: 5, perDay: 9 } });
  });

  it('sends nothing when there were no limits and there still are none', () => {
    expect(
      buildPatch(model({ perMinute: '', perDay: '' }), fakeIntegrator({ limits: null })),
    ).toEqual({});
  });
});

describe('limitIssue', () => {
  it('asks both limits together', () => {
    expect(limitIssue('', '', 'minute')).toBeUndefined();
    expect(limitIssue('', '5', 'minute')).toBe('required');
    expect(limitIssue('5', '', 'day')).toBeUndefined();
  });

  it('judges the number and the range of each limit', () => {
    expect(limitIssue('x', '', 'minute')).toBe('type');
    expect(limitIssue('1.5', '', 'minute')).toBe('type');
    expect(limitIssue('0', '', 'minute')).toBe('minimum');
    expect(limitIssue('6000', '', 'minute')).toBeUndefined();
    expect(limitIssue('6001', '', 'minute')).toBe('maximum');
    expect(limitIssue('6001', '', 'day')).toBeUndefined();
    expect(limitIssue('10000001', '', 'day')).toBe('maximum');
  });
});

describe('tooManyAddresses', () => {
  it('allows twenty addresses and refuses more', () => {
    const list = (n: number) => Array.from({ length: n }, (_, i) => `10.0.0.${i}`).join('\n');
    expect(tooManyAddresses(list(20))).toBe(false);
    expect(tooManyAddresses(list(21))).toBe(true);
    expect(tooManyAddresses('')).toBe(false);
  });
});
