import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { CalendarYear } from './calendar-year';

function render(inputs: { today?: string; date?: string; year?: number } = {}) {
  const fixture = TestBed.createComponent(CalendarYear);
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  fixture.componentRef.setInput('label', 'Year view');
  fixture.componentRef.setInput('year', inputs.year ?? 2026);
  fixture.componentRef.setInput('today', inputs.today ?? '2026-12-09');
  fixture.componentRef.setInput('date', inputs.date ?? '2026-12-09');
  const root = fixture.nativeElement as HTMLElement;
  const days: string[] = [];
  const months: number[] = [];
  fixture.componentInstance.pickDay.subscribe((day) => days.push(day));
  fixture.componentInstance.pickMonth.subscribe((month) => months.push(month));
  const day = (date: string) => root.querySelector<HTMLButtonElement>(`[data-date="${date}"]`)!;
  const stable = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  return { fixture, root, days, months, day, stable };
}

function key(name: string): KeyboardEvent {
  return new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
}

describe('CalendarYear', () => {
  it('draws the twelve months with their name and a grid of days', async () => {
    const view = render();
    await view.stable();

    expect(view.root.querySelector('[role="group"]')!.getAttribute('aria-label')).toBe('Year view');
    const names = [...view.root.querySelectorAll('h3 button')].map((button) => button.textContent?.trim());
    expect(names).toHaveLength(12);
    expect(names[0]).toMatch(/gennaio|january/i);
    const grids = [...view.root.querySelectorAll('[role="grid"]')];
    expect(grids).toHaveLength(12);
    expect(grids[11]!.getAttribute('aria-label')).toMatch(/dicembre 2026|december 2026/i);
    // One letter per weekday, the same for every month; only the days of the month are buttons.
    expect([...grids[0]!.querySelectorAll('[role="columnheader"]')]).toHaveLength(7);
    expect(grids[0]!.querySelectorAll('button.day')).toHaveLength(31);
    expect(grids[1]!.querySelectorAll('button.day')).toHaveLength(28);
  });

  it('marks today, the selected day and the holidays', async () => {
    const view = render({ today: '2026-12-08', date: '2026-12-09' });
    await view.stable();

    expect(view.day('2026-12-08').classList.contains('today')).toBe(true);
    expect(view.day('2026-12-08').getAttribute('aria-current')).toBe('date');
    expect(view.day('2026-12-09').classList.contains('selected')).toBe(true);
    expect(view.day('2026-12-09').getAttribute('aria-current')).toBeNull();
    const christmas = view.day('2026-12-25');
    expect(christmas.classList.contains('holiday')).toBe(true);
    expect(christmas.getAttribute('title')).toBe('CALENDAR.HOLIDAY.CHRISTMAS');
    expect(christmas.getAttribute('aria-label')).toContain(', CALENDAR.HOLIDAY.CHRISTMAS');
    expect(view.day('2026-12-10').getAttribute('title')).toBeNull();
    expect(view.day('2026-12-10').getAttribute('aria-label')).not.toContain('HOLIDAY');
  });

  it('emits the day or the month the user chose', async () => {
    const view = render();
    await view.stable();

    view.day('2026-03-17').click();
    [...view.root.querySelectorAll<HTMLButtonElement>('h3 button')][4]!.click();

    expect(view.days).toEqual(['2026-03-17']);
    expect(view.months).toEqual([5]);
  });

  it('has one tab stop per month: the focused day, today, the selected day or the first', async () => {
    const view = render({ today: '2026-12-09', date: '2026-03-10' });
    await view.stable();

    const stops = [...view.root.querySelectorAll('button.day[tabindex="0"]')].map((button) =>
      button.getAttribute('data-date'),
    );
    expect(stops).toHaveLength(12);
    expect(stops[0]).toBe('2026-01-01');
    expect(stops[2]).toBe('2026-03-10');
    expect(stops[11]).toBe('2026-12-09');

    view.day('2026-01-20').dispatchEvent(key('ArrowRight'));
    await view.stable();
    expect(view.day('2026-01-21').getAttribute('tabindex')).toBe('0');
    expect(view.day('2026-01-01').getAttribute('tabindex')).toBe('-1');
  });

  describe('keyboard', () => {
    it('moves between days, also from a month to the next, and to the ends of the week', async () => {
      const view = render();
      await view.stable();
      const press = async (from: string, name: string) => {
        const pressed = key(name);
        view.day(from).dispatchEvent(pressed);
        await view.stable();
        return pressed;
      };

      const next = await press('2026-01-31', 'ArrowRight');
      expect(next.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(view.day('2026-02-01'));
      await press('2026-02-01', 'ArrowLeft');
      expect(document.activeElement).toBe(view.day('2026-01-31'));
      await press('2026-01-31', 'ArrowDown');
      expect(document.activeElement).toBe(view.day('2026-02-07'));
      await press('2026-02-07', 'ArrowUp');
      expect(document.activeElement).toBe(view.day('2026-01-31'));
      await press('2026-06-10', 'Home');
      expect(document.activeElement).toBe(view.day('2026-06-08'));
      await press('2026-06-10', 'End');
      expect(document.activeElement).toBe(view.day('2026-06-14'));
    });

    it('stays inside the year and ignores the other keys', async () => {
      const view = render();
      await view.stable();

      const past = key('ArrowRight');
      view.day('2026-12-31').dispatchEvent(past);
      const before = key('ArrowLeft');
      view.day('2026-01-01').dispatchEvent(before);
      const other = key('Enter');
      view.day('2026-01-01').dispatchEvent(other);

      expect(past.defaultPrevented).toBe(false);
      expect(before.defaultPrevented).toBe(false);
      expect(other.defaultPrevented).toBe(false);
    });
  });
});
