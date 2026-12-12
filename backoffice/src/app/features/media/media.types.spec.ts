import { ApiError } from '../../core/api/api-error';
import {
  hasForbiddenText,
  mediaRoute,
  mediaUseRoute,
  mediaUsesOf,
  MEDIA_USE_KINDS,
  MediaUseKind,
} from './media.types';

const error = (details: ApiError['details']) =>
  new ApiError({ status: 409, code: 'CONFLICT', message: 'x', details });

describe('hasForbiddenText', () => {
  it.each(['a<b', 'a>b', 'a"b', 'a\u0001b', 'a\u007fb'])('refuses %j', (text) => {
    expect(hasForbiddenText(text)).toBe(true);
  });

  it('accepts ordinary text', () => {
    expect(hasForbiddenText("Caffè d'orzo – 1")).toBe(false);
  });
});

describe('mediaUsesOf', () => {
  it('reads the referenced details of the known kinds, with the name and the code', () => {
    const uses = mediaUsesOf(
      error([
        { field: 'products.p1', issue: 'referenced', meta: { name: 'Caffè', code: 'CAF-1' } },
        { field: 'brands.b1', issue: 'referenced' },
        { field: 'places.pl.1', issue: 'referenced', meta: { name: null, code: null } },
      ]),
    );
    expect(uses).toEqual([
      { kind: 'products', id: 'p1', name: 'Caffè', code: 'CAF-1' },
      { kind: 'brands', id: 'b1', name: null, code: null },
      { kind: 'places', id: 'pl.1', name: null, code: null },
    ]);
  });

  it('drops what is not a use of a known kind', () => {
    expect(
      mediaUsesOf(
        error([
          { field: 'trashed', issue: 'incorrect' },
          { field: 'products.p1', issue: 'other' },
          { field: 'unknown.x', issue: 'referenced' },
          { field: 'products.', issue: 'referenced' },
          { field: '.x', issue: 'referenced' },
          { field: 'products', issue: 'referenced' },
        ]),
      ),
    ).toEqual([]);
  });
});

describe('routes', () => {
  it('links the page of a record of each kind, and none for a prize catalogue', () => {
    const route = (kind: MediaUseKind) => mediaUseRoute('g1', { kind, id: 'i1', name: null, code: null });
    expect(MEDIA_USE_KINDS.map(route)).toEqual([
      ['/groups', 'g1', 'products', 'i1'],
      ['/groups', 'g1', 'product-categories', 'i1'],
      ['/groups', 'g1', 'product-brands', 'i1'],
      ['/groups', 'g1', 'product-departments', 'i1'],
      ['/groups', 'g1', 'companies', 'i1'],
      ['/groups', 'g1', 'places', 'i1'],
      null,
    ]);
  });

  it('links the library and one image', () => {
    expect(mediaRoute('g1')).toEqual(['/groups', 'g1', 'media']);
    expect(mediaRoute('g1', 'i1')).toEqual(['/groups', 'g1', 'media', 'i1']);
  });
});
