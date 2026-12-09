import { TestBed } from '@angular/core/testing';
import { I18nService } from '../app/core/i18n/i18n.service';
import { DocumentPreview, PreviewLine } from '../app/features/documents/editor/editor.types';

/** Makes the translation echo the key and the parameters, so a test reads what the page asked for. */
export function echoTranslations(): void {
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
}

/** A line of the preview, calculated by the server. */
export function fakePreviewLine(overrides: Partial<PreviewLine> = {}): PreviewLine {
  return {
    index: 0,
    productId: null,
    code: null,
    name: 'Caffe',
    quantity: 1,
    requestedQuantity: 1,
    source: 'explicit',
    netPrice: 2,
    grossPrice: 2.44,
    taxRate: 22,
    taxNature: null,
    discount: 0,
    netTotal: 2,
    grossTotal: 2.44,
    free: false,
    ...overrides,
  };
}

/** The preview of an invoice with one line, no anomalies and nothing to say about its sources. */
export function fakePreview(overrides: Partial<DocumentPreview> = {}): DocumentPreview {
  return {
    type: 'invoice',
    date: '2026-12-04T12:00:00.000Z',
    lines: [fakePreviewLine()],
    summary: [{ taxRate: 22, taxNature: null, taxReference: null, taxableWithoutDiscount: 2, taxable: 2, tax: 0.44, total: 2.44 }],
    totals: { totalTaxableWithoutDiscount: 2, totalTaxable: 2, totalTax: 0.44, totalWithoutDiscount: 2.44, total: 2.44, adjustmentType: null, discountPercentage: 0, discountValue: 0 },
    anomalies: [],
    number: { value: 13, prefixSuffix: '', displayNumber: 'FT 13', year: 2026 },
    invoice: null,
    sources: null,
    credit: null,
    xml: null,
    ...overrides,
  };
}
