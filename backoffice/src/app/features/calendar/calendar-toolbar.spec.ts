import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { SelectOption } from '../../shared/ui/select/select';
import { CalendarToolbar } from './calendar-toolbar';
import { CalendarView } from './calendar.types';

const PLACES: SelectOption[] = [
  { value: 'p1', label: 'Bar Centrale' },
  { value: 'p2', label: 'Pub Nord' },
];
const COMPANIES: SelectOption[] = [
  { value: 'c1', label: 'Azienda Uno' },
  { value: 'c2', label: 'Azienda Due' },
];

interface Inputs {
  view?: CalendarView;
  ready?: boolean;
  showCompany?: boolean;
  placeId?: string;
  companyId?: string;
}

function render(inputs: Inputs = {}) {
  const fixture = TestBed.createComponent(CalendarToolbar);
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  const set = (name: string, value: unknown) => fixture.componentRef.setInput(name, value);
  set('view', inputs.view ?? 'week');
  set('title', 'Week of 7 December');
  set('year', 2026);
  set('month', 12);
  set('places', PLACES);
  set('placeId', inputs.placeId ?? 'p1');
  set('companies', COMPANIES);
  set('companyId', inputs.companyId ?? '');
  set('showCompany', inputs.showCompany ?? false);
  set('ready', inputs.ready ?? true);
  const root = fixture.nativeElement as HTMLElement;
  const emitted: Record<string, unknown[]> = {};
  const instance = fixture.componentInstance;
  for (const name of [
    'previous',
    'next',
    'today',
    'viewChange',
    'monthChange',
    'yearChange',
    'placeChange',
    'companyChange',
  ] as const) {
    emitted[name] = [];
    (instance[name] as { subscribe(fn: (value: unknown) => void): unknown }).subscribe((value) =>
      emitted[name]!.push(value),
    );
  }
  const stable = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  const button = (name: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (candidate) =>
        candidate.getAttribute('aria-label') === name || candidate.textContent?.trim() === name,
    )!;
  const select = (label: string) => {
    const found = [...root.querySelectorAll('label')].find((item) => item.textContent?.trim() === label);
    return found === undefined ? null : root.querySelector<HTMLSelectElement>(`#${found.htmlFor}`);
  };
  const choose = async (label: string, value: string) => {
    const control = select(label)!;
    control.value = value;
    control.dispatchEvent(new Event('change'));
    await stable();
  };
  return { fixture, root, emitted, stable, button, select, choose };
}

