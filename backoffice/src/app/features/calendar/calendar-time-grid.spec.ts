import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { dayBlocks } from './calendar-layout';
import {
  BlockDrop,
  CalendarTimeGrid,
  GridCreate,
  TimeGridColumn,
} from './calendar-time-grid';
import { CalendarEvent, CalendarService } from './calendar.types';

const ZONE = 'Europe/Rome';
const DAY = '2026-12-09';
/** 11:00 in Rome, so the line of now sits at 11/24 of the column. */
const NOW = Date.parse('2026-12-09T10:00:00.000Z');

function event(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: 'a1',
    kind: 'appointment',
    placeId: 'p1',
    title: 'Taglio',
    description: '',
    // 10:00-11:00 in Rome.
    start: '2026-12-09T09:00:00.000Z',
    end: '2026-12-09T10:00:00.000Z',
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

/** An event that starts and ends at the given Rome wall-clock hours (UTC+1 in December). */
function at(id: string, from: string, to: string, overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return event({
    id,
    start: `2026-12-09T${from}:00.000Z`,
    end: `2026-12-09T${to}:00.000Z`,
    ...overrides,
  });
}

function column(
  key: string,
  events: CalendarEvent[],
  overrides: Partial<TimeGridColumn> = {},
): TimeGridColumn {
  return {
    key,
    date: DAY,
    heading: `Heading ${key}`,
    subheading: null,
    today: false,
    staffId: undefined,
    blocks: dayBlocks(events, DAY, ZONE),
    ...overrides,
  };
}

const CUSTOMER = {
  id: 'c1',
  name: 'Mario',
  surname: 'Rossi',
  telephone: '',
  email: '',
};

function service(overrides: Partial<CalendarService> = {}): CalendarService {
  return {
    productId: 's1',
    name: 'Piega',
    start: '2026-12-09T09:00:00.000Z',
    end: '2026-12-09T09:30:00.000Z',
    durationMinutes: 30,
    staff: { id: 'st1', name: 'Anna' },
    backgroundColor: '#112233',
    textColor: '#ffffff',
    ...overrides,
  };
}

function render(
  columns: TimeGridColumn[],
  inputs: { stepMinutes?: number | null; canMove?: boolean; now?: number } = {},
) {
  const fixture = TestBed.createComponent(CalendarTimeGrid);
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  fixture.componentRef.setInput('label', 'Week grid');
  fixture.componentRef.setInput('columns', columns);
  fixture.componentRef.setInput('timeZone', ZONE);
  fixture.componentRef.setInput('now', inputs.now ?? NOW);
  if (inputs.stepMinutes !== undefined) {
    fixture.componentRef.setInput('stepMinutes', inputs.stepMinutes);
  }
  if (inputs.canMove !== undefined) {
    fixture.componentRef.setInput('canMove', inputs.canMove);
  }
  const root = fixture.nativeElement as HTMLElement;
  const opened: string[] = [];
  const created: GridCreate[] = [];
  const dropped: BlockDrop[] = [];
  fixture.componentInstance.open.subscribe((id) => opened.push(id));
  fixture.componentInstance.create.subscribe((target) => created.push(target));
  fixture.componentInstance.drop.subscribe((drop) => dropped.push(drop));
  const blocks = () => [...root.querySelectorAll<HTMLButtonElement>('button.block')];
  const block = (key: string) => root.querySelector<HTMLButtonElement>(`[data-key="${key}"]`)!;
  const bodies = () => [...root.querySelectorAll<HTMLElement>('.col-body')];
  const wrapper = (key: string) => block(key).parentElement as HTMLElement;
  const stable = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  return { fixture, root, opened, created, dropped, blocks, block, bodies, wrapper, stable };
}

/** Gives an element a geometry: jsdom has no layout. */
function geometry(element: HTMLElement, top: number, height: number): void {
  element.getBoundingClientRect = () =>
    ({ top, height, bottom: top + height, left: 0, right: 100, width: 100, x: 0, y: top }) as DOMRect;
}

function mouse(type: string, clientY: number, dataTransfer?: unknown): Event {
  const created = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(created, 'clientY', { value: clientY });
  if (dataTransfer !== undefined) {
    Object.defineProperty(created, 'dataTransfer', { value: dataTransfer });
  }
  return created;
}

function key(name: string): KeyboardEvent {
  return new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
}

describe('CalendarTimeGrid', () => {
  beforeAll(() => {
    // jsdom has no CSS.escape.
    if (typeof CSS === 'undefined') {
      (globalThis as { CSS?: unknown }).CSS = { escape: (value: string) => value };
    } else if (typeof CSS.escape !== 'function') {
      (CSS as { escape?: unknown }).escape = (value: string) => value;
    }
  });

  it('draws an accessible grid with the columns, subheadings and the hours', async () => {
    const view = render([
      column('mon', [], { heading: 'Mon 7', subheading: 'Holiday' }),
      column('tue', [], { heading: 'Tue 8' }),
    ]);
    await view.stable();

    const grid = view.root.querySelector('[role="grid"]')!;
    expect(grid.getAttribute('aria-label')).toBe('Week grid');
    expect(grid.getAttribute('aria-colcount')).toBe('2');
    const heads = [...view.root.querySelectorAll('[role="columnheader"]')];
    expect(heads.map((head) => head.textContent?.trim())).toEqual(['Mon 7Holiday', 'Tue 8']);
    expect(view.root.querySelectorAll('.sub')).toHaveLength(1);
    expect(view.root.querySelectorAll('.hour')).toHaveLength(24);
    expect(view.root.querySelector('.hour')!.textContent).toBe('00:00');
    expect(view.bodies().map((body) => body.getAttribute('aria-label'))).toEqual(['Mon 7', 'Tue 8']);
  });

  it('describes each block with its kind, time, title and detail', async () => {
    const view = render([
      column('day', [
        at('a1', '09:00', '10:00', { customer: CUSTOMER }),
        at('g1', '11:00', '12:00', { kind: 'event', title: 'Inventario', customer: null }),
      ]),
    ]);
    await view.stable();

    const appointment = view.block('a1');
    expect(appointment.getAttribute('aria-label')).toBe(
      'CALENDAR.KIND.APPOINTMENT, 10:00 – 11:00, Taglio, Rossi Mario',
    );
    expect(appointment.textContent).toContain('Rossi Mario');
    expect(appointment.classList.contains('generic')).toBe(false);
    expect(appointment.style.backgroundColor).not.toBe('');

    const generic = view.block('g1');
    // No customer: the detail part is left out of the name and the card.
    expect(generic.getAttribute('aria-label')).toBe('CALENDAR.KIND.EVENT, 12:00 – 13:00, Inventario');
    expect(generic.classList.contains('generic')).toBe(true);
    expect(generic.querySelector('.tag')!.textContent).toBe('CALENDAR.KIND.EVENT');
    expect(generic.querySelector('.detail')).toBeNull();
  });

  it('shows the service and the title of its appointment in a staff block', async () => {
    const appointment = event({ id: 's9', title: 'Colore', services: [service()], customer: CUSTOMER });
    const blocks = [
      {
        ...dayBlocks([appointment], DAY, ZONE)[0]!,
        key: 's9:0',
        service: appointment.services[0]!,
        startMin: 600,
        endMin: 630,
      },
    ];
    const view = render([column('st1', [], { blocks, staffId: 'st1' })]);
    await view.stable();

    const shown = view.block('s9:0');
    expect(shown.querySelector('.title')!.textContent).toBe('Piega');
    expect(shown.querySelector('.detail')!.textContent).toBe('Colore');
    expect(shown.getAttribute('aria-label')).toContain('Piega, Colore');
  });

  it('places overlapping blocks side by side and gives a very short one a minimum height', async () => {
    const view = render([
      column('day', [
        at('o1', '09:00', '10:00'),
        at('o2', '09:30', '10:30'),
        at('short', '12:00', '12:05'),
        at('solo', '14:00', '15:00'),
      ]),
    ]);
    await view.stable();

    const first = view.wrapper('o1');
    const second = view.wrapper('o2');
    expect(first.style.left).toBe('0%');
    expect(first.style.width).toBe('50%');
    expect(second.style.left).toBe('50%');
    expect(second.style.width).toBe('50%');
    expect(view.wrapper('solo').style.width).toBe('100%');
    // 11:00 Rome = 660 of 1440 minutes.
    expect(Number.parseFloat(first.style.top)).toBeCloseTo((600 / 1440) * 100, 3);
    // Five minutes are drawn as fifteen.
    expect(Number.parseFloat(view.wrapper('short').style.height)).toBeCloseTo((15 / 1440) * 100, 3);
    expect(Number.parseFloat(first.style.height)).toBeCloseTo((60 / 1440) * 100, 3);
  });

  it('draws the line of now only in the column of today', async () => {
    const view = render([column('mon', []), column('tue', [], { today: true })]);
    await view.stable();

    const lines = view.root.querySelectorAll<HTMLElement>('.now-line');
    expect(lines).toHaveLength(1);
    expect(lines[0]!.closest('.col-body')!.classList.contains('today')).toBe(true);
    expect(Number.parseFloat(lines[0]!.style.top)).toBeCloseTo((660 / 1440) * 100, 3);
    expect(view.root.querySelector('.col-head.today')).not.toBeNull();
  });

  it('opens a block when it is clicked or activated with Enter', async () => {
    const view = render([column('day', [at('a1', '09:00', '10:00')])]);
    await view.stable();

    view.block('a1').click();
    expect(view.opened).toEqual(['a1']);
    expect(view.created).toEqual([]);
  });

  it('keeps one tab stop that follows the focus and falls back to the first block', async () => {
    const view = render([column('day', [at('a1', '09:00', '10:00'), at('a2', '12:00', '13:00')])]);
    await view.stable();

    expect(view.blocks().map((block) => block.getAttribute('tabindex'))).toEqual(['0', '-1']);
    view.block('a2').dispatchEvent(new FocusEvent('focus'));
    await view.stable();
    expect(view.blocks().map((block) => block.getAttribute('tabindex'))).toEqual(['-1', '0']);

    view.fixture.componentRef.setInput('columns', [column('day', [at('b1', '15:00', '16:00')])]);
    await view.stable();
    expect(view.blocks().map((block) => block.getAttribute('tabindex'))).toEqual(['0']);
  });

  it('has no tab stop when there are no blocks', async () => {
    const view = render([column('day', [])]);
    await view.stable();

    expect(view.blocks()).toHaveLength(0);
  });

  describe('keyboard', () => {
    const setup = () =>
      render([
        column('a', [
          at('a1', '09:00', '10:00'),
          at('a1b', '09:00', '09:30'),
          at('a2', '11:00', '12:00'),
        ]),
        column('b', []),
        column('c', [at('c1', '09:30', '10:30'), at('c2', '11:30', '12:30')]),
        column('d', []),
      ]);

    it('moves down, up, to the first and to the last block of the column', async () => {
      const view = setup();
      await view.stable();
      const press = async (from: string, name: string) => {
        const event = key(name);
        view.block(from).dispatchEvent(event);
        await view.stable();
        return event;
      };

      const down = await press('a1', 'ArrowDown');
      expect(down.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(view.block('a1b'));
      await press('a1b', 'ArrowDown');
      expect(document.activeElement).toBe(view.block('a2'));
      await press('a2', 'ArrowUp');
      expect(document.activeElement).toBe(view.block('a1b'));
      await press('a1b', 'Home');
      expect(document.activeElement).toBe(view.block('a1'));
      await press('a1', 'End');
      expect(document.activeElement).toBe(view.block('a2'));
      expect(view.block('a2').getAttribute('tabindex')).toBe('0');
      expect(view.block('a1').getAttribute('tabindex')).toBe('-1');
    });

    it('stays put at the ends of the column but still swallows the key', async () => {
      const view = setup();
      await view.stable();
      view.block('a2').focus();

      const down = key('ArrowDown');
      view.block('a2').dispatchEvent(down);
      const up = key('ArrowUp');
      view.block('a1').dispatchEvent(up);

      expect(down.defaultPrevented).toBe(true);
      expect(up.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(view.block('a2'));
    });

    it('moves sideways to the closest block of the next column that has any', async () => {
      const view = setup();
      await view.stable();

      // From 10:00 (a1) the closest in column c is the one at 09:30 + 1h = 10:30 wall time.
      view.block('a1').dispatchEvent(key('ArrowRight'));
      expect(document.activeElement).toBe(view.block('c1'));
      view.block('c1').dispatchEvent(key('ArrowLeft'));
      expect(document.activeElement).toBe(view.block('a1'));

      // From a later block the later one is closer.
      view.block('a2').dispatchEvent(key('ArrowRight'));
      expect(document.activeElement).toBe(view.block('c2'));
    });

    it('does nothing sideways when no other column has a block', async () => {
      const view = setup();
      await view.stable();
      view.block('c2').focus();

      const right = key('ArrowRight');
      view.block('c2').dispatchEvent(right);
      const left = key('ArrowLeft');
      const alone = render([column('x', [at('x1', '09:00', '10:00')])]);
      await alone.stable();
      alone.block('x1').focus();
      alone.block('x1').dispatchEvent(left);

      expect(right.defaultPrevented).toBe(true);
      expect(left.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(alone.block('x1'));
    });

    it('leaves the other keys alone', async () => {
      const view = setup();
      await view.stable();

      const other = key('a');
      view.block('a1').dispatchEvent(other);

      expect(other.defaultPrevented).toBe(false);
    });
  });

  describe('click on an empty part of a column', () => {
    it('creates at the clicked time aligned down to the default step of 30 minutes', async () => {
      const view = render([column('mon', []), column('tue', [], { date: '2026-12-10' })]);
      await view.stable();
      const [mon, tue] = view.bodies();
      geometry(mon!, 0, 1440);
      geometry(tue!, 100, 1440);

      mon!.dispatchEvent(mouse('click', 95));
      tue!.dispatchEvent(mouse('click', 100 + 725));

      expect(view.created).toEqual([
        { date: DAY, minutes: 90 },
        { date: '2026-12-10', minutes: 720 },
      ]);
    });

    it('uses the step of the point of sale and stays inside the day', async () => {
      const view = render([column('mon', [])], { stepMinutes: 15 });
      await view.stable();
      const [mon] = view.bodies();
      geometry(mon!, 0, 1440);

      mon!.dispatchEvent(mouse('click', 100));
      mon!.dispatchEvent(mouse('click', -50));
      mon!.dispatchEvent(mouse('click', 1439));

      expect(view.created.map((target) => target.minutes)).toEqual([90, 0, 1425]);
    });

    it('does not create when the click was on a block', async () => {
      const view = render([column('mon', [at('a1', '09:00', '10:00')])]);
      await view.stable();

      view.block('a1').click();

      expect(view.created).toEqual([]);
      expect(view.opened).toEqual(['a1']);
    });
  });

  describe('drag and drop', () => {
    const setup = (options: { stepMinutes?: number | null; canMove?: boolean } = {}) => {
      const view = render(
        [
          column('mon', [at('a1', '09:00', '10:00'), at('g1', '12:00', '13:00', { kind: 'event' })]),
          column('tue', [], { date: '2026-12-10' }),
        ],
        { canMove: true, ...options },
      );
      return view;
    };

    it('makes only the appointments draggable, and only when the user can move them', async () => {
      const movable = setup();
      await movable.stable();
      expect(movable.wrapper('a1').getAttribute('draggable')).toBe('true');
      expect(movable.wrapper('g1').getAttribute('draggable')).toBeNull();

      const fixed = setup({ canMove: false });
      await fixed.stable();
      expect(fixed.wrapper('a1').getAttribute('draggable')).toBeNull();
    });

    it('emits the block, the column and the minutes snapped to the default step', async () => {
      const view = setup();
      await view.stable();
      const [mon, tue] = view.bodies();
      geometry(mon!, 0, 1440);
      geometry(tue!, 0, 1440);
      geometry(view.wrapper('a1'), 600, 60);
      const transfer = { setData: vi.fn(), effectAllowed: 'none' };

      // Grabbed 15 minutes below the top of the block.
      view.wrapper('a1').dispatchEvent(mouse('dragstart', 615, transfer));
      expect(transfer.setData).toHaveBeenCalledWith('text/plain', 'a1');
      expect(transfer.effectAllowed).toBe('move');
      const over = mouse('dragover', 0);
      tue!.dispatchEvent(over);
      expect(over.defaultPrevented).toBe(true);
      const drop = mouse('drop', 500);
      tue!.dispatchEvent(drop);

      expect(drop.defaultPrevented).toBe(true);
      expect(view.dropped).toHaveLength(1);
      // 500 - 15 = 485, rounded to 480.
      expect(view.dropped[0]!.minutes).toBe(480);
      expect(view.dropped[0]!.column.key).toBe('tue');
      expect(view.dropped[0]!.block.event.id).toBe('a1');
    });

    it('snaps to the step of the point of sale and stays inside the day', async () => {
      const view = setup({ stepMinutes: 15 });
      await view.stable();
      const [mon] = view.bodies();
      geometry(mon!, 0, 1440);
      geometry(view.wrapper('a1'), 600, 60);
      const drag = () => view.wrapper('a1').dispatchEvent(mouse('dragstart', 600, { setData: vi.fn() }));

      drag();
      mon!.dispatchEvent(mouse('drop', 485));
      drag();
      mon!.dispatchEvent(mouse('drop', -300));
      drag();
      mon!.dispatchEvent(mouse('drop', 5000));

      expect(view.dropped.map((drop) => drop.minutes)).toEqual([480, 0, 1425]);
    });

    it('works without a data transfer object', async () => {
      const view = setup();
      await view.stable();
      const [mon] = view.bodies();
      geometry(mon!, 0, 1440);
      geometry(view.wrapper('a1'), 600, 60);

      view.wrapper('a1').dispatchEvent(mouse('dragstart', 600, null));
      mon!.dispatchEvent(mouse('drop', 600));

      expect(view.dropped.map((drop) => drop.minutes)).toEqual([600]);
    });

    it('ignores a drop or a drag over that did not start from a block, and after the drag ended', async () => {
      const view = setup();
      await view.stable();
      const [mon] = view.bodies();
      geometry(mon!, 0, 1440);
      geometry(view.wrapper('a1'), 600, 60);

      const over = mouse('dragover', 0);
      mon!.dispatchEvent(over);
      const stray = mouse('drop', 100);
      mon!.dispatchEvent(stray);
      expect(over.defaultPrevented).toBe(false);
      expect(stray.defaultPrevented).toBe(false);

      view.wrapper('a1').dispatchEvent(mouse('dragstart', 600, { setData: vi.fn() }));
      view.wrapper('a1').dispatchEvent(new Event('dragend'));
      const late = mouse('drop', 100);
      mon!.dispatchEvent(late);

      expect(late.defaultPrevented).toBe(false);
      expect(view.dropped).toEqual([]);
    });
  });

  it('scrolls to seven in the morning once rendered', async () => {
    const heights = vi
      .spyOn(HTMLElement.prototype, 'scrollHeight', 'get')
      .mockReturnValue(2400);
    try {
      const view = render([column('day', [])]);
      await view.stable();

      expect(view.root.querySelector<HTMLElement>('.scroller')!.scrollTop).toBe(700);
    } finally {
      heights.mockRestore();
    }
  });
});
