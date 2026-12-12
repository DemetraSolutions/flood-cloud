import { DEFAULT_BACKGROUND, DEFAULT_TEXT, STACKABLE_BACKGROUND } from './calendar-colors';
import {
  AppointmentDraft,
  appointmentDraftOf,
  backgroundForStackable,
  createAppointmentBody,
  createEventBody,
  eventFieldsOf,
  EventFields,
  eventInstants,
  newAppointmentDraft,
  newEventFields,
  patchAppointmentBody,
  patchEventBody,
  schedulingMoved,
  selectionsOf,
  totalMinutes,
} from './calendar-model';
import { CalendarEvent, CalendarOptions } from './calendar.types';

const ROME = 'Europe/Rome';

function appointment(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 'e1',
    kind: 'appointment',
    placeId: 'pl1',
    title: 'Colour',
    description: 'Notes',
    start: '2027-03-15T08:30:00.000Z',
    end: '2027-03-15T09:30:00.000Z',
    backgroundColor: '#112233',
    textColor: '#FFFFFF',
    stackable: true,
    paid: true,
    customer: { id: 'c1', name: 'Mario', surname: 'Rossi', telephone: '', email: '' },
    services: [
      {
        productId: 'p1',
        name: 'Cut',
        start: '2027-03-15T08:30:00.000Z',
        end: '2027-03-15T09:00:00.000Z',
        durationMinutes: 30,
        staff: { id: 's1', name: 'Anna' },
        backgroundColor: '#112233',
        textColor: '#FFFFFF',
      },
      {
        productId: 'p2',
        name: 'Dry',
        start: '2027-03-15T09:00:00.000Z',
        end: '2027-03-15T09:30:00.000Z',
        durationMinutes: 30,
        staff: null,
        backgroundColor: '#112233',
        textColor: '#FFFFFF',
      },
    ],
    createdAt: '2027-01-01T00:00:00.000Z',
    updatedAt: '2027-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function draftOf(change: (draft: AppointmentDraft) => AppointmentDraft = (d) => d): AppointmentDraft {
  return change(appointmentDraftOf(appointment(), ROME));
}

const OPTIONS: CalendarOptions = {
  placeId: 'pl1',
  timeZone: ROME,
  appointment: {
    stepMinutes: 15,
    type: 'staff',
    maxContemporary: null,
    maxDaily: null,
    staffChoice: true,
    staffChoiceRequired: false,
  },
  services: [
    { productId: 'p1', name: 'Cut', durationMinutes: 30, max: null, backgroundColor: '', textColor: '', staff: [] },
    { productId: 'p2', name: 'Dry', durationMinutes: 45, max: 1, backgroundColor: '', textColor: '', staff: [] },
  ],
};

describe('appointment drafts', () => {
  it('starts empty on a day', () => {
    expect(newAppointmentDraft('2027-03-15')).toEqual({
      fields: {
        title: '',
        description: '',
        background: DEFAULT_BACKGROUND,
        text: DEFAULT_TEXT,
        stackable: false,
        paid: false,
        date: '2027-03-15',
      },
      time: '',
      rows: [],
      customerId: null,
    });
  });

  it('is read from an appointment in the zone of the point of sale', () => {
    expect(appointmentDraftOf(appointment(), ROME)).toEqual({
      fields: {
        title: 'Colour',
        description: 'Notes',
        background: '#112233',
        text: '#FFFFFF',
        stackable: true,
        paid: true,
        date: '2027-03-15',
      },
      time: '09:30',
      rows: [
        { productId: 'p1', staffId: 's1' },
        { productId: 'p2', staffId: '' },
      ],
      customerId: 'c1',
    });
  });

  it('has no customer when the appointment has none', () => {
    expect(appointmentDraftOf(appointment({ customer: null }), ROME).customerId).toBeNull();
  });
});

describe('selectionsOf', () => {
  const rows = [
    { productId: 'p1', staffId: 's1' },
    { productId: 'p2', staffId: '' },
  ];

  it('sends the operator only when the point of sale lets the user choose and one was chosen', () => {
    expect(selectionsOf(rows, true)).toEqual([{ productId: 'p1', staffId: 's1' }, { productId: 'p2' }]);
    expect(selectionsOf(rows, false)).toEqual([{ productId: 'p1' }, { productId: 'p2' }]);
    expect(selectionsOf([], true)).toEqual([]);
  });
});

