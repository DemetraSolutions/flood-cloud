import { signal } from '@angular/core';
import { EMPTY, Observable, Subject, throwError } from 'rxjs';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { StatsExport } from './stats-export';
import { PRINT_PAGE, StatsExportApi } from './stats-export-api';
import { StatsFilters } from './stats-filters';
import { StatsProgress } from './stats-stream';
import { StatsExportSource } from './stats.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';

const SOURCE: StatsExportSource = {
  query: {
    from: '2026-11-01',
    to: '2026-11-30',
    queries: [{ id: 'byDay', measures: ['revenue'], dimensions: ['day'] }],
  },
  report: {
    title: 'Vendite per giorno',
    sections: [
      {
        query: 'byDay',
        title: 'Venduto',
        columns: [
          { key: 'day', label: 'Giorno' },
          { key: 'revenue', label: 'Venduto' },
        ],
        chart: { kind: 'line', measures: ['revenue'] },
      },
    ],
  },
};

function setup(options: { source?: StatsExportSource | null; groupId?: string | null } = {}) {
  const download = vi.fn<
    (groupId: string, request: unknown, route: unknown) => Observable<StatsProgress>
  >(() => EMPTY);
  const print = vi.fn();
  TestBed.configureTestingModule({
    providers: [
      { provide: StatsExportApi, useValue: { download } },
      {
        provide: StatsFilters,
        useValue: { groupId: signal(options.groupId === undefined ? GROUP : options.groupId) },
      },
      { provide: PRINT_PAGE, useValue: print },
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  const fixture = TestBed.createComponent(StatsExport);
  fixture.componentRef.setInput('request', options.source === undefined ? SOURCE : options.source);
  fixture.detectChanges();
  return { fixture, download, print, toast: TestBed.inject(ToastService) };
}

const root = (fixture: ComponentFixture<StatsExport>) => fixture.nativeElement as HTMLElement;
const trigger = (fixture: ComponentFixture<StatsExport>) => root(fixture).querySelector('button')!;
const items = (fixture: ComponentFixture<StatsExport>) =>
  Array.from(root(fixture).querySelectorAll<HTMLButtonElement>('.entries button'));

async function openMenu(fixture: ComponentFixture<StatsExport>) {
  trigger(fixture).click();
  fixture.detectChanges();
}

describe('StatsExport', () => {
  it('shows a closed menu button named by the dictionary', () => {
    const { fixture } = setup();
    expect(trigger(fixture).textContent).toContain('STATS.EXPORT.LABEL');
    expect(trigger(fixture).getAttribute('aria-expanded')).toBe('false');
    expect(trigger(fixture).disabled).toBe(false);
    expect(root(fixture).querySelector('.entries')).toBeNull();
  });

  it('is disabled while there is nothing to export', () => {
    expect(trigger(setup({ source: null }).fixture).disabled).toBe(true);
  });

  it('is disabled when there is no group', () => {
    expect(trigger(setup({ groupId: null }).fixture).disabled).toBe(true);
  });

  it('lists CSV, Excel, PDF and Print in a labelled list wired to the button', async () => {
    const { fixture } = setup();
    await openMenu(fixture);
    const list = root(fixture).querySelector('ul')!;
    expect(trigger(fixture).getAttribute('aria-expanded')).toBe('true');
    expect(trigger(fixture).getAttribute('aria-controls')).toBe(list.id);
    expect(list.getAttribute('aria-label')).toBe('STATS.EXPORT.MENU');
    expect(items(fixture).map((item) => item.textContent!.trim())).toEqual([
      'STATS.EXPORT.CSV',
      'STATS.EXPORT.XLSX',
      'STATS.EXPORT.PDF',
      'STATS.EXPORT.PRINT',
    ]);
    trigger(fixture).click();
    fixture.detectChanges();
    expect(root(fixture).querySelector('.entries')).toBeNull();
  });

  it.each([
    [0, 'csv'],
    [1, 'xlsx'],
    [2, 'pdf'],
  ])(
    'exports the item %i as %s with the query and the report of the page',
    async (index, format) => {
      const { fixture, download } = setup();
      await openMenu(fixture);
      items(fixture)[index]!.click();
      fixture.detectChanges();
      expect(download).toHaveBeenCalledWith(GROUP, { ...SOURCE, format }, 'export');
      expect(root(fixture).querySelector('.entries')).toBeNull();
      expect(document.activeElement).toBe(trigger(fixture));
    },
  );

  it('sends the export to the route of the page (the advanced report, the comparison)', async () => {
    const { fixture, download } = setup();
    fixture.componentRef.setInput('route', 'compare/export');
    await openMenu(fixture);
    items(fixture)[0]!.click();
    expect(download).toHaveBeenCalledWith(GROUP, { ...SOURCE, format: 'csv' }, 'compare/export');
  });

  type Exporter = { export(format: string): void };

  it('shows it is busy with the progress, disabled, and sends one export at a time', async () => {
    const { fixture, download } = setup();
    const server = new Subject<StatsProgress>();
    download.mockReturnValueOnce(server);
    await openMenu(fixture);
    items(fixture)[0]!.click();
    fixture.detectChanges();
    expect(trigger(fixture).getAttribute('aria-busy')).toBe('true');
    expect(trigger(fixture).disabled).toBe(true);
    expect(root(fixture).querySelector('fc-stats-progress-bar')?.textContent).toContain(
      'STATS.PROGRESS.STARTING',
    );
    server.next({ done: 1, total: 4 });
    fixture.detectChanges();
    expect(root(fixture).querySelector('fc-stats-progress-bar')?.textContent).toContain(
      'STATS.PROGRESS.BLOCK',
    );
    // Another click that slips through while it runs is ignored.
    (fixture.componentInstance as unknown as Exporter).export('pdf');
    expect(download).toHaveBeenCalledTimes(1);
    server.complete();
    fixture.detectChanges();
    expect(trigger(fixture).getAttribute('aria-busy')).toBeNull();
    expect(trigger(fixture).disabled).toBe(false);
    expect(root(fixture).querySelector('fc-stats-progress-bar')).toBeNull();
  });

  it('cancels the export on "Annulla": the request stops and the button is free again', async () => {
    const { fixture, download, toast } = setup();
    const server = new Subject<StatsProgress>();
    download.mockReturnValueOnce(server);
    await openMenu(fixture);
    items(fixture)[0]!.click();
    fixture.detectChanges();
    expect(server.observed).toBe(true);
    root(fixture).querySelector<HTMLButtonElement>('fc-stats-progress-bar button')!.click();
    fixture.detectChanges();
    expect(server.observed).toBe(false);
    expect(trigger(fixture).disabled).toBe(false);
    expect(root(fixture).querySelector('fc-stats-progress-bar')).toBeNull();
    expect(toast.toasts()).toEqual([]);
  });

  it('stops listening when the page goes away', async () => {
    const { fixture, download } = setup();
    const server = new Subject<StatsProgress>();
    download.mockReturnValueOnce(server);
    await openMenu(fixture);
    items(fixture)[0]!.click();
    fixture.destroy();
    expect(server.observed).toBe(false);
  });

  it('ignores an export when there is nothing to export', () => {
    const { fixture, download } = setup({ source: null });
    (fixture.componentInstance as unknown as Exporter).export('csv');
    expect(download).not.toHaveBeenCalled();
  });

  it('says what went wrong in a toast, with the words of the statistics', async () => {
    const { fixture, download, toast } = setup();
    download.mockReturnValueOnce(
      throwError(() => new ApiError({ status: 503, code: 'STATS_TOO_HEAVY', message: 'x' })),
    );
    await openMenu(fixture);
    items(fixture)[2]!.click();
    fixture.detectChanges();
    expect(toast.toasts().map((one) => [one.kind, one.message])).toEqual([
      ['error', 'STATS.ERROR.TOO_HEAVY'],
    ]);
    expect(trigger(fixture).disabled).toBe(false);
  });

  it('uses the generic message for a failure that is not an API error', async () => {
    const { fixture, download, toast } = setup();
    download.mockReturnValueOnce(throwError(() => new Error('boom')));
    await openMenu(fixture);
    items(fixture)[0]!.click();
    expect(toast.toasts().map((one) => one.message)).toEqual(['ERRORS.GENERIC.MESSAGE']);
  });

  it('prints the page and closes the menu', async () => {
    const { fixture, print, download } = setup();
    await openMenu(fixture);
    items(fixture)[3]!.click();
    fixture.detectChanges();
    expect(print).toHaveBeenCalledTimes(1);
    expect(download).not.toHaveBeenCalled();
    expect(root(fixture).querySelector('.entries')).toBeNull();
  });

  it('closes with Esc and gives the focus back to the button; Esc on a closed menu does nothing', async () => {
    const { fixture } = setup();
    const press = () => {
      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      root(fixture).dispatchEvent(event);
      fixture.detectChanges();
      return event;
    };
    press();
    expect(document.activeElement).not.toBe(trigger(fixture));
    await openMenu(fixture);
    items(fixture)[0]!.focus();
    press();
    expect(root(fixture).querySelector('.entries')).toBeNull();
    expect(document.activeElement).toBe(trigger(fixture));
  });

  it('closes when the focus leaves, and stays open while it moves inside', async () => {
    document.body.append(document.createElement('button'));
    const { fixture } = setup();
    document.body.append(root(fixture));
    await openMenu(fixture);
    items(fixture)[0]!.dispatchEvent(
      new FocusEvent('focusout', { bubbles: true, relatedTarget: items(fixture)[1]! }),
    );
    fixture.detectChanges();
    expect(root(fixture).querySelector('.entries')).not.toBeNull();
    items(fixture)[1]!.dispatchEvent(
      new FocusEvent('focusout', {
        bubbles: true,
        relatedTarget: document.body.querySelector('button'),
      }),
    );
    fixture.detectChanges();
    expect(root(fixture).querySelector('.entries')).toBeNull();
    items(fixture); // no-op: the menu is closed
  });
});
