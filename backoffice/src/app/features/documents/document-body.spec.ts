import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { fakeDocument, fakePassive } from '../../../testing/documents';
import { I18nService } from '../../core/i18n/i18n.service';
import { DocumentBody } from './document-body';
import { DOCUMENT_KINDS, DocumentDetail } from './documents.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const plain = (text: string) => text.replace(/ /g, ' ');

function render(detail: DocumentDetail, inputs: { canOpenSale?: boolean; productNames?: Record<string, string> } = {}) {
  const fixture = TestBed.createComponent(DocumentBody);
  fixture.componentRef.setInput('detail', detail);
  fixture.componentRef.setInput('groupId', GROUP);
  fixture.componentRef.setInput('currency', 'EUR');
  if (inputs.canOpenSale !== undefined) {
    fixture.componentRef.setInput('canOpenSale', inputs.canOpenSale);
  }
  if (inputs.productNames !== undefined) {
    fixture.componentRef.setInput('productNames', inputs.productNames);
  }
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const text = () => plain(root.textContent ?? '');
  const section = (key: string) => root.querySelector<HTMLElement>(`section[aria-label="${key}"]`);
  const links = () => [...root.querySelectorAll<HTMLAnchorElement>('a')].map((a) => [a.textContent?.trim(), a.getAttribute('href')]);
  return { fixture, root, text, section, links };
}

const section0 = (root: HTMLElement): string => root.querySelector('section[aria-label="DOCUMENTS.SECTION.LINES"]')?.textContent ?? '';

