import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { compareRow } from '../../../../testing/stats';
import { I18nService } from '../../../core/i18n/i18n.service';
import { CategoryNode } from '../../product-categories/category.types';
import { ComparedQuery } from '../stats-compare';
import { StatsFormat } from '../stats-format';
import { StatsResult, StatsRow } from '../stats.types';
import { StatsCatalog } from './stats-catalog';
import { StatsCategoryTree } from './stats-category-tree';

@Component({
  imports: [StatsCategoryTree],
  template: `<fc-stats-category-tree
    caption="Categorie"
    [result]="result()"
    [onlyUsed]="onlyUsed()"
    [comparison]="comparison()"
    (open)="opened.push($event)"
  />`,
})
class Host {
  readonly result = signal<StatsResult | null>(null);
  readonly onlyUsed = signal(false);
  readonly comparison = signal<ComparedQuery | null>(null);
  readonly opened: string[] = [];
}

function node(id: string, name: string | null, children: CategoryNode[] = []): CategoryNode {
  return { id, name, parentId: null, position: null, enabled: true, children };
}

const TREE = [node('c1', 'Bibite', [node('c2', 'Caffè'), node('c4', null)]), node('c3', 'Cibo')];

const ROWS: StatsRow[] = [
  { category: 'c1', categoryLevel: 0, quantity: 5, lineRevenue: 20 },
  { category: 'c2', categoryLevel: 1, quantity: 2, lineRevenue: 8 },
  { category: 'c3', categoryLevel: 0, quantity: 1, lineRevenue: 5 },
  { category: 'c9', categoryLevel: 0, quantity: 1, lineRevenue: 3 },
  { category: 'c10', categoryLevel: 1, quantity: 1, lineRevenue: 1 },
  { category: null, quantity: 1, lineRevenue: 2 },
];

