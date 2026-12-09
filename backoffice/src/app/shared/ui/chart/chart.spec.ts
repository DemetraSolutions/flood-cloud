import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { I18nService } from '../../../core/i18n/i18n.service';
import { ThemeService } from '../../../core/theme/theme.service';
import { Chart } from './chart';
import { CHART_RUNTIME, ChartInstance, ChartRuntime } from './chart-runtime';
import { ChartGuide, ChartKind, ChartSeries } from './chart.types';

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  readonly observe = vi.fn();
  readonly disconnect = vi.fn();
  constructor(readonly callback: () => void) {
    FakeResizeObserver.instances.push(this);
  }
}

const TRANSLATIONS: Record<string, string> = {
  'CHART.SHOW_TABLE': 'Mostra tabella',
  'CHART.HIDE_TABLE': 'Nascondi tabella',
  'CHART.CATEGORY': 'Categoria',
  'CHART.EMPTY_TITLE': 'Nessun dato',
  'CHART.EMPTY_MESSAGE': 'Niente da mostrare',
  'ERRORS.GENERIC.TITLE': 'Errore',
  'COMMON.LOADING': 'Caricamento',
  'COMMON.RETRY': 'Riprova',
};

function stubMatchMedia(reduced: boolean | 'absent') {
  vi.stubGlobal(
    'matchMedia',
    reduced === 'absent'
      ? undefined
      : vi.fn((query: string) => ({
          matches: query.includes('reduced-motion') ? reduced : false,
          addEventListener: vi.fn(),
        })),
  );
}

function fakeInstance() {
  return { setOption: vi.fn(), resize: vi.fn(), dispose: vi.fn() } satisfies ChartInstance;
}

@Component({
  imports: [Chart],
  template: `<fc-chart
    [kind]="kind()"
    [categories]="categories()"
    [series]="series()"
    [label]="label()"
    [stacked]="stacked()"
    [guides]="guides()"
    [format]="format()"
    [loading]="loading()"
    [error]="error()"
    [retryable]="retryable()"
    [requestId]="requestId()"
    (retry)="retries.set(retries() + 1)"
  />`,
})
class Host {
  readonly kind = signal<ChartKind>('line');
  readonly categories = signal<readonly string[]>(['Lun', 'Mar']);
  readonly series = signal<readonly ChartSeries[]>([{ name: 'Venduto', values: [1.5, null] }]);
  readonly label = signal('Venduto per giorno');
  readonly stacked = signal(false);
  readonly guides = signal<readonly ChartGuide[]>([]);
  readonly format = signal<(value: number) => string>((value) => `${value} €`);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly retryable = signal(true);
  readonly requestId = signal<string | null>(null);
  readonly retries = signal(0);
}

@Component({
  imports: [Chart],
  template: `
    <fc-chart kind="bar" [categories]="['A']" [series]="[{ name: 'S', values: [1] }]" label="One" />
    <fc-chart kind="bar" [categories]="['A']" [series]="[{ name: 'S', values: [1] }]" label="Two" />
  `,
})
class TwoCharts {}

@Component({
  imports: [Chart],
  template: `<fc-chart
    kind="line"
    [categories]="['A', 'B']"
    [series]="[{ name: 'S', values: [1, 2] }]"
    [titles]="['Day A', 'Day B']"
    [dataToggle]="false"
    label="Days"
  />`,
})
class OwnTable {}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  FakeResizeObserver.instances = [];
});

