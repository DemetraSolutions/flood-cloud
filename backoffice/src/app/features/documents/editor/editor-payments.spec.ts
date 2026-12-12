import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { form } from '@angular/forms/signals';
import { echoTranslations } from '../../../../testing/document-editor';
import { PaymentModel, newPayment } from './editor-model';
import { EditorPayments } from './editor-payments';
import { MAX_PAYMENTS } from './editor-rules';
import { PreviewInvoice } from './editor.types';

interface Inputs {
  payments?: PaymentModel[];
  banks?: { value: string; label: string }[];
  invoice?: PreviewInvoice | null;
  required?: boolean;
}

function render(inputs: Inputs = {}) {
  TestBed.configureTestingModule({});
  echoTranslations();
  const payments = inputs.payments ?? [newPayment(1)];
  const model = signal({ conditions: 'TP02', payments });
  const fields = TestBed.runInInjectionContext(() => form(model));
  const fixture = TestBed.createComponent(EditorPayments);
  fixture.componentRef.setInput('conditions', fields.conditions);
  fixture.componentRef.setInput('fields', fields.payments);
  fixture.componentRef.setInput('values', payments);
  fixture.componentRef.setInput('currency', 'EUR');
  fixture.componentRef.setInput('banks', inputs.banks ?? []);
  fixture.componentRef.setInput('invoice', inputs.invoice ?? null);
  fixture.componentRef.setInput('required', inputs.required ?? false);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return { fixture, root, fields, text: () => (root.textContent ?? '').replace(/\s+/g, ' ') };
}

describe('EditorPayments', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows the conditions and each payment with its method, due date and amount', () => {
    const { root } = render();
    const labels = [...root.querySelectorAll('label')].map((label) => label.textContent?.trim());
    expect(labels).toEqual(['DOCUMENTS.EDITOR.PAYMENT.CONDITIONS', 'DOCUMENTS.EDITOR.PAYMENT.METHOD', 'DOCUMENTS.EDITOR.PAYMENT.DUE_DATE', 'DOCUMENTS.EDITOR.PAYMENT.AMOUNT']);
    expect(root.querySelector('article')?.getAttribute('aria-label')).toBe('DOCUMENTS.EDITOR.PAYMENT.TITLE {"position":1}');
    expect(root.querySelectorAll('select')[0].querySelectorAll('option')).toHaveLength(3);
  });

  it('says the payments are required for an invoice, and not for the other types', () => {
    expect(render({ required: true }).text()).toContain('DOCUMENTS.EDITOR.PAYMENT.REQUIRED_HINT');
    TestBed.resetTestingModule();
    expect(render().text()).not.toContain('DOCUMENTS.EDITOR.PAYMENT.REQUIRED_HINT');
  });

  it('shows the amount due the server calculated', () => {
    const invoice: PreviewInvoice = { documentType: 'TD01', splitPayment: false, queued: false, amountDue: 12.5, warnings: [] };
    expect(render({ invoice }).root.querySelector('.due')?.textContent).toContain('DOCUMENTS.EDITOR.PAYMENT.AMOUNT_DUE');
    TestBed.resetTestingModule();
    expect(render({ invoice: { ...invoice, amountDue: null } }).root.querySelector('.due')).toBeNull();
    TestBed.resetTestingModule();
    expect(render().root.querySelector('.due')).toBeNull();
  });

  it('offers the IBAN of the company only when the user may read them', () => {
    const banks = [{ value: 'IT00', label: 'Banca - IT00' }];
    const withBanks = render({ banks });
    expect(withBanks.root.querySelectorAll('select')).toHaveLength(3);
    expect(withBanks.root.textContent).toContain('Banca - IT00');
    TestBed.resetTestingModule();
    expect(render().root.querySelectorAll('select')).toHaveLength(2);
  });

  it('adds and removes payments', () => {
    const { fixture, root } = render();
    const added = vi.fn();
    const removed = vi.fn();
    fixture.componentInstance.add.subscribe(added);
    fixture.componentInstance.remove.subscribe(removed);
    root.querySelector<HTMLButtonElement>('button[aria-label]')!.click();
    expect(root.querySelector('button[aria-label]')?.getAttribute('aria-label')).toBe('DOCUMENTS.EDITOR.PAYMENT.REMOVE_NAMED {"position":1}');
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === 'DOCUMENTS.EDITOR.PAYMENT.ADD')!.click();
    expect(removed).toHaveBeenCalledWith(0);
    expect(added).toHaveBeenCalledOnce();
  });

  it('stops offering new payments at the most a document has', () => {
    const { root } = render({ payments: Array.from({ length: MAX_PAYMENTS }, (_, index) => newPayment(index)) });
    expect([...root.querySelectorAll('button')].some((button) => button.textContent?.trim() === 'DOCUMENTS.EDITOR.PAYMENT.ADD')).toBe(false);
  });

  it('marks each field as touched when the user leaves it', () => {
    const { root, fields } = render({ banks: [{ value: 'IT00', label: 'IT00' }] });
    root.querySelectorAll('input, select').forEach((element) => element.dispatchEvent(new Event('blur')));
    expect(fields.payments[0].amount().touched()).toBe(true);
    expect(fields.payments[0].dueDate().touched()).toBe(true);
    expect(fields.payments[0].iban().touched()).toBe(true);
  });

  it('writes what the user types into the form', () => {
    const { root, fields } = render();
    const amount = [...root.querySelectorAll<HTMLInputElement>('input')].find((input) => root.querySelector(`label[for="${input.id}"]`)?.textContent?.trim() === 'DOCUMENTS.EDITOR.PAYMENT.AMOUNT')!;
    amount.value = '10';
    amount.dispatchEvent(new Event('input'));
    expect(fields.payments[0].amount().value()).toBe('10');
  });

  it('says the user worked on the payments when something is typed, chosen, added or removed', () => {
    const { fixture, root } = render();
    const edited = vi.fn();
    fixture.componentInstance.edited.subscribe(edited);
    const amount = root.querySelector<HTMLInputElement>('input')!;
    amount.dispatchEvent(new Event('input', { bubbles: true }));
    expect(edited).toHaveBeenCalledTimes(1);
    root.querySelector('select')!.dispatchEvent(new Event('change', { bubbles: true }));
    expect(edited).toHaveBeenCalledTimes(2);
    root.querySelector<HTMLButtonElement>('button[aria-label]')!.click();
    expect(edited).toHaveBeenCalledTimes(3);
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === 'DOCUMENTS.EDITOR.PAYMENT.ADD')!.click();
    expect(edited).toHaveBeenCalledTimes(4);
  });
});