describe('DocumentBody', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
      params === undefined ? key : `${key} ${JSON.stringify(params)}`,
    );
  });

  it('shows the main data, the customer, the lines and the totals of an invoice', () => {
    const { text, section } = render(fakeDocument({ note: 'Consegna al piano' }));
    expect(section('DOCUMENTS.SECTION.MAIN')?.textContent).toContain('DOCUMENTS.KIND.INVOICE.TITLE');
    expect(section('DOCUMENTS.SECTION.MAIN')?.textContent).toContain('FT 12');
    expect(section('DOCUMENTS.SECTION.MAIN')?.textContent).toContain('TD01');
    expect(section('DOCUMENTS.SECTION.MAIN')?.textContent).toContain('Azienda Uno');
    expect(section('DOCUMENTS.SECTION.MAIN')?.textContent).toContain('"vat":"IT01234567890"');
    expect(section('DOCUMENTS.SECTION.MAIN')?.textContent).toContain('Mario Rossi');
    expect(section('DOCUMENTS.SECTION.MAIN')?.textContent).toContain('Consegna al piano');
    expect(section('DOCUMENTS.KIND_COUNTERPART.CUSTOMER')?.textContent).toContain('Cliente Uno');
    expect(section('DOCUMENTS.KIND_COUNTERPART.CUSTOMER')?.textContent).toContain('RSSMRA80A01H501U');
    expect(section('DOCUMENTS.KIND_COUNTERPART.CUSTOMER')?.textContent).toContain('Via Roma 1 20100 Milano IT');
    const lines = section('DOCUMENTS.SECTION.LINES')!;
    expect(lines.textContent).toContain('Caffe');
    expect(lines.textContent).toContain('2');
    expect(lines.textContent).toContain('22%');
    expect(plain(lines.textContent ?? '')).toContain('122,00 €');
    expect(plain(section('DOCUMENTS.SECTION.TOTALS')?.textContent ?? '')).toContain('100,00 €');
    expect(text()).not.toContain('DOCUMENTS.TOTALS.WITHOUT_DISCOUNT');
    expect(section('DOCUMENTS.SECTION.PAYMENTS')).toBeNull();
    expect(section('DOCUMENTS.SECTION.TRANSPORT')).toBeNull();
    expect(section('DOCUMENTS.SECTION.ORDERS')).toBeNull();
    expect(section('DOCUMENTS.SECTION.LINKS')).toBeNull();
    expect(section('DOCUMENTS.SECTION.PASSIVE')).toBeNull();
  });

  it('shows the lot and the serial numbers of the lines only when a line has them', () => {
    const base = fakeDocument().lines[0];
    expect(section0(render(fakeDocument()).root)).not.toContain('DOCUMENTS.LOTS.COLUMN');
    const { root } = render(
      fakeDocument({
        lines: [
          { ...base, lot: { id: 'l1', code: 'A1', expiry: null }, serials: ['S1', 'S2'] },
          { ...base, index: 1, lot: null, serials: [] },
        ],
      }),
    );
    const text = section0(root);
    expect(text).toContain('DOCUMENTS.LOTS.COLUMN');
    expect(text).toContain('DOCUMENTS.LOTS.CELL_LOT {"lot":"A1"} · DOCUMENTS.LOTS.CELL_SERIALS {"serials":"S1, S2"}');
  });

  it('shows the dash for what a minimal document lacks, and no customer section', () => {
    const { section, text } = render(
      fakeDocument({
        type: 'mystery',
        displayNumber: null,
        number: null,
        date: null,
        documentType: null,
        counterpart: null,
        operator: null,
        send: null,
        company: { id: null, name: null, vatNumber: null, taxCode: null, address: null, postcode: null, city: null },
        lines: [],
      }),
    );
    const main = section('DOCUMENTS.SECTION.MAIN')!;
    expect(main.textContent).toContain('mystery');
    expect(main.textContent?.match(/—/g)?.length).toBe(4);
    expect(main.textContent).not.toContain('DOCUMENTS.VAT');
    expect(section('DOCUMENTS.KIND_COUNTERPART.CUSTOMER')).toBeNull();
    expect(section('DOCUMENTS.SECTION.SEND')).toBeNull();
    expect(text()).toContain('DOCUMENTS.NO_LINES');
  });

  it('uses the number when there is no display number', () => {
    const { section } = render(fakeDocument({ displayNumber: null, number: 98 }));
    expect(section('DOCUMENTS.SECTION.MAIN')?.textContent).toContain('98');
  });

  it('shows the supplier of an order or of a passive invoice, with the recipient code and the PEC of a customer', () => {
    const order = render(fakeDocument({ type: 'order', send: null }));
    expect(order.section('DOCUMENTS.KIND_COUNTERPART.SUPPLIER')).not.toBeNull();
    const withCodes = render(
      fakeDocument({ counterpart: { ...fakeDocument().counterpart!, companyTaxCode: '01234567890', recipientCode: 'ABC1234', pec: null } }),
    );
    expect(withCodes.section('DOCUMENTS.KIND_COUNTERPART.CUSTOMER')?.textContent).toContain('01234567890');
    expect(withCodes.section('DOCUMENTS.KIND_COUNTERPART.CUSTOMER')?.textContent).toContain('DOCUMENTS.PARTY.PEC');
    const pec = render(fakeDocument({ counterpart: { ...fakeDocument().counterpart!, pec: 'a@pec.it', address: null, postcode: '', city: null, countryCode: null } }));
    expect(pec.section('DOCUMENTS.KIND_COUNTERPART.CUSTOMER')?.textContent).toContain('a@pec.it');
  });

  it('warns that the lines are truncated and shows the discount of a line and the exempt nature', () => {
    const base = fakeDocument();
    const { text } = render(
      fakeDocument({
        linesTruncated: true,
        lines: [
          { ...base.lines[0], index: 0, discount: 10, taxRate: 0, taxNature: 'N2.2', name: null, code: null },
          { ...base.lines[0], index: 1, name: null, code: 'XYZ' },
        ],
      }),
    );
    expect(text()).toContain('DOCUMENTS.LINES_TRUNCATED {"count":2}');
    expect(text()).toContain('10%');
    expect(text()).toContain('0% N2.2');
    expect(text()).toContain('XYZ');
  });

  it('shows the adjustment of the totals: a discount and a surcharge', () => {
    const base = fakeDocument();
    const discount = render(fakeDocument({ totals: { ...base.totals, adjustmentType: 'discount', discountPercentage: 10, discountValue: 12.2 } }));
    expect(discount.text()).toContain('DOCUMENTS.TOTALS.WITHOUT_DISCOUNT');
    expect(discount.text()).toContain('DOCUMENTS.TOTALS.DISCOUNT');
    expect(discount.text()).toContain('DOCUMENTS.VAT_WITHOUT_ADJUSTMENT');
    expect(discount.text()).toContain('"percentage":10');
    const surcharge = render(fakeDocument({ totals: { ...base.totals, adjustmentType: 'surcharge', discountPercentage: 5, discountValue: 6 } }));
    expect(surcharge.text()).toContain('DOCUMENTS.TOTALS.SURCHARGE');
    const noLines = render(fakeDocument({ lines: [], totals: { ...base.totals, adjustmentType: 'discount' } }));
    expect(noLines.text()).not.toContain('DOCUMENTS.VAT_WITHOUT_ADJUSTMENT');
  });

  it('shows the payments, the conditions and the split payment', () => {
    const { section, text } = render(
      fakeDocument({
        xml: {
          paymentConditions: 'TP02',
          splitPayment: true,
          payments: [
            { beneficiary: null, method: 'MP05', dueDate: '2026-12-31', amount: 122, iban: 'IT60X0542811101000000123456' },
            { beneficiary: null, method: null, dueDate: null, amount: null, iban: null },
          ],
          transport: null,
          purchaseOrders: [],
          buildable: null,
          issues: null,
        },
      }),
    );
    expect(section('DOCUMENTS.SECTION.PAYMENTS')).not.toBeNull();
    expect(text()).toContain('DOCUMENTS.SPLIT_PAYMENT');
    expect(text()).toContain('"code":"TP02"');
    expect(text()).toContain('"method":"MP05"');
    expect(text()).toContain('IT60X0542811101000000123456');
    expect(text()).toContain('"method":"—"');
  });

  it('shows the section of the payments for the conditions alone and for the split payment alone', () => {
    const xml = fakeDocument().xml;
    expect(render(fakeDocument({ xml: { ...xml, paymentConditions: 'TP01' } })).section('DOCUMENTS.SECTION.PAYMENTS')).not.toBeNull();
    const split = render(fakeDocument({ xml: { ...xml, splitPayment: true } }));
    expect(split.section('DOCUMENTS.SECTION.PAYMENTS')?.textContent).not.toContain('DOCUMENTS.PAYMENT_CONDITIONS');
    expect(render(fakeDocument({ xml: { ...xml, payments: [{ beneficiary: null, method: 'MP01', dueDate: null, amount: 1, iban: null }] } })).section('DOCUMENTS.SECTION.PAYMENTS')).not.toBeNull();
  });

  it('shows the transport and the purchase orders', () => {
    const xml = fakeDocument().xml;
    const { section } = render(
      fakeDocument({
        xml: {
          ...xml,
          transport: {
            carrier: 'Corriere',
            means: 'Furgone',
            reason: 'Vendita',
            packages: 3,
            description: null,
            grossWeight: 12.5,
            netWeight: null,
            startedAt: '2026-11-21',
            deliveredAt: null,
            deliveryTerms: 'Franco',
            body: null,
          },
          purchaseOrders: [{ reference: 'ORD-1', date: '2026-11-01', cup: null, cig: 'CIG1' }],
        },
      }),
    );
    const transport = section('DOCUMENTS.SECTION.TRANSPORT')!.textContent ?? '';
    for (const value of ['Corriere', 'Furgone', 'Vendita', '3', '12.5', 'Franco']) {
      expect(transport).toContain(value);
    }
    const orders = section('DOCUMENTS.SECTION.ORDERS')!.textContent ?? '';
    expect(orders).toContain('"reference":"ORD-1"');
    expect(orders).toContain('"cup":"—"');
    expect(orders).toContain('"cig":"CIG1"');
  });

  describe('links', () => {
    const links = fakeDocument().links;

    it('links the document it comes from, the credit notes and the invoice it became', () => {
      const { links: anchors, section } = render(
        fakeDocument({
          links: {
            ...links,
            fromDocument: { id: 'd1', type: 'delivery', number: 4, displayNumber: 'DDT 4', date: '2026-11-01' },
            creditNotes: [
              { id: 'd2', type: 'credit-note', number: 9, displayNumber: null, date: null },
              { id: 'd3', type: 'credit-note', number: null, displayNumber: null, date: '2026-11-03' },
              { id: 'd4', type: 'mystery', number: 1, displayNumber: null, date: null },
            ],
            invoiceId: 'd5',
          },
        }),
      );
      expect(section('DOCUMENTS.SECTION.LINKS')).not.toBeNull();
      const hrefs = anchors().map(([, href]) => href);
      expect(hrefs).toEqual([
        `/groups/${GROUP}/documents/delivery-notes/d1`,
        `/groups/${GROUP}/documents/credit-notes/d2`,
        `/groups/${GROUP}/documents/credit-notes/d3`,
        `/groups/${GROUP}/documents/invoices/d5`,
      ]);
      expect(anchors()[0][0]).toContain('"number":"DDT 4"');
      expect(anchors()[1][0]).toContain('"number":"9"');
      expect(anchors()[2][0]).toContain('"number":"—"');
      expect(anchors()[3][0]).toBe('DOCUMENTS.LINKS.INVOICE');
    });

    it('links what an invoice gathered, and counts its sales', () => {
      const { links: anchors, text } = render(
        fakeDocument({
          links: { ...links, gathered: { fromDocumentId: 'e1', deliveryIds: ['dn1', 'dn2'], saleIds: ['s1', 's2', 's3'] } },
        }),
      );
      expect(anchors().map(([, href]) => href)).toEqual([
        `/groups/${GROUP}/documents/estimates/e1`,
        `/groups/${GROUP}/documents/delivery-notes/dn1`,
        `/groups/${GROUP}/documents/delivery-notes/dn2`,
      ]);
      expect(anchors()[2][0]).toContain('"position":2');
      expect(text()).toContain('DOCUMENTS.LINKS.SALES {"count":3}');
    });

    it('opens the sale only for who may read sales', () => {
      const allowed = render(fakeDocument({ links: { ...links, saleId: 's9' } }), { canOpenSale: true });
      expect(allowed.links()).toEqual([['DOCUMENTS.LINKS.SALE', `/groups/${GROUP}/sales/s9`]]);
      const denied = render(fakeDocument({ links: { ...links, saleId: 's9' } }), { canOpenSale: false });
      expect(denied.links()).toEqual([]);
      expect(denied.text()).toContain('DOCUMENTS.LINKS.SALE_PLAIN');
    });
  });

  describe('sending of a fiscal document', () => {
    it('shows the state, the progressive and the last error of the queue', () => {
      const { section } = render(fakeDocument({ send: { status: 'rejected', progressive: null, lastError: { code: '0099', message: 'Riga <b>1</b>' } } }));
      const send = section('DOCUMENTS.SECTION.SEND')!;
      expect(send.textContent).toContain('DOCUMENTS.SEND_STATUS.REJECTED');
      expect(send.textContent).toContain('0099');
      expect(send.textContent).toContain('Riga <b>1</b>');
      expect(send.querySelector('b')).toBeNull();
    });

    it('shows an error without code or message', () => {
      const { section } = render(fakeDocument({ send: { status: null, progressive: 'P1', lastError: { code: null, message: null } } }));
      const send = section('DOCUMENTS.SECTION.SEND')!;
      expect(send.textContent).toContain('DOCUMENTS.SEND_STATUS.NONE');
      expect(send.querySelector('strong')).toBeNull();
    });

    it('says when there are no anomalies, and lists them otherwise', () => {
      expect(render(fakeDocument()).section('DOCUMENTS.ISSUES.TITLE')?.textContent).toContain('DOCUMENTS.ISSUES.NONE');
      const xml = fakeDocument().xml;
      const { section } = render(
        fakeDocument({
          xml: {
            ...xml,
            buildable: false,
            issues: [
              { field: 'cedente.vat', code: 'missing', severity: 'error', message: 'Manca la partita IVA' },
              { field: 'riga.2', code: 'ROUND', severity: 'warning' },
            ],
          },
        }),
      );
      const issues = section('DOCUMENTS.ISSUES.TITLE')!.textContent ?? '';
      expect(issues).toContain('DOCUMENTS.ISSUES.NOT_BUILDABLE');
      expect(issues).toContain('DOCUMENTS.ISSUES.ERROR');
      expect(issues).toContain('Manca la partita IVA');
      expect(issues).toContain('DOCUMENTS.ISSUES.WARNING');
      expect(issues).toContain('ROUND');
      expect(issues).toContain('riga.2');
    });
  });

  describe('passive invoice', () => {
    it('shows how the file was read and matched, with the names of the products the user may read', () => {
      const { section } = render(fakePassive({}, { matches: [{ line: 0, productId: 'p1', by: 'barcode' }, { line: 1, productId: 'p2', by: null }, { line: 2, productId: null, by: null }] }), {
        productNames: { p1: 'Farina 00' },
      });
      const passive = section('DOCUMENTS.SECTION.PASSIVE')!.textContent ?? '';
      expect(passive).toContain('77');
      expect(passive).toContain('xml');
      expect(passive).toContain('DOCUMENTS.PASSIVE.STOCK_NONE');
      expect(passive).toContain('"line":1,"product":"Farina 00"');
      expect(passive).toContain('DOCUMENTS.PASSIVE.BY.BARCODE');
      expect(passive).toContain('"line":2,"product":"DOCUMENTS.PASSIVE.MATCHED_PRODUCT"');
      expect(passive).toContain('"line":3,"product":"DOCUMENTS.PASSIVE.FREE_LINE"');
      expect(passive).not.toContain('DOCUMENTS.PASSIVE.SUPPLIER_WAS_CREATED');
      expect(passive).not.toContain('DOCUMENTS.PASSIVE.SIGNATURE_NOT_VERIFIED');
      expect(passive).not.toContain('DOCUMENTS.ISSUES.TITLE');
      expect(section('DOCUMENTS.KIND_COUNTERPART.SUPPLIER')).not.toBeNull();
    });

    it('shows the supplier created, the unverified signature, the stock loaded and the problems of the file', () => {
      const { section } = render(
        fakePassive(
          {},
          {
            supplierCreatedId: 's1',
            signature: 'notVerified',
            stockLoaded: true,
            kind: null,
            supplierNumber: null,
            matches: [],
            issues: [
              { field: 'x', code: 'c1', severity: 'warning' },
              { field: 'y', code: 'c2', severity: 'error', message: 'Grave' },
            ],
          },
        ),
      );
      const passive = section('DOCUMENTS.SECTION.PASSIVE')!.textContent ?? '';
      expect(passive).toContain('DOCUMENTS.PASSIVE.SUPPLIER_WAS_CREATED');
      expect(passive).toContain('DOCUMENTS.PASSIVE.SIGNATURE_NOT_VERIFIED');
      expect(passive).toContain('DOCUMENTS.PASSIVE.STOCK_DONE');
      expect(passive).toContain('DOCUMENTS.PASSIVE.NO_MATCHES');
      expect(passive).toContain('c1');
      expect(passive).toContain('Grave');
    });
  });

  describe('guards the template does not reach', () => {
    it('has no anomalies and no matches for a document that is not a passive invoice', () => {
      const { fixture } = render(fakeDocument());
      const body = fixture.componentInstance as unknown as Record<string, () => unknown>;
      expect(body['passiveIssues']()).toEqual([]);
      expect(body['matchRows']()).toEqual([]);
    });

    it('links no delivery notes when the type is not known', () => {
      const index = DOCUMENT_KINDS.findIndex((kind) => kind.type === 'delivery');
      const [removed] = (DOCUMENT_KINDS as unknown as unknown[]).splice(index, 1);
      try {
        const base = fakeDocument();
        const { fixture } = render(fakeDocument({ links: { ...base.links, gathered: { fromDocumentId: null, deliveryIds: ['dn1'], saleIds: [] } } }));
        expect((fixture.componentInstance as unknown as Record<string, () => unknown>)['gathered']()).toEqual([]);
      } finally {
        (DOCUMENT_KINDS as unknown as unknown[]).splice(index, 0, removed);
      }
    });
  });
});
