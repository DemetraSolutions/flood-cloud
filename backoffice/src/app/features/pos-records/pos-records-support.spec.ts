import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { API, backend, provideApiTesting, settle } from '../../../testing/api';
import { cashDeskText, groupCurrency, durationText, nameOf, operatorText } from './pos-records-support';

describe('pos records support', () => {
  it('writes a duration, or a dash while open', () => {
    TestBed.configureTestingModule({});
    const i18n = TestBed.inject(I18nService);
    vi.spyOn(i18n, 't').mockImplementation((key, params) => `${key} ${JSON.stringify(params)}`);
    expect(durationText(i18n, 135)).toBe('POS.DURATION {"hours":2,"minutes":15}');
    expect(durationText(i18n, null)).toBe('—');
  });

  it('names the operator, with the short id when the user is gone', () => {
    expect(operatorText(null)).toBe('—');
    expect(operatorText({ id: '665f1c2e9b1d4a0012ab34a1', name: 'Mario' })).toBe('Mario');
    expect(operatorText({ id: '665f1c2e9b1d4a0012ab34a1', name: null })).toBe('…ab34a1');
  });

  it('names the cash desk by name, then serial number', () => {
    expect(cashDeskText(null)).toBe('—');
    expect(cashDeskText({ id: null, name: 'Cassa 1', serialNumber: 'S', driver: null })).toBe('Cassa 1');
    expect(cashDeskText({ id: null, name: null, serialNumber: 'S', driver: null })).toBe('S');
  });

  it('names a company or a store', () => {
    const names = { companies: { c1: 'Azienda' }, places: {} };
    expect(nameOf(null, 'places', 'p1')).toBe('—');
    expect(nameOf(names, 'places', null)).toBe('—');
    expect(nameOf(names, 'companies', 'c1')).toBe('Azienda');
    expect(nameOf(names, 'places', '665f1c2e9b1d4a0012ab34a1')).toBe('…ab34a1');
  });

  it.each([
    [[{ code: 'USD' }], 'USD'],
    [[], 'EUR'],
  ])('reads the currency of the group (%j -> %s)', async (data, expected) => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    const currency = TestBed.runInInjectionContext(() => groupCurrency(() => 'g1'));
    expect(currency()).toBe('EUR');
    TestBed.tick();
    await settle();
    backend().expectOne(`${API}/v1/groups/g1/lookup/currencies`).flush({ data });
    await settle();
    expect(currency()).toBe(expected);
    backend().verify();
  });
});