function render(options: {
  nodes?: readonly CategoryNode[] | null;
  compress?: boolean;
  catalogLoading?: boolean;
  rows?: StatsRow[] | null;
}) {
  TestBed.configureTestingModule({
    providers: [
      {
        provide: StatsCatalog,
        useValue: {
          nodes: () => (options.nodes === undefined ? TREE : options.nodes),
          loading: () => options.catalogLoading ?? false,
          compress: () => options.compress ?? false,
        },
      },
      {
        provide: StatsFormat,
        useValue: {
          measure: (key: string, value: number) => `${key}:${value}`,
          derived: (key: string, read: (measure: string) => number) =>
            `${key}~${read('lineRevenue')}/${read('quantity')}`,
          percent: (ratio: number) => `${Math.round(ratio * 1000) / 10}%`,
        },
      },
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture = TestBed.createComponent(Host);
  const rows = options.rows === undefined ? ROWS : options.rows;
  fixture.componentInstance.result.set(
    rows === null ? null : { rows, totals: {}, truncated: false },
  );
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return {
    fixture,
    host: fixture.componentInstance,
    root,
    names: () =>
      [...root.querySelectorAll('tbody tr')].map((row) =>
        row.querySelector('th')!.textContent!.replace(/[▾▸]/, '').trim(),
      ),
    cells: (part: 'tbody' | 'tfoot' = 'tbody') =>
      [...root.querySelectorAll(`${part} tr`)].map((row) =>
        [...row.querySelectorAll('td')].map((cell) => cell.textContent!.trim()),
      ),
  };
}

describe('StatsCategoryTree', () => {
  it('names the table, heads the columns and lists the catalog with the values by id, open at the start', () => {
    const { root, names, cells } = render({});
    expect(root.querySelector('[role=region]')!.getAttribute('aria-label')).toBe('Categorie');
    expect([...root.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual([
      'STATS.TREE.NAME',
      'STATS.COLUMN.quantity',
      'STATS.COLUMN.averagePrice',
      'STATS.COLUMN.lineRevenue',
    ]);
    expect(names()).toEqual([
      'Bibite',
      'Caffè',
      'PRODUCT_CATEGORIES.NO_NAME',
      'Cibo',
      'STATS.CATEGORY.DELETED',
      'STATS.CATEGORY.NONE',
    ]);
    expect(cells()[0]).toEqual(['quantity:5', 'averagePrice~20/5', 'lineRevenue:20']);
    // A category without sales is there with zeros.
    expect(cells()[2]).toEqual(['quantity:0', 'averagePrice~0/0', 'lineRevenue:0']);
  });

  it('lists only the categories with a row and the ones above them when it is asked to', () => {
    const { fixture, host, names } = render({
      rows: [{ category: 'c2', categoryLevel: 1, quantity: 2, lineRevenue: 8 }],
    });
    expect(names()).toHaveLength(4);
    host.onlyUsed.set(true);
    fixture.detectChanges();
    expect(names()).toEqual(['Bibite', 'Caffè']);
  });

  it('totals the first level only (catalog roots, the deleted ones of the first level and the sales without a category)', () => {
    const { cells } = render({});
    expect(cells('tfoot')).toEqual([['quantity:8', 'averagePrice~30/8', 'lineRevenue:30']]);
  });

  it('indents the levels, marks the branches and has no toggle on a leaf', () => {
    const { root } = render({});
    const lines = [...root.querySelectorAll('tbody tr')];
    expect(lines[0].querySelector('.name')!.getAttribute('style')).toContain('0rem');
    expect(lines[1].querySelector('.name')!.getAttribute('style')).toContain('1.25rem');
    const toggle = lines[0].querySelector('button.toggle')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.getAttribute('aria-label')).toBe('STATS.TREE.COLLAPSE {"name":"Bibite"}');
    expect(lines[1].querySelector('button.toggle')).toBeNull();
    expect(lines[1].querySelector('span.toggle')).not.toBeNull();
  });

  it('closes and opens a branch with its button', () => {
    const { fixture, root, names } = render({});
    root.querySelector<HTMLButtonElement>('button.toggle')!.click();
    fixture.detectChanges();
    expect(names()).toEqual(['Bibite', 'Cibo', 'STATS.CATEGORY.DELETED', 'STATS.CATEGORY.NONE']);
    const toggle = root.querySelector('button.toggle')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-label')).toBe('STATS.TREE.EXPAND {"name":"Bibite"}');
    root.querySelector<HTMLButtonElement>('button.toggle')!.click();
    fixture.detectChanges();
    expect(names()).toHaveLength(6);
  });

  it('starts closed when the group compresses the categories, and opens a branch on request', () => {
    const { fixture, root, names } = render({ compress: true });
    expect(names()).toEqual(['Bibite', 'Cibo', 'STATS.CATEGORY.DELETED', 'STATS.CATEGORY.NONE']);
    root.querySelector<HTMLButtonElement>('button.toggle')!.click();
    fixture.detectChanges();
    expect(names().slice(0, 3)).toEqual(['Bibite', 'Caffè', 'PRODUCT_CATEGORIES.NO_NAME']);
  });

  it('emits the id of a category whose name is activated, and not for the deleted ones or those without a category', () => {
    const { fixture, host, root } = render({});
    const links = [...root.querySelectorAll<HTMLButtonElement>('tbody button.link')];
    expect(links.map((link) => link.textContent!.trim())).toEqual([
      'Bibite',
      'Caffè',
      'PRODUCT_CATEGORIES.NO_NAME',
      'Cibo',
    ]);
    links[1].click();
    expect(host.opened).toEqual(['c2']);
    fixture.detectChanges();
  });

  it('adds up the rows of the same category that the server gives at different levels', () => {
    const { cells } = render({
      rows: [
        { category: 'c3', categoryLevel: 0, quantity: 1, lineRevenue: 5 },
        { category: 'c3', categoryLevel: 1, quantity: 2, lineRevenue: 7 },
        { category: 'c3', categoryLevel: 1 },
      ],
    });
    expect(cells()[3]).toEqual(['quantity:3', 'averagePrice~12/3', 'lineRevenue:12']);
  });

  it('lists the categories of the first level the statistics name when the catalog cannot be read', () => {
    const { names, cells } = render({
      nodes: null,
      rows: [
        { category: 'c1', categoryLabel: 'Bibite', categoryLevel: 0, quantity: 5, lineRevenue: 20 },
        { category: 'c2', categoryLabel: 'Caffè', categoryLevel: 1, quantity: 2, lineRevenue: 8 },
        { category: 'c5', categoryLevel: 0, quantity: 1, lineRevenue: 1 },
      ],
    });
    expect(names()).toEqual(['Bibite', 'PRODUCT_CATEGORIES.NO_NAME']);
    expect(cells('tfoot')).toEqual([['quantity:6', 'averagePrice~21/6', 'lineRevenue:21']]);
  });

  it('shows the loading state while the catalog is read', () => {
    const { root } = render({ catalogLoading: true });
    expect(root.querySelector('fc-skeleton')).not.toBeNull();
    expect(root.querySelector('table')!.getAttribute('aria-busy')).toBe('true');
  });

  it('shows the empty state without lines', () => {
    const { root } = render({ rows: null, nodes: [] });
    expect(root.querySelector('fc-empty-state')).not.toBeNull();
    expect(root.querySelector('tfoot')).toBeNull();
  });

  it('has the change of each number against the reference: new for a line it had not, a dash where neither sold', () => {
    const { fixture, host, cells } = render({});
    host.comparison.set({
      rows: [],
      all: [
        compareRow(
          { category: 'c1', categoryLevel: 0 },
          { quantity: [4, 5], lineRevenue: [10, 20] },
        ),
        compareRow({ category: 'c2', categoryLevel: 1 }, { quantity: [2, 2], lineRevenue: [8, 8] }),
        compareRow(
          { category: 'c3', categoryLevel: 0 },
          { quantity: [0, 1], lineRevenue: [0, 5] },
          'b',
        ),
        compareRow(
          { category: 'c5', categoryLevel: 0 },
          { quantity: [3, 0], lineRevenue: [3, 0] },
          'a',
        ),
        compareRow({ category: null }, { quantity: [1, 1], lineRevenue: [1, 2] }),
        compareRow(
          { category: null, categoryLevel: 0 },
          { quantity: [1, 0], lineRevenue: [1, 0] },
          'a',
        ),
      ],
      totals: {},
      truncated: { a: false, b: false },
    });
    fixture.detectChanges();
    // Caffè is level 1; Cibo and the deleted category are new; with no category A had two rows.
    expect(cells()).toEqual([
      ['quantity:5▲ +25%', 'averagePrice~20/5', 'lineRevenue:20▲ +100%'],
      ['quantity:2 0%', 'averagePrice~8/2', 'lineRevenue:8 0%'],
      ['quantity:0 –', 'averagePrice~0/0', 'lineRevenue:0 –'],
      ['quantity:1 STATS.COMPARISON.NEW', 'averagePrice~5/1', 'lineRevenue:5 STATS.COMPARISON.NEW'],
      ['quantity:1 STATS.COMPARISON.NEW', 'averagePrice~3/1', 'lineRevenue:3 STATS.COMPARISON.NEW'],
      ['quantity:1▼ −50%', 'averagePrice~2/1', 'lineRevenue:2 0%'],
    ]);
    // The totals of A: its first level and its sales without a category (9 and 15).
    expect(cells('tfoot')).toEqual([
      ['quantity:8▼ −11.1%', 'averagePrice~30/8', 'lineRevenue:30▲ +100%'],
    ]);
  });
});
