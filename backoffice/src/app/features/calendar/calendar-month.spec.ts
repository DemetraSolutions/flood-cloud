import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { eventsByDay } from './calendar-layout';
import { CalendarMonth, MONTH_VISIBLE_EVENTS } from './calendar-month';
import { DateString, monthWeeks } from './calendar-time';
import { CalendarEvent } from './calendar.types';

const ZONE = 'Europe/Rome';
const MONTH = '2026-12';
const WEEKS = monthWeeks('2026-12-01');

function event(id: string, day: string, hour: string, overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  // Rome is UTC+1 in December.
  return {
    id,
    kind: 'appointment',
    placeId: 'p1',
    title: `Title ${id}`,
    description: '',
    start: `${day}T${hour}:00:00.000Z`,
    end: `${day}T${String(Number(hour) + 1).padStart(2, '0')}:00:00.000Z`,
    backgroundColor: '#1f7a4d',
    textColor: '#ffffff',
    stackable: false,
    paid: false,
    customer: null,
    services: [],
    createdAt: '2026-12-01T08:00:00.000Z',
    updatedAt: '2026-12-01T08:00:00.000Z',
    ...overrides,
  };
}

function render(
  events: CalendarEvent[] = [],
  inputs: { weeks?: readonly (readonly DateString[])[]; today?: DateString } = {},
) {
  const fixture = TestBed.createComponent(CalendarMonth);
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const weeks = inputs.weeks ?? WEEKS;
  fixture.componentRef.setInput('label', 'Month grid');
  fixture.componentRef.setInput('weeks', weeks);
  fixture.componentRef.setInput('month', MONTH);
  fixture.componentRef.setInput('days', eventsByDay(events, weeks.flat(), ZONE));
  fixture.componentRef.setInput('today', inputs.today ?? '2026-12-09');
  fixture.componentRef.setInput('timeZone', ZONE);
  const root = fixture.nativeElement as HTMLElement;
  const openedEvents: string[] = [];
  const openedDays: string[] = [];
  const created: string[] = [];
  fixture.componentInstance.openEvent.subscribe((id) => openedEvents.push(id));
  fixture.componentInstance.openDay.subscribe((day) => openedDays.push(day));
  fixture.componentInstance.create.subscribe((day) => created.push(day));
  const number = (date: string) => root.querySelector<HTMLButtonElement>(`[data-date="${date}"]`)!;
  const cell = (date: string) => number(date).closest<HTMLElement>('[role="gridcell"]')!;
  const stable = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  return { fixture, root, openedEvents, openedDays, created, number, cell, stable };
}

function key(name: string): KeyboardEvent {
  return new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
}

