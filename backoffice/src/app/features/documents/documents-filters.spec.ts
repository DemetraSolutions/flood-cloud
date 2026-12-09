import { TestBed } from '@angular/core/testing';
import { settle } from '../../../testing/api';
import { findControl } from '../../../testing/forms';
import { I18nService } from '../../core/i18n/i18n.service';
import { SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { SelectOption } from '../../shared/ui/select/select';
import { DocumentsFilters, FilterChange } from './documents-filters';
import { FilterValues } from './documents-query';
import { kindOfType } from './documents.types';

interface Inputs {
  type?: string;
  values?: FilterValues;
  from?: string | null;
  to?: string | null;
  periodError?: string | null;
  companies?: SelectOption[] | null;
  places?: SelectOption[];
  search?: ((text: string) => Promise<readonly SearchOption[]>) | null;
  contactName?: string | null;
}

function render(inputs: Inputs = {}) {
  TestBed.configureTestingModule({});
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture = TestBed.createComponent(DocumentsFilters);
  const set = fixture.componentRef.setInput.bind(fixture.componentRef);
  set('kind', kindOfType(inputs.type ?? 'invoice')!);
  set('values', inputs.values ?? {});
  set('from', inputs.from ?? null);
  set('to', inputs.to ?? null);
  set('periodError', inputs.periodError ?? null);
  set('companyOptions', inputs.companies ?? null);
  set('placeOptions', inputs.places ?? []);
  set('search', inputs.search ?? null);
  set('contactName', inputs.contactName ?? null);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const changes: FilterChange[] = [];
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

describe('DocumentsFilters', () => {
  afterEach(() => vi.useRealTimers());

  it('is a search form with the filters every type has', () => {
    const { root, has } = render({ type: 'order' });
    expect(root.querySelector('form')?.getAttribute('role')).toBe('search');
    for (const label of ['SEARCH', 'FROM', 'TO', 'PLACE', 'PREFIX_SUFFIX', 'NUMBER', 'TOTAL_MIN', 'TOTAL_MAX']) {
      expect(has(`DOCUMENTS.FILTER.${label}`)).toBe(true);
    }
    for (const label of ['DOCUMENT_TYPE', 'SEND_STATUS', 'INVOICED', 'ORDER_STATUS', 'HAS_CREDIT_NOTE', 'COMPANY', 'CUSTOMER']) {
      expect(has(`DOCUMENTS.FILTER.${label}`)).toBe(false);
    }
  });

  it('does not submit the page', () => {
    const { root } = render();
    const event = new Event('submit', { cancelable: true });
    root.querySelector('form')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it.each([
    ['invoice', ['DOCUMENT_TYPE', 'SEND_STATUS', 'HAS_CREDIT_NOTE']],
    ['credit-note', ['SEND_STATUS']],
    ['delivery', ['INVOICED']],
    ['customer-order', ['ORDER_STATUS']],
    ['passive-invoice', ['DOCUMENT_TYPE']],
  ])('shows the filters of the type %s', (type, labels) => {
    const { has } = render({ type });
    const all = ['DOCUMENT_TYPE', 'SEND_STATUS', 'INVOICED', 'ORDER_STATUS', 'HAS_CREDIT_NOTE'];
    for (const label of all) {
      expect(has(`DOCUMENTS.FILTER.${label}`)).toBe(labels.includes(label));
    }
  });

  it('shows the days of the period and the message about it', () => {
    const { control, root } = render({ from: '2026-11-05', to: '2026-12-04', periodError: 'Periodo non valido' });
    expect(control('DOCUMENTS.FILTER.FROM').value).toBe('2026-11-05');
    expect(control('DOCUMENTS.FILTER.TO').value).toBe('2026-12-04');
    expect(root.textContent).toContain('Periodo non valido');
  });

  it('shows empty dates without a period', () => {
    const { control } = render();
    expect(control('DOCUMENTS.FILTER.FROM').value).toBe('');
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
      const { control } = render({ values: { q: 'rossi', prefixSuffix: 'A', number: '12', totalMin: '5', totalMax: '9' } });
      expect(control('DOCUMENTS.FILTER.SEARCH').value).toBe('rossi');
      expect(control('DOCUMENTS.FILTER.PREFIX_SUFFIX').value).toBe('A');
      expect(control('DOCUMENTS.FILTER.NUMBER').value).toBe('12');
      expect(control('DOCUMENTS.FILTER.TOTAL_MIN').value).toBe('5');
      expect(control('DOCUMENTS.FILTER.TOTAL_MAX').value).toBe('9');
    });

    it('applies the text a moment after the last key, trimmed, and only the last one', () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { type, changes, control } = render();
      type('DOCUMENTS.FILTER.SEARCH', 'ro');
      vi.advanceTimersByTime(200);
      type('DOCUMENTS.FILTER.SEARCH', ' rossi ');
      expect(control('DOCUMENTS.FILTER.SEARCH').value).toBe(' rossi ');
      vi.advanceTimersByTime(299);
      expect(changes).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(changes).toEqual([{ q: 'rossi' }]);
    });

    it('removes the filter when the text is emptied', () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { type, changes } = render({ values: { number: '12' } });
      type('DOCUMENTS.FILTER.NUMBER', '   ');
      vi.advanceTimersByTime(300);
      expect(changes).toEqual([{ number: null }]);
    });

    it('applies the other texts the same way', () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { type, changes } = render();
      for (const [label, text] of [
        ['PREFIX_SUFFIX', 'FT'],
        ['TOTAL_MIN', '10'],
        ['TOTAL_MAX', '20.5'],
      ]) {
        type(`DOCUMENTS.FILTER.${label}`, text);
        vi.advanceTimersByTime(300);
      }
      expect(changes).toEqual([{ prefixSuffix: 'FT' }, { totalMin: '10' }, { totalMax: '20.5' }]);
    });

    it('starts again from the values when they change', () => {
      const { fixture, control, type } = render({ values: { q: 'a' } });
      type('DOCUMENTS.FILTER.SEARCH', 'abc');
      fixture.componentRef.setInput('values', { q: 'z' });
      fixture.detectChanges();
      expect(control('DOCUMENTS.FILTER.SEARCH').value).toBe('z');
    });
  });

  describe('choices', () => {
    it('lists the companies for who may read them and applies the choice at once', () => {
      const { control, choose, changes } = render({
        companies: [{ value: 'c1', label: 'Azienda Uno' }],
        values: { companyId: 'c1' },
      });
      const select = control('DOCUMENTS.FILTER.COMPANY') as HTMLSelectElement;
      expect([...select.options].map((option) => option.text.trim())).toEqual(['DOCUMENTS.FILTER.ALL_COMPANIES', 'Azienda Uno']);
      expect(select.value).toBe('c1');
      choose('DOCUMENTS.FILTER.COMPANY', '');
      expect(changes).toEqual([{ companyId: null }]);
    });

    it('lists the places', () => {
      const { control, choose, changes } = render({ places: [{ value: 'p1', label: 'Bar' }] });
      expect(([...(control('DOCUMENTS.FILTER.PLACE') as HTMLSelectElement).options]).map((option) => option.text.trim())).toEqual(['DOCUMENTS.FILTER.ALL_PLACES', 'Bar']);
      choose('DOCUMENTS.FILTER.PLACE', 'p1');
      expect(changes).toEqual([{ placeId: 'p1' }]);
    });

    it('offers the electronic types, the states of sending, invoiced or not and the states of an order', () => {
      const invoice = render({ type: 'invoice', values: { documentType: 'TD04', sendStatus: 'sent' } });
      const types = invoice.control('DOCUMENTS.FILTER.DOCUMENT_TYPE') as HTMLSelectElement;
      expect(types.options).toHaveLength(24);
      expect(types.value).toBe('TD04');
      const statuses = invoice.control('DOCUMENTS.FILTER.SEND_STATUS') as HTMLSelectElement;
      expect([...statuses.options].map((option) => option.text.trim())).toContain('DOCUMENTS.SEND_STATUS.TAKINGCHARGE');
      invoice.choose('DOCUMENTS.FILTER.DOCUMENT_TYPE', 'TD01');
      invoice.choose('DOCUMENTS.FILTER.SEND_STATUS', 'rejected');
      expect(invoice.changes).toEqual([{ documentType: 'TD01' }, { sendStatus: 'rejected' }]);
    });

    it('offers invoiced and not invoiced', () => {
      const { control, choose, changes } = render({ type: 'delivery' });
      expect([...(control('DOCUMENTS.FILTER.INVOICED') as HTMLSelectElement).options].map((option) => option.value)).toEqual(['', 'true', 'false']);
      choose('DOCUMENTS.FILTER.INVOICED', 'false');
      expect(changes).toEqual([{ invoiced: 'false' }]);
    });

    it('offers the twelve states of an order', () => {
      const { control, choose, changes } = render({ type: 'customer-order' });
      const select = control('DOCUMENTS.FILTER.ORDER_STATUS') as HTMLSelectElement;
      expect(select.options).toHaveLength(13);
      expect(select.options[3].text.trim()).toBe('DOCUMENTS.INDICATOR.ORDER_STATUS {"status":3}');
      choose('DOCUMENTS.FILTER.ORDER_STATUS', '3');
      expect(changes).toEqual([{ orderStatus: '3' }]);
    });

    it('toggles the credit notes: checking applies it, unchecking removes it', () => {
      const { control, changes, fixture } = render({ values: { hasCreditNote: 'true' } });
      const box = control('DOCUMENTS.FILTER.HAS_CREDIT_NOTE') as HTMLInputElement;
      expect(box.checked).toBe(true);
      box.checked = false;
      box.dispatchEvent(new Event('change'));
      box.checked = true;
      box.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      expect(changes).toEqual([{ hasCreditNote: null }, { hasCreditNote: 'true' }]);
    });
  });

  describe('contact', () => {
    const search = () => Promise.resolve<SearchOption[]>([{ value: 'k1', label: 'Mario Rossi' }]);

    it('is not offered to who cannot search the contacts', () => {
      expect(render().root.querySelector('fc-search-combobox')).toBeNull();
    });

    it.each([
      ['invoice', 'DOCUMENTS.FILTER.CUSTOMER'],
      ['order', 'DOCUMENTS.FILTER.SUPPLIER'],
    ])('is labelled as customer or supplier by the type %s', (type, label) => {
      expect(render({ search, type }).has(label)).toBe(true);
    });

    it('shows the name of the contact chosen and lets the user pick or clear it', async () => {
      const { root, fixture, changes } = render({ search, values: { contactId: 'k1' }, contactName: 'Mario Rossi' });
      const input = root.querySelector<HTMLInputElement>('input[role="combobox"]')!;
      expect(input.value).toBe('Mario Rossi');
      input.click();
      await settle();
      fixture.detectChanges();
      root.querySelector<HTMLElement>('li[role="option"]')!.click();
      root.querySelector<HTMLButtonElement>('fc-search-combobox button')!.click();
      expect(changes).toEqual([{ contactId: 'k1' }, { contactId: null }]);
    });
  });
});
