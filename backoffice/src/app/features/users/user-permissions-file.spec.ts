import { blankPos, toUserFormModel } from './user-model';
import {
  exportPermissions,
  ImportContext,
  importPermissions,
  MAX_PERMISSIONS_FILE_BYTES,
  permissionsFileName,
  USER_PERMISSIONS_FORMAT,
  USER_PERMISSIONS_VERSION,
} from './user-permissions-file';

const FORMAT = USER_PERMISSIONS_FORMAT;
const VERSION = USER_PERMISSIONS_VERSION;

function context(overrides: Partial<ImportContext> = {}): ImportContext {
  return {
    role: 'CA',
    matrix: true,
    posApplies: true,
    grants: true,
    options: true,
    canGiveModule: () => true,
    canGiveFlag: () => true,
    canGiveAutomatic: () => true,
    canEnablePos: () => true,
    discountCap: null,
    favoriteIds: new Set(['fav1']),
    priceListIds: new Set(['pl1', 'pl2', 'pl3']),
    ...overrides,
  };
}

const current = () => {
  const model = toUserFormModel(null, 'CA');
  return { permissions: model.permissions, pos: blankPos() };
};

function read(file: unknown, ctx: Partial<ImportContext> = {}) {
  const text = typeof file === 'string' ? file : JSON.stringify(file);
  return importPermissions(text, current(), context(ctx));
}

function ok(file: unknown, ctx: Partial<ImportContext> = {}) {
  const result = read({ format: FORMAT, version: VERSION, ...(file as object) }, ctx);
  if (!result.ok) {
    throw new Error(`refused: ${result.failure}`);
  }
  return result;
}

const codes = (result: ReturnType<typeof ok>) => result.notices.map((n) => n.code);
const itemsOf = (result: ReturnType<typeof ok>, code: string) =>
  result.notices.find((n) => n.code === code)?.items;

describe('exportPermissions / permissionsFileName', () => {
  it('writes the form values with the format, the version and the role', () => {
    const model = { ...toUserFormModel(null, 'CA') };
    const withPos = JSON.parse(exportPermissions(model, true));
    expect(withPos).toMatchObject({ format: FORMAT, version: VERSION, role: 'CA' });
    expect(withPos.pos).toEqual(model.pos);
    expect(JSON.parse(exportPermissions(model, false)).pos).toBeNull();
  });

  it('names the file after the role letters, or "utente"', () => {
    expect(permissionsFileName('CA')).toBe('CA-permessi.json');
    expect(permissionsFileName('c/../a1')).toBe('ca-permessi.json');
    expect(permissionsFileName('')).toBe('utente-permessi.json');
  });
});

describe('importPermissions: refused files', () => {
  it('refuses a text that is too large', () => {
    expect(read('x'.repeat(MAX_PERMISSIONS_FILE_BYTES + 1))).toEqual({
      ok: false,
      failure: 'tooLarge',
    });
  });

  it('refuses a text that is not JSON', () => {
    expect(read('{nope')).toEqual({ ok: false, failure: 'notJson' });
  });

  it.each<[string, unknown]>([
    ['null', null],
    ['an array', []],
    ['a number', 3],
    ['a string', '"x"'],
    ['another format', { format: 'other', version: VERSION }],
    ['no format', { version: VERSION }],
    ['inherited format', JSON.parse('{"__proto__":{"format":"' + FORMAT + '"}}')],
  ])('refuses %s', (_name, file) => {
    expect(read(file)).toEqual({ ok: false, failure: 'notPermissions' });
  });

  it('refuses another version', () => {
    expect(read({ format: FORMAT, version: 2 })).toEqual({ ok: false, failure: 'version' });
    expect(read({ format: FORMAT })).toEqual({ ok: false, failure: 'version' });
  });
});

describe('importPermissions: the file itself', () => {
  it('accepts an empty file without changes', () => {
    const result = ok({});
    expect(result.changed).toBe(0);
    expect(result.notices).toEqual([]);
    expect(result.permissions).toEqual(current().permissions);
    expect(result.pos).toEqual(current().pos);
  });

  it('lists the unknown keys as ignored, hostile names included', () => {
    const file = JSON.parse(
      '{"format":"' +
        FORMAT +
        '","version":1,"__proto__":{"x":1},"constructor":1,"extra":true,"permissions":{"modules":{"nope":{}},"zzz":1}}',
    );
    const result = read(file);
    if (!result.ok) throw new Error();
    expect(itemsOf(result, 'ignored')).toEqual([
      '__proto__',
      'constructor',
      'extra',
      'permissions.zzz',
      'permissions.modules.nope',
    ]);
    expect(({} as Record<string, unknown>)['x']).toBeUndefined();
  });

  it('warns when the role differs, with the roles shown', () => {
    expect(itemsOf(ok({ role: 'PA' }), 'roleDiffers')).toEqual(['PA', 'CA']);
    expect(itemsOf(ok({ role: 5 }), 'roleDiffers')).toEqual(['?', 'CA']);
    expect(codes(ok({ role: 'CA' }))).toEqual([]);
  });
});

