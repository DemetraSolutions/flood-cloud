import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { errorOf, findControl, typeInto } from '../../../testing/forms';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { EventFields } from './calendar-model';
import { EventForm } from './event-form';
import { CalendarEvent, VersionedEvent } from './calendar.types';

const GROUP = 'g1';
const CREATE_URL = `${API}/v1/groups/${GROUP}/calendar/events`;
const EVENT_URL = `${CREATE_URL}/e1`;

const TITLE = 'CALENDAR.EVENT.TITLE';
const START_DATE = 'CALENDAR.EVENT.START_DATE';
const START_TIME = 'CALENDAR.EVENT.START_TIME';
const END_DATE = 'CALENDAR.EVENT.END_DATE';
const END_TIME = 'CALENDAR.EVENT.END_TIME';
const DESCRIPTION = 'CALENDAR.EVENT.DESCRIPTION';
const BACKGROUND = 'CALENDAR.EVENT.BACKGROUND';
const TEXT_COLOR = 'CALENDAR.EVENT.TEXT_COLOR';

function anEvent(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 'e1',
    kind: 'event',
    placeId: 'p1',
    title: 'Riunione',
    description: 'Ordine del giorno',
    // 09:00 - 10:00 in Rome (CET) on 2027-01-15
    start: '2027-01-15T08:00:00.000Z',
    end: '2027-01-15T09:00:00.000Z',
    backgroundColor: '#0D47A1',
    textColor: '#FFFFFF',
    stackable: false,
    paid: false,
    customer: null,
    services: [],
    createdAt: '2027-01-01T10:00:00.000Z',
    updatedAt: '2027-01-02T10:00:00.000Z',
    ...overrides,
  };
}

async function render(current: VersionedEvent | null = null) {
  emulateNativeDialog();
  TestBed.configureTestingModule({ providers: provideApiTesting() });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role: 'SA', groupId: GROUP, permissions: ['calendar:write'] });
  const fixture = TestBed.createComponent(EventForm);
  fixture.componentRef.setInput('groupId', GROUP);
  fixture.componentRef.setInput('placeId', 'p1');
  fixture.componentRef.setInput('timeZone', 'Europe/Rome');
  fixture.componentRef.setInput('today', '2026-12-11');
  fixture.componentRef.setInput('initialDate', '2027-03-10');
  fixture.componentRef.setInput('current', current);
  document.body.appendChild(fixture.nativeElement);
  const root = fixture.nativeElement as HTMLElement;
  const saved: VersionedEvent[] = [];
  let closed = 0;
  let stale = 0;
  fixture.componentInstance.saved.subscribe((v) => saved.push(v));
  fixture.componentInstance.closed.subscribe(() => closed++);
  fixture.componentInstance.stale.subscribe(() => stale++);
  const view = async () => {
    await settle();
    await fixture.whenStable();
    await settle();
    fixture.detectChanges();
  };
  await view();
  const submit = async () => {
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await view();
  };
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text) ?? null;
  const type = (label: string, value: string) => typeInto(fixture, label, value);
  const control = (label: string) => findControl(fixture, label);
  const error = (label: string) => errorOf(fixture, label);
  /** Sets fields the browser inputs would never let through (a free text in a date input). */
  const setFields = async (change: Partial<EventFields>) => {
    (fixture.componentInstance as unknown as { fields: { update(f: (v: EventFields) => EventFields): void } }).fields.update(
      (fields) => ({ ...fields, ...change }),
    );
    await view();
  };
  return {
    fixture,
    root,
    saved,
    closed: () => closed,
    stale: () => stale,
    view,
    submit,
    button,
    type,
    control,
    error,
    setFields,
    failure: () => root.querySelector('fc-form-error')?.textContent?.trim() ?? null,
  };
}

