import { dayBlocks, eventsByDay, MIN_BLOCK_MINUTES, placeOverlaps, staffColumns } from './calendar-layout';
import { CalendarEvent, CalendarService, CalendarStaff } from './calendar.types';

const ROME = 'Europe/Rome';
const ANNA: CalendarStaff = { id: 's1', name: 'Anna' };
const BRUNO: CalendarStaff = { id: 's2', name: 'Bruno' };
const CARLA: CalendarStaff = { id: 's3', name: 'Carla' };

function service(start: string, end: string, staff: CalendarStaff | null): CalendarService {
  return {
    productId: 'p1',
    name: 'Cut',
    start,
    end,
    durationMinutes: 30,
    staff,
    backgroundColor: '#0D47A1',
    textColor: '#FFFFFF',
  };
}

function event(
  id: string,
  start: string,
  end: string,
  services: readonly CalendarService[] = [],
): CalendarEvent {
  return {
    id,
    kind: services.length > 0 ? 'appointment' : 'event',
    placeId: 'pl1',
    title: id,
    description: '',
    start,
    end,
    backgroundColor: '#0D47A1',
    textColor: '#FFFFFF',
    stackable: false,
    paid: false,
    customer: null,
    services,
    createdAt: '2027-01-01T00:00:00.000Z',
    updatedAt: '2027-01-01T00:00:00.000Z',
  };
}

describe('placeOverlaps', () => {
  const span = (id: string, startMin: number, endMin: number) => ({ id, startMin, endMin });

  it('returns nothing for no blocks', () => {
    expect(placeOverlaps([])).toEqual([]);
  });

  it('puts a lone block in one lane', () => {
    expect(placeOverlaps([span('a', 60, 120)])).toEqual([{ id: 'a', startMin: 60, endMin: 120, lane: 0, lanes: 1 }]);
  });

  it('shares the width among overlapping blocks and reuses a free lane', () => {
    const placed = placeOverlaps([span('c', 60, 120), span('a', 0, 60), span('b', 30, 90)]);
    expect(placed.map((p) => [p.id, p.lane, p.lanes])).toEqual([
      ['a', 0, 2],
      ['b', 1, 2],
      ['c', 0, 2],
    ]);
  });

  it('keeps separate groups independent', () => {
    const placed = placeOverlaps([span('a', 0, 60), span('b', 30, 90), span('c', 120, 180)]);
    expect(placed.map((p) => [p.id, p.lanes])).toEqual([
      ['a', 2],
      ['b', 2],
      ['c', 1],
    ]);
  });

  it('chains blocks that overlap through another one', () => {
    const placed = placeOverlaps([span('a', 0, 100), span('b', 50, 150), span('c', 120, 200)]);
    expect(placed.map((p) => [p.id, p.lane, p.lanes])).toEqual([
      ['a', 0, 2],
      ['b', 1, 2],
      ['c', 0, 2],
    ]);
  });

  it('puts the longer block first when two start together', () => {
    const placed = placeOverlaps([span('short', 0, 30), span('long', 0, 90)]);
    expect(placed.map((p) => [p.id, p.lane])).toEqual([
      ['long', 0],
      ['short', 1],
    ]);
  });

  it('counts a very short block as the minimum height', () => {
    expect(MIN_BLOCK_MINUTES).toBe(15);
    const placed = placeOverlaps([span('zero', 60, 60), span('next', 70, 100), span('later', 75, 80)]);
    expect(placed.map((p) => [p.id, p.lane, p.lanes])).toEqual([
      ['zero', 0, 2],
      ['next', 1, 2],
      ['later', 0, 2],
    ]);
  });

  it('starts a new group when a block begins right where the previous one ends', () => {
    const placed = placeOverlaps([span('a', 0, 60), span('b', 60, 120)]);
    expect(placed.map((p) => [p.lane, p.lanes])).toEqual([
      [0, 1],
      [0, 1],
    ]);
  });
});

describe('dayBlocks', () => {
  it('clips the events to the day and places them', () => {
    const events = [
      event('a', '2027-03-15T08:00:00.000Z', '2027-03-15T09:00:00.000Z'),
      event('b', '2027-03-15T08:30:00.000Z', '2027-03-15T09:30:00.000Z'),
      event('other', '2027-03-16T08:00:00.000Z', '2027-03-16T09:00:00.000Z'),
    ];
    const blocks = dayBlocks(events, '2027-03-15', ROME);
    expect(blocks.map((b) => [b.key, b.startMin, b.endMin, b.lane, b.lanes, b.service])).toEqual([
      ['a', 540, 600, 0, 2, null],
      ['b', 570, 630, 1, 2, null],
    ]);
    expect(blocks[0]!.event).toBe(events[0]);
  });

  it('splits an event that crosses midnight over both days', () => {
    const crossing = event('n', '2027-03-15T22:30:00.000Z', '2027-03-15T23:30:00.000Z');
    expect(dayBlocks([crossing], '2027-03-15', ROME).map((b) => [b.startMin, b.endMin])).toEqual([[1410, 1440]]);
    expect(dayBlocks([crossing], '2027-03-16', ROME).map((b) => [b.startMin, b.endMin])).toEqual([[0, 30]]);
  });

  it('uses the wall clock on a day the clocks change', () => {
    const lost = event('d', '2027-03-28T00:30:00.000Z', '2027-03-28T01:30:00.000Z');
    expect(dayBlocks([lost], '2027-03-28', ROME).map((b) => [b.startMin, b.endMin])).toEqual([[90, 210]]);
  });

  it('is empty when nothing touches the day', () => {
    expect(dayBlocks([], '2027-03-15', ROME)).toEqual([]);
  });
});

