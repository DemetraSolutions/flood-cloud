import { TestBed } from '@angular/core/testing';
import { place } from '../../../testing/receipts-invoices';
import { I18nService } from '../../core/i18n/i18n.service';
import { AnomaliesPanel } from './anomalies-panel';
import { Anomaly } from './receipts-invoices.types';

const PLACE = '665f1c2e9b1d4a0012ab34b3';
const UNNAMED = '665f1c2e9b1d4a0012ab34b5';
const OTHER = '665f1c2e9b1d4a0012ab34b4';
const plain = (text: string | null | undefined) => (text ?? '').replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim();

function anomaly(over: Partial<Anomaly> = {}): Anomaly {
  return {
    kind: 'duplicate',
    closureId: '665f1c2e9b1d4a0012ab3401',
    placeId: PLACE,
    day: '2026-11-10',
    date: '2026-11-10T20:03:00.000Z',
    storedAmountCents: 12200,
    countedCents: 0,
    excluded: true,
    duplicateOf: '665f1c2e9b1d4a0012ab3499',
    ...over,
  };
}

function render(anomalies: Anomaly[], count = anomalies.length) {
  TestBed.configureTestingModule({});
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  const fixture = TestBed.createComponent(AnomaliesPanel);
  fixture.componentRef.setInput('anomalies', anomalies);
  fixture.componentRef.setInput('count', count);
  fixture.componentRef.setInput('places', [place({ placeId: PLACE, name: 'Bar Centro' }), place({ placeId: null, name: null }), place({ placeId: UNNAMED, name: null })]);
  fixture.componentRef.setInput('currency', 'EUR');
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return { fixture, root };
}

afterEach(() => vi.restoreAllMocks());

describe('AnomaliesPanel', () => {
  it('says there is nothing to check', () => {
    const { root } = render([]);
    expect(root.querySelector('h2')?.textContent).toBe('RECEIPTS_INVOICES.ANOMALIES.TITLE {"count":0}');
    expect(root.textContent).toContain('RECEIPTS_INVOICES.ANOMALIES.NONE');
    expect(root.querySelector('table')).toBeNull();
  });

  it('lists a closure left out of the totals with what it stored and what it counts for', () => {
    const { root } = render([anomaly()]);
    expect(root.querySelector('section')?.getAttribute('aria-labelledby')).toBe(root.querySelector('h2')?.id);
    const cells = [...root.querySelectorAll('tbody tr th, tbody tr td')];
    expect(plain(cells[1].textContent)).toBe('Bar Centro');
    expect(plain(cells[2].textContent)).toContain('RECEIPTS_INVOICES.ANOMALY.DUPLICATE.TITLE');
    expect(plain(cells[2].textContent)).toContain('RECEIPTS_INVOICES.ANOMALY.DUPLICATE.TEXT');
    expect(plain(cells[2].textContent)).toContain('RECEIPTS_INVOICES.ANOMALIES.REPEATS {"id":"…ab3499"}');
    expect(plain(cells[3].textContent)).toContain('122,00');
    expect(plain(cells[4].textContent)).toContain('0,00');
    expect(plain(cells[5].textContent)).toBe('RECEIPTS_INVOICES.ANOMALIES.EXCLUDED');
    expect(root.querySelector('table')?.querySelectorAll('thead th[scope="col"]')).toHaveLength(6);
    expect(root.querySelector('.notice')).toBeNull();
  });

  it('shows a corrected closure as counted, the short id of an unknown place and a dash for a missing amount', () => {
    const { root } = render([anomaly({ kind: 'totalsFromDetails', excluded: false, countedCents: 5000, placeId: OTHER, storedAmountCents: null, duplicateOf: null })]);
    const cells = [...root.querySelectorAll('tbody tr th, tbody tr td')];
    expect(plain(cells[1].textContent)).toBe('…ab34b4');
    expect(plain(cells[2].textContent)).toContain('RECEIPTS_INVOICES.ANOMALY.TOTALS_FROM_DETAILS.TITLE');
    expect(plain(cells[2].textContent)).not.toContain('REPEATS');
    expect(plain(cells[3].textContent)).toBe('—');
    expect(plain(cells[4].textContent)).toContain('50,00');
    expect(plain(cells[5].textContent)).toBe('RECEIPTS_INVOICES.ANOMALIES.COUNTED_STATE');
  });

  it('says when the list is cut and the count is more', () => {
    const { root } = render([anomaly(), anomaly({ closureId: '665f1c2e9b1d4a0012ab3402', kind: 'noReceipts', excluded: false })], 350);
    expect(root.querySelector('h2')?.textContent).toBe('RECEIPTS_INVOICES.ANOMALIES.TITLE {"count":350}');
    expect(root.querySelector('.notice[role="note"]')?.textContent).toContain('RECEIPTS_INVOICES.ANOMALIES.CUT {"shown":2,"count":350}');
    expect(root.querySelectorAll('tbody tr')).toHaveLength(2);
  });
});
