import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { BarcodeLabel } from './barcode-label';
import { PrintKind } from './barcode-print.model';

@Component({
  imports: [BarcodeLabel],
  template: `<fc-barcode-label [kind]="kind()" [code]="code()" [name]="name()" [price]="price()" />`,
})
class Host {
  readonly kind = signal<PrintKind>('product-code');
  readonly code = signal('4006381333931');
  readonly name = signal<string | null>(null);
  readonly price = signal<string | null>(null);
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
});
