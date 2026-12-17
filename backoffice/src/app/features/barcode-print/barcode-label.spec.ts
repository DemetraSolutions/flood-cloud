import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { Gs1Element } from '../../shared/barcode/gs1';
import { BarcodeLabel } from './barcode-label';
import { PrintKind } from './barcode-print.model';

@Component({
  imports: [BarcodeLabel],
  template: `<fc-barcode-label
    [kind]="kind()"
    [code]="code()"
    [name]="name()"
    [price]="price()"
    [elements]="elements()"
    [width]="width()"
    [detail]="detail()"
  />`,
})
class Host {
  readonly kind = signal<PrintKind>('product-code');
  readonly code = signal('4006381333931');
  readonly name = signal<string | null>(null);
  readonly price = signal<string | null>(null);
  readonly elements = signal<readonly Gs1Element[] | null>(null);
  readonly width = signal<number | null>(null);
  readonly detail = signal<string | null>(null);
}

function render() {
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  const fixture = TestBed.createComponent(Host);
  document.body.appendChild(fixture.nativeElement);
  const root = fixture.nativeElement as HTMLElement;
  const label = () => root.querySelector('fc-barcode-label') as HTMLElement;
  return { fixture, root, label, view: () => fixture.whenStable() };
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('BarcodeLabel', () => {
  it.each([
    ['product-code', '62mm', '30mm'],
    ['product-label', '124mm', '30mm'],
    ['user-code', '90mm', '36mm'],
    ['lot-code', '62mm', '30mm'],
    ['lot-gs1', '100mm', '30mm'],
  ] as const)('is as big as the paper of %s', async (kind, width, height) => {
    const { fixture, label, view } = render();
    fixture.componentInstance.kind.set(kind);
    await view();
    expect(label().classList.contains(kind)).toBe(true);
    expect(label().style.width).toBe(width);
    expect(label().style.height).toBe(height);
  });

  it('draws only the barcode for the code of a product and of a user', async () => {
    const { fixture, root, view } = render();
    fixture.componentInstance.name.set('ignored');
    await view();
    expect(root.querySelector('fc-barcode figure')).not.toBeNull();
    expect(root.querySelector('.info')).toBeNull();
    fixture.componentInstance.kind.set('user-code');
    await view();
    expect(root.querySelector('.info')).toBeNull();
  });

  it('adds the name and the price to the price tag, as text', async () => {
    const { fixture, root, view } = render();
    fixture.componentInstance.kind.set('product-label');
    fixture.componentInstance.name.set('Pizza <img src=x onerror=alert(1)>');
    fixture.componentInstance.price.set('12,50 €');
    await view();
    expect(root.querySelector('.name')!.textContent).toBe('Pizza <img src=x onerror=alert(1)>');
    expect(root.querySelector('.price')!.textContent).toBe('12,50 €');
    expect(root.querySelector('.info img')).toBeNull();
  });

  it('puts the name above the barcode and the lot below it on the labels of a lot, as text', async () => {
    const { fixture, root, view } = render();
    fixture.componentInstance.kind.set('lot-code');
    fixture.componentInstance.code.set('LT7K3M9Q0ZXA');
    fixture.componentInstance.name.set('Latte <b>fresco</b>');
    fixture.componentInstance.detail.set('Lotto L1 - scad. 31 dic 2026');
    await view();
    expect(root.querySelector('.lot-name')!.textContent).toBe('Latte <b>fresco</b>');
    expect(root.querySelector('.lot-name b')).toBeNull();
    expect(root.querySelector('.detail')!.textContent).toBe('Lotto L1 - scad. 31 dic 2026');
    expect(root.querySelector('.info')).toBeNull();
    const figure = root.querySelector('fc-barcode figure')!;
    expect(figure.getAttribute('data-symbology')).toBe('code128');
    expect(root.querySelector('svg')!.style.height).toBe('11mm');
    expect(root.querySelector<HTMLElement>('figcaption')!.style.fontSize).toBe('2.8mm');
  });

  it('draws the GS1-128 symbol of the elements and narrows the paper when asked', async () => {
    const { fixture, label, root, view } = render();
    fixture.componentInstance.kind.set('lot-gs1');
    fixture.componentInstance.elements.set([{ ai: '01', value: '04006381333931' }]);
    fixture.componentInstance.code.set('(01)04006381333931');
    await view();
    expect(root.querySelector('fc-barcode figure')!.getAttribute('data-symbology')).toBe('gs1128');
    expect(label().classList.contains('narrow')).toBe(false);
    fixture.componentInstance.width.set(62);
    await view();
    expect(label().style.width).toBe('62mm');
    expect(label().classList.contains('narrow')).toBe(true);
  });

  it('has no lot name or detail on the other prints', async () => {
    const { root, view } = render();
    await view();
    expect(root.querySelector('.lot-name')).toBeNull();
    expect(root.querySelector('.detail')).toBeNull();
  });
});