describe('backgroundForStackable', () => {
  it('swaps the default of one kind for the default of the other', () => {
    expect(backgroundForStackable(DEFAULT_BACKGROUND, true)).toBe(STACKABLE_BACKGROUND);
    expect(backgroundForStackable(STACKABLE_BACKGROUND.toLowerCase(), false)).toBe(DEFAULT_BACKGROUND);
  });

  it('keeps a color the user chose', () => {
    expect(backgroundForStackable('#123456', true)).toBe('#123456');
    expect(backgroundForStackable('#123456', false)).toBe('#123456');
    expect(backgroundForStackable(STACKABLE_BACKGROUND, true)).toBe(STACKABLE_BACKGROUND);
  });
});

describe('totalMinutes', () => {
  it('sums the durations of the chosen services, counting an unknown one as zero', () => {
    expect(totalMinutes([{ productId: 'p1', staffId: '' }, { productId: 'p2', staffId: '' }], OPTIONS)).toBe(75);
    expect(totalMinutes([{ productId: 'gone', staffId: '' }], OPTIONS)).toBe(0);
    expect(totalMinutes([], OPTIONS)).toBe(0);
  });
});

describe('createAppointmentBody', () => {
  it('sends the whole form with the optional parts that are set', () => {
    const draft = draftOf((d) => ({ ...d, fields: { ...d.fields, title: '  Colour  ' } }));
    expect(createAppointmentBody('pl1', draft, true)).toEqual({
      placeId: 'pl1',
      date: '2027-03-15',
      time: '09:30',
      services: [{ productId: 'p1', staffId: 's1' }, { productId: 'p2' }],
      customerId: 'c1',
      title: 'Colour',
      description: 'Notes',
      colors: { background: '#112233', text: '#FFFFFF' },
      stackable: true,
      paid: true,
    });
  });

  it('leaves out the customer, the title and the description when empty', () => {
    const body = createAppointmentBody('pl1', newAppointmentDraft('2027-03-15'), false);
    expect(body).toEqual({
      placeId: 'pl1',
      date: '2027-03-15',
      time: '',
      services: [],
      colors: { background: DEFAULT_BACKGROUND, text: DEFAULT_TEXT },
      stackable: false,
      paid: false,
    });
    expect('customerId' in body).toBe(false);
    expect('title' in body).toBe(false);
    expect('description' in body).toBe(false);
  });

  it('treats a blank title as no title', () => {
    const draft = draftOf((d) => ({ ...d, fields: { ...d.fields, title: '   ' } }));
    expect('title' in createAppointmentBody('pl1', draft, true)).toBe(false);
  });
});

describe('schedulingMoved', () => {
  const original = draftOf();

  it('is false when nothing that moves the appointment changed', () => {
    expect(schedulingMoved(original, { ...original.fields, title: 'Other', paid: false }, original.rows)).toBe(false);
  });

  it('is true when the day, the stackable flag or the services change', () => {
    expect(schedulingMoved(original, { ...original.fields, date: '2027-03-16' }, original.rows)).toBe(true);
    expect(schedulingMoved(original, { ...original.fields, stackable: false }, original.rows)).toBe(true);
    expect(schedulingMoved(original, original.fields, original.rows.slice(0, 1))).toBe(true);
    expect(
      schedulingMoved(original, original.fields, [original.rows[0]!, { productId: 'p3', staffId: '' }]),
    ).toBe(true);
    expect(
      schedulingMoved(original, original.fields, [original.rows[0]!, { productId: 'p2', staffId: 's2' }]),
    ).toBe(true);
  });
});