afterEach(() => {
  backend().verify();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('EventForm', () => {
  describe('a new event', () => {
    it('opens empty, at the given day, lasting an hour, with the default colors', async () => {
      const { root, control, button } = await render();
      expect(root.querySelector('h2')?.textContent?.trim()).toBe('CALENDAR.EVENT.NEW_TITLE');
      expect(root.textContent).toContain('CALENDAR.EVENT.HINT');
      expect(control(TITLE).value).toBe('');
      expect(control(START_DATE).value).toBe('2027-03-10');
      expect(control(START_TIME).value).toBe('09:00');
      expect(control(END_DATE).value).toBe('2027-03-10');
      expect(control(END_TIME).value).toBe('10:00');
      expect(control(BACKGROUND).value).toBe('#0d47a1');
      expect(control(TEXT_COLOR).value).toBe('#ffffff');
      expect(button('COMMON.SAVE')!.disabled).toBe(false);
    });

    it('opens at the initial time when one is given', async () => {
      emulateNativeDialog();
      TestBed.configureTestingModule({ providers: provideApiTesting() });
      vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
      const fixture = TestBed.createComponent(EventForm);
      fixture.componentRef.setInput('groupId', GROUP);
      fixture.componentRef.setInput('placeId', 'p1');
      fixture.componentRef.setInput('timeZone', 'Europe/Rome');
      fixture.componentRef.setInput('today', '2026-12-11');
  fixture.componentRef.setInput('today', '2026-12-11');
      fixture.componentRef.setInput('initialDate', '2027-03-10');
      fixture.componentRef.setInput('initialTime', '14:30');
      document.body.appendChild(fixture.nativeElement);
      await fixture.whenStable();
      expect(findControl(fixture, START_TIME).value).toBe('14:30');
      expect(findControl(fixture, END_TIME).value).toBe('15:30');
    });

    it('does not send an empty form and says what is missing', async () => {
      const { submit, error } = await render();
      await submit();
      expect(error(TITLE)).toBe('FORM.ISSUE.REQUIRED');
    });

    it('creates the event with an Idempotency-Key and reports it saved with its version', async () => {
      const { type, submit, saved, view } = await render();
      await type(TITLE, '  Riunione ');
      await type(DESCRIPTION, 'Ordine del giorno');
      await type(START_TIME, '09:30');
      await type(END_DATE, '2027-03-11');
      await type(END_TIME, '11:00');
      await type(BACKGROUND, '#112233');
      await type(TEXT_COLOR, '#ffeedd');
      await submit();
      const request = backend().expectOne(CREATE_URL);
      expect(request.request.method).toBe('POST');
      expect(request.request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
      expect(request.request.body).toEqual({
        placeId: 'p1',
        title: 'Riunione',
        start: '2027-03-10T08:30:00.000Z',
        end: '2027-03-11T10:00:00.000Z',
        description: 'Ordine del giorno',
        colors: { background: '#112233', text: '#ffeedd' },
      });
      request.flush({ data: anEvent() }, { status: 201, statusText: 'Created', headers: { ETag: '"v1"' } });
      await view();
      expect(saved).toEqual([{ item: anEvent(), etag: '"v1"' }]);
    });

    it('omits the description when it is empty', async () => {
      const { type, submit, view } = await render();
      await type(TITLE, 'Riunione');
      await submit();
      const request = backend().expectOne(CREATE_URL);
      expect(Object.keys(request.request.body)).not.toContain('description');
      request.flush({ data: anEvent() }, { status: 201, statusText: 'Created' });
      await view();
    });

    it('keeps the same Idempotency-Key when the same request is retried and changes it after a success', async () => {
      const { type, submit, view } = await render();
      await type(TITLE, 'Riunione');
      await submit();
      const first = backend().expectOne(CREATE_URL);
      const key = first.request.headers.get('Idempotency-Key');
      first.flush(errorBody('INTERNAL_ERROR'), { status: 500, statusText: 'Internal Server Error' });
      await view();
      await submit();
      const second = backend().expectOne(CREATE_URL);
      expect(second.request.headers.get('Idempotency-Key')).toBe(key);
      second.flush({ data: anEvent() }, { status: 201, statusText: 'Created' });
      await view();
      await submit();
      const third = backend().expectOne(CREATE_URL);
      expect(third.request.headers.get('Idempotency-Key')).not.toBe(key);
      third.flush({ data: anEvent() }, { status: 201, statusText: 'Created' });
      await view();
    });

    it('disables the buttons while the request is on its way', async () => {
      const { type, submit, button, view } = await render();
      await type(TITLE, 'Riunione');
      await submit();
      expect(button('COMMON.SAVE')!.disabled).toBe(true);
      expect(button('COMMON.SAVE')!.getAttribute('aria-busy')).toBe('true');
      expect(button('COMMON.CANCEL')!.disabled).toBe(true);
      backend().expectOne(CREATE_URL).flush({ data: anEvent() }, { status: 201, statusText: 'Created' });
      await view();
    });

    it('shows a general failure and a message for a transport error', async () => {
      const { type, submit, failure, view } = await render();
      await type(TITLE, 'Riunione');
      await submit();
      backend().expectOne(CREATE_URL).flush(errorBody('FEATURE_DISABLED'), { status: 403, statusText: 'Forbidden' });
      await view();
      expect(failure()).toBe('ERRORS.API.FEATURE_DISABLED');
    });

    it('asks to narrow the period when the server is too slow', async () => {
      const { type, submit, failure, view } = await render();
      await type(TITLE, 'Riunione');
      await submit();
      backend().expectOne(CREATE_URL).flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
      await view();
      expect(failure()).toBe('CALENDAR.TOO_SLOW');
    });
  });

  describe('validation', () => {
    it('requires an end after the start', async () => {
      const { type, submit, error } = await render();
      await type(TITLE, 'Riunione');
      await type(END_TIME, '09:00');
      await submit();
      expect(error(END_TIME)).toBe('FORM.ISSUE.INCORRECT');
    });

    it('accepts an end on a later day with an earlier time', async () => {
      const { type, submit, error, view } = await render();
      await type(TITLE, 'Riunione');
      await type(END_DATE, '2027-03-11');
      await type(END_TIME, '08:00');
      await submit();
      expect(error(END_TIME)).toBe('');
      backend().expectOne(CREATE_URL).flush({ data: anEvent() }, { status: 201, statusText: 'Created' });
      await view();
    });

    it('says a day or a time is missing', async () => {
      const { submit, error, setFields } = await render();
      await setFields({ title: 'Riunione', startDate: '', endDate: '', startTime: '', endTime: '' });
      await submit();
      expect(error(START_DATE)).toBe('FORM.ISSUE.REQUIRED');
      expect(error(END_DATE)).toBe('FORM.ISSUE.REQUIRED');
      expect(error(START_TIME)).toBe('FORM.ISSUE.REQUIRED');
      expect(error(END_TIME)).toBe('FORM.ISSUE.REQUIRED');
    });

    it('says a day or a time is not valid', async () => {
      const { submit, error, setFields } = await render();
      await setFields({ title: 'Riunione', startDate: '2027-02-30', endDate: 'x', startTime: '25:00', endTime: 'y' });
      await submit();
      expect(error(START_DATE)).toBe('FORM.ISSUE.FORMAT');
      expect(error(END_DATE)).toBe('FORM.ISSUE.FORMAT');
      expect(error(START_TIME)).toBe('FORM.ISSUE.FORMAT');
      expect(error(END_TIME)).toBe('FORM.ISSUE.FORMAT');
    });

    it('says a color is not valid', async () => {
      const { submit, error, setFields } = await render();
      await setFields({ title: 'Riunione', background: 'red', text: 'blue' });
      await submit();
      expect(error(BACKGROUND)).toBe('FORM.ISSUE.FORMAT');
      expect(error(TEXT_COLOR)).toBe('FORM.ISSUE.FORMAT');
    });
  });

  describe('a server refusal', () => {
    async function refuse(details: { field: string; issue: string }[], code = 'VALIDATION_ERROR') {
      const page = await render();
      await page.type(TITLE, 'Riunione');
      await page.submit();
      backend()
        .expectOne(CREATE_URL)
        .flush(errorBody(code, details), { status: code === 'VALIDATION_ERROR' ? 422 : 500, statusText: 'x' });
      await page.view();
      return page;
    }

    it('puts a 422 on start, end, title, description and the colors', async () => {
      const { error, failure } = await refuse([
        { field: 'title', issue: 'maxLength' },
        { field: 'description', issue: 'maxLength' },
        { field: 'start', issue: 'incorrect' },
        { field: 'end', issue: 'incorrect' },
        { field: 'colors.background', issue: 'format' },
        { field: 'colors.text', issue: 'format' },
      ]);
      expect(error(TITLE)).toBe('FORM.ISSUE.MAX_LENGTH');
      expect(error(DESCRIPTION)).toBe('FORM.ISSUE.MAX_LENGTH');
      expect(error(START_TIME)).toBe('FORM.ISSUE.INCORRECT');
      expect(error(END_TIME)).toBe('FORM.ISSUE.INCORRECT');
      expect(error(BACKGROUND)).toBe('FORM.ISSUE.FORMAT');
      expect(error(TEXT_COLOR)).toBe('FORM.ISSUE.FORMAT');
      expect(failure()).toBeNull();
    });

    it('shows a general message for a field the form does not have', async () => {
      const { failure } = await refuse([{ field: 'placeId', issue: 'unknown' }]);
      expect(failure()).toBe('ERRORS.API.VALIDATION_ERROR');
    });

    it('shows the general failure of a 422 without details', async () => {
      const { failure } = await refuse([]);
      expect(failure()).toBe('ERRORS.API.VALIDATION_ERROR');
    });

    it('says the event changed when the server answers 412 and offers to read it again', async () => {
      const { type, submit, failure, view, button, stale } = await render();
      await type(TITLE, 'Riunione');
      await submit();
      backend()
        .expectOne(CREATE_URL)
        .flush(errorBody('PRECONDITION_FAILED'), { status: 412, statusText: 'Precondition Failed' });
      await view();
      expect(failure()).toBe('CALENDAR.EVENT.STALE');
      button('CALENDAR.EVENT.RELOAD')!.click();
      expect(stale()).toBe(1);
    });

    it('treats a conflict as a change by someone else', async () => {
      const { type, submit, failure, view, button } = await render();
      await type(TITLE, 'Riunione');
      await submit();
      backend().expectOne(CREATE_URL).flush(errorBody('CONFLICT'), { status: 409, statusText: 'Conflict' });
      await view();
      expect(failure()).toBe('CALENDAR.EVENT.STALE');
      expect(button('CALENDAR.EVENT.RELOAD')).not.toBeNull();
    });

    it('clears the failure and the reload button on the next attempt', async () => {
      const { type, submit, failure, view, button } = await render();
      await type(TITLE, 'Riunione');
      await submit();
      backend().expectOne(CREATE_URL).flush(errorBody('CONFLICT'), { status: 409, statusText: 'Conflict' });
      await view();
      expect(button('CALENDAR.EVENT.RELOAD')).not.toBeNull();
      await submit();
      expect(failure()).toBeNull();
      expect(button('CALENDAR.EVENT.RELOAD')).toBeNull();
      backend().expectOne(CREATE_URL).flush({ data: anEvent() }, { status: 201, statusText: 'Created' });
      await view();
    });
  });

  describe('modifying an event', () => {
    const current = (): VersionedEvent => ({ item: anEvent(), etag: '"v7"' });

    it('opens with the values of the event and the save button disabled until something changes', async () => {
      const { root, control, button } = await render(current());
      expect(root.querySelector('h2')?.textContent?.trim()).toBe('CALENDAR.EVENT.EDIT_TITLE');
      expect(control(TITLE).value).toBe('Riunione');
      expect(control(DESCRIPTION).value).toBe('Ordine del giorno');
      expect(control(START_DATE).value).toBe('2027-01-15');
      expect(control(START_TIME).value).toBe('09:00');
      expect(control(END_TIME).value).toBe('10:00');
      expect(button('COMMON.SAVE')!.disabled).toBe(true);
    });

    it('sends only what changed, with If-Match, and no Idempotency-Key', async () => {
      const { type, submit, saved, view, button } = await render(current());
      await type(TITLE, ' Riunione di reparto ');
      await type(END_TIME, '11:00');
      expect(button('COMMON.SAVE')!.disabled).toBe(false);
      await submit();
      const request = backend().expectOne(EVENT_URL);
      expect(request.request.method).toBe('PATCH');
      expect(request.request.headers.get('If-Match')).toBe('"v7"');
      expect(request.request.headers.has('Idempotency-Key')).toBe(false);
      expect(request.request.body).toEqual({ title: 'Riunione di reparto', end: '2027-01-15T10:00:00.000Z' });
      request.flush({ data: anEvent({ title: 'Riunione di reparto' }) }, { headers: { ETag: '"v8"' } });
      await view();
      expect(saved).toEqual([{ item: anEvent({ title: 'Riunione di reparto' }), etag: '"v8"' }]);
    });

    it('sends the start, the description and the colors when they change', async () => {
      const { type, submit, view } = await render(current());
      await type(START_TIME, '08:30');
      await type(DESCRIPTION, 'Nuovo');
      await type(BACKGROUND, '#000000');
      await submit();
      const request = backend().expectOne(EVENT_URL);
      expect(request.request.body).toEqual({
        start: '2027-01-15T07:30:00.000Z',
        description: 'Nuovo',
        colors: { background: '#000000', text: '#FFFFFF' },
      });
      request.flush({ data: anEvent() });
      await view();
    });

    it('says the event changed when the server answers 412', async () => {
      const { type, submit, failure, view } = await render(current());
      await type(TITLE, 'Altro');
      await submit();
      backend()
        .expectOne(EVENT_URL)
        .flush(errorBody('PRECONDITION_FAILED'), { status: 412, statusText: 'Precondition Failed' });
      await view();
      expect(failure()).toBe('CALENDAR.EVENT.STALE');
    });

    it('sends no version header when the event has none', async () => {
      const { type, submit, view } = await render({ item: anEvent(), etag: null });
      await type(TITLE, 'Altro');
      await submit();
      const request = backend().expectOne(EVENT_URL);
      expect(request.request.headers.has('If-Match')).toBe(false);
      request.flush({ data: anEvent() });
      await view();
    });
  });

  describe('the new rules of the backend', () => {
    const FORBIDDEN = 'FORM.ISSUE.FORBIDDEN_CHARACTERS';
    const TOO_FAR = 'FORM.ISSUE.TOO_FAR';
    const far = (): VersionedEvent => ({
      item: anEvent({ start: '2030-01-15T08:00:00.000Z', end: '2030-01-15T09:00:00.000Z' }),
      etag: '"v7"',
    });

    it('refuses < and > in the title and in the description of a new event', async () => {
      const { type, submit, error } = await render();
      await type(TITLE, 'Riunione <b>');
      await type(DESCRIPTION, 'a > b');
      await submit();
      expect(error(TITLE)).toBe(FORBIDDEN);
      expect(error(DESCRIPTION)).toBe(FORBIDDEN);
      backend().expectNone(CREATE_URL);
    });

    it('refuses a new forbidden character when modifying a title', async () => {
      const { type, submit, error } = await render({ item: anEvent({ title: 'A<B' }), etag: '"v1"' });
      await type(TITLE, 'C<D');
      await submit();
      expect(error(TITLE)).toBe(FORBIDDEN);
      backend().expectNone(EVENT_URL);
    });

    it('keeps a legacy title and description with the characters, and does not send them', async () => {
      const legacy = anEvent({ title: 'A<B', description: 'x>y' });
      const { type, submit, error, control, view } = await render({ item: legacy, etag: '"v1"' });
      expect(control(TITLE).value).toBe('A<B');
      await type(END_TIME, '11:00');
      await submit();
      expect(error(TITLE)).toBe('');
      expect(error(DESCRIPTION)).toBe('');
      const request = backend().expectOne(EVENT_URL);
      expect(request.request.body).toEqual({ end: '2027-01-15T10:00:00.000Z' });
      request.flush({ data: legacy });
      await view();
    });

    it('shows the 422 pattern of the backend (its refusal of markup and control characters) on the field', async () => {
      const { type, submit, error, view } = await render();
      await type(TITLE, 'Riunione');
      await submit();
      backend()
        .expectOne(CREATE_URL)
        .flush(errorBody('VALIDATION_ERROR', [{ field: 'title', issue: 'pattern' }]), {
          status: 422,
          statusText: 'x',
        });
      await view();
      expect(error(TITLE)).toBe('FORM.ISSUE.PATTERN');
    });

    it('refuses a start more than 24 months from today but accepts the last day', async () => {
      const { type, submit, error, setFields } = await render();
      await type(TITLE, 'Riunione');
      await setFields({ startDate: '2028-12-12', endDate: '2028-12-12' });
      await submit();
      expect(error(START_DATE)).toBe(TOO_FAR);
      backend().expectNone(CREATE_URL);
      await setFields({ startDate: '2028-12-11', endDate: '2028-12-11' });
      expect(error(START_DATE)).toBe('');
    });

    it('lets a legacy start beyond the horizon stay while it is not changed', async () => {
      const { type, submit, error, view } = await render(far());
      await type(TITLE, 'Altro');
      await submit();
      expect(error(START_DATE)).toBe('');
      const request = backend().expectOne(EVENT_URL);
      expect(request.request.body).toEqual({ title: 'Altro' });
      request.flush({ data: far().item });
      await view();
    });

    it('maps the 422 of a start beyond the horizon on the start day', async () => {
      const { type, submit, error, view, failure } = await render(far());
      await type(TITLE, 'Altro');
      await submit();
      backend()
        .expectOne(EVENT_URL)
        .flush(errorBody('VALIDATION_ERROR', [{ field: 'start', issue: 'incorrect' }]), {
          status: 422,
          statusText: 'x',
        });
      await view();
      expect(error(START_DATE)).toBe(TOO_FAR);
      expect(failure()).toBeNull();
    });
  });

  describe('touching the fields', () => {
    it('shows the error of a field as soon as the user leaves it', async () => {
      const { control, error, view, setFields } = await render();
      await setFields({ title: '', startDate: '', startTime: '', endDate: '', endTime: '' });
      for (const label of [TITLE, START_DATE, START_TIME, END_DATE, END_TIME]) {
        expect(error(label)).toBe('');
        control(label).dispatchEvent(new Event('blur'));
        await view();
        expect(error(label)).toBe('FORM.ISSUE.REQUIRED');
      }
    });
  });

  describe('closing', () => {
    it('closes with the close icon of the dialog', async () => {
      const { root, closed, view } = await render();
      root.querySelector<HTMLElement>('dialog header button')!.click();
      await view();
      expect(closed()).toBe(1);
    });

    it('closes with the cancel button', async () => {
      const { button, closed, root, view } = await render();
      button('COMMON.CANCEL')!.click();
      await view();
      expect(closed()).toBe(1);
      expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(false);
    });
  });
});
