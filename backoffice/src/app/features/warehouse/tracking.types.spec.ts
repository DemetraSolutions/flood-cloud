import {
  derivedQuantity,
  initialPart,
  isDerived,
  isLotTracking,
  isTracking,
  MAX_LOT_CODE,
  MAX_LOTS,
  NO_TRACKED,
  TRACKED_ISSUES,
  TrackedKind,
  TrackedPart,
  trackedBody,
  trackedIssue,
} from './tracking.types';

const part = (overrides: Partial<TrackedPart>): TrackedPart => ({ ...NO_TRACKED, tracking: 'lot', mode: 'existing', ...overrides });
const lot = (lotId: string, quantity: string) => ({ lotId, quantity });
const fresh = (code: string, expiry = '', quantity = '1') => ({ code, expiry, quantity });

describe('tracking kinds', () => {
  it('recognizes a tracking', () => {
    expect(isTracking('serial')).toBe(true);
    expect(isTracking('none')).toBe(true);
    expect(isTracking('x')).toBe(false);
    expect(isTracking(3)).toBe(false);
  });

  it('tells the lot trackings', () => {
    expect(isLotTracking('lot')).toBe(true);
    expect(isLotTracking('lotExpiry')).toBe(true);
    expect(isLotTracking('serial')).toBe(false);
    expect(isLotTracking('none')).toBe(false);
  });
});

describe('initialPart', () => {
  it('has nothing for an untracked product', () => {
    expect(initialPart('load', 'none')).toBe(NO_TRACKED);
  });

  it('names a lot in a load and in a production, leaves the choice in the others', () => {
    expect(initialPart('load', 'lot').mode).toBe('existing');
    expect(initialPart('production', 'lotExpiry').mode).toBe('existing');
    expect(initialPart('unload', 'lot').mode).toBe('auto');
    expect(initialPart('adjust', 'lot').mode).toBe('auto');
    expect(initialPart('transfer', 'lot').mode).toBe('auto');
    expect(initialPart('load', 'serial')).toEqual({ ...NO_TRACKED, tracking: 'serial', mode: 'auto' });
  });
});

describe('isDerived and derivedQuantity', () => {
  it('derives the quantity for serials and for lots by name', () => {
    expect(isDerived(part({ tracking: 'serial' }))).toBe(true);
    expect(isDerived(part({ mode: 'existing' }))).toBe(true);
    expect(isDerived(part({ mode: 'auto' }))).toBe(false);
    expect(isDerived(part({ mode: 'new' }))).toBe(false);
    expect(isDerived(NO_TRACKED)).toBe(false);
  });

  it('counts the serial numbers', () => {
    expect(derivedQuantity(part({ tracking: 'serial', serials: ['a', 'b'] }))).toBe(2);
  });

  it('sums lots, new lots and the part with no lot, ignoring what is not a number', () => {
    expect(derivedQuantity(part({ lots: [lot('a', '1,5'), lot('b', 'x')], newLots: [fresh('n', '', '2.25')], unassigned: '0.1' }))).toBe(3.85);
    expect(derivedQuantity(part({}))).toBe(0);
  });
});