describe('CalendarToolbar', () => {
  it('shows the period and moves by the unit of the view', async () => {
    const view = render({ view: 'week' });
    await view.stable();

    expect(view.root.querySelector('h2')!.textContent).toBe('Week of 7 December');
    view.button('CALENDAR.NAV.PREVIOUS.WEEK').click();
    view.button('CALENDAR.NAV.NEXT.WEEK').click();
    view.button('CALENDAR.TOOLBAR.TODAY').click();

    expect(view.emitted['previous']).toHaveLength(1);
    expect(view.emitted['next']).toHaveLength(1);
    expect(view.emitted['today']).toHaveLength(1);
  });

  it.each([
    ['day', 'DAY'],
    ['week', 'WEEK'],
    ['month', 'MONTH'],
    ['year', 'YEAR'],
    ['staff', 'DAY'],
  ] as const)('names the arrows after the unit of the %s view', async (name, unit) => {
    const view = render({ view: name });
    await view.stable();

    expect(view.button(`CALENDAR.NAV.PREVIOUS.${unit}`)).toBeDefined();
    expect(view.button(`CALENDAR.NAV.NEXT.${unit}`)).toBeDefined();
  });

  it('offers twelve months and eleven years around the current ones', async () => {
    const view = render();
    await view.stable();

    const month = view.select('CALENDAR.TOOLBAR.MONTH')!;
    expect(month.options).toHaveLength(12);
    expect(month.value).toBe('12');
    expect(month.options[0]!.textContent?.trim()).toMatch(/gennaio|january/i);
    const year = view.select('CALENDAR.TOOLBAR.YEAR')!;
    expect([...year.options].map((option) => option.value)).toEqual(
      Array.from({ length: 11 }, (_, index) => String(2021 + index)),
    );
    expect(year.value).toBe('2026');
  });

  it('emits the month and the year as numbers', async () => {
    const view = render();
    await view.stable();

    await view.choose('CALENDAR.TOOLBAR.MONTH', '3');
    await view.choose('CALENDAR.TOOLBAR.YEAR', '2028');

    expect(view.emitted['monthChange']).toEqual([3]);
    expect(view.emitted['yearChange']).toEqual([2028]);
  });

  it('leaves out the month choice in the year view', async () => {
    const view = render({ view: 'year' });
    await view.stable();

    expect(view.select('CALENDAR.TOOLBAR.MONTH')).toBeNull();
    expect(view.select('CALENDAR.TOOLBAR.YEAR')).not.toBeNull();
  });

  it('disables the way around until the point of sale is ready', async () => {
    const view = render({ ready: false });
    await view.stable();

    for (const name of [
      'CALENDAR.NAV.PREVIOUS.WEEK',
      'CALENDAR.TOOLBAR.TODAY',
      'CALENDAR.NAV.NEXT.WEEK',
    ]) {
      expect(view.button(name).disabled).toBe(true);
    }
    expect(view.select('CALENDAR.TOOLBAR.MONTH')!.disabled).toBe(true);
    expect(view.select('CALENDAR.TOOLBAR.YEAR')!.disabled).toBe(true);
    // The point of sale and the views can always be chosen.
    expect(view.select('CALENDAR.TOOLBAR.PLACE')!.disabled).toBe(false);
    expect(view.button('CALENDAR.VIEW.month').disabled).toBe(false);

    view.fixture.componentRef.setInput('ready', true);
    await view.stable();
    expect(view.button('CALENDAR.TOOLBAR.TODAY').disabled).toBe(false);
  });

  it('chooses the point of sale, with an empty option to unselect', async () => {
    const view = render({ placeId: 'p2' });
    await view.stable();

    const place = view.select('CALENDAR.TOOLBAR.PLACE')!;
    expect([...place.options].map((option) => option.textContent?.trim())).toEqual([
      'CALENDAR.TOOLBAR.CHOOSE_PLACE',
      'Bar Centrale',
      'Pub Nord',
    ]);
    expect(place.value).toBe('p2');
    await view.choose('CALENDAR.TOOLBAR.PLACE', 'p1');

    expect(view.emitted['placeChange']).toEqual(['p1']);
  });

  it('offers the company choice only when asked to', async () => {
    const hidden = render();
    await hidden.stable();
    expect(hidden.select('CALENDAR.TOOLBAR.COMPANY')).toBeNull();

    TestBed.resetTestingModule();
    const shown = render({ showCompany: true, companyId: 'c2' });
    await shown.stable();
    const company = shown.select('CALENDAR.TOOLBAR.COMPANY')!;
    expect([...company.options].map((option) => option.textContent?.trim())).toEqual([
      'CALENDAR.TOOLBAR.ALL_COMPANIES',
      'Azienda Uno',
      'Azienda Due',
    ]);
    expect(company.value).toBe('c2');
    await shown.choose('CALENDAR.TOOLBAR.COMPANY', '');

    expect(shown.emitted['companyChange']).toEqual(['']);
  });

  it('shows the views, the current one pressed, and emits the one chosen', async () => {
    const view = render({ view: 'month' });
    await view.stable();

    const group = view.root.querySelector('.views')!;
    const buttons = [...group.querySelectorAll('button')];
    expect(buttons.map((button) => button.textContent?.trim())).toEqual([
      'CALENDAR.VIEW.day',
      'CALENDAR.VIEW.week',
      'CALENDAR.VIEW.month',
      'CALENDAR.VIEW.year',
      'CALENDAR.VIEW.staff',
    ]);
    expect(buttons.map((button) => button.getAttribute('aria-pressed'))).toEqual([
      'false',
      'false',
      'true',
      'false',
      'false',
    ]);
    expect(group.getAttribute('aria-label')).toBe('CALENDAR.TOOLBAR.VIEWS');

    view.button('CALENDAR.VIEW.staff').click();
    expect(view.emitted['viewChange']).toEqual(['staff']);
  });
});
