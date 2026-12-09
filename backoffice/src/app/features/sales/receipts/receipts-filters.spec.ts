import { TestBed } from '@angular/core/testing';
import { findControl } from '../../../../testing/forms';
import { I18nService } from '../../../core/i18n/i18n.service';
import { SelectOption } from '../../../shared/ui/select/select';
import { FilterValues } from '../../documents/documents-query';
import { ReceiptFilterChange, ReceiptsFilters } from './receipts-filters';
import { ReceiptKind } from './receipts-query';

interface Inputs {
  kind?: ReceiptKind;
  values?: FilterValues;
  from?: string | null;
  to?: string | null;
  periodError?: string | null;
  amountError?: string | null;
  companies?: SelectOption[] | null;
  places?: SelectOption[];
  operators?: SelectOption[] | null;
}

function render(inputs: Inputs = {}) {
  TestBed.configureTestingModule({});
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture = TestBed.createComponent(ReceiptsFilters);
  const set = fixture.componentRef.setInput.bind(fixture.componentRef);
  set('kind', inputs.kind ?? 'receipt');
  set('values', inputs.values ?? {});
  set('from', inputs.from ?? null);
  set('to', inputs.to ?? null);
  set('periodError', inputs.periodError ?? null);
  set('amountError', inputs.amountError ?? null);
  set('companyOptions', inputs.companies ?? null);
  set('placeOptions', inputs.places ?? []);
  set('operatorOptions', inputs.operators ?? null);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const changes: ReceiptFilterChange[] = [];
  fixture.componentInstance.change.subscribe((change) => changes.push(change));
  const control = (label: string) => findControl(fixture, label);
  const has = (label: string) => [...root.querySelectorAll('label')].some((l) => l.textContent?.trim() === label);
  const type = (label: string, text: string) => {
    const input = control(label);
    input.value = text;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const choose = (label: string, value: string) => {
    const select = control(label) as HTMLSelectElement;
    select.value = value;
    select.dispatchEvent(new Event('change'));
  };
  return { fixture, root, changes, control, has, type, choose };
}

describe('ReceiptsFilters', () => {
  afterEach(() => vi.useRealTimers());

  it('is a search form with the filters of the receipts, without the room, the company and the operator', () => {
    const { root, has } = render();
    expect(root.querySelector('form')?.getAttribute('role')).toBe('search');
    for (const label of ['DOCUMENTS.FILTER.FROM', 'DOCUMENTS.FILTER.TO', 'DOCUMENTS.FILTER.PLACE', 'SALES.RECEIPTS.FILTER.PAYMENT', 'SALES.RECEIPTS.FILTER.REPORT_NUMBER', 'SALES.RECEIPTS.FILTER.RECEIPT_NUMBER', 'DOCUMENTS.FILTER.TOTAL_MIN', 'DOCUMENTS.FILTER.TOTAL_MAX', 'SALES.RECEIPTS.FILTER.TABLE', 'SALES.RECEIPTS.FILTER.INVOICED', 'SALES.RECEIPTS.FILTER.INVOICEABLE']) {
      expect(has(label)).toBe(true);
    }
    for (const label of ['SALES.RECEIPTS.FILTER.ROOM', 'DOCUMENTS.FILTER.COMPANY', 'SALES.RECEIPTS.FILTER.OPERATOR']) {
      expect(has(label)).toBe(false);
    }
  });

  it('does not submit the page', () => {
    const { root } = render();
    const event = new Event('submit', { cancelable: true });
    root.querySelector('form')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('has the room only for the charges', () => {
    expect(render({ kind: 'charge' }).has('SALES.RECEIPTS.FILTER.ROOM')).toBe(true);
  });

  it('shows the days of the period and the messages about the period and the amounts', () => {
    const { control, root } = render({ from: '2026-11-05', to: '2026-12-04', periodError: 'Periodo non valido', amountError: 'Importi invertiti' });
    expect(control('DOCUMENTS.FILTER.FROM').value).toBe('2026-11-05');
    expect(control('DOCUMENTS.FILTER.TO').value).toBe('2026-12-04');
    expect(root.textContent).toContain('Periodo non valido');
    expect(root.textContent).toContain('Importi invertiti');
  });

  it('shows empty dates without a period', () => {
    expect(render().control('DOCUMENTS.FILTER.FROM').value).toBe('');
  });

  it('applies a date at once, and removing it removes the filter', () => {
    const { type, changes } = render({ from: '2026-11-05' });
    type('DOCUMENTS.FILTER.FROM', '2026-10-01');
    type('DOCUMENTS.FILTER.TO', '2026-10-31');
    type('DOCUMENTS.FILTER.FROM', '');
    expect(changes).toEqual([{ from: '2026-10-01' }, { to: '2026-10-31' }, { from: null }]);
  });

  describe('texts', () => {
    it('shows the values in force', () => {
      const { control } = render({ kind: 'charge', values: { reportNumber: '3', receiptNumber: '9', totalMin: '5', totalMax: '9', table: 'T1', room: '101' } });
      expect(control('SALES.RECEIPTS.FILTER.REPORT_NUMBER').value).toBe('3');
      expect(control('SALES.RECEIPTS.FILTER.RECEIPT_NUMBER').value).toBe('9');
      expect(control('DOCUMENTS.FILTER.TOTAL_MIN').value).toBe('5');
      expect(control('DOCUMENTS.FILTER.TOTAL_MAX').value).toBe('9');
      expect(control('SALES.RECEIPTS.FILTER.TABLE').value).toBe('T1');
      expect(control('SALES.RECEIPTS.FILTER.ROOM').value).toBe('101');
    });

    it('applies a text a moment after the last key, trimmed, and only the last one', () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { type, changes, control } = render();
      type('SALES.RECEIPTS.FILTER.TABLE', 'T');
      vi.advanceTimersByTime(200);
      type('SALES.RECEIPTS.FILTER.TABLE', ' T12 ');
      expect(control('SALES.RECEIPTS.FILTER.TABLE').value).toBe(' T12 ');
      vi.advanceTimersByTime(299);
      expect(changes).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(changes).toEqual([{ table: 'T12' }]);
    });

    it('removes the filter when the text is emptied', () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { type, changes } = render({ values: { reportNumber: '12' } });
      type('SALES.RECEIPTS.FILTER.REPORT_NUMBER', '   ');
      vi.advanceTimersByTime(300);
      expect(changes).toEqual([{ reportNumber: null }]);
    });

    it('applies the other texts the same way', () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { type, changes } = render({ kind: 'charge' });
      for (const [label, text] of [
        ['SALES.RECEIPTS.FILTER.RECEIPT_NUMBER', '4'],
        ['DOCUMENTS.FILTER.TOTAL_MIN', '10'],
        ['DOCUMENTS.FILTER.TOTAL_MAX', '20.5'],
        ['SALES.RECEIPTS.FILTER.ROOM', '204'],
      ]) {
        type(label, text);
        vi.advanceTimersByTime(300);
      }
      expect(changes).toEqual([{ receiptNumber: '4' }, { totalMin: '10' }, { totalMax: '20.5' }, { room: '204' }]);
    });

    it('starts again from the values when they change', () => {
      const { fixture, control, type } = render({ values: { table: 'a' } });
      type('SALES.RECEIPTS.FILTER.TABLE', 'abc');
      fixture.componentRef.setInput('values', { table: 'z' });
      fixture.detectChanges();
      expect(control('SALES.RECEIPTS.FILTER.TABLE').value).toBe('z');
    });
  });

  describe('choices', () => {
    it('lists the companies for who may read them and applies the choice at once', () => {
      const { control, choose, changes } = render({ companies: [{ value: 'c1', label: 'Azienda Uno' }], values: { companyId: 'c1' } });
      const select = control('DOCUMENTS.FILTER.COMPANY') as HTMLSelectElement;
      expect([...select.options].map((option) => option.text.trim())).toEqual(['DOCUMENTS.FILTER.ALL_COMPANIES', 'Azienda Uno']);
      expect(select.value).toBe('c1');
      choose('DOCUMENTS.FILTER.COMPANY', '');
      expect(changes).toEqual([{ companyId: null }]);
    });

    it('lists the places', () => {
      const { control, choose, changes } = render({ places: [{ value: 'p1', label: 'Bar' }] });
      expect([...(control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement).options].map((option) => option.text.trim())).toEqual(['DOCUMENTS.FILTER.ALL_PLACES', 'Bar']);
      choose('DOCUMENTS.FILTER.PLACE', 'p1');
      expect(changes).toEqual([{ placeId: 'p1' }]);
    });

    it('lists the operators for who may read the users', () => {
      const { control, choose, changes } = render({ operators: [{ value: 'u1', label: 'Rossi Mario' }], values: { userId: 'u1' } });
      const select = control('SALES.RECEIPTS.FILTER.OPERATOR') as HTMLSelectElement;
      expect([...select.options].map((option) => option.text.trim())).toEqual(['SALES.RECEIPTS.FILTER.ALL_OPERATORS', 'Rossi Mario']);
      expect(select.value).toBe('u1');
      choose('SALES.RECEIPTS.FILTER.OPERATOR', '');
      expect(changes).toEqual([{ userId: null }]);
    });

    it('offers the five ways of payment', () => {
      const { control, choose, changes } = render();
      const select = control('SALES.RECEIPTS.FILTER.PAYMENT') as HTMLSelectElement;
      expect([...select.options].map((option) => option.value)).toEqual(['', 'cash', 'electronic', 'cheque', 'tickets', 'prepaid']);
      expect(select.options[1].text.trim()).toBe('SALES.RECEIPTS.PAYMENT.CASH');
      choose('SALES.RECEIPTS.FILTER.PAYMENT', 'tickets');
      expect(changes).toEqual([{ payment: 'tickets' }]);
    });

    it('toggles invoiced and invoiceable: checking applies them, unchecking removes them', () => {
      const { control, changes, fixture } = render({ values: { invoiced: 'true' } });
      const invoiced = control('SALES.RECEIPTS.FILTER.INVOICED') as HTMLInputElement;
      expect(invoiced.checked).toBe(true);
      expect((control('SALES.RECEIPTS.FILTER.INVOICEABLE') as HTMLInputElement).checked).toBe(false);
      invoiced.checked = false;
      invoiced.dispatchEvent(new Event('change'));
      const invoiceable = control('SALES.RECEIPTS.FILTER.INVOICEABLE') as HTMLInputElement;
      invoiceable.checked = true;
      invoiceable.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      expect(changes).toEqual([{ invoiced: null }, { invoiceable: 'true' }]);
    });
  });
});
