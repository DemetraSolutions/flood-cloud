import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { form } from '@angular/forms/signals';
import { echoTranslations, fakePreviewLine } from '../../../../testing/document-editor';
import { SearchCombobox } from '../../../shared/ui/search-combobox/search-combobox';
import { EditorLines, LinePick } from './editor-lines';
import { ProductTracking } from '../lot-serials';
import { LineModel, newLine } from './editor-model';
import { MAX_LINES } from './editor-rules';
import { PreviewLine } from './editor.types';

interface Inputs {
  lines?: LineModel[];
  calculated?: PreviewLine[];
  search?: ((text: string) => Promise<never[]>) | null;
  readOnly?: boolean;
  loadUnit?: boolean;
  ratios?: Map<string, number | null>;
  tracking?: Map<string, ProductTracking>;
  trackingFailed?: boolean;
  load?: boolean;
}

function render(inputs: Inputs = {}) {
  TestBed.configureTestingModule({});
  echoTranslations();
  const lines = inputs.lines ?? [{ ...newLine(1), name: 'Caffe', taxId: 't1' }];
  const fields = TestBed.runInInjectionContext(() => form(signal(lines)));
  const fixture = TestBed.createComponent(EditorLines);
  fixture.componentRef.setInput('fields', fields);
  fixture.componentRef.setInput('values', lines);
  fixture.componentRef.setInput('currency', 'EUR');
  fixture.componentRef.setInput('calculated', inputs.calculated ?? []);
  fixture.componentRef.setInput('search', inputs.search === undefined ? async () => [] : inputs.search);
  fixture.componentRef.setInput('readOnly', inputs.readOnly ?? false);
  fixture.componentRef.setInput('loadUnit', inputs.loadUnit ?? false);
  fixture.componentRef.setInput('ratios', inputs.ratios ?? new Map());
  fixture.componentRef.setInput('tracking', inputs.tracking ?? new Map());
  fixture.componentRef.setInput('trackingFailed', inputs.trackingFailed ?? false);
  fixture.componentRef.setInput('load', inputs.load ?? false);
  fixture.componentRef.setInput('taxOptions', [{ value: 't1', label: '22%' }]);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const labels = () => [...root.querySelectorAll('label')].map((label) => label.textContent?.trim());
  const buttons = () => [...root.querySelectorAll('button')].map((button) => button.textContent?.trim());
  return { fixture, root, labels, buttons, emitted: (() => { const seen: unknown[] = []; fixture.componentInstance.loadChange.subscribe((change) => seen.push(change)); return seen; })() };
}