describe('trackedIssue', () => {
  const issue = (p: Partial<TrackedPart>, kind: TrackedKind = 'unload') => trackedIssue(part(p), kind);

  it('has nothing to say for an untracked product or an automatic choice', () => {
    expect(trackedIssue(NO_TRACKED, 'load')).toBeUndefined();
    expect(issue({ mode: 'auto' })).toBeUndefined();
  });

  it('asks for serial numbers, except in a correction', () => {
    expect(issue({ tracking: 'serial' })).toBe('serialsRequired');
    expect(issue({ tracking: 'serial' }, 'adjust')).toBeUndefined();
    expect(issue({ tracking: 'serial', serials: ['a'] })).toBeUndefined();
    expect(issue({ tracking: 'serial', serials: Array.from({ length: 301 }, (_, i) => `s${i}`) })).toBe('tooMany');
  });

  it('asks for a lot (or a count in a correction)', () => {
    expect(issue({})).toBe('lotRequired');
    expect(issue({}, 'adjust')).toBe('countRequired');
    expect(issue({ unassigned: '1' }, 'adjust')).toBeUndefined();
  });

  it('limits the lots', () => {
    expect(issue({ lots: Array.from({ length: MAX_LOTS + 1 }, (_, i) => lot(`l${i}`, '1')) })).toBe('tooMany');
  });

  it('checks the lots by name', () => {
    expect(issue({ lots: [lot('', '1')] })).toBe('lotIncorrect');
    expect(issue({ lots: [lot('a', '1'), lot('a', '2')] })).toBe('lotDuplicate');
    expect(issue({ lots: [lot('a', '0')] })).toBe('quantityIncorrect');
    expect(issue({ lots: [lot('a', '')] })).toBe('quantityIncorrect');
    expect(issue({ lots: [lot('a', '1.1234567')] })).toBe('quantityIncorrect');
    expect(issue({ lots: [lot('a', '1,5')] })).toBeUndefined();
  });

  it('accepts a zero count in a correction', () => {
    expect(issue({ lots: [lot('a', '0')] }, 'adjust')).toBeUndefined();
  });

  it('checks the codes of the new lots', () => {
    expect(issue({ newLots: [fresh('  ')] })).toBe('codeRequired');
    expect(issue({ newLots: [fresh('x'.repeat(MAX_LOT_CODE + 1))] })).toBe('codeTooLong');
    expect(issue({ newLots: [fresh('Ab'), fresh(' ab ')] })).toBe('codeDuplicate');
  });

  it('checks the expiry of the new lots', () => {
    expect(issue({ tracking: 'lotExpiry', newLots: [fresh('a')] })).toBe('expiryRequired');
    expect(issue({ newLots: [fresh('a', '2026-13-45')] })).toBe('expiryIncorrect');
    expect(issue({ newLots: [fresh('a', '2027-01-31')] })).toBeUndefined();
    expect(issue({ tracking: 'lotExpiry', newLots: [fresh('a', '2027-01-31')] })).toBeUndefined();
  });

  it('checks the quantity of the new lots and of the part with no lot, in the mode by name only', () => {
    expect(issue({ newLots: [fresh('a', '', 'x')] })).toBe('quantityIncorrect');
    expect(issue({ unassigned: 'x' }, 'adjust')).toBe('quantityIncorrect');
    expect(issue({ mode: 'new', newLots: [fresh('a', '', '')] }, 'load')).toBeUndefined();
    expect(issue({ newLots: [fresh('a', '', '1')], unassigned: '2' }, 'adjust')).toBeUndefined();
  });
});

describe('trackedBody', () => {
  const body = (p: Partial<TrackedPart>, kind: TrackedKind = 'unload') => trackedBody(part(p), kind);

  it('sends nothing for an untracked product or an automatic choice', () => {
    expect(trackedBody(NO_TRACKED, 'load')).toEqual({});
    expect(body({ mode: 'auto' })).toEqual({});
  });

  it('sends a copy of the serial numbers', () => {
    const serials = ['a', 'b'];
    const sent = body({ tracking: 'serial', serials }, 'load');
    expect(sent).toEqual({ serials });
    expect(sent['serials']).not.toBe(serials);
  });

  it('sends the lots with their quantity', () => {
    expect(body({ lots: [lot('a', '1,5')] })).toEqual({ lots: [{ lotId: 'a', quantity: 1.5 }] });
  });

  it('sends the lot a load creates, with or without expiry', () => {
    expect(body({ mode: 'new', newLots: [fresh(' A ', ' 2027-01-01 ')] }, 'load')).toEqual({ newLot: { code: 'A', expiry: '2027-01-01' } });
    expect(body({ mode: 'new', newLots: [fresh('A')] }, 'load')).toEqual({ newLot: { code: 'A' } });
    expect(body({ mode: 'new' }, 'load')).toEqual({});
  });

  it('sends the counts of a correction', () => {
    expect(body({ lots: [lot('a', '3')], newLots: [fresh('n', '2027-01-01', '2')], unassigned: '1' }, 'adjust')).toEqual({
      lots: [{ lotId: 'a', countedQuantity: 3 }],
      newLots: [{ code: 'n', expiry: '2027-01-01', countedQuantity: 2 }],
      unassignedCounted: 1,
    });
    expect(body({}, 'adjust')).toEqual({});
    expect(body({ unassigned: 'x' }, 'adjust')).toEqual({ unassignedCounted: 0 });
  });
});

describe('TRACKED_ISSUES', () => {
  it('lists the reasons of the tracked refusals', () => {
    expect(TRACKED_ISSUES).toContain('lotInsufficient');
    expect(TRACKED_ISSUES).toContain('notAllowed');
  });
});
