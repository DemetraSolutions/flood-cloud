import { TestBed } from '@angular/core/testing';
import { settle } from '../../../testing/api';
import { I18nService } from '../../core/i18n/i18n.service';
import { SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { MatchChoices, MatchLine, PassiveMatches } from './passive-matches';

const plain = (text: string) => text.replace(/ /g, ' ');

const LINES: MatchLine[] = [
  { index: 0, description: 'Farina 00', quantity: 2, unit: 'KG', netTotal: 10, ambiguous: false },
  { index: 1, description: 'Zucchero', quantity: 1.5, unit: null, netTotal: 3, ambiguous: true },
  { index: 2, description: '', quantity: 1, unit: null, netTotal: 1, ambiguous: false },
];

function render(options: { choices?: MatchChoices; search?: ((text: string) => Promise<readonly SearchOption[]>) | null; errors?: Record<number, string> } = {}) {
  TestBed.configureTestingModule({});
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture = TestBed.createComponent(PassiveMatches);
  fixture.componentRef.setInput('lines', LINES);
  fixture.componentRef.setInput('currency', 'EUR');
  fixture.componentRef.setInput('choices', options.choices ?? {});
  if (options.search !== undefined) {
    fixture.componentRef.setInput('search', options.search);
  }
  if (options.errors !== undefined) {
    fixture.componentRef.setInput('errors', options.errors);
  }
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const changes: MatchChoices[] = [];
  fixture.componentInstance.choices.subscribe((value) => changes.push(value));
  const items = () => [...root.querySelectorAll<HTMLElement>('li.line')];
  const view = async () => {
    await settle();
    fixture.detectChanges();
  };
  return { fixture, root, items, changes, view };
}

describe('PassiveMatches', () => {
  it('lists the lines with quantity, unit, amount and a dash for a missing description', () => {
    const { items } = render();
    expect(items()).toHaveLength(3);
    expect(plain(items()[0].textContent ?? '')).toContain('Farina 00');
    expect(plain(items()[0].textContent ?? '')).toContain('2 KG · 10,00 €');
    expect(plain(items()[1].textContent ?? '')).toContain('1,5 · 3,00 €');
    expect(items()[2].querySelector('.description')?.textContent).toBe('—');
  });

  it('says a line is free, ambiguous or matched by the server, with the product of the match', () => {
    const { items } = render({ choices: { 0: { productId: 'p1', name: 'Farina del mulino', by: 'barcode' }, 2: { productId: 'p2', name: 'Altro', by: null } } });
    expect(items()[0].textContent).toContain('DOCUMENTS.PASSIVE.BY.BARCODE');
    expect(items()[0].textContent).toContain('Farina del mulino');
    expect(items()[1].textContent).toContain('DOCUMENTS.PASSIVE.AMBIGUOUS');
    expect(items()[2].textContent).not.toContain('DOCUMENTS.PASSIVE.FREE_LINE');
    expect(items()[2].textContent).not.toContain('DOCUMENTS.PASSIVE.BY');
  });

  it('says a line without a choice is free', () => {
    expect(render().items()[0].textContent).toContain('DOCUMENTS.PASSIVE.FREE_LINE');
  });

  describe('without a way to search', () => {
    it('only shows the product of the choice', () => {
      const { items, root } = render({ search: null, choices: { 0: { productId: 'p1', name: 'Farina del mulino', by: 'supplierCode' } } });
      expect(root.querySelector('fc-search-combobox')).toBeNull();
      expect(items()[0].querySelector('.product')?.textContent).toBe('Farina del mulino');
      expect(items()[1].querySelector('.product')).toBeNull();
    });
  });

  describe('with a search', () => {
    const products: SearchOption[] = [
      { value: 'p9', label: 'Latte' },
      { value: 'p8', label: 'Burro' },
    ];

    it('lets the user choose a product for a line, keeping the other choices', async () => {
      const search = vi.fn(() => Promise.resolve(products));
      const { items, view, changes } = render({ search, choices: { 0: { productId: 'p1', name: 'Farina', by: 'barcode' } } });
      const input = items()[1].querySelector<HTMLInputElement>('input[role="combobox"]')!;
      expect(input.value).toBe('');
      input.click();
      await view();
      expect(search).toHaveBeenCalledWith('');
      items()[1].querySelectorAll<HTMLElement>('li[role="option"]')[1].click();
      await view();
      expect(changes).toEqual([
        {
          0: { productId: 'p1', name: 'Farina', by: 'barcode' },
          1: { productId: 'p8', name: 'Burro', by: null },
        },
      ]);
      expect(items()[1].textContent).not.toContain('DOCUMENTS.PASSIVE.AMBIGUOUS');
    });

    it('clears the choice to leave the line free', async () => {
      const { items, view, changes } = render({
        search: () => Promise.resolve(products),
        choices: { 0: { productId: 'p1', name: 'Farina', by: 'barcode' }, 2: { productId: 'p2', name: 'Altro', by: null } },
      });
      expect(items()[0].querySelector<HTMLInputElement>('input[role="combobox"]')!.value).toBe('Farina');
      items()[0].querySelector<HTMLButtonElement>('button')!.click();
      await view();
      expect(changes).toEqual([{ 2: { productId: 'p2', name: 'Altro', by: null } }]);
    });

    it('shows the message of the server for a line', () => {
      const { items } = render({ search: () => Promise.resolve([]), errors: { 1: 'Prodotto non valido' } });
      expect(items()[1].textContent).toContain('Prodotto non valido');
      expect(items()[1].querySelector('input[role="combobox"]')?.getAttribute('aria-invalid')).toBe('true');
      expect(items()[0].querySelector('input[role="combobox"]')?.getAttribute('aria-invalid')).toBeNull();
    });
  });
});