describe('staffColumns', () => {
  const day = '2027-03-15';

  it('makes a column per operator of the point of sale, even without services', () => {
    const columns = staffColumns([], day, ROME, [ANNA, BRUNO]);
    expect(columns.map((c) => [c.staff?.id, c.blocks.length])).toEqual([
      ['s1', 0],
      ['s2', 0],
    ]);
  });

  it('assigns the services of the day to the columns of their operators', () => {
    const appointment = event('a1', '2027-03-15T08:00:00.000Z', '2027-03-15T10:00:00.000Z', [
      service('2027-03-15T08:00:00.000Z', '2027-03-15T08:30:00.000Z', ANNA),
      service('2027-03-15T09:00:00.000Z', '2027-03-15T09:30:00.000Z', ANNA),
      service('2027-03-15T09:30:00.000Z', '2027-03-15T10:00:00.000Z', BRUNO),
    ]);
    const columns = staffColumns([appointment], day, ROME, [ANNA, BRUNO]);
    expect(columns).toHaveLength(2);
    expect(columns[0]!.blocks.map((b) => b.key)).toEqual(['a1:0', 'a1:1']);
    expect(columns[1]!.blocks.map((b) => b.key)).toEqual(['a1:2']);
    expect(columns[1]!.blocks[0]!.service!.staff).toBe(BRUNO);
    expect(columns[1]!.blocks[0]!.event).toBe(appointment);
  });

  it('adds a last column for the services without an operator, only when there are any', () => {
    const appointment = event('a1', '2027-03-15T08:00:00.000Z', '2027-03-15T09:00:00.000Z', [
      service('2027-03-15T08:00:00.000Z', '2027-03-15T08:30:00.000Z', null),
    ]);
    const columns = staffColumns([appointment], day, ROME, [ANNA]);
    expect(columns.map((c) => c.staff?.id ?? null)).toEqual(['s1', null]);
    expect(columns[1]!.blocks.map((b) => b.key)).toEqual(['a1:0']);
  });

  it('keeps one empty column when there are neither operators nor services', () => {
    expect(staffColumns([], day, ROME, [])).toEqual([{ staff: null, blocks: [] }]);
  });

  it('adds the operators that appear in an appointment but not in the point of sale', () => {
    const appointment = event('a1', '2027-03-15T08:00:00.000Z', '2027-03-15T09:00:00.000Z', [
      service('2027-03-15T08:00:00.000Z', '2027-03-15T08:30:00.000Z', CARLA),
      service('2027-03-15T08:30:00.000Z', '2027-03-15T09:00:00.000Z', CARLA),
    ]);
    const columns = staffColumns([appointment], day, ROME, [ANNA]);
    expect(columns.map((c) => c.staff?.id)).toEqual(['s1', 's3']);
    expect(columns[1]!.blocks).toHaveLength(2);
  });

  it('skips the services of other days and the generic events', () => {
    const elsewhere = event('a2', '2027-03-16T08:00:00.000Z', '2027-03-16T09:00:00.000Z', [
      service('2027-03-16T08:00:00.000Z', '2027-03-16T08:30:00.000Z', null),
    ]);
    const generic = event('e1', '2027-03-15T08:00:00.000Z', '2027-03-15T09:00:00.000Z');
    const columns = staffColumns([elsewhere, generic], day, ROME, [ANNA]);
    expect(columns).toEqual([{ staff: ANNA, blocks: [] }]);
  });
});

describe('eventsByDay', () => {
  it('lists each day with its events by start time, repeating the ones that span days', () => {
    const late = event('late', '2027-03-15T15:00:00.000Z', '2027-03-15T16:00:00.000Z');
    const early = event('early', '2027-03-15T07:00:00.000Z', '2027-03-15T08:00:00.000Z');
    const span = event('span', '2027-03-15T22:00:00.000Z', '2027-03-16T10:00:00.000Z');
    const days = eventsByDay([late, span, early], ['2027-03-15', '2027-03-16', '2027-03-17'], ROME);
    expect(days.get('2027-03-15')!.map((e) => e.id)).toEqual(['early', 'late', 'span']);
    expect(days.get('2027-03-16')!.map((e) => e.id)).toEqual(['span']);
    expect(days.get('2027-03-17')).toEqual([]);
  });
});
