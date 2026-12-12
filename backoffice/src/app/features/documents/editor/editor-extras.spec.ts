import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { form } from '@angular/forms/signals';
import { echoTranslations } from '../../../../testing/document-editor';
import { EditorExtras } from './editor-extras';
import { emptyModel } from './editor-model';
import { EDITOR_RULES } from './editor-rules';

function render(transport: boolean, purchaseOrder: boolean) {
  TestBed.configureTestingModule({});
  echoTranslations();
  const fields = TestBed.runInInjectionContext(() => form(signal(emptyModel(EDITOR_RULES.invoice!, '2026-12-04', 1))));
  const fixture = TestBed.createComponent(EditorExtras);
  fixture.componentRef.setInput('form', fields);
  fixture.componentRef.setInput('transport', transport);
  fixture.componentRef.setInput('purchaseOrder', purchaseOrder);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return { fields, root, legends: () => [...root.querySelectorAll('legend')].map((legend) => legend.textContent?.trim()), labels: () => [...root.querySelectorAll('label')].map((label) => label.textContent?.trim()) };
}

describe('EditorExtras', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows nothing for a type that has neither block', () => {
    expect(render(false, false).legends()).toEqual([]);
  });

  it('shows the transport data of a delivery note or an invoice', () => {
    const { legends, labels } = render(true, false);
    expect(legends()).toEqual(['DOCUMENTS.SECTION.TRANSPORT', 'DOCUMENTS.EDITOR.TRANSPORT.CARRIER_TITLE_GROUP', 'DOCUMENTS.EDITOR.TRANSPORT.ADDRESS_GROUP']);
    expect(labels()).toHaveLength(26);
  });

  it('shows the purchase order of a pro forma invoice or an invoice', () => {
    const { legends, labels } = render(false, true);
    expect(legends()).toEqual(['DOCUMENTS.EDITOR.ORDER.TITLE']);
    expect(labels()).toEqual(['DOCUMENTS.EDITOR.ORDER.REFERENCE', 'DOCUMENTS.EDITOR.ORDER.DATE', 'DOCUMENTS.EDITOR.ORDER.CUP', 'DOCUMENTS.EDITOR.ORDER.CIG']);
  });

  it('marks each field as touched when the user leaves it', () => {
    const { fields, root } = render(true, true);
    root.querySelectorAll('input').forEach((input) => input.dispatchEvent(new Event('blur')));
    expect(fields.carrier().touched()).toBe(true);
    expect(fields.deliveryTerms().touched()).toBe(true);
    expect(fields.carrierEori().touched()).toBe(true);
    expect(fields.pickupAt().touched()).toBe(true);
    expect(fields.deliveryCountry().touched()).toBe(true);
    expect(fields.poCig().touched()).toBe(true);
  });

  it('writes what the user types into the form', () => {
    const { fields, root } = render(true, true);
    const input = [...root.querySelectorAll<HTMLInputElement>('input')].find((candidate) => root.querySelector(`label[for="${candidate.id}"]`)?.textContent?.trim() === 'DOCUMENTS.TRANSPORT.CARRIER')!;
    input.value = 'Corriere';
    input.dispatchEvent(new Event('input'));
    expect(fields.carrier().value()).toBe('Corriere');
  });
});