describe('Chart', () => {
  let instance: ReturnType<typeof fakeInstance>;
  let create: ReturnType<typeof vi.fn>;
  let loader: ReturnType<typeof vi.fn>;

  function configure(
    options: { reduced?: boolean | 'absent'; loaderResult?: Promise<ChartRuntime> } = {},
  ) {
    instance = fakeInstance();
    create = vi.fn(() => instance);
    const runtime: ChartRuntime = { create: create as unknown as ChartRuntime['create'] };
    loader = vi.fn(() => options.loaderResult ?? Promise.resolve(runtime));
    stubMatchMedia(options.reduced ?? false);
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: CHART_RUNTIME, useValue: loader },
      ],
    });
    vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation(
      (key) => TRANSLATIONS[key] ?? key,
    );
  }

  async function render<T = Host>(component: new () => T = Host as never) {
    const fixture = TestBed.createComponent(component);
    await fixture.whenStable();
    return { fixture, host: fixture.componentInstance, root: fixture.nativeElement as HTMLElement };
  }

  /** The option of the last `setOption`, as a loose record. */
  function lastOption(): Record<string, any> {
    return instance.setOption.mock.lastCall![0] as Record<string, any>;
  }

  async function settle(fixture: ComponentFixture<unknown>) {
    await fixture.whenStable();
    await fixture.whenStable();
  }

  describe('drawing', () => {
    it('creates the chart after the first render and draws the option built from the inputs', async () => {
      configure();
      const { root } = await render();
      expect(loader).toHaveBeenCalledTimes(1);
      const canvas = root.querySelector<HTMLElement>('.canvas')!;
      expect(create).toHaveBeenCalledExactlyOnceWith(canvas);
      expect(instance.setOption).toHaveBeenCalledTimes(1);
      const option = lastOption();
      expect(option['series'][0]).toMatchObject({
        type: 'line',
        name: 'Venduto',
        data: [1.5, null],
      });
      expect(option['xAxis'].data).toEqual(['Lun', 'Mar']);
      expect(option['yAxis'].axisLabel.formatter(2)).toBe('2 €');
      expect(option['animation']).toBe(true);
      expect(option['series'][0].stack).toBeUndefined();
    });

    it('passes kind and stacked to the option', async () => {
      configure();
      const { fixture, host } = await render();
      host.kind.set('bar');
      host.stacked.set(true);
      await settle(fixture);
      expect(lastOption()['series'][0]).toMatchObject({ type: 'bar', stack: 'total' });
    });

    it('redraws when the data changes, on the same instance', async () => {
      configure();
      const { fixture, host } = await render();
      host.categories.set(['Lun', 'Mar', 'Mer']);
      host.series.set([{ name: 'Venduto', values: [1, 2, 3] }]);
      await settle(fixture);
      expect(instance.setOption).toHaveBeenCalledTimes(2);
      expect(lastOption()['series'][0].data).toEqual([1, 2, 3]);
      expect(create).toHaveBeenCalledTimes(1);
    });

    it('redraws when the scheme changes, without creating the chart again', async () => {
      configure();
      const { fixture } = await render();
      TestBed.inject(ThemeService).select('dark');
      await settle(fixture);
      expect(instance.setOption).toHaveBeenCalledTimes(2);
      expect(create).toHaveBeenCalledTimes(1);
      expect(instance.dispose).not.toHaveBeenCalled();
    });

    it('resizes when its element does', async () => {
      configure();
      await render();
      const [observer] = FakeResizeObserver.instances;
      expect(FakeResizeObserver.instances).toHaveLength(1);
      expect(observer.observe).toHaveBeenCalledOnce();
      expect(instance.resize).not.toHaveBeenCalled();
      observer.callback();
      expect(instance.resize).toHaveBeenCalledTimes(1);
    });

    it('disposes the chart and disconnects the observer when destroyed', async () => {
      configure();
      const { fixture } = await render();
      const [observer] = FakeResizeObserver.instances;
      fixture.destroy();
      expect(observer.disconnect).toHaveBeenCalledOnce();
      expect(instance.dispose).toHaveBeenCalledOnce();
    });

    it('creates nothing when destroyed before the library is loaded', async () => {
      let resolve!: (runtime: ChartRuntime) => void;
      configure({ loaderResult: new Promise<ChartRuntime>((r) => (resolve = r)) });
      const fixture = TestBed.createComponent(Host);
      fixture.detectChanges();
      await Promise.resolve();
      fixture.destroy();
      resolve({ create: create as unknown as ChartRuntime['create'] });
      await new Promise((r) => setTimeout(r));
      expect(create).not.toHaveBeenCalled();
      expect(FakeResizeObserver.instances).toHaveLength(0);
      expect(instance.setOption).not.toHaveBeenCalled();
    });

    it('does not animate with reduced motion', async () => {
      configure({ reduced: true });
      await render();
      expect(lastOption()['animation']).toBe(false);
    });

    it('animates when matchMedia is not available', async () => {
      configure({ reduced: 'absent' });
      await render();
      expect(lastOption()['animation']).toBe(true);
    });
  });

  describe('states', () => {
    it('shows a skeleton and no drawing while loading, then draws when ready', async () => {
      configure();
      const { fixture, host, root } = await render();
      instance.setOption.mockClear();
      host.loading.set(true);
      await settle(fixture);
      expect(root.querySelector('fc-skeleton')).not.toBeNull();
      expect(root.querySelector<HTMLElement>('.canvas')!.hidden).toBe(true);
      expect(root.querySelector('.data')).toBeNull();
      expect(instance.setOption).not.toHaveBeenCalled();
      host.loading.set(false);
      await settle(fixture);
      expect(root.querySelector('fc-skeleton')).toBeNull();
      expect(root.querySelector<HTMLElement>('.canvas')!.hidden).toBe(false);
      expect(instance.setOption).toHaveBeenCalledTimes(1);
    });

    it('does not draw while loading from the start', async () => {
      configure();
      const fixture = TestBed.createComponent(Host);
      fixture.componentInstance.loading.set(true);
      await fixture.whenStable();
      expect(create).toHaveBeenCalledTimes(1);
      expect(instance.setOption).not.toHaveBeenCalled();
    });

    it('shows the error with a retry that emits', async () => {
      configure();
      const { fixture, host, root } = await render();
      host.error.set('Impossibile leggere i dati');
      host.requestId.set('req-9');
      await settle(fixture);
      const state = root.querySelector('fc-error-state')!;
      expect(state.getAttribute('role')).toBe('alert');
      expect(state.querySelector('.title')?.textContent).toBe('Errore');
      expect(state.querySelector('.message')?.textContent).toBe('Impossibile leggere i dati');
      expect(root.querySelector<HTMLElement>('.canvas')!.hidden).toBe(true);
      expect(root.querySelector('.data')).toBeNull();
      state.querySelector('button')!.click();
      expect(host.retries()).toBe(1);
    });

    it('hides the retry button when the error is not retryable', async () => {
      configure();
      const { fixture, host, root } = await render();
      host.error.set('Impossibile leggere i dati');
      host.retryable.set(false);
      await settle(fixture);
      expect(root.querySelector('fc-error-state')).not.toBeNull();
      expect(root.querySelector('fc-error-state button')).toBeNull();
    });

    it('shows the empty state without categories', async () => {
      configure();
      const { fixture, host, root } = await render();
      instance.setOption.mockClear();
      host.categories.set([]);
      host.series.set([{ name: 'Venduto', values: [] }]);
      await settle(fixture);
      expect(root.querySelector('fc-empty-state .title')?.textContent).toBe('Nessun dato');
      expect(root.querySelector('fc-empty-state .message')?.textContent).toBe('Niente da mostrare');
      expect(root.querySelector<HTMLElement>('.canvas')!.hidden).toBe(true);
      expect(instance.setOption).not.toHaveBeenCalled();
    });

    it('shows the empty state when every value is null', async () => {
      configure();
      const { fixture, host, root } = await render();
      host.series.set([
        { name: 'A', values: [null, null] },
        { name: 'B', values: [null, null] },
      ]);
      await settle(fixture);
      expect(root.querySelector('fc-empty-state')).not.toBeNull();
      expect(root.querySelector('.data')).toBeNull();
    });

    it('is not empty when at least one series has a value', async () => {
      configure();
      const { host, root } = await render();
      host.series.set([
        { name: 'A', values: [null, null] },
        { name: 'B', values: [null, 0] },
      ]);
      expect(root.querySelector('fc-empty-state')).toBeNull();
    });
  });

  describe('accessibility', () => {
    it('names the drawing as an image', async () => {
      configure();
      const { root } = await render();
      const canvas = root.querySelector('.canvas')!;
      expect(canvas.getAttribute('role')).toBe('img');
      expect(canvas.getAttribute('aria-label')).toBe('Venduto per giorno');
    });

    it('always has the data as a table with caption, headers and formatted values', async () => {
      configure();
      const { root } = await render();
      const table = root.querySelector('table')!;
      expect(table.querySelector('caption')?.textContent?.trim()).toBe('Venduto per giorno');
      const heads = [...table.querySelectorAll('thead th')];
      expect(heads.map((th) => th.textContent)).toEqual(['Categoria', 'Venduto']);
      expect(heads.every((th) => th.getAttribute('scope') === 'col')).toBe(true);
      const rows = [...table.querySelectorAll('tbody tr')];
      expect(rows).toHaveLength(2);
      expect(rows[0].querySelector('th')?.getAttribute('scope')).toBe('row');
      expect(rows[0].querySelector('th')?.textContent).toBe('Lun');
      expect([...rows[0].querySelectorAll('td')].map((td) => td.textContent)).toEqual(['1.5 €']);
      expect([...rows[1].querySelectorAll('td')].map((td) => td.textContent)).toEqual(['–']);
    });

    it('writes the values of a series with its own format', async () => {
      configure();
      const { fixture, host, root } = await render();
      host.series.set([
        { name: 'Venduto', values: [1.5, 2] },
        { name: 'Quota', values: [0.25, null], format: (value) => `${value * 100}%` },
      ]);
      await settle(fixture);
      const rows = [...root.querySelectorAll('tbody tr')];
      expect([...rows[0].querySelectorAll('td')].map((td) => td.textContent)).toEqual([
        '1.5 €',
        '25%',
      ]);
      expect([...rows[1].querySelectorAll('td')].map((td) => td.textContent)).toEqual(['2 €', '–']);
    });

    it('writes a share with the amount it stands for in a chart of shares', async () => {
      configure();
      const { fixture, host, root } = await render();
      host.kind.set('area-100');
      host.series.set([
        { name: 'Contanti', values: [0.25, null], labels: ['10 €', '0 €'] },
        { name: 'Carte', values: [0.75, null] },
      ]);
      await settle(fixture);
      const rows = [...root.querySelectorAll('tbody tr')];
      expect([...rows[0].querySelectorAll('td')].map((td) => td.textContent)).toEqual([
        '0.25 € (10 €)',
        '0.75 €',
      ]);
      expect([...rows[1].querySelectorAll('td')].map((td) => td.textContent)).toEqual(['–', '–']);
    });

    it('passes the reference lines to the option', async () => {
      configure();
      const { fixture, host } = await render();
      host.guides.set([{ axis: 'y', value: 80, label: '80%' }]);
      await settle(fixture);
      expect(lastOption()['series'][0].markLine.data[0]).toMatchObject({ yAxis: 80 });
    });

    it('writes the changes of a waterfall with their sign and the two totals without', async () => {
      configure();
      const { fixture, host, root } = await render();
      host.kind.set('waterfall');
      host.categories.set(['Da', 'Su', 'Giù', 'A']);
      host.series.set([{ name: 'Venduto', values: [10, 5, -3, 12] }]);
      await settle(fixture);
      const cells = [...root.querySelectorAll('tbody td')].map((td) => td.textContent);
      expect(cells).toEqual(['10 €', '+5 €', '−3 €', '12 €']);
    });

    it('shows a dash for the values a series does not have', async () => {
      configure();
      const { fixture, host, root } = await render();
      host.categories.set(['Lun', 'Mar', 'Mer']);
      await settle(fixture);
      const last = [...root.querySelectorAll('tbody tr')].at(-1)!;
      expect(last.querySelector('th')?.textContent).toBe('Mer');
      expect(last.querySelector('td')?.textContent).toBe('–');
    });

    it('works as the root component with the default format and height', async () => {
      configure();
      const fixture = TestBed.createComponent(Chart);
      fixture.componentRef.setInput('kind', 'bar');
      fixture.componentRef.setInput('categories', ['A']);
      fixture.componentRef.setInput('series', [{ name: 'S', values: [3] }]);
      fixture.componentRef.setInput('label', 'Direct');
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      expect(root.querySelector('td')?.textContent).toBe('3');
      expect(root.querySelector<HTMLElement>('.canvas')!.style.blockSize).toBe('20rem');
    });

    it('keeps the table visually hidden until the button opens it', async () => {
      configure();
      const { fixture, root } = await render();
      const button = root.querySelector<HTMLButtonElement>('button.toggle')!;
      const panel = root.querySelector<HTMLElement>(`#${button.getAttribute('aria-controls')}`)!;
      expect(panel.querySelector('table')).not.toBeNull();
      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(button.textContent?.trim()).toBe('Mostra tabella');
      expect(panel.classList.contains('visually-hidden')).toBe(true);

      button.click();
      await fixture.whenStable();
      expect(button.getAttribute('aria-expanded')).toBe('true');
      expect(button.textContent?.trim()).toBe('Nascondi tabella');
      expect(panel.classList.contains('visually-hidden')).toBe(false);

      button.click();
      await fixture.whenStable();
      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(panel.classList.contains('visually-hidden')).toBe(true);
    });

    it('has no button for its table when the card shows one, and heads the tooltip with the titles', async () => {
      configure();
      const { root } = await render(OwnTable);
      expect(root.querySelector('button.toggle')).toBeNull();
      expect(root.querySelector('.data')!.classList.contains('hidden-data')).toBe(true);
      expect(root.querySelector('.data .visually-hidden table')).not.toBeNull();
      const tooltip = lastOption()['tooltip'].formatter as (params: unknown) => string;
      expect(
        tooltip([{ seriesIndex: 0, dataIndex: 1, value: 2, marker: '', axisValueLabel: 'B' }]),
      ).toContain('Day B');
    });

    it('gives each chart on the page its own panel id', async () => {
      configure();
      const { root } = await render(TwoCharts);
      const buttons = [...root.querySelectorAll('button.toggle')];
      expect(buttons).toHaveLength(2);
      const ids = buttons.map((button) => button.getAttribute('aria-controls')!);
      expect(new Set(ids).size).toBe(2);
      for (const id of ids) {
        expect(root.querySelectorAll(`#${id}`)).toHaveLength(1);
      }
    });
  });
});