describe('CalendarMonth', () => {
  it('draws the weekday headings and the days of every week, dimming those of other months', async () => {
    const view = render();
    await view.stable();

    expect(view.root.querySelector('[role="grid"]')!.getAttribute('aria-label')).toBe('Month grid');
    const heads = [...view.root.querySelectorAll('[role="columnheader"]')];
    expect(heads).toHaveLength(7);
    expect(heads[0]!.getAttribute('aria-label')).toMatch(/lun|mon/i);
    expect(view.root.querySelectorAll('.week')).toHaveLength(WEEKS.length);
    expect(view.root.querySelectorAll('[role="gridcell"]')).toHaveLength(WEEKS.length * 7);
    // The first week starts on Monday the 30th of November.
    expect(view.cell('2026-11-30').classList.contains('outside')).toBe(true);
    expect(view.cell('2026-12-01').classList.contains('outside')).toBe(false);
    expect(view.number('2026-12-01').textContent?.trim()).toBe('1');
  });

  it('marks today and the holidays with their name', async () => {
    const view = render();
    await view.stable();

    expect(view.cell('2026-12-09').classList.contains('today')).toBe(true);
    expect(view.number('2026-12-09').getAttribute('aria-current')).toBe('date');
    expect(view.number('2026-12-10').getAttribute('aria-current')).toBeNull();
    const christmas = view.cell('2026-12-25');
    expect(christmas.classList.contains('holiday')).toBe(true);
    expect(christmas.querySelector('.holiday-name')!.textContent).toBe('CALENDAR.HOLIDAY.CHRISTMAS');
    expect(view.number('2026-12-25').getAttribute('aria-label')).toContain(', CALENDAR.HOLIDAY.CHRISTMAS');
    expect(view.number('2026-12-10').getAttribute('aria-label')).not.toContain('HOLIDAY');
    expect(view.cell('2026-12-10').querySelector('.holiday-name')).toBeNull();
  });

  it('lists the first events of a day with their time, and "+N altri" for the rest', async () => {
    const events = [
      event('e1', '2026-12-10', '08', { kind: 'event' }),
      event('e2', '2026-12-10', '09'),
      event('e3', '2026-12-10', '10'),
      event('e4', '2026-12-10', '11'),
      event('e5', '2026-12-10', '12'),
      event('e6', '2026-12-11', '08'),
    ];
    const view = render(events);
    await view.stable();

    const busy = view.cell('2026-12-10');
    const items = [...busy.querySelectorAll<HTMLButtonElement>('button.item')];
    expect(items).toHaveLength(MONTH_VISIBLE_EVENTS);
    expect(items.map((item) => item.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      '09:00 Title e1',
      '10:00 Title e2',
      '11:00 Title e3',
    ]);
    expect(items[0]!.classList.contains('generic')).toBe(true);
    expect(items[1]!.classList.contains('generic')).toBe(false);
    expect(busy.querySelector('.more')!.textContent?.trim()).toBe('CALENDAR.MONTH.MORE {"count":2}');
    // A day with exactly the visible number has no "more" button.
    expect(view.cell('2026-12-11').querySelector('.more')).toBeNull();
    expect(view.cell('2026-12-12').querySelectorAll('.item')).toHaveLength(0);
  });

  it('emits the event, the day of its number and the day of "+N altri"', async () => {
    const events = [1, 2, 3, 4].map((n) => event(`e${n}`, '2026-12-10', String(7 + n).padStart(2, '0')));
    const view = render(events);
    await view.stable();
    const busy = view.cell('2026-12-10');

    busy.querySelector<HTMLButtonElement>('button.item')!.click();
    view.number('2026-12-10').click();
    busy.querySelector<HTMLButtonElement>('button.more')!.click();

    expect(view.openedEvents).toEqual(['e1']);
    expect(view.openedDays).toEqual(['2026-12-10', '2026-12-10']);
    // None of those clicks is a click on the empty part of the day.
    expect(view.created).toEqual([]);
  });

  it('asks to create on the empty part of a day, not on what is inside it', async () => {
    const view = render();
    await view.stable();

    view.cell('2026-12-15').click();
    view.cell('2026-12-15').querySelector<HTMLElement>('.top')!.click();

    expect(view.created).toEqual(['2026-12-15']);
  });

  describe('keyboard', () => {
    it('moves the focus by day and week and to the start and end of the week', async () => {
      const view = render();
      await view.stable();
      const press = async (from: string, name: string) => {
        const pressed = key(name);
        view.number(from).dispatchEvent(pressed);
        await view.stable();
        return pressed;
      };

      const right = await press('2026-12-09', 'ArrowRight');
      expect(right.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(view.number('2026-12-10'));
      await press('2026-12-10', 'ArrowLeft');
      expect(document.activeElement).toBe(view.number('2026-12-09'));
      await press('2026-12-09', 'ArrowDown');
      expect(document.activeElement).toBe(view.number('2026-12-16'));
      await press('2026-12-16', 'ArrowUp');
      expect(document.activeElement).toBe(view.number('2026-12-09'));
      await press('2026-12-09', 'End');
      expect(document.activeElement).toBe(view.number('2026-12-13'));
      await press('2026-12-13', 'Home');
      expect(document.activeElement).toBe(view.number('2026-12-07'));
      // The moved-to day becomes the only tab stop.
      expect(view.number('2026-12-07').getAttribute('tabindex')).toBe('0');
      expect(view.number('2026-12-09').getAttribute('tabindex')).toBe('-1');
    });

    it('ignores a move outside the grid and the other keys', async () => {
      const view = render();
      await view.stable();

      const up = key('ArrowUp');
      view.number('2026-11-30').dispatchEvent(up);
      const other = key('x');
      view.number('2026-12-09').dispatchEvent(other);

      expect(up.defaultPrevented).toBe(false);
      expect(other.defaultPrevented).toBe(false);
      expect(view.number('2026-12-09').getAttribute('tabindex')).toBe('0');
    });
  });

  it('makes the first of the month the tab stop when today is not in the grid', async () => {
    const view = render([], { today: '2027-03-03' });
    await view.stable();

    expect(view.number('2026-12-01').getAttribute('tabindex')).toBe('0');
    expect(view.number('2026-12-09').getAttribute('tabindex')).toBe('-1');
  });

  it('draws nothing without weeks', async () => {
    const view = render([], { weeks: [] });
    await view.stable();

    expect(view.root.querySelectorAll('[role="columnheader"]')).toHaveLength(0);
    expect(view.root.querySelectorAll('[role="gridcell"]')).toHaveLength(0);
  });

  it('falls back to no events for a day missing from the map', async () => {
    const view = render();
    view.fixture.componentRef.setInput('days', new Map());
    await view.stable();

    expect(view.root.querySelectorAll('.item')).toHaveLength(0);
  });
});
