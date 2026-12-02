import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { StatsTable } from './stats-table';

@Component({
  imports: [StatsTable],
  template: `<fc-stats-table
    caption="Venduto"
    [headers]="headers"
    [rows]="rows()"
    [totals]="totals()"
    [loading]="loading()"
    [openKeys]="openKeys()"
    (open)="opened.push($event)"
  />`,
})
class Host {
  readonly openKeys = signal<(string | null)[] | null>(null);
  readonly opened: string[] = [];
  readonly headers = ['Punto', 'Vendite', 'Venduto'];
  readonly rows = signal<string[][]>([
    ['Bar Roma', '3', '30,00 €'],
    ['Bar Milano', '1', '5,00 €'],
  ]);
  readonly totals = signal<string[] | null>(['Totale', '4', '35,00 €']);
  readonly loading = signal(false);
}

function render() {
  TestBed.configureTestingModule({});
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement };
}

describe('StatsTable', () => {
  it('names the table, heads the columns, makes the first cell the header of the row and aligns the numbers to the end', () => {
    const { root } = render();
    expect(root.querySelector('[role=region]')!.getAttribute('aria-label')).toBe('Venduto');
    expect(root.querySelector('caption')!.textContent!.trim()).toBe('Venduto');
    const heads = [...root.querySelectorAll('thead th')];
    expect(heads.map((h) => h.textContent)).toEqual(['Punto', 'Vendite', 'Venduto']);
    expect(heads.map((h) => h.getAttribute('data-align'))).toEqual(['start', 'end', 'end']);
    const rows = [...root.querySelectorAll('tbody tr')];
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector('th[scope=row]')!.textContent).toBe('Bar Roma');
    expect([...rows[0].querySelectorAll('td')].map((c) => c.textContent)).toEqual(['3', '30,00 €']);
    expect(rows[0].querySelector('td')!.getAttribute('data-align')).toBe('end');
  });

  it('ends with the totals line when there is one', () => {
    const { root } = render();
    const foot = root.querySelector('tfoot tr')!;
    expect(foot.querySelector('th[scope=row]')!.textContent).toBe('Totale');
    expect([...foot.querySelectorAll('td')].map((c) => c.textContent)).toEqual(['4', '35,00 €']);
  });

  it('has no totals line without totals', () => {
    const { fixture, root } = render();
    fixture.componentInstance.totals.set(null);
    fixture.detectChanges();
    expect(root.querySelector('tfoot')).toBeNull();
  });

  it('shows a skeleton and says it is busy while loading', () => {
    const { fixture, root } = render();
    fixture.componentInstance.loading.set(true);
    fixture.detectChanges();
    expect(root.querySelector('table')!.getAttribute('aria-busy')).toBe('true');
    expect(root.querySelector('fc-skeleton')).not.toBeNull();
    expect(root.querySelector('tbody th')).toBeNull();
    expect(root.querySelector('tfoot')).toBeNull();
  });

  it('shows the empty state, without totals, when there are no rows', () => {
    const { fixture, root } = render();
    fixture.componentInstance.rows.set([]);
    fixture.detectChanges();
    expect(root.querySelector('table')!.getAttribute('aria-busy')).toBeNull();
    expect(root.querySelector('fc-empty-state')!.textContent).toContain('TABLE.EMPTY.TITLE');
    expect(root.querySelector('tfoot')).toBeNull();
  });

  it('opens no row without keys', () => {
    const { root } = render();
    expect(root.querySelector('tbody button')).toBeNull();
  });

  it('shows the name of a row with a key as a button that emits it, and the others as text', () => {
    const { fixture, root } = render();
    fixture.componentInstance.openKeys.set(['p1', null]);
    fixture.detectChanges();
    const buttons = root.querySelectorAll<HTMLButtonElement>('tbody th button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].textContent).toBe('Bar Roma');
    buttons[0].click();
    expect(fixture.componentInstance.opened).toEqual(['p1']);
    expect(root.querySelectorAll('tbody tr')[1].querySelector('th')!.textContent).toBe(
      'Bar Milano',
    );
  });
});
