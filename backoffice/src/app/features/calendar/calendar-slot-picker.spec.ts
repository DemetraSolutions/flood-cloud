import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { I18nService } from '../../core/i18n/i18n.service';
import { CalendarSlotPicker } from './calendar-slot-picker';
import { Availability, AvailabilityReason } from './calendar.types';

function availability(overrides: Partial<Availability> = {}): Availability {
  return { slots: [], stepMinutes: 30, totalMinutes: 30, ...overrides };
}

async function render(inputs: Record<string, unknown> = {}) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  const fixture = TestBed.createComponent(CalendarSlotPicker);
  fixture.componentRef.setInput('groupId', 'g1');
  fixture.componentRef.setInput('placeId', 'p1');
  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }
  const chosen: string[] = [];
  let retries = 0;
  fixture.componentInstance.choose.subscribe((time) => chosen.push(time));
  fixture.componentInstance.retry.subscribe(() => retries++);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  return { fixture, root, chosen, retries: () => retries };
}

afterEach(() => vi.restoreAllMocks());

describe('CalendarSlotPicker', () => {
  it('asks to choose the day and the services while it cannot query yet', async () => {
    const { root } = await render();
    expect(root.textContent).toContain('CALENDAR.SLOTS.IDLE');
    expect(root.querySelector('[role="radio"]')).toBeNull();
  });

  it('shows the failure with a retry button that asks to read again', async () => {
    const { root, retries } = await render({ ready: true, failure: 'Boom' });
    expect(root.querySelector('[role="alert"]')?.textContent).toBe('Boom');
    const retry = [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'COMMON.RETRY')!;
    retry.click();
    expect(retries()).toBe(1);
  });

  it('announces the loading and marks the group as busy', async () => {
    const { root } = await render({ ready: true, loading: true });
    expect(root.querySelector('[role="status"]')?.textContent).toContain('CALENDAR.SLOTS.LOADING');
    expect(root.querySelector('[role="group"]')?.getAttribute('aria-busy')).toBe('true');
  });

  it('shows nothing while there is no answer yet', async () => {
    const { root } = await render({ ready: true });
    expect(root.querySelector('[role="status"]')).toBeNull();
    expect(root.querySelector('[role="radiogroup"]')).toBeNull();
  });

  it('lists the free times as radios and marks the selected one', async () => {
    const { root } = await render({
      ready: true,
      availability: availability({ slots: ['09:00', '09:30'] }),
      selected: '09:30',
    });
    const radios = [...root.querySelectorAll<HTMLElement>('[role="radio"]')];
    expect(radios.map((r) => r.textContent?.trim())).toEqual(['09:00', '09:30']);
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true']);
    expect(radios.map((r) => r.classList.contains('chosen'))).toEqual([false, true]);
  });

  it('emits the time that was clicked', async () => {
    const { root, chosen } = await render({
      ready: true,
      availability: availability({ slots: ['09:00', '09:30'] }),
    });
    root.querySelectorAll<HTMLElement>('[role="radio"]')[1]!.click();
    expect(chosen).toEqual(['09:30']);
  });

  it('links to the appointment settings of the place when the step is missing', async () => {
    const { root } = await render({
      ready: true,
      availability: availability({ stepMinutes: null, reason: 'stepMissing' }),
    });
    expect(root.textContent).toContain('CALENDAR.REASON.stepMissing');
    const link = root.querySelector('a')!;
    expect(link.textContent?.trim()).toBe('CALENDAR.REASON.STEP_LINK');
    expect(link.getAttribute('href')).toBe('/groups/g1/places/p1/settings/appointments');
  });

  it.each<AvailabilityReason>(['closed', 'staffOff', 'maxDailyReached', 'past', 'full'])(
    'says why there is no time: %s',
    async (reason) => {
      const { root } = await render({ ready: true, availability: availability({ reason }) });
      expect(root.querySelector('[role="status"]')?.textContent).toContain(`CALENDAR.REASON.${reason}`);
      expect(root.querySelector('a')).toBeNull();
    },
  );

  it('has no times and reads as full while there is no answer', async () => {
    const { fixture } = await render({ ready: true });
    // The template never reads these two without an answer: check the derived values directly.
    const picker = fixture.componentInstance as unknown as {
      slots(): readonly string[];
      reason(): string;
    };
    expect(picker.slots()).toEqual([]);
    expect(picker.reason()).toBe('full');
  });

  it('says the day is full when the server gives no reason', async () => {
    const { root } = await render({ ready: true, availability: availability() });
    expect(root.querySelector('[role="status"]')?.textContent).toContain('CALENDAR.REASON.full');
  });
});
