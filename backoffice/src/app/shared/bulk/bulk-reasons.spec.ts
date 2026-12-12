import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { bulkReasons, issueKey, MAX_LISTED_NAMES } from './bulk-reasons';
import { BULK_ISSUES, BulkResult } from './bulk.types';

function i18n(): I18nService {
  const service = TestBed.inject(I18nService);
  vi.spyOn(service, 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  return service;
}

const skipped = (id: string, issue?: string): BulkResult => ({
  id,
  outcome: 'skipped',
  ...(issue === undefined ? {} : { issue }),
});

afterEach(() => vi.restoreAllMocks());

describe('issueKey', () => {
  it('builds the key of a known issue in upper snake case', () => {
    expect(issueKey('alreadyTrashed')).toBe('BULK.ISSUE.ALREADY_TRASHED');
    expect(issueKey('forbidden')).toBe('BULK.ISSUE.FORBIDDEN');
  });

  it('gives the generic key for an issue the interface does not know', () => {
    expect(issueKey('somethingNew')).toBe('BULK.ISSUE.UNKNOWN');
  });

  it('knows every listed issue', () => {
    for (const issue of BULK_ISSUES) {
      expect(issueKey(issue)).not.toBe('BULK.ISSUE.UNKNOWN');
    }
  });
});

describe('bulkReasons', () => {
  it('gives nothing when nothing was skipped', () => {
    expect(bulkReasons(i18n(), [{ id: 'a', outcome: 'trashed' }], new Map())).toEqual([]);
  });

  it('groups by issue in the order of the list, the unknown ones last, with the names of the elements', () => {
    const reasons = bulkReasons(
      i18n(),
      [
        skipped('1', 'zzz'),
        skipped('2', 'conflict'),
        skipped('3', 'forbidden'),
        skipped('4', 'conflict'),
        skipped('5', 'aaa'),
        skipped('6', 'zzz'),
        { id: '7', outcome: 'trashed' },
      ],
      new Map([['2', 'Due'], ['3', 'Tre']]),
    );
    expect(reasons.map((r) => [r.issue, r.count, r.names])).toEqual([
      ['forbidden', 1, 'Tre'],
      ['conflict', 2, 'Due, 4'],
      ['zzz', 2, '1, 6'],
      ['aaa', 1, '5'],
    ]);
    expect(reasons[0].reason).toBe('BULK.ISSUE.FORBIDDEN {"issue":"forbidden"}');
    expect(reasons[2].reason).toBe('BULK.ISSUE.UNKNOWN {"issue":"zzz"}');
  });

  it('treats a skipped element with no issue as not found', () => {
    const [reason] = bulkReasons(i18n(), [skipped('x')], new Map([['x', 'Ics']]));
    expect(reason).toMatchObject({ issue: 'notFound', count: 1, names: 'Ics' });
  });

  it('lists the first names and counts the others', () => {
    const ids = Array.from({ length: MAX_LISTED_NAMES + 3 }, (_, n) => `e${String(n)}`);
    const [reason] = bulkReasons(i18n(), ids.map((id) => skipped(id, 'invoiced')), new Map());
    expect(reason.count).toBe(MAX_LISTED_NAMES + 3);
    expect(reason.names).toBe(`${ids.slice(0, MAX_LISTED_NAMES).join(', ')} BULK.MORE {"count":3}`);
  });
});