describe('EditorLines', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows a free line with its description, tax rate, quantity, price and discount', () => {
    const { labels, root } = render();
    expect(labels()).toEqual(
      expect.arrayContaining(['DOCUMENTS.EDITOR.LINE.NAME', 'DOCUMENTS.LINE.TAX', 'DOCUMENTS.LINE.QUANTITY', 'DOCUMENTS.EDITOR.LINE.PRICE', 'DOCUMENTS.EDITOR.LINE.PRICE_KIND', 'DOCUMENTS.EDITOR.LINE.DISCOUNT']),
    );
    expect(root.querySelector('article')?.getAttribute('aria-label')).toBe('DOCUMENTS.EDITOR.LINE.TITLE {"position":1}');
    expect(root.querySelector('fc-search-combobox')).not.toBeNull();
  });

  it('shows a line of the catalog without a description or a tax rate, and the price of the list as hint', () => {
    const { labels, root } = render({ lines: [{ ...newLine(1), productId: 'p1', label: 'Caffe' }] });
    expect(labels()).not.toContain('DOCUMENTS.EDITOR.LINE.NAME');
    expect(labels()).not.toContain('DOCUMENTS.LINE.TAX');
    expect(root.querySelector<HTMLInputElement>('input[placeholder="DOCUMENTS.EDITOR.LINE.PRICE_LIST"]')).not.toBeNull();
  });

  it('offers only free lines to who cannot read the products', () => {
    const { root } = render({ search: null });
    expect(root.querySelector('fc-search-combobox')).toBeNull();
    expect(root.querySelector('input[placeholder="DOCUMENTS.EDITOR.LINE.PRODUCT_PLACEHOLDER"]')).toBeNull();
  });

  it('adds a line, and removes one only when there is more than one', () => {
    const one = render();
    const added = vi.fn();
    one.fixture.componentInstance.add.subscribe(added);
    expect(one.buttons()).toEqual(['DOCUMENTS.EDITOR.LINE.ADD']);
    one.root.querySelector<HTMLButtonElement>('button')!.click();
    expect(added).toHaveBeenCalledOnce();

    TestBed.resetTestingModule();
    const two = render({ lines: [newLine(1), newLine(2)] });
    const removed = vi.fn();
    two.fixture.componentInstance.remove.subscribe(removed);
    const remove = two.root.querySelectorAll<HTMLButtonElement>('button[aria-label]');
    expect(remove).toHaveLength(2);
    expect(remove[1].getAttribute('aria-label')).toBe('DOCUMENTS.EDITOR.LINE.REMOVE_NAMED {"position":2}');
    remove[1].click();
    expect(removed).toHaveBeenCalledWith(1);
  });

  it('emits the product chosen for a line, or the choice cleared', () => {
    const { fixture } = render({ lines: [newLine(1), newLine(2)] });
    const picks: LinePick[] = [];
    fixture.componentInstance.pick.subscribe((pick) => picks.push(pick));
    const [first, second] = fixture.debugElement.queryAll(By.directive(SearchCombobox)).map((element) => element.componentInstance as SearchCombobox);
    first.choice.emit({ value: 'p1', label: 'Caffe' });
    second.choice.emit(null);
    expect(picks).toEqual([
      { index: 0, option: { value: 'p1', label: 'Caffe' } },
      { index: 1, option: null },
    ]);
  });

  it('marks each field as touched when the user leaves it', () => {
    const { root, fixture } = render();
    root.querySelectorAll('input, select').forEach((element) => element.dispatchEvent(new Event('blur')));
    const line = fixture.componentInstance.fields()[0];
    for (const field of [line.name, line.taxId, line.qt, line.price, line.discount]) {
      expect(field().touched()).toBe(true);
    }
  });

  it('stops offering new lines at the most a document has', () => {
    const { buttons } = render({ lines: Array.from({ length: MAX_LINES }, (_, index) => ({ ...newLine(index), productId: 'p1' })) });
    expect(buttons().filter((text) => text === 'DOCUMENTS.EDITOR.LINE.ADD')).toEqual([]);
    // Renders the most lines a document has (500) in jsdom: more than a second alone and several on
    // a loaded machine, so it gets more than the default 5 s.
  }, 20_000);

  describe('what the server calculated', () => {
    it('shows it under each line, with the tax rate and its nature', () => {
      const { root } = render({
        lines: [newLine(1), newLine(2)],
        calculated: [fakePreviewLine(), fakePreviewLine({ index: 1, taxRate: 0, taxNature: 'N2.2', netTotal: 5 })],
      });
      const shown = [...root.querySelectorAll('.calculated')].map((p) => p.textContent?.replace(/\s+/g, ' ').trim());
      expect(shown).toHaveLength(2);
      expect(shown[0]).toContain('"tax":"22%"');
      expect(shown[1]).toContain('"tax":"0% N2.2"');
    });

    it('has nothing for a position the preview does not have', () => {
      const { fixture } = render({ calculated: [fakePreviewLine()] });
      const page = fixture.componentInstance as unknown as { calculatedOf(index: number): PreviewLine | null };
      expect(page.calculatedOf(0)).not.toBeNull();
      expect(page.calculatedOf(3)).toBeNull();
    });

    it('shows nothing while the lines of the preview are not the ones of the form', () => {
      const { root } = render({ lines: [newLine(1), newLine(2)], calculated: [fakePreviewLine()] });
      expect(root.querySelector('.calculated')).toBeNull();
    });
  });

  describe('an invoice of delivery notes', () => {
    it('shows the lines the server copies, read only', () => {
      const { root, labels } = render({
        readOnly: true,
        calculated: [fakePreviewLine({ name: 'Caffe' }), fakePreviewLine({ index: 1, name: null, code: 'ZUC', taxNature: 'N2.2' }), fakePreviewLine({ index: 2, name: null, code: null })],
      });
      expect(labels()).toEqual([]);
      const items = [...root.querySelectorAll('li')].map((li) => li.textContent ?? '');
      expect(items).toHaveLength(3);
      expect(items[0]).toContain('"name":"Caffe"');
      expect(items[1]).toContain('"name":"ZUC"');
      expect(items[1]).toContain('"tax":"22% N2.2"');
      expect(items[2]).toContain('"name":"—"');
      expect(root.textContent).toContain('DOCUMENTS.EDITOR.LINES_COPIED');
    });
  });

  describe('the quantity of load of an order', () => {
    const product = [{ ...newLine(1), productId: 'p1', label: 'Caffe', qt: '10' }];
    const loadInput = (root: HTMLElement) => [...root.querySelectorAll<HTMLInputElement>('input')].find((input) => root.querySelector(`label[for="${input.id}"]`)?.textContent?.trim() === 'DOCUMENTS.EDITOR.LINE.LOAD_QUANTITY');

    it('shows nothing when the order does not count in the unit of load', () => {
      expect(loadInput(render({ lines: product, ratios: new Map([['p1', 4]]) }).root)).toBeUndefined();
    });

    it('shows nothing for a free line', () => {
      expect(loadInput(render({ loadUnit: true }).root)).toBeUndefined();
    });

    it('shows the quantity over the ratio and tells what the user typed', () => {
      const { root, emitted } = render({ lines: product, loadUnit: true, ratios: new Map([['p1', 4]]) });
      const input = loadInput(root)!;
      expect(input.value).toBe('2.5');
      input.value = '3';
      input.dispatchEvent(new Event('input'));
      expect(emitted).toEqual([{ index: 0, text: '3' }]);
    });

    it('shows a dash for a product without a ratio', () => {
      const input = loadInput(render({ lines: product, loadUnit: true, ratios: new Map([['p1', null]]) }).root)!;
      expect(input.value).toBe('—');
      expect(input.readOnly).toBe(true);
    });

    it('shows a dash for a product whose ratio is not read yet', () => {
      expect(loadInput(render({ lines: product, loadUnit: true }).root)!.value).toBe('—');
    });
  });

  describe('lots and serial numbers', () => {
    const product = (change: object = {}) => [{ ...newLine(1), productId: 'p1', label: 'Latte', ...change }];

    it('shows nothing for a product without tracking or one that is not read', () => {
      const none = render({ lines: product(), tracking: new Map([['p1', { tracking: 'none', lots: [] }]]) });
      expect(none.labels()).not.toContain('DOCUMENTS.LOTS.LOT');
      TestBed.resetTestingModule();
      expect(render({ lines: product() }).labels()).not.toContain('DOCUMENTS.LOTS.SERIALS');
      TestBed.resetTestingModule();
      expect(render({ lines: product(), trackingFailed: true }).root.querySelector('[role="alert"]')?.textContent).toContain('DOCUMENTS.LOTS.TRACKING_FAILED');
    });

    it('lets the user choose the lot of a product tracked by lot', () => {
      const { root, fixture, labels } = render({
        lines: product({ lotId: 'l2' }),
        tracking: new Map([['p1', { tracking: 'lotExpiry', lots: [{ id: 'l1', code: 'A', expiry: null }, { id: 'l2', code: 'B', expiry: '2027-01-31' }] }]]),
      });
      expect(labels()).toContain('DOCUMENTS.LOTS.LOT');
      const select = [...root.querySelectorAll('select')].find((element) => element.textContent?.includes('DOCUMENTS.LOTS.LOT_AUTOMATIC'))!;
      expect([...select.options].map((option) => option.textContent?.trim())).toEqual(['DOCUMENTS.LOTS.LOT_AUTOMATIC', 'A', expect.stringContaining('B')]);
      select.dispatchEvent(new Event('blur'));
      fixture.detectChanges();
      expect(labels()).not.toContain('DOCUMENTS.LOTS.SERIALS');
    });

    it('lets the user enter the serial numbers of a product tracked by serial number, one by one', () => {
      const { root, fixture } = render({ lines: product({ qt: '3', serials: ['A', 'B'] }), tracking: new Map([['p1', { tracking: 'serial', lots: [] }]]) });
      expect(root.querySelector('textarea')).toBeNull();
      expect(root.textContent).toContain('SHARED.SERIALS.COUNT {"count":2,"max":300}');
      const entry = root.querySelector<HTMLInputElement>('fc-serial-list input')!;
      entry.value = 'C';
      entry.dispatchEvent(new Event('input'));
      entry.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      fixture.detectChanges();
      expect(root.textContent).toContain('SHARED.SERIALS.COUNT {"count":3,"max":300}');
      entry.dispatchEvent(new Event('blur'));
      fixture.detectChanges();
      expect(root.querySelector('select[aria-invalid]')).toBeNull();
    });

    it('does not promise an automatic lot when the goods go into the warehouse', () => {
      const lots = new Map<string, ProductTracking>([['p1', { tracking: 'lot', lots: [{ id: 'l1', code: 'A', expiry: null }] }]]);
      const unload = render({ lines: product(), tracking: lots });
      expect(unload.root.textContent).toContain('DOCUMENTS.LOTS.LOT_AUTOMATIC');
      expect(unload.root.textContent).toContain('DOCUMENTS.LOTS.LOT_HINT');
      TestBed.resetTestingModule();
      const load = render({ lines: product(), tracking: lots, load: true });
      expect(load.root.textContent).not.toContain('DOCUMENTS.LOTS.LOT_AUTOMATIC');
      expect(load.root.textContent).toContain('DOCUMENTS.LOTS.CHOOSE');
      expect(load.root.textContent).toContain('DOCUMENTS.LOTS.LOT_LOAD_HINT');
    });
  });
});