describe('patchAppointmentBody', () => {
  const original = draftOf();

  it('is empty when nothing changed', () => {
    expect(patchAppointmentBody(original, draftOf(), true)).toEqual({});
  });

  it('sends only the fields that changed', () => {
    const changed = draftOf((d) => ({
      ...d,
      fields: { ...d.fields, title: ' New ', description: 'Other', stackable: false, paid: false },
      customerId: null,
    }));
    expect(patchAppointmentBody(original, changed, true)).toEqual({
      customerId: null,
      title: 'New',
      description: 'Other',
      stackable: false,
      paid: false,
    });
  });

  it('sends the time alone when only the time changed', () => {
    expect(patchAppointmentBody(original, draftOf((d) => ({ ...d, time: '10:00' })), true)).toEqual({
      time: '10:00',
    });
  });

  it('sends the time with the day when the day changed', () => {
    const moved = draftOf((d) => ({ ...d, fields: { ...d.fields, date: '2027-03-16' } }));
    expect(patchAppointmentBody(original, moved, true)).toEqual({ date: '2027-03-16', time: '09:30' });
  });

  it('sends the services when they changed', () => {
    const changed = draftOf((d) => ({ ...d, rows: [{ productId: 'p3', staffId: 's2' }] }));
    expect(patchAppointmentBody(original, changed, true)).toEqual({
      services: [{ productId: 'p3', staffId: 's2' }],
    });
    expect(patchAppointmentBody(original, changed, false)).toEqual({ services: [{ productId: 'p3' }] });
  });

  it('sends the colors when the background or the text changed', () => {
    const background = draftOf((d) => ({ ...d, fields: { ...d.fields, background: '#000000' } }));
    const text = draftOf((d) => ({ ...d, fields: { ...d.fields, text: '#000000' } }));
    expect(patchAppointmentBody(original, background, true)).toEqual({
      colors: { background: '#000000', text: '#FFFFFF' },
    });
    expect(patchAppointmentBody(original, text, true)).toEqual({
      colors: { background: '#112233', text: '#000000' },
    });
  });

  it('sets a customer that was missing', () => {
    const none = draftOf((d) => ({ ...d, customerId: null }));
    expect(patchAppointmentBody(none, original, true)).toEqual({ customerId: 'c1' });
  });
});

describe('generic events', () => {
  const generic = appointment({ kind: 'event', services: [], customer: null, title: 'Meeting' });

  it('starts at a time and lasts an hour', () => {
    expect(newEventFields('2027-03-15', '09:30', ROME)).toEqual({
      title: '',
      description: '',
      background: DEFAULT_BACKGROUND,
      text: DEFAULT_TEXT,
      startDate: '2027-03-15',
      startTime: '09:30',
      endDate: '2027-03-15',
      endTime: '10:30',
    });
  });

  it('ends the next day when the hour crosses midnight', () => {
    const fields = newEventFields('2027-03-15', '23:30', ROME);
    expect([fields.endDate, fields.endTime]).toEqual(['2027-03-16', '00:30']);
  });

  it('lasts a real hour across the change of the clocks', () => {
    const fields = newEventFields('2027-03-28', '01:30', ROME);
    expect([fields.endDate, fields.endTime]).toEqual(['2027-03-28', '03:30']);
  });

  it('is read from an event in the zone of the point of sale', () => {
    expect(eventFieldsOf(generic, ROME)).toEqual({
      title: 'Meeting',
      description: 'Notes',
      background: '#112233',
      text: '#FFFFFF',
      startDate: '2027-03-15',
      startTime: '09:30',
      endDate: '2027-03-15',
      endTime: '10:30',
    });
  });

  it('turns the fields into instants', () => {
    expect(eventInstants(eventFieldsOf(generic, ROME), ROME)).toEqual({
      start: Date.parse('2027-03-15T08:30:00.000Z'),
      end: Date.parse('2027-03-15T09:30:00.000Z'),
    });
  });

  it('builds the creation body', () => {
    const fields = { ...eventFieldsOf(generic, ROME), title: ' Meeting ' };
    expect(createEventBody('pl1', fields, ROME)).toEqual({
      placeId: 'pl1',
      title: 'Meeting',
      start: '2027-03-15T08:30:00.000Z',
      end: '2027-03-15T09:30:00.000Z',
      description: 'Notes',
      colors: { background: '#112233', text: '#FFFFFF' },
    });
  });

  it('leaves out an empty description', () => {
    const body = createEventBody('pl1', { ...eventFieldsOf(generic, ROME), description: '' }, ROME);
    expect('description' in body).toBe(false);
  });

  describe('patchEventBody', () => {
    const original: EventFields = eventFieldsOf(generic, ROME);

    it('is empty when nothing changed', () => {
      expect(patchEventBody(original, { ...original }, ROME)).toEqual({});
    });

    it('sends only what changed', () => {
      expect(
        patchEventBody(
          original,
          { ...original, title: ' Other ', description: 'New', endTime: '11:30', background: '#000000' },
          ROME,
        ),
      ).toEqual({
        title: 'Other',
        end: '2027-03-15T10:30:00.000Z',
        description: 'New',
        colors: { background: '#000000', text: '#FFFFFF' },
      });
    });

    it('sends the start and the text color when they changed', () => {
      expect(patchEventBody(original, { ...original, startTime: '09:00', text: '#000000' }, ROME)).toEqual({
        start: '2027-03-15T08:00:00.000Z',
        colors: { background: '#112233', text: '#000000' },
      });
    });
  });
});
