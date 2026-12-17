import { fakeAvailable, fakeGrant } from '../../../../testing/integrator-grants';
import {
  allowedPermissions,
  buildCreateBody,
  buildGrantPatch,
  chosenGrantPermissions,
  toGrantModel,
} from './integrator-grant-model';

const ALL = ['tableBills:read', 'tablePayments:read', 'tablePayments:write'] as const;

describe('integrator grant model', () => {
  describe('toGrantModel', () => {
    it('starts empty for a new grant: no integrator, no permission, every place', () => {
      expect(toGrantModel(null)).toEqual({
        integratorId: '',
        permissions: {
          'tableBills:read': false,
          'tablePayments:read': false,
          'tablePayments:write': false,
        },
        allPlaces: true,
        placeIds: [],
        password: '',
      });
    });

    it('takes the values of a grant, all places or a selection', () => {
      const all = toGrantModel(fakeGrant());
      expect(all.integratorId).toBe(fakeGrant().integratorId);
      expect(all.permissions['tableBills:read']).toBe(true);
      expect(all.permissions['tablePayments:write']).toBe(false);
      expect(all.allPlaces).toBe(true);
      const some = toGrantModel(fakeGrant({ placeIds: ['p1', 'p2'] }));
      expect(some.allPlaces).toBe(false);
      expect(some.placeIds).toEqual(['p1', 'p2']);
    });
  });

  describe('allowedPermissions', () => {
    it('is the maximum of the chosen integrator, in catalog order', () => {
      const available = [
        fakeAvailable({ id: 'a', maxPermissions: ['tablePayments:read', 'tableBills:read'] }),
        fakeAvailable({ id: 'b' }),
      ];
      expect(allowedPermissions('a', available, null)).toEqual([
        'tableBills:read',
        'tablePayments:read',
      ]);
      expect(allowedPermissions('b', available, null)).toEqual(ALL);
    });

    it('is empty when no integrator is chosen', () => {
      expect(allowedPermissions('', [fakeAvailable()], null)).toEqual([]);
    });

    it('falls back to the permissions of the grant when its integrator is no longer on offer', () => {
      const grant = fakeGrant({ permissions: ['tablePayments:read'] });
      expect(allowedPermissions(grant.integratorId, [], grant)).toEqual(['tablePayments:read']);
    });
  });

  describe('chosenGrantPermissions', () => {
    it('keeps the ticked permissions among the allowed ones', () => {
      const model = toGrantModel(null);
      model.permissions['tableBills:read'] = true;
      model.permissions['tablePayments:write'] = true;
      expect(chosenGrantPermissions(model, ['tableBills:read', 'tablePayments:read'])).toEqual([
        'tableBills:read',
      ]);
    });
  });

  describe('buildCreateBody', () => {
    const model = () => {
      const m = toGrantModel(null);
      m.integratorId = 'i1';
      m.permissions['tableBills:read'] = true;
      m.password = 'Secret-1234';
      return m;
    };

    it('sends the integrator, permissions and all places (null) without a password', () => {
      expect(buildCreateBody(model(), ALL, false)).toEqual({
        integratorId: 'i1',
        permissions: ['tableBills:read'],
        placeIds: null,
      });
    });

    it('adds the password on behalf of the customer and sends the selected places', () => {
      const m = model();
      m.allPlaces = false;
      m.placeIds = ['p1'];
      expect(buildCreateBody(m, ALL, true)).toEqual({
        integratorId: 'i1',
        permissions: ['tableBills:read'],
        placeIds: ['p1'],
        password: 'Secret-1234',
      });
    });
  });

  describe('buildGrantPatch', () => {
    const grant = fakeGrant({ placeIds: ['p1', 'p2'] });

    it('is empty without changes, whatever the order of the places', () => {
      const model = toGrantModel(grant);
      model.placeIds = ['p2', 'p1'];
      model.password = 'x';
      expect(buildGrantPatch(model, ALL, grant, true)).toEqual({});
    });

    it('sends only the permissions when only they changed', () => {
      const model = toGrantModel(grant);
      model.permissions['tablePayments:write'] = true;
      expect(buildGrantPatch(model, ALL, grant, false)).toEqual({
        permissions: ['tableBills:read', 'tablePayments:read', 'tablePayments:write'],
      });
    });

    it('sends only the places when only they changed (a different list or a different size)', () => {
      const other = toGrantModel(grant);
      other.placeIds = ['p1', 'p3'];
      expect(buildGrantPatch(other, ALL, grant, false)).toEqual({ placeIds: ['p1', 'p3'] });
      const fewer = toGrantModel(grant);
      fewer.placeIds = ['p1'];
      expect(buildGrantPatch(fewer, ALL, grant, false)).toEqual({ placeIds: ['p1'] });
    });

    it('sends null when a selection becomes all places and the list when all places become a selection', () => {
      const toAll = toGrantModel(grant);
      toAll.allPlaces = true;
      expect(buildGrantPatch(toAll, ALL, grant, false)).toEqual({ placeIds: null });
      const everywhere = fakeGrant();
      const toSome = toGrantModel(everywhere);
      toSome.allPlaces = false;
      toSome.placeIds = ['p9'];
      expect(buildGrantPatch(toSome, ALL, everywhere, false)).toEqual({ placeIds: ['p9'] });
      expect(buildGrantPatch(toGrantModel(everywhere), ALL, everywhere, false)).toEqual({});
    });

    it('adds the password only when acting on behalf and something changed', () => {
      const model = toGrantModel(grant);
      model.permissions['tablePayments:write'] = true;
      model.password = 'Secret-1234';
      expect(buildGrantPatch(model, ALL, grant, true)['password']).toBe('Secret-1234');
      expect(buildGrantPatch(model, ALL, grant, false)).not.toHaveProperty('password');
    });
  });
});
