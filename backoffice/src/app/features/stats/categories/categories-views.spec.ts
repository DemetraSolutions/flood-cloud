import { CATEGORIES_VIEWS } from './categories-views';

describe('CATEGORIES_VIEWS', () => {
  it('puts the two rankings side by side and every other block on a row, in the order of the page', () => {
    const spans = (tab: keyof typeof CATEGORIES_VIEWS) =>
      CATEGORIES_VIEWS[tab].sections.map((section) => [section.id, section.span ?? 'full']);
    expect(spans('categories')).toEqual([
      ['topQuantity', 'half'],
      ['topRevenue', 'half'],
      ['treemap', 'full'],
      ['tree', 'full'],
      ['rootMargins', 'full'],
    ]);
    expect(spans('products')).toEqual([
      ['topQuantity', 'half'],
      ['topRevenue', 'half'],
      ['products', 'full'],
    ]);
    expect(spans('kind')).toEqual([['kind', 'full']]);
    expect(spans('departments')).toEqual([['departments', 'full']]);
  });
});