describe('importPermissions: the matrix', () => {
  it('applies the flags and counts the changes', () => {
    const result = ok({
      permissions: {
        modules: { groups: { r: true, w: true }, logs: { r: true } },
        canManagePermissions: true,
      },
    });
    expect(result.permissions.modules.groups).toEqual({ r: true, w: true });
    expect(result.permissions.modules.logs.r).toBe(true);
    expect(result.permissions.canManagePermissions).toBe(true);
    expect(result.changed).toBe(4);
    expect(current().permissions.modules.groups.r).toBe(false);
  });

  it('does not count a value that is already the same', () => {
    const result = ok({
      permissions: { modules: { groups: { r: false } }, canManagePermissions: false },
    });
    expect(result.changed).toBe(0);
  });

  it('ignores wrong types and the write flag of logs', () => {
    const result = ok({
      permissions: {
        modules: { groups: { r: 'yes', x: 1 }, users: 5, logs: { r: true, w: true } },
        canManagePermissions: 'no',
      },
    });
    expect(itemsOf(result, 'ignored')).toEqual([
      'permissions.modules.groups.x',
      'permissions.modules.groups.r',
      'permissions.modules.users',
      'permissions.modules.logs.w',
      'permissions.canManagePermissions',
    ]);
    expect(result.changed).toBe(1);
  });

  it('ignores a permissions value that is not an object', () => {
    expect(itemsOf(ok({ permissions: [] }), 'ignored')).toEqual(['permissions']);
    expect(itemsOf(ok({ permissions: { modules: 3 } }), 'ignored')).toEqual([
      'permissions.modules',
    ]);
  });

  it('leaves what the user cannot give and says so', () => {
    const result = ok(
      { permissions: { modules: { groups: { r: true }, users: { r: true } } } },
      { canGiveModule: (module) => module !== 'groups' },
    );
    expect(result.permissions.modules.groups.r).toBe(false);
    expect(result.permissions.modules.users.r).toBe(true);
    expect(itemsOf(result, 'notGrantable')).toEqual(['groups.r']);
  });

  it('does not apply the matrix when the form cannot edit it', () => {
    const result = ok({ permissions: { modules: { groups: { r: true } } } }, { matrix: false });
    expect(result.permissions).toEqual(current().permissions);
    expect(codes(result)).toEqual(['matrixNotApplied']);
  });
});

