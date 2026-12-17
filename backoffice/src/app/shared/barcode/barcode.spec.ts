import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { Barcode } from './barcode';
import { Gs1Element } from './gs1';

@Component({
  imports: [Barcode],
  template: `<fc-barcode
    [value]="value()"
    [elements]="elements()"
    [textSize]="textSize()"
    [height]="height()"
    [moduleWidth]="moduleWidth()"
    [showText]="showText()"
  />`,
})
class Host {
  readonly value = signal('4006381333931');
  readonly elements = signal<readonly Gs1Element[] | null>(null);
  readonly textSize = signal<number | null>(null);
  readonly height = signal(12);
  readonly moduleWidth = signal(0.33);
  readonly showText = signal(true);
}

function render() {
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const fixture = TestBed.createComponent(Host);
  document.body.appendChild(fixture.nativeElement);
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  return { fixture, root, view };
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('Barcode', () => {
  it('draws the bars as one SVG path inside a figure named after the value', async () => {
    const { root, view } = render();
    await view();
    const figure = root.querySelector('figure')!;
    expect(figure.getAttribute('role')).toBe('img');
    expect(figure.getAttribute('aria-label')).toBe('BARCODE.LABEL {"value":"4006381333931"}');
    expect(figure.getAttribute('data-symbology')).toBe('ean13');
    const svg = root.querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('viewBox')).toBe('0 0 113 1');
    expect(svg.style.width).toBe(`${113 * 0.33}mm`);
    expect(svg.style.height).toBe('12mm');
    const path = root.querySelector('path')!.getAttribute('d')!;
    expect(path.startsWith('M11 0h1v1h-1z')).toBe(true);
    expect(root.querySelector('figcaption')!.textContent).toBe('4006381333931');
    expect(root.querySelector('[role=alert]')).toBeNull();
  });

  it('follows the size inputs and hides the readable text on request', async () => {
    const { fixture, root, view } = render();
    fixture.componentInstance.height.set(20);
    fixture.componentInstance.moduleWidth.set(0.5);
    fixture.componentInstance.showText.set(false);
    await view();
    const svg = root.querySelector('svg')!;
    expect(svg.style.height).toBe('20mm');
    expect(svg.style.width).toBe('56.5mm');
    expect(root.querySelector('figcaption')).toBeNull();
    // The text alternative stays.
    expect(root.querySelector('figure')!.getAttribute('aria-label')).toContain('4006381333931');
  });

  it('draws Code 128 for any other text and never builds HTML from it', async () => {
    const { fixture, root, view } = render();
    fixture.componentInstance.value.set('<img src=x onerror=alert(1)>');
    await view();
    expect(root.querySelector('figure')!.getAttribute('data-symbology')).toBe('code128');
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('figcaption')!.textContent).toBe('<img src=x onerror=alert(1)>');
  });

  it('shows a message, never an empty code, for the empty value', async () => {
    const { fixture, root, view } = render();
    fixture.componentInstance.value.set('');
    await view();
    expect(root.querySelector('svg')).toBeNull();
    expect(root.querySelector('[role=alert]')!.textContent).toBe('BARCODE.ERROR.EMPTY');
  });

  it('refuses a value longer than the longest code', async () => {
    const { fixture, root, view } = render();
    fixture.componentInstance.value.set('A'.repeat(65));
    await view();
    expect(root.querySelector('svg')).toBeNull();
    expect(root.querySelector('[role=alert]')!.textContent).toBe('BARCODE.ERROR.TOO_LONG {"max":64}');
  });

  it('names the character that cannot be encoded', async () => {
    const { fixture, root, view } = render();
    fixture.componentInstance.value.set('caffè');
    await view();
    expect(root.querySelector('svg')).toBeNull();
    expect(root.querySelector('[role=alert]')!.textContent).toBe(
      'BARCODE.ERROR.UNSUPPORTED {"character":"è"}',
    );
  });

  it('draws the GS1-128 symbol of the elements and names it by its readable line', async () => {
    const { fixture, root, view } = render();
    fixture.componentInstance.elements.set([{ ai: '01', value: '09501101530003' }]);
    await view();
    const figure = root.querySelector('figure')!;
    expect(figure.getAttribute('data-symbology')).toBe('gs1128');
    expect(figure.getAttribute('aria-label')).toBe('BARCODE.LABEL {"value":"(01)09501101530003"}');
    expect(root.querySelector('figcaption')!.textContent).toBe('(01)09501101530003');
  });

  it('shows a message for GS1 elements that cannot be encoded', async () => {
    const { fixture, root, view } = render();
    fixture.componentInstance.elements.set([{ ai: '01', value: '1' }]);
    await view();
    expect(root.querySelector('svg')).toBeNull();
    expect(root.querySelector('[role=alert]')!.textContent).toBe('BARCODE.ERROR.GS1');
  });

  it('sets the size of the readable text when asked', async () => {
    const { fixture, root, view } = render();
    await view();
    expect(root.querySelector<HTMLElement>('figcaption')!.style.fontSize).toBe('');
    fixture.componentInstance.textSize.set(2.4);
    await view();
    expect(root.querySelector<HTMLElement>('figcaption')!.style.fontSize).toBe('2.4mm');
  });
});
