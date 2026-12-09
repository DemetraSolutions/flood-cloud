import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatrixRow, MatrixTotals, StatsMatrix } from './stats-matrix';

@Component({
  imports: [StatsMatrix],
  template: `<fc-stats-matrix
    caption="Venduto"
    corner="Prodotto"
    totalLabel="Totale"
    [columns]="['Roma', 'Milano']"
    [rows]="rows()"
    [totals]="totals()"
  />`,
})
class Host {
  readonly rows = signal<readonly MatrixRow[]>([
    {
      label: 'Caffè',
      cells: [{ text: '60 €', detail: '75%', level: 0.75 }, null],
      total: { text: '80 €', detail: 'Qtà 40' },
    },
    {
      label: 'Cornetto',
      cells: [
        { text: '1 €', level: 5 },
        { text: '2 €', level: -1 },
      ],
      total: { text: '3 €' },
    },
    {
      label: 'Tè',
      cells: [{ text: '1 €' }, null],
      total: { text: '1 €' },
    },
  ]);
  readonly totals = signal<MatrixTotals | null>({
    label: 'Totale',
    cells: [{ text: '62 €' }, { text: '22 €', detail: 'Qtà 3' }],
    total: { text: '84 €' },
  });
}

describe('StatsMatrix', () => {
  async function render() {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    return fixture;
  }

  const texts = (nodes: Iterable<Element>) =>
    [...nodes].map((node) => node.textContent!.replace(/\s+/g, ' ').trim());

  it('draws the headers of the columns and the rows, a dash where there is no figure, and the totals', async () => {
    const fixture = await render();
    const root = fixture.nativeElement as HTMLElement;
    expect(texts(root.querySelectorAll('thead th'))).toEqual([
      'Prodotto',
      'Roma',
      'Milano',
      'Totale',
    ]);
    expect(root.querySelectorAll('thead th[scope=col]')).toHaveLength(4);
    expect(texts(root.querySelectorAll('tbody th[scope=row]'))).toEqual([
      'Caffè',
      'Cornetto',
      'Tè',
    ]);
    expect(
      [...root.querySelectorAll('tbody tr')].map((row) => texts(row.querySelectorAll('td'))),
    ).toEqual([
      ['60 €75%', '–', '80 €Qtà 40'],
      ['1 €', '2 €', '3 €'],
      ['1 €', '–', '1 €'],
    ]);
    expect(texts(root.querySelectorAll('tfoot th, tfoot td'))).toEqual([
      'Totale',
      '62 €',
      '22 €Qtà 3',
      '84 €',
    ]);
    expect(root.querySelector('caption')!.textContent!.trim()).toBe('Venduto');
    expect(root.querySelector('[role=region]')!.getAttribute('aria-label')).toBe('Venduto');
  });

  it('colours the cells by their level, kept between 0 and 1', async () => {
    const fixture = await render();
    const levels = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('td.heat'),
    ].map((cell) => cell.style.getPropertyValue('--level'));
    expect(levels).toEqual(['0.75', '1', '0', '0']);
  });

  it('has no totals line without totals', async () => {
    const fixture = await render();
    fixture.componentInstance.totals.set(null);
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).querySelector('tfoot')).toBeNull();
  });
});
