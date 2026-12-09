import { TestBed } from '@angular/core/testing';
import { findControl } from '../../../testing/forms';
import { I18nService } from '../../core/i18n/i18n.service';
import { SelectOption } from '../../shared/ui/select/select';
import { FilterValues } from '../documents/documents-query';
import { PosFilterChange, PosFilters } from './pos-filters';
import { PosFilterName } from './pos-records-query';

interface Inputs {
  names?: PosFilterName[];
  values?: FilterValues;
  companies?: SelectOption[] | null;
  operators?: SelectOption[] | null;
}

function render(inputs: Inputs = {}) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({});
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  const fixture = TestBed.createComponent(PosFilters);
  const set = fixture.componentRef.setInput.bind(fixture.componentRef);
  set('names', inputs.names ?? ['companyId', 'placeId', 'from', 'to']);
  set('values', inputs.values ?? {});
  set('companyOptions', inputs.companies ?? null);
  set('operatorOptions', inputs.operators ?? null);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const changes: PosFilterChange[] = [];
  fixture.componentInstance.change.subscribe((change) => changes.push(change));
  const has = (label: string) => [...root.querySelectorAll('label')].some((l) => l.textContent?.trim() === label);
  return { fixture, root, changes, has };
}

describe('PosFilters', () => {
  afterEach(() => vi.useRealTimers());

  it('shows the period, the store and, when allowed, the company', () => {
    const { has } = render({ companies: [{ value: 'c', label: 'C' }] });
    for (const label of ['DOCUMENTS.FILTER.FROM', 'DOCUMENTS.FILTER.TO', 'DOCUMENTS.FILTER.PLACE', 'DOCUMENTS.FILTER.COMPANY']) {
      expect(has(label)).toBe(true);
    }
    for (const label of ['SALES.RECEIPTS.FILTER.OPERATOR', 'POS.FILTER.STATE', 'POS.FILTER.SUPPLIER']) {
      expect(has(label)).toBe(false);
    }
    expect(render().has('DOCUMENTS.FILTER.COMPANY')).toBe(false);
  });

  it('does not submit the page', () => {
    const { root } = render();
    const event = new Event('submit', { cancelable: true });
    root.querySelector('form')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('applies a choice at once and removes it when emptied', () => {
    const { fixture, changes } = render({ values: { placeId: 'p1' } });
    const select = findControl(fixture, 'DOCUMENTS.FILTER.PLACE') as HTMLSelectElement;
    select.value = '';
    select.dispatchEvent(new Event('change'));
    const from = findControl(fixture, 'DOCUMENTS.FILTER.FROM');
    from.value = '2026-11-01';
    from.dispatchEvent(new Event('input'));
    const to = findControl(fixture, 'DOCUMENTS.FILTER.TO');
    to.value = '2026-11-30';
    to.dispatchEvent(new Event('input'));
    expect(changes).toEqual([{ placeId: null }, { from: '2026-11-01' }, { to: '2026-11-30' }]);
  });

  it('applies the company and the operator', () => {
    const { fixture, changes } = render({ names: ['companyId', 'userId'], companies: [{ value: 'c1', label: 'C' }], operators: [{ value: 'u1', label: 'U' }] });
    for (const [label, value] of [['DOCUMENTS.FILTER.COMPANY', 'c1'], ['SALES.RECEIPTS.FILTER.OPERATOR', 'u1']]) {
      const select = findControl(fixture, label) as HTMLSelectElement;
      select.value = value;
      select.dispatchEvent(new Event('change'));
    }
    expect(changes).toEqual([{ companyId: 'c1' }, { userId: 'u1' }]);
  });

  it('offers the operator only when the page has it and the user may read the users', () => {
    expect(render({ names: ['userId'], operators: null }).has('SALES.RECEIPTS.FILTER.OPERATOR')).toBe(false);
    expect(render({ names: ['userId'], operators: [{ value: 'u', label: 'U' }] }).has('SALES.RECEIPTS.FILTER.OPERATOR')).toBe(true);
  });

  it.each([
    ['closed', ['POS.FILTER.CLOSED', 'POS.FILTER.OPEN']],
    ['open', ['POS.FILTER.OPEN', 'POS.FILTER.CLOSED']],
  ] as const)('offers the state of a shift for %s with the meaning of its value', (name, labels) => {
    const { fixture, changes } = render({ names: [name], values: { [name]: 'true' } });
    const select = findControl(fixture, 'POS.FILTER.STATE') as HTMLSelectElement;
    expect([...select.options].slice(1).map((o) => o.textContent?.trim())).toEqual(labels);
    expect(select.value).toBe('true');
    select.value = 'false';
    select.dispatchEvent(new Event('change'));
    expect(changes).toEqual([{ [name]: 'false' }]);
  });

  it('applies the supplier a moment after the last key, trimmed, and removes it when cleared', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { fixture, changes } = render({ names: ['supplierId'], values: { supplierId: 'OLD' } });
    const field = findControl(fixture, 'POS.FILTER.SUPPLIER');
    expect(field.value).toBe('OLD');
    field.value = ' ABC ';
    field.dispatchEvent(new Event('input'));
    expect(changes).toEqual([]);
    vi.runAllTimers();
    field.value = '';
    field.dispatchEvent(new Event('input'));
    vi.runAllTimers();
    expect(changes).toEqual([{ supplierId: 'ABC' }, { supplierId: null }]);
  });
});
