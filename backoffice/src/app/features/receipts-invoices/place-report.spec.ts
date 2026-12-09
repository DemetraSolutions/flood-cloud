import { TestBed } from '@angular/core/testing';
import { block, day, place, sampleDay } from '../../../testing/receipts-invoices';
import { I18nService } from '../../core/i18n/i18n.service';
import { PlaceReportTable } from './place-report';
import { PlaceReport } from './receipts-invoices.types';

const plain = (text: string | null | undefined) => (text ?? '').replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim();

function render(value: PlaceReport) {
  TestBed.configureTestingModule({});
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  const fixture = TestBed.createComponent(PlaceReportTable);
  fixture.componentRef.setInput('place', value);
  fixture.componentRef.setInput('currency', 'EUR');
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return { fixture, root, tables: [...root.querySelectorAll('table')] };
}

afterEach(() => vi.restoreAllMocks());

describe('PlaceReportTable', () => {
  it('shows the day table with a caption, scoped headers and numeric alignment', () => {
    const { root, tables } = render(place({ days: [sampleDay('2026-11-10'), sampleDay('2026-11-11')] }));
    expect(root.querySelector('h3')?.textContent).toBe('Bar Centro');
    expect(root.querySelector('section')?.getAttribute('aria-labelledby')).toBe(root.querySelector('h3')?.id);
    const table = tables[0];
    expect(plain(table.querySelector('caption')?.textContent)).toBe('RECEIPTS_INVOICES.TABLE_CAPTION {"place":"Bar Centro"}');
    expect(root.querySelector('.scroll')?.getAttribute('role')).toBe('region');
    expect(root.querySelector('.scroll')?.getAttribute('tabindex')).toBe('0');
    const headerRows = [...table.querySelectorAll('thead tr')];
    expect(headerRows).toHaveLength(2);
    expect(headerRows[0].querySelector('th')?.getAttribute('rowspan')).toBe('2');
    const groups = [...headerRows[0].querySelectorAll('th[scope="colgroup"]')];
    expect(groups.map((group) => group.getAttribute('colspan'))).toEqual(['5', '2', '2', '11', '1']);
    const subheaders = [...headerRows[1].querySelectorAll('th')];
    expect(subheaders.every((th) => th.getAttribute('scope') === 'col')).toBe(true);
    expect(subheaders.length).toBe(5 + 2 + 2 + 11 + 1);
    const body = [...table.querySelectorAll('tbody tr')];
    expect(body).toHaveLength(2);
    expect(body[0].querySelector('th')?.getAttribute('scope')).toBe('row');
    expect(body[0].querySelectorAll('td')).toHaveLength(subheaders.length);
    expect([...body[0].querySelectorAll('td')].every((td) => td.getAttribute('data-align') === 'end')).toBe(true);
    expect(plain(body[0].querySelectorAll('td')[3].textContent)).toContain('109,80');
    expect(plain(body[0].querySelectorAll('td')[9].textContent)).toContain('RECEIPTS_INVOICES.DOCUMENTS_COUNT {"count":1}');
    const foot = table.querySelector('tfoot tr') as HTMLElement;
    expect(plain(foot.querySelector('th')?.textContent)).toBe('RECEIPTS_INVOICES.TOTAL');
    expect(foot.querySelector('th')?.getAttribute('scope')).toBe('row');
    expect(plain(foot.querySelectorAll('td')[3].textContent)).toContain('109,80');
    expect(plain(foot.querySelectorAll('td')[subheaders.length - 1].textContent)).toContain('149,80');
  });

  it('builds the VAT columns from the data, with N6 and N7 apart', () => {
    const rate = (value: number) => ({ rate: value, nature: null, taxableCents: 100, taxCents: 10 });
    const days = [
      day('2026-11-01', { rt: { netCents: 100, vat: [rate(22), { rate: null, nature: 'N6', taxableCents: 50, taxCents: 0 }] } }),
      day('2026-11-02', { rt: { netCents: 100, vat: [rate(10), { rate: null, nature: 'N7', taxableCents: 50, taxCents: 0 }] } }),
    ];
    const { tables } = render(place({ days, totals: block({ rt: { vat: [rate(22), rate(10), { rate: null, nature: 'N6', taxableCents: 50, taxCents: 0 }, { rate: null, nature: 'N7', taxableCents: 50, taxCents: 0 }] } }) }));
    const headers = [...tables[0].querySelectorAll('thead tr:nth-child(2) th')].map((th) => plain(th.textContent));
    expect(headers).toContain('RECEIPTS_INVOICES.COL.TAXABLE {"rate":"22%"}');
    expect(headers).toContain('RECEIPTS_INVOICES.COL.TAX {"rate":"10%"}');
    expect(headers).toContain('RECEIPTS_INVOICES.COL.TAXABLE {"rate":"N6"}');
    expect(headers).toContain('RECEIPTS_INVOICES.COL.TAXABLE {"rate":"N7"}');
    expect(tables[0].querySelector('thead th[scope="colgroup"]:nth-child(3)')?.getAttribute('colspan')).toBe('8');
  });

  it('leaves out the VAT group when no day has any VAT', () => {
    const { tables } = render(place({ days: [day('2026-11-01', { rt: { netCents: 100 } })], totals: block({ rt: { netCents: 100 } }) }));
    expect([...tables[0].querySelectorAll('th[scope="colgroup"]')].map((th) => th.getAttribute('colspan'))).toEqual(['5', '2', '11', '1']);
  });

  it('marks a rebuilt day with its explanation and a legend', () => {
    const { root } = render(place({ days: [day('2026-11-01', { rt: { netCents: 100, rebuilt: true } }), day('2026-11-02')] }));
    const markers = root.querySelectorAll('.rebuilt');
    expect(markers).toHaveLength(1);
    expect(markers[0].getAttribute('title')).toBe('RECEIPTS_INVOICES.REBUILT_HINT');
    expect(plain(markers[0].textContent)).toBe('RECEIPTS_INVOICES.REBUILT');
    expect(root.querySelector('.legend[role="note"]')?.textContent).toContain('RECEIPTS_INVOICES.REBUILT_LEGEND');
  });

  it('shows neither marker nor legend when nothing was rebuilt', () => {
    const { root } = render(place());
    expect(root.querySelector('.rebuilt')).toBeNull();
    expect(root.querySelector('.legend')).toBeNull();
    expect(root.querySelectorAll('table')).toHaveLength(1);
  });

  it('names the row of the invoices without a place and a place without a name', () => {
    expect(render(place({ placeId: null, name: null })).root.querySelector('h3')?.textContent).toBe('RECEIPTS_INVOICES.NO_PLACE');
    TestBed.resetTestingModule();
    const unnamed = render(place({ name: null }));
    expect(unnamed.root.querySelector('h3')?.textContent).toBe('RECEIPTS_INVOICES.UNNAMED_PLACE');
  });

  it('lists the numbers each sectional used and judges them', () => {
    const { tables } = render(
      place({
        numbering: [
          { sectional: 'A', credit: false, first: 1, last: 5, count: 5 },
          { sectional: null, credit: true, first: 1, last: 3, count: 4 },
          { sectional: 'B', credit: false, first: 10, last: 20, count: 9 },
        ],
      }),
    );
    expect(tables).toHaveLength(2);
    const numbering = tables[1];
    expect(plain(numbering.querySelector('caption')?.textContent)).toBe('RECEIPTS_INVOICES.NUMBERING.TITLE');
    expect([...numbering.querySelectorAll('thead th')].every((th) => th.getAttribute('scope') === 'col')).toBe(true);
    const rows = [...numbering.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('th, td')].map((cell) => plain(cell.textContent)));
    expect(rows).toEqual([
      ['A', 'RECEIPTS_INVOICES.NUMBERING.INVOICES', '1', '5', '5', 'RECEIPTS_INVOICES.NUMBERING.OK'],
      ['—', 'RECEIPTS_INVOICES.NUMBERING.CREDIT_NOTES', '1', '3', '4', 'RECEIPTS_INVOICES.NUMBERING.DUPLICATES'],
      ['B', 'RECEIPTS_INVOICES.NUMBERING.INVOICES', '10', '20', '9', 'RECEIPTS_INVOICES.NUMBERING.GAPS'],
    ]);
  });
});