describe('importPermissions: the POS grants', () => {
  it('applies the enabled switch, flags, percentages and automatic cash', () => {
    const result = ok({
      pos: {
        enabled: true,
        grants: {
          discount: true,
          discountMaxPercentage: 15,
          servicePercentage: ' 10 ',
          automaticCash: { glory: { deposit: true } },
        },
      },
    });
    expect(result.pos.enabled).toBe(true);
    expect(result.pos.grants.discountMaxPercentage).toBe('15');
    expect(result.pos.grants.servicePercentage).toBe('10');
    expect(result.pos.grants.automaticCash.glory.deposit).toBe(true);
    expect((result.pos.grants as unknown as Record<string, unknown>)['discount']).toBe(true);
    expect(result.changed).toBe(5);
  });

  it('accepts null as an empty percentage', () => {
    const start = current();
    start.pos.grants.servicePercentage = '5';
    const result = importPermissions(
      JSON.stringify({
        format: FORMAT,
        version: VERSION,
        pos: { grants: { servicePercentage: null } },
      }),
      start,
      context(),
    );
    if (!result.ok) throw new Error();
    expect(result.pos.grants.servicePercentage).toBe('');
  });

  it('ignores percentages that are out of range or of the wrong type', () => {
    const result = ok({
      pos: {
        grants: {
          discountMaxPercentage: 101,
          servicePercentage: { a: 1 },
          automaticCash: 3,
          unknown: 1,
          discount: 'x',
        },
      },
    });
    expect(itemsOf(result, 'ignored')).toEqual([
      'pos.grants.unknown',
      'pos.grants.discount',
      'pos.grants.discountMaxPercentage',
      'pos.grants.servicePercentage',
      'pos.grants.automaticCash',
    ]);
    expect(result.changed).toBe(0);
    expect(
      ok({ pos: { grants: { discountMaxPercentage: -1, servicePercentage: 'abc' } } }).changed,
    ).toBe(0);
  });

  it('keeps the discount within the cap of the user', () => {
    const ctx = { discountCap: 20 };
    expect(
      ok({ pos: { grants: { discountMaxPercentage: 25 } } }, ctx).pos.grants.discountMaxPercentage,
    ).toBe('');
    expect(
      itemsOf(ok({ pos: { grants: { discountMaxPercentage: 25 } } }, ctx), 'notGrantable'),
    ).toEqual(['grants.discountMaxPercentage']);
    expect(
      itemsOf(ok({ pos: { grants: { discountMaxPercentage: '' } } }, ctx), 'notGrantable'),
    ).toBeUndefined();
    expect(
      ok({ pos: { grants: { discountMaxPercentage: 20 } } }, ctx).pos.grants.discountMaxPercentage,
    ).toBe('20');
    // Removing the cap is not allowed either, unless the value already is empty.
    const start = current();
    start.pos.grants.discountMaxPercentage = '10';
    const result = importPermissions(
      JSON.stringify({
        format: FORMAT,
        version: VERSION,
        pos: { grants: { discountMaxPercentage: null } },
      }),
      start,
      context(ctx),
    );
    if (!result.ok) throw new Error();
    expect(result.pos.grants.discountMaxPercentage).toBe('10');
    expect(itemsOf(result, 'notGrantable')).toEqual(['grants.discountMaxPercentage']);
  });

  it('leaves the grants the user cannot give', () => {
    const result = ok(
      {
        pos: {
          enabled: true,
          grants: { discount: true, automaticCash: { glory: { deposit: true, withdrawal: true } } },
        },
      },
      {
        canEnablePos: () => false,
        canGiveFlag: () => false,
        canGiveAutomatic: (_device, key) => key !== 'deposit',
      },
    );
    expect(result.pos.enabled).toBe(false);
    expect(result.pos.grants.automaticCash.glory.deposit).toBe(false);
    expect(itemsOf(result, 'notGrantable')).toEqual([
      'pos.enabled',
      'grants.discount',
      'automaticCash.glory.deposit',
    ]);
  });

  it('does not switch the POS on when the grants cannot be edited', () => {
    const result = ok({ pos: { enabled: true } }, { grants: false });
    expect(result.pos.enabled).toBe(false);
    expect(itemsOf(result, 'notGrantable')).toEqual(['pos.enabled']);
  });

  it('ignores a wrong automatic cash device or key', () => {
    const result = ok({
      pos: {
        grants: {
          automaticCash: { glory: { deposit: 'x', bogus: true }, nope: {}, cashSystem: 2 },
        },
      },
    });
    expect(itemsOf(result, 'ignored')).toEqual([
      'pos.grants.automaticCash.nope',
      'pos.grants.automaticCash.glory.bogus',
      'pos.grants.automaticCash.glory.deposit',
      'pos.grants.automaticCash.cashSystem',
    ]);
  });

  it('reports the grants as not applied when the form cannot edit them', () => {
    const result = ok({ pos: { grants: { discount: true } } }, { grants: false });
    expect(codes(result)).toEqual(['posNotApplied']);
    expect(ok({ pos: { grants: {} } }, { grants: false }).notices).toEqual([]);
  });
});

describe('importPermissions: the POS options', () => {
  it('applies booleans, choices and the quick discount', () => {
    const result = ok({
      pos: {
        options: { side: 'sx', handheldTextZoom: 110, quickDiscount: 5, virtualKeyboard: 'pb' },
      },
    });
    expect(result.pos.options).toMatchObject({
      side: 'sx',
      handheldTextZoom: '110',
      quickDiscount: '5',
      virtualKeyboard: 'pb',
    });
    expect(result.changed).toBe(4);
  });

  it('applies a boolean option', () => {
    const names = Object.keys(blankPos().options).filter(
      (key) => typeof (blankPos().options as unknown as Record<string, unknown>)[key] === 'boolean',
    );
    const name = names[0];
    const result = ok({ pos: { options: { [name]: true } } });
    expect((result.pos.options as unknown as Record<string, unknown>)[name]).toBe(true);
  });

  it('ignores choices and percentages that are not valid', () => {
    const result = ok({
      pos: { options: { side: 'up', productsFontSize: {}, quickDiscount: 500, bogus: 1 } },
    });
    expect(itemsOf(result, 'ignored')).toEqual([
      'pos.options.bogus',
      'pos.options.side',
      'pos.options.productsFontSize',
      'pos.options.quickDiscount',
    ]);
    expect(result.changed).toBe(0);
  });

  it('reports the options as not applied when the form cannot edit them', () => {
    const result = ok({ pos: { options: { side: 'sx' } } }, { options: false });
    expect(codes(result)).toEqual(['posNotApplied']);
    expect(ok({ pos: { options: {} } }, { options: false }).notices).toEqual([]);
  });

  it('does not apply the POS when it does not apply to the user', () => {
    const result = ok({ pos: { enabled: true } }, { posApplies: false });
    expect(result.pos).toEqual(current().pos);
    expect(codes(result)).toEqual(['posNotApplied']);
  });

  it('ignores a pos value that is not an object, or null', () => {
    expect(itemsOf(ok({ pos: 'x' }), 'ignored')).toEqual(['pos']);
    expect(ok({ pos: null }).notices.map((n) => n.code)).toEqual(['ignored']);
    expect(ok({ pos: { enabled: 'x', extra: 1 } }).notices[0].items).toEqual([
      'pos.extra',
      'pos.enabled',
    ]);
  });
});

describe('importPermissions: references', () => {
  it('keeps the references that exist in the group', () => {
    const result = ok({
      pos: {
        options: {
          favoritesId: 'fav1',
          defaultPriceListId: 'pl2',
          priceLists: [
            { priceListId: 'pl1', enabled: false, isDefault: true },
            { priceListId: 'pl2', isDefault: true },
            { priceListId: 'pl1' },
          ],
        },
      },
    });
    expect(result.pos.options.favoritesId).toBe('fav1');
    expect(result.pos.options.defaultPriceListId).toBe('pl2');
    expect(result.pos.options.priceLists).toEqual([
      { priceListId: 'pl1', enabled: false, isDefault: true },
      { priceListId: 'pl2', enabled: true, isDefault: false },
    ]);
    expect(result.notices).toEqual([]);
  });

  it('clears an empty or null reference without a notice', () => {
    const start = current();
    start.pos.options.favoritesId = 'fav1';
    start.pos.options.defaultPriceListId = 'pl1';
    const result = importPermissions(
      JSON.stringify({
        format: FORMAT,
        version: VERSION,
        pos: { options: { favoritesId: null, defaultPriceListId: '' } },
      }),
      start,
      context(),
    );
    if (!result.ok) throw new Error();
    expect(result.pos.options.favoritesId).toBe('');
    expect(result.pos.options.defaultPriceListId).toBe('');
    expect(result.notices).toEqual([]);
  });

  it('drops the references that do not exist and lists them', () => {
    const result = ok({
      pos: {
        options: {
          favoritesId: 'other',
          defaultPriceListId: 'gone',
          priceLists: [{ priceListId: 'gone2' }, { priceListId: 'pl1' }],
        },
      },
    });
    expect(result.pos.options.favoritesId).toBe('');
    expect(result.pos.options.defaultPriceListId).toBe('');
    expect(result.pos.options.priceLists.map((l) => l.priceListId)).toEqual(['pl1']);
    expect(itemsOf(result, 'dropped')).toEqual([
      'favoritesId',
      'defaultPriceListId',
      'priceLists gone2',
    ]);
  });

  it('drops every reference when the lists cannot be verified', () => {
    const result = ok(
      {
        pos: {
          options: {
            favoritesId: 'fav1',
            defaultPriceListId: 'pl1',
            priceLists: [{ priceListId: 'pl1' }],
          },
        },
      },
      { favoriteIds: null, priceListIds: null },
    );
    expect(result.pos.options.favoritesId).toBe('');
    expect(result.pos.options.priceLists).toEqual([]);
    expect(itemsOf(result, 'dropped')).toEqual([
      'favoritesId',
      'defaultPriceListId',
      'priceLists pl1',
    ]);
  });

  it('ignores references and lists of the wrong type', () => {
    const result = ok({
      pos: {
        options: {
          favoritesId: 5,
          defaultPriceListId: {},
          priceLists: [3, { priceListId: 7 }, { x: 1 }],
        },
      },
    });
    expect(itemsOf(result, 'ignored')).toEqual([
      'pos.options.favoritesId',
      'pos.options.defaultPriceListId',
      'pos.options.priceLists',
      'pos.options.priceLists',
      'pos.options.priceLists',
    ]);
    expect(ok({ pos: { options: { priceLists: 'x' } } }).notices[0].items).toEqual([
      'pos.options.priceLists',
    ]);
  });

  it('reads at most 50 price lists and says how many were left out', () => {
    const lists = Array.from({ length: 53 }, (_v, i) => ({ priceListId: `x${i}` }));
    const ids = new Set(lists.map((l) => l.priceListId));
    const result = ok({ pos: { options: { priceLists: lists } } }, { priceListIds: ids });
    expect(result.pos.options.priceLists).toHaveLength(50);
    expect(itemsOf(result, 'ignored')).toEqual(['pos.options.priceLists (3)']);
  });

  it('shows at most 8 items, each cut, with the number of the others', () => {
    const lists = Array.from({ length: 12 }, (_v, i) => ({ priceListId: `${'z'.repeat(80)}${i}` }));
    const result = ok({ pos: { options: { priceLists: lists } } });
    const items = itemsOf(result, 'dropped')!;
    expect(items).toHaveLength(9);
    expect(items[8]).toBe('+4');
    expect(items.slice(0, 8).every((i) => i.length === 60)).toBe(true);
  });
});
